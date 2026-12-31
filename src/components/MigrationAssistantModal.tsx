import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  backfillFiscalizacoesV2,
  migrateLegacyMinutasToV2,
  migrateLegacyModelosToV2,
  migrateLegacyProcessosYearToV2,
  migrateSafeDailyBatchToV2,
  MigrationInventoryReport,
  MigrationProgressEvent,
  purgeLegacyV1AfterVerification,
  rebuildAllEstatisticasAnuais,
  scanMigrationInventory,
} from '../services/migrationV2';
import {
  getLastBackupTimestamp,
  isDualReadEnabled,
  setDualReadEnabled,
} from '../utils/v2Mapping';
import { SupabaseImportSection } from './SupabaseImportSection';

interface MigrationAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  uid: string;
  onExportBackup: () => Promise<void>;
  isExportingBackup: boolean;
  onDualReadToggled: () => void;
  onNotify: (type: 'success' | 'info' | 'warning', title: string, message?: string) => void;
  initialTab?: 'firestore' | 'supabase';
}

export const MigrationAssistantModal: React.FC<MigrationAssistantModalProps> = ({
  isOpen,
  onClose,
  uid,
  onExportBackup,
  isExportingBackup,
  onDualReadToggled,
  onNotify,
  initialTab = 'firestore',
}) => {
  const [activeTab, setActiveTab] = useState<'firestore' | 'supabase'>(initialTab);
  const [inventory, setInventory] = useState<MigrationInventoryReport | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [dualRead, setDualRead] = useState<boolean>(() => isDualReadEnabled());
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => getLastBackupTimestamp());

  const [isRunningTask, setIsRunningTask] = useState(false);
  const [isSupabaseImporting, setIsSupabaseImporting] = useState(false);
  const [progress, setProgress] = useState<MigrationProgressEvent | null>(null);
  const [isPurgeConfirmOpen, setIsPurgeConfirmOpen] = useState(false);

  const refreshInventory = useCallback(async () => {
    setIsScanning(true);
    setScanError(null);
    try {
      const report = await scanMigrationInventory();
      setInventory(report);
      setLastBackupAt(getLastBackupTimestamp());
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setIsPurgeConfirmOpen(false);
      return;
    }
    setActiveTab(initialTab);
    setDualRead(isDualReadEnabled());
    setLastBackupAt(getLastBackupTimestamp());
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'firestore') return;
    void refreshInventory();
  }, [isOpen, activeTab, refreshInventory]);

  if (!isOpen) return null;

  const handleToggleDualRead = () => {
    const next = !dualRead;
    setDualReadEnabled(next);
    setDualRead(next);
    onDualReadToggled();
    onNotify(
      'info',
      next ? 'Leitura Dupla (V1 + V2) ativada' : 'Somente Estrutura V2 ativada',
      next
        ? 'O sistema lê as coleções novas (V2) e complementa com registros ainda na estrutura anterior (V1).'
        : 'Leitura direta exclusiva das coleções unificadas V2.'
    );
  };

  const handleBackupClick = async () => {
    await onExportBackup();
    setLastBackupAt(getLastBackupTimestamp());
    await refreshInventory();
  };

  const runTask = async (fn: () => Promise<void>) => {
    if (isRunningTask) return;
    setIsRunningTask(true);
    try {
      await fn();
      await refreshInventory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify('warning', 'Falha na operação de migração', msg);
    } finally {
      setIsRunningTask(false);
      setProgress(null);
    }
  };

  const handleMigrateYear = (year: string) =>
    void runTask(async () => {
      const res = await migrateLegacyProcessosYearToV2(uid, year, setProgress);
      onNotify(
        'success',
        `Exercício ${year} migrado para V2`,
        `${res.migratedCount} processo(s) transferido(s). Total no exercício V2: ${res.totalInYear}.`
      );
    });

  const handleMigrateMinutas = () =>
    void runTask(async () => {
      const count = await migrateLegacyMinutasToV2(uid, setProgress);
      onNotify(
        'success',
        'Minutas unificadas para V2',
        `${count} minuta(s) migrada(s) para a coleção única /minutas.`
      );
    });

  const handleMigrateModelos = () =>
    void runTask(async () => {
      const count = await migrateLegacyModelosToV2(uid, setProgress);
      onNotify(
        'success',
        'Modelos unificados para V2',
        `${count} modelo(s) migrado(s) para a coleção única /modelos.`
      );
    });

  const handleBackfillFiscalizacoes = () =>
    void runTask(async () => {
      const count = await backfillFiscalizacoesV2(uid, setProgress);
      onNotify(
        'success',
        'Fiscalizações indexadas no padrão V2',
        `${count} registro(s) atualizado(s) com tokensBusca.`
      );
    });

  const handleRebuildKpis = () =>
    void runTask(async () => {
      const kpis = await rebuildAllEstatisticasAnuais(setProgress);
      onNotify(
        'success',
        'KPIs anuais recalculados',
        `${kpis.length} exercício(s) consolidado(s) em estatisticasAnuais.`
      );
    });

  const handleMigrateDailyBatch = () =>
    void runTask(async () => {
      const res = await migrateSafeDailyBatchToV2(uid, 19000, setProgress);
      onNotify(
        res.stoppedByBudget ? 'info' : 'success',
        res.stoppedByBudget
          ? 'Lote diário seguro concluído (pausa por orçamento)'
          : 'Lote diário V2 concluído!',
        `${res.migratedProcessos} processo(s), ${res.migratedMinutas} minuta(s), ${res.indexedFiscalizacoes} fiscalização(ões) (~${res.usedWriteUnits.toLocaleString('pt-BR')} un. de gravação).`
      );
    });

  const handleMigrateAll = () =>
    void runTask(async () => {
      const yearsPending = (inventory?.years || []).filter((y) => y.pendingMigrationCount > 0);
      let totalProc = 0;
      for (const yr of yearsPending) {
        const res = await migrateLegacyProcessosYearToV2(uid, yr.year, setProgress);
        totalProc += res.migratedCount;
      }
      const minCount = await migrateLegacyMinutasToV2(uid, setProgress);
      const modCount = await migrateLegacyModelosToV2(uid, setProgress);
      const fiscCount = await backfillFiscalizacoesV2(uid, setProgress);
      await rebuildAllEstatisticasAnuais(setProgress);
      onNotify(
        'success',
        'Migração completa V2 concluída!',
        `${totalProc} processo(s), ${minCount} minuta(s), ${modCount} modelo(s) e ${fiscCount} fiscalização(ões) consolidados.`
      );
    });

  const handleExecutePurge = () =>
    void runTask(async () => {
      const res = await purgeLegacyV1AfterVerification(setProgress);
      setIsPurgeConfirmOpen(false);
      onNotify(
        'success',
        'Coleções legadas V1 limpas com segurança',
        `${res.removedDocs} documento(s) legado(s) removido(s) após validação.`
      );
    });

  const canPurgeLegacy = Boolean(
    lastBackupAt &&
      inventory &&
      inventory.allMigrated &&
      inventory.hasAnyLegacyV1Data &&
      !isRunningTask &&
      !isScanning
  );

  const formattedBackupDate = lastBackupAt
    ? new Date(lastBackupAt).toLocaleString('pt-BR')
    : null;

  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/65 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="migration-v2-title"
    >
      <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-600 flex items-center justify-center text-white">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 id="migration-v2-title" className="text-base sm:text-lg font-bold">
                {activeTab === 'supabase'
                  ? 'Importar Backup para Supabase (PostgreSQL)'
                  : 'Estruturação & Migração Firestore V2 (2014–Hoje)'}
              </h2>
              <p className="text-xs text-slate-300">
                {activeTab === 'supabase'
                  ? 'Envie o arquivo JSON gerado por "Exportar Backup" mantendo o Firestore V2 ativo'
                  : 'Coleções unificadas, subcoleções sob demanda e economia de leituras com leitura dupla'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isRunningTask || isSupabaseImporting}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
            aria-label="Fechar assistente de banco V2"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Abas superiores: acesso direto sem precisar rolar */}
        <div className="px-5 sm:px-6 pt-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('supabase')}
            disabled={isRunningTask}
            className={`px-4 py-2 text-xs font-bold rounded-t-lg border border-b-0 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              activeTab === 'supabase'
                ? 'bg-white text-indigo-800 border-slate-200 -mb-px'
                : 'bg-transparent text-slate-600 border-transparent hover:text-slate-900'
            }`}
          >
            Importar Backup → Supabase (PostgreSQL)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('firestore')}
            disabled={isSupabaseImporting}
            className={`px-4 py-2 text-xs font-bold rounded-t-lg border border-b-0 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              activeTab === 'firestore'
                ? 'bg-white text-emerald-800 border-slate-200 -mb-px'
                : 'bg-transparent text-slate-600 border-transparent hover:text-slate-900'
            }`}
          >
            Firestore V2 (Ativo)
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs sm:text-sm text-slate-700">
          {activeTab === 'supabase' ? (
            <SupabaseImportSection
              isOpen={isOpen && activeTab === 'supabase'}
              disabled={isRunningTask}
              onBusyChange={setIsSupabaseImporting}
              onNotify={onNotify}
            />
          ) : (
            <>
          {/* Progress banner */}
          {progress && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-950">
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                  <span>{progress.stage}</span>
                </span>
                <span className="font-mono tabular-nums">
                  {progress.completed}/{progress.total} ({progressPercent}%)
                </span>
              </div>
              <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-700 transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* Section 1: Backup JSON Obrigatório */}
          <section className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-xs sm:text-sm font-bold text-emerald-950 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>1. Backup Completo em JSON (V1 + V2 + Subcoleções)</span>
                </h3>
                <p className="text-xs text-emerald-900/90">
                  {formattedBackupDate
                    ? `Último backup exportado neste navegador: ${formattedBackupDate}`
                    : 'Nenhum backup JSON exportado ainda. Exporte antes de migrar ou limpar coleções antigas.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleBackupClick()}
                disabled={isExportingBackup || isRunningTask}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {isExportingBackup ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{isExportingBackup ? 'Gerando Backup...' : 'Exportar Backup JSON Agora'}</span>
              </button>
            </div>
          </section>

          {/* Section 2: Modo Leitura Dupla & Inventário */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="space-y-1">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                  2. Modo de Leitura &amp; Inventário (V1 Legado vs V2 Unificado)
                </h3>
                <p className="text-xs text-slate-500">
                  Enquanto a migração estiver em andamento, mantenha a Leitura Dupla ativa para exibir V2 + legado V1 sem perda de dados.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={handleToggleDualRead}
                  disabled={isRunningTask}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                    dualRead
                      ? 'bg-blue-50 text-blue-900 border-blue-300 hover:bg-blue-100'
                      : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                  }`}
                >
                  <span>{dualRead ? 'Leitura Dupla: ATIVA (V1+V2)' : 'Leitura: SOMENTE V2'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void refreshInventory()}
                  disabled={isScanning || isRunningTask}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                  <span>Atualizar</span>
                </button>
              </div>
            </div>

            {scanError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {scanError}
              </div>
            )}

            {isScanning && !inventory ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-slate-600" />
                <span>Inspecionando coleções V1 e V2 no Firestore...</span>
              </div>
            ) : inventory ? (
              <div className="space-y-3">
                {/* Summary cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-medium">Processos (2014+)</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                      {inventory.totalProcessosV2} em V2
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      V1: {inventory.totalProcessosV1} · Pendentes: {inventory.totalProcessosPending}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-medium">Minutas Unificadas</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                      {inventory.minutasV2} em V2
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      V1: {inventory.minutasAndamentoV1 + inventory.minutasVistoriaV1} · Pendentes:{' '}
                      {inventory.minutasPending}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-medium">Modelos Unificados</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                      {inventory.modelosV2} em V2
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      V1: {inventory.textTemplatesV1 + inventory.funesbomTemplatesV1} · Pendentes:{' '}
                      {inventory.modelosPending}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500 font-medium">Fiscalizações &amp; KPIs</div>
                    <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                      {inventory.fiscalizacoesTotal} fisc.
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      Sem tokens V2: {inventory.fiscalizacoesPendingV2} · KPIs:{' '}
                      {inventory.estatisticasAnuaisCount}
                    </div>
                  </div>
                </div>

                {/* Year-by-year inventory table */}
                {inventory.years.length > 0 && (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100 text-slate-600 uppercase text-[11px] border-b border-slate-200">
                          <th className="py-2 px-3">Exercício</th>
                          <th className="py-2 px-3">V1 Legado</th>
                          <th className="py-2 px-3">V2 Unificado</th>
                          <th className="py-2 px-3">Pendentes</th>
                          <th className="py-2 px-3">KPI Anual</th>
                          <th className="py-2 px-3 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {inventory.years.map((yr) => (
                          <tr key={yr.year} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-mono font-bold text-slate-900">
                              {yr.year}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-600">
                              {yr.v1Count}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums font-semibold text-emerald-800">
                              {yr.v2Count}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums">
                              {yr.pendingMigrationCount > 0 ? (
                                <span className="text-amber-800 font-bold">
                                  {yr.pendingMigrationCount}
                                </span>
                              ) : (
                                <span className="text-emerald-700 font-semibold">0</span>
                              )}
                            </td>
                            <td className="py-2 px-3">
                              {yr.kpiExists ? (
                                <span className="text-emerald-700 font-semibold">Consolidado</span>
                              ) : (
                                <span className="text-slate-400">Pendente</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              {yr.pendingMigrationCount > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => handleMigrateYear(yr.year)}
                                  disabled={isRunningTask}
                                  className="px-2.5 py-1 text-[11px] font-bold text-white bg-slate-800 hover:bg-slate-900 rounded transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  Migrar {yr.year}
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  OK
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : null}
          </section>

          {/* Section 3: Execução Gradual */}
          <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                  3. Migração Gradual para Coleções Unificadas V2
                </h3>
                <p className="text-xs text-slate-500">
                  Converte os dados para V2 sem apagar nada da estrutura V1 até você validar tudo.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleMigrateDailyBatch}
                  disabled={isRunningTask || !inventory || inventory.allMigrated}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Migrar Lote Diário (~19k gravações)</span>
                </button>
                <button
                  type="button"
                  onClick={handleMigrateAll}
                  disabled={isRunningTask || !inventory || inventory.allMigrated}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <span>Migrar Tudo</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleMigrateMinutas}
                disabled={isRunningTask || !inventory || inventory.minutasPending === 0}
                className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Migrar Minutas ({inventory?.minutasPending ?? 0})
              </button>
              <button
                type="button"
                onClick={handleMigrateModelos}
                disabled={isRunningTask || !inventory || inventory.modelosPending === 0}
                className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Migrar Modelos ({inventory?.modelosPending ?? 0})
              </button>
              <button
                type="button"
                onClick={handleBackfillFiscalizacoes}
                disabled={isRunningTask || !inventory || inventory.fiscalizacoesPendingV2 === 0}
                className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Indexar Fiscalizações ({inventory?.fiscalizacoesPendingV2 ?? 0})
              </button>
              <button
                type="button"
                onClick={handleRebuildKpis}
                disabled={isRunningTask || !inventory}
                className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Recalcular KPIs Anuais
              </button>
            </div>
          </section>

          {/* Section 4: Limpeza Segura das Coleções Legadas */}
          <section className="bg-rose-50/50 border border-rose-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-xs sm:text-sm font-bold text-rose-950 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                  <span>4. Limpeza Segura das Coleções Legadas V1</span>
                </h3>
                <p className="text-xs text-rose-900/85">
                  Liberada apenas após backup JSON exportado e 100% dos registros conferidos na estrutura V2.
                </p>
              </div>
              {!isPurgeConfirmOpen && (
                <button
                  type="button"
                  onClick={() => setIsPurgeConfirmOpen(true)}
                  disabled={!canPurgeLegacy}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar Coleções Legadas V1</span>
                </button>
              )}
            </div>

            {!canPurgeLegacy && inventory?.hasAnyLegacyV1Data && (
              <div className="text-[11px] text-rose-800 font-medium">
                Requisitos pendentes:{' '}
                {!lastBackupAt && 'exportar backup JSON'}
                {!lastBackupAt && !inventory?.allMigrated && ' · '}
                {!inventory?.allMigrated && 'concluir migração de todos os itens pendentes para V2'}
              </div>
            )}

            {inventory && !inventory.hasAnyLegacyV1Data && (
              <div className="text-xs text-emerald-800 font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span>Nenhuma coleção legada V1 restante no Firestore.</span>
              </div>
            )}

            {isPurgeConfirmOpen && (
              <div className="p-3 bg-white border border-rose-300 rounded-lg space-y-2.5">
                <p className="text-xs text-rose-950 font-semibold">
                  Confirma a remoção definitiva das coleções antigas (years/*/notifications, minutasAndamento, minutasVistoria, textTemplates, funesbomTemplates)?
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsPurgeConfirmOpen(false)}
                    disabled={isRunningTask}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleExecutePurge}
                    disabled={isRunningTask}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {isRunningTask ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Confirmar Limpeza V1</span>
                  </button>
                </div>
              </div>
            )}
          </section>
            </>
          )}
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={isRunningTask || isSupabaseImporting}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
