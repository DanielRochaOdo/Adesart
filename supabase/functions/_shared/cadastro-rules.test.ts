import {
  isActiveErpMember,
  isActiveTitularForInclusion,
  resolveLinkCpfFlow,
  isHiddenCadastroPlan,
  evaluateNewAdhesionEligibility,
  evaluateNewAdhesionPreflight,
  newAdhesionBlockResponse,
  loadCadastroRules,
  type CadastroRules,
} from "./cadastro-rules.ts";

const rules: CadastroRules = {
  situacoes_que_barram: [1, 4, 6],
  planos_validos: [4, 11, 3, 26],
  planos_ocultos: ["106", "139"],
  codigos_empresa_invalidos: ["2", "4", "5", "6", "18"],
};
const CPF = "11122233344";
const assert = (condition: boolean, description: string) => {
  if (!condition) throw new Error(description);
};
const makeAssociation = (plan: number, situation: number, company = 239, type = 1) => ({
  cpf: CPF,
  codigo: company * 100 + plan,
  codigoDaEmpresa: company,
  dependentes: [
    { tipo: type, numeroCpfDependente: CPF, codigoPlano: plan,
      codigoSituacao: situation, nomeSituacao: situation === 1 ? "ATIVO" : "INATIVO" },
  ],
});

Deno.test("Link: titular ativo com qualquer plano vai para inclusão de dependentes", () => {
  for (const plano of [3, 6, 26, 106, 139]) {
    const member = makeAssociation(plano, 1);
    const decision = resolveLinkCpfFlow([member], CPF, rules, 239);
    assert(decision.kind === "existing_member", `titular ativo plano ${plano}`);
    assert(isActiveTitularForInclusion(member, CPF), `titular ativo plano ${plano} foi negado`);
  }
});

Deno.test("Link: nunca transformar dependente ativo em titular", () => {
  const dependent = makeAssociation(6, 1, 239, 2);
  const decision = resolveLinkCpfFlow([dependent], CPF, rules, 239);
  assert(decision.kind !== "existing_member", "dependente ativo não é titular");
  assert(!isActiveTitularForInclusion(dependent, CPF), "dependente não pode incluir como titular");
});

Deno.test("Link: vínculos múltiplos priorizam titular ativo da empresa do Link", () => {
  const allowed = makeAssociation(6, 1, 239);
  const unrelated = makeAssociation(139, 4, 471);
  const decision = resolveLinkCpfFlow([unrelated, allowed], CPF, rules, 239);
  assert(decision.kind === "existing_member", "bloqueio de recadastro não impede inclusão válida");
  assert(decision.matched?.associado.codigoDaEmpresa === 239, "empresa vinculada ao Link deve ser priorizada");

  const otherActive = makeAssociation(26, 1, 556);
  const ranked = resolveLinkCpfFlow([otherActive, allowed], CPF, rules, 239);
  assert(ranked.matched?.associado.codigoDaEmpresa === 239, "preferência de vínculo ativo");
});

Deno.test("Link: sem titular ativo, bloquear recadastro quando situação e plano impedirem", () => {
  const inactive = makeAssociation(6, 4, 239);
  const decision = resolveLinkCpfFlow([inactive], CPF, rules, 239);
  assert(decision.kind === "blocked", "vínculo sem titular ativo impedido para recadastro");
  assert(!isActiveTitularForInclusion(inactive, CPF), "não deve incluir dependente de titular inativo");
  assert(resolveLinkCpfFlow([], CPF, rules).kind === "new_member", "novo CPF prossegue como nova adesão");
});

Deno.test("Nova Adesão: situação e plano configurados decidem o bloqueio, inclusive ATIVO", () => {
  for (const plano of [3, 4, 6, 11, 26, 139]) {
    for (const situacao of [1, 2, 4, 6]) {
      for (const tipo of [1, 2]) {
        const member = makeAssociation(plano, situacao, 239, tipo);
        const eligibility = evaluateNewAdhesionEligibility([member], CPF, rules);
        const blocked = [1, 4, 6].includes(situacao) && [6, 139].includes(plano);
        assert(eligibility.blocked === blocked,
          `CPF tipo ${tipo}, situação ${situacao}, plano ${plano}: bloqueio esperado ${blocked}`);
        assert(eligibility.reason === (blocked
          ? situacao === 1 ? "ACTIVE_IN_ERP" : "BLOCKED_BY_CADASTRO_CONFIG"
          : null), "motivo deve corresponder à decisão configurada");
      }
    }
  }
});

