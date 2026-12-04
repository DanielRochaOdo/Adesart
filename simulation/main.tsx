import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { contractPdf } from '../supabase/functions/_shared/contract-pdf';
import { simulationContract } from './contract';
import { welcomeEmail } from '../supabase/functions/_shared/welcome-email';
import { WELCOME_EMAIL_LOGO_BASE64, WELCOME_EMAIL_LOGO_CONTENT_ID } from '../supabase/functions/_shared/welcome-email-logo';
import { validHolderEmail } from '../src/lib/holderEmail';
import './style.css';

function Simulation() {
  const [kind, setKind] = useState('adesao');
  const [name, setName] = useState('Maria Exemplo');
  const [email, setEmail] = useState('titular@example.test');
  const [dependent, setDependent] = useState('João Exemplo');
  const [plan, setPlan] = useState('18');
  const [cpf, setCpf] = useState('00000000000');
  const [company, setCompany] = useState('Empresa de demonstração');
  const [monthlyValue, setMonthlyValue] = useState('39.90');
  const [months, setMonths] = useState('12');
  const [scenario, setScenario] = useState('success');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<{ html: string; pdf: string; email: string } | null>(null);

  function reset() {
    if (preview) URL.revokeObjectURL(preview.pdf);
    setPreview(null); setConfirmed(false); setStatus('');
  }

  async function complete(event: React.FormEvent) {
    event.preventDefault();
    if (confirmed || busy) return;
    if (!validHolderEmail(email)) { setStatus('Informe um e-mail válido do titular antes de concluir.'); return; }
    if (!name.trim() || (kind === 'inclusao_dependente' && !dependent.trim()) || !Number.isInteger(Number(plan)) || Number(plan) <= 0) {
      setStatus('Preencha os nomes e um código de plano válido.'); return;
    }
    setBusy(true); setStatus('');
    try {
      if (scenario === 'erp_failure') { setStatus('Falha simulada no ERP. Operação não concluída; nenhum aceite ou e-mail gerado.'); return; }
      const payload = {
        kind, nome: name.trim(), companyCode: 1, vendedorNome: 'Consultor de teste',
        completedAt: new Date().toISOString(),
        participants: [{ nome: kind === 'adesao' ? name.trim() : dependent.trim(), plano: Number(plan) }],
      };
      const text = simulationContract({ name: payload.nome, cpf, company,
        beneficiaries: payload.participants.map(p => p.nome), monthlyValue: Number(monthlyValue),
        months: Number(months), completedAt: payload.completedAt });
      const bytes = await contractPdf(text, { acceptedAt: payload.completedAt, automatic: true, simulation: true });
      setConfirmed(true);
      const pdf = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
      const message = welcomeEmail({ ...payload, hasCoverageAttachments: false });
      const html = message.html.replace(`cid:${WELCOME_EMAIL_LOGO_CONTENT_ID}`, `data:image/png;base64,${WELCOME_EMAIL_LOGO_BASE64}`);
      setPreview({ html, pdf, email: email.trim().toLowerCase() });
      setStatus(scenario === 'email_failure'
        ? 'ERP confirmado na simulação. Falha simulada no envio do e-mail; não reenvie a adesão. A prévia e o aceite continuam disponíveis.'
        : 'Conclusão simulada. E-mail capturado apenas nesta página; nenhum cadastro ou envio real foi realizado.');
    } catch (error) {
      setStatus(`Não foi possível concluir a simulação: ${error instanceof Error ? error.message : String(error)}`);
    } finally { setBusy(false); }
  }

  return <main>
    <header><span>AMBIENTE DE SIMULAÇÃO LOCAL</span><h1>Adesão e e-mail do titular</h1>
      <p>Sem login, banco, ERP ou SMTP. Use dados fictícios. Os dados existem somente nesta aba.</p>
    </header>
    <form onSubmit={complete} noValidate>
      <fieldset disabled={busy || confirmed}>
        <label>Operação<select value={kind} onChange={e => setKind(e.target.value)}><option value="adesao">+ Nova adesão</option><option value="inclusao_dependente">Incluir dependente</option></select></label>
        <label>Nome do titular<input value={name} onChange={e => setName(e.target.value)} /></label>
        <label>E-mail do titular<input type="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>CPF fictício do titular<input value={cpf} onChange={e => setCpf(e.target.value)} maxLength={11} /></label>
        <label>Empresa fictícia<input value={company} onChange={e => setCompany(e.target.value)} /></label>
        {kind === 'inclusao_dependente' && <label>Nome do dependente<input value={dependent} onChange={e => setDependent(e.target.value)} /></label>}
        <label>Código do plano<input type="number" min="1" value={plan} onChange={e => setPlan(e.target.value)} /></label>
        <label>Valor mensal total (R$)<input type="number" min="0.01" step="0.01" value={monthlyValue} onChange={e => setMonthlyValue(e.target.value)} /></label>
        <label>Vigência simulada (meses)<input type="number" min="1" max="999" value={months} onChange={e => setMonths(e.target.value)} /></label>
        <label>Cenário<select value={scenario} onChange={e => setScenario(e.target.value)}><option value="success">Conclusão com sucesso</option><option value="erp_failure">Falha no ERP</option><option value="email_failure">ERP concluído e falha no e-mail</option></select></label>
        <button type="submit">{busy ? 'Gerando prévia…' : 'Concluir simulação'}</button>
      </fieldset>
      <button type="button" className="secondary" disabled={busy} onClick={reset}>Novo teste</button>
    </form>
    {status && <p role="status" className="status">{status}</p>}
    {preview && <section><h2>Prévia do e-mail</h2><p>Para: <strong>{preview.email}</strong> · Não enviado</p>
      <a download="Aceite-SIMULACAO.pdf" href={preview.pdf}>Baixar PDF de aceite</a>
      <p>Somente o aceite é exibido neste teste. A seleção de PDFs de cobertura e o contrato anexado não são exercitados aqui.</p>
      <iframe title="Prévia do e-mail de boas-vindas" sandbox="" srcDoc={preview.html} />
    </section>}
    <footer>Modelo padrão do Link versionado no projeto, com a mesma regra de vigência e formatação PDF. Valores e prazo são fictícios; no Link vêm do ERP. Modelos específicos de planos configurados no banco não são consultados. Esta simulação não representa aceite do titular nem comprova validade jurídica.</footer>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Simulation />);
