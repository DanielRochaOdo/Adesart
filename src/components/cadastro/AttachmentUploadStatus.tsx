import { useEffect, useRef } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import type { AttachmentUploadState } from '../../utils/attachmentUploadController';

interface Props {
  state?: AttachmentUploadState;
  onRetry: () => void;
  onChooseFile: () => void;
  disabled?: boolean;
}

export function AttachmentUploadStatus({ state, onRetry, onChooseFile, disabled = false }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const needsAction = state?.status === 'error' || state?.status === 'ready';
  useEffect(() => {
    if (!needsAction) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const revealAction = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const element = action.current;
        if (!element) return;
        const rect = element.getBoundingClientRect();
        const top = (viewport?.offsetTop ?? 0) + 16;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 96;
        if (rect.top >= top && rect.bottom <= bottom) return;
        let parent = element.parentElement;
        while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
        const options: ScrollToOptions = {
          top: (rect.top + rect.bottom) / 2 - (top + bottom) / 2,
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        };
        if (parent) parent.scrollBy(options);
        else window.scrollBy(options);
      });
    };
    revealAction();
    viewport?.addEventListener('resize', revealAction);
    return () => { cancelAnimationFrame(frame); viewport?.removeEventListener('resize', revealAction); };
  }, [needsAction]);

  if (!state) return null;
  const busy = state.status === 'reading' || state.status === 'uploading' || state.status === 'saving';
  const completed = state.status === 'completed';
  const Icon = busy ? Loader2 : completed ? CheckCircle2 : AlertCircle;
  return (
    <div ref={container} className={`mt-3 scroll-mb-32 rounded-xl border p-3 sm:p-4 ${needsAction
      ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-100'
      : 'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100'}`}>
      <div role="status" aria-live="polite" aria-atomic="true">
        <div className="flex items-start gap-2">
          <Icon aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 ${busy ? 'animate-spin' : ''}`} />
          <div className="min-w-0">
            <p className="break-all text-sm font-semibold">{state.fileName}</p>
            <p className="mt-1 text-sm leading-relaxed">{state.message}</p>
          </div>
        </div>
        {state.status === 'uploading' && (
          <div className="mt-3">
            <progress aria-label="Progresso do envio" max={100} value={state.progress} className="h-2 w-full accent-emerald-600" />
            <p className="mt-1 text-right text-xs">{Math.floor(state.progress)}%</p>
          </div>
        )}
        {state.warning && <p className="mt-2 text-sm font-medium">{state.warning}</p>}
      </div>
      {needsAction && (
        <div className="mt-3 flex flex-col gap-2">
          {state.canRetry && <button ref={action} type="button" onClick={onRetry} disabled={disabled}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-3 text-base font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600">
            <RefreshCw aria-hidden="true" className="h-5 w-5" />Tentar novamente
          </button>}
          <button ref={state.canRetry ? undefined : action} type="button" onClick={onChooseFile} disabled={disabled}
            className="min-h-12 w-full rounded-lg border border-current px-4 py-3 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
            {state.canRetry ? 'Trocar arquivo' : 'Selecionar arquivo novamente'}
          </button>
        </div>
      )}
    </div>
  );
}
