/** Shared with Web/iOS; Android applies the same eight-digit CEP requirement. */
export function cadastroCepError(value: unknown): string | null {
  return String(value ?? '').replace(/\D/g, '').length === 8
    ? null
    : 'Informe um CEP válido de 8 dígitos antes de cadastrar.';
}
