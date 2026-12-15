import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { FunesbomTemplate } from '../types/funesbomTemplate';

export const RJ_CREST_IMAGE_PATH = '/assets/aistudio/image_62652487.png';

const INK_COLOR = rgb(0.06, 0.08, 0.14);
const BLACK_COLOR = rgb(0, 0, 0);
const WHITE_COLOR = rgb(1, 1, 1);

let cachedCrestBytes: Uint8Array | null = null;
const cachedPdfBytesByUrl = new Map<string, Uint8Array>();

function toWinAnsiSafe(raw: string): string {
  return raw
    .replace(/\u200B|\u200C|\u200D|\uFEFF/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\t/g, '    ')
    .replace(/\uF0B7/g, '•')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

async function fetchBinaryAsset(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function getCrestBytes(): Promise<Uint8Array> {
  if (!cachedCrestBytes) {
    cachedCrestBytes = await fetchBinaryAsset(RJ_CREST_IMAGE_PATH);
  }
  return cachedCrestBytes;
}

async function getOriginalPdfBytes(url: string): Promise<Uint8Array> {
  const existing = cachedPdfBytesByUrl.get(url);
  if (existing) {
    return existing.slice();
  }
  const bytes = await fetchBinaryAsset(url);
  if (
    bytes.length < 5 ||
    bytes[0] !== 0x25 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x46
  ) {
    throw new Error('O arquivo original não é um PDF válido.');
  }
  cachedPdfBytesByUrl.set(url, bytes);
  return bytes.slice();
}

interface DrawSlotOptions {
  x: number;
  y: number;
  maxWidth: number;
  size?: number;
  minSize?: number;
  align?: 'left' | 'center' | 'right';
  font: PDFFont;
  color?: ReturnType<typeof rgb>;
}

function drawFittedText(page: PDFPage, rawValue: string | undefined, opts: DrawSlotOptions) {
  const text = toWinAnsiSafe((rawValue || '').trim());
  if (!text) return;
  const maxSize = opts.size ?? 10.5;
  const minSize = opts.minSize ?? 6.8;
  let fontSize = maxSize;
  let width = opts.font.widthOfTextAtSize(text, fontSize);

  while (width > opts.maxWidth && fontSize > minSize) {
    fontSize = Math.max(minSize, Number((fontSize - 0.3).toFixed(2)));
    width = opts.font.widthOfTextAtSize(text, fontSize);
  }

  let output = text;
  if (width > opts.maxWidth) {
    while (output.length > 1 && opts.font.widthOfTextAtSize(`${output}...`, fontSize) > opts.maxWidth) {
      output = output.slice(0, -1);
    }
    output = `${output}...`;
    width = opts.font.widthOfTextAtSize(output, fontSize);
  }

  let drawX = opts.x;
  if (opts.align === 'center') {
    drawX = opts.x + Math.max(0, (opts.maxWidth - width) / 2);
  } else if (opts.align === 'right') {
    drawX = opts.x + Math.max(0, opts.maxWidth - width);
  }

  page.drawText(output, {
    x: drawX,
    y: opts.y,
    size: fontSize,
    font: opts.font,
    color: opts.color ?? INK_COLOR,
  });
}

interface LineSlot {
  x: number;
  y: number;
  maxWidth: number;
}

function drawWrappedAcrossSlots(
  page: PDFPage,
  rawValue: string | undefined,
  slots: LineSlot[],
  font: PDFFont,
  size = 10
) {
  const clean = toWinAnsiSafe((rawValue || '').replace(/\r\n/g, '\n').trim());
  if (!clean || slots.length === 0) return;

  const paragraphs = clean.split('\n');
  const linesOut: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (linesOut.length < slots.length) linesOut.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const slotIdx = Math.min(linesOut.length, slots.length - 1);
      const maxW = slots[slotIdx].maxWidth;
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxW) {
        current = candidate;
      } else {
        if (current && linesOut.length < slots.length - 1) {
          linesOut.push(current);
          current = word;
        } else {
          current = candidate;
        }
      }
    }
    if (current) {
      if (linesOut.length < slots.length) {
        linesOut.push(current);
      } else {
        linesOut[slots.length - 1] = `${linesOut[slots.length - 1]} ${current}`;
      }
    }
  }

  for (let i = 0; i < Math.min(linesOut.length, slots.length); i++) {
    drawFittedText(page, linesOut[i], {
      x: slots[i].x,
      y: slots[i].y,
      maxWidth: slots[i].maxWidth,
      size,
      minSize: 7,
      align: 'left',
      font,
    });
  }
}

