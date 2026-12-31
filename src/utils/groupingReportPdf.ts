import { BuildingNotification } from '../types';
import {
  ClassificationGranularity,
  CumulativeMatrixResult,
  ProcessGroupBucket,
  UNCLASSIFIED_CLASSIFICATION_KEY,
  computeGroupStats,
  resolveProcessClassification,
} from './processGrouping';
import {
  calcularPrazoProcesso,
  formatDateBR,
  formatProcessoNumeroAno,
  resolveProcessStatusDisplay,
} from './helpers';

export interface GroupingPdfReportSection {
  title: string;
  badge?: string;
  parentTitle?: string;
  subtitle?: string;
  records: BuildingNotification[];
}

export interface GenerateGroupingPdfParams {
  mode: 'tipo' | 'classificacao' | 'cumulado';
  granularity: ClassificationGranularity;
  scopeLabel: string;
  direction?: 'tipo_para_cls' | 'cls_para_tipo';
  searchTerm?: string;
  allRecords: BuildingNotification[];
  sections: GroupingPdfReportSection[];
  matrix?: CumulativeMatrixResult | null;
  singleCategoryTitle?: string;
  singleCategorySubtitle?: string;
  fileSlug?: string;
}

const GRANULARITY_LABEL: Record<ClassificationGranularity, string> = {
  divisao: 'Divisão COSCIP (ex.: F-7, G-3, C-1, A-2)',
  grupo: 'Grupo COSCIP (ex.: A, C, F, G)',
  texto_exato: 'Texto Exato (DGST / Manual)',
};

const MODE_LABEL: Record<'tipo' | 'classificacao' | 'cumulado', string> = {
  tipo: 'Por Tipo de Processo (Não Cumulado)',
  classificacao: 'Por Classificação COSCIP (Não Cumulado)',
  cumulado: 'Cumulado — Tipo × Classificação',
};

function sanitizePdfText(val?: string | null): string {
  if (!val) return '';
  return String(val)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[·•]/g, ' - ')
    .replace(/[→]/g, ' -> ')
    .replace(/[×]/g, 'x')
    .replace(/[≤]/g, '<=')
    .replace(/[≥]/g, '>=')
    .replace(/[–—]/g, '-')
    .trim();
}

function slugifyFilePart(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48);
}

function buildRowData(item: BuildingNotification) {
  const proc = formatProcessoNumeroAno(
    item.processo !== undefined ? item.processo : item.numero,
    { ano: item.anoExercicio, dataRef: item.dataEntrada || item.dataExpedicao }
  );
  const requerente = sanitizePdfText(item.requerente || item.edificacao || '-');
  const tipo = sanitizePdfText(item.tipoProcesso || item.tipoDocumento || '-');
  const cls = resolveProcessClassification(item);
  const classificacao = cls.hasClassification
    ? sanitizePdfText(cls.displayLabel)
    : 'Não Classificado';
  const entrada = formatDateBR(item.dataEntrada || item.dataExpedicao) || '-';
  const stDisplay = resolveProcessStatusDisplay(item);
  const status = sanitizePdfText(
    stDisplay.isEmAnalise && stDisplay.subStatusAnalise
      ? `${stDisplay.mainStatus} (${stDisplay.subStatusAnalise})`
      : stDisplay.mainStatus || item.status || '-'
  );

  const prazo = calcularPrazoProcesso(item);
  let prazoText = prazo.dataLimiteBR && prazo.dataLimiteBR !== '-' ? prazo.dataLimiteBR : '-';
  let prazoKind: 'ok' | 'warn' | 'danger' | 'done' = 'ok';
  if (prazo.hasDataPronto) {
    prazoText = `Pronto ${prazo.dataProntoBR}`;
    prazoKind = 'done';
  } else if (prazo.isConcluido) {
    prazoText = 'Concluído';
    prazoKind = 'done';
  } else if (prazo.indeferidoPorDecursoBilhete) {
    prazoText = `Bilhete >15d`;
    prazoKind = 'danger';
  } else if (prazo.prazoBilheteAtivo) {
    prazoText = `${prazo.dataLimiteBR} (bilh.)`;
    prazoKind = 'warn';
  } else if (prazo.isVencido) {
    prazoText = `${prazo.dataLimiteBR} (Venc. ${prazo.diasEmAtraso}d)`;
    prazoKind = 'danger';
  } else if (prazo.diasRestantes !== null && prazo.diasRestantes <= 5) {
    prazoText = `${prazo.dataLimiteBR} (${prazo.diasRestantes}d)`;
    prazoKind = 'warn';
  } else if (prazo.diasRestantes !== null) {
    prazoText = `${prazo.dataLimiteBR} (${prazo.diasRestantes}d)`;
  }

  const rawLoc = (item.detalhesSST?.localizacao || '').trim();
  const normLoc = rawLoc.toUpperCase().replace(/\s+/g, ' ');
  const localizacao = sanitizePdfText(
    normLoc === 'PASTA INTERNET' || normLoc === 'PRANCHETA' ? 'INTERNET' : rawLoc || 'PROTOCOLO'
  );
  const rawDoc = (item.detalhesSST?.docGerado || '').trim();
  const docGerado =
    rawDoc && rawDoc !== '-' && rawDoc !== '- - - -' ? sanitizePdfText(rawDoc) : '-';

  return {
    proc,
    requerente,
    tipo,
    classificacao,
    entrada,
    status,
    prazoText,
    prazoKind,
    localizacao,
    docGerado,
  };
}

