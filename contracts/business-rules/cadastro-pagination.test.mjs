import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('RLS, cursor ties, filters across pages and complete export', async () => {
 const db = new PGlite();
 try {
  await db.exec(`
   CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth;
   CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   GRANT USAGE ON SCHEMA auth TO authenticated;
   CREATE TABLE profiles(id uuid PRIMARY KEY, role text);
   CREATE TABLE cadastros(
    id uuid PRIMARY KEY,status text,tipo_cadastro text,nome text,cpf text,
    empresa_id integer,empresa_nome text,empresa_cnpj text,empresa_codigo integer,
    created_by uuid,team_id uuid,vendedor_id uuid,vendedor_codigo text,vendedor_nome text,
    adesionista_id uuid,adesionista_codigo text,adesionista_nome text,
    plano_codigo integer,plano_nome text,status_adesao_id uuid,link_pendencia_id uuid,fluxo_publico boolean,origem_link_id uuid,
    created_at timestamptz,updated_at timestamptz,dependentes jsonb,
    data_nascimento date,motivo_bloqueio text,erp_dados_associado jsonb,payload_erp jsonb DEFAULT '{}'
   );
   INSERT INTO profiles VALUES ('00000000-0000-0000-0000-000000000001','VENDEDOR');
   INSERT INTO cadastros(id,status,tipo_cadastro,nome,cpf,created_by,vendedor_id,created_at,updated_at,dependentes,empresa_codigo)
   SELECT lpad(to_hex(i),32,'0')::uuid,'incompleto','cadastro','Titular '||i,lpad(i::text,11,'0'),
    '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',
    '2026-12-01T12:00:00Z','2026-12-03T12:00:00Z',
    CASE WHEN i=1 THEN '[{"nome":"Dependente remoto","cpf":"12345678901"}]'::jsonb ELSE '[]'::jsonb END,10
   FROM generate_series(1,123) i;
   INSERT INTO cadastros(id,status,tipo_cadastro,nome,cpf,created_by,vendedor_id,created_at,updated_at,dependentes)
   VALUES ('ffffffff-ffff-ffff-ffff-ffffffffffff','incompleto','cadastro','Invisivel','99999999999',
    '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002',now(),now(),'[]');
   ALTER TABLE cadastros ENABLE ROW LEVEL SECURITY;
   CREATE POLICY own_rows ON cadastros FOR SELECT TO authenticated USING (created_by=auth.uid());
   GRANT SELECT ON cadastros,profiles TO authenticated;
  `);
  await db.exec(readFileSync(new URL('../../supabase/migrations/20261203170000_cadastros_pagination_v1.sql',import.meta.url),'utf8'));
  await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';`);
  const filter={status:'pendentes',inicio:'2026-12-01',fim:'2026-12-31'};
  const query=async(filters=filter,cursor=null,limit=50)=>(await db.query('SELECT get_cadastros_page_v1($1,$2,$3) AS page',[JSON.stringify(filters),cursor&&JSON.stringify(cursor),limit])).rows[0].page;
  const plan=await db.query('EXPLAIN SELECT id FROM filter_cadastros_v1($1) ORDER BY updated_at DESC,id DESC LIMIT 51',[JSON.stringify(filter)]);
  assert.ok(!JSON.stringify(plan.rows).includes('Function Scan'), 'filter must inline so LIMIT reaches the table');
  let page=await query();
  assert.equal(page.items.length,50); assert.equal(page.has_more,true);
  assert.equal('payload_erp' in page.items[0],false);
  const ids=page.items.map(row=>row.id);
  while(page.has_more){page=await query(filter,page.next_cursor);ids.push(...page.items.map(row=>row.id));}
  assert.equal(ids.length,123);assert.equal(new Set(ids).size,123);
  assert.ok(!ids.includes('ffffffff-ffff-ffff-ffff-ffffffffffff'));
  assert.equal(Number((await db.query('SELECT count_cadastros_filtered_v1($1) AS n',[JSON.stringify(filter)])).rows[0].n),123);
  const match=await query({...filter,cpf:'12345678901'});
  assert.equal(match.items.length,1);assert.equal(match.items[0].nome,'Titular 1');
  assert.equal((await query({...filter,cpf:'12345678901',nome:'inexistente'})).items.length,0);
  assert.equal((await query({...filter,busca:'empresa',codigo:'10'})).items.length,50);
  assert.equal((await query({...filter,inicio:'2026-12-02'})).items.length,0);
  assert.equal((await query({...filter,status:'enviados'})).items.length,0);
  await assert.rejects(query(filter,null,51),/INVALID_LIST_QUERY/);
  await assert.rejects(query({status:'desconhecido'}),/INVALID_LIST_QUERY/);
  await assert.rejects(query(filter,{}),/INVALID_LIST_CURSOR/);
  await db.exec(`SET request.jwt.claim.sub='';`);
  await assert.rejects(query(),/AUTH_REQUIRED/);
  await assert.rejects(db.query('SELECT count_cadastros_filtered_v1($1)',[JSON.stringify(filter)]),/AUTH_REQUIRED/);
 } finally {await db.close();}
});
