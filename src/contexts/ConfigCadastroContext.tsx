import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { parseCadastroConfig, type CadastroConfig } from '../../supabase/functions/_shared/cadastro-config';
export type { CadastroConfig } from '../../supabase/functions/_shared/cadastro-config';

export interface PlanoMap {
  id: string;
  plano_id: number;
  nome_exibicao: string;
  registro_produto: string | null;
  regra_valor: 'titular' | 'dependente' | 'agregado' | 'fixo' | 'manual';
  ativo: boolean;
  created_at: string;
  updated_at: string;
}

export interface ParentescoMap {
  id: string;
  parentesco_id: number;
  label: string;
  ativo: boolean;
  created_at: string;
  updated_at: string;
}

interface ConfigCadastroContextData {
  planos: PlanoMap[];
  parentescos: ParentescoMap[];
  config: CadastroConfig | null;
  loading: boolean;
  configLoading: boolean;
  configError: string | null;
  loadPlanos: () => Promise<void>;
  loadParentescos: () => Promise<void>;
  loadConfig: (revalidate?: boolean) => Promise<CadastroConfig>;
  createPlano: (plano: Omit<PlanoMap, 'id' | 'created_at' | 'updated_at'>) => Promise<PlanoMap>;
  updatePlano: (id: string, plano: Partial<PlanoMap>) => Promise<void>;
  deletePlano: (id: string) => Promise<void>;
  createParentesco: (parentesco: Omit<ParentescoMap, 'id' | 'created_at' | 'updated_at'>) => Promise<ParentescoMap>;
  updateParentesco: (id: string, parentesco: Partial<ParentescoMap>) => Promise<void>;
  deleteParentesco: (id: string) => Promise<void>;
  updateConfig: (updates: Partial<CadastroConfig>) => Promise<void>;
}

const ConfigCadastroContext = createContext<ConfigCadastroContextData | undefined>(undefined);

export function ConfigCadastroProvider({ children }: { children: ReactNode }) {
  const [planos, setPlanos] = useState<PlanoMap[]>([]);
  const [parentescos, setParentescos] = useState<ParentescoMap[]>([]);
  const [config, setConfig] = useState<CadastroConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const configRequest = useRef<Promise<CadastroConfig> | null>(null);
  const revalidateRequested = useRef(false);
  const mounted = useRef(true);

  const loadPlanos = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('cadastro_planos_map')
        .select('*')
        .order('plano_id', { ascending: true });

      if (error) throw error;
      setPlanos(data || []);
    } catch (error) {
      console.error('Error loading planos:', error);
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const loadParentescos = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('cadastro_parentesco_map')
        .select('*')
        .order('parentesco_id', { ascending: true });

      if (error) throw error;
      setParentescos(data || []);
    } catch (error) {
      console.error('Error loading parentescos:', error);
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const loadConfig = useCallback((revalidate = false): Promise<CadastroConfig> => {
    if (configRequest.current) {
      // Um evento recebido durante a leitura exige nova consulta antes de publicar o snapshot.
      if (revalidate) revalidateRequested.current = true;
      return configRequest.current;
    }
    setConfigLoading(true);
    const request = (async () => {
      try {
        do {
          revalidateRequested.current = false;
          const { data, error } = await supabase.from('cadastro_config').select('*').eq('id', 1)
            .abortSignal(AbortSignal.timeout(15000)).maybeSingle();
          if (error) throw error;
          const current = parseCadastroConfig(data);
          if (revalidateRequested.current) continue;
          if (mounted.current) {
            setConfig(current);
            setConfigError(null);
          }
          return current;
        } while (true);
      } catch (error) {
        console.error('[CadastroConfig] Falha ao carregar configuração canônica id=1:', error);
        if (mounted.current) {
          setConfig(null);
          setConfigError('Não foi possível carregar as configurações de cadastro. Tente novamente.');
        }
        throw error;
      } finally {
        configRequest.current = null;
        if (mounted.current) setConfigLoading(false);
      }
    })();
    configRequest.current = request;
    return request;
  }, []);

  const createPlano = async (plano: Omit<PlanoMap, 'id' | 'created_at' | 'updated_at'>) => {
    const { data, error } = await supabase
      .from('cadastro_planos_map')
      .insert([plano])
      .select()
      .single();

    if (error) throw error;
    await loadPlanos();
    return data;
  };

  const updatePlano = async (id: string, plano: Partial<PlanoMap>) => {
    const { error } = await supabase
      .from('cadastro_planos_map')
      .update(plano)
      .eq('id', id);

    if (error) throw error;
    await loadPlanos();
  };

  const deletePlano = async (id: string) => {
    const { error } = await supabase
      .from('cadastro_planos_map')
      .delete()
      .eq('id', id);

    if (error) throw error;
    await loadPlanos();
  };

  const createParentesco = async (parentesco: Omit<ParentescoMap, 'id' | 'created_at' | 'updated_at'>) => {
    const { data, error } = await supabase
      .from('cadastro_parentesco_map')
      .insert([parentesco])
      .select()
      .single();

    if (error) throw error;
    await loadParentescos();
    return data;
  };

  const updateParentesco = async (id: string, parentesco: Partial<ParentescoMap>) => {
    const { error } = await supabase
      .from('cadastro_parentesco_map')
      .update(parentesco)
      .eq('id', id);

    if (error) throw error;
    await loadParentescos();
  };

  const deleteParentesco = async (id: string) => {
    const { error } = await supabase
      .from('cadastro_parentesco_map')
      .delete()
      .eq('id', id);

    if (error) throw error;
    await loadParentescos();
  };

  const updateConfig = async (updates: Partial<CadastroConfig>) => {
    if (!config) throw new Error('Configuração indisponível. Atualize antes de salvar.');
    const validated = parseCadastroConfig({ ...config, ...updates });
    const normalizedUpdates = Object.fromEntries(Object.keys(updates).map(key => [key, validated[key as keyof CadastroConfig]]));
    const { data, error } = await supabase
      .from('cadastro_config')
      .update(normalizedUpdates)
      .eq('id', 1)
      .select()
      .single();

    if (error) {
      console.error('Error updating config:', error);
      throw error;
    }

    parseCadastroConfig(data);
    await loadConfig(true);
  };

  useEffect(() => {
    mounted.current = true;
    loadPlanos();
    loadParentescos();
    // O estado de erro e o diagnóstico são publicados por loadConfig.
    const refresh = () => { void loadConfig(true).catch(() => undefined); };
    refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    const interval = window.setInterval(onVisible, 30000);

    const configSubscription = supabase
      .channel('cadastro_config_changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'cadastro_config',
          filter: 'id=eq.1'
        },
        refresh,
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') refresh();
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.error('[CadastroConfig] Sincronização em tempo real indisponível:', status);
          refresh();
        }
      });

    return () => {
      mounted.current = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      configSubscription.unsubscribe();
    };
  }, [loadConfig]);

  return (
    <ConfigCadastroContext.Provider
      value={{
        planos,
        parentescos,
        config,
        loading,
        configLoading,
        configError,
        loadPlanos,
        loadParentescos,
        loadConfig,
        createPlano,
        updatePlano,
        deletePlano,
        createParentesco,
        updateParentesco,
        deleteParentesco,
        updateConfig,
      }}
    >
      {children}
    </ConfigCadastroContext.Provider>
  );
}

export function useConfigCadastro() {
  const context = useContext(ConfigCadastroContext);
  if (context === undefined) {
    throw new Error('useConfigCadastro must be used within a ConfigCadastroProvider');
  }
  return context;
}
