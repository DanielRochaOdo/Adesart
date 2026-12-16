import { useState, useEffect, useRef } from 'react';
import { Layout } from '../components/Layout';
import { CadastroConfigGate } from '../components/cadastro/CadastroConfigGate';
import { NovoCadastroCard } from '../components/cadastro/NovoCadastroCard';
import { CadastrosIncompletosList } from '../components/cadastro/CadastrosIncompletosList';
import { CadastrosCompletosList } from '../components/cadastro/CadastrosCompletosList';
import { CadastroModal } from '../components/cadastro/CadastroModal';
import { InclusaoDependenteModal } from '../components/cadastro/InclusaoDependenteModal';
import { ContinuarInclusaoDependenteModal } from '../components/cadastro/ContinuarInclusaoDependenteModal';
import { LinkCadastroCard } from '../components/cadastro/LinkCadastroCard';
import { LinksGeradosList } from '../components/cadastro/LinksGeradosList';
import { LinkPendenciasList } from '../components/cadastro/LinkPendenciasList';
import { useCadastros, Cadastro as CadastroType } from '../hooks/useCadastros';
import { Plus, FileText, CheckCircle, UserPlus, Link as LinkIcon, ClipboardList } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';

interface CadastroPageState {
  activeTab: 'novo' | 'link' | 'dependente' | 'incompletos' | 'completos' | 'link_pendencias';
  selectedCadastroId: string | null;
  showInclusaoDependente: boolean;
}

