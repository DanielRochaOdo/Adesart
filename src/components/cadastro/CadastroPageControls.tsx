import type { useCadastroPage } from '../../hooks/useCadastroPage';

export function CadastroPageControls({page}: {page: ReturnType<typeof useCadastroPage>}) {
  return <div className="vm-cadastro-card my-4 flex flex-wrap items-center gap-3 rounded-2xl p-4" aria-live="polite">
    <span>Pagina {page.pageNumber} · {page.items.length} registros · Total: {page.countError ?? page.count ?? 'consultando'}</span>
    <span className="text-sm">Agrupamentos e quantidades dos grupos referem-se a esta pagina.</span>
    <button type="button" className="vm-glass-secondary rounded-lg px-3 py-2 disabled:opacity-50" disabled={page.loading || page.pageNumber === 1} onClick={page.previous}>Anterior</button>
    <button type="button" className="vm-glass-secondary rounded-lg px-3 py-2 disabled:opacity-50" disabled={page.loading || !page.hasMore} onClick={page.next}>Proxima</button>
    <button type="button" className="vm-glass-secondary rounded-lg px-3 py-2 disabled:opacity-50" disabled={page.loading} onClick={page.refresh}>Atualizar</button>
    {page.loading && <span>Carregando pagina...</span>}
    {page.error && <p role="alert" className="text-red-600">{page.error}</p>}
  </div>;
}
