import React, { useMemo, useState } from 'react';
import { BuildingNotification } from '../types';
import {
  ClassificationGranularity,
  ProcessGroupBucket,
  UNCLASSIFIED_CLASSIFICATION_KEY,
  buildClassificacaoGroups,
  buildCumulativeMatrix,
  buildTipoGroups,
  exportGroupedSummaryCSV,
  resolveProcessClassification,
} from '../utils/processGrouping';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  FileDown,
  FileText,
  Filter,
  Grid3X3,
  Layers,
  ListTree,
  Loader2,
  RefreshCw,
  Search,
  Tags,
  X,
} from 'lucide-react';
import {
  buildSectionsFromBuckets,
  generateGroupingPdfReport,
} from '../utils/groupingReportPdf';

export type GroupingMode = 'tipo' | 'classificacao' | 'cumulado';
export type GroupingScope = 'tramitacao' | 'todos';
export type CumulativeDirection = 'tipo_para_cls' | 'cls_para_tipo';
export type GroupingSortMode = 'mais_processos' | 'alfabetica' | 'mais_vencidos';

interface ProcessGroupingPanelProps {
  records: BuildingNotification[];
  activeRecords: BuildingNotification[];
  renderRowsTable: (items: BuildingNotification[]) => React.ReactNode;
  isLoadingClassifications?: boolean;
  onRefreshClassifications?: () => void;
  onApplyFilters?: (patch: { tipoProcesso?: string; classificacao?: string }) => void;
  isExpanded?: boolean;
  onToggleExpanded?: () => void;
  panelId?: string;
}

