import { useCadastroPage, firstCadastroMonthDay, readCadastroDetail } from '../../hooks/useCadastroPage';
import { CadastroPageControls } from './CadastroPageControls';
import { Eye, Ban, User, Search, X, Filter, Trash2, Download } from 'lucide-react';
import { useState, useMemo, useEffect } from 'react';
import { Cadastro } from '../../hooks/useCadastros';
import { formatCPF, formatDate } from '../../lib/cpf';
import { AlreadyExistsModal } from './AlreadyExistsModal';
import { ExcluirCadastroModal } from './ExcluirCadastroModal';
import { Input } from '../Input';
import { Select } from '../Select';
import { Button } from '../Button';
import { useAuth } from '../../contexts/AuthContext';
import { CadastrosSupervisorView } from './CadastrosSupervisorView';
import { CadastrosGerenteView } from './CadastrosGerenteView';
import { supabase } from '../../lib/supabase';

interface CadastrosIncompletosListProps {
  revision?: number;
  onSelect: (cadastro: Cadastro) => void;
  onRefresh?: () => void;
}

interface StatusAdesao {
  id: string;
  nome: string;
  cor: string;
}

interface ClienteGroup {
  cpf: string;
  nome: string | null;
  cadastros: Cadastro[];
}

interface UserProfile {
  id: string;
  name: string;
}

