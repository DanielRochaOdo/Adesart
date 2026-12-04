import { snapshotEmailDocuments, loadInternalEmailDocuments } from './internal-email-documents.ts';

const pdf = new TextEncoder().encode('%PDF-1.4 original signed document');
const png = new Uint8Array([137,80,78,71,13,10,26,10,1,2,3]);
function storage() {
  const sourceFiles = new Map([['user/document.pdf', pdf], ['user/photo.png', png]]);
  const archived = new Map<string, Uint8Array>();
  let reads = 0;
  const source = { storage: { from: (bucket: string) => ({ download: async (path: string) => {
    if (bucket !== 'cadastros-temp-files') throw new Error('Bucket inesperado');
    reads++;
    return sourceFiles.has(path) ? {data:new Blob([sourceFiles.get(path)!]),error:null} : {data:null,error:{message:'not found or unauthorized'}};
  } }) } };
  const service = { storage: { from: (bucket: string) => {
    if (bucket !== 'contracts') throw new Error('Bucket inesperado');
    return {
      upload: async (path: string, bytes: Uint8Array) => { archived.set(path,bytes); return {error:null}; },
      download: async (path: string) => ({data: archived.has(path) ? new Blob([new Uint8Array(archived.get(path)!)]) : null, error: null}),
    };
  } } };
  return {source, service, sourceFiles, archived, reads:()=>reads};
}
async function rejects(fn:()=>Promise<unknown>, code:string) {
  try { await fn(); } catch(error) { if (String(error).includes(code)) return; throw error; }
  throw new Error(`Expected ${code}`);
}
Deno.test('fila conserva bytes PDF e PNG apos exclusao do temporario; arquivos repetidos nao duplicam', async () => {
  const s=storage();
  const documents=await snapshotEmailDocuments(s.service,s.source,'dependentes:operation',[
    {path:'user/document.pdf',name:'Contrato assinado.pdf'},
    {path:'user/photo.png',name:'Documento.png'},
    {path:'user/document.pdf',name:'Contrato assinado.pdf'},
  ]);
  if (documents.length!==2 || s.reads()!==2) throw new Error('Duplicacao');
  s.sourceFiles.clear();
  const attachments=await loadInternalEmailDocuments(s.service,{documentMode:'uploaded',documents});
  if (attachments[0].filename!=='Contrato assinado.pdf' || attachments[1].contentType!=='image/png') throw new Error('Metadados perdidos');
  if (String(attachments[0].content)!==String(pdf) || String(attachments[1].content)!==String(png)) throw new Error('Arquivo alterado');
  s.archived.set(documents[0].storagePath,png);
  await rejects(()=>loadInternalEmailDocuments(s.service,{documentMode:'uploaded',documents}),'EMAIL_DOCUMENT_HASH_MISMATCH');
});
Deno.test('anexos ausentes, inacessiveis, invalidos e jobs antigos nao geram aceite substituto', async () => {
  const s=storage();
  await rejects(()=>snapshotEmailDocuments(s.service,s.source,'op',[]),'EMAIL_DOCUMENT_REQUIRED');
  await rejects(()=>snapshotEmailDocuments(s.service,s.source,'op',[{path:'other/missing.pdf',name:'missing.pdf'}]),'EMAIL_DOCUMENT_UNAVAILABLE');
  await rejects(()=>snapshotEmailDocuments(s.service,s.source,'op',[{path:'../private.pdf',name:'private.pdf'}]),'EMAIL_DOCUMENT_PATH_INVALID');
  s.sourceFiles.set('user/invalid.pdf',new TextEncoder().encode('<html>not a PDF</html>'));
  await rejects(()=>snapshotEmailDocuments(s.service,s.source,'op',[{path:'user/invalid.pdf',name:'invalid.pdf'}]),'EMAIL_DOCUMENT_INVALID');
  await rejects(()=>loadInternalEmailDocuments(s.service,{contract:{},storagePath:'internal/old/aceite.pdf'}),'EMAIL_DOCUMENT_SNAPSHOT_REQUIRED');
  if (s.archived.size) throw new Error('Arquivo invalido arquivado');
});
