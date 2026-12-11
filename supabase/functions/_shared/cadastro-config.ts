/** Contrato puro de Configurações > Geral, compartilhado com o Web/iOS. */
export interface CadastroRuleLists {
  situacoes_que_barram: number[];
  planos_validos: number[];
  planos_ocultos: string[];
  codigos_empresa_invalidos: string[];
}

export interface CadastroConfig extends CadastroRuleLists {
  id: number;
  ativar_lemmit: boolean;
  exigir_arquivo: boolean;
  lemmit_dependente: boolean;
  lemmit_inclusao_dependente: boolean;
  created_at: string;
  updated_at: string;
}

export function parseConfigCodes(value: unknown, field: string): number[] {
  if (!Array.isArray(value)) throw new Error(`CADASTRO_CONFIG_INVALID:${field}`);
  return [...new Set(value.map((item: unknown) => {
    if ((typeof item !== "string" && typeof item !== "number") || !/^\d+$/.test(String(item).trim())) {
      throw new Error(`CADASTRO_CONFIG_INVALID:${field}`);
    }
    const code = Number(item);
    if (!Number.isSafeInteger(code) || code < 0 || code > 2147483647) {
      throw new Error(`CADASTRO_CONFIG_INVALID:${field}`);
    }
    return code;
  }))];
}

export function parseConfigCodesInput(value: string): number[] {
  return parseConfigCodes(value.trim() === "" ? [] : value.split(","), "codigos");
}

export function parseCadastroRuleLists(value: unknown): CadastroRuleLists {
  const row = value as Record<string, unknown> | null;
  if (!row) throw new Error("CADASTRO_CONFIG_UNAVAILABLE");
  return {
    situacoes_que_barram: parseConfigCodes(row.situacoes_que_barram, "situacoes_que_barram"),
    planos_validos: parseConfigCodes(row.planos_validos, "planos_validos"),
    planos_ocultos: parseConfigCodes(row.planos_ocultos, "planos_ocultos").map(String),
    codigos_empresa_invalidos: parseConfigCodes(row.codigos_empresa_invalidos, "codigos_empresa_invalidos").map(String),
  };
}

export function parseCadastroConfig(value: unknown): CadastroConfig {
  const row = value as CadastroConfig | null;
  const lists = parseCadastroRuleLists(row);
  if (row?.id !== 1) throw new Error("CADASTRO_CONFIG_INVALID:id");
  for (const field of ["ativar_lemmit", "exigir_arquivo", "lemmit_dependente", "lemmit_inclusao_dependente"] as const) {
    if (typeof row[field] !== "boolean") throw new Error(`CADASTRO_CONFIG_INVALID:${field}`);
  }
  return { ...row, ...lists };
}

export type LemmitContext = "titular" | "dependente" | "inclusao_dependente";
export function isLemmitEnabled(config: CadastroConfig, context: unknown): boolean {
  switch (context) {
    case "titular": return config.ativar_lemmit;
    case "dependente": return config.lemmit_dependente;
    case "inclusao_dependente": return config.lemmit_inclusao_dependente;
    default: throw new Error("LEMMIT_CONTEXT_REQUIRED");
  }
}