export function Cadastro() {
  const pageStateHydratedRef = useRef(false);

  const { profile } = useAuth();
  const { stats, loadingStats, statsError, refresh } = useCadastros();
  const [listRevision, setListRevision] = useState(0);
  const [activeTab, setActiveTab] = useState<'novo' | 'link' | 'dependente' | 'incompletos' | 'completos' | 'link_pendencias'>('novo');
  const [selectedCadastro, setSelectedCadastro] = useState<CadastroType | null>(null);
  const [showInclusaoDependente, setShowInclusaoDependente] = useState(false);
  const [linkListReloadKey, setLinkListReloadKey] = useState(0);
  const [linkPendenciasReloadKey, setLinkPendenciasReloadKey] = useState(0);
  const [linkPendenciasCount, setLinkPendenciasCount] = useState(0);
  const [selectedCadastroReturnTab, setSelectedCadastroReturnTab] = useState<'incompletos' | 'link_pendencias'>('incompletos');


  useEffect(() => {
    if (!profile?.id || pageStateHydratedRef.current) return;

    const storageKey = `cadastro-page-state:${profile.id}`;

    const restorePageState = async () => {
      try {
        const stored = localStorage.getItem(storageKey);
        if (!stored) {
          pageStateHydratedRef.current = true;
          return;
        }

        const pageState = JSON.parse(stored) as CadastroPageState;
        setActiveTab(pageState.activeTab || 'novo');
        setShowInclusaoDependente(Boolean(pageState.showInclusaoDependente));

        if (pageState.selectedCadastroId) {
          const { data, error } = await supabase
            .from('cadastros')
            .select('*')
            .eq('id', pageState.selectedCadastroId)
            .maybeSingle();

          if (!error && data) {
            setSelectedCadastro(data as CadastroType);
          }
        }
      } catch (err) {
        console.error('[Cadastro] Erro ao restaurar estado da página:', err);
      } finally {
        pageStateHydratedRef.current = true;
      }
    };

    void restorePageState();
  }, [profile?.id]);

  useEffect(() => {
    if (!profile?.id || !pageStateHydratedRef.current) return;

    const storageKey = `cadastro-page-state:${profile.id}`;
    const pageState: CadastroPageState = {
      activeTab,
      selectedCadastroId: selectedCadastro?.id || null,
      showInclusaoDependente,
    };

    localStorage.setItem(storageKey, JSON.stringify(pageState));
  }, [profile?.id, activeTab, selectedCadastro?.id, showInclusaoDependente]);


  useEffect(() => {
    if (!profile?.id) return;

    let cancelled = false;

    const loadLinkPendenciasCount = async () => {
      const { count, error: countError } = await supabase
        .from('link_pendencias')
        .select('id', { count: 'exact', head: true })
        .in('status', ['aguardando_analise', 'pronto_erp', 'enviando', 'erro_envio']);

      if (countError) {
        console.error('[Cadastro] Erro ao carregar contador de Link Pendências:', countError);
        return;
      }

      if (!cancelled) {
        setLinkPendenciasCount(count || 0);
      }
    };

    void loadLinkPendenciasCount();

    return () => {
      cancelled = true;
    };
  }, [profile?.id, linkPendenciasReloadKey]);

  const handleNewCadastroSuccess = async (cadastro: CadastroType, isBlocked: boolean = false) => {
    await refresh();
    setListRevision(value => value + 1);

    if (!isBlocked) {
      setSelectedCadastro(cadastro);
    } else {
      setActiveTab('incompletos');
    }
  };

  const handleTabChange = (tab: 'novo' | 'link' | 'dependente' | 'incompletos' | 'completos' | 'link_pendencias') => {

    setActiveTab(tab);
  };

  const handleSelectCadastro = (cadastro: CadastroType) => {
    setSelectedCadastroReturnTab('incompletos');
    setSelectedCadastro(cadastro);
  };

  const handleSelectLinkPendingCadastro = (cadastro: CadastroType) => {
    setSelectedCadastroReturnTab('link_pendencias');
    setSelectedCadastro(cadastro);
  };

  const handleCloseModal = () => {
    setSelectedCadastro(null);
    setActiveTab(selectedCadastroReturnTab);
    if (selectedCadastroReturnTab === 'link_pendencias') {
      setLinkPendenciasReloadKey((prev) => prev + 1);
    }
  };

  const handleModalSuccess = () => {
    void refresh();
    setListRevision(value => value + 1);
    setSelectedCadastro(null);
    setActiveTab(selectedCadastroReturnTab);
    if (selectedCadastroReturnTab === 'link_pendencias') {
      setLinkPendenciasReloadKey((prev) => prev + 1);
    }
  };

  return (
    <Layout>
      <CadastroConfigGate editingEnrollment={selectedCadastro !== null || showInclusaoDependente}>
      <div className="vm-cadastro-page min-w-0 w-full max-w-full space-y-3 overflow-x-clip sm:space-y-4 md:space-y-6">
        <header className="vm-cadastro-hero flex min-w-0 flex-col gap-4 rounded-3xl p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <div className="vm-dashboard-icon hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 sm:flex">
              <ClipboardList className="h-6 w-6" />
            </div>
            <div>
              <div className="mb-2 hidden items-center rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-300 sm:inline-flex">
                Operação comercial
              </div>
              <h1 className="vm-page-title text-3xl font-bold tracking-tight sm:text-3xl">Cadastros</h1>
              <p className="vm-muted-text mt-1 text-base sm:text-sm">
                Consulte CPF, gere adesões e acompanhe todo o fluxo de cadastro.
              </p>
              <div className="mt-3 hidden flex-wrap gap-2 text-xs sm:flex">
                <span className="vm-dashboard-pill rounded-full px-2.5 py-1">
                  {statsError ?? (loadingStats ? 'Consultando...' : `${stats.cadastro_incompletos + stats.inclusao_incompletos} pendente(s)`)}
                </span>
                <span className="vm-dashboard-pill rounded-full px-2.5 py-1">
                  {statsError ?? (loadingStats ? 'Consultando...' : `${stats.cadastro_enviados + stats.inclusao_enviados} cadastrada(s)`)}
                </span>
              </div>
            </div>
          </div>
        </header>

        <div className="vm-cadastro-tabs -mx-1 flex overflow-x-auto rounded-2xl p-1 sm:mx-0">
          <button
            onClick={() => handleTabChange('novo')}
            data-cadastro-action="novo"
            className={`vm-cadastro-tab flex-1 sm:flex-none flex items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold sm:px-4 sm:py-3 sm:text-sm whitespace-nowrap ${
              activeTab === 'novo' ? 'vm-cadastro-tab-active' : ''
            }`}
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-2 sm:mr-2" />
            <span className="hidden xs:inline">Nova Adesão</span>
            <span className="xs:hidden">Nova Adesão</span>
          </button>
          <button
            onClick={() => handleTabChange('link')}
            data-cadastro-action="link"
            className={`vm-cadastro-tab flex-1 sm:flex-none flex items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold sm:px-4 sm:py-3 sm:text-sm whitespace-nowrap ${
              activeTab === 'link' ? 'vm-cadastro-tab-active' : ''
            }`}
          >
            <LinkIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-2 sm:mr-2" />
            <span>Link</span>
          </button>
          <button
            onClick={() => {
              handleTabChange('dependente');
              setShowInclusaoDependente(true);
            }}
            data-cadastro-action="dependente"
            className={`vm-cadastro-tab flex-1 sm:flex-none flex items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold sm:px-4 sm:py-3 sm:text-sm whitespace-nowrap ${
              activeTab === 'dependente' ? 'vm-cadastro-tab-active' : ''
            }`}
          >
            <UserPlus className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-2 sm:mr-2" />
            <span className="hidden xs:inline">Incluir Dep.</span>
            <span className="xs:hidden">Incluir Dep.</span>
          </button>
          <button
            onClick={() => handleTabChange('incompletos')}
            data-cadastro-action="pendentes"
            className={`vm-cadastro-tab flex-1 sm:flex-none flex items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold sm:px-4 sm:py-3 sm:text-sm whitespace-nowrap ${
              activeTab === 'incompletos' ? 'vm-cadastro-tab-active' : ''
            }`}
          >
            <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-2 sm:mr-2" />
            <span className="hidden sm:inline">Adesões Pendentes</span>
            <span className="sm:hidden">Pendentes</span>
            {!loadingStats && !statsError && (stats.cadastro_incompletos + stats.inclusao_incompletos) > 0 && (
              <span className="vm-tab-badge-warning ml-2 rounded-full px-2 py-0.5 text-xs font-extrabold">
                {stats.cadastro_incompletos + stats.inclusao_incompletos}
              </span>
            )}
          </button>
          <button
            onClick={() => handleTabChange('completos')}
            data-cadastro-action="cadastradas"
            className={`vm-cadastro-tab flex-1 sm:flex-none flex items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold sm:px-4 sm:py-3 sm:text-sm whitespace-nowrap ${
              activeTab === 'completos' ? 'vm-cadastro-tab-active' : ''
            }`}
          >
            <CheckCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-2 sm:mr-2" />
            <span className="hidden xs:inline">Cadastradas</span>
            <span className="xs:hidden">Cadastradas</span>
            {!loadingStats && !statsError && (stats.cadastro_enviados + stats.inclusao_enviados) > 0 && (
              <span className="vm-tab-badge-success ml-2 rounded-full px-2 py-0.5 text-xs font-extrabold">
                {stats.cadastro_enviados + stats.inclusao_enviados}
              </span>
            )}
          </button>
          <button
            onClick={() => handleTabChange('link_pendencias')}
            data-cadastro-action="link-pendencias"
            className={`vm-cadastro-tab flex-1 sm:flex-none flex items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold sm:px-4 sm:py-3 sm:text-sm whitespace-nowrap ${
              activeTab === 'link_pendencias' ? 'vm-cadastro-tab-active' : ''
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-2 sm:mr-2" />
            <span>Link Pendências</span>
            {linkPendenciasCount > 0 && (
              <span className="vm-tab-badge-warning ml-2 rounded-full px-2 py-0.5 text-xs font-extrabold">
                {linkPendenciasCount}
              </span>
            )}
          </button>
        </div>

          <div className="pb-4 sm:pb-8">
            {activeTab === 'novo' && (
              <div className="max-w-2xl">
                <NovoCadastroCard onSuccess={handleNewCadastroSuccess} />
              </div>
            )}
            {activeTab === 'link' && (
              <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)] gap-6 items-start">
                <LinkCadastroCard onGenerated={() => setLinkListReloadKey((prev) => prev + 1)} />
                <div className="min-w-0">
                  <LinksGeradosList reloadKey={linkListReloadKey} />
                </div>
              </div>
            )}
            {activeTab === 'dependente' && (
              <div className="max-w-2xl">
                <div className="vm-cadastro-card rounded-2xl p-6">
                  <h3 className="vm-page-title mb-2 text-lg font-semibold">
                    Inclusão de Dependente
                  </h3>
                  <p className="vm-muted-text mb-4 text-sm">
                    Clique no botão para buscar um responsável financeiro e adicionar novos dependentes.
                  </p>
                  <button
                    onClick={() => setShowInclusaoDependente(true)}
                    className="vm-glass-primary flex items-center gap-2 rounded-lg px-4 py-2 font-medium text-white"
                  >
                    <UserPlus className="w-4 h-4" />
                    Iniciar Inclusão
                  </button>
                </div>
              </div>
            )}
            {activeTab === 'incompletos' && (
              <CadastrosIncompletosList
                 revision={listRevision}
                onSelect={handleSelectCadastro}
                onRefresh={() => { setListRevision(value => value + 1); void refresh(); }}
              />
            )}
            {activeTab === 'completos' && (
              <CadastrosCompletosList  revision={listRevision} />
            )}
            {activeTab === 'link_pendencias' && (
              <LinkPendenciasList
                reloadKey={linkPendenciasReloadKey}
                onSelectCadastro={handleSelectLinkPendingCadastro}
                onCountChange={setLinkPendenciasCount}
              />
            )}
          </div>

        {selectedCadastro && selectedCadastro.tipo_cadastro === 'inclusao_dependente' && (
          <ContinuarInclusaoDependenteModal
            cadastro={selectedCadastro}
            onClose={handleCloseModal}
            onSuccess={handleModalSuccess}
          />
        )}

        {selectedCadastro && selectedCadastro.tipo_cadastro !== 'inclusao_dependente' && (
          <CadastroModal
            cadastro={selectedCadastro}
            onClose={handleCloseModal}
            onSuccess={handleModalSuccess}
          />
        )}

        {showInclusaoDependente && (
          <InclusaoDependenteModal
            onClose={() => {
              setShowInclusaoDependente(false);
              setActiveTab('novo');
            }}
            onSuccess={() => {
              refresh();
              setShowInclusaoDependente(false);
              setActiveTab('novo');
            }}
          />
        )}
      </div>
      </CadastroConfigGate>
    </Layout>
  );
}
