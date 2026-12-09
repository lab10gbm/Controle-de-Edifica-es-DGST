import React, { useMemo, useState } from 'react';
import { BuildingNotification } from '../types';
import {
  DgstBlockType,
  ParsedDgstPayload,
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
  ) => Promise<void>;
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
  const [overridesByKey, setOverridesByKey] = useState<
    Record<string, { tipoProcesso: string; localizacao: string }>
  >({});
  const [linkingGroupKey, setLinkingGroupKey] = useState<string | null>(null);
  const [linkSearch, setLinkSearch] = useState('');
  const [copiedScript, setCopiedScript] = useState(false);
  const [manualJson, setManualJson] = useState('');
  const [manualError, setManualError] = useState('');
  const [isSendingManual, setIsSendingManual] = useState(false);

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
        group.parsed.dataEntregaBR
          ? 'ENTREGUE NET'
          : group.parsed.dataProntoBR || /pronto/i.test(group.parsed.statusPortal)
          ? 'PRONTO'
          : 'PROTOCOLO',
    };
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

                  {pendingGroups.map((group) => {
                    const p = group.parsed;
                    const ov = getGroupOverrides(group);
                    const isBusy = busyKey === group.groupKey;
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
                        className="border border-slate-200 rounded-xl bg-white overflow-hidden"
                      >
                        {/* Top summary row */}
                        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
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

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setBusyKey(group.groupKey);
                                try {
                                  await onConfirmCreateNew(group, ov);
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
                              <span>Confirmar e Cadastrar</span>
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
                        <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                          <div className="space-y-2">
                            <div>
                              <span className="text-slate-500 block">Requerente / Empresa</span>
                              <strong className="text-slate-900 font-semibold">
                                {p.nomeEmpresarial || 'Não informado'}
                              </strong>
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
                                ]
                                  .filter(Boolean)
                                  .join(', ') || 'Não informado'}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1">
                              <div>
                                <span className="text-slate-500 block">Entrada / Pronto</span>
                                <span className="font-mono text-slate-800 tabular-nums">
                                  {p.dataEntradaBR || '-'} / {p.dataProntoBR || '-'}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500 block">Doc. Gerado</span>
                                <span className="font-mono font-semibold text-slate-900">
                                  {p.docGerado || '-'}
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
                          </div>
                        </div>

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
                      Script Tampermonkey v16.0 (Envio Direto em Segundo Plano)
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

                <div className="text-xs text-slate-600 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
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
                    <span>Importar ou Testar JSON Manualmente (qualquer um dos 3 blocos)</span>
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
                  placeholder='Cole aqui o JSON copiado do DGST (ex: {"Número do Processo": "E27/76726/11220/2026", ...}) para processar imediatamente.'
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
                    <span>Processar JSON no App</span>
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
