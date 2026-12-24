export type CsvCellValue = string | number | null | undefined;

const PURE_SIGNED_NUMBER_REGEX =
  /^[+-](?:\d+(?:[.,]\d+)?|\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/;

// Bloqueia gatilhos diretos (=, @) e qualquer caractere de controle C0/DEL inicial (\u0000-\u001F, \u007F),
// incluindo TAB (\t), LF (\n), CR (\r), NUL (\u0000), ESC (\u001B) etc.
const FORMULA_OR_CONTROL_START_REGEX = /^[=@\u0000-\u001F\u007F]/;
const SIGNED_PREFIX_REGEX = /^[+-]/;
// Bloqueia espaços, NBSP, caracteres invisíveis (BOM/ZWSP) ou caracteres de controle seguidos por gatilhos de fórmula
const LEADING_WHITESPACE_OR_CONTROL_FORMULA_REGEX =
  /^[\s\u0000-\u001F\u007F\u00A0\u200B-\u200D\uFEFF]+[=+\-@]/;

/**
 * Identifica strings puramente numéricas com sinal (ex.: "-150,00", "-1.250,50", "+42.5"),
 * que representam valores legítimos e não podem disparar fórmulas em planilhas.
 */
export function isSafeSignedNumberString(value: string): boolean {
  return PURE_SIGNED_NUMBER_REGEX.test(value);
}

/**
 * Formata valores monetários como número decimal puro em padrão pt-BR (ex.: "-150,00", "1250,50")
 * para colunas numéricas de CSV compatíveis com Excel e LibreOffice sem prefixo "R$" nem apóstrofo.
 */
export function formatCsvMoney(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const normalized = Math.abs(safe) < 0.005 ? 0 : safe;
  return normalized.toFixed(2).replace('.', ',');
}

/**
 * Neutraliza vetores de CSV Formula Injection (=, +, -, @, caracteres de controle C0/DEL
 * como TAB/CR/LF/NUL e variantes precedidas por espaços em branco ou caracteres invisíveis),
 * preservando acentuação, valores numéricos legítimos, separadores, aspas e quebras de linha.
 */
export function sanitizeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return '';

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  const raw = String(value);
  if (raw.length === 0) return '';

  if (FORMULA_OR_CONTROL_START_REGEX.test(raw)) {
    return `'${raw}`;
  }

  if (SIGNED_PREFIX_REGEX.test(raw)) {
    return isSafeSignedNumberString(raw) ? raw : `'${raw}`;
  }

  if (LEADING_WHITESPACE_OR_CONTROL_FORMULA_REGEX.test(raw)) {
    return `'${raw}`;
  }

  return raw;
}

/**
 * Sanitiza e aplica o escape padrão RFC 4180 para CSV delimitado por ponto e vírgula (;),
 * protegendo separadores, aspas duplas e quebras de linha (\n e \r).
 */
export function escapeCsvCell(value: CsvCellValue): string {
  const safe = sanitizeCsvCell(value);
  if (
    safe.includes(';') ||
    safe.includes('"') ||
    safe.includes('\n') ||
    safe.includes('\r')
  ) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Constrói o conteúdo CSV completo com BOM UTF-8 (\uFEFF), delimitador ";" e
 * quebras de linha CRLF (\r\n) para compatibilidade com Excel e LibreOffice.
 */
export function buildCsvContent(
  headers: string[],
  rows: Array<Array<CsvCellValue>>
): string {
  const csvLines = [
    headers.map(escapeCsvCell).join(';'),
    ...rows.map((row) => row.map(escapeCsvCell).join(';')),
  ];
  return `\uFEFF${csvLines.join('\r\n')}`;
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<CsvCellValue>>
): void {
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, filename);
}