function drawCheckX(page: PDFPage, x: number, y: number, boldFont: PDFFont, size = 10.5) {
  page.drawText('X', {
    x,
    y,
    size,
    font: boldFont,
    color: INK_COLOR,
  });
}

function drawStandardDateRow(
  page: PDFPage,
  values: Record<string, string>,
  y: number,
  font: PDFFont
) {
  drawFittedText(page, values.MUNICIPIO, { x: 112, y, maxWidth: 123, align: 'center', font });
  drawFittedText(page, values.DIA, { x: 242, y, maxWidth: 40, align: 'center', font });
  drawFittedText(page, values.MES, { x: 297, y, maxWidth: 99, align: 'center', font });
  drawFittedText(page, values.ANO, { x: 412, y, maxWidth: 50, align: 'center', font });
}

function stampOfficialPdfFields(
  templateId: string,
  page: PDFPage,
  values: Record<string, string>,
  font: PDFFont,
  boldFont: PDFFont
) {
  switch (templateId) {
    case 'funesbom-termo-destinacao-igreja': {
      drawFittedText(page, values.NOME_IGREJA, {
        x: 164,
        y: 529.5,
        maxWidth: 316,
        align: 'center',
        font,
      });
      drawFittedText(page, values.ATIVIDADE_ECONOMICA, {
        x: 181,
        y: 496.5,
        maxWidth: 326,
        align: 'center',
        font,
      });
      drawWrappedAcrossSlots(
        page,
        values.ATIVIDADES_ASSISTENCIA,
        [
          { x: 363, y: 321.5, maxWidth: 180 },
          { x: 82, y: 302.0, maxWidth: 460 },
          { x: 82, y: 282.5, maxWidth: 460 },
        ],
        font,
        9.5
      );
      drawStandardDateRow(page, values, 212.6, font);
      drawFittedText(page, values.TELEFONE, { x: 172, y: 135.0, maxWidth: 242, font });
      drawFittedText(page, values.EMAIL, { x: 96, y: 109.8, maxWidth: 318, font });
      break;
    }

    case 'funesbom-isencao-igreja-templos': {
      drawFittedText(page, values.NOME_IGREJA, {
        x: 93,
        y: 544.5,
        maxWidth: 310,
        align: 'center',
        font,
      });
      const mun = (values.MUNICIPIO || '').trim();
      if (mun && mun.toLowerCase() !== 'rio de janeiro') {
        page.drawRectangle({
          x: 42,
          y: 292,
          width: 73.5,
          height: 14,
          color: WHITE_COLOR,
        });
        drawFittedText(page, mun, {
          x: 42,
          y: 295.5,
          maxWidth: 73,
          size: 11,
          minSize: 7.5,
          align: 'right',
          font,
          color: BLACK_COLOR,
        });
      }
      drawFittedText(page, values.DIA, { x: 120, y: 296.8, maxWidth: 34, align: 'center', font });
      drawFittedText(page, values.MES, { x: 168, y: 296.8, maxWidth: 77, align: 'center', font });
      drawFittedText(page, values.ANO, { x: 259, y: 296.8, maxWidth: 45, align: 'center', font });
      drawFittedText(page, values.TELEFONE, { x: 172, y: 170.0, maxWidth: 242, font });
      drawFittedText(page, values.EMAIL, { x: 96, y: 144.8, maxWidth: 318, font });
      break;
    }

    case 'funesbom-isencao-aposentado': {
      drawFittedText(page, values.CONDICAO_DECLARANTE, {
        x: 155,
        y: 565.8,
        maxWidth: 288,
        align: 'center',
        font,
      });
      drawFittedText(page, values.VINCULO_IMOVEL, {
        x: 89,
        y: 519.2,
        maxWidth: 175,
        align: 'center',
        font,
      });
      drawStandardDateRow(page, values, 320.2, font);
      drawFittedText(page, values.TELEFONE, { x: 172, y: 254.8, maxWidth: 242, font });
      drawFittedText(page, values.EMAIL, { x: 96, y: 229.6, maxWidth: 318, font });
      const consta = values.CONSTA_MAIS_IMOVEL || '';
      if (consta.includes('[X] Sim')) {
        drawCheckX(page, 57.6, 152.2, boldFont, 10.5);
      } else if (consta.includes('[X] Não')) {
        drawCheckX(page, 57.6, 117.8, boldFont, 10.5);
      }
      drawFittedText(page, values.RESPONSAVEL_CONSULTA, {
        x: 314,
        y: 141.6,
        maxWidth: 220,
        align: 'center',
        font,
      });
      break;
    }

    case 'funesbom-singularidade-propriedade': {
      drawFittedText(page, values.NOME_DECLARANTE, {
        x: 87,
        y: 558.5,
        maxWidth: 309,
        align: 'center',
        font,
      });
      drawFittedText(page, values.CPF, {
        x: 45,
        y: 531.5,
        maxWidth: 138,
        align: 'center',
        font,
      });
      drawStandardDateRow(page, values, 344.6, font);
      drawFittedText(page, values.TELEFONE, { x: 172, y: 241.0, maxWidth: 242, font });
      drawFittedText(page, values.EMAIL, { x: 96, y: 190.5, maxWidth: 318, font });
      break;
    }

    case 'funesbom-declaracao-autenticidade': {
      drawFittedText(page, values.NOME_DECLARANTE, {
        x: 127,
        y: 681.5,
        maxWidth: 407,
        size: 10.5,
        font,
      });
      drawFittedText(page, values.CPF, {
        x: 112,
        y: 652.4,
        maxWidth: 166,
        size: 10.5,
        align: 'center',
        font,
      });
      drawFittedText(page, values.RG, {
        x: 325,
        y: 652.4,
        maxWidth: 148,
        size: 10.5,
        align: 'center',
        font,
      });
      drawFittedText(page, values.ENDERECO, {
        x: 146,
        y: 623.1,
        maxWidth: 388,
        size: 10.5,
        font,
      });
      drawFittedText(page, values.BAIRRO, {
        x: 106,
        y: 593.8,
        maxWidth: 180,
        size: 10.5,
        font,
      });
      drawFittedText(page, values.MUNICIPIO_RESIDENCIA, {
        x: 345,
        y: 593.8,
        maxWidth: 188,
        size: 10.5,
        font,
      });
      drawFittedText(page, values.MUNICIPIO, {
        x: 107,
        y: 181.2,
        maxWidth: 228,
        size: 10.5,
        align: 'center',
        font,
      });
      drawFittedText(page, values.DIA, {
        x: 343,
        y: 181.2,
        maxWidth: 37,
        size: 10.5,
        align: 'center',
        font,
      });
      drawFittedText(page, values.MES, {
        x: 398,
        y: 181.2,
        maxWidth: 74,
        size: 10.5,
        align: 'center',
        font,
      });
      drawFittedText(page, values.ANO, {
        x: 491,
        y: 181.2,
        maxWidth: 44,
        size: 10.5,
        align: 'center',
        font,
      });
      break;
    }

    case 'funesbom-devolucao-indebito-pj': {
      drawFittedText(page, values.RAZAO_SOCIAL, {
        x: 47,
        y: 541.5,
        maxWidth: 374,
        align: 'center',
        font,
      });
      drawFittedText(page, values.CNPJ, {
        x: 120,
        y: 510.8,
        maxWidth: 127,
        align: 'center',
        font,
      });
      drawWrappedAcrossSlots(
        page,
        values.ENDERECO_SEDE,
        [
          { x: 322, y: 510.8, maxWidth: 205 },
          { x: 47, y: 486.0, maxWidth: 378 },
        ],
        font,
        10
      );
      drawFittedText(page, values.REPRESENTANTE, {
        x: 138,
        y: 457.8,
        maxWidth: 356,
        align: 'center',
        font,
      });
      drawFittedText(page, values.VALOR, {
        x: 341,
        y: 430.5,
        maxWidth: 147,
        align: 'center',
        font,
      });
      drawWrappedAcrossSlots(
        page,
        values.VALOR_EXTENSO,
        [
          { x: 53, y: 400.2, maxWidth: 440 },
          { x: 47, y: 372.2, maxWidth: 274 },
        ],
        font,
        10
      );
      const motivo = values.MOTIVO_DEVOLUCAO || '';
      if (motivo.includes('[X] Pagamento a maior')) {
        drawCheckX(page, 47.7, 317.2, boldFont, 10.5);
      } else if (motivo.includes('[X] Pagamento em duplicidade')) {
        drawCheckX(page, 47.7, 299.8, boldFont, 10.5);
      } else if (motivo.includes('[X] Outro')) {
        drawCheckX(page, 47.7, 282.4, boldFont, 10.5);
      }
      drawWrappedAcrossSlots(
        page,
        values.OUTRO_MOTIVO,
        [
          { x: 96, y: 284.0, maxWidth: 425 },
          { x: 47, y: 266.0, maxWidth: 474 },
        ],
        font,
        9.5
      );
      drawStandardDateRow(page, values, 209.2, font);
      drawFittedText(page, values.TELEFONE, { x: 172, y: 107.0, maxWidth: 242, font });
      drawFittedText(page, values.EMAIL, { x: 96, y: 81.5, maxWidth: 318, font });
      break;
    }

    case 'funesbom-requerimento-evento': {
      const colX = 193;
      const colW = 320;
      const cellSize = 9.5;
      drawWrappedAcrossSlots(
        page,
        values.NOME_REQUERENTE,
        [
          { x: colX, y: 468, maxWidth: colW },
          { x: colX, y: 455, maxWidth: colW },
        ],
        font,
        cellSize
      );
      drawFittedText(page, values.CPF_CNPJ, { x: colX, y: 433.6, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.CEP, { x: colX, y: 415.8, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.ENDERECO, { x: colX, y: 397.8, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.NUMERO, { x: colX, y: 380.0, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.COMPLEMENTO, { x: colX, y: 362.3, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.BAIRRO, { x: colX, y: 344.3, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.MUNICIPIO, { x: colX, y: 326.5, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.ESTADO, { x: colX, y: 308.7, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.TELEFONE, { x: colX, y: 290.7, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.EMAIL, { x: colX, y: 272.9, maxWidth: colW, size: cellSize, font });
      drawWrappedAcrossSlots(
        page,
        values.NUM_DAEM,
        [
          { x: colX, y: 233, maxWidth: colW },
          { x: colX, y: 220, maxWidth: colW },
        ],
        font,
        cellSize
      );
      drawFittedText(page, values.NOME_EVENTO, { x: colX, y: 200.0, maxWidth: colW, size: cellSize, font });
      drawWrappedAcrossSlots(
        page,
        values.ENDERECO_EVENTO,
        [
          { x: colX, y: 175, maxWidth: colW },
          { x: colX, y: 162, maxWidth: colW },
        ],
        font,
        cellSize
      );
      drawFittedText(page, values.BAIRRO_EVENTO, { x: colX, y: 136.1, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.MUNICIPIO_EVENTO, { x: colX, y: 118.3, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.DATA_EVENTO, { x: colX, y: 100.6, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.HORARIO_EVENTO, { x: colX, y: 82.6, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.TEMPO_ESTIMADO, { x: colX, y: 64.8, maxWidth: colW, size: cellSize, font });
      drawFittedText(page, values.DATA_ASSINATURA, { x: colX, y: 46.8, maxWidth: colW, size: cellSize, font });
      break;
    }
  }
}

async function drawOfficialHeader(
  pdfDoc: PDFDocument,
  page: PDFPage,
  boldFont: PDFFont
): Promise<number> {
  const { width } = page.getSize();
  try {
    const crestBytes = await getCrestBytes();
    const crestImg = await pdfDoc.embedPng(crestBytes);
    const drawW = 148;
    const drawH = (crestImg.height / crestImg.width) * drawW;
    page.drawImage(crestImg, {
      x: (width - drawW) / 2,
      y: 703,
      width: drawW,
      height: drawH,
    });
  } catch {
    // prossegue com cabeçalho textual caso a imagem não carregue
  }

  const lines = [
    { text: 'Governo do Estado do Rio de Janeiro', y: 676 },
    { text: 'Secretaria de Estado de Defesa Civil', y: 657 },
    { text: 'Corpo de Bombeiros Militar do Estado do Rio de Janeiro', y: 638 },
  ];
  for (const item of lines) {
    const w = boldFont.widthOfTextAtSize(item.text, 11);
    page.drawText(item.text, {
      x: (width - w) / 2,
      y: item.y,
      size: 11,
      font: boldFont,
      color: BLACK_COLOR,
    });
  }

  return 602;
}

function drawCenteredUnderlinedTitle(
  page: PDFPage,
  rawTitle: string,
  startY: number,
  boldFont: PDFFont,
  maxWidth = 495
): number {
  const { width } = page.getSize();
  const title = toWinAnsiSafe(rawTitle);
  const size = 12;
  const words = title.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const cand = current ? `${current} ${word}` : word;
    if (boldFont.widthOfTextAtSize(cand, size) <= maxWidth) {
      current = cand;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  let y = startY;
  for (const line of lines) {
    const w = boldFont.widthOfTextAtSize(line, size);
    const x = (width - w) / 2;
    page.drawText(line, { x, y, size, font: boldFont, color: BLACK_COLOR });
    page.drawLine({
      start: { x, y: y - 1.6 },
      end: { x: x + w, y: y - 1.6 },
      thickness: 0.9,
      color: BLACK_COLOR,
    });
    y -= 16;
  }
  return y;
}

function drawHLine(page: PDFPage, x1: number, x2: number, y: number, thickness = 0.9) {
  page.drawLine({
    start: { x: x1, y },
    end: { x: x2, y },
    thickness,
    color: BLACK_COLOR,
  });
}

async function buildOfficialDevolucaoPfPdf(values: Record<string, string>): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842.4]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  await drawOfficialHeader(pdfDoc, page, boldFont);
  drawCenteredUnderlinedTitle(
    page,
    'REQUERIMENTO DE DEVOLUÇÃO DE INDÉBITO PARA PESSOA FÍSICA',
    599,
    boldFont
  );

  page.drawText(toWinAnsiSafe('SR. CORONEL BM COMANDANTE-GERAL DO CORPO DE BOMBEIROS,'), {
    x: 46,
    y: 566,
    size: 11,
    font: boldFont,
    color: BLACK_COLOR,
  });

  // Nome completo
  drawHLine(page, 46, 422, 538.5);
  page.drawText(toWinAnsiSafe(', inscrito(a) no'), { x: 424.5, y: 540, size: 11, font, color: BLACK_COLOR });
  const nomeCaption = '(Nome Completo)';
  page.drawText(nomeCaption, {
    x: 46 + (376 - font.widthOfTextAtSize(nomeCaption, 8)) / 2,
    y: 527.5,
    size: 8,
    font,
    color: BLACK_COLOR,
  });
  drawFittedText(page, values.NOME_REQUERENTE, { x: 47, y: 541.5, maxWidth: 374, align: 'center', font });

  // CPF e RG
  page.drawText(toWinAnsiSafe('CPF sob o nº'), { x: 46, y: 509.5, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 114, 248, 508);
  page.drawText(toWinAnsiSafe(', RG nº'), { x: 250, y: 509.5, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 290, 412, 508);
  page.drawText(toWinAnsiSafe(', residente e'), { x: 414.5, y: 509.5, size: 11, font, color: BLACK_COLOR });
  drawFittedText(page, values.CPF, { x: 116, y: 510.8, maxWidth: 130, align: 'center', font });
  drawFittedText(page, values.RG, { x: 292, y: 510.8, maxWidth: 118, align: 'center', font });

  // Endereço
  page.drawText(toWinAnsiSafe('domiciliado(a) na'), { x: 46, y: 484.5, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 134, 526, 483);
  drawHLine(page, 46, 496, 456);
  page.drawText(',', { x: 498, y: 457.5, size: 11, font, color: BLACK_COLOR });
  drawWrappedAcrossSlots(
    page,
    values.ENDERECO,
    [
      { x: 137, y: 485.8, maxWidth: 386 },
      { x: 47, y: 458.5, maxWidth: 446 },
    ],
    font,
    10
  );

  // Valor
  page.drawText(toWinAnsiSafe('vem requerer a devolução do indébito no valor de R$'), {
    x: 46,
    y: 429,
    size: 11,
    font,
    color: BLACK_COLOR,
  });
  drawHLine(page, 316, 490, 427.5);
  drawFittedText(page, values.VALOR, { x: 318, y: 430.5, maxWidth: 170, align: 'center', font });

  // Valor por extenso
  page.drawText('(', { x: 46, y: 399, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 50, 498, 397.5);
  const extCaption = '(preencher por extenso)';
  page.drawText(extCaption, {
    x: 50 + (448 - font.widthOfTextAtSize(extCaption, 8)) / 2,
    y: 386.8,
    size: 8,
    font,
    color: BLACK_COLOR,
  });
  drawHLine(page, 46, 323, 369.5);
  page.drawText(toWinAnsiSafe('), atualizado monetariamente,'), {
    x: 325,
    y: 371,
    size: 11,
    font,
    color: BLACK_COLOR,
  });
  drawWrappedAcrossSlots(
    page,
    values.VALOR_EXTENSO,
    [
      { x: 53, y: 400.2, maxWidth: 440 },
      { x: 47, y: 372.2, maxWidth: 274 },
    ],
    font,
    10
  );

  page.drawText(toWinAnsiSafe('conforme documentação apresentada.'), {
    x: 46,
    y: 353,
    size: 11,
    font,
    color: BLACK_COLOR,
  });

  // Caixa Motivo da devolução (espelhando o PDF de Pessoa Jurídica)
  page.drawRectangle({
    x: 41,
    y: 247,
    width: 501,
    height: 100,
    borderColor: BLACK_COLOR,
    borderWidth: 0.75,
  });
  page.drawText(toWinAnsiSafe('Motivo da devolução:'), {
    x: 46,
    y: 334.5,
    size: 11,
    font: boldFont,
    color: BLACK_COLOR,
  });

  const checkboxes = [
    { label: 'Pagamento a maior', y: 317.4, key: '[X] Pagamento a maior' },
    { label: 'Pagamento em duplicidade', y: 299.9, key: '[X] Pagamento em duplicidade' },
    { label: 'Outro:', y: 282.6, key: '[X] Outro' },
  ];
  const motivo = values.MOTIVO_DEVOLUCAO || '';
  for (const cb of checkboxes) {
    page.drawRectangle({
      x: 46.5,
      y: cb.y - 1.2,
      width: 10,
      height: 10,
      borderColor: BLACK_COLOR,
      borderWidth: 0.8,
    });
    if (motivo.includes(cb.key)) {
      drawCheckX(page, 48.0, cb.y - 0.1, boldFont, 10);
    }
    page.drawText(toWinAnsiSafe(cb.label), {
      x: 62,
      y: cb.y,
      size: 11,
      font,
      color: BLACK_COLOR,
    });
  }
  drawHLine(page, 95, 524, 281.2);
  drawHLine(page, 46, 524, 263.8);
  drawWrappedAcrossSlots(
    page,
    values.OUTRO_MOTIVO,
    [
      { x: 96, y: 284.0, maxWidth: 425 },
      { x: 47, y: 266.0, maxWidth: 474 },
    ],
    font,
    9.5
  );

  // Local e data
  drawHLine(page, 114, 236, 206.5);
  page.drawText(',', { x: 237.2, y: 207.9, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 243, 282, 206.5);
  page.drawText('de', { x: 283.1, y: 207.9, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 296, 397, 206.5);
  page.drawText('de', { x: 398.1, y: 207.9, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 411, 463, 206.5);
  page.drawText('.', { x: 463.9, y: 207.9, size: 11, font, color: BLACK_COLOR });
  drawStandardDateRow(page, values, 209.2, font);

  // Assinatura
  drawHLine(page, 144, 434, 156);
  const sigLabel = 'Assinatura do declarante';
  page.drawText(sigLabel, {
    x: 144 + (290 - font.widthOfTextAtSize(sigLabel, 11)) / 2,
    y: 143.8,
    size: 11,
    font,
    color: BLACK_COLOR,
  });

  // Contato
  page.drawText('Telefone para contato:', { x: 56.2, y: 105.6, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 170, 415, 104.2);
  drawFittedText(page, values.TELEFONE, { x: 172, y: 107.0, maxWidth: 242, font });

  page.drawText('E-mail:', { x: 56.2, y: 80.2, size: 11, font, color: BLACK_COLOR });
  drawHLine(page, 91, 415, 78.8);
  drawFittedText(page, values.EMAIL, { x: 96, y: 81.5, maxWidth: 318, font });

  return pdfDoc.save();
}

async function buildGenericOfficialPdf(
  title: string,
  renderedContent: string
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  let page = pdfDoc.addPage([595, 842.4]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const marginX = 52;
  const maxWidth = 595 - marginX * 2;
  let y = await drawOfficialHeader(pdfDoc, page, boldFont);
  y = drawCenteredUnderlinedTitle(page, title, y, boldFont, maxWidth) - 18;

  const fontSize = 10.5;
  const lineHeight = 16;
  const rawLines = toWinAnsiSafe(renderedContent).replace(/[\r\n]+$/, '').split('\n');

  for (const rawLine of rawLines) {
    if (!rawLine.trim()) {
      y -= 10;
      continue;
    }
    const isBanner = rawLine.startsWith('===') && rawLine.endsWith('===');
    const activeFont = isBanner ? boldFont : font;
    const text = isBanner ? rawLine.replace(/^===\s*|\s*===$/g, '') : rawLine;
    const words = text.split(' ');
    const wrapped: string[] = [];
    let current = '';

    for (const word of words) {
      const cand = current ? `${current} ${word}` : word;
      if (activeFont.widthOfTextAtSize(cand, fontSize) <= maxWidth) {
        current = cand;
      } else {
        if (current) wrapped.push(current);
        current = word;
      }
    }
    if (current) wrapped.push(current);

    for (const wl of wrapped) {
      if (y < 48) {
        page = pdfDoc.addPage([595, 842.4]);
        y = 792;
      }
      page.drawText(wl, {
        x: marginX,
        y,
        size: fontSize,
        font: activeFont,
        color: BLACK_COLOR,
      });
      y -= lineHeight;
    }
  }

  return pdfDoc.save();
}

export async function generateFilledFunesbomPdf(params: {
  template: FunesbomTemplate;
  values: Record<string, string>;
  renderedContent: string;
  isCustomizedDefault: boolean;
}): Promise<Uint8Array> {
  const { template, values, renderedContent, isCustomizedDefault } = params;

  // Para os 7 formulários oficiais com PDF válido e texto padrão, escreve diretamente sobre o PDF original
  if (template.pdfPath && !template.pdfIsBlank && !isCustomizedDefault) {
    const originalBytes = await getOriginalPdfBytes(template.pdfPath);
    const pdfDoc = await PDFDocument.load(originalBytes);
    const firstPage = pdfDoc.getPages()[0];
    if (firstPage) {
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      stampOfficialPdfFields(template.id, firstPage, values, font, boldFont);
    }
    return pdfDoc.save();
  }

  // Para Devolução de Indébito Pessoa Física (cujo PDF enviado estava em branco), gera layout oficial com brasão
  if (template.id === 'funesbom-devolucao-indebito-pf' && !isCustomizedDefault) {
    return buildOfficialDevolucaoPfPdf(values);
  }

  // Para modelos personalizados ou textos padrão editados manualmente, mantém o brasão e cabeçalho oficial
  return buildGenericOfficialPdf(template.titulo, renderedContent);
}
