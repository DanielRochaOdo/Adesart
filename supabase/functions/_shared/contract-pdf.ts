import { PDFDocument, StandardFonts } from "npm:pdf-lib@1.17.1";

export async function contractPdf(text: string, acceptance: { acceptedAt: string; automatic?: boolean; simulation?: boolean }) {
  if (!text.trim() || !Number.isFinite(Date.parse(acceptance.acceptedAt))) throw new Error("CONTRACT_PDF_INVALID");
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(new Date(acceptance.acceptedAt));
  pdf.setModificationDate(new Date(acceptance.acceptedAt));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 48;
  const S = 9.5;
  const L = 13;
  const MAX = W - M * 2;

  const clean = (v: string) => v
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, "");

  const wrap = (v: string) => {
    const out: string[] = [];
    let line = "";
    for (const w of clean(v).split(/\s+/)) {
      const candidate = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(candidate, S) <= MAX) line = candidate;
      else {
        if (line) out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
    return out.length ? out : [""];
  };

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const ensure = () => {
    if (y < M + L * 2) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };

  page.drawText("ODONTOART - CONTRATO DE ADESAO", { x: M, y, size: 13, font: bold });
  y -= 24;

  // A pergunta pertence à interação do Link; a conclusão interna já foi feita.
  const contractText = acceptance.automatic
    ? text.replace(/^Sr\(a\)\. [^\r\n]*, confirma\?\s*$/m, '').trimEnd()
    : text;
  const documentText = acceptance.simulation
    ? "SIMULACAO LOCAL - SEM VALIDADE COMO ACEITE OU AUTORIZACAO\n\n" + contractText
    : contractText;
  for (const p of clean(documentText).split("\n")) {
    ensure();
    if (!p.trim()) {
      y -= L;
      continue;
    }
    for (const line of wrap(p)) {
      ensure();
      page.drawText(line, { x: M, y, size: S, font });
      y -= L;
    }
    y -= 3;
  }

  y -= 8;
  const record = `Aceite eletrônico realizado em ${acceptance.acceptedAt}`;
  for (const line of acceptance.automatic ? [] : wrap(record)) {
    ensure();
    page.drawText(line, { x: M, y, size: S, font });
    y -= L;
  }

  return new Uint8Array(await pdf.save());
}
