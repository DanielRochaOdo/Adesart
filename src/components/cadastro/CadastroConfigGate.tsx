import { useEffect, useState, type ReactNode } from 'react';
import { useConfigCadastro } from '../../contexts/ConfigCadastroContext';

interface CadastroConfigGateProps {
  children: ReactNode;
  editingEnrollment?: boolean;
}

/** Mantém o formulário montado para preservar rascunhos/anexos durante revalidações. */
export function CadastroConfigGate({ children, editingEnrollment = false }: CadastroConfigGateProps) {
  const { config, configLoading, configError, loadConfig } = useConfigCadastro();
  const [hasLoaded, setHasLoaded] = useState(false);
  useEffect(() => { if (config) setHasLoaded(true); }, [config]);
  useEffect(() => { void loadConfig().catch(() => undefined); }, [loadConfig]);
  // Desativar o fieldset durante a revalidação tira o foco e fecha o teclado no iOS.
  // O provedor invalida config em caso de falha, inclusive com a modal aberta.
  const blocked = !config || (configLoading && !editingEnrollment);
  return (
    <>
      {blocked && (
        <div role={configError ? 'alert' : 'status'} className="vm-settings-card mb-3 rounded-xl p-4">
          <p>{configError || 'Carregando configurações de cadastro…'}</p>
          {configError && <button type="button" disabled={configLoading}
            className="vm-glass-secondary mt-2 rounded-lg px-3 py-2"
            onClick={() => { void loadConfig(true).catch(() => undefined); }}>Tentar novamente</button>}
        </div>
      )}
      <fieldset disabled={blocked} hidden={!config} aria-busy={configLoading}
        {...(blocked ? { inert: '' } : {})} className="m-0 min-w-0 border-0 p-0">
        {(config || hasLoaded) && children}
      </fieldset>
    </>
  );
}
