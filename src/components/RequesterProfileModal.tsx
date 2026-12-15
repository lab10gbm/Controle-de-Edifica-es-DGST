import React, { useMemo, useState } from 'react';
import { BuildingNotification } from '../types';
import {
  calcularPrazoProcesso,
  exportToCSV,
  formatDateBR,
  formatProcessoNumeroAno,
  resolveProcessStatusDisplay,
} from '../utils/helpers';
import { buildProcessLinkIndex, getRecordYearAndNumber } from '../utils/processLinks';
import {
  normalizeRequesterName,
  RequesterGroup,
} from '../utils/requesterGrouping';
import { NotificationRow } from './NotificationRow';
import {
  AlertTriangle,
  Archive,
  Building2,
  Calendar,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderGit2,
  GitBranch,
  Globe,
  Layers,
  Mail,
  MapPin,
  Maximize2,
  Minimize2,
  Phone,
  Search,
  UserCheck,
  X,
} from 'lucide-react';

interface RequesterProfileModalProps {
  group: RequesterGroup | null;
  allGroups: RequesterGroup[];
  allNotifications: BuildingNotification[];
  onClose: () => void;
  onSelectGroup: (group: RequesterGroup) => void;
  onEdit: (notification: BuildingNotification) => void;
  onDelete?: (notification: BuildingNotification) => void;
  onAddQuickNote: (id: string, noteText: string, author: string) => void;
  onPrintSingle: (notification: BuildingNotification) => void;
  onUpdateLocalizacao?: (id: string, newLoc: string) => void;
  onUpdateNotification?: (notification: BuildingNotification) => void;
  onLocateInMainTable?: (target: BuildingNotification) => void;
}

type ModalTab = 'processos' | 'projetos' | 'ficha';
type StatusScopeFilter =
  | 'todos'
  | 'tramitacao'
  | 'vencidos'
  | 'prontos'
  | 'arquivados'
  | 'indeferidos'
  | 'deferidos';