export function buildSectionsFromBuckets(
  buckets: ProcessGroupBucket[],
  mode: 'tipo' | 'classificacao' | 'cumulado',
  direction: 'tipo_para_cls' | 'cls_para_tipo' = 'tipo_para_cls'
): GroupingPdfReportSection[] {
  const sections: GroupingPdfReportSection[] = [];
  if (mode !== 'cumulado') {
    for (const b of buckets) {
      sections.push({
        title: b.label,
        badge: mode === 'classificacao' ? b.badge : undefined,
        subtitle:
          mode === 'classificacao' && b.rawTerms.length > 0
            ? `Vocabulário: ${b.rawTerms.slice(0, 4).join(', ')}${b.rawTerms.length > 4 ? ` (+${b.rawTerms.length - 4})` : ''}`
            : undefined,
        records: b.records,
      });
    }
    return sections;
  }

  for (const parent of buckets) {
    const subs = parent.subGroups || [];
    for (const sub of subs) {
      const tipoLabel = direction === 'tipo_para_cls' ? parent.label : sub.label;
      const clsBucket = direction === 'tipo_para_cls' ? sub : parent;
      sections.push({
        title: `${tipoLabel}  x  ${clsBucket.label}`,
        badge: clsBucket.badge,
        parentTitle: parent.label,
        subtitle:
          clsBucket.rawTerms.length > 0
            ? `Vocabulário: ${clsBucket.rawTerms.slice(0, 4).join(', ')}${clsBucket.rawTerms.length > 4 ? ` (+${clsBucket.rawTerms.length - 4})` : ''}`
            : undefined,
        records: sub.records,
      });
    }
  }
  return sections;
}

