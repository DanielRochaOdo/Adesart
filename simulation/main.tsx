import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useHolderEmailConfirmation } from '../src/components/cadastro/HolderEmailConfirmation';
import { welcomeEmail } from '../supabase/functions/_shared/welcome-email';
import { WELCOME_EMAIL_LOGO_BASE64, WELCOME_EMAIL_LOGO_CONTENT_ID } from '../supabase/functions/_shared/welcome-email-logo';
import { validHolderEmail } from '../src/lib/holderEmail';
import './style.css';

function Simulation() {
  const { confirmHolderEmail, emailConfirmationDialog } = useHolderEmailConfirmation();
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState('adesao');
  const [name, setName] = useState('Maria Exemplo');
  const [email, setEmail] = useState('titular@example.test');
  const [dependent, setDependent] = useState('João Exemplo');
  const [plan, setPlan] = useState('18');
  const [scenario, setScenario] = useState('success');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<{ html: string; pdf: string; fileName: string; email: string } | null>(null);

  function reset() {
    if (preview) URL.revokeObjectURL(preview.pdf);
    setPreview(null); setConfirmed(false); setStatus('');
  }

  async function complete(event: React.FormEvent) {
    event.preventDefault();
    if (confirmed || busy) return;
    if (email.trim() && !validHolderEmail(email)) { setStatus('Informe um e-mail válido do titular antes de concluir.'); return; }
    if (!name.trim() || (kind === 'inclusao_dependente' && !dependent.trim()) || !Number.isInteger(Number(plan)) || Number(plan) <= 0) {
      setStatus('Preencha os nomes e um código de plano válido.'); return;
    }
    if (!file || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) { setStatus('Anexe um documento ficticio PDF, JPG ou PNG de ate 5 MB.'); return; }
    setBusy(true); setStatus('');
    try {
      const recipient = await confirmHolderEmail(email);
      if (recipient === null) return;
      if (scenario === 'erp_failure') { setStatus('Falha simulada no ERP. Operação não concluída; nenhum e-mail gerado.'); return; }
      const payload = {
        kind, nome: name.trim(), companyCode: 1, vendedorNome: 'Consultor de teste',
        completedAt: new Date().toISOString(),
        participants: [{ nome: kind === 'adesao' ? name.trim() : dependent.trim(), plano: Number(plan) }],
      };
      setConfirmed(true);
      if (!recipient) { setStatus('Conclusao simulada sem envio de e-mail: endereco nao informado.'); return; }
      const pdf = URL.createObjectURL(file);
      const message = welcomeEmail({ ...payload, hasCoverageAttachments: false, internalCompletion: true });
      const html = message.html.replace(`cid:${WELCOME_EMAIL_LOGO_CONTENT_ID}`, `data:image/png;base64,${WELCOME_EMAIL_LOGO_BASE64}`);
      setPreview({ html, pdf, fileName: file.name, email: recipient });
      setStatus(scenario === 'email_failure'
        ? 'ERP confirmado na simulação. Falha simulada no envio do e-mail; não reenvie a adesão. A prévia e o documento continuam disponíveis.'
        : 'Conclusão simulada. E-mail capturado apenas nesta página; nenhum cadastro ou envio real foi realizado.');
    } catch (error) {
      setStatus(`Não foi possível concluir a simulação: ${error instanceof Error ? error.message : String(error)}`);
    } finally { setBusy(false); }
  }

  return <main>
    {emailConfirmationDialog}
    <header><span>AMBIENTE DE SIMULAÇÃO LOCAL</span><h1>Adesão e e-mail do titular</h1>
      <p>Sem login, banco, ERP ou SMTP. Use dados fictícios. Os dados existem somente nesta aba.</p>
    </header>
    <form onSubmit={complete} noValidate>
      <fieldset disabled={busy || confirmed}>
        <label>Documento anexado<input type="file" accept="application/pdf,image/jpeg,image/png" onChange={e => setFile(e.target.files?.[0] || null)} /></label>
        <label>Operação<select value={kind} onChange={e => setKind(e.target.value)}><option value="adesao">+ Nova adesão</option><option value="inclusao_dependente">Incluir dependente</option></select></label>
        <label>Nome do titular<input value={name} onChange={e => setName(e.target.value)} /></label>
        <label>E-mail do titular<input type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        {kind === 'inclusao_dependente' && <label>Nome do dependente<input value={dependent} onChange={e => setDependent(e.target.value)} /></label>}
        <label>Código do plano<input type="number" min="1" value={plan} onChange={e => setPlan(e.target.value)} /></label>
        <label>Cenário<select value={scenario} onChange={e => setScenario(e.target.value)}><option value="success">Conclusão com sucesso</option><option value="erp_failure">Falha no ERP</option><option value="email_failure">ERP concluído e falha no e-mail</option></select></label>
        <button type="submit">{busy ? 'Gerando prévia…' : 'Concluir simulação'}</button>
      </fieldset>
      <button type="button" className="secondary" disabled={busy} onClick={reset}>Novo teste</button>
    </form>
    {status && <p role="status" className="status">{status}</p>}
    {preview && <section><h2>Prévia do e-mail</h2><p>Para: <strong>{preview.email}</strong> · Não enviado</p>
      <a download={preview.fileName} href={preview.pdf}>Baixar documento anexado: {preview.fileName}</a>
      <iframe title="Prévia do e-mail de boas-vindas" sandbox="" srcDoc={preview.html} />
    </section>}
    <footer>Simulacao isolada: usa o documento anexado sem gerar aceite digital. Nenhum arquivo sai desta aba; ERP, SMTP e fila nao sao executados.</footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Simulation />);
