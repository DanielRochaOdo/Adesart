import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Cadastro } from './useCadastros';

export interface CadastroFilter {
  status: 'pendentes' | 'enviados';
  busca: 'associado' | 'empresa';
  nome: string; cpf: string; cnpj: string; codigo: string;
  tipo: string; vendedor: string; status_adesao: string;
  inicio: string; fim: string;
}
type Cursor = { updated_at: string; id: string };
interface Page { items: Cadastro[]; has_more: boolean; next_cursor: Cursor | null }

export function firstCadastroMonthDay() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

export async function readCadastroDetail(id: string): Promise<Cadastro> {
  const { data, error } = await supabase.from('cadastros').select('*').eq('id', id).single();
  if (error) throw error;
  return data as Cadastro;
}

export function useCadastroPage(filter: CadastroFilter, revision = 0) {
  const { profile } = useAuth();
  const key = JSON.stringify(filter);
  const owner = profile?.id;
  const navigationKey = `${owner}:${key}`;
  const [navigation, setNavigation] = useState<{key: string; cursors: (Cursor | null)[]}>({key: navigationKey, cursors: [null]});
  const cursors = navigation.key === navigationKey ? navigation.cursors : [null];
  const after = cursors[cursors.length - 1];
  const afterKey = JSON.stringify(after);
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [countError, setCountError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const requestKey = JSON.stringify([owner, key, afterKey, revision, reload]);
  const countKey = JSON.stringify([owner, key, revision, reload]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [countLoadedKey, setCountLoadedKey] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    const id = ++generation.current;
    const controller = new AbortController();
    setPage(null); setLoading(true); setError(null);
    const start = performance.now();
    void (async () => {
      try {
        const {data, error: queryError} = await supabase.rpc('get_cadastros_page_v1', {
          p_filter: JSON.parse(key), p_after: JSON.parse(afterKey), p_limit: 50,
        }).abortSignal(controller.signal);
        if (queryError) throw queryError;
        if (id === generation.current && !controller.signal.aborted) {
          setPage(data as Page);
          setLoadedKey(requestKey);
          console.info('[cadastros.page]', {rows: data.items.length, duration_ms: Math.round(performance.now() - start)});
        }
      } catch (failure) {
        if (!controller.signal.aborted && id === generation.current) {
          console.error('[cadastros.page]', failure);
          setLoadedKey(requestKey);
          setError('Nao foi possivel carregar esta pagina. Tente novamente.');
        }
      } finally { if (!controller.signal.aborted && id === generation.current) setLoading(false); }
    })();
    return () => controller.abort();
  }, [key, afterKey, revision, reload, owner, requestKey]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setCount(null); setCountError(null);
    void (async () => {
      try {
        const {data, error: queryError} = await supabase.rpc('count_cadastros_filtered_v1', {p_filter: JSON.parse(key)}).abortSignal(controller.signal);
        if (queryError) throw queryError;
        if (!Number.isSafeInteger(Number(data)) || data === null) throw new Error('Contador de cadastros invalido');
        if (active) { setCount(Number(data)); setCountLoadedKey(countKey); }
      } catch (failure) {
        if (active) {
          console.error('[cadastros.count]', failure);
          setCountLoadedKey(countKey);
          setCountError('Total indisponivel.');
        }
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [key, revision, reload, owner, countKey]);

  const exportAll = useCallback(async () => {
    const rows: Cadastro[] = [];
    let cursor: Cursor | null = null;
    do {
      const {data, error: queryError} = await supabase.rpc('get_cadastros_page_v1', {p_filter: JSON.parse(key), p_after: cursor, p_limit: 50});
      if (queryError) throw queryError;
      const next = data as Page;
      rows.push(...next.items);
      if (!next.has_more) return rows;
      if (!next.next_cursor || JSON.stringify(cursor) === JSON.stringify(next.next_cursor)) throw new Error('Cursor de exportacao invalido');
      cursor = next.next_cursor;
    } while (true);
  }, [key]);

  const currentPage = loadedKey === requestKey ? page : null;
  const busy = loading || loadedKey !== requestKey;
  return {
    items: currentPage?.items ?? [], loading: busy, error: loadedKey === requestKey ? error : null,
    count: countLoadedKey === countKey ? count : null,
    countError: countLoadedKey === countKey ? countError : null, exportAll,
    pageNumber: cursors.length, hasMore: currentPage?.has_more === true,
    refresh: () => setReload(value => value + 1),
    next: () => { if (!busy && page?.has_more && page.next_cursor) setNavigation({key: navigationKey, cursors: [...cursors, page.next_cursor]}); },
    previous: () => { if (!busy && cursors.length > 1) setNavigation({key: navigationKey, cursors: cursors.slice(0, -1)}); },
  };
}