export function CadastrosIncompletosList({ onSelect, onRefresh, revision = 0 }: CadastrosIncompletosListProps) {
  const { profile } = useAuth();
  const [viewERPData, setViewERPData] = useState<Cadastro | null>(null);
  const [cadastroParaExcluir, setCadastroParaExcluir] = useState<Cadastro | null>(null);
  const [statusList, setStatusList] = useState<StatusAdesao[]>([]);
  const [tipoBusca, setTipoBusca] = useState<'associado' | 'empresa'>('associado');
  const [tipoBuscaAplicada, setTipoBuscaAplicada] = useState<'associado' | 'empresa'>('associado');
  const [buscaNome, setBuscaNome] = useState('');
  const [buscaNomeAplicada, setBuscaNomeAplicada] = useState('');
  const [buscaCPF, setBuscaCPF] = useState('');
  const [buscaCPFAplicada, setBuscaCPFAplicada] = useState('');
  const [buscaCNPJ, setBuscaCNPJ] = useState('');
  const [buscaCNPJAplicada, setBuscaCNPJAplicada] = useState('');
  const [buscaCodigo, setBuscaCodigo] = useState('');
  const [buscaCodigoAplicada, setBuscaCodigoAplicada] = useState('');
  const [dataInicio, setDataInicio] = useState(firstCadastroMonthDay);
  const [dataFim, setDataFim] = useState('');
  const [dataInicioAplicada, setDataInicioAplicada] = useState(firstCadastroMonthDay);
  const [dataFimAplicada, setDataFimAplicada] = useState('');
  const [tipoFiltro, setTipoFiltro] = useState<'todos' | 'cadastro' | 'inclusao_dependente'>('todos');
  const [tipoFiltroAplicado, setTipoFiltroAplicado] = useState<'todos' | 'cadastro' | 'inclusao_dependente'>('todos');
  const [statusAdesaoFiltro, setStatusAdesaoFiltro] = useState('');
  const [statusAdesaoFiltroAplicado, setStatusAdesaoFiltroAplicado] = useState('');
  const [vendedorFiltro, setVendedorFiltro] = useState('');
  const [vendedorFiltroAplicado, setVendedorFiltroAplicado] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const page = useCadastroPage({
    status: 'pendentes', busca: tipoBuscaAplicada, nome: buscaNomeAplicada.trim(),
    cpf: buscaCPFAplicada.replace(/\D/g, ''), cnpj: buscaCNPJAplicada.replace(/\D/g, ''), codigo: buscaCodigoAplicada.trim(),
    tipo: tipoFiltroAplicado === 'todos' ? '' : tipoFiltroAplicado,
    vendedor: vendedorFiltroAplicado, status_adesao: statusAdesaoFiltroAplicado,
    inicio: dataInicioAplicada, fim: dataFimAplicada,
  }, revision);
  const cadastros = page.items;
  const [exporting, setExporting] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const openDetail = async (cadastro: Cadastro, show: (row: Cadastro) => void) => {
    setDetailError(null);
    try { show(await readCadastroDetail(cadastro.id)); }
    catch (error) { console.error('[cadastros.detail]', error); setDetailError('Nao foi possivel carregar os detalhes.'); }
  };


  // "adesoes_pendentes" e "incompleto" representam a mesma fila na tela.

  const vendedoresUnicos = users.map(user => [user.id, user.name] as const);

  useEffect(() => {
    fetchStatus();
    fetchUsers();
    setDefaultDateFilter();
  }, []);

  const setDefaultDateFilter = () => {
    const firstDayStr = firstCadastroMonthDay();

    setDataInicio(firstDayStr);
    setDataInicioAplicada(firstDayStr);
  };

  const fetchStatus = async () => {
    try {
      const { data, error } = await supabase
        .from('status_adesoes')
        .select('*')
        .order('ordem', { ascending: true });

      if (error) throw error;
      setStatusList(data || []);
    } catch (error) {
      console.error('Error fetching status:', error);
    }
  };

  const fetchUsers = async () => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, name')
        .order('name', { ascending: true });

      if (error) throw error;
      setUsers(data || []);
    } catch (error) {
      console.error('Error fetching users:', error);
    }
  };


  const handleAplicarFiltros = () => {
    setTipoBuscaAplicada(tipoBusca);
    setBuscaNomeAplicada(buscaNome);
    setBuscaCPFAplicada(buscaCPF);
    setBuscaCNPJAplicada(buscaCNPJ);
    setBuscaCodigoAplicada(buscaCodigo);
    setDataInicioAplicada(dataInicio);
    setDataFimAplicada(dataFim);
    setTipoFiltroAplicado(tipoFiltro);
    setStatusAdesaoFiltroAplicado(statusAdesaoFiltro);
    setVendedorFiltroAplicado(vendedorFiltro);
  };

  const handleChangeStatus = async (cadastroId: string, statusId: string) => {
    try {
      const { error } = await supabase
        .from('cadastros')
        .update({ status_adesao_id: statusId })
        .eq('id', cadastroId);

      if (error) throw error;

      page.refresh();
      if (onRefresh) {
        await onRefresh();
      }
    } catch (error) {
      console.error('Error updating status:', error);
      alert('Erro ao atualizar status');
    }
  };

  const handleExcluirCadastro = async (motivo: string) => {
    if (!cadastroParaExcluir) return;

    const { data: session } = await supabase.auth.getSession();
    if (!session?.session?.access_token) {
      throw new Error('Usuário não autenticado');
    }

    const response = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/excluir-cadastro`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          cadastroId: cadastroParaExcluir.id,
          motivoExclusao: motivo,
        }),
      }
    );

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Erro ao excluir cadastro');
    }

    if (onRefresh) {
      await onRefresh();
    }
  };

  const cadastrosFiltrados = cadastros;

  const handleExportarXlsx = async () => {
    if (cadastrosFiltrados.length === 0) {
      return;
    }

    setExporting(true);
    setDetailError(null);
    try {
    const XLSX = await import('xlsx');

    const allRows = await page.exportAll();
    const linhas = allRows.map((cadastro) => {
      const statusAdesao = statusList.find((status) => status.id === cadastro.status_adesao_id);
      const exibirCpf = cadastro.cpf && !cadastro.cpf.includes('-');
      const tipoCadastroLabel = cadastro.tipo_cadastro === 'inclusao_dependente' ? 'Inclusão de Dependente' : 'Cadastro';

      return {
        tipo: tipoCadastroLabel,
        nome: cadastro.nome || 'Nome não informado',
        cpf: exibirCpf ? formatCPF(cadastro.cpf as string) : '',
        nascimento: cadastro.data_nascimento ? formatDate(cadastro.data_nascimento) : '',
        empresa: cadastro.empresa_nome || '',
        cnpj: cadastro.empresa_cnpj || '',
        vendedor: cadastro.vendedor_nome || '',
        bloqueado: cadastro.motivo_bloqueio ? 'Sim' : 'Não',
        motivo_bloqueio: cadastro.motivo_bloqueio || '',
        status_adesao: statusAdesao?.nome || '',
        atualizado_em: new Date(cadastro.updated_at).toLocaleString('pt-BR'),
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(linhas);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'AdesoesPendentes');

    const dataAtual = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `adesões-pendentes-${dataAtual}.xlsx`);
    } finally { setExporting(false); }
  };


  const clientesGrouped: ClienteGroup[] = useMemo(() => {
    const clientesMap = new Map<string, Cadastro[]>();

    cadastrosFiltrados.forEach((cadastro) => {
      // Use CPF como chave, ou o ID do cadastro se CPF for null (para inclusões de dependente)
      const chave = cadastro.cpf || cadastro.id;
      if (!clientesMap.has(chave)) {
        clientesMap.set(chave, []);
      }
      clientesMap.get(chave)!.push(cadastro);
    });

    const groups: ClienteGroup[] = [];
    clientesMap.forEach((cads, chave) => {
      groups.push({
        cpf: chave, // Pode ser CPF ou ID
        nome: cads[0].nome,
        cadastros: cads,
      });
    });

    return groups.sort((a, b) => {
      const nomeA = a.nome || '';
      const nomeB = b.nome || '';
      return nomeA.localeCompare(nomeB);
    });
  }, [cadastrosFiltrados]);

  // Paginação
  const clientesPaginados = clientesGrouped;


  const limparFiltros = () => {
    setTipoBusca('associado');
    setTipoBuscaAplicada('associado');
    setBuscaNome('');
    setBuscaNomeAplicada('');
    setBuscaCPF('');
    setBuscaCPFAplicada('');
    setBuscaCNPJ('');
    setBuscaCNPJAplicada('');
    setBuscaCodigo('');
    setBuscaCodigoAplicada('');
    setDataInicio('');
    setDataFim('');
    setDataInicioAplicada('');
    setDataFimAplicada('');
    setTipoFiltro('todos');
    setTipoFiltroAplicado('todos');
    setStatusAdesaoFiltro('');
    setStatusAdesaoFiltroAplicado('');
    setVendedorFiltro('');
    setVendedorFiltroAplicado('');
    setDefaultDateFilter();
  };

  const temFiltrosAtivos = buscaNomeAplicada || buscaCPFAplicada || buscaCNPJAplicada || buscaCodigoAplicada || dataInicioAplicada || dataFimAplicada || tipoFiltroAplicado !== 'todos' || statusAdesaoFiltroAplicado || vendedorFiltroAplicado;

  return (
    <>
      <div className="vm-cadastro-card mb-4 rounded-3xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <Search className="w-5 h-5 text-slate-500" />
          <h3 className="vm-page-title font-semibold">Filtros</h3>
          {temFiltrosAtivos && (
            <button
              onClick={limparFiltros}
              className="ml-auto text-sm text-emerald-600 hover:text-emerald-700 flex items-center gap-1"
            >
              <X className="w-4 h-4" />
              Limpar filtros
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          <Select
            label="Tipo de Busca"
            value={tipoBusca}
            onChange={(e) => {
              setTipoBusca(e.target.value as 'associado' | 'empresa');
              setBuscaNome('');
              setBuscaCPF('');
              setBuscaCNPJ('');
              setBuscaCodigo('');
            }}
          >
            <option value="associado">Associado</option>
            <option value="empresa">Empresa</option>
          </Select>

          {tipoBusca === 'associado' ? (
            <>
              <div className="relative">
                <Input
                  label="Nome"
                  value={buscaNome}
                  onChange={(e) => setBuscaNome(e.target.value)}
                  placeholder="Nome do associado/dependente"
                />
                {buscaNome && (
                  <button
                    onClick={() => setBuscaNome('')}
                    className="absolute right-2 top-9 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="relative">
                <Input
                  label="CPF"
                  value={buscaCPF}
                  onChange={(e) => setBuscaCPF(e.target.value)}
                  placeholder="CPF"
                />
                {buscaCPF && (
                  <button
                    onClick={() => setBuscaCPF('')}
                    className="absolute right-2 top-9 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="relative">
                <Input
                  label="Nome"
                  value={buscaNome}
                  onChange={(e) => setBuscaNome(e.target.value)}
                  placeholder="Nome da empresa"
                />
                {buscaNome && (
                  <button
                    onClick={() => setBuscaNome('')}
                    className="absolute right-2 top-9 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="relative">
                <Input
                  label="CNPJ"
                  value={buscaCNPJ}
                  onChange={(e) => setBuscaCNPJ(e.target.value)}
                  placeholder="CNPJ"
                />
                {buscaCNPJ && (
                  <button
                    onClick={() => setBuscaCNPJ('')}
                    className="absolute right-2 top-9 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="relative">
                <Input
                  label="Código"
                  value={buscaCodigo}
                  onChange={(e) => setBuscaCodigo(e.target.value)}
                  placeholder="Código da empresa"
                />
                {buscaCodigo && (
                  <button
                    onClick={() => setBuscaCodigo('')}
                    className="absolute right-2 top-9 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </>
          )}

          <Select
            label="Tipo"
            value={tipoFiltro}
            onChange={(e) => setTipoFiltro(e.target.value as typeof tipoFiltro)}
          >
            <option value="todos">Todos</option>
            <option value="cadastro">Cadastro</option>
            <option value="inclusao_dependente">Inclusão</option>
          </Select>

          <Select
            label="Status da Adesão"
            value={statusAdesaoFiltro}
            onChange={(e) => setStatusAdesaoFiltro(e.target.value)}
          >
            <option value="">Todos os Status</option>
            {statusList.map((status) => (
              <option key={status.id} value={status.id}>
                {status.nome}
              </option>
            ))}
          </Select>

          {profile?.role !== 'VENDEDOR' && (
            <Select
              label="Vendedor"
              value={vendedorFiltro}
              onChange={(e) => setVendedorFiltro(e.target.value)}
            >
              <option value="">Todos</option>
              {vendedoresUnicos.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          )}

          <Input
            type="date"
            label="Data Início"
            value={dataInicio}
            onChange={(e) => setDataInicio(e.target.value)}
          />

          <Input
            type="date"
            label="Data Fim"
            value={dataFim}
            onChange={(e) => setDataFim(e.target.value)}
          />

          <div className="flex items-end">
            <Button
              onClick={() => void handleExportarXlsx().catch(error => { console.error("[cadastros.export]", error); setDetailError("Exportacao nao concluida. Nenhum arquivo parcial foi gerado."); })}
              disabled={exporting || page.loading || cadastrosFiltrados.length === 0}
              className="w-full flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Exportando...' : 'Exportar'}
            </Button>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <Button onClick={handleAplicarFiltros} className="flex items-center gap-2">
            <Filter className="w-4 h-4" />
            Filtrar
          </Button>

          <div className="vm-muted-text text-sm">
            Nesta pagina: {cadastrosFiltrados.length}
          </div>
        </div>
      </div>

      <CadastroPageControls page={page} />
      {detailError && <p role="alert" className="text-red-600">{detailError}</p>}
      {page.loading || page.error ? null : profile?.role === 'SUPERVISOR' ? (
        <CadastrosSupervisorView cadastros={cadastros} statusFilter="incompleto" onSelect={(row) => void openDetail(row, onSelect)} />
      ) : profile?.role === 'GERENTE' ? (
        <CadastrosGerenteView cadastros={cadastros} statusFilter="incompleto" onSelect={(row) => void openDetail(row, onSelect)} />
      ) : cadastrosFiltrados.length === 0 ? (
        <div className="vm-cadastro-card rounded-3xl p-12">
          <div className="text-center">
            <Search className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <p className="text-slate-500">Nenhum cadastro encontrado com os filtros aplicados</p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
        {clientesPaginados.map((cliente) => (
          <div key={cliente.cpf} className="vm-cadastro-list-card rounded-3xl">
            <div className="vm-link-group-head border-b p-4">
              <div className="flex items-center gap-3">
                <User className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="vm-page-title font-semibold">
                    {cliente.nome || 'Nome não informado'}
                  </h3>
                  {/* Exibe CPF apenas se não for um UUID (cadastros normais) */}
                  {cliente.cpf && !cliente.cpf.includes('-') && (
                    <p className="vm-muted-text text-sm">CPF: {formatCPF(cliente.cpf)}</p>
                  )}
                  {/* Para inclusão de dependente sem CPF, não exibe nada */}
                </div>
                <span className="ml-auto px-2 py-1 bg-amber-100 text-amber-700 text-xs font-semibold rounded-full">
                  {cliente.cadastros.length} {cliente.cadastros.length === 1 ? 'adesão' : 'adesões'}
                </span>
              </div>
            </div>

            <div className="p-4 space-y-3">
              {cliente.cadastros.map((cadastro, idx) => {
                const isBlocked = !!cadastro.motivo_bloqueio;
                const hasERPData = cadastro.has_erp_data === true;
                const statusAdesao = statusList.find(s => s.id === cadastro.status_adesao_id);

                return (
                  <div
                    key={`${cliente.cpf}-${cadastro.id}-${idx}`}
                    className="vm-cadastro-subcard rounded-2xl p-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-3 mb-2 flex-wrap">
                          {cadastro.empresa_nome && (
                            <span className="text-sm font-medium text-slate-700">
                              {cadastro.empresa_nome}
                            </span>
                          )}
                          {cadastro.tipo_cadastro === 'inclusao_dependente' && (
                            <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-medium bg-blue-50 text-blue-600">
                              Inclusão de Dependente
                            </span>
                          )}
                          {isBlocked && (
                            <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-medium bg-red-50 text-red-600">
                              <Ban className="w-3 h-3 mr-1" />
                              Bloqueado
                            </span>
                          )}
                        </div>

                        <div className="vm-muted-text space-y-1 text-sm">
                          {cadastro.data_nascimento && (
                            <p>
                              <span className="font-medium">Nascimento:</span>{' '}
                              {formatDate(cadastro.data_nascimento)}
                            </p>
                          )}
                          {cadastro.empresa_cnpj && (
                            <p>
                              <span className="font-medium">CNPJ:</span> {cadastro.empresa_cnpj}
                            </p>
                          )}
                          {cadastro.vendedor_nome && (
                            <p>
                              <span className="font-medium">Vendedor:</span> {cadastro.vendedor_nome}
                            </p>
                          )}
                          {isBlocked && (
                            <p className="text-red-600 text-xs">
                              <span className="font-semibold">Motivo:</span> {cadastro.motivo_bloqueio}
                            </p>
                          )}
                          <p className="text-xs text-slate-500">
                            Atualizado em {new Date(cadastro.updated_at).toLocaleString('pt-BR')}
                          </p>
                        </div>

                        <div className="mt-3">
                          <label className="block text-xs font-medium text-slate-600 mb-1">
                            Status da Adesão
                          </label>
                          <select
                            value={cadastro.status_adesao_id || ''}
                            onChange={(e) => handleChangeStatus(cadastro.id, e.target.value)}
                            className="w-full sm:w-auto px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            style={{
                              backgroundColor: statusAdesao?.cor || '#6B7280',
                            }}
                          >
                            <option value="" style={{ color: '#000', backgroundColor: '#fff' }}>
                              Selecione um status
                            </option>
                            {statusList.map((status) => (
                              <option
                                key={status.id}
                                value={status.id}
                                style={{ color: '#000', backgroundColor: '#fff' }}
                              >
                                {status.nome}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex-shrink-0 flex gap-2">
                        {hasERPData && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void openDetail(cadastro, setViewERPData);
                            }}
                            className="p-2 text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"
                            title="Ver dados do ERP"
                          >
                            <Eye className="w-5 h-5" />
                          </button>
                        )}
                        {(profile?.role === 'VENDEDOR' || profile?.role === 'ADESIONISTA') && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setCadastroParaExcluir(cadastro);
                            }}
                            className="p-2 text-red-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                            title="Excluir adesão"
                          >
                            <Trash2 className="w-5 h-5" />
                          </button>
                        )}
                        {!isBlocked && (
                          <button
                            onClick={() => void openDetail(cadastro, onSelect)}
                            className="vm-glass-secondary rounded-lg px-4 py-2 text-sm font-medium text-emerald-700 dark:text-emerald-300"
                          >
                            Continuar →
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        </div>
      )}

      {cadastroParaExcluir && (
        <ExcluirCadastroModal
          onClose={() => setCadastroParaExcluir(null)}
          onConfirm={handleExcluirCadastro}
          titularNome={cadastroParaExcluir.nome || 'Nome não informado'}
        />
      )}

      {viewERPData && viewERPData.erp_dados_associado && (
        <AlreadyExistsModal
          cpf={viewERPData.cpf ? formatCPF(viewERPData.cpf) : 'Sem CPF'}
          summary={(viewERPData.erp_dados_associado as any).summary || {
            empresa: null,
            codigo: null,
            nomeFantasiaDaEmpresa: null,
          }}
          dados={(viewERPData.erp_dados_associado as any).dados}
          onClose={() => setViewERPData(null)}
        />
      )}
    </>
  );
}
