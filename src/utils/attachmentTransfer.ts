import { Upload } from 'tus-js-client';
import { supabase } from '../lib/supabase';
import { validateFile, type UploadedFile } from './uploadFile';

export type AttachmentTransferStage = 'read' | 'validation' | 'upload';
export type RetainedAttachmentFile = File & { uploadOperationId?: string };

export class AttachmentTransferError extends Error {
  constructor(
    message: string,
    readonly stage: AttachmentTransferStage,
    readonly retryable: boolean,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'AttachmentTransferError';
  }
}

export interface AttachmentTransfer {
  read(): Promise<RetainedAttachmentFile>;
  send(onProgress: (percent: number) => void): Promise<UploadedFile>;
  dispose(): void;
}

interface AttachmentTarget {
  userId: string;
  bucket?: string;
  prefix?: string;
}

function storageEndpoint(): string {
  const url = new URL(import.meta.env.VITE_SUPABASE_URL);
  // Hosted Supabase recommends the direct storage hostname. Local and custom
  // hosts retain their configured origin instead of being rewritten.
  if (/^[^.]+\.supabase\.co$/.test(url.hostname)) {
    url.hostname = url.hostname.replace('.supabase.co', '.storage.supabase.co');
  }
  url.pathname = '/storage/v1/upload/resumable';
  url.search = '';
  url.hash = '';
  return url.toString();
}

function responseStatus(error: unknown): number | undefined {
  const response = (error as { originalResponse?: { getStatus?: () => number } } | null)?.originalResponse;
  return response?.getStatus?.();
}

function comparableMime(type: string | undefined): string | undefined {
  const mime = type?.split(';', 1)[0].trim().toLowerCase();
  return mime === 'image/jpg' ? 'image/jpeg' : mime;
}

function uploadFailure(error: unknown): AttachmentTransferError {
  if (error instanceof AttachmentTransferError) return error;
  // TUS wraps a rejected onBeforeRequest hook in a DetailedError.
  const causingError = (error as { causingError?: unknown } | null)?.causingError;
  if (causingError instanceof AttachmentTransferError) return causingError;
  const status = responseStatus(error);
  if (status === 401 || status === 403) {
    return new AttachmentTransferError(
      'Sua sessão expirou ou não tem permissão para enviar este arquivo. Entre novamente para continuar.',
      'upload', false, error,
    );
  }
  if (status === 413) {
    return new AttachmentTransferError('O servidor recusou o tamanho do arquivo. Selecione um arquivo de até 5 MB.', 'upload', false, error);
  }
  if (status === 415 || status === 400) {
    return new AttachmentTransferError('O servidor recusou o arquivo. Confira se o documento é JPG, PNG ou PDF e selecione-o novamente.', 'upload', false, error);
  }
  return new AttachmentTransferError('Não foi possível enviar o arquivo. Tente novamente.', 'upload', true, error);
}

/** One selection owns one materialized file, one object path and one TUS upload.
 * Retrying is exclusively driven by send(); nothing is retried automatically.
 * The bytes live only while this transfer is retained by the open form.
 */
