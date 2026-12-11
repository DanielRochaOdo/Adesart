import { Button } from '../Button';

export function ConclusaoCadastroNotice({ message, onClose }: { message: string; onClose: () => void }) {
  return <div className="vm-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
    <div role="dialog" aria-modal="true" aria-labelledby="conclusao-cadastro-title" className="vm-glass-modal w-full max-w-lg space-y-4 rounded-2xl p-6">
      <h2 id="conclusao-cadastro-title" className="vm-page-title text-xl font-bold">Inclusão concluída</h2>
      <p role="status" className="vm-page-title">{message}</p>
      <Button autoFocus onClick={onClose}>Fechar</Button>
    </div>
  </div>;
}
