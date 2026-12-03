# Listagem paginada de cadastros

## Contrato canônico

Web, Android e o Web hospedado pelo iOS consultam `get_cadastros_page_v1`.
A migration é `supabase/migrations/20261203170000_cadastros_pagination_v1.sql`.
Não há mudança em Edge Functions, envio ao ERP ou conclusão de adesões.
O host iOS e o shared mobile não precisam de implementação paralela.

- `p_filter.status`: `pendentes` (incompleto + adesoes_pendentes) ou `enviados`.
- `p_limit`: de 1 a 50; os clientes usam 50.
- `p_after`: nulo na primeira página; nas seguintes, o `next_cursor` retornado.
- Ordenação por `updated_at DESC, id DESC`, inclusive quando datas coincidem.
- Nome/CPF pesquisam titular ou dependente na base autorizada inteira. Os dois
  filtros devem corresponder à mesma pessoa. Busca por empresa usa nome/CNPJ/código.
- Tipo, vendedor, status da adesão e período são aplicados no servidor.
- Datas são dias civis de America/Fortaleza. Pendentes usam `created_at`;
  enviados usam `updated_at`. O fim inclui o dia inteiro.
- O filtro inicial é o primeiro dia do mês; remover a data permite todo o histórico.
- `SECURITY INVOKER` mantém RLS. Vendedor consulta pendentes atribuídos a ele.

`filter_cadastros_v1` é o filtro comum da página e de
`count_cadastros_filtered_v1`. Deve continuar como SQL inlinável para que o limite
seja aplicado antes de materializar todos os cadastros. Não adicionar `SET` ao
cabeçalho desse helper sem verificar o plano; referências já são qualificadas.

## Clientes

A página contém campos de listagem e dependentes compactos (nome/CPF/tipo).
Detalhes completos são lidos por ID antes de abrir edição ou dados do ERP.
Contagens são requisições independentes; falhas ficam explícitas e não bloqueiam
uma página que carregou. Contadores de grupos correspondem à página visível.

Trocar filtros reinicia o cursor. Resultados de requisições anteriores não podem
substituir o filtro atual. No Android, a atualização de 25 segundos lê apenas a
página corrente enquanto a lista está visível; sair da tela cancela leituras,
nunca uma gravação em andamento. Contagens não condicionam a entrada na sessão.

Exportar percorre todas as páginas do filtro aplicado. Uma falha interrompe a
exportação e não gera arquivo parcial. A leitura é ao vivo, não um snapshot
transacional: alterações concorrentes podem mover registros entre páginas.

## Validação e publicação

1. Aplicar a migration antes de distribuir os clientes; ela é aditiva e mantém
   compatibilidade com versões anteriores.
2. `npm run test:cadastro-pagination` executa a migration em PostgreSQL/PGlite
   e verifica RLS, desempate, filtros fora da primeira página, exportação e
   inlining do filtro. O CI executa esse teste e o build Web.
3. `:app:testStandardDebugUnitTest :app:testDirectDebugUnitTest` verifica o
   contrato HTTP, filtros padrão explícitos e falha de exportação intermediária.
4. Medir separadamente tempo de banco, transferência e apresentação no Android.
   A RPC retorna `duration_ms`; os clientes registram duração e quantidade sem CPF.

Ensaio transacional em produção, com rollback e permissões de administrador:
50 registros em aproximadamente 20 ms no banco e 50 KB de resposta. Isso não
representa o tempo final de carregamento no aparelho e não inclui rede/renderização.

Migration aplicada em produção em 2026-12-03. Verificação posterior: página de
50 registros em 9,478 ms, 52.442 bytes; contador retornou 164, igual à consulta
independente com o mesmo status/período e RLS. Build Web e testes unitários das
variantes Android standard/direct aprovados. A checagem TypeScript global ainda
possui erros preexistentes: 88 no HEAD anterior, 78 após a mudança, nenhum novo.
O lockfile também foi sincronizado para permitir `npm ci` no CI (faltavam
entradas opcionais de canvas já exigidas pela dependência de PDF existente).
