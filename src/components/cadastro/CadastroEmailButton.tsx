import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mail } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { validHolderEmail } from '../../lib/holderEmail';
import { cadastroEmailRequest, cadastroEmailStatus, type CadastroEmailContext, type CadastroEmailSend } from '../../lib/cadastroEmail';
import { useAuth } from '../../contexts/AuthContext';

export function CadastroEmailButton({ cadastroId }: { cadastroId: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={event => { event.stopPropagation(); setOpen(true); }}
      title="Enviar ou reenviar e-mail" aria-label="Enviar ou reenviar e-mail"
      className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-emerald-700 hover:bg-emerald-50">
      <Mail className="h-4 w-4" /><span>E-mail</span>
    </button>
    {open && <CadastroEmailDialog cadastroId={cadastroId} onClose={() => setOpen(false)} />}
  </>;
}

function CadastroEmailDialog({ cadastroId, onClose }: { cadastroId: string; onClose: () => void }) {
  const { profile } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const busyRef = useRef(false);
  const intent = useRef({ signature: '', id: crypto.randomUUID() });
  const uploads = useRef<Array<{ path: string; name: string }>>([]);
  const [context, setContext] = useState<CadastroEmailContext | null>(null);
  const [email, setEmail] = useState('');
  const [mode, setMode] = useState<'none' | 'stored' | 'upload'>('none');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    cadastroEmailRequest<CadastroEmailContext>({ action: 'status', cadastroId }).then(value => {
      if (active) { setContext(value); setEmail(value.suggestedEmail); setMode(value.sourceJobId ? 'stored' : 'none'); }
    }).catch(failure => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [cadastroId]);

  const refresh = async () => {
    setLoading(true); setError(''); setContext(null);
    try { setContext(await cadastroEmailRequest<CadastroEmailContext>({ action: 'status', cadastroId })); }
    catch (failure) { setError((failure as Error).message); }
    finally { setLoading(false); }
  };
  const send = async () => {
    if (busyRef.current) return;
    if (!validHolderEmail(email)) { setError('Informe um e-mail válido.'); return; }
    if (mode === 'upload' && !files.length) { setError('Selecione o contrato ou escolha enviar sem anexos.'); return; }
    if (files.some(file => file.size > 5 * 1024 * 1024) || files.reduce((total, file) => total + file.size, 0) > 15 * 1024 * 1024 || files.length > 10) {
      setError('Use PDF, JPG ou PNG de até 5 MB por arquivo e 15 MB no total.'); return;
    }
    busyRef.current = true; setBusy(true); setError(''); setNotice('');
    try {
      if (mode === 'upload') {
        if (!profile?.id) throw new Error('Sessão indisponível. Entre novamente.');
        for (let index = uploads.current.length; index < files.length; index++) {
          const file = files[index];
          const path = `${profile.id}/email/${crypto.randomUUID()}/${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
          const { error: uploadError } = await supabase.storage.from('cadastros-temp-files').upload(path, file, { upsert: false });
          if (uploadError) throw uploadError;
          uploads.current.push({ path, name: file.name });
        }
      }
      const payload = { email: email.trim().toLowerCase(), attachmentMode: mode,
        sourceJobId: mode === 'stored' ? context?.sourceJobId : undefined,
        documents: mode === 'upload' ? uploads.current : [] };
      const signature = JSON.stringify(payload);
      if (intent.current.signature !== signature) intent.current = { signature, id: crypto.randomUUID() };
      const result = await cadastroEmailRequest<CadastroEmailSend>({ action: 'send', cadastroId, ...payload, requestId: intent.current.id });
      setNotice(result.message);
      // A received response confirms this intent; a later click explicitly requests another delivery.
      if (result.delivery.queued || result.delivery.status === 'failed') intent.current = { signature: '', id: crypto.randomUUID() };
      await refresh();
    } catch (failure) { setError((failure as Error).message); }
    finally { busyRef.current = false; setBusy(false); }
  };

  return createPortal(<dialog ref={dialog} aria-labelledby={`cadastro-email-${cadastroId}`}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-xl backdrop:bg-black/60">
    <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <h2 id={`cadastro-email-${cadastroId}`} className="text-xl font-semibold">Enviar ou reenviar e-mail</h2>
      <p className="my-3 text-sm">A adesão já está concluída. Informe o destinatário deste envio. O anexo é opcional.</p>
      <label className="block text-sm font-medium">E-mail do destinatário
        <input type="email" required value={email} disabled={busy || loading} autoComplete="email"
          onChange={event => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-400 p-3" />
      </label>
      <label className="mt-4 block text-sm font-medium">Anexos
        <select value={mode} disabled={busy || loading} onChange={event => setMode(event.target.value as typeof mode)} className="mt-1 w-full rounded-lg border border-slate-400 p-3">
          <option value="none">Enviar sem anexos</option>
          {context?.sourceJobId && <option value="stored">Usar documentos disponíveis</option>}
          <option value="upload">Anexar contrato</option>
        </select>
      </label>
      {mode === 'stored' && <p className="mt-2 break-words text-sm">{context?.documents.join(', ')}</p>}
      {mode === 'upload' && <label className="mt-3 block text-sm">Contrato em PDF, JPG ou PNG (até 5 MB por arquivo, 15 MB no total)
        <input type="file" accept=".pdf,.jpg,.jpeg,.png" multiple disabled={busy} className="mt-2 block w-full"
          onChange={event => { setFiles(Array.from(event.target.files || [])); uploads.current = []; }} />
      </label>}
      <p className="mt-3 text-sm text-slate-600">O endereço e os anexos informados aqui serão usados apenas neste envio.</p>
      {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-emerald-900">{notice}</p>}
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" disabled={busy} onClick={onClose} className="rounded-lg border px-4 py-2">Fechar</button>
        <button type="submit" disabled={busy || loading || !context} className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-50">{busy ? 'Preparando…' : 'Enviar e-mail'}</button>
      </div>
    </form>
    <div className="mt-6 border-t pt-4">
      <div className="flex items-center justify-between"><h3 className="font-semibold">Últimos envios</h3>
        <button type="button" disabled={busy || loading} onClick={() => void refresh()} className="text-sm text-emerald-700">Atualizar situação</button></div>
      {context?.preparationError && <details className="mt-2 text-sm text-red-700"><summary>Houve uma falha no e-mail da conclusão. Você pode solicitar um novo envio acima.</summary>{context.preparationError}</details>}
      {loading ? <p className="mt-2 text-sm">Consultando…</p> : context?.history.length ? <ul className="mt-2 space-y-3">
        {context.history.map(job => <li key={job.id} className="break-words text-sm">
          <p>{cadastroEmailStatus[job.status] || job.status} · {job.email || 'Sem destinatário'}</p>
          <p className="text-xs text-slate-500">{new Date(job.sentAt || job.createdAt).toLocaleString('pt-BR')}</p>
          {job.error && <details className="text-red-700"><summary>Detalhes da falha</summary>{job.error}<p>Referência: {job.id}</p></details>}
        </li>)}
      </ul> : <p className="mt-2 text-sm">Nenhum envio registrado.</p>}
    </div>
  </dialog>, document.body);
}
