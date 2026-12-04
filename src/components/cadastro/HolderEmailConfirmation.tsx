import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { validHolderEmail } from '../../lib/holderEmail';

function HolderEmailConfirmation({ initialEmail, onFinish }: {
  initialEmail: string; onFinish: (email: string | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  return createPortal(
    <dialog ref={dialog} aria-labelledby="confirm-holder-email-title"
      onCancel={event => { event.preventDefault(); onFinish(null); }}
      className="w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl backdrop:bg-black/60">
      <form onSubmit={event => {
        event.preventDefault();
        if (email.trim() && !validHolderEmail(email)) { setError('Informe um e-mail válido do titular ou deixe o campo vazio.'); return; }
        onFinish(email.trim().toLowerCase());
      }}>
        <h2 id="confirm-holder-email-title" className="text-xl font-semibold">Confirmar e-mail do titular</h2>
        <p className="my-4 text-sm">As boas-vindas e os documentos anexados na adesão serão enviados somente para o endereço confirmado abaixo. Confira o e-mail principal e corrija se necessário.</p>
        <p className="mb-4 text-sm">O e-mail é opcional. Se deixar vazio, a adesão será concluída sem envio de e-mail.</p>
        <label htmlFor="confirmed-holder-email" className="block text-sm font-medium">E-mail do titular (opcional)</label>
        <input id="confirmed-holder-email" type="email" autoFocus autoComplete="email"
          value={email} onChange={event => { setEmail(event.target.value); setError(''); }}
          className="mt-2 w-full rounded-lg border border-slate-400 bg-white p-3 text-slate-900" />
        {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" className="rounded-lg border px-4 py-2" onClick={() => onFinish(null)}>Voltar</button>
          <button type="submit" className="rounded-lg bg-emerald-700 px-4 py-2 text-white">{email.trim() ? 'Confirmar e concluir' : 'Concluir sem e-mail'}</button>
        </div>
      </form>
    </dialog>, document.body,
  );
}

export function useHolderEmailConfirmation() {
  const [initialEmail, setInitialEmail] = useState<string | null>(null);
  const pending = useRef<((email: string | null) => void) | null>(null);
  useEffect(() => () => { pending.current?.(null); pending.current = null; }, []);
  const finish = (email: string | null) => {
    const resolve = pending.current;
    pending.current = null;
    setInitialEmail(null);
    resolve?.(email);
  };
  return {
    confirmHolderEmail: (email: string) => new Promise<string | null>(resolve => {
      if (pending.current) { resolve(null); return; }
      if (!email.trim()) { resolve(''); return; }
      pending.current = resolve;
      setInitialEmail(email);
    }),
    emailConfirmationDialog: initialEmail === null ? null : <HolderEmailConfirmation initialEmail={initialEmail} onFinish={finish} />,
  };
}
