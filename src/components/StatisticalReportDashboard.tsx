import React, { useMemo, useRef, useState } from 'react';
import { BuildingNotification } from '../types';
import { OBM_LIST } from '../data/initialData';
import { formatDateBR, formatProcesso, extractProcessoNumero, parseProcessoE27 } from '../utils/helpers';
import {
  buildAnnualStatisticalMatrix,
  buildStatisticalMatrix,
  exportAnnualStatisticalMatrixCSV,
  exportStatisticalMatrixCSV,
  extractMonthYear,
  formatMonthsListPT,
  MONTH_ABBR,
  MONTH_FULL_PT,
  PERIOD_OPTIONS,
  PeriodType,
  REPORT_CATEGORIES,
  ReportCategory,
  ReportDateBasis,
} from '../utils/statisticalReport';
import { generateStatisticalPdfReport } from '../utils/statisticalReportPdf';
import { StatisticalPrintModal } from './StatisticalPrintModal';
import {
  BarChart3,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  FileDown,
  FileText,
  Filter,
  Loader2,
  Printer,
  RefreshCw,
  ShieldCheck,
  Table2,
  TrendingUp,
  X,
  Eye,
} from 'lucide-react';

interface StatisticalReportDashboardProps {
  notifications: BuildingNotification[];
  allYearsNotifications?: BuildingNotification[];
  isLoadingAllYears?: boolean;
  onEnsureAllYearsLoaded?: () => void;
  onRefreshAllYears?: () => void;
  selectedYear: string;
  availableYears: string[];
  onEditRecord: (record: BuildingNotification) => void;
}

const MONTH_SERIES_COLORS = [
  '#3B75AF', // Azul (1º mês / 1º ano)
  '#C0504D', // Vermelho (2º mês / 2º ano)
  '#8EB04E', // Verde oliva (3º mês / 3º ano)
  '#7D649E', // Roxo (4º mês / 4º ano)
  '#3E9BA8', // Ciano/Petróleo (5º mês / 5º ano)
  '#D98236', // Âmbar (6º mês / 6º ano)
  '#0F766E', // Esmeralda escuro (7º ano)
  '#64748B', // Ardósia (8º ano)
];

type AnnualMonthScope =
  | 'ano_completo'
  | 't1'
  | 't2'
  | 't3'
  | 't4'
  | 'q1'
  | 'q2'
  | 'q3'
  | 's1'
  | 's2';

