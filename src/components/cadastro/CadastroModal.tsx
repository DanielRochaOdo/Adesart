import { isPlanHidden } from '../../lib/planVisibility';
import { principalHolderEmail } from "../../lib/holderEmail";
import { useHolderEmailConfirmation } from './HolderEmailConfirmation';
import { useState, useEffect, useRef } from 'react';
import { X, Save, Send, Trash2, Loader2, Plus, Trash, ArrowLeft } from 'lucide-react';
import { Input } from '../Input';
import { DateInput } from '../DateInput';
import { Button } from '../Button';
import { Select } from '../Select';
import { Cadastro, useCadastros } from '../../hooks/useCadastros';
import { formatCPF, formatPhone, formatCEP, formatDate, removeCPFMask } from '../../lib/cpf';
import { CadastroFormData, buildERPPayload } from '../../lib/mappers';
import { DependentesSection, Dependente } from './DependentesSection';
import { useAuth } from '../../contexts/AuthContext';
import { useConfigCadastro } from '../../contexts/ConfigCadastroContext';
import { DependenteAtivoModal } from './DependenteAtivoModal';
import { SelectStatusModal } from './SelectStatusModal';
import { ParceiroInvalidoModal } from './ParceiroInvalidoModal';
import { EmpresaSearchCard } from './EmpresaSearchCard';
import { supabase } from '../../lib/supabase';
import { ERP_MAX_FILE_SIZE, UploadedFile, validateFile } from '../../utils/uploadFile';
import { useAttachmentUploads } from '../../hooks/useAttachmentUploads';
import { AttachmentUploadStatus } from './AttachmentUploadStatus';
import { clearPendingFile, loadPendingFile, savePendingFile } from '../../utils/pendingFileStore';
import { retainSelectedFile } from '../../utils/retainSelectedFile';
import { compressFileForErp } from '../../utils/compressErpFile';
import { clearDraft, loadDraft, saveBeforeFilePicker, saveDraft } from '../../utils/draftStorage';
import { refreshLinkPendingReadiness } from '../../lib/linkPending';
import { cadastroSendResult } from '../../lib/cadastroSendResult';
import { cadastroCepError } from '../../../supabase/functions/_shared/cadastro-address';

interface CadastroModalProps {
  cadastro: Cadastro;
  onClose: () => void;
  onSuccess: () => void;
}


interface Empresa {
  id: number;
  razaoSocial: string;
  nomeFantasia: string;
  cnpj: string;
  enderecoEmpresa: any;
  precoPlano: any[];
  exigeMatricula?: number;
  observacoes?: string;
  raw: any;
}

function isParceiroInvalidoMessage(message: string): boolean {
  const normalized = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  return normalized.includes('parceiro') && normalized.includes('invalido');
}

