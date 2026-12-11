import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { sha256 } from './public-flow.ts';

export type UploadedEmailDocument = { path: string; name: string };
export type EmailDocument = { storagePath: string; fileName: string; contentType: string; hash: string; size: number };

export const requestStorageClient = (req: Request, signal?: AbortSignal) => createClient(
  Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
  { global: { headers: { Authorization: req.headers.get('Authorization') || '' },
    ...(signal ? { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal }) } : {}),
  }, auth: { persistSession: false, autoRefreshToken: false } },
);

export async function snapshotEmailDocuments(service: any, source: any, operationKey: string, files: UploadedEmailDocument[]): Promise<EmailDocument[]> {
  if (!Array.isArray(files) || !files.length) throw new Error('EMAIL_DOCUMENT_REQUIRED:Anexe o documento da adesao antes de concluir.');
  const documents: EmailDocument[] = [];
  const seen = new Set<string>();
  const operationHash = await sha256(operationKey);
  let total = 0;
  for (const file of files) {
    const path = String(file?.path || '');
    if (!path || path.includes('\\') || path.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('EMAIL_DOCUMENT_PATH_INVALID');
    if (seen.has(path)) continue;
    seen.add(path);
    // Read with the operator's JWT: the service role must not bypass source access policies.
    const { data, error } = await source.storage.from('cadastros-temp-files').download(path);
    if (error || !data) throw new Error(`EMAIL_DOCUMENT_UNAVAILABLE:${error?.message || path}`);
    const bytes = new Uint8Array(await data.arrayBuffer());
    const extension = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d ? 'pdf'
      : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'jpg'
      : [137,80,78,71,13,10,26,10].every((b,i) => bytes[i] === b) ? 'png' : null;
    if (!extension || bytes.length > 5 * 1024 * 1024) throw new Error('EMAIL_DOCUMENT_INVALID:Use PDF, JPG ou PNG de ate 5 MB.');
    total += bytes.length;
    if (total > 15 * 1024 * 1024) throw new Error('EMAIL_DOCUMENT_TOTAL_TOO_LARGE:Os anexos do e-mail excedem 15 MB.');
    const hash = await sha256(bytes);
    const contentType = extension === 'pdf' ? 'application/pdf' : `image/${extension === 'jpg' ? 'jpeg' : 'png'}`;
    const storagePath = `internal-documents/${operationHash}/${hash}.${extension}`;
    const rawName = String(file.name || path.split('/').pop()).replace(/[\\/\r\n\x00-\x1f]/g, '_');
    const fileName = /\.(pdf|jpe?g|png)$/i.test(rawName) ? rawName : `${rawName}.${extension}`;
    // Content-addressed key: retries can only write the same bytes to this path.
    const { error: uploadError } = await service.storage.from('contracts').upload(storagePath, bytes, { contentType, upsert: true });
    if (uploadError) throw new Error(`EMAIL_DOCUMENT_SNAPSHOT_FAILED:${uploadError.message}`);
    documents.push({ storagePath, fileName, contentType, hash, size: bytes.length });
  }
  return documents;
}

export async function loadInternalEmailDocuments(service: any, payload: any) {
  if (payload.documentMode !== 'uploaded' || !Array.isArray(payload.documents) || !payload.documents.length) {
    throw new Error('EMAIL_DOCUMENT_SNAPSHOT_REQUIRED:Entrega antiga exige revisao dos anexos; aceite automatico desativado.');
  }
  return await Promise.all(payload.documents.map(async (document: EmailDocument) => {
    if (!document.storagePath?.startsWith('internal-documents/') || !document.hash) throw new Error('EMAIL_DOCUMENT_SNAPSHOT_INVALID');
    const { data, error } = await service.storage.from('contracts').download(document.storagePath);
    if (error || !data) throw new Error(`EMAIL_DOCUMENT_DOWNLOAD_FAILED:${error?.message || document.storagePath}`);
    const content = new Uint8Array(await data.arrayBuffer());
    if (await sha256(content) !== document.hash) throw new Error('EMAIL_DOCUMENT_HASH_MISMATCH');
    return { filename: document.fileName, content, contentType: document.contentType };
  }));
}