export function createAttachmentTransfer(file: File, target: AttachmentTarget): AttachmentTransfer {
  const bucket = target.bucket ?? 'cadastros-temp-files';
  const operationId = (file as RetainedAttachmentFile).uploadOperationId ?? crypto.randomUUID();
  const safeName = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9.-]/g, '_').replace(/_{2,}/g, '_').toLowerCase();
  const path = [target.userId, target.prefix?.replace(/^\/+|\/+$/g, ''), `${operationId}_${safeName}`]
    .filter(Boolean).join('/');
  let disposed = false;
  let materialized: RetainedAttachmentFile | null = null;
  let reading: Promise<RetainedAttachmentFile> | null = null;
  let sending: Promise<UploadedFile> | null = null;
  let upload: Upload | null = null;
  let result: UploadedFile | null = null;
  let resolveAttempt: ((value: UploadedFile) => void) | null = null;
  let rejectAttempt: ((error: unknown) => void) | null = null;
  let rejectDisposed: (error: AttachmentTransferError) => void = () => {};
  const disposal = new Promise<never>((_, reject) => { rejectDisposed = reject; });
  // A transfer may be disposed before read()/send() has been requested.
  void disposal.catch(() => {});
  const progressListeners = new Set<(percent: number) => void>();
  const reported = new WeakSet<AttachmentTransferError>();

  const cancellation = () => new AttachmentTransferError('Envio cancelado.', 'upload', false);
  const assertActive = () => { if (disposed) throw cancellation(); };
  const report = (error: AttachmentTransferError) => {
    if (reported.has(error)) return;
    reported.add(error);
    // Do not log the TUS request/error object: it can contain authorization
    // headers. Preserve safe diagnostic context and retain cause in the error.
    console.error('Attachment transfer failed', {
      operationId, stage: error.stage, retryable: error.retryable,
      status: responseStatus(error.cause), fileType: file.type, fileSize: file.size,
      reason: error.message,
      ...(error.stage === 'read' && error.cause && typeof error.cause === 'object' ? {
        readErrorName: String((error.cause as Error).name).slice(0, 80),
        readErrorMessage: String((error.cause as Error).message).slice(0, 500),
      } : {}),
    });
  };
  const read = (): Promise<RetainedAttachmentFile> => {
    if (disposed) return Promise.reject(cancellation());
    if (materialized) return Promise.resolve(materialized);
    if (reading) return reading;
    reading = Promise.race([(async () => {
      const validation = validateFile(file);
      if (!validation.valid) throw new AttachmentTransferError(validation.error!, 'validation', false);
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationId)) {
        throw new AttachmentTransferError('Não foi possível recuperar a identificação do anexo. Selecione o arquivo novamente.', 'validation', false);
      }
      try {
        // Force the browser to read the provider's bytes now. Wrapping the
        // original File in a Blob/File does not guarantee an independent copy.
        const bytes = await file.arrayBuffer();
        assertActive();
        if (bytes.byteLength !== file.size || bytes.byteLength === 0) {
          throw new Error('O arquivo não pôde ser lido integralmente.');
        }
        materialized = Object.assign(new File([bytes], file.name, { type: file.type, lastModified: file.lastModified }), { uploadOperationId: operationId });
        return materialized;
      } catch (error) {
        if (disposed) throw cancellation();
        throw new AttachmentTransferError('Não foi possível acessar o arquivo selecionado. Selecione-o novamente para continuar.', 'read', false, error);
      }
    })(), disposal]).catch(error => {
      if (!disposed) report(error);
      throw error;
    }).finally(() => { reading = null; });
    return reading;
  };

  const sessionToken = async (): Promise<string> => {
    const { data, error } = await supabase.auth.getSession();
    assertActive();
    if (error || !data.session?.access_token || data.session.user.id !== target.userId) {
      throw new AttachmentTransferError('Sua sessão mudou ou expirou. Entre novamente para continuar.', 'upload', false, error);
    }
    return data.session.access_token;
  };

  const complete = () => {
    if (disposed || !materialized) return;
    result = { nome: materialized.name, path, mime: materialized.type, size: materialized.size };
    progressListeners.forEach(listener => listener(100));
    resolveAttempt?.(result);
  };

  const fail = (error: unknown) => {
    if (disposed) return;
    const failure = uploadFailure(error);
    report(failure);
    rejectAttempt?.(failure);
  };

  const onUploadError = async (error: unknown) => {
    if (disposed) return;
    // A completed creation-with-upload response can be lost. Reusing the same
    // UUID path then returns 409. Confirm that exact object, never overwrite it
    // or manufacture a new path to conceal the conflict.
    if (responseStatus(error) === 409 && materialized) {
      try {
        await sessionToken();
        const { data, error: infoError } = await supabase.storage.from(bucket).info(path);
        assertActive();
        if (infoError) throw infoError;
        if (!materialized || data.size !== materialized.size || comparableMime(data.contentType) !== comparableMime(materialized.type)) {
          throw new AttachmentTransferError('O documento encontrado no servidor não corresponde ao arquivo selecionado. Selecione o documento novamente.', 'upload', false);
        }
        console.info('Attachment upload confirmed after conflict', { operationId });
        complete();
        return;
      } catch (confirmationError) {
        if (disposed) return;
        if (confirmationError instanceof AttachmentTransferError) {
          fail(confirmationError);
          return;
        }
        fail(new AttachmentTransferError('Não foi possível confirmar o arquivo no servidor. Tente novamente; o arquivo permanece selecionado.', 'upload', true, confirmationError));
        return;
      }
    }
    fail(error);
  };

  return {
    read,
    send(onProgress) {
      if (disposed) return Promise.reject(cancellation());
      if (result) { onProgress(100); return Promise.resolve(result); }
      progressListeners.add(onProgress);
      if (sending) return sending;
      sending = Promise.race([(async () => {
        const bytesFile = await read();
        assertActive();
        // Check once per explicit attempt and again before every HTTP request.
        await sessionToken();
        return new Promise<UploadedFile>((resolve, reject) => {
          resolveAttempt = resolve;
          rejectAttempt = reject;
          try {
            if (!upload) {
              upload = new Upload(bytesFile, {
                endpoint: storageEndpoint(),
                retryDelays: null,
                chunkSize: 6 * 1024 * 1024,
                uploadDataDuringCreation: true,
                storeFingerprintForResuming: false,
                removeFingerprintOnSuccess: true,
                headers: { 'x-upsert': 'false' },
                metadata: { bucketName: bucket, objectName: path, contentType: bytesFile.type, cacheControl: '3600' },
                onBeforeRequest: async request => {
                  request.setHeader('authorization', `Bearer ${await sessionToken()}`);
                },
                onProgress: (sent, total) => {
                  if (!disposed && total > 0) progressListeners.forEach(listener => listener(Math.min(99, Math.round(sent / total * 100))));
                },
                onSuccess: complete,
                onError: error => { void onUploadError(error); },
              });
            }
            upload.start();
          } catch (error) { fail(error); }
        });
      })(), disposal]).catch(error => {
        if (error instanceof AttachmentTransferError) {
          if (!disposed) report(error);
          throw error;
        }
        const failure = uploadFailure(error);
        if (!disposed) report(failure);
        throw failure;
      }).finally(() => {
        sending = null;
        resolveAttempt = null;
        rejectAttempt = null;
        progressListeners.clear();
      });
      return sending;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rejectDisposed(cancellation());
      rejectAttempt?.(cancellation());
      progressListeners.clear();
      materialized = null;
      const currentUpload = upload;
      upload = null;
      if (currentUpload) {
        // Abort transport only; do not delete a completed document or issue a
        // background termination mutation when the form closes.
        void currentUpload.abort(false).catch(() => {
          console.error('Attachment transport could not be aborted', { operationId });
        });
      }
    },
  };
}
