import { contractPdf } from './contract-pdf.ts';
import { renderInternalContract } from './internal-contract.ts';

export async function internalAceitePdf(payload: any, _operationId: string): Promise<Uint8Array> {
  return contractPdf(renderInternalContract(payload), { acceptedAt: payload.completedAt, automatic: true });
}