export async function generateGroupingPdfReport({
  mode,
  granularity,
  scopeLabel,
  direction = 'tipo_para_cls',
  searchTerm = '',
  allRecords,
  sections,
  matrix,
  singleCategoryTitle,
  singleCategorySubtitle,
  fileSlug,
}: GenerateGroupingPdfParams): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 297;
  const pageHeight = 210;
  const marginX = 10;
  const contentWidth = pageWidth - marginX * 2;
  const centerX = pageWidth / 2;
  const bottomLimit = pageHeight - 13;

  let cursorY = 10;

  const truncateToWidth = (text: string, maxW: number): string => {
    const s = sanitizePdfText(text);
    if (!s) return '-';
    if (doc.getTextWidth(s) <= maxW) return s;
    let out = s;
    while (out.length > 3 && doc.getTextWidth(`${out}...`) > maxW) {
      out = out.slice(0, -1);
    }
    return `${out}...`;
  };

  const ensureSpace = (neededH: number) => {
    if (cursorY + neededH > bottomLimit) {
      doc.addPage();
      cursorY = 11;
      return true;
    }
    return false;
  };

  // Cabeçalho institucional CBMERJ / 10º GBM SST
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, cursorY, contentWidth, 30, 2, 2, 'FD');

  doc.setFillColor(153, 27, 27);
  doc.circle(marginX + 12, cursorY + 15, 6.2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(255, 255, 255);
  doc.text('SST', marginX + 12, cursorY + 16.3, { align: 'center' });

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  doc.text('CORPO DE BOMBEIROS MILITAR DO ESTADO DO RIO DE JANEIRO', centerX, cursorY + 7.5, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    'COMANDO DE BOMBEIRO DA AREA DA COSTA VERDE  -  10º GRUPAMENTO DE BOMBEIRO MILITAR',
    centerX,
    cursorY + 12,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 118, 110);
  const mainTitle = singleCategoryTitle
    ? `RELATORIO DA CATEGORIA: ${sanitizePdfText(singleCategoryTitle).toUpperCase()}`
    : mode === 'tipo'
      ? 'RELATORIO DE PROCESSOS AGRUPADOS POR TIPO'
      : mode === 'classificacao'
        ? 'RELATORIO DE PROCESSOS AGRUPADOS POR CLASSIFICACAO (COSCIP)'
        : 'RELATORIO CUMULADO DE PROCESSOS - TIPO x CLASSIFICACAO (COSCIP)';
  doc.text(truncateToWidth(mainTitle, contentWidth - 46), centerX, cursorY + 19, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  const metaParts = singleCategorySubtitle
    ? [sanitizePdfText(singleCategorySubtitle)]
    : [
        `Visao: ${MODE_LABEL[mode]}`,
        `Escopo: ${sanitizePdfText(scopeLabel)}`,
        ...(mode !== 'tipo' ? [`Nivel: ${GRANULARITY_LABEL[granularity]}`] : []),
        ...(mode === 'cumulado'
          ? [`Ordem: ${direction === 'tipo_para_cls' ? 'Tipo -> Classificacao' : 'Classificacao -> Tipo'}`]
          : []),
        ...(searchTerm.trim() ? [`Busca: "${sanitizePdfText(searchTerm)}"`] : []),
      ];
  doc.text(truncateToWidth(metaParts.join('  |  '), contentWidth - 36), centerX, cursorY + 25, {
    align: 'center',
  });

  cursorY += 34;

  // KPIs consolidados do conjunto exportado
  const stats = computeGroupStats(allRecords);
  let classifiedCount = 0;
  let unclassifiedCount = 0;
  for (const r of allRecords) {
    if (resolveProcessClassification(r).hasClassification) classifiedCount += 1;
    else unclassifiedCount += 1;
  }

  const kpis = [
    { label: 'TOTAL', value: String(stats.total), color: [15, 23, 42] as [number, number, number] },
    { label: 'EM TRAMITACAO', value: String(stats.emTramitacao), color: [15, 118, 110] as [number, number, number] },
    { label: 'VENCIDOS', value: String(stats.vencidos), color: [185, 28, 28] as [number, number, number] },
    { label: 'ATE 5 DIAS', value: String(stats.alertaPrazo), color: [194, 65, 12] as [number, number, number] },
    { label: 'NO PRAZO', value: String(stats.noPrazo), color: [29, 78, 216] as [number, number, number] },
    { label: 'PRONTOS / ARQ.', value: String(stats.prontos + stats.arquivados), color: [4, 120, 87] as [number, number, number] },
    { label: 'CLASSIFICADOS', value: `${classifiedCount} (${unclassifiedCount} s/c)`, color: [51, 65, 85] as [number, number, number] },
  ];

  const kpiGap = 2.5;
  const kpiW = (contentWidth - kpiGap * (kpis.length - 1)) / kpis.length;
  const kpiH = 12.5;
  kpis.forEach((k, idx) => {
    const x = marginX + idx * (kpiW + kpiGap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(x, cursorY, kpiW, kpiH, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.7);
    doc.setTextColor(100, 116, 139);
    doc.text(k.label, x + kpiW / 2, cursorY + 4.3, { align: 'center' });
    doc.setFontSize(10);
    doc.setTextColor(k.color[0], k.color[1], k.color[2]);
    doc.text(k.value, x + kpiW / 2, cursorY + 9.7, { align: 'center' });
  });
  cursorY += kpiH + 4.5;

  // Quadro Resumo de Categorias (quando há mais de 1 seção)
  if (!singleCategoryTitle && sections.length > 1) {
    ensureSpace(18);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('RESUMO QUANTITATIVO POR CATEGORIA', marginX, cursorY + 3);
    cursorY += 5;

    const sumCols = [
      { label: 'CATEGORIA / AGRUPAMENTO', w: 147, align: 'left' as const },
      { label: 'TOTAL', w: 22, align: 'center' as const },
      { label: 'TRAMIT.', w: 22, align: 'center' as const },
      { label: 'VENCIDOS', w: 22, align: 'center' as const },
      { label: 'ATE 5D', w: 20, align: 'center' as const },
      { label: 'NO PRAZO', w: 22, align: 'center' as const },
      { label: 'PRONTO/ARQ', w: 22, align: 'center' as const },
    ];

    const drawSummaryHeader = () => {
      doc.setFillColor(15, 118, 110);
      doc.rect(marginX, cursorY, contentWidth, 6.2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(255, 255, 255);
      let cx = marginX;
      for (const col of sumCols) {
        if (col.align === 'center') {
          doc.text(col.label, cx + col.w / 2, cursorY + 4.2, { align: 'center' });
        } else {
          doc.text(col.label, cx + 2, cursorY + 4.2);
        }
        cx += col.w;
      }
      cursorY += 6.2;
    };

    drawSummaryHeader();
    sections.forEach((sec, sIdx) => {
      if (ensureSpace(5.6)) {
        drawSummaryHeader();
      }
      const st = computeGroupStats(sec.records);
      if (sIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, cursorY, contentWidth, 5.4, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, cursorY + 5.4, marginX + contentWidth, cursorY + 5.4);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(30, 41, 59);
      let cx = marginX;
      doc.text(truncateToWidth(sec.title, sumCols[0].w - 4), cx + 2, cursorY + 3.8);
      cx += sumCols[0].w;

      const vals = [
        { v: String(st.total), bold: true, color: [15, 23, 42] as [number, number, number] },
        { v: String(st.emTramitacao), bold: false, color: [15, 118, 110] as [number, number, number] },
        { v: String(st.vencidos), bold: st.vencidos > 0, color: st.vencidos > 0 ? [185, 28, 28] as [number, number, number] : [148, 163, 184] as [number, number, number] },
        { v: String(st.alertaPrazo), bold: st.alertaPrazo > 0, color: st.alertaPrazo > 0 ? [194, 65, 12] as [number, number, number] : [148, 163, 184] as [number, number, number] },
        { v: String(st.noPrazo), bold: false, color: [29, 78, 216] as [number, number, number] },
        { v: String(st.prontos + st.arquivados), bold: false, color: [4, 120, 87] as [number, number, number] },
      ];
      vals.forEach((cell, cIdx) => {
        const w = sumCols[cIdx + 1].w;
        doc.setFont('helvetica', cell.bold ? 'bold' : 'normal');
        doc.setTextColor(cell.color[0], cell.color[1], cell.color[2]);
        doc.text(cell.v, cx + w / 2, cursorY + 3.8, { align: 'center' });
        cx += w;
      });
      cursorY += 5.4;
    });

    cursorY += 5;
  }

  // Matriz Cruzada compacta no modo cumulado (até 12 colunas para legibilidade no papel A4)
  if (!singleCategoryTitle && mode === 'cumulado' && matrix && matrix.tipos.length > 0 && matrix.classificacoes.length > 0) {
    const matrixCols = matrix.classificacoes.slice(0, 12);
    const estH = 12 + matrix.tipos.length * 5.6;
    ensureSpace(Math.min(estH, 55));

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    const suffixCols =
      matrix.classificacoes.length > 12
        ? ` (exibindo top 12 de ${matrix.classificacoes.length} classificacoes)`
        : '';
    doc.text(`MATRIZ CRUZADA TIPO x CLASSIFICACAO${suffixCols}`, marginX, cursorY + 3);
    cursorY += 5;

    const firstColW = 76;
    const totalColW = 16;
    const dynColW = (contentWidth - firstColW - totalColW) / matrixCols.length;

    const drawMatrixHeader = () => {
      doc.setFillColor(30, 41, 59);
      doc.rect(marginX, cursorY, contentWidth, 6.2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.9);
      doc.setTextColor(255, 255, 255);
      doc.text('TIPO DE PROCESSO', marginX + 2, cursorY + 4.2);
      let cx = marginX + firstColW;
      for (const cls of matrixCols) {
        const badge = cls.key === UNCLASSIFIED_CLASSIFICATION_KEY ? 'S/C' : cls.badge;
        doc.text(truncateToWidth(badge, dynColW - 1.5), cx + dynColW / 2, cursorY + 4.2, {
          align: 'center',
        });
        cx += dynColW;
      }
      doc.text('TOTAL', cx + totalColW / 2, cursorY + 4.2, { align: 'center' });
      cursorY += 6.2;
    };

    drawMatrixHeader();
    matrix.tipos.forEach((t, tIdx) => {
      if (ensureSpace(5.5)) drawMatrixHeader();
      if (tIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, cursorY, contentWidth, 5.2, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, cursorY + 5.2, marginX + contentWidth, cursorY + 5.2);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.1);
      doc.setTextColor(30, 41, 59);
      doc.text(truncateToWidth(t.label, firstColW - 3), marginX + 2, cursorY + 3.6);

      let cx = marginX + firstColW;
      for (const cls of matrixCols) {
        const count = matrix.cells.get(`${t.key}||${cls.key}`)?.length || 0;
        doc.setFont('helvetica', count > 0 ? 'bold' : 'normal');
        if (count > 0) doc.setTextColor(15, 118, 110);
        else doc.setTextColor(203, 213, 225);
        doc.text(count > 0 ? String(count) : '-', cx + dynColW / 2, cursorY + 3.6, {
          align: 'center',
        });
        cx += dynColW;
      }
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(String(t.stats.total), cx + totalColW / 2, cursorY + 3.6, { align: 'center' });
      cursorY += 5.2;
    });
    cursorY += 6;
  }

  // Definição das colunas detalhadas (soma = 277 mm)
  const detailCols = [
    { key: 'proc', label: 'PROCESSO', w: 28, align: 'left' as const },
    { key: 'requerente', label: 'REQUERENTE / EDIFICACAO', w: 61, align: 'left' as const },
    { key: 'tipo', label: 'TIPO DE PROCESSO', w: 36, align: 'left' as const },
    { key: 'classificacao', label: 'CLASSIFICACAO (COSCIP)', w: 40, align: 'left' as const },
    { key: 'entrada', label: 'ENTRADA', w: 18, align: 'center' as const },
    { key: 'status', label: 'STATUS', w: 26, align: 'left' as const },
    { key: 'prazoText', label: 'PRAZO / LIMITE', w: 29, align: 'left' as const },
    { key: 'localizacao', label: 'LOCALIZACAO', w: 21, align: 'left' as const },
    { key: 'docGerado', label: 'DOC. GER.', w: 18, align: 'center' as const },
  ];

  const drawDetailTableHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(marginX, cursorY, contentWidth, 5.8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.7);
    doc.setTextColor(51, 65, 85);
    let cx = marginX;
    for (const col of detailCols) {
      if (col.align === 'center') {
        doc.text(col.label, cx + col.w / 2, cursorY + 3.9, { align: 'center' });
      } else {
        doc.text(col.label, cx + 1.5, cursorY + 3.9);
      }
      cx += col.w;
    }
    cursorY += 5.8;
  };

  // Relação detalhada por categoria
  for (const sec of sections) {
    if (sec.records.length === 0) continue;

    const secStats = computeGroupStats(sec.records);
    const barH = sec.subtitle ? 10.5 : 7.5;
    ensureSpace(barH + 12);

    // Barra de título da categoria
    doc.setFillColor(240, 253, 250);
    doc.setDrawColor(153, 246, 228);
    doc.rect(marginX, cursorY, contentWidth, barH, 'FD');

    doc.setFillColor(15, 118, 110);
    doc.rect(marginX, cursorY, 2, barH, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(19, 78, 74);
    const secTitleStr = sec.badge ? `[${sanitizePdfText(sec.badge)}]  ${sanitizePdfText(sec.title)}` : sanitizePdfText(sec.title);
    doc.text(truncateToWidth(secTitleStr, contentWidth - 95), marginX + 4, cursorY + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.setTextColor(30, 41, 59);
    const rightSummary = `${secStats.total} proc.  |  ${secStats.vencidos} venc.  |  ${secStats.alertaPrazo} <=5d  |  ${secStats.noPrazo} prazo`;
    doc.text(rightSummary, marginX + contentWidth - 2.5, cursorY + 4.8, { align: 'right' });

    if (sec.subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.9);
      doc.setTextColor(71, 85, 105);
      doc.text(truncateToWidth(sec.subtitle, contentWidth - 8), marginX + 4, cursorY + 8.6);
    }

    cursorY += barH;
    drawDetailTableHeader();

    sec.records.forEach((item, rIdx) => {
      if (ensureSpace(5.4)) {
        // Repete faixa curta de continuação + cabeçalho da tabela
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.4);
        doc.setTextColor(15, 118, 110);
        doc.text(truncateToWidth(`${secTitleStr} (continuacao)`, contentWidth), marginX, cursorY + 3.5);
        cursorY += 4.8;
        drawDetailTableHeader();
      }

      const row = buildRowData(item);
      if (rIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, cursorY, contentWidth, 5.2, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, cursorY + 5.2, marginX + contentWidth, cursorY + 5.2);

      let cx = marginX;
      const writeCell = (
        text: string,
        col: (typeof detailCols)[number],
        opts?: { bold?: boolean; color?: [number, number, number] }
      ) => {
        doc.setFont('helvetica', opts?.bold ? 'bold' : 'normal');
        doc.setFontSize(5.8);
        const rgb = opts?.color || [30, 41, 59];
        doc.setTextColor(rgb[0], rgb[1], rgb[2]);
        const clipped = truncateToWidth(text, col.w - 2.4);
        if (col.align === 'center') {
          doc.text(clipped, cx + col.w / 2, cursorY + 3.6, { align: 'center' });
        } else {
          doc.text(clipped, cx + 1.4, cursorY + 3.6);
        }
        cx += col.w;
      };

      writeCell(row.proc, detailCols[0], { bold: true, color: [15, 23, 42] });
      writeCell(row.requerente, detailCols[1]);
      writeCell(row.tipo, detailCols[2]);
      writeCell(
        row.classificacao,
        detailCols[3],
        row.classificacao !== 'Não Classificado'
          ? { bold: true, color: [15, 118, 110] }
          : { color: [148, 163, 184] }
      );
      writeCell(row.entrada, detailCols[4]);
      writeCell(row.status, detailCols[5], {
        bold: row.status.includes('INDEFERID') || row.status.includes('DEFERID'),
      });
      const prazoColor: [number, number, number] =
        row.prazoKind === 'danger'
          ? [185, 28, 28]
          : row.prazoKind === 'warn'
            ? [194, 65, 12]
            : row.prazoKind === 'done'
              ? [4, 120, 87]
              : [29, 78, 216];
      writeCell(row.prazoText, detailCols[6], {
        bold: row.prazoKind === 'danger' || row.prazoKind === 'warn',
        color: prazoColor,
      });
      writeCell(row.localizacao, detailCols[7]);
      writeCell(row.docGerado, detailCols[8], {
        bold: row.docGerado !== '-',
      });

      cursorY += 5.2;
    });

    cursorY += 4;
  }

  // Rodapé paginado em todas as páginas
  const totalPages = doc.getNumberOfPages();
  const emitidoEm = `${new Date().toLocaleDateString('pt-BR')} as ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 9.5, pageWidth - marginX, pageHeight - 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `CBMERJ - 10º GBM (Angra dos Reis) - SST - Emitido em ${emitidoEm}`,
      marginX,
      pageHeight - 5.5
    );
    doc.text(`Pagina ${p} de ${totalPages}`, pageWidth - marginX, pageHeight - 5.5, {
      align: 'right',
    });
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  const namePart = fileSlug
    ? slugifyFilePart(fileSlug)
    : singleCategoryTitle
      ? slugifyFilePart(singleCategoryTitle)
      : `${mode}-${granularity}`;
  doc.save(`relatorio-agrupamento-${namePart || 'cbmerj'}-${dateStamp}.pdf`);
}