export function CadastroModal({ cadastro, onClose, onSuccess }: CadastroModalProps) {
  const { confirmHolderEmail, emailConfirmationDialog } = useHolderEmailConfirmation();
  const draftHydratedRef = useRef(false);
  const cadastroStateInitializedRef = useRef(false);
  const arquivoInputRef = useRef<HTMLInputElement>(null);
  const recoveryAttemptedRef = useRef<string | null>(null);
  const uploads = useAttachmentUploads();
  const { updateCadastro, enviarParaERP, deleteCadastro, canDelete, consultarEnderecoCEP, searchEmpresa } = useCadastros();
  const { profile } = useAuth();
  const { planos: planosMap, config } = useConfigCadastro();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [erpCompletion, setErpCompletion] = useState<ReturnType<typeof cadastroSendResult> | null>(null);
  const [loadingCEP, setLoadingCEP] = useState(false);
  const [loadingPlanos, setLoadingPlanos] = useState(true);
  const [cadastroFresh, setCadastroFresh] = useState<Cadastro | null>(null);
  const [dependentes, setDependentes] = useState<Dependente[]>([]);
  const [planosEmpresa, setPlanosEmpresa] = useState<any[]>([]);
  const [dependentesInicializados, setDependentesInicializados] = useState(false);
  const [dependentesAtivos, setDependentesAtivos] = useState<Array<{
    nome: string;
    cpf: string;
    empresa: string;
    situacao: string;
  }>>([]);
  const [showDependentesAtivosModal, setShowDependentesAtivosModal] = useState(false);
  const [showSelectStatusModal, setShowSelectStatusModal] = useState(false);
  const [showParceiroInvalidoModal, setShowParceiroInvalidoModal] = useState(false);
  const [selectedEmpresa, setSelectedEmpresa] = useState<Empresa | null>(null);
  const [arquivo, setArquivo] = useState<UploadedFile | null>(null);
  const [preparingFile, setPreparingFile] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const [attachmentNotice, setAttachmentNotice] = useState('');
  const [pendingCompressionFile, setPendingCompressionFile] = useState<File | null>(null);
  const [compressingFile, setCompressingFile] = useState(false);
  const uploadingFile = uploads.isBusy || preparingFile || compressingFile;
  const attachmentPending = uploads.hasPending || Boolean(pendingCompressionFile) || Boolean(attachmentError);
  const [novoContato, setNovoContato] = useState({ tipo: 'celular', valor: '' });
  const [currentStep, setCurrentStep] = useState<1 | 2>(1);
  const [draftInitialized, setDraftInitialized] = useState(false);
  const [dependenteEmEdicao, setDependenteEmEdicao] = useState(false);

  const funcionarioCadastroId = profile?.external_id ? parseInt(profile.external_id) : null;

  const cadastroAtual = cadastroFresh || cadastro;
  const isLinkPending = Boolean(cadastroAtual.link_pendencia_id);
  const erpFuncionarioCadastroId = isLinkPending
    ? Number(cadastroAtual.vendedor_codigo || 0) || null
    : funcionarioCadastroId;
  const [initialLoadComplete, setInitialLoadComplete] = useState(false);

  const [formData, setFormData] = useState({
    nome: cadastro.nome || '',
    dataNascimento: cadastro.data_nascimento || '',
    sexo: cadastro.sexo_codigo || 0,
    contatos: (cadastro.contatos as Array<{ tipo: string; valor: string; principal?: boolean }>) || [],
    endereco: (cadastro.endereco as {
      cep: string;
      tipoLogradouro: string;
      logradouro: string;
      numero: string;
      complemento: string;
      bairro: string;
      cidade: string;
      uf: string;
      idTipoLogradouro?: number;
      idBairro?: number;
      idMunicipio?: number;
      idUf?: number;
      ufSigla?: string;
    }) || {
      cep: '',
      tipoLogradouro: '',
      logradouro: '',
      numero: '',
      complemento: '',
      bairro: '',
      cidade: '',
      uf: '',
    },
    nomeMae: cadastro.nome_mae || '',
    numeroMatricula: cadastro.numero_matricula || '',
  });

  const getCadastroDraftData = () => ({
    formData,
    arquivo,
    dependentes,
    selectedEmpresa,
    novoContato,
    step: currentStep,
    currentTab: 0,
  });

  const getPlanoNome = (planoId?: number | null) => {
    if (!planoId) {
      return null;
    }

    const planoEmpresa = planosEmpresa.find((plano: any) => Number(plano.Plano) === Number(planoId));
    const planoMap = planosMap.find((plano) => Number(plano.plano_id) === Number(planoId));

    return planoEmpresa?.nomeExibicao || planoMap?.nome_exibicao || planoEmpresa?.NomeANS || `Plano ${planoId}`;
  };

  const planosSelecionadosResumo =
    Array.from(
      new Set(
        dependentes
          .map((dep) => getPlanoNome(dep.plano))
          .filter((plano): plano is string => Boolean(plano))
      )
    ).join(', ') || 'Nenhum plano selecionado';

  const clearCadastroDraft = () => {
    if (profile?.id) {
      clearDraft('cadastro-modal', profile.id, cadastro.id);
    }
  };

  const buildCadastroProgressData = (logContext?: 'save' | 'close') => {
    let dataNascimento = null;
    if (formData.dataNascimento && formData.dataNascimento.trim() !== '') {
      if (isValidISODate(formData.dataNascimento)) {
        dataNascimento = formData.dataNascimento;
      } else {
        const suffix = logContext === 'close' ? ' ao fechar' : '';
        console.warn(`[CadastroModal] Data de nascimento incompleta${suffix}, salvando como null:`, formData.dataNascimento);
      }
    }

    const editableData = {
      nome: formData.nome || null,
      data_nascimento: dataNascimento,
      sexo_codigo: formData.sexo !== '' && formData.sexo !== null && formData.sexo !== undefined ? formData.sexo : null,
      nome_mae: formData.nomeMae || null,
      numero_matricula: formData.numeroMatricula || null,
      contatos: formData.contatos,
      endereco: formData.endereco,
      dependentes,
      arquivo_path: arquivo ? arquivo.path : null,
      arquivo_nome: arquivo?.nome || cadastroAtual.arquivo_nome || null,
      arquivo_mime_type: arquivo?.mime || cadastroAtual.arquivo_mime_type || null,
      arquivo_tamanho: arquivo?.size || cadastroAtual.arquivo_tamanho || null,
    };

    if (isLinkPending) {
      return editableData;
    }

    return {
      ...editableData,
      empresa_id: selectedEmpresa?.id || cadastroAtual.empresa_id || null,
      empresa_codigo: selectedEmpresa?.id || cadastroAtual.empresa_codigo || null,
      empresa_nome: selectedEmpresa?.nomeFantasia || selectedEmpresa?.razaoSocial || cadastroAtual.empresa_nome || null,
      empresa_cnpj: selectedEmpresa?.cnpj || cadastroAtual.empresa_cnpj || null,
      empresa_exige_matricula:
        selectedEmpresa?.exigeMatricula ?? cadastroAtual.empresa_exige_matricula ?? null,
      empresa_raw: selectedEmpresa?.raw || cadastroAtual.empresa_raw || null,
      planos_raw:
        Array.isArray(selectedEmpresa?.precoPlano) && selectedEmpresa.precoPlano.length > 0
          ? selectedEmpresa.precoPlano
          : cadastroAtual.planos_raw || null,
      // Fluxos normais podem completar a atribuição do próprio vendedor.
      ...(profile?.role === 'VENDEDOR' && profile.id && profile.external_id &&
        (!cadastroAtual.vendedor_id || cadastroAtual.vendedor_id === profile.id) &&
        (!cadastroAtual.vendedor_codigo || cadastroAtual.vendedor_codigo === profile.external_id)
        ? {
            vendedor_id: profile.id,
            vendedor_codigo: profile.external_id,
            vendedor_nome: cadastroAtual.vendedor_nome || profile.name || null,
          }
        : {}),
    };
  };

  const persistCadastroProgress = async (logContext?: 'save' | 'close') => {
    const updated = await updateCadastro(cadastroAtual.id, buildCadastroProgressData(logContext));
    setCadastroFresh(updated as Cadastro);

    if (cadastroAtual.link_pendencia_id) {
      try {
        await refreshLinkPendingReadiness(cadastroAtual.link_pendencia_id, cadastroAtual.id);
      } catch (readinessError) {
        console.warn('[CadastroModal] Não foi possível recalcular a prontidão da pendência:', readinessError);
      }
    }

    return updated;
  };

  useEffect(() => {
    const fetchFreshCadastro = async () => {
      try {
        const { data, error } = await supabase
          .from('cadastros')
          .select('*')
          .eq('id', cadastro.id)
          .maybeSingle();

        if (error) {
          console.error('[CadastroModal] Erro ao buscar cadastro:', error);
          setInitialLoadComplete(true);
          return;
        }

        if (data) {
          setCadastroFresh(data as Cadastro);
          // Hydrate contacts before restoring the local draft and enabling editing.
          setFormData(prev => ({ ...prev, contatos: Array.isArray(data.contatos) ? data.contatos : [] }));
        }
      } catch (err) {
        console.error('[CadastroModal] ExceÃ§Ã£o ao buscar cadastro fresh:', err);
      } finally {
        setInitialLoadComplete(true);
      }
    };

    fetchFreshCadastro();
  }, [cadastro.id]);

  useEffect(() => {
    if (!profile?.id || draftInitialized || !initialLoadComplete || !dependentesInicializados || draftHydratedRef.current) {
      return;
    }

    const draft = loadDraft('cadastro-modal', profile.id, cadastro.id);

    if (draft) {
      if (draft.formData) {
        setFormData((prev) => ({
          ...prev,
          ...draft.formData,
          contatos: Array.isArray(draft.formData.contatos) ? draft.formData.contatos : prev.contatos,
          endereco: draft.formData.endereco
            ? { ...prev.endereco, ...draft.formData.endereco }
            : prev.endereco,
        }));
      }

      if (Array.isArray(draft.dependentes)) {
        setDependentes(draft.dependentes as Dependente[]);
      }

      if (draft.arquivo) {
        setArquivo(draft.arquivo as UploadedFile);
      }

      if (draft.selectedEmpresa) {
        setSelectedEmpresa(draft.selectedEmpresa as Empresa);
      }

      if (draft.novoContato) {
        setNovoContato(draft.novoContato as { tipo: string; valor: string });
      }

      if (draft.step === 2) {
        setCurrentStep(2);
      }
    }

    draftHydratedRef.current = true;
    setDraftInitialized(true);
  }, [profile?.id, draftInitialized, initialLoadComplete, dependentesInicializados, cadastro.id]);

  useEffect(() => {
    if (!profile?.id || !draftInitialized) {
      return;
    }

    saveDraft('cadastro-modal', getCadastroDraftData(), profile.id, cadastro.id);
  }, [profile?.id, draftInitialized, formData, arquivo, dependentes, selectedEmpresa, novoContato, currentStep, cadastro.id]);

  useEffect(() => {
    if (!initialLoadComplete || cadastroStateInitializedRef.current) {
      return;
    }

    try {
      if (!cadastroAtual) {
        console.warn('[CadastroModal] cadastroAtual nÃ£o disponÃ­vel');
        return;
      }

      if (cadastroAtual.dependentes && Array.isArray(cadastroAtual.dependentes) && cadastroAtual.dependentes.length > 0) {
        const dependentesNormalizados = (cadastroAtual.dependentes as any[]).map((dep: any) => {
          const tipoRaw = dep?.tipo ?? dep?.parentesco;
          const tipo = tipoRaw === null || tipoRaw === undefined || tipoRaw === '' ? 0 : Number(tipoRaw);

          const planoRaw = dep?.plano ?? dep?.codigoPlano ?? dep?.plano_codigo;
          const plano = planoRaw === null || planoRaw === undefined || planoRaw === '' ? 0 : Number(planoRaw);

          const sexoRaw = dep?.sexo ?? dep?.sexo_codigo ?? dep?.sexoCodigo;
          const sexo = sexoRaw === null || sexoRaw === undefined || sexoRaw === '' ? -1 : Number(sexoRaw);

          const sexoDescricao =
            dep?.sexoDescricao ||
            (sexo === 1 ? 'Masculino' : sexo === 0 ? 'Feminino' : '');

          return {
            tipo: Number.isFinite(tipo) ? tipo : 0,
            nome: dep?.nome ?? '',
            dataNascimento: dep?.dataNascimento ?? dep?.data_nascimento ?? '',
            cpf: removeCPFMask(String(dep?.cpf ?? '')),
            sexo: Number.isFinite(sexo) ? sexo : -1,
            sexoDescricao,
            plano: Number.isFinite(plano) ? plano : 0,
            planoValor: String(dep?.planoValor ?? dep?.valorPlano ?? dep?.plano_valor ?? '0,00'),
            nomeMae: dep?.nomeMae ?? dep?.nome_mae ?? '',
            carenciaAtendimento: 1,
            funcionarioCadastro: Number(dep?.funcionarioCadastro ?? erpFuncionarioCadastroId ?? 0) || 0,
          } as Dependente;
        });

        setDependentes(dependentesNormalizados);
        setDependentesInicializados(true);
      } else {
        setDependentesInicializados(true);
      }

      if (cadastroAtual.arquivo_path) {
        const fileName = cadastroAtual.arquivo_path.split('/').pop() || 'arquivo';
        setArquivo({
          nome: cadastroAtual.arquivo_nome || fileName,
          path: cadastroAtual.arquivo_path,
          mime: cadastroAtual.arquivo_mime_type || 'application/octet-stream',
          size: Number(cadastroAtual.arquivo_tamanho || 0)
        });
      }
      cadastroStateInitializedRef.current = true;
    } catch (err) {
      console.error('[CadastroModal] Erro ao inicializar dependentes:', err);
      setDependentesInicializados(true);
    }
  }, [initialLoadComplete, cadastroAtual]);

  useEffect(() => {
    try {
      if (!cadastroAtual) return;

      const lemitRaw = cadastroAtual.lemit_raw as { nome_mae?: string } | undefined;
      if (lemitRaw?.nome_mae && !cadastroAtual.nome_mae) {
        setFormData((prev) => ({ ...prev, nomeMae: lemitRaw.nome_mae || '' }));
      }
    } catch (err) {
      console.error('[CadastroModal] Erro ao processar lemit_raw:', err);
    }
  }, [cadastroAtual?.lemit_raw, cadastroAtual?.nome_mae]);

  useEffect(() => {
    if (cadastroAtual && cadastroAtual.empresa_id && cadastroAtual.empresa_nome) {
      const empresaRaw = cadastroAtual.empresa_raw as any;
      const observacoes = empresaRaw?.observacoes || empresaRaw?.observacao || '';

      setSelectedEmpresa({
        id: cadastroAtual.empresa_id,
        razaoSocial: empresaRaw?.razaoSocial || cadastroAtual.empresa_nome || '',
        nomeFantasia: empresaRaw?.nomeFantasia || cadastroAtual.empresa_nome || '',
        cnpj: empresaRaw?.cnpj || cadastroAtual.empresa_cnpj || '',
        enderecoEmpresa: empresaRaw?.enderecoEmpresa || null,
        precoPlano: empresaRaw?.precoPlano || cadastroAtual.planos_raw || [],
        exigeMatricula: empresaRaw?.exigeMatricula || cadastroAtual.empresa_exige_matricula,
        observacoes: observacoes,
        raw: empresaRaw || null,
      });
    }
  }, [cadastroAtual?.empresa_id, cadastroAtual?.empresa_nome, cadastroAtual?.empresa_raw]);

  useEffect(() => {
    const enrichPlanos = (planos: any[]) => {
      try {
        return planos.map(plano => {
          const mapeamento = planosMap.find(p => p.plano_id === plano.Plano);
          return {
            ...plano,
            nomeExibicao: mapeamento?.nome_exibicao || `Plano ${plano.Plano}`,
            registroProduto: mapeamento?.registro_produto,
          };
        });
      } catch (err) {
        console.error('[CadastroModal] Erro ao enriquecer planos:', err);
        return planos;
      }
    };

    const loadPlanos = async () => {
      try {
        setLoadingPlanos(true);

        if (!cadastroAtual || !cadastroAtual.id) {
          console.warn('[CadastroModal] cadastroAtual invÃ¡lido, abortando loadPlanos');
          setLoadingPlanos(false);
          return;
        }

        if (cadastroAtual.planos_raw && Array.isArray(cadastroAtual.planos_raw) && cadastroAtual.planos_raw.length > 0) {
          const planosEnriquecidos = enrichPlanos(cadastroAtual.planos_raw);
          setPlanosEmpresa(planosEnriquecidos);
          setLoadingPlanos(false);
          return;
        }

        if (cadastroAtual.empresa_id) {
          try {
            const empresaData = await searchEmpresa(cadastroAtual.empresa_id.toString(), 'id');

            if (empresaData.ok && empresaData.empresas && empresaData.empresas.length > 0) {
              const empresa = empresaData.empresas[0];
              const planos = empresa.precoPlano || [];

              if (planos.length > 0) {
                const planosEnriquecidos = enrichPlanos(planos);
                setPlanosEmpresa(planosEnriquecidos);

                await updateCadastro(cadastroAtual.id, {
                  planos_raw: planos,
                });
              } else {
                console.warn('[CadastroModal] âš ï¸ Empresa encontrada mas sem planos');
              }
            } else {
              console.warn('[CadastroModal] âš ï¸ Empresa nÃ£o encontrada ou resposta invÃ¡lida');
            }
          } catch (err) {
            console.error('[CadastroModal] âŒ Erro ao buscar planos da empresa:', err);
          }
        } else {
          console.warn('[CadastroModal] âš ï¸ Nenhum empresa_id disponÃ­vel');
        }
      } catch (err) {
        console.error('[CadastroModal] âŒ Erro geral em loadPlanos:', err);
      } finally {
        setLoadingPlanos(false);
      }
    };

    if (cadastroAtual && cadastroAtual.id && planosMap) {
      loadPlanos();
    } else {
      console.warn('[CadastroModal] CondiÃ§Ãµes para loadPlanos nÃ£o atendidas:', { cadastroAtual: !!cadastroAtual, id: cadastroAtual?.id, planosMap: !!planosMap });
      setLoadingPlanos(false);
    }
  }, [cadastroAtual.id, cadastroAtual.empresa_id, cadastroAtual.planos_raw, planosMap]);

  useEffect(() => {
    try {
      if (!cadastroAtual) return;

      const temDependentesSalvos = cadastroAtual.dependentes && Array.isArray(cadastroAtual.dependentes) && cadastroAtual.dependentes.length > 0;

      if (!dependentesInicializados || temDependentesSalvos || loadingPlanos) {
        return;
      }

      if (dependentes.length === 0 && cadastroAtual.cpf && planosEmpresa.length > 0) {
        const sexoDescricao = (formData.sexo === 1) ? 'Masculino' : (formData.sexo === 0) ? 'Feminino' : '';

        const responsavelComoDependente: Dependente = {
          tipo: 1,
          nome: formData.nome || '',
          dataNascimento: formData.dataNascimento || '',
          cpf: cadastroAtual.cpf,
          sexo: formData.sexo || 0,
          sexoDescricao: sexoDescricao,
          plano: 0,
          planoValor: '0,00',
          nomeMae: formData.nomeMae || '',
          carenciaAtendimento: 1,
          funcionarioCadastro: erpFuncionarioCadastroId || 0,
        };

        setDependentes([responsavelComoDependente]);
      }
    } catch (err) {
      console.error('[CadastroModal] Erro ao criar titular automÃ¡tico:', err);
    }
  }, [dependentesInicializados, planosEmpresa, cadastroAtual?.cpf, cadastroAtual?.dependentes, erpFuncionarioCadastroId, loadingPlanos, formData.sexo, formData.nome, formData.dataNascimento, formData.nomeMae, dependentes.length]);

  useEffect(() => {
    try {
      if (dependentes.length > 0 && dependentes[0].tipo === 1) {
        const sexoDescricao = (formData.sexo === 1) ? 'Masculino' : (formData.sexo === 0) ? 'Feminino' : '';

        setDependentes(prev => {
          const titularAtualizado = [...prev];
          titularAtualizado[0] = {
            ...titularAtualizado[0],
            nome: formData.nome || '',
            dataNascimento: formData.dataNascimento || '',
            sexo: formData.sexo || 0,
            sexoDescricao: sexoDescricao,
            nomeMae: formData.nomeMae || '',
          };
          return titularAtualizado;
        });
      }
    } catch (err) {
      console.error('[CadastroModal] Erro ao atualizar titular:', err);
    }
  }, [formData.nome, formData.dataNascimento, formData.sexo, formData.nomeMae]);


  const isValidISODate = (dateStr: string): boolean => {
    if (!dateStr) return true;
    const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
    return isoDateRegex.test(dateStr);
  };

  const handleEmpresaSelected = async (empresa: Empresa) => {
    if (isLinkPending) {
      setError('A empresa de origem da solicitação por link não pode ser alterada.');
      return;
    }

    setSelectedEmpresa(empresa);
    setError('');

    try {
      await updateCadastro(cadastroAtual.id, {
        empresa_id: empresa.id,
        empresa_codigo: empresa.id,
        empresa_nome: empresa.nomeFantasia || empresa.razaoSocial,
        empresa_cnpj: empresa.cnpj,
        empresa_exige_matricula: empresa.exigeMatricula || 0,
        empresa_raw: empresa.raw || empresa,
        planos_raw: empresa.precoPlano,
      });

      const { data, error } = await supabase
        .from('cadastros')
        .select('*')
        .eq('id', cadastroAtual.id)
        .maybeSingle();

      if (!error && data) {
        setCadastroFresh(data as Cadastro);
      }
    } catch (err) {
      console.error('Error updating empresa:', err);
      setError('Erro ao atualizar empresa do cadastro');
    }
  };

  const handleSave = async () => {
    if (dependenteEmEdicao) {
      setError('Salve ou cancele a edição do dependente antes de salvar o cadastro');
      return;
    }

    setError('');
    setSuccess('');
    setLoading(true);

    try {
      await persistCadastroProgress('save');

      setShowSelectStatusModal(true);
    } catch (err: any) {
      console.error('Error saving cadastro:', err);

      let errorMessage = 'Erro ao salvar cadastro';

      if (err?.code === '22007') {
        errorMessage = 'Erro: Data de nascimento invÃ¡lida. Por favor, preencha a data corretamente ou deixe em branco.';
      } else if (err instanceof Error) {
        errorMessage = err.message;
      } else if (err?.message) {
        errorMessage = err.message;
      }

      if (err?.code === '22007') {
        console.error('[CadastroModal] Erro de data invÃ¡lida:', err);
      } else {
        if (err?.details) {
          console.error('[CadastroModal] Detalhes do erro:', err.details);
        }
        if (err?.hint) {
          console.error('[CadastroModal] Dica:', err.hint);
        }
      }

      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const handleCloseWithSave = async () => {
    if (dependenteEmEdicao) {
      setError('Salve ou cancele a edição do dependente antes de fechar o cadastro');
      return;
    }

    setError('');
    setSuccess('');
    setLoading(true);

    try {
      await persistCadastroProgress('close');
      setShowSelectStatusModal(true);
    } catch (err: any) {
      console.error('Error saving cadastro on close:', err);
      setShowSelectStatusModal(true);
    } finally {
      setLoading(false);
    }
  };

  const handleStatusSelect = async (statusId: string) => {
    try {
      await updateCadastro(cadastroAtual.id, { status_adesao_id: statusId });
      setShowSelectStatusModal(false);
      clearCadastroDraft();
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Error updating status:', err);
      setError('Erro ao atualizar status');
      setShowSelectStatusModal(false);
    }
  };

  const handleStatusCancel = () => {
    setShowSelectStatusModal(false);
    clearCadastroDraft();
    onSuccess();
    onClose();
  };

  const uploadArquivoSelecionado = async (file: File, autoStart = true) => {
    if (!profile?.id) {
      setAttachmentError('Sua sessão não está disponível. Entre novamente para anexar o arquivo.');
      return false;
    }

    const userId = profile.id;
    const cadastroId = cadastroAtual.id;
    const pendingId = cadastroAtual.link_pendencia_id;
    setAttachmentError('');
    setAttachmentNotice('');
    setPendingCompressionFile(null);

    return uploads.start(cadastroId, file, {
      userId,
      bucket: 'cadastros-temp-files',
      prefix: `cadastros/${cadastroId}`,
      autoStart,
      onPrepared: (preparedFile) => savePendingFile(userId, 'cadastro-modal', cadastroId, preparedFile),
      onUploaded: async (uploadedFile, preparedFile) => {
        if (pendingId) {
          // The immutable path also identifies the version when only persistence
          // is retried, including a response lost after a successful insert.
          const { error: versionError } = await supabase
            .from('link_pendencia_files')
            .upsert({
              link_pendencia_id: pendingId,
              cadastro_id: cadastroId,
              bucket: 'cadastros-temp-files',
              arquivo_path: uploadedFile.path,
              arquivo_nome: uploadedFile.nome,
              mime_type: uploadedFile.mime || preparedFile.type,
              file_size_bytes: uploadedFile.size,
              uploaded_by: userId,
            }, {
              onConflict: 'link_pendencia_id,bucket,arquivo_path',
              ignoreDuplicates: true,
            });
          if (versionError) throw versionError;
        }

        const updated = await updateCadastro(cadastroId, {
          arquivo_path: uploadedFile.path,
          arquivo_nome: uploadedFile.nome,
          arquivo_mime_type: uploadedFile.mime || preparedFile.type,
          arquivo_tamanho: uploadedFile.size,
        });
        // Preserve the existing attachment until the new reference is committed.
        // Previous objects may still be referenced by document/email deliveries.
        setCadastroFresh(updated as Cadastro);
        setArquivo(uploadedFile);

        if (pendingId) {
          await refreshLinkPendingReadiness(pendingId, cadastroId);
        }

        try {
          await clearPendingFile(userId, 'cadastro-modal', cadastroId);
        } catch (cacheError) {
          console.error('[CadastroModal] Não foi possível limpar o arquivo temporário local:', cacheError);
          setAttachmentNotice('O arquivo foi enviado, mas a cópia temporária neste navegador não pôde ser removida.');
        }
      },
    });
  };

  useEffect(() => {
    if (!profile?.id || !initialLoadComplete || !draftInitialized) return;
    const recoveryKey = `${profile.id}:${cadastroAtual.id}`;
    if (recoveryAttemptedRef.current === recoveryKey) return;
    let active = true;
    setPreparingFile(true);

    void loadPendingFile(profile.id, 'cadastro-modal', cadastroAtual.id)
      .then(async (pendingFile) => {
        if (!active) return;
        recoveryAttemptedRef.current = recoveryKey;
        if (!pendingFile) return;
        // Restoring a local document never sends it without the user's retry.
        setCurrentStep(2);
        await uploadArquivoSelecionado(pendingFile, false);
      })
      .catch((cacheError) => {
        if (!active) return;
        console.error('[CadastroModal] Não foi possível recuperar o arquivo temporário local:', cacheError);
        setAttachmentNotice('Não foi possível verificar arquivos pendentes neste navegador. Se o documento não estiver listado, selecione-o novamente.');
      })
      .finally(() => {
        if (active) setPreparingFile(false);
      });

    return () => { active = false; };
  }, [profile?.id, cadastroAtual.id, initialLoadComplete, draftInitialized]);

  const handleArquivoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file || uploadingFile) return;

    setPreparingFile(true);
    setAttachmentError('');
    setAttachmentNotice('');
    setPendingCompressionFile(null);
    uploads.clear(cadastroAtual.id);
    try {
      const validation = validateFile(file);
      if (!validation.valid) {
        const supportedType = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'].includes(file.type);
        if (supportedType && file.size > ERP_MAX_FILE_SIZE) {
          // Materialize while the picker still owns its Android content URI.
          setPendingCompressionFile(await retainSelectedFile(file));
          setAttachmentError('O arquivo excede o limite de 5 MB aceito pelo ERP. Você pode comprimi-lo abaixo.');
        } else {
          setAttachmentError(validation.error || 'Arquivo inválido. Selecione PDF, JPG ou PNG.');
        }
        return;
      }
      await uploadArquivoSelecionado(file);
    } catch (readError) {
      console.error('[CadastroModal] Não foi possível ler o arquivo selecionado:', readError);
      setAttachmentError('Não foi possível acessar o arquivo selecionado. Selecione-o novamente para continuar.');
    } finally {
      // Clearing earlier can revoke a mobile file provider's source before read.
      input.value = '';
      setPreparingFile(false);
    }
  };

  const handleCompressArquivo = async () => {
    if (!pendingCompressionFile || uploadingFile) return;
    const originalFile = pendingCompressionFile;
    setCompressingFile(true);
    setAttachmentError('');
    try {
      const compressed = await compressFileForErp(originalFile);
      await uploadArquivoSelecionado(compressed);
    } catch (compressionError) {
      console.error('[CadastroModal] Erro ao comprimir arquivo:', compressionError);
      setAttachmentError(compressionError instanceof Error ? compressionError.message : 'Não foi possível comprimir o arquivo.');
    } finally {
      setCompressingFile(false);
    }
  };

  const validateCadastro = (requireArquivo: boolean) => {
    if (!config) {
      setError('Configuracoes de cadastro indisponiveis. Tente novamente.');
      return false;
    }
    if (requireArquivo && dependentes.some(dep => isPlanHidden(dep.plano, config.planos_ocultos))) {
      setError('Um plano selecionado foi ocultado. Selecione outro plano antes de cadastrar.');
      return false;
    }
    setError('');
    setSuccess('');

    if (uploadingFile || (requireArquivo && attachmentPending)) {
      setError('Conclua o envio do documento antes de cadastrar. Use o botão Tentar novamente junto ao anexo.');
      return false;
    }

    if (!formData.nome) {
      setError('Campo obrigatÃ³rio: Nome Completo');
      return false;
    }

    if (!formData.nomeMae) {
      setError('Campo obrigatÃ³rio: Nome da MÃ£e');
      return false;
    }

    if (!formData.dataNascimento) {
      setError('Campo obrigatÃ³rio: Data de Nascimento');
      return false;
    }

    if (formData.sexo === null || formData.sexo === undefined || formData.sexo === '') {
      setError('Campo obrigatÃ³rio: Sexo');
      return false;
    }

    if (!erpFuncionarioCadastroId) {
      setError(
        isLinkPending
          ? 'O vendedor de origem do link não possui código externo válido.'
          : 'Código do usuário (External ID) não configurado. Configure seu código na página de Perfil antes de cadastrar.'
      );
      return false;
    }

    if (requireArquivo && (Boolean(cadastroAtual.link_pendencia_id) || config?.exigir_arquivo) && !arquivo) {
      setError('Campo obrigatÃ³rio: Arquivo (documento)');
      return false;
    }

    const telefones = formData.contatos.filter(
      (c) => c.tipo === 'celular' || c.tipo === 'fixo' || c.tipo === 'whatsapp'
    );

    if (telefones.length === 0) {
      setError('Adicione pelo menos um telefone antes de continuar');
      return false;
    }

    const telefonePrincipal = telefones.find((c) => c.principal);
    if (!telefonePrincipal && telefones.length > 0) {
      formData.contatos = formData.contatos.map((c) => {
        if ((c.tipo === 'celular' || c.tipo === 'fixo' || c.tipo === 'whatsapp') && c === telefones[0]) {
          return { ...c, principal: true };
        }
        return c;
      });
    }

    const cepError = cadastroCepError(formData.endereco.cep);
    if (cepError) {
      setError(cepError);
      return false;
    }

    if (!formData.endereco.logradouro) {
      setError('Campo obrigatÃ³rio: Logradouro');
      return false;
    }

    if (!formData.endereco.numero) {
      setError('Campo obrigatÃ³rio: NÃºmero do endereÃ§o');
      return false;
    }

    if (!formData.endereco.bairro) {
      setError('Campo obrigatÃ³rio: Bairro');
      return false;
    }

    if (!formData.endereco.cidade) {
      setError('Campo obrigatÃ³rio: Cidade');
      return false;
    }

    if (!formData.endereco.uf) {
      setError('Campo obrigatÃ³rio: UF');
      return false;
    }

    if (cadastroAtual.empresa_exige_matricula === 1 && !formData.numeroMatricula) {
      setError('Campo obrigatÃ³rio: MatrÃ­cula (obrigatÃ³ria para esta empresa)');
      return false;
    }

    if (!selectedEmpresa || !selectedEmpresa.id) {
      setError('Selecione uma empresa antes de continuar');
      return false;
    }

    if (dependenteEmEdicao) {
      setError('Salve ou cancele a edição do dependente antes de continuar');
      return false;
    }

    const titulares = dependentes.filter((d) => d.tipo === 1);
    if (titulares.length === 0) {
      setError('Ã‰ necessÃ¡rio ter pelo menos 1 titular nos dependentes');
      return false;
    }

    if (titulares.length > 1) {
      setError('SÃ³ pode haver 1 titular nos dependentes');
      return false;
    }

    const cpfTitular = removeCPFMask(cadastroAtual.cpf || formData.cpf);
    const cpfsParticipantes = new Set<string>(cpfTitular.length === 11 ? [cpfTitular] : []);
    let titularRowSkipped = false;
    for (const dependente of dependentes) {
      const cpfDependente = removeCPFMask(dependente.cpf || '');
      if (dependente.tipo === 1 && cpfDependente === cpfTitular && !titularRowSkipped) {
        titularRowSkipped = true;
        continue;
      }
      if (cpfDependente.length !== 11) continue;
      if (cpfsParticipantes.has(cpfDependente)) {
        setError('Cada CPF pode aparecer uma única vez entre o titular e os dependentes.');
        return false;
      }
      cpfsParticipantes.add(cpfDependente);
    }

    const dependentesSemPlano = dependentes.filter((d) => !d.plano || d.plano === 0);
    if (dependentesSemPlano.length > 0) {
      setError('Todos os dependentes devem ter um plano selecionado');
      return false;
    }

    return true;
  };

  const handleNextStep = async () => {
    if (!validateCadastro(false)) {
      return;
    }

    setError('');

    try {
      await persistCadastroProgress('save');

      if (profile?.id && draftHydratedRef.current) {
        saveDraft('cadastro-modal', { ...getCadastroDraftData(), step: 2 }, profile.id, cadastro.id);
      }

      setCurrentStep(2);
    } catch (err: any) {
      console.error('[CadastroModal] Erro ao persistir progresso antes do anexo:', err);
      setError(err?.message || 'Erro ao salvar os dados antes de avancar');
    }
  };

  const handleEnviar = async () => {
    if (!validateCadastro(true)) {
      return;
    }

    setLoading(true);

    try {
      await persistCadastroProgress('save');

      const cadastroCompleto: CadastroFormData = {
        cpf: cadastroAtual.cpf,
        nome: formData.nome,
        dataNascimento: formData.dataNascimento,
        sexo: formData.sexo === 1 ? 'M' : 'F',
        sexoCodigo: formData.sexo,
        contatos: formData.contatos,
        endereco: formData.endereco,
        nomeMae: formData.nomeMae,
        numeroMatricula: formData.numeroMatricula,
        dependentes: dependentes,
      };

      const payload = buildERPPayload(
        cadastroCompleto,
        selectedEmpresa.id,
        cadastroAtual.vendedor_codigo,
        erpFuncionarioCadastroId,
        isLinkPending ? null : profile?.role,
        isLinkPending ? null : profile?.external_id,
        cadastroAtual.adesionista_codigo
      );

      const confirmedEmail = isLinkPending ? null : await confirmHolderEmail(principalHolderEmail(formData.contatos));
      if (!isLinkPending && confirmedEmail === null) return;
      const result = await enviarParaERP(cadastroAtual.id, {
        ...payload, ...(!isLinkPending ? { titularEmail: confirmedEmail, titularEmailConfirmed: true } : {}),
      });
      const completion = cadastroSendResult(cadastroAtual.id, result, Boolean(arquivo || cadastroAtual.arquivo_path));
      if (!completion.complete) console.error('[CadastroModal] Conclusao parcial', {
        cadastroId: cadastroAtual.id,
        canonicalSync: result?.canonicalSync,
        attachmentQueue: result?.attachmentQueue,
        attachmentQueues: result?.attachmentQueues,
      });
      if (completion.persisted) clearCadastroDraft();
      setErpCompletion(completion);
    } catch (err: any) {
      console.error('Error sending to ERP:', err);

      const errorMessage =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message?: unknown }).message || 'Erro ao enviar cadastro para o ERP')
            : 'Erro ao enviar cadastro para o ERP';

      if (err.codigo === 3 && err.dependentesAtivos && err.dependentesAtivos.length > 0) {
        setDependentesAtivos(err.dependentesAtivos);
        setShowDependentesAtivosModal(true);
      } else if (isParceiroInvalidoMessage(errorMessage)) {
        setShowParceiroInvalidoModal(true);
      } else {
        setError(errorMessage);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRetryWithVendedor = async (vendedorCodigo: string, vendedorNome: string) => {
    setShowParceiroInvalidoModal(false);

    if (!validateCadastro(true)) return;

    if (cadastroAtual.link_pendencia_id) {
      setError('O vendedor de origem da solicitação por link não pode ser alterado. Trate o erro do ERP mantendo a atribuição original.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      await updateCadastro(cadastroAtual.id, {
        vendedor_codigo: vendedorCodigo,
        vendedor_nome: vendedorNome,
      });

      const cadastroCompleto: CadastroFormData = {
        cpf: cadastroAtual.cpf,
        nome: formData.nome,
        dataNascimento: formData.dataNascimento,
        sexoCodigo: formData.sexo,
        contatos: formData.contatos,
        endereco: formData.endereco,
        nomeMae: formData.nomeMae,
        numeroMatricula: formData.numeroMatricula,
        dependentes: dependentes,
      };

      const payload = buildERPPayload(
        cadastroCompleto,
        selectedEmpresa?.id || cadastroAtual.empresa_id,
        vendedorCodigo,
        funcionarioCadastroId,
        profile?.role,
        profile?.external_id,
        cadastroAtual.adesionista_codigo
      );

      const confirmedEmail = await confirmHolderEmail(principalHolderEmail(formData.contatos));
      if (confirmedEmail === null) return;
      const result = await enviarParaERP(cadastroAtual.id, { ...payload, titularEmail: confirmedEmail, titularEmailConfirmed: true });
      const completion = cadastroSendResult(cadastroAtual.id, result, Boolean(arquivo || cadastroAtual.arquivo_path));
      if (!completion.complete) console.error('[CadastroModal] Conclusao parcial', {
        cadastroId: cadastroAtual.id,
        canonicalSync: result?.canonicalSync,
        attachmentQueue: result?.attachmentQueue,
        attachmentQueues: result?.attachmentQueues,
      });
      if (completion.persisted) clearCadastroDraft();
      setErpCompletion(completion);
    } catch (err: any) {
      console.error('Error retrying with new vendedor:', err);
      setError(err instanceof Error ? err.message : 'Erro ao reenviar cadastro');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Tem certeza que deseja excluir este cadastro?')) return;

    setLoading(true);
    try {
      await deleteCadastro(cadastroAtual.id);
      clearCadastroDraft();
      onSuccess();
    } catch (err) {
      console.error('Error deleting cadastro:', err);
      setError(err instanceof Error ? err.message : 'Erro ao excluir cadastro');
    } finally {
      setLoading(false);
    }
  };

  const toggleContatoPrincipal = (index: number) => {
    const contato = formData.contatos[index];
    const novosContatos = formData.contatos.map((c, i) => {
      if (c.tipo === contato.tipo) {
        return { ...c, principal: i === index };
      }
      return c;
    });
    setFormData({ ...formData, contatos: novosContatos });
  };

  const handleAdicionarContato = () => {
    if (!novoContato.valor.trim()) {
      setError('Digite um valor para o contato');
      return;
    }

    let valorLimpo = novoContato.valor.trim();

    // ValidaÃ§Ã£o especÃ­fica por tipo
    if (novoContato.tipo === 'email') {
      // ValidaÃ§Ã£o de email com regex
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(valorLimpo)) {
        setError('Email invÃ¡lido. Digite um email vÃ¡lido (exemplo@email.com)');
        return;
      }
      // Para email, mantÃ©m o valor original (sem remover caracteres)
    } else {
      // Para telefones (celular, whatsapp, fixo), remove mÃ¡scara
      valorLimpo = removeCPFMask(novoContato.valor);

      // ValidaÃ§Ã£o de quantidade de dÃ­gitos para telefones
      if (valorLimpo.length < 10 || valorLimpo.length > 11) {
        setError('Telefone invÃ¡lido. Digite um telefone com 10 ou 11 dÃ­gitos');
        return;
      }
    }

    const contatoExiste = formData.contatos.some(
      c => c.tipo === novoContato.tipo && c.valor === valorLimpo
    );

    if (contatoExiste) {
      setError('Este contato jÃ¡ foi adicionado');
      return;
    }

    const telefones = formData.contatos.filter(c => c.tipo === 'celular' || c.tipo === 'fixo' || c.tipo === 'whatsapp');
    const isPrimeiroTelefone = (novoContato.tipo === 'celular' || novoContato.tipo === 'fixo' || novoContato.tipo === 'whatsapp') && telefones.length === 0;

    const novosContatos = [
      ...formData.contatos,
      {
        tipo: novoContato.tipo,
        valor: valorLimpo,
        principal: isPrimeiroTelefone,
      },
    ];

    setFormData({ ...formData, contatos: novosContatos });
    setNovoContato({ tipo: 'celular', valor: '' });
    setError('');
  };

  const handleRemoverContato = (index: number) => {
    const novosContatos = formData.contatos.filter((_, i) => i !== index);
    setFormData({ ...formData, contatos: novosContatos });
  };

  const handleCEPChange = async (cep: string) => {
    const cepLimpo = cep.replace(/\D/g, '');
    setFormData({
      ...formData,
      endereco: { ...formData.endereco, cep: cepLimpo },
    });

    if (cepLimpo.length === 8) {
      setLoadingCEP(true);
      setError('');

      try {
        const enderecoERP = await consultarEnderecoCEP(cepLimpo);

        if (enderecoERP.ok && enderecoERP.dados) {

          const dados = enderecoERP.dados;

          setFormData(prev => ({
            ...prev,
            endereco: {
              ...prev.endereco,
              cep: cepLimpo,
              ...(dados.IdTipoLogradouro && { idTipoLogradouro: dados.IdTipoLogradouro }),
              ...(dados.TipoLogradouro && { tipoLogradouro: dados.TipoLogradouro }),
              ...(dados.Logradouro && { logradouro: dados.Logradouro }),
              ...(dados.IdBairro && { idBairro: dados.IdBairro }),
              ...(dados.Bairro && { bairro: dados.Bairro }),
              ...(dados.IdMunicipio && { idMunicipio: dados.IdMunicipio }),
              ...(dados.Municipio && { cidade: dados.Municipio }),
              ...(dados.IdUf && { idUf: dados.IdUf }),
              ...(dados.Uf && { uf: dados.Uf }),
              ...(dados.UfSigla && { ufSigla: dados.UfSigla }),
            },
          }));

          setSuccess('EndereÃ§o encontrado e preenchido automaticamente!');
          setTimeout(() => setSuccess(''), 3000);
        } else {
          console.warn('[CadastroModal] CEP nÃ£o retornou dados vÃ¡lidos');
          setError('CEP nÃ£o encontrado');
        }
      } catch (cepError) {
        console.error('[CadastroModal] âŒ Erro ao buscar CEP:', cepError);
        console.error('[CadastroModal] Tipo do erro:', typeof cepError);
        console.error('[CadastroModal] Detalhes completos:', JSON.stringify(cepError, null, 2));
        const errorMessage = cepError instanceof Error ? cepError.message : 'Erro ao consultar CEP';
        console.error('[CadastroModal] Mensagem de erro:', errorMessage);
        setError(errorMessage);
      } finally {
        setLoadingCEP(false);
      }
    }
  };

  if (!initialLoadComplete) {
    return (
      <div className="vm-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="vm-glass-modal rounded-2xl p-8">
          <div className="flex flex-col items-center gap-4">
            <Loader2 className="w-8 h-8 text-emerald-600 animate-spin" />
            <p className="text-slate-700 font-medium">Carregando cadastro...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!cadastroAtual || !cadastroAtual.id) {
    return (
      <div className="vm-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="vm-glass-modal rounded-2xl p-8">
          <div className="flex flex-col items-center gap-4">
            <p className="text-red-700 font-medium">Erro: Dados do cadastro nÃ£o disponÃ­veis</p>
            <Button onClick={onClose}>Fechar</Button>
          </div>
        </div>
      </div>
    );
  }

  if (erpCompletion) {
    return (
      <div className="vm-modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
        <div role="dialog" aria-modal="true" aria-labelledby="erp-completion-title" className="vm-glass-modal w-full max-w-lg rounded-2xl p-6 space-y-4">
          <h2 id="erp-completion-title" className="vm-page-title text-xl font-bold">Resultado do envio</h2>
          <p role="status" className={erpCompletion.complete ? 'text-emerald-700' : 'text-amber-700'}>{erpCompletion.message}</p>
          <Button onClick={() => { onSuccess(); onClose(); }}>Fechar</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="vm-modal-overlay fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4">
      {emailConfirmationDialog}
      <div className="vm-glass-modal my-8 max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl">
        <div className="vm-glass-modal-bar sticky top-0 flex items-center justify-between border-b p-6">
          <div>
            <h2 className="vm-page-title text-xl font-bold">
              {cadastroAtual.nome || 'Editar Cadastro'}
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              CPF: {formatCPF(cadastroAtual.cpf)} | Etapa {currentStep} de 2
            </p>
            {cadastroAtual.vendedor_codigo && (
              <p className="text-sm text-emerald-600 mt-0.5">
                Vendedor: {cadastroAtual.vendedor_nome || 'Nome nÃ£o disponÃ­vel'} (CÃ³digo {cadastroAtual.vendedor_codigo})
              </p>
            )}
          </div>
          <button
            onClick={handleCloseWithSave}
            className="p-2 hover:bg-slate-100 rounded-lg transition-colors"
            disabled={loading || uploadingFile}
          >
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {currentStep === 1 ? (
            <>
              {isLinkPending ? (
                <div className="vm-cadastro-subcard rounded-2xl p-4">
                  <p className="vm-muted-text text-xs font-medium uppercase tracking-wide">Empresa de origem</p>
                  <p className="vm-page-title mt-1 font-semibold">
                    {cadastroAtual.empresa_codigo} - {cadastroAtual.empresa_nome}
                  </p>
                  <p className="vm-muted-text mt-1 text-xs">A empresa não pode ser alterada em uma solicitação originada por link.</p>
                </div>
              ) : (
                <EmpresaSearchCard
                  onEmpresaSelected={handleEmpresaSelected}
                  selectedEmpresa={selectedEmpresa}
                />
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <Input
                    label="Nome Completo"
                    value={formData.nome}
                    onChange={(e) => setFormData({ ...formData, nome: e.target.value })}
                    required
                  />
                </div>

                <DateInput
                  label="Data de Nascimento"
                  value={formData.dataNascimento}
                  onChange={(e) => setFormData({ ...formData, dataNascimento: e.target.value })}
                  required
                />

                <Select
                  label="Sexo"
                  value={formData.sexo.toString()}
                  onChange={(e) => setFormData({ ...formData, sexo: parseInt(e.target.value) })}
                  required
                >
                  <option value="-1">Selecione</option>
                  <option value="1">Masculino</option>
                  <option value="0">Feminino</option>
                </Select>

                <div className="md:col-span-2">
                  <Input
                    label="Nome da Mãe"
                    value={formData.nomeMae}
                    onChange={(e) => setFormData({ ...formData, nomeMae: e.target.value })}
                    required
                  />
                </div>

                {cadastroAtual.empresa_exige_matricula === 1 && (
                  <div className="md:col-span-2">
                    <Input
                      label="Matrícula"
                      value={formData.numeroMatricula}
                      onChange={(e) => setFormData({ ...formData, numeroMatricula: e.target.value })}
                      required
                    />
                    <p className="text-xs text-red-600 mt-1 font-medium">
                      * Campo obrigatório para esta empresa
                    </p>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200/80 pt-6 dark:border-white/10">
                <h3 className="vm-page-title mb-4 font-semibold">Contatos</h3>
                <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                  <h4 className="text-sm font-medium text-blue-900 mb-3">Adicionar Contato</h4>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                    <div className="md:col-span-3">
                      <Select
                        label=""
                        value={novoContato.tipo}
                        onChange={(e) => setNovoContato({ ...novoContato, tipo: e.target.value })}
                      >
                        <option value="celular">Celular</option>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="fixo">Fixo</option>
                        <option value="email">Email</option>
                      </Select>
                    </div>
                    <div className="md:col-span-7">
                      <Input
                        label=""
                        value={novoContato.tipo === 'email' ? novoContato.valor : formatPhone(novoContato.valor)}
                        onChange={(e) => setNovoContato({ ...novoContato, valor: e.target.value })}
                        inputMode={novoContato.tipo === 'email' ? 'email' : 'numeric'}
                        placeholder={novoContato.tipo === 'email' ? 'exemplo@email.com' : '(11) 98888-7777'}
                        maxLength={novoContato.tipo === 'email' ? undefined : 15}
                      />
                    </div>
                    <div className="md:col-span-2 flex items-end">
                      <Button onClick={handleAdicionarContato} className="w-full">
                        <Plus className="w-4 h-4 mr-1" />
                        Adicionar
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  {formData.contatos.length === 0 ? (
                    <p className="text-sm text-slate-500 text-center py-4">
                      Nenhum contato adicionado. Adicione pelo menos um telefone.
                    </p>
                  ) : (
                    formData.contatos.map((contato, index) => (
                      <div
                        key={index}
                        className="vm-cadastro-subcard flex items-center gap-3 rounded-xl p-3"
                      >
                        <input
                          type="checkbox"
                          checked={contato.principal || false}
                          onChange={() => toggleContatoPrincipal(index)}
                          className="w-4 h-4"
                        />
                        <div className="flex-1">
                          <span className="text-xs font-medium text-slate-500 uppercase">
                            {contato.tipo}
                          </span>
                          <p className="text-sm text-slate-800 dark:text-slate-200">
                            {contato.tipo === 'email' ? contato.valor : formatPhone(contato.valor)}
                          </p>
                        </div>
                        {contato.principal && (
                          <span className="text-xs font-medium text-emerald-600">Principal</span>
                        )}
                        <button
                          onClick={() => handleRemoverContato(index)}
                          className="p-1 text-red-600 hover:bg-red-50 rounded"
                          title="Remover contato"
                        >
                          <Trash className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="border-t border-slate-200/80 pt-6 dark:border-white/10">
                <h3 className="vm-page-title mb-4 font-semibold">Endereço</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="relative">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        CEP <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                        value={formatCEP(formData.endereco.cep)}
                        onChange={(e) => handleCEPChange(e.target.value)}
                        maxLength={9}
                        disabled={loadingCEP}
                      />
                    </div>
                    {loadingCEP && (
                      <div className="absolute right-3 top-9">
                        <Loader2 className="w-4 h-4 text-emerald-600 animate-spin" />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      UF <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                      value={formData.endereco.uf}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          endereco: { ...formData.endereco, uf: e.target.value.toUpperCase() },
                        })
                      }
                      maxLength={2}
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Logradouro <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                      value={formData.endereco.logradouro}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          endereco: { ...formData.endereco, logradouro: e.target.value },
                        })
                      }
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Número <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                      value={formData.endereco.numero}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          endereco: { ...formData.endereco, numero: e.target.value },
                        })
                      }
                    />
                  </div>

                  <Input
                    label="Complemento"
                    value={formData.endereco.complemento}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        endereco: { ...formData.endereco, complemento: e.target.value },
                      })
                    }
                  />

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Bairro <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                      value={formData.endereco.bairro}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          endereco: { ...formData.endereco, bairro: e.target.value },
                        })
                      }
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Cidade <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                      value={formData.endereco.cidade}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          endereco: { ...formData.endereco, cidade: e.target.value },
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              {loadingPlanos ? (
                <div className="border-t border-slate-200/80 pt-6 dark:border-white/10">
                  <div className="vm-cadastro-subcard flex items-center justify-center rounded-2xl py-12">
                    <div className="text-center">
                      <Loader2 className="w-8 h-8 text-emerald-600 animate-spin mx-auto mb-3" />
                      <p className="text-sm font-medium text-slate-700">Carregando planos da empresa...</p>
                      <p className="text-xs text-slate-500 mt-1">Por favor, aguarde</p>
                    </div>
                  </div>
                </div>
              ) : planosEmpresa.length === 0 ? (
                <div className="border-t border-slate-200/80 pt-6 dark:border-white/10">
                  <div className="py-12 bg-amber-50 rounded-lg border border-amber-200">
                    <div className="text-center">
                      <p className="text-sm font-medium text-amber-700">Nenhum plano disponível para esta empresa</p>
                      <p className="text-xs text-amber-600 mt-1">Entre em contato com o suporte</p>
                    </div>
                  </div>
                </div>
              ) : (
                <DependentesSection
                  dependentes={dependentes}
                  titularCpf={formData.cpf}
                  planos={planosEmpresa}
                  funcionarioCadastro={erpFuncionarioCadastroId}
                  onChange={setDependentes}
                  onEditingStateChange={setDependenteEmEdicao}
                />
              )}
            </>
          ) : (
            <div className="space-y-6">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="text-sm font-semibold text-emerald-900">Etapa final: anexo do documento</p>
                <p className="text-sm text-emerald-800 mt-1">
                  Revise o resumo abaixo, anexe o documento e finalize o cadastro.
                </p>
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm text-slate-700">
                  <div className="rounded-lg bg-white px-3 py-2 border border-emerald-100">
                    <span className="font-medium text-slate-900">Titular:</span> {formData.nome || 'Não informado'}
                  </div>
                  <div className="rounded-lg bg-white px-3 py-2 border border-emerald-100">
                    <span className="font-medium text-slate-900">Empresa:</span> {selectedEmpresa?.nomeFantasia || 'Não informada'}
                  </div>
                  <div className="rounded-lg bg-white px-3 py-2 border border-emerald-100">
                    <span className="font-medium text-slate-900">Dependentes:</span> {dependentes.length}
                  </div>
                  <div className="rounded-lg bg-white px-3 py-2 border border-emerald-100">
                    <span className="font-medium text-slate-900">Arquivo obrigatório:</span> {isLinkPending || config?.exigir_arquivo ? 'Sim' : 'Não'}
                  </div>
                  <div className="rounded-lg bg-white px-3 py-2 border border-emerald-100 md:col-span-2">
                    <span className="font-medium text-slate-900">Planos selecionados:</span> {planosSelecionadosResumo}
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-200/80 pt-6 dark:border-white/10">
                <h3 className="vm-page-title mb-4 font-semibold">Documento</h3>
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Arquivo {(isLinkPending || config?.exigir_arquivo) && <span className="text-red-500">*</span>}
                    </label>
                    <input
                      ref={arquivoInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      onPointerDown={() => {
                        if (profile?.id && draftHydratedRef.current) {
                          saveBeforeFilePicker('cadastro-modal', getCadastroDraftData, profile.id, cadastro.id);
                        }
                      }}
                      onClick={() => {
                        if (profile?.id && draftHydratedRef.current) {
                          saveBeforeFilePicker('cadastro-modal', getCadastroDraftData, profile.id, cadastro.id);
                        }
                      }}
                      onChange={handleArquivoChange}
                      disabled={loading || uploadingFile}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                    <p className="text-xs text-slate-500 mt-1">
                      Formatos aceitos: PDF, JPG, PNG. Tamanho máximo: 5MB.
                    </p>
                    <AttachmentUploadStatus
                      state={uploads.states[cadastroAtual.id]}
                      disabled={loading || preparingFile || compressingFile}
                      onRetry={() => {
                        if (!loading && !uploadingFile) void uploads.retry(cadastroAtual.id);
                      }}
                      onChooseFile={() => arquivoInputRef.current?.click()}
                    />
                    {preparingFile && !uploads.isBusy && (
                      <p role="status" className="mt-3 flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Preparando arquivo...
                      </p>
                    )}
                    {attachmentError && (
                      <div role="alert" className="mt-3 space-y-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
                        <p>{attachmentError}</p>
                        {pendingCompressionFile ? (
                          <Button type="button" variant="secondary" onClick={handleCompressArquivo} disabled={uploadingFile} className="min-h-12 w-full">
                            {compressingFile ? 'Comprimindo...' : 'Comprimir arquivo'}
                          </Button>
                        ) : (
                          <Button type="button" variant="secondary" onClick={() => arquivoInputRef.current?.click()} disabled={loading || uploadingFile} className="min-h-12 w-full">
                            Selecionar outro arquivo
                          </Button>
                        )}
                      </div>
                    )}
                    {attachmentNotice && (
                      <p role="status" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                        {attachmentNotice}
                      </p>
                    )}
                    {arquivo && !uploadingFile && (
                      <div className="mt-2">
                        <div className="flex items-center justify-between p-2 bg-emerald-50 border border-emerald-200 rounded-lg">
                          <p className="min-w-0 break-all text-xs text-emerald-700 font-medium">
                            {arquivo.nome}
                          </p>
                          {!cadastroAtual.link_pendencia_id && (
                            <button
                              onClick={async () => {
                                if (loading || uploadingFile || attachmentPending) return;
                                setPreparingFile(true);
                                try {
                                  const path = arquivo.path;
                                  const updated = await updateCadastro(cadastroAtual.id, {
                                    arquivo_path: null,
                                    arquivo_nome: null,
                                    arquivo_mime_type: null,
                                    arquivo_tamanho: null,
                                  });
                                  setCadastroFresh(updated as Cadastro);
                                  setArquivo(null);
                                  uploads.clear(cadastroAtual.id);
                                  const { error: removalError } = await supabase.storage
                                    .from('cadastros-temp-files').remove([path]);
                                  if (removalError) {
                                    console.error('[CadastroModal] Anexo desvinculado, mas objeto não removido:', removalError);
                                    setAttachmentNotice('O documento foi desvinculado do cadastro, mas não foi possível remover a cópia no armazenamento.');
                                  }
                                } catch (err) {
                                  console.error('Erro ao remover arquivo:', err);
                                  setAttachmentNotice('Não foi possível remover o documento. Confira a conexão antes de tentar novamente.');
                                } finally {
                                  setPreparingFile(false);
                                }
                              }}
                              disabled={loading || uploadingFile || attachmentPending}
                              className="min-h-12 min-w-12 flex items-center justify-center text-red-600 hover:bg-red-100 rounded transition-colors disabled:opacity-50"
                              title="Remover arquivo"
                            >
                              <Trash className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="space-y-2">
              <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
                {error}
              </div>
            </div>
          )}

          {success && (
            <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-lg text-sm">
              {success}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-4">
            {canDelete && !cadastroAtual.link_pendencia_id && (profile?.role !== 'CADASTRO' || ['incompleto', 'adesoes_pendentes'].includes(cadastroAtual.status)) && (
              <Button
                variant="secondary"
                onClick={handleDelete}
                disabled={loading || uploadingFile}
                className="w-full sm:w-auto"
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Excluir
              </Button>
            )}

            <Button
              variant="secondary"
              onClick={handleCloseWithSave}
              disabled={loading || uploadingFile || dependenteEmEdicao}
              className="w-full sm:w-auto"
            >
              <X className="w-4 h-4 mr-2" />
              Fechar
            </Button>

            <div className="flex-1" />

            <Button
              variant="secondary"
              onClick={handleSave}
              disabled={loading || loadingPlanos || uploadingFile || dependenteEmEdicao}
              className="w-full sm:w-auto"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Save className="w-4 h-4 mr-2" />
              )}
              Salvar
            </Button>

            {currentStep === 1 ? (
              <Button onClick={handleNextStep} disabled={loading || loadingPlanos || uploadingFile || dependenteEmEdicao} className="w-full sm:w-auto">
                Seguinte
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  onClick={() => setCurrentStep(1)}
                  disabled={loading || uploadingFile}
                  className="w-full sm:w-auto"
                >
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Voltar
                </Button>

                <Button onClick={handleEnviar} disabled={loading || loadingPlanos || uploadingFile || attachmentPending} className="w-full sm:w-auto">
                  {loading ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4 mr-2" />
                  )}
                  Cadastrar
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      {showSelectStatusModal && (
        <SelectStatusModal
          onSelect={handleStatusSelect}
          onClose={handleStatusCancel}
        />
      )}

      <DependenteAtivoModal
        isOpen={showDependentesAtivosModal}
        onClose={() => setShowDependentesAtivosModal(false)}
        dependentesAtivos={dependentesAtivos}
      />

      {showParceiroInvalidoModal && (
        <ParceiroInvalidoModal
          onClose={() => setShowParceiroInvalidoModal(false)}
          onRetry={handleRetryWithVendedor}
        />
      )}
    </div>
  );
}