Deno.test("Nova Adesão: plano 3 ativo e histórico cancelado permitem recadastro", () => {
  const particular = makeAssociation(3, 1, 1030);
  const cancelled = makeAssociation(139, 2, 239);
  for (const records of [[particular, cancelled], [cancelled, particular]]) {
    const result = evaluateNewAdhesionEligibility(records, "111.222.333-44", rules);
    assert(!result.blocked && result.matched === null, "Particular ativo não pode ignorar Planos Válidos");
  }
});

Deno.test("Nova Adesão: alterações de configuração valem sem exceções fixas por plano ou situação", () => {
  const particular = makeAssociation(3, 1);
  assert(evaluateNewAdhesionEligibility([particular], CPF,
    { ...rules, planos_validos: [4, 11, 26] }).blocked, "remover plano 3 passa a bloquear");
  assert(!evaluateNewAdhesionEligibility([particular], CPF,
    { ...rules, planos_validos: [], situacoes_que_barram: [4, 6] }).blocked,
    "remover situação 1 libera mesmo estando ATIVO");
  assert(!evaluateNewAdhesionEligibility([particular], CPF,
    { ...rules, planos_validos: [], situacoes_que_barram: [] }).blocked,
    "lista vazia de situações não aplica bloqueio");
  assert(evaluateNewAdhesionEligibility([particular], CPF,
    { ...rules, planos_validos: [] }).blocked, "lista vazia de planos não permite exceções");
  assert(!evaluateNewAdhesionEligibility([makeAssociation(139, 1)], CPF,
    { ...rules, planos_validos: [139] }).blocked,
    "plano histórico oculto pode ser válido para recadastro; ocultação rege nova seleção");
});

Deno.test("Nova Adesão: outro vínculo impeditivo do mesmo CPF mantém o bloqueio", () => {
  const particular = makeAssociation(3, 1, 1030);
  const blocked = makeAssociation(139, 1, 239);
  for (const records of [[particular, blocked], [blocked, particular]]) {
    const result = evaluateNewAdhesionEligibility(records, CPF, rules);
    assert(result.blocked && result.matched?.associado === blocked,
      "plano válido não pode liberar outro vínculo impeditivo do CPF");
  }
  const otherCpf = { ...blocked, cpf: "99988877766", dependentes: [
    { ...blocked.dependentes[0], numeroCpfDependente: "99988877766" },
  ] };
  assert(!evaluateNewAdhesionEligibility([particular, otherCpf], CPF, rules).blocked,
    "vínculo de outro CPF não bloqueia o solicitante");
});

Deno.test("Envio: plano permitido ativo não se confunde com nova adesão confirmada", () => {
  const particular = makeAssociation(3, 1, 1030);
  const sameCompany = evaluateNewAdhesionPreflight([particular], CPF, 1030, rules);
  assert(!sameCompany.shouldBlock && sameCompany.active,
    "recadastro permitido mantém evidência de vínculo anterior para não reconciliar como novo");
  assert(sameCompany.activeCodigoAssociado === particular.codigo, "identifica vínculo anterior");

  const otherCompany = evaluateNewAdhesionPreflight([particular], CPF, 239, rules);
  assert(!otherCompany.shouldBlock && !otherCompany.active && otherCompany.activeCodigoAssociado === null,
    "Particular de outra empresa não confirma adesão na empresa de destino");

  const created = makeAssociation(26, 1, 239);
  const afterSend = evaluateNewAdhesionPreflight([particular, created], CPF, 239, rules);
  assert(!afterSend.shouldBlock && afterSend.active && afterSend.activeCodigoAssociado === created.codigo,
    "novo vínculo é observado na empresa de destino mesmo quando seu plano permite recadastro");
  const dependent = evaluateNewAdhesionPreflight([makeAssociation(3, 1, 239, 2)], CPF, 239, rules);
  assert(!dependent.active, "dependente ativo não confirma nova adesão de titular");
});