const ANNUAL_MONTH_SCOPES: Array<{
  id: AnnualMonthScope;
  label: string;
  shortLabel: string;
  months: number[];
}> = [
  { id: 'ano_completo', label: 'Ano Completo (Jan–Dez)', shortLabel: 'Jan a Dez', months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
  { id: 'q1', label: '1º Quadrimestre (Jan–Abr)', shortLabel: '1º Quadrimestre (Jan–Abr)', months: [1, 2, 3, 4] },
  { id: 'q2', label: '2º Quadrimestre (Mai–Ago)', shortLabel: '2º Quadrimestre (Mai–Ago)', months: [5, 6, 7, 8] },
  { id: 'q3', label: '3º Quadrimestre (Set–Dez)', shortLabel: '3º Quadrimestre (Set–Dez)', months: [9, 10, 11, 12] },
  { id: 't1', label: '1º Trimestre (Jan–Mar)', shortLabel: '1º Trimestre (Jan–Mar)', months: [1, 2, 3] },
  { id: 't2', label: '2º Trimestre (Abr–Jun)', shortLabel: '2º Trimestre (Abr–Jun)', months: [4, 5, 6] },
  { id: 't3', label: '3º Trimestre (Jul–Set)', shortLabel: '3º Trimestre (Jul–Set)', months: [7, 8, 9] },
  { id: 't4', label: '4º Trimestre (Out–Dez)', shortLabel: '4º Trimestre (Out–Dez)', months: [10, 11, 12] },
  { id: 's1', label: '1º Semestre (Jan–Jun)', shortLabel: '1º Semestre (Jan–Jun)', months: [1, 2, 3, 4, 5, 6] },
  { id: 's2', label: '2º Semestre (Jul–Dez)', shortLabel: '2º Semestre (Jul–Dez)', months: [7, 8, 9, 10, 11, 12] },
];

const CATEGORY_MULTILINE_LABELS: Record<string, string[]> = {
  'CERTIFICADO DE APROVAÇÃO': ['CERTIFICADO', 'DE', 'APROVAÇÃO'],
  'LAUDO DE EXIGÊNCIAS': ['LAUDO DE', 'EXIGÊNCIAS'],
  'DESPACHO INDEFERIDO': ['DESPACHO', 'INDEFERIDO'],
  'AUTORIZAÇÕES': ['AUTORIZAÇÕES'],
  OUTROS: ['OUTROS'],
  TOTAL: ['TOTAL'],
};

function computeNiceScale(maxValue: number): { maxTick: number; ticks: number[] } {
  const safeMax = Math.max(maxValue, 5);
  const rawStep = safeMax / 6;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;

  let niceNormalized = 1;
  if (normalized <= 1) niceNormalized = 1;
  else if (normalized <= 2) niceNormalized = 2;
  else if (normalized <= 2.5) niceNormalized = 2.5;
  else if (normalized <= 5) niceNormalized = 5;
  else niceNormalized = 10;

  const step = Math.max(1, Math.ceil(niceNormalized * magnitude));
  const maxTick = Math.ceil(safeMax / step) * step;

  const ticks: number[] = [];
  for (let v = 0; v <= maxTick; v += step) {
    ticks.push(v);
  }
  return { maxTick: ticks[ticks.length - 1] || maxTick, ticks };
}

export const StatisticalReportDashboard: React.FC<StatisticalReportDashboardProps> = ({
  notifications,
  allYearsNotifications,
  isLoadingAllYears = false,
  onEnsureAllYearsLoaded,
  onRefreshAllYears,
  selectedYear,
  availableYears,
  onEditRecord,
}) => {
  const currentYearNum = new Date().getFullYear();

  const [analysisMode, setAnalysisMode] = useState<'periodo' | 'anual'>('periodo');
  const [periodType, setPeriodType] = useState<PeriodType>('quadrimestral');
  const [periodIndex, setPeriodIndex] = useState<number>(1);
  const [reportYear, setReportYear] = useState<number>(() =>
    /^\d{4}$/.test(selectedYear) ? parseInt(selectedYear, 10) : currentYearNum
  );
  const [annualMonthScope, setAnnualMonthScope] = useState<AnnualMonthScope>('ano_completo');
  const [selectedAnnualYears, setSelectedAnnualYears] = useState<number[]>(() => {
    const base = new Set<number>([2023, 2024, 2025, currentYearNum]);
    for (const y of availableYears) {
      const n = parseInt(y, 10);
      if (!isNaN(n) && n >= 2020 && n <= currentYearNum + 1) base.add(n);
    }
    return Array.from(base).sort((a, b) => a - b);
  });
  const [hiddenAnnualYears, setHiddenAnnualYears] = useState<Set<number>>(new Set());
  const hasAutoSyncedYearsRef = useRef<boolean>(false);

  const [dateBasis, setDateBasis] = useState<ReportDateBasis>('entrada');
  const [obmFilter, setObmFilter] = useState<string>('');
  const [includeTotalInChart, setIncludeTotalInChart] = useState<boolean>(true);
  const [showBarValues, setShowBarValues] = useState<boolean>(true);
  const [hiddenMonths, setHiddenMonths] = useState<Set<number>>(new Set());
  const [hoveredBar, setHoveredBar] = useState<{
    groupLabel: string;
    month: number;
    value: number;
    monthTotal: number;
    prevYearVal?: number;
    xPct: number;
    yPct: number;
  } | null>(null);
  const [drilldownCell, setDrilldownCell] = useState<{
    key: string;
    title: string;
  } | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [pdfGeneratedNotice, setPdfGeneratedNotice] = useState<string | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const chartSvgRef = useRef<SVGSVGElement | null>(null);

  // Sincroniza quando o usuário troca o ano global no cabeçalho
  React.useEffect(() => {
    if (/^\d{4}$/.test(selectedYear)) {
      setReportYear(parseInt(selectedYear, 10));
    }
  }, [selectedYear]);

  // Carrega todos os anos do Firestore automaticamente ao entrar no Comparativo por Anos
  React.useEffect(() => {
    if (analysisMode === 'anual') {
      onEnsureAllYearsLoaded?.();
    }
  }, [analysisMode, onEnsureAllYearsLoaded]);

  const effectiveAllNotifications = useMemo(
    () => (allYearsNotifications && allYearsNotifications.length > 0 ? allYearsNotifications : notifications),
    [allYearsNotifications, notifications]
  );

  // Descobre anos disponíveis com base nos registros + lista de anos conhecidos (2023, 2024, 2025...)
  const discoveredAnnualYears = useMemo(() => {
    const counts = new Map<number, number>();
    const baseYears = [2023, 2024, 2025, 2026, currentYearNum];
    for (const y of baseYears) {
      counts.set(y, 0);
    }
    for (const y of availableYears) {
      const parsed = parseInt(y, 10);
      if (!isNaN(parsed) && parsed >= 2000 && parsed <= 2100 && !counts.has(parsed)) {
        counts.set(parsed, 0);
      }
    }
    for (const item of effectiveAllNotifications) {
      const my = extractMonthYear(item, dateBasis, currentYearNum);
      const yr =
        my?.year ||
        (item.anoExercicio && /^\d{4}$/.test(item.anoExercicio)
          ? parseInt(item.anoExercicio, 10)
          : null);
      if (yr && yr >= 2000 && yr <= 2100) {
        counts.set(yr, (counts.get(yr) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([year, count]) => ({ year, count }));
  }, [effectiveAllNotifications, availableYears, dateBasis, currentYearNum]);

  // Inclui automaticamente anos que possuem dados assim que o carregamento multi-ano finaliza
  React.useEffect(() => {
    if (analysisMode !== 'anual' || isLoadingAllYears) return;
    const yearsWithData = discoveredAnnualYears.filter((d) => d.count > 0).map((d) => d.year);
    if (yearsWithData.length > 0 && !hasAutoSyncedYearsRef.current) {
      hasAutoSyncedYearsRef.current = true;
      setSelectedAnnualYears((prev) => {
        const merged = new Set([...prev, ...yearsWithData]);
        return Array.from(merged).sort((a, b) => a - b);
      });
    }
  }, [analysisMode, isLoadingAllYears, discoveredAnnualYears]);

  const activeAnnualYears = useMemo(() => {
    const valid = selectedAnnualYears
      .filter((y) => Number.isFinite(y))
      .sort((a, b) => a - b);
    if (valid.length > 0) return valid;
    return [2023, 2024, 2025, currentYearNum].sort((a, b) => a - b);
  }, [selectedAnnualYears, currentYearNum]);

  const activeAnnualScope = useMemo(
    () => ANNUAL_MONTH_SCOPES.find((s) => s.id === annualMonthScope) || ANNUAL_MONTH_SCOPES[0],
    [annualMonthScope]
  );

  const toggleAnnualYearChip = (year: number) => {
    setDrilldownCell(null);
    setSelectedAnnualYears((prev) => {
      if (prev.includes(year)) {
        if (prev.length <= 1) return prev;
        return prev.filter((y) => y !== year);
      }
      return [...prev, year].sort((a, b) => a - b);
    });
    setHiddenAnnualYears((prev) => {
      if (!prev.has(year)) return prev;
      const next = new Set(prev);
      next.delete(year);
      return next;
    });
  };

  const currentPeriodOptions = PERIOD_OPTIONS[periodType];
  const activePeriod =
    currentPeriodOptions.find((p) => p.index === periodIndex) || currentPeriodOptions[0];

  const handleChangePeriodType = (nextType: PeriodType) => {
    setPeriodType(nextType);
    setPeriodIndex(1);
    setHiddenMonths(new Set());
    setDrilldownCell(null);
  };

  const handleChangePeriodIndex = (idx: number) => {
    setPeriodIndex(idx);
    setHiddenMonths(new Set());
    setDrilldownCell(null);
  };

  const monthlyMatrix = useMemo(() => {
    return buildStatisticalMatrix(
      notifications,
      activePeriod.months,
      reportYear,
      dateBasis,
      {
        includeHidden: true,
        obmFilter,
      }
    );
  }, [notifications, activePeriod.months, reportYear, dateBasis, obmFilter]);

  const annualMatrix = useMemo(() => {
    return buildAnnualStatisticalMatrix(
      effectiveAllNotifications,
      activeAnnualYears,
      dateBasis,
      {
        includeHidden: true,
        obmFilter,
        monthsFilter:
          activeAnnualScope.id === 'ano_completo' ? undefined : activeAnnualScope.months,
      }
    );
  }, [effectiveAllNotifications, activeAnnualYears, dateBasis, obmFilter, activeAnnualScope]);

  const matrix = analysisMode === 'anual' ? annualMatrix : monthlyMatrix;

  const activeSeriesKeys = analysisMode === 'anual' ? activeAnnualYears : activePeriod.months;
  const activeHiddenSet = analysisMode === 'anual' ? hiddenAnnualYears : hiddenMonths;

  const visibleMonths = useMemo(
    () => activeSeriesKeys.filter((k) => !activeHiddenSet.has(k)),
    [activeSeriesKeys, activeHiddenSet]
  );

  const toggleMonthSeries = (key: number) => {
    const setter = analysisMode === 'anual' ? setHiddenAnnualYears : setHiddenMonths;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        if (next.size < activeSeriesKeys.length - 1) {
          next.add(key);
        }
      }
      return next;
    });
  };

  const formatSeriesLabel = (col: number) =>
    analysisMode === 'anual' ? String(col) : MONTH_ABBR[col] || String(col);

  const formatSeriesFullLabel = (col: number) =>
    analysisMode === 'anual' ? `Ano ${col}` : MONTH_FULL_PT[col] || String(col);

  // KPI metrics
  const kpis = useMemo(() => {
    const sortedCats = [...matrix.rows].sort((a, b) => b.total - a.total);
    const topCategory = sortedCats[0];

    let peakKey = activeSeriesKeys[0];
    let peakCount = -1;
    for (const k of activeSeriesKeys) {
      const val = matrix.totalsByMonth[k] || 0;
      if (val > peakCount) {
        peakCount = val;
        peakKey = k;
      }
    }

    const indeferidosCount =
      matrix.rows.find((r) => r.category === 'DESPACHO INDEFERIDO')?.total || 0;
    const indeferidosPct =
      matrix.grandTotal > 0
        ? ((indeferidosCount / matrix.grandTotal) * 100).toFixed(1).replace('.', ',')
        : '0,0';

    const topCatPct =
      matrix.grandTotal > 0 && topCategory
        ? ((topCategory.total / matrix.grandTotal) * 100).toFixed(1).replace('.', ',')
        : '0,0';

    // Variação YoY (para modo anual)
    const yearsWithValues = activeAnnualYears.filter((yr) => (annualMatrix.totalsByMonth[yr] || 0) > 0);
    let yoyLabel = '—';
    let yoySubtitle = 'Sem base comparativa suficiente';
    let yoyPositive: boolean | null = null;
    if (yearsWithValues.length >= 2) {
      const prevYr = yearsWithValues[yearsWithValues.length - 2];
      const currYr = yearsWithValues[yearsWithValues.length - 1];
      const prevVal = annualMatrix.totalsByMonth[prevYr] || 0;
      const currVal = annualMatrix.totalsByMonth[currYr] || 0;
      if (prevVal > 0) {
        const pct = ((currVal - prevVal) / prevVal) * 100;
        const sign = pct > 0 ? '+' : '';
        yoyLabel = `${sign}${pct.toFixed(1).replace('.', ',')}%`;
        yoySubtitle = `${currYr} (${currVal}) vs ${prevYr} (${prevVal})`;
        yoyPositive = pct >= 0;
      }
    }

    const activeYearsCount = Math.max(1, activeAnnualYears.length);
    const annualAvg = (annualMatrix.grandTotal / activeYearsCount).toFixed(1).replace('.', ',');

    return {
      topCategory,
      topCatPct,
      peakMonth: peakKey,
      peakMonthCount: Math.max(0, peakCount),
      indeferidosCount,
      indeferidosPct,
      yoyLabel,
      yoySubtitle,
      yoyPositive,
      annualAvg,
    };
  }, [matrix, activeSeriesKeys, activeAnnualYears, annualMatrix]);

  // Chart geometry & groups
  const chartGroups = useMemo(() => {
    const groups: Array<{
      key: string;
      label: string;
      valuesByMonth: Record<number, number>;
    }> = matrix.rows.map((row) => ({
      key: row.category,
      label: row.category,
      valuesByMonth: row.byMonth,
    }));

    if (includeTotalInChart) {
      groups.push({
        key: 'TOTAL',
        label: 'TOTAL',
        valuesByMonth: matrix.totalsByMonth,
      });
    }

    return groups;
  }, [matrix, includeTotalInChart]);

  const maxChartValue = useMemo(() => {
    let maxVal = 0;
    for (const grp of chartGroups) {
      for (const m of visibleMonths) {
        const val = grp.valuesByMonth[m] || 0;
        if (val > maxVal) maxVal = val;
      }
    }
    return maxVal;
  }, [chartGroups, visibleMonths]);

  const { maxTick, ticks } = useMemo(() => computeNiceScale(maxChartValue), [maxChartValue]);

  const drilldownRecords = useMemo(() => {
    if (!drilldownCell) return [];
    const list = [...(matrix.recordsByCell[drilldownCell.key] || [])];
    return list.sort((a, b) => {
      const pa = parseProcessoE27(a.processo !== undefined ? a.processo : a.numero);
      const pb = parseProcessoE27(b.processo !== undefined ? b.processo : b.numero);
      const numA = pa?.numero || (a.numero > 0 ? a.numero : extractProcessoNumero(a.processo));
      const numB = pb?.numero || (b.numero > 0 ? b.numero : extractProcessoNumero(b.processo));
      const anoA = parseInt(pa?.ano || a.anoExercicio || String(reportYear), 10) || reportYear;
      const anoB = parseInt(pb?.ano || b.anoExercicio || String(reportYear), 10) || reportYear;
      if (anoA !== anoB) return anoA - anoB;
      return numA - numB;
    });
  }, [drilldownCell, matrix, reportYear]);

  const monthsSubtitle = formatMonthsListPT(activePeriod.months);
  const annualRangeText =
    activeAnnualYears.length > 0
      ? `${activeAnnualYears[0]} a ${activeAnnualYears[activeAnnualYears.length - 1]}`
      : String(reportYear);
  const annualOfficialTitle =
    activeAnnualScope.id === 'ano_completo'
      ? `COMPARATIVO ANUAL (${activeAnnualYears.join(' · ')})`
      : `COMPARATIVO ANUAL — ${activeAnnualScope.shortLabel.toUpperCase()} (${activeAnnualYears.join(' · ')})`;
  const annualChartSubtitle = `Comparativo entre ${activeAnnualYears.join(', ')} · ${activeAnnualScope.shortLabel}`;

  const yearOptions = useMemo(() => {
    const set = new Set<number>(availableYears.map((y) => parseInt(y, 10)).filter((n) => !isNaN(n)));
    set.add(reportYear);
    return Array.from(set).sort((a, b) => a - b);
  }, [availableYears, reportYear]);

  // SVG layout constants
  const svgWidth = 960;
  const svgHeight = 390;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 26;
  const padBottom = 86;
  const plotWidth = svgWidth - padLeft - padRight;
  const plotHeight = svgHeight - padTop - padBottom;
  const groupSlotWidth = plotWidth / Math.max(1, chartGroups.length);

  const handleDownloadPdf = async () => {
    if (isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    setPdfGeneratedNotice(null);
    try {
      await generateStatisticalPdfReport({
        matrix,
        officialTitle: analysisMode === 'anual' ? 'COMPARATIVO ANUAL' : activePeriod.officialTitle,
        reportYear: analysisMode === 'anual' ? activeAnnualYears[activeAnnualYears.length - 1] || reportYear : reportYear,
        monthsSubtitle: analysisMode === 'anual' ? annualChartSubtitle : monthsSubtitle,
        hiddenMonths: activeHiddenSet,
        monthColors: MONTH_SERIES_COLORS,
        svgElement: chartSvgRef.current,
        options: {
          order: 'table-first',
        },
        labels:
          analysisMode === 'anual'
            ? {
                reportTitle: 'ESTATÍSTICA COMPARATIVA POR ANOS — PROCESSOS',
                chartTitle: 'GRÁFICO COMPARATIVO POR ANOS DE SOLICITAÇÕES',
                periodSubtitle: annualOfficialTitle,
                filePrefix: 'comparativo-anual-processos',
                columnLabelFormatter: (col) => String(col),
              }
            : undefined,
      });
      setPdfGeneratedNotice(
        analysisMode === 'anual'
          ? `PDF do Comparativo Anual (${annualRangeText}) baixado com sucesso.`
          : `PDF do Quadro + Gráfico (${activePeriod.officialTitle} / ${reportYear}) baixado com sucesso. Abra o arquivo .pdf para imprimir.`
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handlePrintReport = () => {
    setPdfGeneratedNotice(null);
    setIsPrintModalOpen(true);
  };

  return (
    <>
    <div className={isPrintModalOpen ? 'space-y-5 print:hidden' : 'space-y-5'}>
      {/* Control Toolbar (hidden when printing) */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-red-50 border border-red-200/80 text-red-700 flex items-center justify-center shrink-0">
              {analysisMode === 'anual' ? (
                <TrendingUp className="w-5 h-5" />
              ) : (
                <BarChart3 className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Relatórios Estatísticos e Gráficos de Solicitações
              </h2>
              <p className="text-xs text-slate-500">
                {analysisMode === 'anual'
                  ? 'Comparação direta entre exercícios anuais (2023, 2024, 2025, 2026...) a partir de todos os anos cadastrados no Firestore.'
                  : 'Consolidação trimestral, quadrimestral e semestral a partir dos processos cadastrados no Firestore.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Seletor de Modo: Período Mensal vs Comparativo por Anos */}
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setAnalysisMode('periodo');
                  setDrilldownCell(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  analysisMode === 'periodo'
                    ? 'bg-white text-slate-900 shadow-2xs border border-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarRange className="w-3.5 h-3.5" />
                <span>Por Período</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAnalysisMode('anual');
                  setDrilldownCell(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  analysisMode === 'anual'
                    ? 'bg-red-700 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>Comparar por Anos</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (analysisMode === 'anual') {
                  exportAnnualStatisticalMatrixCSV(
                    matrix,
                    'PROCESSO',
                    annualRangeText,
                    'estatistica-cbmerj'
                  );
                } else {
                  exportStatisticalMatrixCSV(matrix, activePeriod.officialTitle, reportYear);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileDown className="w-3.5 h-3.5 text-slate-500" />
              <span>Exportar CSV Estatístico</span>
            </button>

            <button
              type="button"
              onClick={handlePrintReport}
              disabled={isGeneratingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>{isGeneratingPdf ? 'Gerando PDF...' : 'Imprimir Quadro + Gráfico'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={isGeneratingPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-60 border border-slate-300 rounded-lg shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Baixar arquivo PDF A4 pronto com Gráfico + Quadro Oficial"
            >
              <FileText className="w-3.5 h-3.5 text-red-700" />
              <span>Baixar PDF</span>
            </button>
          </div>
        </div>

        {pdfGeneratedNotice && (
          <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-medium">{pdfGeneratedNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setPdfGeneratedNotice(null)}
              className="text-emerald-700 hover:text-emerald-950 p-0.5 cursor-pointer shrink-0"
              aria-label="Fechar confirmação"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Period Type + Specific Period + Secondary Filters (ou Controles do Comparativo Anual) */}
        {analysisMode === 'periodo' ? (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-end">
            {/* Tipo de Relatório */}
            <div className="xl:col-span-4">
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                Periodicidade do Relatório
              </label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200/80">
                {(
                  [
                    { id: 'trimestral', label: 'Trimestral' },
                    { id: 'quadrimestral', label: 'Quadrimestral' },
                    { id: 'semestral', label: 'Semestral' },
                  ] as const
                ).map((opt) => {
                  const active = periodType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleChangePeriodType(opt.id)}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-slate-900 shadow-2xs border border-slate-200/80'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Subperíodo */}
            <div className="xl:col-span-4">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1.5">
                <CalendarRange className="w-3.5 h-3.5 text-slate-400" />
                <span>Período de Apuração</span>
              </label>
              <select
                value={activePeriod.index}
                onChange={(e) => handleChangePeriodIndex(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-800 cursor-pointer"
              >
                {currentPeriodOptions.map((opt) => (
                  <option key={opt.index} value={opt.index}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Ano + Data Base + OBM */}
            <div className="xl:col-span-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">Ano</label>
                <select
                  value={reportYear}
                  onChange={(e) => {
                    setReportYear(Number(e.target.value));
                    setDrilldownCell(null);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-800 cursor-pointer"
                >
                  {yearOptions.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  Data Considerada
                </label>
                <select
                  value={dateBasis}
                  onChange={(e) => {
                    setDateBasis(e.target.value as ReportDateBasis);
                    setDrilldownCell(null);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-800 cursor-pointer"
                >
                  <option value="entrada">Entrada na SST</option>
                  <option value="diretor">Ao Diretor</option>
                  <option value="pronto">Data do Pronto</option>
                </select>
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-600 mb-1.5">
                  <Filter className="w-3 h-3 text-slate-400" />
                  <span>OBM / Origem</span>
                </label>
                <select
                  value={obmFilter}
                  onChange={(e) => {
                    setObmFilter(e.target.value);
                    setDrilldownCell(null);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-800 cursor-pointer"
                >
                  <option value="">Todas</option>
                  {OBM_LIST.map((obm) => (
                    <option key={obm} value={obm}>
                      {obm}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-end">
            {/* Seleção de Anos para Comparação */}
            <div className="xl:col-span-6">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <CalendarDays className="w-3.5 h-3.5 text-red-700" />
                  <span>Anos Selecionados para Comparação</span>
                  {isLoadingAllYears && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 ml-1">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Carregando anos...
                    </span>
                  )}
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const withData = discoveredAnnualYears
                        .filter((d) => d.count > 0)
                        .map((d) => d.year);
                      setSelectedAnnualYears(
                        withData.length > 0
                          ? withData
                          : discoveredAnnualYears.map((d) => d.year)
                      );
                      setHiddenAnnualYears(new Set());
                      setDrilldownCell(null);
                    }}
                    className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                  >
                    Anos com dados
                  </button>
                  {onRefreshAllYears && (
                    <button
                      type="button"
                      onClick={onRefreshAllYears}
                      disabled={isLoadingAllYears}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-50 cursor-pointer"
                      title="Recarregar processos de todos os anos do servidor"
                    >
                      <RefreshCw className={`w-3 h-3 ${isLoadingAllYears ? 'animate-spin' : ''}`} />
                      <span>Atualizar</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {discoveredAnnualYears.map(({ year, count }) => {
                  const active = activeAnnualYears.includes(year);
                  const yearIdx = activeAnnualYears.indexOf(year);
                  const chipColor =
                    active && yearIdx >= 0
                      ? MONTH_SERIES_COLORS[yearIdx % MONTH_SERIES_COLORS.length]
                      : undefined;
                  return (
                    <button
                      key={year}
                      type="button"
                      onClick={() => toggleAnnualYearChip(year)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                          : 'bg-slate-50 text-slate-600 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {chipColor && (
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: chipColor }}
                        />
                      )}
                      <span className="font-mono">{year}</span>
                      <span
                        className={`text-[10px] font-mono px-1 rounded ${
                          active ? 'bg-white/15 text-white' : 'bg-slate-200/80 text-slate-600'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Recorte de Meses + Data Considerada + OBM */}
            <div className="xl:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  Recorte de Meses
                </label>
                <select
                  value={annualMonthScope}
                  onChange={(e) => {
                    setAnnualMonthScope(e.target.value as AnnualMonthScope);
                    setDrilldownCell(null);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-800 cursor-pointer"
                >
                  {ANNUAL_MONTH_SCOPES.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  Data Considerada
                </label>
                <select
                  value={dateBasis}
                  onChange={(e) => {
                    setDateBasis(e.target.value as ReportDateBasis);
                    setDrilldownCell(null);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-800 cursor-pointer"
                >
                  <option value="entrada">Entrada na SST</option>
                  <option value="diretor">Ao Diretor</option>
                  <option value="pronto">Data do Pronto</option>
                </select>
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-600 mb-1.5">
                  <Filter className="w-3 h-3 text-slate-400" />
                  <span>OBM / Origem</span>
                </label>
                <select
                  value={obmFilter}
                  onChange={(e) => {
                    setObmFilter(e.target.value);
                    setDrilldownCell(null);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-800 cursor-pointer"
                >
                  <option value="">Todas</option>
                  {OBM_LIST.map((obm) => (
                    <option key={obm} value={obm}>
                      {obm}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Display toggles */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeTotalInChart}
                onChange={(e) => setIncludeTotalInChart(e.target.checked)}
                className="rounded border-slate-300 text-red-700 focus:ring-red-600"
              />
              <span>Incluir barra TOTAL no gráfico</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showBarValues}
                onChange={(e) => setShowBarValues(e.target.checked)}
                className="rounded border-slate-300 text-red-700 focus:ring-red-600"
              />
              <span>Exibir números sobre as barras</span>
            </label>
          </div>

          <span className="text-[11px] text-slate-500">
            {analysisMode === 'anual'
              ? 'Dica: clique em qualquer ano ou valor da tabela para listar os processos daquele ano e categoria.'
              : 'Dica: clique em qualquer valor da tabela oficial para listar os processos daquele mês e tipo.'}
          </span>
        </div>
      </div>

      {/* KPI Strip (hidden in print to preserve clean official form sheet) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">
            {analysisMode === 'anual'
              ? `Total Consolidado (${annualRangeText})`
              : `Total de Solicitações (${activePeriod.officialTitle})`}
          </p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums font-mono">
            {matrix.grandTotal}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {analysisMode === 'anual'
              ? `${activeAnnualYears.length} ano(s) · ${activeAnnualScope.shortLabel}`
              : `Meses: ${monthsSubtitle} · ${reportYear}`}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">
            {analysisMode === 'anual' ? 'Maior Demanda no Comparativo' : 'Maior Demanda no Período'}
          </p>
          <p className="text-sm font-bold text-slate-900 mt-1.5 truncate" title={kpis.topCategory?.category}>
            {kpis.topCategory && kpis.topCategory.total > 0 ? kpis.topCategory.category : 'Sem dados'}
          </p>
          <p className="text-xs text-slate-600 mt-1 tabular-nums">
            <strong className="font-mono text-slate-900">{kpis.topCategory?.total || 0}</strong> processos ({kpis.topCatPct}%)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <p className="text-xs font-medium text-slate-500">
            {analysisMode === 'anual' ? 'Ano de Maior Volume' : 'Mês de Pico'}
          </p>
          <p className="text-lg font-bold text-slate-900 mt-1">
            {kpis.peakMonthCount > 0 ? formatSeriesFullLabel(kpis.peakMonth) : '—'}
          </p>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            <strong className="font-mono text-slate-900">{kpis.peakMonthCount}</strong> entrada(s) registrada(s)
          </p>
        </div>

        {analysisMode === 'anual' ? (
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">Variação Anual (Último Exercício)</p>
            <p
              className={`text-2xl font-bold mt-1 tabular-nums font-mono ${
                kpis.yoyPositive === null
                  ? 'text-slate-700'
                  : kpis.yoyPositive
                  ? 'text-emerald-700'
                  : 'text-rose-700'
              }`}
            >
              {kpis.yoyLabel}
            </p>
            <p className="text-[11px] text-slate-500 mt-1 tabular-nums">{kpis.yoySubtitle}</p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
            <p className="text-xs font-medium text-slate-500">Despachos Indeferidos (DI)</p>
            <p className="text-2xl font-bold text-rose-700 mt-1 tabular-nums font-mono">
              {kpis.indeferidosCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
              {kpis.indeferidosPct}% do total no período
            </p>
          </div>
        )}
      </div>

      {/* Main Content: Official Statistical Table First, Grouped Bar Chart Second */}
      <div className="space-y-5 print:space-y-6">
        {/* Card 1: Official Statistical Matrix + Distribution Share */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Official Table (modeled on attached table image) */}
          <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl shadow-xs p-5 sm:p-6 print:col-span-12 print:border-slate-300 print:shadow-none print:break-inside-avoid">
            {/* Institutional Official Header */}
            <div className="text-center space-y-1 pb-4">
              <div className="w-11 h-11 mx-auto rounded-full bg-red-800 text-white flex items-center justify-center shadow-xs mb-2">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <p className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-tight">
                CORPO DE BOMBEIROS MILITAR DO ESTADO DO RIO DE JANEIRO
              </p>
              <p className="text-[11px] sm:text-xs font-bold text-slate-800 uppercase">
                COMANDO DE BOMBEIRO DA ÁREA DA COSTA VERDE
              </p>
              <p className="text-[11px] sm:text-xs font-bold text-slate-800 uppercase">
                10º GRUPAMENTO DE BOMBEIRO MILITAR
              </p>
              <div className="pt-2">
                <p className="text-xs sm:text-sm font-bold text-slate-900 uppercase">
                  {analysisMode === 'anual'
                    ? 'ESTATÍSTICA COMPARATIVA POR ANOS — PROCESSOS'
                    : 'ESTATÍSTICA DE SOLICITAÇÕES DE PROCESSOS'}
                </p>
                <p className="text-xs font-bold text-slate-700 uppercase">
                  {analysisMode === 'anual'
                    ? annualOfficialTitle
                    : `${activePeriod.officialTitle} / ${reportYear}`}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse border border-slate-800 text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-200/80 text-slate-900">
                    <th className="border border-slate-800 py-2.5 px-3 text-center font-bold uppercase tracking-wide min-w-[190px]">
                      PROCESSO
                    </th>
                    {activeSeriesKeys.map((m) => (
                      <th
                        key={m}
                        className="border border-slate-800 py-2.5 px-3 text-center font-bold uppercase w-20"
                      >
                        {formatSeriesLabel(m)}
                      </th>
                    ))}
                    <th className="border border-slate-800 py-2.5 px-3 text-center font-bold uppercase w-24">
                      TOTAL
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {matrix.rows.map((row) => (
                    <tr key={row.category} className="hover:bg-slate-50/80 transition-colors">
                      <td className="border border-slate-800 py-2.5 px-3 text-center font-bold text-slate-900 uppercase text-xs">
                        {row.category}
                      </td>
                      {activeSeriesKeys.map((m) => {
                        const val = row.byMonth[m] || 0;
                        const cellKey = `${row.category}::${m}`;
                        const isSelected = drilldownCell?.key === cellKey;
                        const colFullLabel =
                          analysisMode === 'anual'
                            ? `${m}${activeAnnualScope.id !== 'ano_completo' ? ` (${activeAnnualScope.shortLabel})` : ''}`
                            : `${MONTH_FULL_PT[m]} / ${reportYear}`;
                        return (
                          <td
                            key={m}
                            className={`border border-slate-800 py-2.5 px-2 text-center font-mono tabular-nums ${
                              isSelected ? 'bg-red-50' : ''
                            }`}
                          >
                            {val > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setDrilldownCell({
                                    key: cellKey,
                                    title: `${row.category} · ${colFullLabel}`,
                                  })
                                }
                                title={`Listar ${val} processo(s) de ${row.category} em ${colFullLabel}`}
                                className="w-full py-0.5 rounded font-medium text-slate-900 hover:text-red-700 hover:underline cursor-pointer print:no-underline"
                              >
                                {val}
                              </button>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                        );
                      })}
                      <td
                        className={`border border-slate-800 py-2.5 px-2 text-center font-mono font-bold tabular-nums ${
                          drilldownCell?.key === `${row.category}::TOTAL` ? 'bg-red-50' : ''
                        }`}
                      >
                        {row.total > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setDrilldownCell({
                                key: `${row.category}::TOTAL`,
                                title:
                                  analysisMode === 'anual'
                                    ? `${row.category} · ${annualRangeText}`
                                    : `${row.category} · ${activePeriod.officialTitle} / ${reportYear}`,
                              })
                            }
                            className="w-full py-0.5 rounded font-bold text-slate-900 hover:text-red-700 hover:underline cursor-pointer print:no-underline"
                          >
                            {row.total}
                          </button>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {/* TOTAL Row */}
                  <tr className="bg-slate-100/90 font-bold text-slate-900">
                    <td className="border border-slate-800 py-2.5 px-3 text-center uppercase text-xs font-bold">
                      TOTAL
                    </td>
                    {activeSeriesKeys.map((m) => {
                      const val = matrix.totalsByMonth[m] || 0;
                      const cellKey = `TOTAL::${m}`;
                      const colFullLabel =
                        analysisMode === 'anual'
                          ? `${m}${activeAnnualScope.id !== 'ano_completo' ? ` (${activeAnnualScope.shortLabel})` : ''}`
                          : `${MONTH_FULL_PT[m]} / ${reportYear}`;
                      return (
                        <td
                          key={m}
                          className={`border border-slate-800 py-2.5 px-2 text-center font-mono font-bold tabular-nums ${
                            drilldownCell?.key === cellKey ? 'bg-red-50' : ''
                          }`}
                        >
                          {val > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setDrilldownCell({
                                  key: cellKey,
                                  title: `Todos os tipos · ${colFullLabel}`,
                                })
                              }
                              className="w-full py-0.5 rounded font-bold text-slate-900 hover:text-red-700 hover:underline cursor-pointer print:no-underline"
                            >
                              {val}
                            </button>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="border border-slate-800 py-2.5 px-2 text-center font-mono font-bold tabular-nums">
                      {matrix.grandTotal > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setDrilldownCell({
                              key: 'TOTAL::TOTAL',
                              title:
                                analysisMode === 'anual'
                                  ? `Todos os processos · ${annualRangeText}`
                                  : `Todos os processos · ${activePeriod.officialTitle} / ${reportYear}`,
                            })
                          }
                          className="w-full py-0.5 rounded font-bold text-slate-900 hover:text-red-700 hover:underline cursor-pointer print:no-underline"
                        >
                          {matrix.grandTotal}
                        </button>
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Participação Percentual ou Evolução Anual Consolidada */}
          <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl shadow-xs p-5 space-y-4 print:hidden">
            <div className="flex items-center gap-2 pb-2.5 border-b border-slate-100">
              {analysisMode === 'anual' ? (
                <TrendingUp className="w-4 h-4 text-red-700" />
              ) : (
                <Table2 className="w-4 h-4 text-slate-500" />
              )}
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                {analysisMode === 'anual' ? 'Evolução por Ano' : 'Distribuição no Período'}
              </h3>
            </div>

            {analysisMode === 'anual' ? (
              <div className="space-y-3.5">
                {activeAnnualYears.map((yr, idx) => {
                  const count = annualMatrix.totalsByMonth[yr] || 0;
                  const maxYrTotal = Math.max(
                    1,
                    ...activeAnnualYears.map((y) => annualMatrix.totalsByMonth[y] || 0)
                  );
                  const barPct = (count / maxYrTotal) * 100;
                  const sharePct =
                    annualMatrix.grandTotal > 0 ? (count / annualMatrix.grandTotal) * 100 : 0;
                  const prevYr = idx > 0 ? activeAnnualYears[idx - 1] : null;
                  const prevCount = prevYr !== null ? annualMatrix.totalsByMonth[prevYr] || 0 : 0;
                  const yoy =
                    prevYr !== null && prevCount > 0 ? ((count - prevCount) / prevCount) * 100 : null;
                  const color = MONTH_SERIES_COLORS[idx % MONTH_SERIES_COLORS.length];

                  return (
                    <div key={yr} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 font-mono">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: color }}
                          />
                          <span>{yr}</span>
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 shrink-0 flex items-center gap-1.5">
                          {yoy !== null && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                yoy >= 0
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {yoy >= 0 ? '+' : ''}
                              {yoy.toFixed(1).replace('.', ',')}%
                            </span>
                          )}
                          <span>
                            <strong className="text-slate-900">{count}</strong> (
                            {sharePct.toFixed(1).replace('.', ',')}%)
                          </span>
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${Math.min(100, barPct)}%`, backgroundColor: color }}
                        />
                      </div>
                    </div>
                  );
                })}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                  <span>Média por ano selecionado</span>
                  <strong className="font-mono text-slate-900">{kpis.annualAvg} proc./ano</strong>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                {REPORT_CATEGORIES.map((category) => {
                  const row = matrix.rows.find((r) => r.category === category);
                  const count = row?.total || 0;
                  const pct = matrix.grandTotal > 0 ? (count / matrix.grandTotal) * 100 : 0;
                  const barColor =
                    category === 'CERTIFICADO DE APROVAÇÃO'
                      ? 'bg-blue-600'
                      : category === 'LAUDO DE EXIGÊNCIAS'
                      ? 'bg-emerald-600'
                      : category === 'DESPACHO INDEFERIDO'
                      ? 'bg-rose-600'
                      : category === 'AUTORIZAÇÕES'
                      ? 'bg-amber-600'
                      : 'bg-slate-600';

                  return (
                    <div key={category} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-700 truncate">{category}</span>
                        <span className="font-mono tabular-nums text-slate-600 shrink-0">
                          <strong className="text-slate-900">{count}</strong> ({pct.toFixed(1).replace('.', ',')}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-500 leading-relaxed">
              Classificação automática baseada na coluna <strong>GRÁFICO</strong> (CAA, LE, DI, AUT, OUT/CDA), com fallback para <strong>DOC. GERADO</strong>, <strong>SITUAÇÃO</strong> e <strong>TIPO</strong>.
            </div>
          </section>
        </div>

        {/* Card 2: Official Grouped Bar Chart */}
        <section className="bg-white border border-slate-200 rounded-xl shadow-xs p-5 sm:p-6 print:border-slate-300 print:shadow-none print:break-inside-avoid">
          <div className="text-center space-y-0.5 mb-4">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 uppercase tracking-tight">
              {analysisMode === 'anual'
                ? 'Gráfico Comparativo por Anos — Solicitações de Processos'
                : 'Gráfico da Estatística de Solicitações de Processos'}
            </h3>
            <p className="text-xs sm:text-sm font-bold text-slate-700 uppercase">
              {analysisMode === 'anual'
                ? annualOfficialTitle
                : `${activePeriod.officialTitle} / ${reportYear}`}
            </p>
          </div>

          <div className="border border-slate-200 rounded-lg p-4 sm:p-5 bg-white relative">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
              <span className="text-sm sm:text-base font-medium text-slate-600">
                {analysisMode === 'anual' ? annualChartSubtitle : monthsSubtitle}
              </span>

              {/* Interactive Legend */}
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                {activeSeriesKeys.map((m, idx) => {
                  const color = MONTH_SERIES_COLORS[idx % MONTH_SERIES_COLORS.length];
                  const isHidden = activeHiddenSet.has(m);
                  const fullLabel = formatSeriesFullLabel(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleMonthSeries(m)}
                      title={
                        isHidden
                          ? `Clique para exibir ${fullLabel}`
                          : `Clique para ocultar ${fullLabel}`
                      }
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs font-semibold transition-opacity cursor-pointer print:cursor-default ${
                        isHidden ? 'opacity-35 line-through text-slate-400' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-xs shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span>{formatSeriesLabel(m)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {matrix.grandTotal === 0 ? (
              <div className="py-16 text-center space-y-2 text-slate-500">
                <p className="text-sm font-semibold text-slate-700">
                  {analysisMode === 'anual'
                    ? `Sem processos encontrados nos anos selecionados (${activeAnnualYears.join(', ')})`
                    : `Sem processos encontrados para ${activePeriod.officialTitle} / ${reportYear}`}
                </p>
                <p className="text-xs max-w-md mx-auto">
                  {analysisMode === 'anual'
                    ? 'Nenhum registro possui data correspondente aos anos e filtros selecionados. Marque outros anos acima ou ajuste a Data Considerada.'
                    : 'Nenhum registro possui data correspondente neste período. Selecione outro trimestre/quadrimestre/semestre ou importe a planilha CSV atualizada.'}
                </p>
              </div>
            ) : (
              <div className="relative w-full overflow-x-auto print:overflow-visible">
                <svg
                  ref={chartSvgRef}
                  viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                  className="w-full min-w-[680px] print:min-w-0 h-auto select-none"
                  role="img"
                  aria-label={
                    analysisMode === 'anual'
                      ? `Gráfico comparativo por anos (${activeAnnualYears.join(', ')})`
                      : `Gráfico de solicitações de processos — ${activePeriod.officialTitle} de ${reportYear}`
                  }
                >
                  {/* Horizontal Gridlines & Y-Axis Labels */}
                  {ticks.map((tick) => {
                    const ratio = maxTick > 0 ? tick / maxTick : 0;
                    const y = padTop + plotHeight - ratio * plotHeight;
                    const isBaseline = tick === 0;
                    return (
                      <g key={tick}>
                        <line
                          x1={padLeft}
                          y1={y}
                          x2={svgWidth - padRight}
                          y2={y}
                          stroke={isBaseline ? '#475569' : '#E2E8F0'}
                          strokeWidth={isBaseline ? 1.5 : 1}
                        />
                        <text
                          x={padLeft - 10}
                          y={y + 4}
                          textAnchor="end"
                          className="fill-slate-600 text-[11px] font-mono"
                        >
                          {tick}
                        </text>
                      </g>
                    );
                  })}

                  {/* Grouped Bars per Category */}
                  {chartGroups.map((group, gIdx) => {
                    const slotStart = padLeft + gIdx * groupSlotWidth;
                    const slotCenter = slotStart + groupSlotWidth / 2;
                    const innerPad = Math.min(26, groupSlotWidth * 0.16);
                    const usableGroupW = Math.max(24, groupSlotWidth - innerPad * 2);
                    const numBars = Math.max(1, visibleMonths.length);
                    const barGap = numBars >= 5 ? 3 : 5;
                    const barW = Math.min(
                      26,
                      Math.max(8, (usableGroupW - barGap * (numBars - 1)) / numBars)
                    );
                    const totalBarsW = numBars * barW + (numBars - 1) * barGap;
                    const barsStartX = slotCenter - totalBarsW / 2;
                    const labelLines = CATEGORY_MULTILINE_LABELS[group.key] || [group.label];

                    return (
                      <g key={group.key}>
                        {visibleMonths.map((month, visIdx) => {
                          const origMonthIdx = activeSeriesKeys.indexOf(month);
                          const color =
                            MONTH_SERIES_COLORS[origMonthIdx % MONTH_SERIES_COLORS.length];
                          const val = group.valuesByMonth[month] || 0;
                          const ratio = maxTick > 0 ? val / maxTick : 0;
                          const barH = val > 0 ? Math.max(3, ratio * plotHeight) : 0;
                          const bx = barsStartX + visIdx * (barW + barGap);
                          const by = padTop + plotHeight - barH;
                          const monthTotal = matrix.totalsByMonth[month] || 0;
                          const prevSeriesKey =
                            origMonthIdx > 0 ? activeSeriesKeys[origMonthIdx - 1] : undefined;
                          const prevYearVal =
                            analysisMode === 'anual' && prevSeriesKey !== undefined
                              ? group.valuesByMonth[prevSeriesKey] || 0
                              : undefined;

                          return (
                            <g
                              key={month}
                              className="cursor-pointer"
                              onMouseEnter={() =>
                                setHoveredBar({
                                  groupLabel: group.label,
                                  month,
                                  value: val,
                                  monthTotal,
                                  prevYearVal,
                                  xPct: ((bx + barW / 2) / svgWidth) * 100,
                                  yPct: (by / svgHeight) * 100,
                                })
                              }
                              onMouseLeave={() => setHoveredBar(null)}
                              onClick={() => {
                                if (val > 0) {
                                  const cellKey = `${group.key}::${month}`;
                                  setDrilldownCell({
                                    key: cellKey,
                                    title:
                                      analysisMode === 'anual'
                                        ? `${group.label} · ${month}`
                                        : `${group.label} · ${MONTH_FULL_PT[month]} / ${reportYear}`,
                                  });
                                }
                              }}
                            >
                              <rect
                                x={bx}
                                y={by}
                                width={barW}
                                height={barH}
                                rx={2.5}
                                ry={2.5}
                                fill={color}
                                className="transition-opacity duration-150 hover:opacity-85"
                              />
                              {showBarValues && val > 0 && (
                                <text
                                  x={bx + barW / 2}
                                  y={Math.max(12, by - 5)}
                                  textAnchor="middle"
                                  className="fill-slate-700 text-[10px] font-bold font-mono"
                                >
                                  {val}
                                </text>
                              )}
                            </g>
                          );
                        })}

                        {/* Multi-line centered Category Label */}
                        <text
                          x={slotCenter}
                          y={padTop + plotHeight + 18}
                          textAnchor="middle"
                          className="fill-slate-700 text-[10.5px] font-semibold uppercase"
                        >
                          {labelLines.map((line, lineIdx) => (
                            <tspan
                              key={lineIdx}
                              x={slotCenter}
                              dy={lineIdx === 0 ? 0 : 13}
                            >
                              {line}
                            </tspan>
                          ))}
                        </text>
                      </g>
                    );
                  })}

                  {/* X-Axis Caption ("PROCESSO") */}
                  <text
                    x={padLeft + plotWidth / 2}
                    y={svgHeight - 8}
                    textAnchor="middle"
                    className="fill-slate-600 text-[11px] font-bold uppercase tracking-wider"
                  >
                    PROCESSO
                  </text>
                </svg>

                {/* Hover Tooltip */}
                {hoveredBar && (
                  <div
                    className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full bg-slate-900 text-white text-xs rounded-lg px-3 py-2 shadow-lg whitespace-nowrap print:hidden"
                    style={{
                      left: `${Math.min(88, Math.max(12, hoveredBar.xPct))}%`,
                      top: `${Math.max(16, hoveredBar.yPct)}%`,
                    }}
                  >
                    <p className="font-bold text-slate-100">{hoveredBar.groupLabel}</p>
                    <p className="text-slate-300 text-[11px] mt-0.5 tabular-nums">
                      {formatSeriesFullLabel(hoveredBar.month)}:{' '}
                      <strong className="text-white font-mono">{hoveredBar.value}</strong>{' '}
                      {hoveredBar.groupLabel !== 'TOTAL' && hoveredBar.monthTotal > 0 && (
                        <span>
                          ({((hoveredBar.value / hoveredBar.monthTotal) * 100).toFixed(1).replace('.', ',')}%)
                        </span>
                      )}
                    </p>
                    {analysisMode === 'anual' &&
                      hoveredBar.prevYearVal !== undefined &&
                      hoveredBar.prevYearVal > 0 && (
                        <p className="text-[10.5px] text-slate-300 mt-0.5 tabular-nums">
                          vs ano anterior:{' '}
                          <strong
                            className={
                              hoveredBar.value >= hoveredBar.prevYearVal
                                ? 'text-emerald-400 font-mono'
                                : 'text-rose-400 font-mono'
                            }
                          >
                            {hoveredBar.value >= hoveredBar.prevYearVal ? '+' : ''}
                            {(
                              ((hoveredBar.value - hoveredBar.prevYearVal) / hoveredBar.prevYearVal) *
                              100
                            )
                              .toFixed(1)
                              .replace('.', ',')}
                            %
                          </strong>
                        </p>
                      )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Drilldown Drawer: Audit exact records behind a clicked table cell or bar */}
        {drilldownCell && (
          <section className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden print:hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                <Eye className="w-4 h-4 text-red-700" />
                <span className="font-bold text-slate-800">{drilldownCell.title}</span>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums font-semibold text-slate-700">
                  {drilldownRecords.length} registro(s)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrilldownCell(null)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition-colors cursor-pointer"
                aria-label="Fechar detalhamento"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 text-slate-700 font-semibold uppercase border-b border-slate-200 sticky top-0">
                    <th className="py-2 px-3">Processo</th>
                    <th className="py-2 px-3">Requerente</th>
                    <th className="py-2 px-3">Tipo</th>
                    <th className="py-2 px-3">Entrada na SST</th>
                    <th className="py-2 px-3">Situação</th>
                    <th className="py-2 px-3">Gráfico / Doc.</th>
                    <th className="py-2 px-3 text-center">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {drilldownRecords.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatProcesso(rec.processo !== undefined ? rec.processo : rec.numero, { codigo: rec.detalhesSST?.codigo, ano: rec.anoExercicio })}
                      </td>
                      <td className="py-2 px-3 font-medium text-slate-800">
                        {rec.requerente || rec.edificacao}
                      </td>
                      <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                        {rec.tipoProcesso || rec.tipoDocumento || '—'}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {formatDateBR(rec.detalhesSST?.entradaSST || rec.dataEntrada || rec.dataExpedicao)}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-700 whitespace-nowrap">
                        {rec.status}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {rec.detalhesSST?.grafico || '—'}
                        {rec.detalhesSST?.docGerado ? ` · ${rec.detalhesSST.docGerado}` : ''}
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onEditRecord(rec)}
                          className="text-blue-700 hover:text-blue-900 font-semibold hover:underline cursor-pointer"
                        >
                          Abrir Ficha
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>

    <StatisticalPrintModal
      isOpen={isPrintModalOpen}
      onClose={() => setIsPrintModalOpen(false)}
      matrix={matrix}
      officialTitle={analysisMode === 'anual' ? 'COMPARATIVO ANUAL' : activePeriod.officialTitle}
      reportYear={
        analysisMode === 'anual'
          ? activeAnnualYears[activeAnnualYears.length - 1] || reportYear
          : reportYear
      }
      monthsSubtitle={analysisMode === 'anual' ? annualChartSubtitle : monthsSubtitle}
      hiddenMonths={activeHiddenSet}
      monthColors={MONTH_SERIES_COLORS}
      chartGroups={chartGroups}
      visibleMonths={visibleMonths}
      ticks={ticks}
      maxTick={maxTick}
      showBarValues={showBarValues}
      categoryMultilineLabels={CATEGORY_MULTILINE_LABELS}
      labels={
        analysisMode === 'anual'
          ? {
              reportTitle: 'ESTATÍSTICA COMPARATIVA POR ANOS — PROCESSOS',
              chartTitle: 'GRÁFICO COMPARATIVO POR ANOS DE SOLICITAÇÕES',
              periodSubtitle: annualOfficialTitle,
              filePrefix: 'comparativo-anual-processos',
              columnLabelFormatter: (col) => String(col),
            }
          : undefined
      }
    />
    </>
  );
};
