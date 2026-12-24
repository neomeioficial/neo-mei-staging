import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvContent,
  escapeCsvCell,
  formatCsvMoney,
  isSafeSignedNumberString,
  sanitizeCsvCell,
} from './exportService';

test('BUG-005: neutraliza payloads clássicos de CSV Formula Injection (=, +, -, @, TAB, CR, LF)', () => {
  const vectors: Array<{ input: string; expectedSanitized: string }> = [
    { input: '=1+1', expectedSanitized: "'=1+1" },
    { input: '=CMD|\' /C calc\'!A0', expectedSanitized: "'=CMD|' /C calc'!A0" },
    { input: '=HYPERLINK("https://evil.example","Clique")', expectedSanitized: '\'=HYPERLINK("https://evil.example","Clique")' },
    { input: '+SUM(A1:A5)', expectedSanitized: "'+SUM(A1:A5)" },
    { input: '+1+1', expectedSanitized: "'+1+1" },
    { input: '-2+3+cmd|\' /C calc\'!A0', expectedSanitized: "'-2+3+cmd|' /C calc'!A0" },
    { input: '-SUM(B1:B10)', expectedSanitized: "'-SUM(B1:B10)" },
    { input: '@SUM(1+1)*cmd|\' /C calc\'!A0', expectedSanitized: "'@SUM(1+1)*cmd|' /C calc'!A0" },
    { input: '\t=1+1', expectedSanitized: "'\t=1+1" },
    { input: '\r=1+1', expectedSanitized: "'\r=1+1" },
    { input: '\n=1+1', expectedSanitized: "'\n=1+1" },
    { input: '   =1+1', expectedSanitized: "'   =1+1" },
    { input: '  +cmd|\' /C calc\'!A0', expectedSanitized: "'  +cmd|' /C calc'!A0" },
    { input: '  -HYPERLINK("https://evil.example")', expectedSanitized: '\'  -HYPERLINK("https://evil.example")' },
    { input: '  @SUM(A1:A2)', expectedSanitized: "'  @SUM(A1:A2)" },
  ];

  for (const { input, expectedSanitized } of vectors) {
    const actual = sanitizeCsvCell(input);
    assert.equal(actual, expectedSanitized, `Falha ao neutralizar vetor: ${JSON.stringify(input)}`);
  }
});

test('BUG-005 (QA 2.0.1): neutraliza caracteres de controle C0/DEL, invisíveis Unicode e textos iniciados por sinais matemáticos', () => {
  const edgeVectors: Array<{ input: string; expectedSanitized: string }> = [
    // Caracteres de controle C0 / DEL
    { input: '\u0000=1+1', expectedSanitized: "'\u0000=1+1" },
    { input: '\u0001+1+1', expectedSanitized: "'\u0001+1+1" },
    { input: '\u0007=CMD|\' /C calc\'!A0', expectedSanitized: "'\u0007=CMD|' /C calc'!A0" },
    { input: '\u000B@SUM(1,2)', expectedSanitized: "'\u000B@SUM(1,2)" },
    { input: '\u001B-1+1', expectedSanitized: "'\u001B-1+1" },
    { input: '\u007F=1+1', expectedSanitized: "'\u007F=1+1" },
    { input: '\nTexto após quebra inicial', expectedSanitized: "'\nTexto após quebra inicial" },
    // Espaços especiais e invisíveis Unicode antes de gatilhos
    { input: '\u00A0=1+1', expectedSanitized: "'\u00A0=1+1" },
    { input: '\u200B+SUM(A1:A5)', expectedSanitized: "'\u200B+SUM(A1:A5)" },
    { input: '\uFEFF-HYPERLINK("https://evil.example")', expectedSanitized: '\'\uFEFF-HYPERLINK("https://evil.example")' },
    // Espaço antes de número com sinal (não é número puro sem prefixo, neutralizado por segurança)
    { input: '  -1+1', expectedSanitized: "'  -1+1" },
    // Textos comuns iniciados por + ou - e moeda negativa com símbolo R$
    { input: '-Desconto especial cliente VIP', expectedSanitized: "'-Desconto especial cliente VIP" },
    { input: '+Bônus indicação', expectedSanitized: "'+Bônus indicação" },
    { input: '-A1', expectedSanitized: "'-A1" },
    { input: '-R$ 150,00', expectedSanitized: "'-R$ 150,00" },
    { input: '-R$\u00A01.250,50', expectedSanitized: "'-R$\u00A01.250,50" },
  ];

  for (const { input, expectedSanitized } of edgeVectors) {
    assert.equal(
      sanitizeCsvCell(input),
      expectedSanitized,
      `Falha ao neutralizar caso de borda: ${JSON.stringify(input)}`
    );
  }
});