const foldSearch = (val?: string) =>
  (val || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');

const sortBuckets = (
  buckets: ProcessGroupBucket[],
  sortMode: GroupingSortMode
): ProcessGroupBucket[] => {
  const list = [...buckets];
  list.sort((a, b) => {
    // Mantém "Não Classificado" sempre ao final
    if (a.key === UNCLASSIFIED_CLASSIFICATION_KEY && b.key !== UNCLASSIFIED_CLASSIFICATION_KEY) {
      return 1;
    }
    if (b.key === UNCLASSIFIED_CLASSIFICATION_KEY && a.key !== UNCLASSIFIED_CLASSIFICATION_KEY) {
      return -1;
    }
    if (sortMode === 'alfabetica') {
      return a.label.localeCompare(b.label, 'pt-BR', { numeric: true });
    }
    if (sortMode === 'mais_vencidos') {
      if (b.stats.vencidos !== a.stats.vencidos) return b.stats.vencidos - a.stats.vencidos;
      if (b.stats.alertaPrazo !== a.stats.alertaPrazo) return b.stats.alertaPrazo - a.stats.alertaPrazo;
      if (b.stats.total !== a.stats.total) return b.stats.total - a.stats.total;
      return a.label.localeCompare(b.label, 'pt-BR', { numeric: true });
    }
    if (b.stats.total !== a.stats.total) return b.stats.total - a.stats.total;
    return a.label.localeCompare(b.label, 'pt-BR', { numeric: true });
  });
  return list;
};

const matchesBucketSearch = (bucket: ProcessGroupBucket, rawQuery: string): boolean => {
  const q = foldSearch(rawQuery);
  if (!q) return true;
  const qCompact = q.replace(/[\s-]/g, '');

  const fields = [
    bucket.label,
    bucket.badge,
    bucket.groupLabel || '',
    ...bucket.rawTerms,
  ];

  for (const field of fields) {
    const f = foldSearch(field);
    if (f.includes(q)) return true;
    if (qCompact.length >= 2 && f.replace(/[\s-]/g, '').includes(qCompact)) return true;
  }

  if (bucket.subGroups && bucket.subGroups.length > 0) {
    return bucket.subGroups.some((sub) => matchesBucketSearch(sub, rawQuery));
  }
  return false;
};

const getCodeBadgeClass = (key: string, badge: string): string => {
  if (key === UNCLASSIFIED_CLASSIFICATION_KEY) {
    return 'bg-slate-100 text-slate-600 border-slate-300';
  }
  const letter = (badge.replace(/^Grupo\s+/i, '')[0] || '').toUpperCase();
  if (letter === 'F') return 'bg-purple-50 text-purple-800 border-purple-200';
  if (letter === 'G') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (letter === 'A') return 'bg-sky-50 text-sky-800 border-sky-200';
  if (letter === 'B') return 'bg-indigo-50 text-indigo-800 border-indigo-200';
  if (letter === 'C') return 'bg-teal-50 text-teal-800 border-teal-200';
  if (letter === 'H') return 'bg-rose-50 text-rose-800 border-rose-200';
  if (letter === 'I' || letter === 'J') return 'bg-orange-50 text-orange-800 border-orange-200';
  if (letter === 'L' || letter === 'M') return 'bg-red-50 text-red-800 border-red-200';
  return 'bg-slate-100 text-slate-800 border-slate-200';
};

export const ProcessGroupingPanel: React.FC<ProcessGroupingPanelProps> = React.memo(({
  records,
  activeRecords,
  renderRowsTable,
  isLoadingClassifications = false,
  onRefreshClassifications,
  onApplyFilters,
  isExpanded: controlledExpanded,
  onToggleExpanded,
  panelId = 'process-grouping-panel',
}) => {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
  const togglePanel = () => {
    if (onToggleExpanded) onToggleExpanded();
    else setInternalExpanded((prev) => !prev);
  };

  const [scope, setScope] = useState<GroupingScope>('tramitacao');
  const [mode, setMode] = useState<GroupingMode>('cumulado');
  const [granularity, setGranularity] = useState<ClassificationGranularity>('divisao');
  const [direction, setDirection] = useState<CumulativeDirection>('tipo_para_cls');
  const [showMatrix, setShowMatrix] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortMode, setSortMode] = useState<GroupingSortMode>('mais_processos');
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [showAllMatrixCols, setShowAllMatrixCols] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [generatingKey, setGeneratingKey] = useState<string | null>(null);

  const [expandedBucketKeys, setExpandedBucketKeys] = useState<Set<string>>(new Set());
  const [expandedSubKeys, setExpandedSubKeys] = useState<Set<string>>(new Set());
  const [selectedMatrixCell, setSelectedMatrixCell] = useState<{
    tipoKey: string;
    tipoLabel: string;
    clsKey: string;
    clsLabel: string;
    clsBadge: string;
  } | null>(null);

  const scopedRecords = scope === 'tramitacao' ? activeRecords : records;

  // Resumo rápido sempre visível no cabeçalho (mesmo minimizado)
  const headerSummary = useMemo(() => {
    const tipoSet = new Set<string>();
    const clsCodeSet = new Set<string>();
    let classified = 0;
    let unclassified = 0;

    for (const item of scopedRecords) {
      const t = (item.tipoProcesso || item.tipoDocumento || '').trim().toUpperCase();
      if (t) tipoSet.add(t);
      const cls = resolveProcessClassification(item);
      if (cls.hasClassification) {
        classified += 1;
        if (cls.codes.length > 0) {
          for (const c of cls.codes) clsCodeSet.add(c);
        } else {
          clsCodeSet.add(cls.exactKey);
        }
      } else {
        unclassified += 1;
      }
    }

    return {
      total: scopedRecords.length,
      tipoCount: tipoSet.size,
      clsCount: clsCodeSet.size,
      classified,
      unclassified,
    };
  }, [scopedRecords]);

  // Agrupamentos computados apenas quando o painel está aberto
  const tipoGroups = useMemo(() => {
    if (!isExpanded || mode !== 'tipo') return [];
    const built = buildTipoGroups(scopedRecords);
    return sortBuckets(
      built.filter((b) => matchesBucketSearch(b, searchTerm)),
      sortMode
    );
  }, [isExpanded, mode, scopedRecords, searchTerm, sortMode]);

  const classificacaoGroups = useMemo(() => {
    if (!isExpanded || mode !== 'classificacao') return [];
    const built = buildClassificacaoGroups(scopedRecords, granularity);
    return sortBuckets(
      built.filter((b) => matchesBucketSearch(b, searchTerm)),
      sortMode
    );
  }, [isExpanded, mode, scopedRecords, granularity, searchTerm, sortMode]);

  const cumulativeMatrix = useMemo(() => {
    if (!isExpanded || mode !== 'cumulado') return null;
    return buildCumulativeMatrix(scopedRecords, granularity);
  }, [isExpanded, mode, scopedRecords, granularity]);

  const cumulativeHierarchy = useMemo(() => {
    if (!cumulativeMatrix) return [];
    const rawParents =
      direction === 'tipo_para_cls'
        ? cumulativeMatrix.tipoToClassificacoes
        : cumulativeMatrix.classificacaoToTipos;

    const filteredParents = rawParents
      .filter((p) => matchesBucketSearch(p, searchTerm))
      .map((p) => {
        const subs = p.subGroups || [];
        const parentMatchesDirectly = !searchTerm.trim() || matchesBucketSearch({ ...p, subGroups: [] }, searchTerm);
        const filteredSubs = parentMatchesDirectly
          ? subs
          : subs.filter((s) => matchesBucketSearch(s, searchTerm));
        return {
          ...p,
          subGroups: sortBuckets(filteredSubs, sortMode),
        };
      });

    return sortBuckets(filteredParents, sortMode);
  }, [cumulativeMatrix, direction, searchTerm, sortMode]);

  const matrixTipos = useMemo(() => {
    if (!cumulativeMatrix) return [];
    return sortBuckets(
      cumulativeMatrix.tipos.filter((t) => {
        if (!searchTerm.trim()) return true;
        if (matchesBucketSearch(t, searchTerm)) return true;
        return cumulativeMatrix.classificacoes.some(
          (c) =>
            matchesBucketSearch(c, searchTerm) &&
            (cumulativeMatrix.cells.get(`${t.key}||${c.key}`)?.length || 0) > 0
        );
      }),
      sortMode
    );
  }, [cumulativeMatrix, searchTerm, sortMode]);

  const matrixClassificacoesAll = useMemo(() => {
    if (!cumulativeMatrix) return [];
    return sortBuckets(
      cumulativeMatrix.classificacoes.filter((c) => {
        if (!searchTerm.trim()) return true;
        if (matchesBucketSearch(c, searchTerm)) return true;
        return cumulativeMatrix.tipos.some(
          (t) =>
            matchesBucketSearch(t, searchTerm) &&
            (cumulativeMatrix.cells.get(`${t.key}||${c.key}`)?.length || 0) > 0
        );
      }),
      sortMode
    );
  }, [cumulativeMatrix, searchTerm, sortMode]);

  const MATRIX_COL_DEFAULT_LIMIT = 18;
  const matrixClassificacoes = showAllMatrixCols
    ? matrixClassificacoesAll
    : matrixClassificacoesAll.slice(0, MATRIX_COL_DEFAULT_LIMIT);

  const selectedMatrixRecords = useMemo(() => {
    if (!selectedMatrixCell || !cumulativeMatrix) return [];
    return (
      cumulativeMatrix.cells.get(`${selectedMatrixCell.tipoKey}||${selectedMatrixCell.clsKey}`) || []
    );
  }, [selectedMatrixCell, cumulativeMatrix]);

  const toggleBucket = (key: string) => {
    setExpandedBucketKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSub = (key: string) => {
    setExpandedSubKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const scopeLabel =
    scope === 'tramitacao' ? 'Apenas em Tramitação' : 'Todos os Filtrados';

  const handleExportFullPdf = async () => {
    if (scopedRecords.length === 0 || isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    setGeneratingKey('__FULL__');
    try {
      const activeBuckets =
        mode === 'tipo'
          ? tipoGroups
          : mode === 'classificacao'
            ? classificacaoGroups
            : cumulativeHierarchy;
      const sections = buildSectionsFromBuckets(activeBuckets, mode, direction);
      const uniqueIds = new Set<string>();
      const effectiveRecords: BuildingNotification[] = [];
      for (const s of sections) {
        for (const r of s.records) {
          if (!uniqueIds.has(r.id)) {
            uniqueIds.add(r.id);
            effectiveRecords.push(r);
          }
        }
      }
      await generateGroupingPdfReport({
        mode,
        granularity,
        scopeLabel,
        direction,
        searchTerm,
        allRecords: effectiveRecords.length > 0 ? effectiveRecords : scopedRecords,
        sections,
        matrix: mode === 'cumulado' ? cumulativeMatrix : null,
      });
    } finally {
      setIsGeneratingPdf(false);
      setGeneratingKey(null);
    }
  };

  const handleExportCategoryPdf = async (params: {
    key: string;
    title: string;
    badge?: string;
    subtitle?: string;
    records: BuildingNotification[];
    fileSlug?: string;
  }) => {
    if (params.records.length === 0 || isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    setGeneratingKey(params.key);
    try {
      await generateGroupingPdfReport({
        mode,
        granularity,
        scopeLabel,
        direction,
        searchTerm,
        allRecords: params.records,
        sections: [
          {
            title: params.title,
            badge: params.badge,
            subtitle: params.subtitle,
            records: params.records,
          },
        ],
        singleCategoryTitle: params.badge
          ? `${params.badge} - ${params.title}`
          : params.title,
        singleCategorySubtitle: `Escopo: ${scopeLabel}  |  ${params.records.length} processo(s)`,
        fileSlug: params.fileSlug || params.badge || params.title,
      });
    } finally {
      setIsGeneratingPdf(false);
      setGeneratingKey(null);
    }
  };

  const renderStatsBadges = (stats: ProcessGroupBucket['stats']) => (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
      <span className="px-2 py-0.5 rounded bg-slate-900 text-white">
        {stats.total} {stats.total === 1 ? 'proc.' : 'proc.'}
      </span>
      {stats.vencidos > 0 && (
        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
          <AlertTriangle className="w-3 h-3" />
          {stats.vencidos} venc.
        </span>
      )}
      {stats.alertaPrazo > 0 && (
        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200">
          <Clock className="w-3 h-3" />
          {stats.alertaPrazo} ≤5d
        </span>
      )}
      {stats.noPrazo > 0 && (
        <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
          {stats.noPrazo} prazo
        </span>
      )}
      {scope === 'todos' && stats.prontos > 0 && (
        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
          {stats.prontos} pronto
        </span>
      )}
      {scope === 'todos' && stats.arquivados > 0 && (
        <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">
          {stats.arquivados} arq.
        </span>
      )}
    </div>
  );

  const visibleList =
    mode === 'tipo'
      ? tipoGroups.slice(0, visibleLimit)
      : mode === 'classificacao'
        ? classificacaoGroups.slice(0, visibleLimit)
        : cumulativeHierarchy.slice(0, visibleLimit);

  const totalListCount =
    mode === 'tipo'
      ? tipoGroups.length
      : mode === 'classificacao'
        ? classificacaoGroups.length
        : cumulativeHierarchy.length;

  return (
    <section
      id={panelId}
      aria-label="Agrupamento por Tipo de Processo e Classificação da Solicitação (COSCIP)"
      className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden"
    >
      {/* Header do Painel Expansível */}
      <button
        type="button"
        onClick={togglePanel}
        aria-expanded={isExpanded}
        className="w-full px-4 py-3.5 bg-slate-50/90 hover:bg-slate-100/75 transition-colors flex flex-wrap items-center justify-between gap-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/30"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-200/90 text-teal-800 flex items-center justify-center shrink-0">
            <Tags className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs sm:text-sm font-bold text-slate-800">
                Agrupamento por Tipo &amp; Classificação (COSCIP)
              </h2>
              <span className="text-slate-400 text-xs" aria-hidden="true">·</span>
              <span className="text-xs font-semibold text-teal-800 tabular-nums">
                {headerSummary.tipoCount} {headerSummary.tipoCount === 1 ? 'tipo' : 'tipos'}
              </span>
              <span className="text-slate-300 text-xs" aria-hidden="true">·</span>
              <span className="text-xs font-semibold text-slate-700 tabular-nums">
                {headerSummary.clsCount}{' '}
                {headerSummary.clsCount === 1 ? 'classificação' : 'classificações'}
              </span>
              <span className="text-slate-300 text-xs" aria-hidden="true">·</span>
              <span className="text-[11px] font-medium text-emerald-700 tabular-nums">
                {headerSummary.classified} classificados
              </span>
              {headerSummary.unclassified > 0 && (
                <span className="text-[11px] font-medium text-amber-700 tabular-nums">
                  ({headerSummary.unclassified} sem classificação)
                </span>
              )}
              {isLoadingClassifications && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Lendo dossiês DGST...
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Visão não cumulada (por Tipo ou por Classificação: F-7, F-11, G-3, A-1–A-5...) e cumulada (Matriz Tipo × Classificação) · Escopo atual:{' '}
              {scope === 'tramitacao' ? 'Apenas em tramitação' : 'Todos os filtrados'} ({headerSummary.total})
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium text-slate-600 whitespace-nowrap shrink-0">
          <span>{isExpanded ? 'Minimizar' : 'Expandir'}</span>
          {isExpanded ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>
      </button>

      {isExpanded && (
        <div className="border-t border-slate-200">
          {/* Barra de Controle Principal */}
          <div className="px-4 py-3 bg-white border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Seletor de Modo: Não Cumulado vs Cumulado */}
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMode('tipo');
                    setVisibleLimit(40);
                    setSelectedMatrixCell(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    mode === 'tipo'
                      ? 'bg-teal-700 text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-white/70'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Por Tipo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('classificacao');
                    setVisibleLimit(40);
                    setSelectedMatrixCell(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    mode === 'classificacao'
                      ? 'bg-teal-700 text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-white/70'
                  }`}
                >
                  <Tags className="w-3.5 h-3.5" />
                  <span>Por Classificação</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('cumulado');
                    setVisibleLimit(40);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    mode === 'cumulado'
                      ? 'bg-teal-700 text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-white/70'
                  }`}
                >
                  <Grid3X3 className="w-3.5 h-3.5" />
                  <span>Cumulado (Tipo × Classificação)</span>
                </button>
              </div>

              {/* Escopo + Exportar */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setScope('tramitacao');
                      setSelectedMatrixCell(null);
                    }}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                      scope === 'tramitacao'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Em Tramitação ({activeRecords.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScope('todos');
                      setSelectedMatrixCell(null);
                    }}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                      scope === 'todos'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Todos Filtrados ({records.length})
                  </button>
                </div>

                {onRefreshClassifications && (
                  <button
                    type="button"
                    onClick={onRefreshClassifications}
                    disabled={isLoadingClassifications}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                    title="Reler classificações COSCIP e finalidades diretamente do banco de dados"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingClassifications ? 'animate-spin' : ''}`} />
                    <span>Atualizar</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleExportFullPdf()}
                  disabled={scopedRecords.length === 0 || isGeneratingPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 border border-red-800 rounded-lg shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                  title="Extrair relatório em PDF exatamente conforme o agrupamento, escopo e filtros atuais"
                >
                  {generatingKey === '__FULL__' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>{generatingKey === '__FULL__' ? 'Gerando PDF...' : 'Extrair Relatório (PDF)'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => exportGroupedSummaryCSV(mode, granularity, scopedRecords)}
                  disabled={scopedRecords.length === 0}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                  title="Baixar planilha resumo do agrupamento atual"
                >
                  <FileDown className="w-3.5 h-3.5 text-teal-700" />
                  <span>Exportar CSV</span>
                </button>
              </div>
            </div>

            {/* Controles Secundários: Busca, Granularidade, Direção Cumulada, Ordenação */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setVisibleLimit(40);
                  }}
                  placeholder="Buscar tipo ou código/termo (ex: F-7, f11, G3, parque, A-2, Modificação)..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="Limpar busca de agrupamento"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {(mode === 'classificacao' || mode === 'cumulado') && (
                <select
                  value={granularity}
                  onChange={(e) => {
                    setGranularity(e.target.value as ClassificationGranularity);
                    setSelectedMatrixCell(null);
                    setVisibleLimit(40);
                  }}
                  aria-label="Nível de detalhe da classificação"
                  className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                >
                  <option value="divisao">Nível: Divisão (F-7, F-11, G-3, A-2...)</option>
                  <option value="grupo">Nível: Grupo COSCIP (A, F, G...)</option>
                  <option value="texto_exato">Nível: Texto Exato (DGST)</option>
                </select>
              )}

              {mode === 'cumulado' && (
                <>
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as CumulativeDirection)}
                    aria-label="Direção da hierarquia cumulada"
                    className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                  >
                    <option value="tipo_para_cls">Hierarquia: Tipo → Classificação</option>
                    <option value="cls_para_tipo">Hierarquia: Classificação → Tipo</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowMatrix((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      showMatrix
                        ? 'bg-teal-50 text-teal-900 border-teal-300'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Grid3X3 className="w-3.5 h-3.5" />
                    <span>{showMatrix ? 'Ocultar Matriz' : 'Mostrar Matriz'}</span>
                  </button>
                </>
              )}

              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as GroupingSortMode)}
                aria-label="Ordenar grupos"
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
              >
                <option value="mais_processos">Ordenar: Mais processos</option>
                <option value="alfabetica">Ordenar: Código / Alfabética</option>
                <option value="mais_vencidos">Ordenar: Mais vencidos</option>
              </select>
            </div>
          </div>

          {/* Nota discreta quando há registros sem classificação */}
          {headerSummary.unclassified > 0 && (mode === 'classificacao' || mode === 'cumulado') && (
            <div className="px-4 py-2 bg-amber-50/70 border-b border-amber-200/70 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{headerSummary.unclassified}</strong> processo(s) neste escopo ainda não possuem finalidade/classificação COSCIP preenchida (nem no dossiê DGST nem na edição manual). Eles ficam agrupados em <strong>Não Classificado</strong>.
              </span>
              {onApplyFilters && (
                <button
                  type="button"
                  onClick={() => onApplyFilters({ classificacao: UNCLASSIFIED_CLASSIFICATION_KEY })}
                  className="font-semibold text-amber-900 underline hover:text-amber-700 cursor-pointer whitespace-nowrap"
                >
                  Filtrar não classificados
                </button>
              )}
            </div>
          )}

          {scopedRecords.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-slate-500">
              Nenhum processo disponível neste escopo para agrupar.
            </div>
          ) : (
            <div className="p-4 space-y-4 bg-slate-50/40">
              {/* Matriz Cruzada Interativa (Modo Cumulado) */}
              {mode === 'cumulado' && showMatrix && cumulativeMatrix && matrixTipos.length > 0 && matrixClassificacoes.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                  <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Grid3X3 className="w-4 h-4 text-teal-700" />
                      <span className="text-xs font-bold text-slate-800">
                        Matriz Cruzada Cumulada · Tipo × Classificação
                      </span>
                      <span className="text-[11px] text-slate-500">
                        (clique em qualquer número para abrir os processos)
                      </span>
                    </div>
                    {matrixClassificacoesAll.length > MATRIX_COL_DEFAULT_LIMIT && (
                      <button
                        type="button"
                        onClick={() => setShowAllMatrixCols((prev) => !prev)}
                        className="text-[11px] font-semibold text-teal-800 hover:underline cursor-pointer"
                      >
                        {showAllMatrixCols
                          ? `Mostrar top ${MATRIX_COL_DEFAULT_LIMIT} colunas`
                          : `Ver todas as ${matrixClassificacoesAll.length} colunas`}
                      </button>
                    )}
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100/80 border-b border-slate-200">
                          <th className="sticky left-0 z-10 bg-slate-100 px-3 py-2 text-left font-bold text-slate-700 border-r border-slate-200 min-w-[200px]">
                            Tipo de Processo
                          </th>
                          {matrixClassificacoes.map((cls) => (
                            <th
                              key={cls.key}
                              title={cls.label}
                              className="px-2 py-2 text-center font-bold text-slate-700 border-r border-slate-200/70 min-w-[68px] whitespace-nowrap"
                            >
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded border text-[10.5px] ${getCodeBadgeClass(
                                  cls.key,
                                  cls.badge
                                )}`}
                              >
                                {cls.badge}
                              </span>
                            </th>
                          ))}
                          <th className="px-3 py-2 text-center font-bold text-slate-900 bg-slate-200/60 min-w-[68px]">
                            Total
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {matrixTipos.map((tipo) => (
                          <tr key={tipo.key} className="hover:bg-slate-50/70">
                            <td className="sticky left-0 z-10 bg-white px-3 py-2 font-semibold text-slate-800 border-r border-slate-200">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate max-w-[210px]" title={tipo.label}>
                                  {tipo.label}
                                </span>
                                {onApplyFilters && (
                                  <button
                                    type="button"
                                    onClick={() => onApplyFilters({ tipoProcesso: tipo.key, classificacao: '' })}
                                    title={`Filtrar apenas ${tipo.label}`}
                                    className="text-slate-400 hover:text-teal-700 cursor-pointer shrink-0"
                                  >
                                    <Filter className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                            {matrixClassificacoes.map((cls) => {
                              const cellList = cumulativeMatrix.cells.get(`${tipo.key}||${cls.key}`) || [];
                              const count = cellList.length;
                              const isSelected =
                                selectedMatrixCell?.tipoKey === tipo.key &&
                                selectedMatrixCell?.clsKey === cls.key;
                              return (
                                <td
                                  key={`${tipo.key}-${cls.key}`}
                                  className="px-1.5 py-1.5 text-center border-r border-slate-100"
                                >
                                  {count > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelectedMatrixCell(
                                          isSelected
                                            ? null
                                            : {
                                                tipoKey: tipo.key,
                                                tipoLabel: tipo.label,
                                                clsKey: cls.key,
                                                clsLabel: cls.label,
                                                clsBadge: cls.badge,
                                              }
                                        )
                                      }
                                      title={`${tipo.label} + ${cls.label}: ${count} processo(s)`}
                                      className={`w-full min-w-[40px] py-1 rounded font-bold tabular-nums transition-all cursor-pointer border ${
                                        isSelected
                                          ? 'bg-teal-700 text-white border-teal-800 shadow-xs ring-2 ring-teal-500/30'
                                          : 'bg-teal-50 text-teal-900 border-teal-200/80 hover:bg-teal-100 hover:border-teal-400'
                                      }`}
                                    >
                                      {count}
                                    </button>
                                  ) : (
                                    <span className="text-slate-300 select-none">·</span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="px-3 py-2 text-center font-bold text-slate-900 bg-slate-50 tabular-nums">
                              {tipo.stats.total}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Processos da célula selecionada na matriz */}
                  {selectedMatrixCell && (
                    <div className="border-t-2 border-teal-600 bg-teal-50/30">
                      <div className="px-4 py-2.5 bg-teal-50 border-b border-teal-200 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-teal-950">Cruzamento selecionado:</span>
                          <span className="px-2 py-0.5 rounded bg-white border border-teal-300 font-semibold text-slate-900">
                            {selectedMatrixCell.tipoLabel}
                          </span>
                          <span className="text-teal-700 font-bold">×</span>
                          <span className="px-2 py-0.5 rounded bg-white border border-teal-300 font-semibold text-slate-900">
                            {selectedMatrixCell.clsBadge} — {selectedMatrixCell.clsLabel}
                          </span>
                          <span className="font-bold text-teal-900 tabular-nums">
                            ({selectedMatrixRecords.length} processo{selectedMatrixRecords.length === 1 ? '' : 's'})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void handleExportCategoryPdf({
                                key: `cell:${selectedMatrixCell.tipoKey}||${selectedMatrixCell.clsKey}`,
                                title: `${selectedMatrixCell.tipoLabel} x ${selectedMatrixCell.clsLabel}`,
                                badge: selectedMatrixCell.clsBadge,
                                records: selectedMatrixRecords,
                                fileSlug: `${selectedMatrixCell.tipoLabel}-${selectedMatrixCell.clsBadge}`,
                              })
                            }
                            disabled={isGeneratingPdf || selectedMatrixRecords.length === 0}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer disabled:opacity-50"
                            title="Extrair PDF apenas deste cruzamento Tipo x Classificação"
                          >
                            {generatingKey === `cell:${selectedMatrixCell.tipoKey}||${selectedMatrixCell.clsKey}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <FileText className="w-3 h-3" />
                            )}
                            <span>PDF</span>
                          </button>
                          {onApplyFilters && (
                            <button
                              type="button"
                              onClick={() =>
                                onApplyFilters({
                                  tipoProcesso: selectedMatrixCell.tipoKey,
                                  classificacao: selectedMatrixCell.clsKey,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                            >
                              <Filter className="w-3 h-3" />
                              <span>Aplicar aos Filtros</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedMatrixCell(null)}
                            className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                            aria-label="Fechar seleção da matriz"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="overflow-x-auto bg-white">
                        {renderRowsTable(selectedMatrixRecords)}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Lista Expansível (Não Cumulada ou Hierárquica Cumulada) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-1">
                  <span className="inline-flex items-center gap-1.5">
                    <ListTree className="w-3.5 h-3.5 text-slate-400" />
                    {mode === 'tipo' && (
                      <>Agrupamento não cumulado por <strong>Tipo</strong> ({tipoGroups.length} grupo(s)) — clique para expandir os processos</>
                    )}
                    {mode === 'classificacao' && (
                      <>Agrupamento não cumulado por <strong>Classificação</strong> ({classificacaoGroups.length} grupo(s)) — clique para expandir os processos</>
                    )}
                    {mode === 'cumulado' && (
                      <>
                        Hierarquia cumulada{' '}
                        <strong>
                          {direction === 'tipo_para_cls' ? 'Tipo → Classificação' : 'Classificação → Tipo'}
                        </strong>{' '}
                        ({cumulativeHierarchy.length} grupo(s))
                      </>
                    )}
                  </span>
                </div>

                {visibleList.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-lg py-8 px-4 text-center text-xs text-slate-500">
                    Nenhum grupo corresponde à busca &quot;{searchTerm}&quot;.
                  </div>
                ) : (
                  visibleList.map((bucket) => {
                    const isBucketOpen = expandedBucketKeys.has(bucket.key);
                    const isTipoBucket = mode === 'tipo' || (mode === 'cumulado' && direction === 'tipo_para_cls');

                    return (
                      <div
                        key={bucket.key}
                        className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs"
                      >
                        <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50/80 transition-colors">
                          <button
                            type="button"
                            onClick={() => toggleBucket(bucket.key)}
                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {isBucketOpen ? (
                              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            {!isTipoBucket && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded border shrink-0 ${getCodeBadgeClass(
                                  bucket.key,
                                  bucket.badge
                                )}`}
                              >
                                {bucket.badge}
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                                {bucket.label}
                              </div>
                              {!isTipoBucket && bucket.rawTerms.length > 0 && (
                                <div className="text-[11px] text-slate-500 truncate max-w-2xl" title={bucket.rawTerms.join(' | ')}>
                                  {bucket.groupLabel && bucket.key.startsWith('code:') ? `${bucket.groupLabel} · ` : ''}
                                  Vocabulário: {bucket.rawTerms.slice(0, 3).join(' · ')}
                                  {bucket.rawTerms.length > 3 ? ` (+${bucket.rawTerms.length - 3})` : ''}
                                </div>
                              )}
                              {mode === 'cumulado' && bucket.subGroups && (
                                <div className="text-[11px] text-slate-500">
                                  {bucket.subGroups.length}{' '}
                                  {direction === 'tipo_para_cls' ? 'classificação(ões)' : 'tipo(s)'} neste grupo
                                </div>
                              )}
                            </div>
                          </button>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {renderStatsBadges(bucket.stats)}
                            <button
                              type="button"
                              onClick={() =>
                                void handleExportCategoryPdf({
                                  key: `bucket:${bucket.key}`,
                                  title: bucket.label,
                                  badge: !isTipoBucket ? bucket.badge : undefined,
                                  subtitle:
                                    !isTipoBucket && bucket.rawTerms.length > 0
                                      ? `Vocabulário: ${bucket.rawTerms.slice(0, 4).join(', ')}`
                                      : undefined,
                                  records: bucket.records,
                                  fileSlug: !isTipoBucket ? bucket.badge : bucket.label,
                                })
                              }
                              disabled={isGeneratingPdf || bucket.records.length === 0}
                              title="Extrair relatório em PDF apenas desta categoria"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {generatingKey === `bucket:${bucket.key}` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <FileText className="w-3 h-3" />
                              )}
                              <span className="hidden sm:inline">PDF</span>
                            </button>
                            {onApplyFilters && (
                              <button
                                type="button"
                                onClick={() =>
                                  isTipoBucket
                                    ? onApplyFilters({ tipoProcesso: bucket.key, classificacao: '' })
                                    : onApplyFilters({ tipoProcesso: '', classificacao: bucket.key })
                                }
                                title="Aplicar este grupo aos filtros da listagem principal"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md cursor-pointer transition-colors"
                              >
                                <Filter className="w-3 h-3" />
                                <span className="hidden sm:inline">Filtrar</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {isBucketOpen && (
                          <div className="border-t border-slate-200">
                            {mode === 'cumulado' && bucket.subGroups ? (
                              <div className="divide-y divide-slate-100 bg-slate-50/40 pl-4 sm:pl-6">
                                {bucket.subGroups.map((sub) => {
                                  const subKey = `${bucket.key}||${sub.key}`;
                                  const isSubOpen = expandedSubKeys.has(subKey);
                                  const subIsTipo = direction === 'cls_para_tipo';

                                  return (
                                    <div key={subKey}>
                                      <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 hover:bg-white/90 transition-colors">
                                        <button
                                          type="button"
                                          onClick={() => toggleSub(subKey)}
                                          className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                                        >
                                          {isSubOpen ? (
                                            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                          )}
                                          {!subIsTipo && (
                                            <span
                                              className={`inline-flex items-center px-1.5 py-0.5 text-[10.5px] font-bold rounded border shrink-0 ${getCodeBadgeClass(
                                                sub.key,
                                                sub.badge
                                              )}`}
                                            >
                                              {sub.badge}
                                            </span>
                                          )}
                                          <div className="min-w-0">
                                            <div className="text-xs font-semibold text-slate-800 truncate">
                                              {sub.label}
                                            </div>
                                            {!subIsTipo && sub.rawTerms.length > 0 && (
                                              <div
                                                className="text-[10.5px] text-slate-500 truncate max-w-xl"
                                                title={sub.rawTerms.join(' | ')}
                                              >
                                                {sub.rawTerms.slice(0, 2).join(' · ')}
                                                {sub.rawTerms.length > 2 ? ` (+${sub.rawTerms.length - 2})` : ''}
                                              </div>
                                            )}
                                          </div>
                                        </button>

                                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                                          {renderStatsBadges(sub.stats)}
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleExportCategoryPdf({
                                                key: `sub:${subKey}`,
                                                title:
                                                  direction === 'tipo_para_cls'
                                                    ? `${bucket.label} x ${sub.label}`
                                                    : `${sub.label} x ${bucket.label}`,
                                                badge: !subIsTipo ? sub.badge : bucket.badge,
                                                records: sub.records,
                                                fileSlug: `${bucket.label}-${sub.badge}`,
                                              })
                                            }
                                            disabled={isGeneratingPdf || sub.records.length === 0}
                                            title="Extrair PDF apenas deste cruzamento Tipo x Classificação"
                                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded cursor-pointer disabled:opacity-50"
                                          >
                                            {generatingKey === `sub:${subKey}` ? (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : (
                                              <FileText className="w-3 h-3" />
                                            )}
                                            <span className="hidden sm:inline">PDF</span>
                                          </button>
                                          {onApplyFilters && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                direction === 'tipo_para_cls'
                                                  ? onApplyFilters({
                                                      tipoProcesso: bucket.key,
                                                      classificacao: sub.key,
                                                    })
                                                  : onApplyFilters({
                                                      tipoProcesso: sub.key,
                                                      classificacao: bucket.key,
                                                    })
                                              }
                                              title="Aplicar ambos (Tipo + Classificação) aos filtros"
                                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-teal-800 bg-white hover:bg-teal-50 border border-teal-200 rounded cursor-pointer"
                                            >
                                              <Filter className="w-3 h-3" />
                                              <span className="hidden sm:inline">Filtrar ambos</span>
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      {isSubOpen && (
                                        <div className="bg-white border-t border-slate-200 overflow-x-auto">
                                          {renderRowsTable(sub.records)}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="overflow-x-auto bg-white">
                                {renderRowsTable(bucket.records)}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {totalListCount > visibleLimit && (
                  <div className="flex items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((prev) => prev + 40)}
                      className="px-4 py-1.5 text-xs font-semibold text-teal-800 bg-white hover:bg-teal-50 border border-teal-200 rounded-lg shadow-2xs transition-colors cursor-pointer"
                    >
                      Mostrar mais 40 (restam {totalListCount - visibleLimit})
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleLimit(totalListCount)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                    >
                      Mostrar todos ({totalListCount})
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
});

ProcessGroupingPanel.displayName = 'ProcessGroupingPanel';
