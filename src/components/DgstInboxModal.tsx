import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BuildingNotification } from '../types';
import {
  DgstBlockType,
  ParsedDgstPayload,
  extractDgstMilestones,
  generateTampermonkeyUserscript,
  getDgstBlockLabel,
} from '../utils/dgstTampermonkey';
import {
  LOCALIZACAO_LIST,
} from '../data/initialData';
import {
  TIPOS_PROCESSO_OFICIAIS,
  formatProcessoNumeroAno,
} from '../utils/helpers';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  FileCheck2,
  Link2,
  Loader2,
  Radio,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

export interface PendingNewDgstGroup {
  groupKey: string;
  queueIds: string[];
  receivedAt: string;
  parsed: ParsedDgstPayload;
}

export interface DgstActivityLogItem {
  id: string;
  timestamp: string;
  action: 'updated' | 'created' | 'dismissed';
  processoLabel: string;
  targetId?: string;
  targetYear?: string;
  blocoLabel: string;
  requerente: string;
  changes: string[];
}

export interface DgstConfirmActionResult {
  ok: boolean;
  createdCount: number;
  failedCount: number;
  title: string;
  detail?: string;
}

export interface DgstBatchProgress {
  done: number;
  total: number;
  created: number;
  failed: number;
}

interface DgstInboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  sseConnected: boolean;
  pendingGroups: PendingNewDgstGroup[];
  activityLogs: DgstActivityLogItem[];
  existingNotifications: BuildingNotification[];
  onConfirmCreateNew: (
    group: PendingNewDgstGroup,
    overrides: { tipoProcesso: string; localizacao: string }
  ) => Promise<DgstConfirmActionResult | void>;
  onConfirmCreateNewBatch?: (
    items: Array<{
      group: PendingNewDgstGroup;
      overrides: { tipoProcesso: string; localizacao: string };
    }>,
    onProgress?: (progress: DgstBatchProgress) => void
  ) => Promise<DgstConfirmActionResult | void>;
  onLinkToExisting: (
    group: PendingNewDgstGroup,
    target: BuildingNotification
  ) => Promise<void>;
  onDismissPending: (group: PendingNewDgstGroup) => Promise<void>;
  onOpenExistingProcess: (targetId: string, targetYear?: string) => void;
  onManualIngestJson: (rawJson: string) => Promise<void>;
  initialTab?: 'pendentes' | 'historico' | 'script';
}