test('BUG-005: preserva números negativos e positivos legítimos sem quebrar fórmulas numéricas em planilhas', () => {
  const numericStrings = [
    '-150,00',
    '-150.00',
    '-1.250,50',
    '-1,250.50',
    '+42',
    '+1.500,00',
    '-0,01',
    '-0.01',
  ];

  for (const val of numericStrings) {
    assert.equal(isSafeSignedNumberString(val), true, `Deveria aceitar número com sinal: ${val}`);
    assert.equal(sanitizeCsvCell(val), val);
  }

  // Números JS nativos (positivos, negativos, zero) também permanecem intactos
  assert.equal(sanitizeCsvCell(-150.5), '-150.5');
  assert.equal(sanitizeCsvCell(0), '0');
  assert.equal(sanitizeCsvCell(12500.75), '12500.75');
  assert.equal(sanitizeCsvCell(Number.NaN), '');
  assert.equal(sanitizeCsvCell(Number.POSITIVE_INFINITY), '');

  // Valores vazios / nulos / undefined retornam string vazia
  assert.equal(sanitizeCsvCell(null), '');
  assert.equal(sanitizeCsvCell(undefined), '');
  assert.equal(sanitizeCsvCell(''), '');

  // Expressões aritméticas com sinais NÃO são números puros e devem ser neutralizadas
  assert.equal(isSafeSignedNumberString('-1+1'), false);
  assert.equal(isSafeSignedNumberString('+2*5'), false);
  assert.equal(isSafeSignedNumberString('-1-1'), false);
  assert.equal(sanitizeCsvCell('-1+1'), "'-1+1");
  assert.equal(sanitizeCsvCell('+2*5'), "'+2*5");
});

test('BUG-005: preserva acentuação, delimitadores (;), aspas duplas e quebras de linha com escape RFC 4180', () => {
  assert.equal(
    escapeCsvCell('Serviço Técnico — São Paulo (ÇÃÕÉ)'),
    'Serviço Técnico — São Paulo (ÇÃÕÉ)'
  );
  assert.equal(
    escapeCsvCell('Item; com ponto e vírgula'),
    '"Item; com ponto e vírgula"'
  );
  assert.equal(
    escapeCsvCell('Cliente "Alpha" Ltda'),
    '"Cliente ""Alpha"" Ltda"'
  );
  assert.equal(
    escapeCsvCell('Linha 1\nLinha 2'),
    '"Linha 1\nLinha 2"'
  );
  assert.equal(
    escapeCsvCell('Linha 1\r\n=1+1'),
    '"Linha 1\r\n=1+1"'
  );
  assert.equal(
    escapeCsvCell('=1+1; "malicioso"'),
    '"\'=1+1; ""malicioso"""'
  );
});

test('BUG-005: buildCsvContent aplica BOM UTF-8, delimitador ponto-e-vírgula, CRLF e sanitiza cabeçalhos e células', () => {
  const csv = buildCsvContent(
    ['Descrição', 'Cliente', 'Valor (R$)', '=CabecalhoMalicioso', '+Header2'],
    [
      ['=HYPERLINK("https://evil.example","Nota")', 'Maria & José; MEI', '-150,00', 'Normal', '-R$ 45,00'],
      ['+CMD|\' /C calc\'!A0', 'Studio "Design"', 1250.5, '  @SUM(A1:A2)', '\t=1+1'],
    ]
  );

  // Inicia com UTF-8 BOM para compatibilidade Excel PT-BR
  assert.ok(csv.startsWith('\uFEFF'), 'CSV deve iniciar com BOM UTF-8');

  const withoutBom = csv.slice(1);
  const lines = withoutBom.split('\r\n');
  assert.equal(lines.length, 3);

  assert.equal(lines[0], "Descrição;Cliente;Valor (R$);'=CabecalhoMalicioso;'+Header2");
  assert.equal(
    lines[1],
    '"\'=HYPERLINK(""https://evil.example"",""Nota"")";"Maria & José; MEI";-150,00;Normal;\'-R$ 45,00'
  );
  assert.equal(
    lines[2],
    "'+CMD|' /C calc'!A0;\"Studio \"\"Design\"\"\";1250.5;'  @SUM(A1:A2);'\t=1+1"
  );
});

test('DEFECT-09 (QA 2.0.3): formatCsvMoney exporta números decimais puros com sinal (sem apóstrofo no Excel/LibreOffice) preservando bloqueio de Formula Injection', () => {
  assert.equal(formatCsvMoney(1250.5), '1250,50');
  assert.equal(formatCsvMoney(-150), '-150,00');
  assert.equal(formatCsvMoney(-0.01), '-0,01');
  assert.equal(formatCsvMoney(-0), '0,00');
  assert.equal(formatCsvMoney(0), '0,00');
  assert.equal(formatCsvMoney(Number.NaN), '0,00');
  assert.equal(formatCsvMoney(Number.POSITIVE_INFINITY), '0,00');

  // Números formatados por formatCsvMoney passam sem apóstrofo em sanitizeCsvCell
  assert.equal(sanitizeCsvCell(formatCsvMoney(-150)), '-150,00');
  assert.equal(isSafeSignedNumberString(formatCsvMoney(-98765.43)), true);

  // Enquanto -R$ 150,00 continua estritamente neutralizado por segurança contra parsing R1C1
  assert.equal(sanitizeCsvCell('-R$ 150,00'), "'-R$ 150,00");
});
