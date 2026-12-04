import type { UploadedFile } from './uploadFile';
import type { AttachmentTransfer } from './attachmentTransfer';

export interface AttachmentUploadState {
  status: 'reading' | 'ready' | 'uploading' | 'saving' | 'error' | 'completed';
  fileName: string;
  progress: number;
  message: string;
  canRetry: boolean;
  warning?: string;
}

export interface AttachmentUploadOptions {
  userId: string;
  bucket?: string;
  prefix?: string;
  autoStart?: boolean;
  onPrepared?: (file: File) => Promise<void>;
  onUploaded: (uploaded: UploadedFile, file: File) => Promise<void>;
}

interface Entry {
  transfer: AttachmentTransfer;
  options: AttachmentUploadOptions;
  state: AttachmentUploadState;
  file?: File;
  uploaded?: UploadedFile;
  prepared: boolean;
  running?: Promise<boolean>;
}

type TransferFactory = (file: File, options: AttachmentUploadOptions) => AttachmentTransfer;
type StateListener = (states: Record<string, AttachmentUploadState>) => void;

// One retained transfer per attachment slot. A successful transfer is never
// repeated when only the association with the cadastro needs to be retried.
export class AttachmentUploadController {
  private entries = new Map<string, Entry>();

  constructor(private createTransfer: TransferFactory, private notify: StateListener) {}

  private emit() {
    this.notify(Object.fromEntries([...this.entries].map(([key, entry]) => [key, { ...entry.state }])));
  }

  private current(key: string, entry: Entry) {
    return this.entries.get(key) === entry;
  }

  start = (key: string, file: File, options: AttachmentUploadOptions): Promise<boolean> => {
    const previous = this.entries.get(key);
    if (previous?.running) return previous.running;
    // Recovery effects must not replace a newer selection or restart a failure.
    if (previous && options.autoStart === false) return Promise.resolve(true);
    previous?.transfer.dispose();
    const entry: Entry = {
      transfer: this.createTransfer(file, options), options, prepared: false,
      state: { status: 'reading', fileName: file.name, progress: 0, message: 'Preparando o arquivo…', canRetry: false },
    };
    this.entries.set(key, entry);
    this.emit();
    return this.run(key, entry, options.autoStart === false);
  };

  retry = (key: string): Promise<boolean> => {
    const entry = this.entries.get(key);
    if (!entry) return Promise.resolve(false);
    if (entry.running) return entry.running;
    if (!entry.state.canRetry) return Promise.resolve(false);
    return this.run(key, entry, false);
  };

  clear = (key: string) => {
    const entry = this.entries.get(key);
    this.entries.delete(key);
    entry?.transfer.dispose();
    this.emit();
  };

  dispose = () => {
    const entries = [...this.entries.values()];
    this.entries.clear();
    entries.forEach((entry) => entry.transfer.dispose());
  };

  private run(key: string, entry: Entry, prepareOnly: boolean): Promise<boolean> {
    const execution = this.execute(key, entry, prepareOnly);
    entry.running = execution;
    void execution.finally(() => { if (entry.running === execution) entry.running = undefined; });
    return execution;
  }

  private async execute(key: string, entry: Entry, prepareOnly: boolean): Promise<boolean> {
    let stage: 'read' | 'upload' | 'saving' = entry.uploaded ? 'saving' : 'read';
    const update = (state: Partial<AttachmentUploadState>) => {
      if (!this.current(key, entry)) return;
      entry.state = { ...entry.state, ...state };
      this.emit();
    };
    try {
      update({ status: entry.file ? 'uploading' : 'reading', canRetry: false });
      entry.file ??= await entry.transfer.read();
      if (!this.current(key, entry)) return false;
      if (!entry.prepared) {
        entry.prepared = true;
        try {
          await entry.options.onPrepared?.(entry.file);
        } catch (cause) {
          console.error('[AttachmentUpload] Falha ao guardar cópia local.', { stage: 'local-cache', reason: cause instanceof Error ? cause.message : 'Falha no armazenamento local' });
          update({ warning: 'O arquivo está preservado apenas nesta tela. Não foi possível guardar a cópia local; mantenha esta tela aberta até concluir.' });
        }
      }
      if (!this.current(key, entry)) return false;
      if (prepareOnly) {
        update({ status: 'ready', canRetry: true, message: 'Arquivo recuperado. Toque em “Tentar novamente” para concluir o envio.' });
        return true;
      }
      if (!entry.uploaded) {
        stage = 'upload';
        update({ status: 'uploading', message: 'Enviando…', canRetry: false });
        entry.uploaded = await entry.transfer.send((progress) => update({ progress }));
      }
      if (!this.current(key, entry)) return false;
      stage = 'saving';
      update({ status: 'saving', progress: 100, message: 'Confirmando o anexo…', canRetry: false });
      await entry.options.onUploaded(entry.uploaded, entry.file);
      if (!this.current(key, entry)) return false;
      update({ status: 'completed', message: 'Arquivo enviado.', canRetry: false, warning: undefined });
      return true;
    } catch (cause) {
      if (!this.current(key, entry)) return false;
      const failure = cause as { stage?: string; retryable?: boolean; message?: string; code?: string; status?: number } | null;
      const readable = Boolean(entry.file);
      const authFailure = ['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(failure?.code ?? '') || failure?.status === 401 || failure?.status === 403;
      const canRetry = readable && failure?.retryable !== false && !authFailure;
      let message: string;
      if (authFailure) {
        message = 'Não foi possível confirmar o anexo por um problema de sessão ou permissão. Entre novamente; se persistir, solicite a verificação do seu acesso.';
      } else if (failure?.stage === 'validation') {
        message = failure.message || 'Arquivo inválido. Selecione outro arquivo.';
      } else if (!readable) {
        message = 'Não foi possível acessar o arquivo selecionado. Selecione-o novamente para continuar.';
      } else if (stage === 'saving') {
        message = 'O arquivo foi enviado, mas não foi possível vinculá-lo ao cadastro. Toque em “Tentar novamente” para concluir sem reenviar o arquivo.';
      } else if (!canRetry) {
        message = failure?.message || 'Não foi possível enviar o arquivo. Verifique o formato e a permissão de acesso.';
      } else {
        message = 'Não foi possível enviar o arquivo. Ele está preservado nesta tela. Toque em “Tentar novamente”.';
      }
      // Transport causes may include authenticated request headers. The
      // transport logs its safe operation ID/status separately.
      console.error('[AttachmentUpload] Falha no anexo.', { stage, reason: failure?.message ?? 'Erro desconhecido' });
      update({ status: 'error', message, canRetry });
      return false;
    }
  }
}