export function exportJsonBackup(filename: string, payload: unknown): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  triggerBlobDownload(blob, filename);
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface PrintableReportPayload {
  title: string;
  subtitle?: string;
  company: {
    tradeName: string;
    legalName: string;
    cnpj: string;
    city?: string;
    state?: string;
  };
  filterSummary?: string;
  kpis?: Array<{ label: string; value: string; note?: string }>;
  headers: string[];
  rows: Array<Array<string | number>>;
  disclaimer?: string;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Gera um documento HTML limpo em iframe oculto e dispara a impressão/salvamento em PDF
 * sem recorrer a window.open (evitando bloqueio em iframe/pop-up blockers).
 */
export function exportStructuredReportToPdf(payload: PrintableReportPayload): void {
  const generatedAt = new Date().toLocaleString('pt-BR');
  const kpiHtml = payload.kpis?.length
    ? `<div class="kpis">${payload.kpis
        .map(
          (k) => `
        <div class="kpi">
          <div class="kpi-label">${escapeHtml(k.label)}</div>
          <div class="kpi-value">${escapeHtml(k.value)}</div>
          ${k.note ? `<div class="kpi-note">${escapeHtml(k.note)}</div>` : ''}
        </div>`
        )
        .join('')}</div>`
    : '';

  const head = payload.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const body = payload.rows.length
    ? payload.rows
        .map(
          (r) =>
            `<tr>${r.map((c) => `<td>${escapeHtml(String(c))}</td>`).join('')}</tr>`
        )
        .join('')
    : `<tr><td colspan="${Math.max(1, payload.headers.length)}" class="empty">Nenhum registro no período selecionado.</td></tr>`;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(payload.title)} — NEO MEI</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; color: #0f172a; margin: 0; padding: 24px; font-size: 11px; line-height: 1.45; }
    header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; gap: 16px; }
    .brand { font-size: 16px; font-weight: 800; letter-spacing: -0.02em; color: #0f172a; }
    .brand span { color: #7c3aed; }
    .meta { text-align: right; color: #475569; font-size: 10px; }
    h1 { font-size: 17px; margin: 6px 0 2px; color: #0f172a; }
    .subtitle { color: #475569; margin: 0; font-size: 11px; }
    .filters { margin-bottom: 14px; padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; font-size: 10px; color: #334155; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc; }
    .kpi-label { font-size: 9px; color: #475569; text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi-value { font-size: 14px; font-weight: 700; color: #0f172a; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .kpi-note { font-size: 9px; color: #64748b; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; color: #334155; font-size: 10px; }
    td { font-variant-numeric: tabular-nums; }
    .empty { text-align: center; color: #64748b; padding: 14px; }
    .disclaimer { margin-top: 20px; padding: 10px 12px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 9.5px; color: #475569; }
    footer { margin-top: 16px; border-top: 1px solid #e2e8f0; padding-top: 8px; display: flex; justify-content: space-between; font-size: 9px; color: #64748b; }
    @media print { body { padding: 10mm; } }
  </style>
</head>
<body>
  <header>
    <div>
      <div class="brand">NEO <span>MEI</span></div>
      <h1>${escapeHtml(payload.title)}</h1>
      ${payload.subtitle ? `<p class="subtitle">${escapeHtml(payload.subtitle)}</p>` : ''}
    </div>
    <div class="meta">
      <div><strong>${escapeHtml(payload.company.tradeName || payload.company.legalName)}</strong></div>
      ${payload.company.cnpj ? `<div>CNPJ: ${escapeHtml(payload.company.cnpj)}</div>` : ''}
      <div>Gerado em: ${escapeHtml(generatedAt)}</div>
    </div>
  </header>
  ${payload.filterSummary ? `<div class="filters">${escapeHtml(payload.filterSummary)}</div>` : ''}
  ${kpiHtml}
  <table>
    <thead><tr>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
  ${payload.disclaimer ? `<div class="disclaimer">${escapeHtml(payload.disclaimer)}</div>` : ''}
  <footer>
    <span>NEO MEI — Sistema de Gestão Financeira e Fiscal para MEI (NeoDigital)</span>
    <span>Relatório de apoio à gestão — não substitui orientação contábil oficial</span>
  </footer>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  iframe.contentWindow.focus();
  iframe.contentWindow.print();

  window.setTimeout(() => {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }, 1500);
}
