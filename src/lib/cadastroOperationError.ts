/** Display the canonical backend decision without changing cadastro status or retrying. */
export class CadastroOperationError extends Error {
  readonly code?: string;
  readonly completionAttemptId?: string;
  readonly requestId: string | null;
  readonly status: number;
  readonly responseBody: unknown;

  constructor(response: Pick<Response, 'status' | 'headers'>, body: Record<string, unknown>) {
    const requestId = response.headers.get('sb-request-id') || response.headers.get('x-request-id');
    const attemptId = typeof body.completionAttemptId === 'string' ? body.completionAttemptId : undefined;
    const message = typeof body.error === 'string' ? body.error : 'O servidor não retornou uma mensagem de erro. Informe a referência ao suporte.';
    const reference = attemptId || requestId;
    super(`${message}${reference ? ` Referência: ${reference}.` : ''}`);
    this.name = 'CadastroOperationError';
    this.code = typeof body.code === 'string' ? body.code : undefined;
    this.completionAttemptId = attemptId;
    this.requestId = requestId;
    this.status = response.status;
    this.responseBody = body;
  }
}