export const DgstInboxModal: React.FC<DgstInboxModalProps> = ({
  isOpen,
  onClose,
  sseConnected,
  pendingGroups,
  activityLogs,
  existingNotifications,
  onConfirmCreateNew,
  onConfirmCreateNewBatch,
  onLinkToExisting,
  onDismissPending,
  onOpenExistingProcess,
  onManualIngestJson,
  initialTab,
}) => {
  const [activeTab, setActiveTab] = useState<'pendentes' | 'historico' | 'script'>(
    () => initialTab || (pendingGroups.length > 0 ? 'pendentes' : 'script')
  );
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [isBulkBusy, setIsBulkBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState<DgstBatchProgress | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    title: string;
    detail?: string;
  } | null>(null);
  const [excludedKeys, setExcludedKeys] = useState<Record<string, boolean>>({});
  const [overridesByKey, setOverridesByKey] = useState<
    Record<string, { tipoProcesso: string; localizacao: string }>
  >({});
  const [linkingGroupKey, setLinkingGroupKey] = useState<string | null>(null);
  const [linkSearch, setLinkSearch] = useState('');
  const [copiedScript, setCopiedScript] = useState(false);
  const [manualJson, setManualJson] = useState('');
  const [manualError, setManualError] = useState('');
  const [isSendingManual, setIsSendingManual] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const selectedGroups = useMemo(
    () => pendingGroups.filter((g) => !excludedKeys[g.groupKey]),
    [pendingGroups, excludedKeys]
  );
  const allSelected = pendingGroups.length > 0 && selectedGroups.length === pendingGroups.length;
  const someSelected = selectedGroups.length > 0 && selectedGroups.length < pendingGroups.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://seu-app.run.app';
  const userscriptCode = useMemo(
    () => generateTampermonkeyUserscript(appOrigin),
    [appOrigin]
  );

  const linkCandidates = useMemo(() => {
    const q = linkSearch.trim().toLowerCase();
    if (!q) return existingNotifications.slice(0, 12);
    return existingNotifications
      .filter((n) => {
        const numStr = formatProcessoNumeroAno(n.processo ?? n.numero, {
          ano: n.anoExercicio,
          dataRef: n.dataEntrada,
        }).toLowerCase();
        const req = (n.requerente || n.edificacao || '').toLowerCase();
        const proc = (n.processo || '').toLowerCase();
        const daem = (n.dadosDgst?.daem || '').toLowerCase();
        return (
          numStr.includes(q) ||
          req.includes(q) ||
          proc.includes(q) ||
          daem.includes(q)
        );
      })
      .slice(0, 15);
  }, [existingNotifications, linkSearch]);

  if (!isOpen) return null;

  const getGroupOverrides = (group: PendingNewDgstGroup) => {
    const existing = overridesByKey[group.groupKey];
    if (existing) return existing;
    return {
      tipoProcesso: group.parsed.tipoProcessoNormalizado || 'CERTIFICADO DE APROVAÇÃO',
      localizacao:
        group.parsed.dataEntregaBR || /entregu/i.test(group.parsed.statusPortal)
          ? 'INTERNET'
          : group.parsed.dataProntoBR || /pronto/i.test(group.parsed.statusPortal)
          ? 'PRONTO'
          : 'PROTOCOLO',
    };
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      const next: Record<string, boolean> = {};
      for (const g of pendingGroups) {
        next[g.groupKey] = true;
      }
      setExcludedKeys(next);
    } else {
      setExcludedKeys({});
    }
  };

  const toggleSelectGroup = (groupKey: string) => {
    setExcludedKeys((prev) => {
      if (prev[groupKey]) {
        const next = { ...prev };
        delete next[groupKey];
        return next;
      }
      return { ...prev, [groupKey]: true };
    });
  };

  const handleConfirmSelectedBatch = async () => {
    if (selectedGroups.length === 0 || isBulkBusy || busyKey) return;
    setIsBulkBusy(true);
    setActionNotice(null);
    setBatchProgress({ done: 0, total: selectedGroups.length, created: 0, failed: 0 });
    try {
      const items = selectedGroups.map((group) => ({
        group,
        overrides: getGroupOverrides(group),
      }));
      if (onConfirmCreateNewBatch) {
        const res = await onConfirmCreateNewBatch(items, (prog) => {
          setBatchProgress(prog);
        });
        if (res) {
          setActionNotice({
            type: res.ok ? (res.failedCount > 0 ? 'warning' : 'success') : 'error',
            title: res.title,
            detail: res.detail,
          });
        } else {
          setActionNotice({
            type: 'success',
            title: `Pronto! ${items.length} processo(s) cadastrado(s)!`,
            detail: 'Todos os processos selecionados foram salvos no Firestore.',
          });
        }
      } else {
        let created = 0;
        let failed = 0;
        for (const item of items) {
          try {
            const singleRes = await onConfirmCreateNew(item.group, item.overrides);
            if (singleRes && !singleRes.ok) {
              failed++;
            } else {
              created++;
            }
          } catch {
            failed++;
          }
          setBatchProgress({
            done: created + failed,
            total: items.length,
            created,
            failed,
          });
        }
        setActionNotice({
          type: created > 0 ? (failed > 0 ? 'warning' : 'success') : 'error',
          title:
            created > 0
              ? `Pronto! ${created} processo(s) cadastrado(s)!`
              : 'Erro ao cadastrar processos selecionados',
          detail:
            failed > 0
              ? `${failed} item(ns) não pôde(puderam) ser salvo(s) e permanece(m) na lista.`
              : 'Todos os processos selecionados foram salvos no Firestore.',
        });
      }
    } catch (err) {
      setActionNotice({
        type: 'error',
        title: 'Erro ao cadastrar processos em lote',
        detail: err instanceof Error ? err.message : 'Falha inesperada ao salvar no Firestore.',
      });
    } finally {
      setIsBulkBusy(false);
      setBatchProgress(null);
    }
  };

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(userscriptCode);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2500);
    } catch {
      setCopiedScript(false);
    }
  };

  const handleDownloadScript = () => {
    const blob = new Blob([userscriptCode], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'extrator-dgst-sst-10gbm.user.js';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError('');
    const trimmed = manualJson.trim();
    if (!trimmed) return;
    setIsSendingManual(true);
    try {
      await onManualIngestJson(trimmed);
      setManualJson('');
      setActiveTab('pendentes');
    } catch (err) {
      setManualError(
        err instanceof Error ? err.message : 'JSON inválido. Verifique o conteúdo colado.'
      );
    } finally {
      setIsSendingManual(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/65 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white w-full max-w-5xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-red-700 flex items-center justify-center text-white shrink-0">
              <Radio className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold truncate">
                Receptor Direto DGST (Tampermonkey)
              </h2>
              <p className="text-xs text-slate-300 truncate">
                Recebe os 3 blocos do portal CBMERJ em segundo plano e coordena os dados no processo correspondente
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-mono text-slate-200">
              <span
                className={`w-2 h-2 rounded-full ${
                  sseConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {sseConnected ? 'Escuta ativa' : 'Reconectando'}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('pendentes')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'pendentes'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 ${
                  pendingGroups.length > 0 ? 'text-amber-600' : 'text-slate-400'
                }`}
              />
              <span>Aguardando Confirmação ({pendingGroups.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('historico')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'historico'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>Recebidos na Sessão ({activityLogs.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('script')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'script'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Code2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>Script Tampermonkey &amp; Teste</span>
            </button>
          </div>

          <span className="text-xs font-mono text-slate-500">
            Chave: Nº Processo (2ª parte) + Ano (4ª parte)
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {activeTab === 'pendentes' && (
            <>
              {actionNotice && (
                <div
                  role="status"
                  className={`rounded-xl border px-4 py-3 flex items-start justify-between gap-3 text-xs ${
                    actionNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      : actionNotice.type === 'warning'
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-rose-50 border-rose-300 text-rose-950'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {actionNotice.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          actionNotice.type === 'warning' ? 'text-amber-700' : 'text-rose-700'
                        }`}
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-bold">{actionNotice.title}</div>
                      {actionNotice.detail && (
                        <div className="mt-0.5 opacity-90">{actionNotice.detail}</div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActionNotice(null)}
                    className="p-1 rounded hover:bg-black/5 shrink-0 cursor-pointer"
                    aria-label="Fechar aviso"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {pendingGroups.length === 0 ? (
                <div className="border border-slate-200 rounded-xl p-10 text-center space-y-3 bg-slate-50/50">
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-slate-900">
                      Nenhum processo inédito aguardando confirmação
                    </h3>
                    <p className="text-xs text-slate-600 max-w-lg mx-auto">
                      Quando você clicar no botão do Tampermonkey no DGST, processos já cadastrados são atualizados automaticamente e processos inéditos aparecem aqui para você conferir antes de salvar.
                    </p>
                  </div>
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('script')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Configurar Script / Colar JSON</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex items-start gap-3 text-xs text-amber-950">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <strong>Processos não localizados na base atual:</strong> confira os dados já coordenados dos blocos recebidos e clique em <strong>Confirmar e Cadastrar</strong>, ou vincule a um registro já existente caso o número tenha sido lançado de forma diferente.
                    </div>
                  </div>

                  {/* Selection & Bulk Action Bar */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={allSelected}
                        disabled={isBulkBusy || busyKey !== null}
                        onChange={toggleSelectAll}
                        className="w-4 h-4 rounded border-slate-300 accent-emerald-700 cursor-pointer"
                      />
                      <span>
                        Selecionar todos ({selectedGroups.length}/{pendingGroups.length})
                      </span>
                    </label>

                    <button
                      type="button"
                      disabled={isBulkBusy || busyKey !== null || selectedGroups.length === 0}
                      onClick={handleConfirmSelectedBatch}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isBulkBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isBulkBusy
                          ? batchProgress
                            ? `Cadastrando ${batchProgress.done}/${batchProgress.total}...`
                            : `Cadastrando (${selectedGroups.length})...`
                          : allSelected
                          ? `Confirmar e Cadastrar Todos (${pendingGroups.length})`
                          : `Confirmar e Cadastrar Selecionados (${selectedGroups.length})`}
                      </span>
                    </button>
                  </div>

                  {pendingGroups.map((group) => {
                    const p = group.parsed;
                    const ov = getGroupOverrides(group);
                    const isBusy = isBulkBusy || busyKey === group.groupKey;
                    const isSelected = !excludedKeys[group.groupKey];
                    const isLinking = linkingGroupKey === group.groupKey;
                    const procDisplay =
                      p.e27Processo ||
                      (p.numero > 0 && p.ano
                        ? `${String(p.numero).padStart(5, '0')}/${p.ano}`
                        : p.daem
                        ? `DAEM ${p.daem}`
                        : 'Sem número E27');

                    return (
                      <div
                        key={group.groupKey}
                        className={`border rounded-xl bg-white overflow-hidden transition-colors ${
                          isSelected ? 'border-slate-200' : 'border-slate-200/80 opacity-80'
                        }`}
                      >
                        {/* Top summary row */}
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              disabled={isBusy}
                              onChange={() => toggleSelectGroup(group.groupKey)}
                              aria-label={`Selecionar ${procDisplay}`}
                              className="mt-0.5 w-4 h-4 rounded border-slate-300 accent-emerald-700 cursor-pointer shrink-0"
                            />
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                                  {procDisplay}
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="font-semibold text-amber-800">
                                  Não cadastrado ({p.ano || 'Ano não identificado'})
                                </span>
                              </div>
                              <div className="text-xs text-slate-600 flex flex-wrap items-center gap-1.5">
                                <span>
                                  {p.blocosDetectados
                                    .map((b: DgstBlockType) => getDgstBlockLabel(b))
                                    .join(' + ')}
                                </span>
                                {p.daem && (
                                  <>
                                    <span className="text-slate-400">·</span>
                                    <span className="font-mono">DAEM {p.daem}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setBusyKey(group.groupKey);
                                setActionNotice(null);
                                try {
                                  const res = await onConfirmCreateNew(group, ov);
                                  if (res) {
                                    setActionNotice({
                                      type: res.ok ? 'success' : 'error',
                                      title: res.title,
                                      detail: res.detail,
                                    });
                                  } else {
                                    setActionNotice({
                                      type: 'success',
                                      title: `Pronto! Processo ${procDisplay} cadastrado!`,
                                      detail: 'Salvo no Firestore com sucesso.',
                                    });
                                  }
                                } catch (err) {
                                  setActionNotice({
                                    type: 'error',
                                    title: `Erro ao cadastrar ${procDisplay}`,
                                    detail:
                                      err instanceof Error
                                        ? err.message
                                        : 'Não foi possível salvar no Firestore.',
                                  });
                                } finally {
                                  setBusyKey(null);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {busyKey === group.groupKey
                                  ? 'Cadastrando...'
                                  : 'Confirmar e Cadastrar'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setLinkingGroupKey(isLinking ? null : group.groupKey);
                                setLinkSearch('');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              <span>Vincular a Existente</span>
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setBusyKey(group.groupKey);
                                try {
                                  await onDismissPending(group);
                                } finally {
                                  setBusyKey(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              title="Descartar extração"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Descartar</span>
                            </button>
                          </div>
                        </div>

                        {/* Coordinated fields preview */}
                        {(() => {
                          const milestones = extractDgstMilestones(
                            p.historicoPareceres,
                            p.dataProntoBR,
                            p.dataEntregaBR
                          );
                          return (
                            <div className="p-4 space-y-3 text-xs">
                              {(milestones.pronto || milestones.entregue) && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div
                                    className={`p-3 rounded-lg border ${
                                      milestones.pronto
                                        ? 'bg-emerald-50/90 border-emerald-200'
                                        : 'bg-slate-50 border-slate-200'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900">
                                        Data do Pronto
                                      </span>
                                      {milestones.pronto && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-700 text-white">
                                          PRONTO
                                        </span>
                                      )}
                                    </div>
                                    <div className="font-mono font-bold text-sm text-emerald-950 mt-0.5 tabular-nums">
                                      {milestones.pronto?.dataHora || milestones.pronto?.dataBR || '-'}
                                    </div>
                                    {(milestones.pronto?.usuario || milestones.pronto?.analista) && (
                                      <div className="text-[11px] text-emerald-900 mt-0.5">
                                        {[
                                          milestones.pronto.usuario ? `Usuário: ${milestones.pronto.usuario}` : '',
                                          milestones.pronto.analista ? `Analista: ${milestones.pronto.analista}` : '',
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </div>
                                    )}
                                  </div>

                                  <div
                                    className={`p-3 rounded-lg border ${
                                      milestones.entregue
                                        ? 'bg-blue-50/90 border-blue-200'
                                        : 'bg-slate-50 border-slate-200'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[11px] font-bold uppercase tracking-wider text-blue-900">
                                        Data de Entrega
                                      </span>
                                      {milestones.entregue && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-700 text-white">
                                          ENTREGUE
                                        </span>
                                      )}
                                    </div>
                                    <div className="font-mono font-bold text-sm text-blue-950 mt-0.5 tabular-nums">
                                      {milestones.entregue?.dataHora || milestones.entregue?.dataBR || '-'}
                                    </div>
                                    {milestones.entregue?.usuario && (
                                      <div className="text-[11px] text-blue-900 mt-0.5">
                                        Enviado / Retirado por: <strong>{milestones.entregue.usuario}</strong>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}

                              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="space-y-2">
                                  <div>
                                    <span className="text-slate-500 block">Requerente / Empresa</span>
                                    <strong className="text-slate-900 font-semibold">
                                      {p.nomeEmpresarial || 'Não informado'}
                                    </strong>
                                    {p.blocoTipo === 'pdf_relatorio' && p.nomeEmpresarial && (
                                      <span className="block text-[11px] text-amber-700 mt-0.5">
                                        Nome extraído do PDF (pode estar abreviado pelo relatório; a tela do processo no DGST completa automaticamente).
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                                    <div>
                                      <span className="text-slate-500 block">CPF/CNPJ</span>
                                      <span className="font-mono font-semibold text-slate-800">
                                        {p.cpfCnpj || '-'}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-slate-500 block">OBM</span>
                                      <span className="text-slate-800">{p.obm || '10º GBM'}</span>
                                    </div>
                                  </div>
                                  {p.credenciado && (
                                    <div>
                                      <span className="text-slate-500 block">Credenciado</span>
                                      <span className="text-slate-800 font-medium">
                                        {p.credenciado}
                                        {p.numeroCredenciado ? ` · Nº ${p.numeroCredenciado}` : ''}
                                      </span>
                                    </div>
                                  )}
                                </div>

                                <div className="space-y-2">
                                  <div>
                                    <span className="text-slate-500 block">Endereço</span>
                                    <span className="text-slate-800 font-medium">
                                      {[
                                        p.endereco.logradouro,
                                        p.endereco.numero,
                                        p.endereco.complemento,
                                        p.endereco.bairro,
                                        p.endereco.municipio,
                                        p.endereco.cep ? `CEP ${p.endereco.cep}` : '',
                                      ]
                                        .filter(Boolean)
                                        .join(', ') || 'Não informado'}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                                    <div>
                                      <span className="text-slate-500 block">Entrada / Pronto / Entrega</span>
                                      <span className="font-mono text-slate-800 tabular-nums">
                                        {p.dataEntradaBR || '-'} / {p.dataProntoBR || '-'} / {p.dataEntregaBR || '-'}
                                      </span>
                                    </div>
                                    {(p.envioDirDivisaoBR || p.dataAoDiretorBR) && (
                                      <div>
                                        <span className="text-slate-500 block">Dir. Divisão / Diretor</span>
                                        <span className="font-mono text-slate-800 tabular-nums">
                                          {p.envioDirDivisaoBR || '-'} / {p.dataAoDiretorBR || '-'}
                                        </span>
                                      </div>
                                    )}
                                    <div>
                                      <span className="text-slate-500 block">Doc. Gerado / Gráfico</span>
                                      <span className="font-mono font-semibold text-slate-900">
                                        {p.docGerado || p.grafico || '-'}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="space-y-2">
                                  <div className="grid grid-cols-2 gap-2">
                                    <label className="block">
                                      <span className="text-slate-500 block mb-1">Tipo de Processo</span>
                                      <select
                                        value={ov.tipoProcesso}
                                        onChange={(e) =>
                                          setOverridesByKey((prev) => ({
                                            ...prev,
                                            [group.groupKey]: {
                                              ...ov,
                                              tipoProcesso: e.target.value,
                                            },
                                          }))
                                        }
                                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs text-slate-800"
                                      >
                                        {TIPOS_PROCESSO_OFICIAIS.map((t) => (
                                          <option key={t} value={t}>
                                            {t}
                                          </option>
                                        ))}
                                      </select>
                                    </label>

                                    <label className="block">
                                      <span className="text-slate-500 block mb-1">Localização</span>
                                      <select
                                        value={ov.localizacao}
                                        onChange={(e) =>
                                          setOverridesByKey((prev) => ({
                                            ...prev,
                                            [group.groupKey]: {
                                              ...ov,
                                              localizacao: e.target.value,
                                            },
                                          }))
                                        }
                                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs text-slate-800"
                                      >
                                        {LOCALIZACAO_LIST.map((loc) => (
                                          <option key={loc} value={loc}>
                                            {loc}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  </div>

                                  <div className="text-slate-600 flex flex-wrap gap-x-3 gap-y-1 pt-0.5">
                                    <span>Analista: {p.analistaCompleto || p.analistaHistorico || '-'}</span>
                                    <span>·</span>
                                    <span className="font-mono tabular-nums">
                                      {p.historicoPareceres.length} parecer(es) · {p.documentosAnexados.length} doc(s)
                                    </span>
                                    {p.valorPrevisto && (
                                      <>
                                        <span>·</span>
                                        <span className="font-mono tabular-nums">{p.valorPrevisto}</span>
                                      </>
                                    )}
                                  </div>

                                  {(p.pdfTexto || p.textoSelecionado || p.pdfErro) && (
                                    <div className="mt-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1">
                                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
                                        <span>
                                          {p.pdfTitulo || 'Texto capturado do PDF / Seleção'}
                                        </span>
                                        {p.pdfPaginas && (
                                          <span className="font-mono text-slate-500">
                                            {p.pdfPaginas} pág.
                                          </span>
                                        )}
                                      </div>
                                      {p.pdfErro && !p.pdfTexto && !p.textoSelecionado ? (
                                        <p className="text-[11px] text-amber-800">{p.pdfErro}</p>
                                      ) : (
                                        <pre className="text-[10px] font-mono text-slate-700 whitespace-pre-wrap max-h-24 overflow-y-auto leading-snug">
                                          {(p.pdfTexto || p.textoSelecionado || '').slice(0, 600)}
                                        </pre>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Link to existing process drawer */}
                        {isLinking && (
                          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2.5">
                            <div className="flex items-center gap-2">
                              <Search className="w-4 h-4 text-slate-400" />
                              <input
                                type="text"
                                value={linkSearch}
                                onChange={(e) => setLinkSearch(e.target.value)}
                                placeholder="Buscar processo já cadastrado por número, requerente ou DAEM..."
                                className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
                              />
                            </div>
                            <div className="max-h-44 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                              {linkCandidates.length === 0 ? (
                                <div className="p-3 text-xs text-slate-500 text-center">
                                  Nenhum processo encontrado com este termo no exercício carregado.
                                </div>
                              ) : (
                                linkCandidates.map((cand) => {
                                  const numAno = formatProcessoNumeroAno(
                                    cand.processo ?? cand.numero,
                                    {
                                      ano: cand.anoExercicio,
                                      dataRef: cand.dataEntrada || cand.dataExpedicao,
                                    }
                                  );
                                  return (
                                    <div
                                      key={cand.id}
                                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                                    >
                                      <div className="min-w-0">
                                        <span className="font-mono font-bold text-slate-900 mr-2">
                                          {numAno}
                                        </span>
                                        <span className="text-slate-700 truncate">
                                          {cand.requerente || cand.edificacao}
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={async () => {
                                          setBusyKey(group.groupKey);
                                          try {
                                            await onLinkToExisting(group, cand);
                                            setLinkingGroupKey(null);
                                          } finally {
                                            setBusyKey(null);
                                          }
                                        }}
                                        className="px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded cursor-pointer whitespace-nowrap shrink-0"
                                      >
                                        Mesclar neste
                                      </button>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {activeTab === 'historico' && (
            <>
              {activityLogs.length === 0 ? (
                <div className="border border-slate-200 rounded-xl p-10 text-center space-y-2 bg-slate-50/50">
                  <FileCheck2 className="w-9 h-9 text-slate-400 mx-auto" />
                  <h3 className="text-sm font-bold text-slate-800">
                    Nenhuma recepção DGST registrada nesta sessão
                  </h3>
                  <p className="text-xs text-slate-500">
                    Envie uma página pelo botão do Tampermonkey no DGST para acompanhar aqui o histórico em tempo real.
                  </p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
                  {activityLogs.map((log) => (
                    <div
                      key={log.id}
                      className="px-4 py-3 bg-white flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-semibold ${
                              log.action === 'created'
                                ? 'text-emerald-700'
                                : log.action === 'updated'
                                ? 'text-blue-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {log.action === 'created'
                              ? 'Novo Cadastrado'
                              : log.action === 'updated'
                              ? 'Atualizado'
                              : 'Descartado'}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {log.processoLabel}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-700 font-medium truncate max-w-md">
                            {log.requerente}
                          </span>
                        </div>
                        <div className="text-slate-500 flex flex-wrap items-center gap-2">
                          <span className="font-mono">{log.timestamp}</span>
                          <span>·</span>
                          <span>{log.blocoLabel}</span>
                          {log.changes.length > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-slate-700">{log.changes.join(' · ')}</span>
                            </>
                          )}
                        </div>
                      </div>

                      {log.targetId && log.action !== 'dismissed' && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenExistingProcess(log.targetId!, log.targetYear);
                            onClose();
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Abrir Processo
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {activeTab === 'script' && (
            <div className="space-y-5">
              {/* Script Download & Copy */}
              <div className="border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 bg-white">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-slate-900">
                      Script Tampermonkey v18.2 (Envio Direto + PDFs OBM / em Aberto)
                    </h3>
                    <p className="text-xs text-slate-600">
                      Substitua o script antigo no Tampermonkey por esta versão já apontada para{' '}
                      <span className="font-mono text-slate-900">{appOrigin}</span>.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyScript}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedScript ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedScript ? 'Script Copiado!' : 'Copiar Script'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadScript}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Baixar .user.js</span>
                    </button>
                  </div>
                </div>

                <div className="text-xs text-slate-600 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <strong className="text-slate-900 block">1. Detalhes do Processo</strong>
                    Captura E27, Endereço, Tipo, OBM e todo o Histórico dos Pareceres.
                  </div>
                  <div>
                    <strong className="text-slate-900 block">2. Detalhe do DAEM</strong>
                    Captura DAEM, CPF/CNPJ, Receita/ATC, Valor Previsto, Bilhete e Documentos.
                  </div>
                  <div>
                    <strong className="text-slate-900 block">3. Detalhe do Processo 2</strong>
                    Captura Analista completo, Entrada, Pronto, Entrega e Doc. Gerado (CAA/LE).
                  </div>
                  <div>
                    <strong className="text-slate-900 block">4. Lista de Processos (ZK/Iframe)</strong>
                    Captura Nº do Documento (LE/CAA), Analista e Status por linha selecionada, checkbox ou grade visível.
                  </div>
                  <div>
                    <strong className="text-slate-900 block">5. PDFs (RelDocumento.pdf)</strong>
                    Lê PDFs abertos via pdf.js (Relatório por OBM e Relatório em Aberto) e preserva seleção manual.
                  </div>
                </div>

                <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-[11px] font-mono overflow-x-auto max-h-56 leading-relaxed">
                  {userscriptCode}
                </pre>
              </div>

              {/* Manual JSON test / paste fallback */}
              <form
                onSubmit={handleManualSubmit}
                className="border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3 bg-slate-50/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <ClipboardPaste className="w-4 h-4 text-slate-600" />
                    <span>Importar JSON do DGST ou Texto do Relatório (OBM / em Aberto)</span>
                  </div>
                </div>

                {manualError && (
                  <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                    {manualError}
                  </div>
                )}

                <textarea
                  rows={4}
                  value={manualJson}
                  onChange={(e) => setManualJson(e.target.value)}
                  placeholder='Cole aqui o JSON do Tampermonkey OU o texto copiado do Relatório por OBM / Relatório de Processos em Aberto.'
                  className="w-full p-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
                />

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isSendingManual || !manualJson.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isSendingManual ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>Processar no App</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