Deno.test("Configuração: leitura atual governa consulta e pré-validação de envio", async () => {
  let config = { ...rules };
  let reads = 0;
  const supabase = { from: (table: string) => {
    assert(table === "cadastro_config", "fonte canônica da configuração");
    return { select: () => ({ eq: (column: string, id: number) => {
      assert(column === "id" && id === 1, "registro canônico da configuração");
      return { maybeSingle: () => { reads++; return Promise.resolve({ data: config, error: null }); } };
    } }) };
  } };
  const records = [makeAssociation(3, 1, 1030)];
  assert(!evaluateNewAdhesionEligibility(records, CPF, await loadCadastroRules(supabase)).blocked,
    "consulta libera plano 3");
  config = { ...rules, planos_validos: [4, 11, 26] };
  const beforeSend = evaluateNewAdhesionPreflight(records, CPF, 239, await loadCadastroRules(supabase));
  assert(beforeSend.shouldBlock, "envio revalida configuração alterada desde a consulta inicial");
  config = { ...rules, situacoes_que_barram: [], planos_validos: [] };
  assert(!evaluateNewAdhesionPreflight(records, CPF, 239, await loadCadastroRules(supabase)).shouldBlock,
    "listas vazias são preservadas; não usar padrões fixos");
  assert(reads === 3, "cada operação consulta a configuração atual");
});

Deno.test("Bloqueio: resposta distingue vínculo ativo de outra situação impeditiva", () => {
  assert(newAdhesionBlockResponse("ACTIVE_IN_ERP").code === "CPF_ACTIVE_IN_ERP",
    "vínculo ativo impeditivo preserva código compatível com clientes");
  const blocked = newAdhesionBlockResponse("BLOCKED_BY_CADASTRO_CONFIG");
  assert(blocked.code === "CPF_BLOCKED_BY_CADASTRO_CONFIG" && !blocked.error.includes("ativo"),
    "situação não ativa não deve ser anunciada como adesão ativa");
});

Deno.test("Nova Adesão: ex-dependente inativo segue se não houver bloqueio de recadastro", () => {
  const inactiveAllowed = makeAssociation(3, 4, 239, 2);
  const result = evaluateNewAdhesionEligibility([inactiveAllowed], CPF, rules);
  assert(!result.blocked, "ex-dependente inativo, plano permitido, pode iniciar nova adesão");

  const inactiveBlocked = makeAssociation(139, 4, 239, 2);
  assert(evaluateNewAdhesionEligibility([inactiveBlocked], CPF, rules).blocked,
    "ex-dependente inativo com situação/plano impeditivo não pode recadastrar");

  const activeOtherCompany = makeAssociation(139, 1, 1816, 2);
  assert(evaluateNewAdhesionEligibility([inactiveAllowed, activeOtherCompany], CPF, rules).blocked,
    "outro vínculo em situação impeditiva e plano não permitido bloqueia nova adesão");
});

Deno.test("Link: titular ativo só inclui dependentes na própria empresa", () => {
  const holder239 = makeAssociation(139, 1, 239);
  const mismatch = resolveLinkCpfFlow([holder239], CPF, rules, 1816);
  assert(mismatch.kind === "company_mismatch", "titular 239 não pode incluir pelo link 1816");
  const match = resolveLinkCpfFlow([holder239], CPF, rules, 239);
  assert(match.kind === "existing_member", "titular 239 pode incluir pelo link 239");

  const holder1816 = makeAssociation(3, 1, 1816);
  const combined = resolveLinkCpfFlow([holder239, holder1816], CPF, rules, 1816);
  assert(combined.kind === "existing_member" &&
    combined.matched?.associado?.codigoDaEmpresa === 1816,
    "múltiplos vínculos: usa somente o vínculo da empresa do Link");
});

Deno.test("Planos ocultos afetam novos dependentes e nunca o plano histórico do titular", () => {
  assert(isHiddenCadastroPlan(139, rules), "plano oculto para nova seleção");
  assert(!isHiddenCadastroPlan(6, rules), "plano não oculto");
  const nextRules = { ...rules, planos_ocultos: ["777"] };
  assert(!isHiddenCadastroPlan(139, nextRules), "remoção dinâmica");
  assert(isHiddenCadastroPlan(777, nextRules), "adição dinâmica");
  assert(isActiveErpMember({ codigoSituacao: 1, codigoPlano: 139 }), "plano atual não altera a situação ativa");
});