const normalizeLoc = (loc?: string) =>
  (loc || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');

const isArchiveLoc = (loc?: string) => {
  const val = normalizeLoc(loc);
  return (
    val === 'INTERNET' ||
    val === 'ENTREGUE NET' ||
    val === 'PASTA INTERNET' ||
    val === 'PRANCHETA' ||
    val === 'CX AUTORIZACOES' ||
    val === 'CX DE AUTORIZACOES' ||
    val === 'CAIXA AUTORIZACOES' ||
    val === 'CAIXA DE AUTORIZACOES'
  );
};

export const RequesterProfileModal: React.FC<RequesterProfileModalProps> = ({
  group,
  allGroups,
  allNotifications,
  onClose,
  onSelectGroup,
  onEdit,
  onDelete,
  onAddQuickNote,
  onPrintSingle,
  onUpdateLocalizacao,
  onUpdateNotification,
  onLocateInMainTable,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('processos');
  const [searchTerm, setSearchTerm] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('TODOS');
  const [statusScope, setStatusScope] = useState<StatusScopeFilter>('todos');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [copiedDoc, setCopiedDoc] = useState(false);

  const linkIndex = useMemo(
    () =>
      buildProcessLinkIndex(
        allNotifications.length > 0 ? allNotifications : group?.records || []
      ),
    [allNotifications, group]
  );

  // Filiais / outras inscrições com a mesma raiz de CNPJ (8 primeiros dígitos)
  const relatedBranchGroups = useMemo(() => {
    if (!group || !group.cnpjRoot || group.docType !== 'CNPJ') return [];
    return allGroups.filter(
      (g) => g.key !== group.key && g.docType === 'CNPJ' && g.cnpjRoot === group.cnpjRoot
    );
  }, [allGroups, group]);

  const filteredRecords = useMemo(() => {
    if (!group) return [];
    const term = searchTerm.trim().toLowerCase();

    return group.records.filter((rec) => {
      const meta = getRecordYearAndNumber(rec);
      if (yearFilter !== 'TODOS' && meta.ano !== yearFilter) return false;

      const loc = normalizeLoc(rec.detalhesSST?.localizacao);
      const prazo = calcularPrazoProcesso(rec);
      const st = resolveProcessStatusDisplay(rec);
      const mainUpper = String(st.mainStatus || '').toUpperCase();

      if (statusScope === 'tramitacao' && (loc === 'PRONTO' || isArchiveLoc(loc))) {
        return false;
      }
      if (
        statusScope === 'vencidos' &&
        (loc === 'PRONTO' || isArchiveLoc(loc) || prazo.hasDataPronto || prazo.isConcluido || !prazo.isVencido)
      ) {
        return false;
      }
      if (statusScope === 'prontos' && loc !== 'PRONTO') return false;
      if (statusScope === 'arquivados' && !isArchiveLoc(loc)) return false;
      if (statusScope === 'indeferidos' && !mainUpper.includes('INDEFERID')) return false;
      if (
        statusScope === 'deferidos' &&
        !(
          mainUpper.includes('DEFERID') ||
          mainUpper.includes('APROVAD') ||
          mainUpper.includes('ENTREGU') ||
          mainUpper.includes('PRONTO')
        )
      ) {
        return false;
      }

      if (term) {
        const procFmt = meta.formatted.toLowerCase();
        const edif = (rec.edificacao || '').toLowerCase();
        const req = (rec.requerente || '').toLowerCase();
        const docGerado = (rec.detalhesSST?.docGerado || '').toLowerCase();
        const tipo = (rec.tipoProcesso || rec.tipoDocumento || '').toLowerCase();
        const end = `${rec.endereco?.logradouro || ''} ${rec.endereco?.bairro || ''} ${rec.endereco?.municipio || ''}`.toLowerCase();
        const daem = (rec.dadosDgst?.daem || '').toLowerCase();
        const bilhetes = (rec.detalhesSST?.outrosBilhetes || '').toLowerCase();

        if (
          !procFmt.includes(term) &&
          !String(rec.numero).includes(term) &&
          !edif.includes(term) &&
          !req.includes(term) &&
          !docGerado.includes(term) &&
          !tipo.includes(term) &&
          !end.includes(term) &&
          !daem.includes(term) &&
          !bilhetes.includes(term)
        ) {
          return false;
        }
      }

      return true;
    });
  }, [group, searchTerm, yearFilter, statusScope]);

  // Agrupamento interno por Projeto / Edificação / Cadeia de Processos
  const projectClusters = useMemo(() => {
    if (!group) return [];

    interface ProjectCluster {
      id: string;
      title: string;
      subtitle: string;
      records: BuildingNotification[];
      hasLinkedChain: boolean;
      hasActive: boolean;
      hasVencido: boolean;
    }

    const visited = new Set<string>();
    const groupRecordIds = new Set(group.records.map((r) => r.id));
    const clusters: ProjectCluster[] = [];

    // 1. Primeiro agrupa cadeias conectadas (processoAntigo <-> processoSeguinte) que tenham registros deste requerente
    for (const rec of group.records) {
      if (visited.has(rec.id)) continue;
      const info = linkIndex.get(rec.id);
      if (info && info.chain.length > 1) {
        const chainMembers = info.chain.filter((c) => groupRecordIds.has(c.id));
        if (chainMembers.length > 1) {
          chainMembers.forEach((m) => visited.add(m.id));
          const sortedChain = [...chainMembers].sort((a, b) => {
            const ma = getRecordYearAndNumber(a);
            const mb = getRecordYearAndNumber(b);
            if (ma.ano !== mb.ano) return ma.ano.localeCompare(mb.ano);
            return ma.numero - mb.numero;
          });
          const mainEdif =
            sortedChain.find((m) => (m.edificacao || '').trim())?.edificacao ||
            group.displayName;
          const endSample = sortedChain.find(
            (m) =>
              m.endereco?.logradouro &&
              !/^endere[cç]o registrado/i.test(m.endereco.logradouro)
          );
          const sub = endSample
            ? `${endSample.endereco.logradouro}${endSample.endereco.bairro ? ` · ${endSample.endereco.bairro}` : ''}`
            : sortedChain[0]?.endereco?.municipio || sortedChain[0]?.origem || '';

          clusters.push({
            id: `chain-${sortedChain[0].id}`,
            title: mainEdif,
            subtitle: sub,
            records: sortedChain,
            hasLinkedChain: true,
            hasActive: sortedChain.some(
              (r) => !isArchiveLoc(r.detalhesSST?.localizacao) && normalizeLoc(r.detalhesSST?.localizacao) !== 'PRONTO'
            ),
            hasVencido: sortedChain.some((r) => {
              const p = calcularPrazoProcesso(r);
              return !isArchiveLoc(r.detalhesSST?.localizacao) && !p.hasDataPronto && !p.isConcluido && p.isVencido;
            }),
          });
        }
      }
    }

    // 2. Agrupa os restantes por nome de Edificação / Projeto normalizado
    const byBuilding = new Map<string, BuildingNotification[]>();
    for (const rec of group.records) {
      if (visited.has(rec.id)) continue;
      const bKey =
        normalizeRequesterName(rec.edificacao || rec.requerente) || `UNIDADE-${rec.id}`;
      const list = byBuilding.get(bKey) || [];
      list.push(rec);
      byBuilding.set(bKey, list);
    }

    byBuilding.forEach((recs, bKey) => {
      const sorted = [...recs].sort((a, b) => {
        const ma = getRecordYearAndNumber(a);
        const mb = getRecordYearAndNumber(b);
        if (ma.ano !== mb.ano) return mb.ano.localeCompare(ma.ano);
        return mb.numero - ma.numero;
      });
      const first = sorted[0];
      const endSample = sorted.find(
        (m) =>
          m.endereco?.logradouro &&
          !/^endere[cç]o registrado/i.test(m.endereco.logradouro)
      );
      const sub = endSample
        ? `${endSample.endereco.logradouro}${endSample.endereco.bairro ? ` · ${endSample.endereco.bairro}` : ''}`
        : first?.endereco?.municipio || first?.origem || '';

      clusters.push({
        id: `edif-${bKey}`,
        title: first?.edificacao || first?.requerente || 'Processo Individual',
        subtitle: sub,
        records: sorted,
        hasLinkedChain: false,
        hasActive: sorted.some(
          (r) => !isArchiveLoc(r.detalhesSST?.localizacao) && normalizeLoc(r.detalhesSST?.localizacao) !== 'PRONTO'
        ),
        hasVencido: sorted.some((r) => {
          const p = calcularPrazoProcesso(r);
          return !isArchiveLoc(r.detalhesSST?.localizacao) && !p.hasDataPronto && !p.isConcluido && p.isVencido;
        }),
      });
    });

    clusters.sort((a, b) => {
      if (a.hasLinkedChain !== b.hasLinkedChain) return a.hasLinkedChain ? -1 : 1;
      if (b.records.length !== a.records.length) return b.records.length - a.records.length;
      return a.title.localeCompare(b.title, 'pt-BR');
    });

    return clusters;
  }, [group, linkIndex]);

  // Documentos gerados individuais deste requerente
  const issuedDocumentsList = useMemo(() => {
    if (!group) return [];
    return group.records
      .filter((r) => {
        const doc = (r.detalhesSST?.docGerado || '').trim();
        return doc && doc !== '-' && doc !== '- - - -';
      })
      .map((r) => ({
        record: r,
        proc: formatProcessoNumeroAno(r.processo ?? r.numero, {
          ano: r.anoExercicio,
          dataRef: r.dataEntrada || r.dataExpedicao,
        }),
        docGerado: (r.detalhesSST?.docGerado || '').trim(),
        tipo: r.tipoProcesso || r.tipoDocumento || '-',
        dataPronto: r.detalhesSST?.dataPronto ? formatDateBR(r.detalhesSST.dataPronto) : '-',
        localizacao: r.detalhesSST?.localizacao || 'PROTOCOLO',
      }));
  }, [group]);

  if (!group) return null;

  const handleToggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredExpanded =
    filteredRecords.length > 0 && filteredRecords.every((r) => expandedIds.has(r.id));

  const handleToggleExpandAllFiltered = () => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredExpanded) {
        filteredRecords.forEach((r) => next.delete(r.id));
      } else {
        filteredRecords.forEach((r) => next.add(r.id));
      }
      return next;
    });
  };

  const handleFocusProcessInsideModal = (target: BuildingNotification) => {
    const inCurrentGroup = group.records.some((r) => r.id === target.id);
    if (!inCurrentGroup) {
      // Se o processo vinculado pertencer a outro CNPJ/requerente, localiza na listagem principal
      onClose();
      onLocateInMainTable?.(target);
      return;
    }

    setActiveTab('processos');
    setSearchTerm('');
    setYearFilter('TODOS');
    setStatusScope('todos');
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.add(target.id);
      return next;
    });
    setHighlightedId(target.id);
    window.setTimeout(() => setHighlightedId(null), 2600);
    window.setTimeout(() => {
      const el = document.getElementById(`process-row-${target.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 90);
  };

  const handleCopyDocument = () => {
    if (!group.docDigits) return;
    navigator.clipboard.writeText(group.docFormatted);
    setCopiedDoc(true);
    window.setTimeout(() => setCopiedDoc(false), 1800);
  };

  const handleExportRequesterCSV = () => {
    const slug = normalizeRequesterName(group.displayName)
      .toLowerCase()
      .replace(/\s+/g, '-')
      .slice(0, 40);
    const docPart = group.docDigits || slug || 'requerente';
    exportToCSV(
      group.records,
      `dossie-requerente-${docPart}-${new Date().toISOString().split('T')[0]}.csv`
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-2xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label={`Dossiê do Requerente ${group.displayName}`}
    >
      <div className="bg-white w-full max-w-[1440px] max-h-[93vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 flex items-center justify-center shrink-0 mt-0.5">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider rounded bg-indigo-500/25 text-indigo-100 border border-indigo-400/40">
                  {group.docType === 'NONE'
                    ? 'Agrupamento por Nome'
                    : `Perfil por ${group.docType}`}
                </span>
                {group.docDigits ? (
                  <button
                    type="button"
                    onClick={handleCopyDocument}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-mono font-bold rounded bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 transition-colors cursor-pointer"
                    title="Copiar CNPJ/CPF"
                  >
                    <span>{group.docFormatted}</span>
                    {copiedDoc ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                ) : (
                  <span className="text-xs font-mono text-amber-300 bg-amber-950/50 border border-amber-700/60 px-2 py-0.5 rounded">
                    Sem CNPJ/CPF cadastrado
                  </span>
                )}
                {group.municipios.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {group.municipios.join(', ')}
                  </span>
                )}
              </div>

              <h2 className="text-base sm:text-lg font-bold text-white leading-snug break-words">
                {group.displayName}
              </h2>

              {group.aliasNames.length > 0 && (
                <p className="text-xs text-slate-300/90 line-clamp-1">
                  Unidades / variações vinculadas ({group.aliasNames.length}):{' '}
                  <span className="text-slate-200">{group.aliasNames.slice(0, 4).join(' · ')}</span>
                  {group.aliasNames.length > 4 ? ` e mais ${group.aliasNames.length - 4}...` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={handleExportRequesterCSV}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Exportar CSV ({group.stats.total})</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-rose-700 hover:text-white border border-slate-700 rounded-lg transition-colors cursor-pointer"
              aria-label="Fechar dossiê do requerente"
            >
              <X className="w-4 h-4" />
              <span className="hidden sm:inline">Fechar</span>
            </button>
          </div>
        </div>

        {/* Consolidated KPI Bar */}
        <div className="bg-slate-50 border-b border-slate-200 px-5 py-3.5 grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
          <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Total de Processos</span>
              <Layers className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {group.stats.total}
              </span>
              <span className="text-xs text-slate-500">
                em {group.years.length} {group.years.length === 1 ? 'exercício' : 'exercícios'}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {group.years.map((yr) => (
                <span
                  key={yr}
                  className="text-[11px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded tabular-nums"
                >
                  {yr}: {group.yearCounts[yr]}
                </span>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Em Tramitação</span>
              <Clock className="w-4 h-4 text-red-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {group.stats.emTramitacao}
              </span>
              <span className="text-xs text-slate-500">ativos na SST</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
              {group.stats.vencidos > 0 && (
                <span className="text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded">
                  {group.stats.vencidos} vencido(s)
                </span>
              )}
              {group.stats.alertaPrazo > 0 && (
                <span className="text-orange-700 bg-orange-50 border border-orange-200 px-1.5 py-0.5 rounded">
                  {group.stats.alertaPrazo} até 5 dias
                </span>
              )}
              {group.stats.noPrazo > 0 && (
                <span className="text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                  {group.stats.noPrazo} no prazo
                </span>
              )}
              {group.stats.emTramitacao === 0 && (
                <span className="text-slate-400 font-normal">Nenhum pendente</span>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Prontos &amp; Arquivados</span>
              <Archive className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {group.stats.prontos + group.stats.arquivados}
              </span>
              <span className="text-xs text-slate-500">finalizados</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
              <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                {group.stats.prontos} pronto(s)
              </span>
              <span className="text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded">
                {group.stats.arquivados} arquivado(s)
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Situação &amp; Documentos</span>
              <FileCheck2 className="w-4 h-4 text-sky-600" />
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {group.stats.docsGerados.total}
              </span>
              <span className="text-xs text-slate-500">DOC(s) gerado(s)</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
              <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                {group.stats.deferidos} deferido(s)/pronto
              </span>
              {group.stats.indeferidos > 0 && (
                <span className="text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded">
                  {group.stats.indeferidos} indeferido(s)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="bg-white border-b border-slate-200 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('processos')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'processos'
                  ? 'bg-indigo-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Todos os Processos</span>
              <span
                className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded tabular-nums ${
                  activeTab === 'processos'
                    ? 'bg-indigo-900/70 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {group.stats.total}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('projetos')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'projetos'
                  ? 'bg-indigo-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
              }`}
            >
              <FolderGit2 className="w-3.5 h-3.5" />
              <span>Projetos, Edificações &amp; Vínculos</span>
              <span
                className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded tabular-nums ${
                  activeTab === 'projetos'
                    ? 'bg-indigo-900/70 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {projectClusters.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ficha')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'ficha'
                  ? 'bg-indigo-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Dossiê Consolidado (Contatos, Endereços &amp; Docs)</span>
            </button>
          </div>

          {relatedBranchGroups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 font-medium">Mesma raiz CNPJ:</span>
              {relatedBranchGroups.slice(0, 3).map((branch) => (
                <button
                  key={branch.key}
                  type="button"
                  onClick={() => onSelectGroup(branch)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors cursor-pointer"
                  title={`${branch.displayName} (${branch.stats.total} processo(s))`}
                >
                  <span>{branch.docFormatted}</span>
                  <span className="text-indigo-600">({branch.stats.total})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto bg-slate-50/40">
          {activeTab === 'processos' && (
            <div>
              {/* Filter toolbar inside Tab 1 */}
              <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 sticky top-0 z-10">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                  <div className="relative flex-1 max-w-sm min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Filtrar nº processo, edificação, DOC ou endereço..."
                      className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                    />
                    {searchTerm && (
                      <button
                        type="button"
                        onClick={() => setSearchTerm('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label="Limpar busca"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {group.years.length > 1 && (
                    <select
                      value={yearFilter}
                      onChange={(e) => setYearFilter(e.target.value)}
                      className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                      aria-label="Filtrar por ano"
                    >
                      <option value="TODOS">Todos os anos ({group.stats.total})</option>
                      {group.years.map((yr) => (
                        <option key={yr} value={yr}>
                          {yr} ({group.yearCounts[yr]})
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    value={statusScope}
                    onChange={(e) => setStatusScope(e.target.value as StatusScopeFilter)}
                    className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    aria-label="Filtrar por situação"
                  >
                    <option value="todos">Todas as situações ({group.stats.total})</option>
                    <option value="tramitacao">
                      Em Tramitação ({group.stats.emTramitacao})
                    </option>
                    <option value="vencidos">Prazo Vencido ({group.stats.vencidos})</option>
                    <option value="prontos">Prontos ({group.stats.prontos})</option>
                    <option value="arquivados">
                      Arquivamento Natural ({group.stats.arquivados})
                    </option>
                    <option value="deferidos">
                      Deferidos / Aprovados ({group.stats.deferidos})
                    </option>
                    <option value="indeferidos">Indeferidos ({group.stats.indeferidos})</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 tabular-nums">
                    Exibindo <strong className="text-slate-800">{filteredRecords.length}</strong> de{' '}
                    {group.stats.total}
                  </span>
                  {filteredRecords.length > 0 && (
                    <button
                      type="button"
                      onClick={handleToggleExpandAllFiltered}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {allFilteredExpanded ? (
                        <>
                          <Minimize2 className="w-3.5 h-3.5 text-slate-500" />
                          <span>Recolher Todos</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3.5 h-3.5 text-slate-500" />
                          <span>Expandir Todos</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Unified Process Table */}
              <div className="overflow-x-auto bg-white">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-100/90 text-slate-700 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
                      <th scope="col" className="py-3 px-3 text-center w-20 min-w-[75px]">
                        Código
                      </th>
                      <th scope="col" className="py-3 px-3 min-w-[280px]">
                        Processo / Edificação
                      </th>
                      <th scope="col" className="py-3 px-3 w-36 min-w-[115px]">
                        Entrada na SST
                      </th>
                      <th scope="col" className="py-3 px-3 w-36 min-w-[130px]">
                        Situação (Status)
                      </th>
                      <th scope="col" className="py-3 px-3 w-44 min-w-[150px]">
                        Prazo Limite / Trâmite
                      </th>
                      <th scope="col" className="py-3 px-3 w-32 min-w-[110px]">
                        DOC. GERADO
                      </th>
                      <th scope="col" className="py-3 px-3 w-40 min-w-[130px]">
                        Localização
                      </th>
                      <th scope="col" className="py-3 px-4 text-center w-36 min-w-[130px]">
                        Ações
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRecords.length > 0 ? (
                      filteredRecords.map((notif) => (
                        <NotificationRow
                          key={notif.id}
                          notification={notif}
                          isExpanded={expandedIds.has(notif.id)}
                          onToggleExpand={handleToggleExpand}
                          onEdit={onEdit}
                          onDelete={onDelete}
                          onAddQuickNote={onAddQuickNote}
                          onPrintSingle={onPrintSingle}
                          onUpdateLocalizacao={onUpdateLocalizacao}
                          onUpdateNotification={onUpdateNotification}
                          linkInfo={linkIndex.get(notif.id)}
                          onNavigateToProcess={handleFocusProcessInsideModal}
                          isHighlighted={highlightedId === notif.id}
                        />
                      ))
                    ) : (
                      <tr>
                        <td colSpan={8} className="py-12 px-4 text-center text-xs text-slate-500">
                          Nenhum processo deste requerente corresponde aos filtros selecionados.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'projetos' && (
            <div className="p-5 space-y-4">
              <div className="bg-indigo-50/70 border border-indigo-200/80 rounded-xl px-4 py-3 text-xs text-indigo-950 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-indigo-700 shrink-0" />
                  <span>
                    Processos agrupados automaticamente por <strong>cadeias vinculadas</strong>{' '}
                    (Processo Antigo ↔ Seguinte) e por <strong>Edificação / Unidade</strong> sob este{' '}
                    {group.docType === 'NONE' ? 'requerente' : group.docType}.
                  </span>
                </div>
                <span className="font-mono font-bold text-indigo-800">
                  {projectClusters.length} frente(s) de projeto
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {projectClusters.map((cluster) => (
                  <div
                    key={cluster.id}
                    className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden flex flex-col"
                  >
                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-xs sm:text-sm font-bold text-slate-900 break-words">
                            {cluster.title}
                          </h3>
                          {cluster.hasLinkedChain && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200 rounded">
                              <GitBranch className="w-3 h-3" />
                              Cadeia Vinculada
                            </span>
                          )}
                          {cluster.hasVencido && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold bg-red-100 text-red-700 border border-red-200 rounded">
                              <AlertTriangle className="w-3 h-3" />
                              Possui vencido
                            </span>
                          )}
                        </div>
                        {cluster.subtitle && (
                          <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">{cluster.subtitle}</span>
                          </p>
                        )}
                      </div>
                      <span className="px-2 py-0.5 text-xs font-mono font-bold bg-slate-200/70 text-slate-800 rounded shrink-0 tabular-nums">
                        {cluster.records.length}{' '}
                        {cluster.records.length === 1 ? 'processo' : 'processos'}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {cluster.records.map((rec) => {
                        const meta = getRecordYearAndNumber(rec);
                        const prazo = calcularPrazoProcesso(rec);
                        const st = resolveProcessStatusDisplay(rec);
                        const docGer = (rec.detalhesSST?.docGerado || '').trim();
                        const loc = (rec.detalhesSST?.localizacao || 'PROTOCOLO').trim();
                        return (
                          <div
                            key={rec.id}
                            className="px-4 py-2.5 hover:bg-slate-50/90 transition-colors flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-bold text-slate-900">
                                  {meta.formatted}
                                </span>
                                <span className="text-xs font-medium text-slate-700">
                                  {rec.tipoProcesso || rec.tipoDocumento || 'Processo'}
                                </span>
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                  {st.mainStatus}
                                </span>
                                {docGer && docGer !== '-' && docGer !== '- - - -' && (
                                  <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200">
                                    {docGer}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="w-3 h-3" />
                                  Entrada: {prazo.dataEntradaBR}
                                </span>
                                <span>·</span>
                                <span>
                                  Localização: <strong className="text-slate-700">{loc}</strong>
                                </span>
                                {rec.detalhesSST?.dataPronto && (
                                  <>
                                    <span>·</span>
                                    <span className="text-emerald-700 font-medium">
                                      Pronto: {formatDateBR(rec.detalhesSST.dataPronto)}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleFocusProcessInsideModal(rec)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Abrir Dossiê</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onEdit(rec)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
                              >
                                Editar
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'ficha' && (
            <div className="p-5 grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Column 1: Identificação, Razões Sociais & Endereços */}
              <div className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                    <Building2 className="w-4 h-4 text-indigo-600" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Identificação &amp; Variações Cadastradas
                    </h3>
                  </div>
                  <div className="space-y-2 text-xs">
                    <div>
                      <span className="text-slate-500">Documento Principal:</span>
                      <p className="font-mono font-bold text-slate-900 mt-0.5">
                        {group.docFormatted}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">
                        Nomes / Edificações sob este perfil ({group.edificacoes.length}):
                      </span>
                      <ul className="mt-1 space-y-1 max-h-48 overflow-y-auto pr-1">
                        {group.edificacoes.map((edif) => (
                          <li
                            key={edif}
                            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200/80 rounded-lg text-slate-800 font-medium"
                          >
                            {edif}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                    <MapPin className="w-4 h-4 text-rose-600" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Endereços Vinculados ({group.addresses.length})
                    </h3>
                  </div>
                  {group.addresses.length > 0 ? (
                    <ul className="space-y-1.5 text-xs max-h-56 overflow-y-auto pr-1">
                      {group.addresses.map((addr) => (
                        <li
                          key={addr.label}
                          className="px-2.5 py-2 bg-slate-50 border border-slate-200/80 rounded-lg flex items-start justify-between gap-2"
                        >
                          <span className="text-slate-800">{addr.label}</span>
                          <span className="font-mono text-[11px] font-bold text-slate-600 shrink-0">
                            {addr.count}x
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Nenhum endereço específico registrado além da origem.
                    </p>
                  )}
                </div>
              </div>

              {/* Column 2: Contatos, Responsáveis, Credenciados & Tipos */}
              <div className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                    <UserCheck className="w-4 h-4 text-emerald-600" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Contatos, Responsáveis &amp; Credenciados
                    </h3>
                  </div>
                  <div className="space-y-3 text-xs">
                    <div>
                      <span className="text-slate-500 font-medium flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5" /> Telefones
                      </span>
                      {group.contacts.telefones.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {group.contacts.telefones.map((t) => (
                            <span
                              key={t}
                              className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded font-mono text-slate-800"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-slate-400 mt-0.5">Não informado</p>
                      )}
                    </div>

                    <div>
                      <span className="text-slate-500 font-medium flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5" /> E-mails
                      </span>
                      {group.contacts.emails.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {group.contacts.emails.map((em) => (
                            <span
                              key={em}
                              className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-slate-800 break-all"
                            >
                              {em}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-slate-400 mt-0.5">Não informado</p>
                      )}
                    </div>

                    {group.contacts.credenciados.length > 0 && (
                      <div>
                        <span className="text-slate-500 font-medium flex items-center gap-1">
                          <Globe className="w-3.5 h-3.5" /> Credenciados / RTs (DGST)
                        </span>
                        <ul className="mt-1 space-y-1">
                          {group.contacts.credenciados.map((c) => (
                            <li
                              key={c}
                              className="px-2.5 py-1 bg-sky-50 border border-sky-200/80 rounded text-sky-950 font-medium"
                            >
                              {c}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {group.contacts.sindicos.length > 0 && (
                      <div>
                        <span className="text-slate-500 font-medium">Síndicos:</span>
                        <p className="text-slate-800 mt-0.5">
                          {group.contacts.sindicos.join(' · ')}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                    <Layers className="w-4 h-4 text-amber-600" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Tipos de Processo Solicitados
                    </h3>
                  </div>
                  <div className="space-y-1.5">
                    {group.tiposProcesso.map((tp) => (
                      <div
                        key={tp.tipo}
                        className="flex items-center justify-between text-xs px-2.5 py-1.5 bg-slate-50 border border-slate-200/70 rounded-lg"
                      >
                        <span className="font-medium text-slate-800">{tp.tipo}</span>
                        <span className="font-mono font-bold text-slate-700 tabular-nums">
                          {tp.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Column 3: Documentos Emitidos & DAEMs */}
              <div className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <FileCheck2 className="w-4 h-4 text-sky-600" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        Documentos Gerados ({issuedDocumentsList.length})
                      </h3>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
                    <div className="bg-sky-50 border border-sky-200 rounded-lg py-1.5">
                      <div className="font-bold text-sky-900 tabular-nums">
                        {group.stats.docsGerados.le}
                      </div>
                      <div className="text-sky-700">LE</div>
                    </div>
                    <div className="bg-blue-50 border border-blue-200 rounded-lg py-1.5">
                      <div className="font-bold text-blue-900 tabular-nums">
                        {group.stats.docsGerados.ca + group.stats.docsGerados.caa}
                      </div>
                      <div className="text-blue-700">CA / CAA</div>
                    </div>
                    <div className="bg-rose-50 border border-rose-200 rounded-lg py-1.5">
                      <div className="font-bold text-rose-900 tabular-nums">
                        {group.stats.docsGerados.di}
                      </div>
                      <div className="text-rose-700">DI</div>
                    </div>
                  </div>

                  {issuedDocumentsList.length > 0 ? (
                    <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                      {issuedDocumentsList.map((d) => (
                        <button
                          key={d.record.id}
                          type="button"
                          onClick={() => handleFocusProcessInsideModal(d.record)}
                          className="w-full text-left px-2.5 py-2 bg-slate-50 hover:bg-indigo-50/60 border border-slate-200/80 rounded-lg transition-colors flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-bold text-slate-900">
                                {d.docGerado}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">
                                ({d.proc})
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 truncate">
                              {d.tipo} · Loc: {d.localizacao}
                            </p>
                          </div>
                          <span className="text-[11px] text-emerald-700 font-medium shrink-0">
                            {d.dataPronto !== '-' ? d.dataPronto : ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Nenhum documento gerado registrado ainda.
                    </p>
                  )}

                  {group.daems.length > 0 && (
                    <div className="pt-2 border-t border-slate-100">
                      <span className="text-[11px] font-semibold text-slate-500">
                        DAEMs vinculados ({group.daems.length}):
                      </span>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {group.daems.map((daem) => (
                          <span
                            key={daem}
                            className="px-2 py-0.5 text-[11px] font-mono bg-slate-100 text-slate-700 border border-slate-200 rounded"
                          >
                            {daem}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
