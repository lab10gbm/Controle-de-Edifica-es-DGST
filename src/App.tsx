import React, { Suspense, lazy, useCallback, useState, useEffect, useMemo, useRef } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { Unsubscribe } from 'firebase/firestore';
import { BuildingNotification, FilterState, ResumoAnualKPI } from './types';
import { Header } from './components/Header';
import { FilterBar } from './components/FilterBar';
import { NotificationTable } from './components/NotificationTable';
import { RecordModal } from './components/RecordModal';
import { AuthGate } from './components/AuthGate';
import { ToastContainer, ToastMessage } from './components/Toast';
import { LOCALIZACAO_LIST } from './data/initialData';
import { exportToCSV, calcularPrazoProcesso, resolveProcessStatusDisplay, formatCpfCnpj, extractProcessoNumero, parseProcessoE27, formatProcesso, formatProcessoNumeroAno, adicionarDiasAData } from './utils/helpers';
import {
  cleanProcessLinkValue,
  computeLinkBackfillUpdates,
  getRecordYearAndNumber,
  parseProcessLinkRef,
} from './utils/processLinks';
import {
  buildAvailableClassificationOptions,
  matchesClassificationFilter,
  matchesTipoProcessoFilter,
  resolveProcessClassification,
} from './utils/processGrouping';
import { auth, firebaseConfig, isAuthorizedUser, signOutFirebase } from './firebase';
import {
  buildFullBackupPayloadFromSupabase,
  batchImportNotificationsToFirestore,
  clearYearNotificationsInFirestore,
  DEFAULT_OPERATOR_UID,
  deleteNotificationFromFirestore,
  DossierClassificationMeta,
  ensureUserProfile,
  fetchDossierClassificationsForIds,
  fetchNotificationsForYearOnce,
  fetchYearBucketsOnce,
  FirestoreDiagnosticReport,
  hydrateProcessoDetails,
  inferAnoExercicio,
  runFirestoreDiagnostic,
  saveNotificationToFirestore,
  searchProcessosGlobal,
  subscribeToEstatisticasAnuais,
  subscribeToNotificationsForYear,
  subscribeToYearBuckets,
  syncDgstCorrelationToFirestore,
  updateHistoricoAndDetailsInFirestore,
  WORKSPACE_ID,
} from './services/supabaseNotifications';
import {
  ShieldCheck,
  Trash2,
  AlertTriangle,
  X,
  CloudUpload,
  Loader2,
  BarChart3,
  Layers,
  FileWarning,
  ArrowLeftRight,
  FileText,
  ClipboardList,
  ClipboardCheck,
  RefreshCw,
  Stethoscope,
  Radio,
  CheckCircle2,
  Landmark,
} from 'lucide-react';
import {
  DgstInboxModal,
  DgstActivityLogItem,
  PendingNewDgstGroup,
} from './components/DgstInboxModal';
import {
  DgstIngestQueueItem,
  buildNewNotificationFromDgst,
  findMatchingProcessForDgst,
  getDgstBlockLabel,
  mergeDgstIntoNotification,
  mergeParsedDgstPayloads,
  parseDgstTampermonkeyPayload,
  parseRawObmReportToPayload,
} from './utils/dgstTampermonkey';
import { FiscalizacaoRecord } from './types/fiscalizacao';
import { ProcessTextTemplate } from './types/textTemplate';
import { FunesbomTemplate } from './types/funesbomTemplate';
import { MinutaAndamentoItem, MinutaVistoriaItem } from './types/minuta';
import {
  batchImportFiscalizacoesToFirestore,
  clearAllFiscalizacoesInFirestore,
  deleteFiscalizacaoFromFirestore,
  saveFiscalizacaoToFirestore,
  subscribeToFiscalizacoes,
} from './services/supabaseFiscalizacoes';
import {
  deleteTextTemplateFromFirestore,
  saveTextTemplateToFirestore,
  subscribeToTextTemplates,
  deleteFunesbomTemplateFromFirestore,
  saveFunesbomTemplateToFirestore,
  subscribeToFunesbomTemplates,
} from './services/supabaseModelos';
import {
  archiveCompletedMinutas,
  checkIsDiretorAnalise,
  createMinutaAndamento,
  deleteMinutaAndamento,
  subscribeToMinutasAndamento,
  updateMinutaDiretriz,
  updateMinutaExecucaoEquipe,
  archiveCompletedMinutasVistoria,
  createMinutaVistoria,
  deleteMinutaVistoria,
  subscribeToMinutasVistoria,
  updateMinutaVistoriaDiretriz,
  updateMinutaVistoriaExecucaoEquipe,
} from './services/supabaseMinutas';

const PrintReportModal = lazy(() =>
  import('./components/PrintReportModal').then((m) => ({ default: m.PrintReportModal }))
);
const ImportCsvModal = lazy(() =>
  import('./components/ImportCsvModal').then((m) => ({ default: m.ImportCsvModal }))
);
const DgstSyncModal = lazy(() =>
  import('./components/DgstSyncModal').then((m) => ({ default: m.DgstSyncModal }))
);
const StatisticalReportDashboard = lazy(() =>
  import('./components/StatisticalReportDashboard').then((m) => ({
    default: m.StatisticalReportDashboard,
  }))
);
const FiscalizacoesWorkspace = lazy(() =>
  import('./components/fiscalizacao/FiscalizacoesWorkspace').then((m) => ({
    default: m.FiscalizacoesWorkspace,
  }))
);
const FiscalizacaoStatisticalDashboard = lazy(() =>
  import('./components/fiscalizacao/FiscalizacaoStatisticalDashboard').then((m) => ({
    default: m.FiscalizacaoStatisticalDashboard,
  }))
);
const TextModelsWorkspace = lazy(() =>
  import('./components/TextModelsWorkspace').then((m) => ({
    default: m.TextModelsWorkspace,
  }))
);
const FunesbomWorkspace = lazy(() =>
  import('./components/FunesbomWorkspace').then((m) => ({
    default: m.FunesbomWorkspace,
  }))
);
const MinutaAndamentoWorkspace = lazy(() =>
  import('./components/MinutaAndamentoWorkspace').then((m) => ({
    default: m.MinutaAndamentoWorkspace,
  }))
);
const MinutaVistoriaWorkspace = lazy(() =>
  import('./components/MinutaVistoriaWorkspace').then((m) => ({
    default: m.MinutaVistoriaWorkspace,
  }))
);
const MigrationAssistantModal = lazy(() =>
  import('./components/MigrationAssistantModal').then((m) => ({
    default: m.MigrationAssistantModal,
  }))
);

const LazySectionFallback = (
  <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-2.5 text-sm text-slate-600 shadow-xs">
    <Loader2 className="w-4 h-4 animate-spin text-red-700" />
    <span>Carregando módulo...</span>
  </div>
);

const STORAGE_KEY = 'cbmerj_sst_notificacoes_v8_clean';
// Login Google desativado e login via Bravo temporariamente desativado (altere para true para reativar o AuthGate do Bravo)
export const AUTH_GATE_ENABLED = false;

const normalizeLocationFilterValue = (loc?: string): string => {
  const clean = (loc || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (!clean || clean === 'PROTOCOLO') return 'PROTOCOLO';
  if (clean === 'PASTA INTERNET' || clean === 'PRANCHETA' || clean === 'INTERNET') return 'INTERNET';
  if (
    clean === 'CX AUTORIZACOES' ||
    clean === 'CX DE AUTORIZACOES' ||
    clean === 'CAIXA AUTORIZACOES' ||
    clean === 'CAIXA DE AUTORIZACOES'
  ) {
    return 'CX AUTORIZAÇÕES';
  }
  if (clean === 'DIR. DIVISAO' || clean === 'DIR DIVISAO') return 'DIR. DIVISÃO';
  return clean;
};

export default function App() {
  // Auth State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [sessionDisplayLabel, setSessionDisplayLabel] = useState<string | null>(
    AUTH_GATE_ENABLED ? null : 'Acesso Direto · SST 10º GBM'
  );
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const effectiveUid = AUTH_GATE_ENABLED ? user?.uid || '' : DEFAULT_OPERATOR_UID;
  const canAccessDatabase = authReady && (AUTH_GATE_ENABLED ? Boolean(user) : true);

  if (fatalError) {
    throw fatalError;
  }

  // Year Partitioning State (preserva 2026, prepara 2027+, economiza leituras diárias no Spark)
  const currentYear = String(new Date().getFullYear());
  const [selectedYear, setSelectedYear] = useState<string>(currentYear);
  const [fiscalizacaoYear, setFiscalizacaoYear] = useState<string>(currentYear);
  const [remoteYears, setRemoteYears] = useState<string[]>([]);
  const hasManualYearSelectionRef = useRef<boolean>(false);

  const handleSelectNotificationYear = useCallback((year: string) => {
    hasManualYearSelectionRef.current = true;
    setSelectedYear(year);
  }, []);

  // Cloud Notifications State
  const [notifications, setNotifications] = useState<BuildingNotification[]>([]);
  const [extraYearsCache, setExtraYearsCache] = useState<Record<string, BuildingNotification[]>>({});
  const [annualKPIs, setAnnualKPIs] = useState<ResumoAnualKPI[]>([]);
  const [dualReadVersion, setDualReadVersion] = useState<number>(0);
  const [isMigrationModalOpen, setIsMigrationModalOpen] = useState<boolean>(false);
  const [migrationModalTab, setMigrationModalTab] = useState<'firestore' | 'supabase'>('firestore');
  const [hydratingIds, setHydratingIds] = useState<Set<string>>(() => new Set());
  const hydratedByIdRef = useRef<Map<string, BuildingNotification>>(new Map());
  const hydratingPromisesRef = useRef<Map<string, Promise<BuildingNotification>>>(new Map());
  const [globalSearchResults, setGlobalSearchResults] = useState<BuildingNotification[] | null>(null);
  const [isGlobalSearching, setIsGlobalSearching] = useState<boolean>(false);
  const [globalSearchNotice, setGlobalSearchNotice] = useState<string | null>(null);
  const [isLoadingAllYears, setIsLoadingAllYears] = useState<boolean>(false);
  const [hasLoadedAllYears, setHasLoadedAllYears] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [hasInitialNotificationsLoaded, setHasInitialNotificationsLoaded] = useState<boolean>(false);
  const [diagnosticReport, setDiagnosticReport] = useState<FirestoreDiagnosticReport | null>(null);
  const [isRunningDiagnostic, setIsRunningDiagnostic] = useState<boolean>(false);
  const [isForcingServerRead, setIsForcingServerRead] = useState<boolean>(false);
  const [syncFallbackNote, setSyncFallbackNote] = useState<string | null>(null);

  // Fiscalizações / Notificações State (Módulo independente)
  const [fiscalizacoes, setFiscalizacoes] = useState<FiscalizacaoRecord[]>([]);
  const [isFiscalizacoesLoading, setIsFiscalizacoesLoading] = useState<boolean>(false);
  const [hasActivatedNotificacoesTab, setHasActivatedNotificacoesTab] = useState<boolean>(false);

  // Modelos de Textos State
  const [textTemplates, setTextTemplates] = useState<ProcessTextTemplate[]>([]);
  const [isTextTemplatesLoading, setIsTextTemplatesLoading] = useState<boolean>(false);
  const [hasActivatedModelosTab, setHasActivatedModelosTab] = useState<boolean>(false);

  // Modelos FUNESBOM State
  const [funesbomTemplates, setFunesbomTemplates] = useState<FunesbomTemplate[]>([]);
  const [isFunesbomTemplatesLoading, setIsFunesbomTemplatesLoading] = useState<boolean>(false);
  const [hasActivatedFunesbomTab, setHasActivatedFunesbomTab] = useState<boolean>(false);

  // Minuta de Andamento e Minuta de Vistoria/Notificação State
  const [minutasAndamento, setMinutasAndamento] = useState<MinutaAndamentoItem[]>([]);
  const [isMinutasLoading, setIsMinutasLoading] = useState<boolean>(false);
  const [minutasVistoria, setMinutasVistoria] = useState<MinutaVistoriaItem[]>([]);
  const [isMinutasVistoriaLoading, setIsMinutasVistoriaLoading] = useState<boolean>(false);
  const [isDiretorAnalise, setIsDiretorAnalise] = useState<boolean>(false);

  // Legacy localStorage detection for one-click cloud migration
  const [legacyLocalRecords, setLegacyLocalRecords] = useState<BuildingNotification[]>(() => {
    try {
      localStorage.removeItem('cbmerj_sst_notificacoes_v7');
      localStorage.removeItem('cbmerj_sst_notificacoes_v6');
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore parse errors
    }
    return [];
  });
  const [isMigratingLocal, setIsMigratingLocal] = useState(false);

  const availableYears = useMemo(() => {
    const set = new Set<string>(['2026', '2027', currentYear, ...remoteYears]);
    return Array.from(set)
      .filter((y) => /^\d{4}$/.test(y))
      .sort();
  }, [remoteYears, currentYear]);

  const availableFiscalizacaoYears = useMemo(() => {
    const set = new Set<string>([currentYear]);
    for (const r of fiscalizacoes) {
      if (r.anoExpedicao && /^\d{4}$/.test(r.anoExpedicao)) {
        set.add(r.anoExpedicao);
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [fiscalizacoes, currentYear]);

  // Monitor Firebase Authentication (desativado por ora quando AUTH_GATE_ENABLED = false)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!AUTH_GATE_ENABLED) {
        if (firebaseUser) {
          await signOutFirebase().catch(() => {});
        }
        setUser(null);
        setSessionDisplayLabel('Acesso Direto · SST 10º GBM');
        setIsDiretorAnalise(true);
        setAuthReady(true);
        return;
      }

      if (!firebaseUser) {
        setUser(null);
        setSessionDisplayLabel(null);
        setAuthReady(true);
        setNotifications([]);
        setRemoteYears([]);
        setFiscalizacoes([]);
        setHasActivatedNotificacoesTab(false);
        setTextTemplates([]);
        setHasActivatedModelosTab(false);
        setMinutasAndamento([]);
        setIsDiretorAnalise(false);
        setDiagnosticReport(null);
        setSyncFallbackNote(null);
        return;
      }

      if (!isAuthorizedUser(firebaseUser)) {
        await signOutFirebase().catch(() => {});
        setUser(null);
        setSessionDisplayLabel(null);
        setAuthReady(true);
        setNotifications([]);
        setRemoteYears([]);
        setIsDiretorAnalise(false);
        return;
      }

      let bravoClaims: { rg?: string; name?: string; isAdmin?: boolean } | undefined;
      try {
        const tokenResult = await firebaseUser.getIdTokenResult();
        const claims = tokenResult?.claims || {};
        const isBravoSession = claims.bravoAuth === true && typeof claims.rg === 'string';

        if (firebaseUser.providerData.length === 0 && !isBravoSession) {
          await signOutFirebase().catch(() => {});
          setUser(null);
          setSessionDisplayLabel(null);
          setAuthReady(true);
          setNotifications([]);
          setRemoteYears([]);
          setIsDiretorAnalise(false);
          return;
        }

        if (isBravoSession) {
          bravoClaims = {
            rg: String(claims.rg),
            name: typeof claims.name === 'string' ? claims.name : undefined,
            isAdmin: Boolean(claims.isAdmin),
          };
        }
      } catch {
        // fallback para dados básicos do usuário caso a leitura do token falhe momentaneamente
      }

      const label =
        firebaseUser.email ||
        (bravoClaims?.rg
          ? `${bravoClaims.name ? `${bravoClaims.name} · ` : ''}RG ${bravoClaims.rg}`
          : firebaseUser.displayName || firebaseUser.uid);

      try {
        await ensureUserProfile(firebaseUser, bravoClaims);
      } catch (err) {
        setUser(firebaseUser);
        setSessionDisplayLabel(label);
        setAuthReady(true);
        setFatalError(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      const diretorFlag = await checkIsDiretorAnalise(
        firebaseUser.uid,
        firebaseUser.email,
        firebaseUser.emailVerified,
        bravoClaims
      );

      setIsDiretorAnalise(diretorFlag);
      setUser(firebaseUser);
      setSessionDisplayLabel(label);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  // Listen to existing year buckets after initialization is ready
  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid) return;
    let unsub: Unsubscribe | undefined;
    try {
      unsub = subscribeToYearBuckets(
        effectiveUid,
        (years) => {
          setRemoteYears(years);
          if (years.length > 0 && !hasManualYearSelectionRef.current) {
            setSelectedYear((prev) =>
              prev !== 'TODOS' && !years.includes(prev) ? years[years.length - 1] : prev
            );
          }
        },
        (err) => {
          setIsSyncing(false);
          setFatalError(err);
        }
      );
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
    return () => {
      unsub?.();
    };
  }, [canAccessDatabase, effectiveUid, dualReadVersion]);

  // Listen to consolidated annual KPI summaries (V2)
  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid) return;
    let unsub: Unsubscribe | undefined;
    try {
      unsub = subscribeToEstatisticasAnuais(
        (kpis) => setAnnualKPIs(kpis),
        () => {
          // ignore non-blocking KPI subscription failure
        }
      );
    } catch {
      // ignore
    }
    return () => {
      unsub?.();
    };
  }, [canAccessDatabase, effectiveUid]);

  const applyHydrationCache = useCallback((items: BuildingNotification[]): BuildingNotification[] => {
    return items.map((item) => {
      if (item._hydrated !== false) return item;
      const cached = hydratedByIdRef.current.get(item.id);
      if (
        cached &&
        cached._hydrated === true &&
        cached.atualizadoEm === item.atualizadoEm &&
        (cached.totalHistorico ?? cached.historico.length) === (item.totalHistorico ?? 0)
      ) {
        return {
          ...item,
          historico: cached.historico,
          dadosDgst: cached.dadosDgst || item.dadosDgst,
          _hydrated: true,
        };
      }
      return item;
    });
  }, []);

  // Listen to notifications for the selected year (or all discovered years)
  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid) return;

    let cancelled = false;
    setIsSyncing(true);
    setSyncFallbackNote(null);
    const unsubs: Unsubscribe[] = [];
    const recordsByYear = new Map<string, BuildingNotification[]>();
    const serverConfirmedYears = new Set<string>();

    const targetYears =
      selectedYear === 'TODOS'
        ? Array.from(
            new Set(
              remoteYears.length > 0
                ? [...remoteYears, currentYear]
                : ['2026', '2027', currentYear]
            )
          ).filter((y) => /^\d{4}$/.test(y))
        : [selectedYear];

    const flushMerged = (markSynced: boolean) => {
      if (cancelled) return;
      const merged: BuildingNotification[] = [];
      recordsByYear.forEach((arr) => merged.push(...arr));
      setNotifications(applyHydrationCache(merged));
      if (markSynced) {
        setIsSyncing(false);
        setHasInitialNotificationsLoaded(true);
      }
    };

    let activeCount = 0;
    const queue = [...targetYears];
    const CONCURRENCY = targetYears.length > 1 ? 2 : 1;

    const startNext = () => {
      while (!cancelled && activeCount < CONCURRENCY && queue.length > 0) {
        const yr = queue.shift()!;
        activeCount += 1;
        let settled = false;
        const markSettled = () => {
          if (settled) return;
          settled = true;
          activeCount = Math.max(0, activeCount - 1);
          startNext();
        };

        const unsub = subscribeToNotificationsForYear(
          effectiveUid,
          yr,
          (items) => {
            recordsByYear.set(yr, applyHydrationCache(items));
            flushMerged(true);
            markSettled();
          },
          (err) => {
            markSettled();
            if (cancelled) return;
            setIsSyncing(false);
            setHasInitialNotificationsLoaded(true);
            setSyncFallbackNote(
              `Falha temporária ao carregar o exercício ${yr} no Supabase: ${err.message}`
            );
          },
          ({ fromCache }) => {
            if (!fromCache) {
              serverConfirmedYears.add(yr);
            }
          }
        );
        unsubs.push(unsub);
      }
    };

    try {
      if (targetYears.length === 0) {
        setNotifications([]);
        setIsSyncing(false);
        setHasInitialNotificationsLoaded(true);
      } else {
        startNext();
      }
    } catch (err) {
      setIsSyncing(false);
      setHasInitialNotificationsLoaded(true);
      setSyncFallbackNote(err instanceof Error ? err.message : String(err));
    }

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [canAccessDatabase, effectiveUid, selectedYear, remoteYears, currentYear, dualReadVersion, applyHydrationCache]);

  const loadAllYearsForComparison = useCallback(
    async (forceRefresh = false) => {
      if (!canAccessDatabase || !effectiveUid) return;
      if (selectedYear === 'TODOS' && !forceRefresh) {
        setHasLoadedAllYears(true);
        return;
      }
      if (isLoadingAllYears) return;
      if (hasLoadedAllYears && !forceRefresh) return;

      setIsLoadingAllYears(true);
      try {
        const discoveredYears = await fetchYearBucketsOnce(effectiveUid, forceRefresh).catch(
          () => []
        );
        if (discoveredYears.length > 0) {
          setRemoteYears((prev) =>
            JSON.stringify(prev) === JSON.stringify(discoveredYears) ? prev : discoveredYears
          );
        }
        const combinedYears = Array.from(new Set([...remoteYears, ...discoveredYears]));
        const yearsToFetch = Array.from(
          new Set(
            combinedYears.length > 0
              ? [...combinedYears, currentYear]
              : ['2026', '2027', currentYear]
          )
        )
          .filter((y) => /^\d{4}$/.test(y) && (forceRefresh || y !== selectedYear))
          .sort();

        const results: Array<{ yr: string; items: BuildingNotification[] }> = [];
        const COMPARE_CONCURRENCY = 2;
        for (let i = 0; i < yearsToFetch.length; i += COMPARE_CONCURRENCY) {
          const wave = yearsToFetch.slice(i, i + COMPARE_CONCURRENCY);
          const waveResults = await Promise.all(
            wave.map(async (yr) => ({
              yr,
              items: await fetchNotificationsForYearOnce(effectiveUid, yr, forceRefresh).catch(
                () => [] as BuildingNotification[]
              ),
            }))
          );
          results.push(...waveResults);
        }

        setExtraYearsCache((prev) => {
          const next = forceRefresh ? {} : { ...prev };
          for (const { yr, items } of results) {
            next[yr] = items;
          }
          return next;
        });
        setHasLoadedAllYears(true);
      } finally {
        setIsLoadingAllYears(false);
      }
    },
    [
      canAccessDatabase,
      effectiveUid,
      selectedYear,
      isLoadingAllYears,
      hasLoadedAllYears,
      remoteYears,
      currentYear,
    ]
  );

  const allYearsNotifications = useMemo(() => {
    if (selectedYear === 'TODOS') return notifications;
    const byKey = new Map<string, BuildingNotification>();
    Object.entries(extraYearsCache).forEach(([yr, list]) => {
      if (yr === selectedYear) return;
      for (const item of list) {
        const key = `${inferAnoExercicio(item, yr)}::${item.id}`;
        byKey.set(key, item);
      }
    });
    for (const item of notifications) {
      const key = `${inferAnoExercicio(item, selectedYear)}::${item.id}`;
      byKey.set(key, item);
    }
    return Array.from(byKey.values());
  }, [notifications, extraYearsCache, selectedYear]);

  // Aplica no Firestore os 2 ajustes solicitados do confronto (64442 -> DIR. DIVISÃO e cadastro 73456/2026)
  const hasAppliedOpen42FixRef = useRef(false);
  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid || isSyncing || notifications.length === 0) return;
    if (selectedYear !== '2026' && selectedYear !== 'TODOS') return;
    if (hasAppliedOpen42FixRef.current) return;

    const normLoc = (s?: string) =>
      (s || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ');

    let alreadyFixed64442 = false;
    try {
      alreadyFixed64442 = localStorage.getItem('cbmerj_sst_open42_64442_fixed') === '1';
    } catch {
      alreadyFixed64442 = false;
    }

    const rec64442 = notifications.find(
      (n) => n.numero === 64442 || extractProcessoNumero(n.processo) === 64442
    );
    const loc64442 = normLoc(rec64442?.detalhesSST?.localizacao);
    const needsFix64442 = Boolean(
      !alreadyFixed64442 &&
        rec64442 &&
        !rec64442.detalhesSST?.dataPronto &&
        ['PASTA INTERNET', 'INTERNET', 'PRANCHETA'].includes(loc64442)
    );

    const has73456 = notifications.some(
      (n) => n.numero === 73456 || extractProcessoNumero(n.processo) === 73456
    );
    let alreadyCreated73456 = false;
    try {
      alreadyCreated73456 = localStorage.getItem('cbmerj_sst_open42_73456_created') === '1';
    } catch {
      alreadyCreated73456 = false;
    }
    const needsCreate73456 = !has73456 && !alreadyCreated73456;

    if (!needsFix64442 && !needsCreate73456) {
      hasAppliedOpen42FixRef.current = true;
      return;
    }

    hasAppliedOpen42FixRef.current = true;

    (async () => {
      const appliedActions: string[] = [];
      const todayBR = new Date().toLocaleDateString('pt-BR');
      const nowTimeBR = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const nowISO = new Date().toISOString();

      try {
        if (needsFix64442 && rec64442) {
          const updated64442: BuildingNotification = {
            ...rec64442,
            detalhesSST: {
              ...(rec64442.detalhesSST || {}),
              localizacao: 'DIR. DIVISÃO',
            },
            observacoes: (rec64442.observacoes || '').replace(/PASTA INTERNET/gi, 'DIR. DIVISÃO'),
            historico: [
              {
                id: `log-fix-64442-${Date.now()}`,
                data: `${todayBR} ${nowTimeBR}`,
                autor: 'Confronto DGST',
                acao: 'Ajuste de Localização',
                detalhes:
                  'Localização alterada de PASTA INTERNET para DIR. DIVISÃO conforme Relatório de Processos em Aberto DGST (19/11/2026).',
              },
              ...(rec64442.historico || []),
            ].slice(0, 150),
            atualizadoEm: nowISO,
          };
          const yr64442 = inferAnoExercicio(rec64442, '2026');
          await saveNotificationToFirestore(effectiveUid, updated64442, true, yr64442, yr64442);
          try {
            localStorage.setItem('cbmerj_sst_open42_64442_fixed', '1');
          } catch {
            // ignore
          }
          appliedActions.push('64442/2026 movido para DIR. DIVISÃO');
        }

        if (needsCreate73456) {
          const entradaBR = '19/11/2026';
          const prazoLimiteBR = adicionarDiasAData(entradaBR, 30).dataBR;
          const record73456: BuildingNotification = {
            id: 'proc-73456-11220-2026',
            numero: 73456,
            processo: 'E27/73456/11220/2026',
            processoAdministrativo: 'E27/73456/11220/2026',
            codigoDocumento: 'Processo E27/73456/11220/2026',
            edificacao: 'GISELE SPERANDIO DOS',
            requerente: 'GISELE SPERANDIO DOS',
            tipoProcesso: 'LAUDO DE EXIGENCIAS',
            origem: 'ANGRA DOS REIS',
            status: 'EM ANÁLISE',
            tipoDocumento: 'Notificação',
            obm: '10º GBM - ANGRA DOS REIS',
            dataExpedicao: entradaBR,
            dataEntrada: entradaBR,
            dataValidade: prazoLimiteBR,
            dataTramite: prazoLimiteBR,
            oculto: false,
            detalhesSST: {
              codigo: '11220',
              dataBase: '30',
              entradaSST: entradaBR,
              entradaOBM: entradaBR,
              situacao: 'EM ANÁLISE',
              localizacao: 'PROTOCOLO',
            },
            endereco: {
              logradouro: '',
              numero: '',
              bairro: '',
              municipio: 'Angra dos Reis',
            },
            proprietario: {
              nomeOuRazaoSocial: 'GISELE SPERANDIO DOS',
              cpfOuCnpj: '',
              telefone: '',
              email: '',
            },
            fiscalResponsavel: '',
            matriculaFiscal: '',
            exigencias: [],
            observacoes:
              'Incluído via Relatório de Processos em Aberto DGST (19/11/2026). Status no sistema DGST: Arquivo.',
            historico: [
              {
                id: `log-new-73456-${Date.now()}`,
                data: `${todayBR} ${nowTimeBR}`,
                autor: 'Confronto DGST',
                acao: 'Cadastro de Processo em Aberto',
                detalhes:
                  'Processo E27/73456/11220/2026 (GISELE SPERANDIO DOS) incluído a partir do Relatório de Processos em Aberto (19/11/2026).',
              },
            ],
            criadoEm: nowISO,
            atualizadoEm: nowISO,
            anoExercicio: '2026',
          };
          await saveNotificationToFirestore(effectiveUid, record73456, false, '2026');
          try {
            localStorage.setItem('cbmerj_sst_open42_73456_created', '1');
          } catch {
            // ignore
          }
          appliedActions.push('73456/2026 cadastrado');
        }

        if (appliedActions.length > 0) {
          addToast(
            'success',
            'Ajustes aplicados no Firestore!',
            appliedActions.join(' · ')
          );
        }
      } catch (err) {
        console.error('Falha não-bloqueante ao aplicar ajustes iniciais no Firestore:', err);
        addToast(
          'warning',
          'Ajuste automático pendente',
          'Não foi possível gravar o ajuste automático inicial. Você pode continuar usando o sistema normalmente.'
        );
      }
    })();
  }, [canAccessDatabase, effectiveUid, isSyncing, notifications, selectedYear]);

  // Sincronização idempotente de vínculos bidirecionais (PROCESSO ANTIGO <-> PROCESSO SEGUINTE) no Firestore
  const hasAppliedProcessLinksRef = useRef(false);
  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid || isSyncing || notifications.length === 0) return;
    if (selectedYear !== '2026' && selectedYear !== 'TODOS') return;
    if (hasAppliedProcessLinksRef.current) return;

    let alreadyDone = false;
    try {
      alreadyDone = localStorage.getItem('cbmerj_sst_process_links_backfill_v1') === '1';
    } catch {
      alreadyDone = false;
    }

    const updates = computeLinkBackfillUpdates(notifications);
    if (updates.length === 0) {
      hasAppliedProcessLinksRef.current = true;
      if (!alreadyDone) {
        try {
          localStorage.setItem('cbmerj_sst_process_links_backfill_v1', '1');
        } catch {
          // ignore
        }
      }
      return;
    }

    hasAppliedProcessLinksRef.current = true;

    (async () => {
      try {
        const res = await syncDgstCorrelationToFirestore(effectiveUid, updates, [], selectedYear);
        try {
          localStorage.setItem('cbmerj_sst_process_links_backfill_v1', '1');
        } catch {
          // ignore
        }
        if (res.updatedCount > 0) {
          addToast(
            'success',
            'Vínculos entre processos sincronizados!',
            `${res.updatedCount} processo(s) conectado(s) bidirecionalmente no Firestore.`
          );
        }
      } catch (err) {
        console.error('Falha não-bloqueante ao sincronizar vínculos entre processos:', err);
        addToast(
          'warning',
          'Vínculos automáticos pendentes',
          'Alguns vínculos automáticos entre processos não puderam ser atualizados agora, mas seus dados estão preservados.'
        );
      }
    })();
  }, [canAccessDatabase, effectiveUid, isSyncing, notifications, selectedYear]);

  // Filters State
  const defaultFilters: FilterState = {
    dataInicial: '',
    dataFinal: '',
    obm: '',
    status: '',
    localizacao: '',
    tipoProcesso: '',
    classificacao: '',
    vencimento: 'todos',
    ordenacaoCampo: 'numero',
    ordenacaoDirecao: 'asc',
    termoBusca: '',
    mostrarOcultos: false,
  };

  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [dossierClassifications, setDossierClassifications] = useState<
    Map<string, DossierClassificationMeta>
  >(() => new Map());
  const [isLoadingClassifications, setIsLoadingClassifications] = useState(false);
  const [classificationRefreshTick, setClassificationRefreshTick] = useState(0);
  const queriedDossierVersionRef = useRef<Map<string, string>>(new Map());

  // Active Workspace View ('listagem' | 'modelos' | 'minuta')
  const [activeView, setActiveView] = useState<'listagem' | 'modelos' | 'minuta'>('listagem');
  const [listagemSubTab, setListagemSubTab] = useState<
    'processos' | 'fiscalizacoes' | 'relatorios'
  >('processos');
  const [reportModality, setReportModality] = useState<'processos' | 'fiscalizacao'>('processos');
  const [modelosSubTab, setModelosSubTab] = useState<'processuais' | 'funesbom'>('processuais');
  const [minutaSubTab, setMinutaSubTab] = useState<'processual' | 'vistoria'>('processual');

  // Assinatura global em tempo real de Fiscalizações / Notificações (com cache persistente local no Firestore)
  useEffect(() => {
    if (canAccessDatabase && !hasActivatedNotificacoesTab) {
      setHasActivatedNotificacoesTab(true);
    }
  }, [canAccessDatabase, hasActivatedNotificacoesTab]);

  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid || !hasActivatedNotificacoesTab) return;
    setIsFiscalizacoesLoading(true);
    let unsub: Unsubscribe | undefined;
    const safetyTimer = window.setTimeout(() => setIsFiscalizacoesLoading(false), 3500);
    try {
      unsub = subscribeToFiscalizacoes(
        effectiveUid,
        (items) => {
          window.clearTimeout(safetyTimer);
          setFiscalizacoes(items);
          setIsFiscalizacoesLoading(false);
        },
        (err) => {
          window.clearTimeout(safetyTimer);
          setIsFiscalizacoesLoading(false);
          setFatalError(err);
        }
      );
    } catch (err) {
      window.clearTimeout(safetyTimer);
      setIsFiscalizacoesLoading(false);
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
    return () => {
      window.clearTimeout(safetyTimer);
      unsub?.();
    };
  }, [canAccessDatabase, effectiveUid, hasActivatedNotificacoesTab, dualReadVersion]);

  // Assinatura sob demanda dos Modelos de Textos salvos no Firestore
  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid || !hasActivatedModelosTab) return;
    setIsTextTemplatesLoading(true);
    let unsub: Unsubscribe | undefined;
    const safetyTimer = window.setTimeout(() => setIsTextTemplatesLoading(false), 3500);
    try {
      unsub = subscribeToTextTemplates(
        effectiveUid,
        (items) => {
          window.clearTimeout(safetyTimer);
          setTextTemplates(items);
          setIsTextTemplatesLoading(false);
        },
        (err) => {
          window.clearTimeout(safetyTimer);
          setIsTextTemplatesLoading(false);
          setFatalError(err);
        }
      );
    } catch (err) {
      window.clearTimeout(safetyTimer);
      setIsTextTemplatesLoading(false);
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
    return () => {
      window.clearTimeout(safetyTimer);
      unsub?.();
    };
  }, [canAccessDatabase, effectiveUid, hasActivatedModelosTab, dualReadVersion]);

  // Assinatura sob demanda dos Modelos FUNESBOM salvos no Firestore
  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid || !hasActivatedFunesbomTab) return;
    setIsFunesbomTemplatesLoading(true);
    let unsub: Unsubscribe | undefined;
    const safetyTimer = window.setTimeout(() => setIsFunesbomTemplatesLoading(false), 3500);
    try {
      unsub = subscribeToFunesbomTemplates(
        effectiveUid,
        (items) => {
          window.clearTimeout(safetyTimer);
          setFunesbomTemplates(items);
          setIsFunesbomTemplatesLoading(false);
        },
        (err) => {
          window.clearTimeout(safetyTimer);
          setIsFunesbomTemplatesLoading(false);
          setFatalError(err);
        }
      );
    } catch (err) {
      window.clearTimeout(safetyTimer);
      setIsFunesbomTemplatesLoading(false);
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
    return () => {
      window.clearTimeout(safetyTimer);
      unsub?.();
    };
  }, [canAccessDatabase, effectiveUid, hasActivatedFunesbomTab, dualReadVersion]);

  // Assinatura em tempo real do mural compartilhado "Minuta de Andamento"
  useEffect(() => {
    if (!canAccessDatabase) return;
    setIsMinutasLoading(true);
    let unsub: Unsubscribe | undefined;
    const safetyTimer = window.setTimeout(() => setIsMinutasLoading(false), 3500);
    try {
      unsub = subscribeToMinutasAndamento(
        (items) => {
          window.clearTimeout(safetyTimer);
          setMinutasAndamento(items);
          setIsMinutasLoading(false);
        },
        (err) => {
          window.clearTimeout(safetyTimer);
          setIsMinutasLoading(false);
          console.error('Falha ao assinar Minuta de Andamento:', err);
        }
      );
    } catch (err) {
      window.clearTimeout(safetyTimer);
      setIsMinutasLoading(false);
      console.error('Falha ao assinar Minuta de Andamento:', err);
    }
    return () => {
      window.clearTimeout(safetyTimer);
      unsub?.();
    };
  }, [canAccessDatabase, dualReadVersion]);

  const minutasPendentesCount = useMemo(
    () => minutasAndamento.filter((m) => !m.arquivado && m.statusExecucao === 'PENDENTE').length,
    [minutasAndamento]
  );

  // Assinatura em tempo real do mural compartilhado "Minuta de Vistoria/Notificação"
  useEffect(() => {
    if (!canAccessDatabase) return;
    setIsMinutasVistoriaLoading(true);
    let unsub: Unsubscribe | undefined;
    const safetyTimer = window.setTimeout(() => setIsMinutasVistoriaLoading(false), 3500);
    try {
      unsub = subscribeToMinutasVistoria(
        (items) => {
          window.clearTimeout(safetyTimer);
          setMinutasVistoria(items);
          setIsMinutasVistoriaLoading(false);
        },
        (err) => {
          window.clearTimeout(safetyTimer);
          setIsMinutasVistoriaLoading(false);
          console.error('Falha ao assinar Minuta de Vistoria/Notificação:', err);
        }
      );
    } catch (err) {
      window.clearTimeout(safetyTimer);
      setIsMinutasVistoriaLoading(false);
      console.error('Falha ao assinar Minuta de Vistoria/Notificação:', err);
    }
    return () => {
      window.clearTimeout(safetyTimer);
      unsub?.();
    };
  }, [canAccessDatabase, dualReadVersion]);

  const minutasVistoriaPendentesCount = useMemo(
    () => minutasVistoria.filter((m) => !m.arquivado && m.statusExecucao === 'PENDENTE').length,
    [minutasVistoria]
  );

  const totalMinutasPendentesCount = minutasPendentesCount + minutasVistoriaPendentesCount;

  // Modals & Print State
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<BuildingNotification | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isDgstSyncModalOpen, setIsDgstSyncModalOpen] = useState(false);
  const [dgstSeedCsv, setDgstSeedCsv] = useState<{ text: string; fileName: string } | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [singlePrintRecord, setSinglePrintRecord] = useState<BuildingNotification | null>(null);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [isClearingRemote, setIsClearingRemote] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState<BuildingNotification | null>(null);
  const [isDeletingSingle, setIsDeletingSingle] = useState(false);

  // Tampermonkey DGST Receiver State
  const [isDgstInboxModalOpen, setIsDgstInboxModalOpen] = useState(false);
  const [dgstInboxInitialTab, setDgstInboxInitialTab] = useState<
    'pendentes' | 'historico' | 'script'
  >('pendentes');
  const [dgstSseConnected, setDgstSseConnected] = useState(false);
  const [pendingDgstGroups, setPendingDgstGroups] = useState<PendingNewDgstGroup[]>([]);
  const [dgstActivityLogs, setDgstActivityLogs] = useState<DgstActivityLogItem[]>([]);
  const processedDgstQueueIdsRef = useRef<Set<string>>(new Set());

  // Toast System
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((type: 'success' | 'info' | 'warning', title: string, message?: string) => {
    const id = `toast-${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, type, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Opções disponíveis no filtro de Localização (padrões + eventuais extras presentes no banco)
  const availableLocations = useMemo(() => {
    const result: string[] = [...LOCALIZACAO_LIST];
    const seen = new Set(LOCALIZACAO_LIST.map((l) => normalizeLocationFilterValue(l)));
    for (const item of notifications) {
      const raw = (item.detalhesSST?.localizacao || '').trim();
      const norm = normalizeLocationFilterValue(raw);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        result.push(raw.toUpperCase());
      }
    }
    return result;
  }, [notifications]);

  // Next sequential number for new records
  const nextNumber = useMemo(() => {
    if (notifications.length === 0) return 1;
    const maxNum = Math.max(...notifications.map((n) => n.numero || 0));
    return maxNum + 1;
  }, [notifications]);

  // Enriquecimento leve de finalidade/receita vindas de processo_dossie_dgst sem hidratar histórico nem pareceres.
  // Usa mapa versionado por (id -> atualizadoEm) para recarregar automaticamente quando ferramentas externas (ex: Conexão COSCIP) atualizam o processo.
  useEffect(() => {
    if (!canAccessDatabase) return;
    const pool = globalSearchResults !== null ? [...notifications, ...globalSearchResults] : notifications;
    const missingIds: string[] = [];
    for (const item of pool) {
      if (!item.id) continue;
      const versionKey = `${item.atualizadoEm || ''}::${item.temDossieDgst ? '1' : '0'}`;
      const cachedVersion = queriedDossierVersionRef.current.get(item.id);
      if (cachedVersion === versionKey) continue;
      if (item.dadosDgst?.finalidade || item.dgstResumo?.finalidade) {
        queriedDossierVersionRef.current.set(item.id, versionKey);
        continue;
      }
      if (item.temDossieDgst === false) {
        queriedDossierVersionRef.current.set(item.id, versionKey);
        continue;
      }
      missingIds.push(item.id);
      queriedDossierVersionRef.current.set(item.id, versionKey);
    }

    if (missingIds.length === 0) return;

    let cancelled = false;
    setIsLoadingClassifications(true);
    fetchDossierClassificationsForIds(missingIds)
      .then((fetchedMap) => {
        if (cancelled) return;
        if (fetchedMap.size > 0) {
          setDossierClassifications((prev) => {
            const next = new Map(prev);
            fetchedMap.forEach((value, key) => {
              next.set(key, value);
            });
            return next;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingClassifications(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canAccessDatabase, notifications, globalSearchResults, classificationRefreshTick]);

  const handleRefreshClassifications = useCallback(() => {
    queriedDossierVersionRef.current.clear();
    setClassificationRefreshTick((prev) => prev + 1);
    addToast('info', 'Atualizando classificações', 'Relendo finalidades e classificações COSCIP do banco de dados.');
  }, [addToast]);

  const enrichWithClassifications = useCallback(
    (items: BuildingNotification[]): BuildingNotification[] => {
      if (dossierClassifications.size === 0) return items;
      return items.map((item) => {
        const meta = dossierClassifications.get(item.id);
        if (!meta) return item;
        const alreadyHasFinalidade = Boolean(item.dadosDgst?.finalidade || item.dgstResumo?.finalidade);
        const alreadyHasReceita = Boolean(item.dadosDgst?.receita || item.dgstResumo?.receita);
        if (alreadyHasFinalidade && alreadyHasReceita) return item;
        return {
          ...item,
          dgstResumo: {
            ...(item.dgstResumo || {}),
            ...(meta.finalidade && !item.dgstResumo?.finalidade ? { finalidade: meta.finalidade } : {}),
            ...(meta.receita && !item.dgstResumo?.receita ? { receita: meta.receita } : {}),
            ...(meta.tipoDocumentoGerado && !item.dgstResumo?.tipoDocumentoGerado
              ? { tipoDocumentoGerado: meta.tipoDocumentoGerado }
              : {}),
          },
        };
      });
    },
    [dossierClassifications]
  );

  const enrichedNotifications = useMemo(
    () => enrichWithClassifications(notifications),
    [enrichWithClassifications, notifications]
  );

  // Filtered & Sorted notifications (usa resultados globais 2014–Hoje quando a busca global está ativa)
  const sourceNotificationsForList = useMemo(
    () =>
      globalSearchResults !== null
        ? enrichWithClassifications(globalSearchResults)
        : enrichedNotifications,
    [globalSearchResults, enrichWithClassifications, enrichedNotifications]
  );

  const {
    tipoOptions: availableTipoOptions,
    classificacaoOptions: availableClassificacaoOptions,
    vocabularySuggestions: classificacaoVocabularySuggestions,
  } = useMemo(
    () => buildAvailableClassificationOptions(sourceNotificationsForList),
    [sourceNotificationsForList]
  );

  const filteredNotifications = useMemo(() => {
    return sourceNotificationsForList
      .filter((item) => {
        if (filters.termoBusca.trim()) {
          const term = filters.termoBusca.toLowerCase().trim();
          const termDigits = term.replace(/[^\d]/g, '');

          const matchEdificacao = item.edificacao.toLowerCase().includes(term);
          const matchRequerente = item.requerente ? item.requerente.toLowerCase().includes(term) : false;
          const formattedProc = formatProcesso(
            item.processo !== undefined ? item.processo : item.numero,
            { codigo: item.detalhesSST?.codigo, ano: item.anoExercicio }
          ).toLowerCase();
          const formattedProcSimples = formatProcessoNumeroAno(
            item.processo !== undefined ? item.processo : item.numero,
            { ano: item.anoExercicio, dataRef: item.dataEntrada || item.dataExpedicao }
          ).toLowerCase();
          const matchProcesso =
            (item.processo ? item.processo.toLowerCase().includes(term) : false) ||
            formattedProc.includes(term) ||
            formattedProcSimples.includes(term) ||
            (item.processoAdministrativo ? item.processoAdministrativo.toLowerCase().includes(term) : false);
          const matchTipo = item.tipoProcesso ? item.tipoProcesso.toLowerCase().includes(term) : false;
          const matchOrigem = item.origem ? item.origem.toLowerCase().includes(term) : false;
          const matchCodigo = item.codigoDocumento.toLowerCase().includes(term);
          const matchNumero =
            String(item.numero).includes(term) ||
            String(item.numero).padStart(5, '0').includes(term) ||
            String(item.numero).padStart(4, '0').includes(term);
          const matchLogradouro = item.endereco.logradouro.toLowerCase().includes(term);
          const matchBairro = item.endereco.bairro.toLowerCase().includes(term);
          const matchMunicipio = item.endereco.municipio.toLowerCase().includes(term);
          const matchProprietario =
            item.proprietario.nomeOuRazaoSocial.toLowerCase().includes(term) ||
            (item.proprietario.sindicoNome || '').toLowerCase().includes(term);
          const matchFiscal = item.fiscalResponsavel.toLowerCase().includes(term);

          const docCandidates = [
            item.requerenteCpfCnpj || '',
            item.proprietario?.cpfOuCnpj || '',
            item.proprietario?.sindicoCpf || '',
          ]
            .map((v) => v.trim())
            .filter(Boolean);

          const matchCpfCnpj = docCandidates.some((rawDoc) => {
            const cleanDoc = rawDoc.replace(/[^\d]/g, '');
            const formattedDoc = formatCpfCnpj(rawDoc).toLowerCase();
            const matchText = rawDoc.toLowerCase().includes(term) || formattedDoc.includes(term);
            const matchDigits =
              termDigits.length >= 3 && cleanDoc.length >= 3
                ? cleanDoc.includes(termDigits)
                : termDigits.length > 0 && cleanDoc.length > 0 && cleanDoc === termDigits;
            return matchText || matchDigits;
          });

          const reqDigits = (item.requerente || '').replace(/[^\d]/g, '');
          const matchReqDigits = termDigits.length >= 6 && reqDigits.includes(termDigits);

          const matchLinkedProc =
            cleanProcessLinkValue(item.detalhesSST?.processoAntigo).toLowerCase().includes(term) ||
            cleanProcessLinkValue(item.detalhesSST?.numDocAntigo).toLowerCase().includes(term) ||
            cleanProcessLinkValue(item.detalhesSST?.processoSeguinte).toLowerCase().includes(term) ||
            cleanProcessLinkValue(item.detalhesSST?.docGerado).toLowerCase().includes(term) ||
            (item.dadosDgst?.daem || '').toLowerCase().includes(term) ||
            (item.dadosDgst?.daemRetificado || '').toLowerCase().includes(term);

          const termFolded = term
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase();
          const matchClassification = resolveProcessClassification(item).searchText.includes(termFolded);

          if (
            !matchEdificacao &&
            !matchRequerente &&
            !matchProcesso &&
            !matchTipo &&
            !matchOrigem &&
            !matchCodigo &&
            !matchNumero &&
            !matchLogradouro &&
            !matchBairro &&
            !matchMunicipio &&
            !matchProprietario &&
            !matchFiscal &&
            !matchCpfCnpj &&
            !matchReqDigits &&
            !matchLinkedProc &&
            !matchClassification
          ) {
            return false;
          }
        }

        if (filters.tipoProcesso && !matchesTipoProcessoFilter(item, filters.tipoProcesso)) {
          return false;
        }

        if (filters.classificacao && !matchesClassificationFilter(item, filters.classificacao)) {
          return false;
        }

        if (filters.obm && item.obm !== filters.obm && item.origem !== filters.obm) {
          return false;
        }

        if (filters.status) {
          const stDisplay = resolveProcessStatusDisplay(item);
          if (filters.status === 'AGUARDANDO') {
            if (!stDisplay.isEmAnalise || stDisplay.subStatusAnalise !== 'AGUARDANDO') {
              return false;
            }
          } else if (filters.status === 'RETORNANDO') {
            if (!stDisplay.isEmAnalise || stDisplay.subStatusAnalise !== 'RETORNANDO') {
              return false;
            }
          } else if (filters.status === 'EM ANÁLISE') {
            if (!stDisplay.isEmAnalise) {
              return false;
            }
          } else if (stDisplay.mainStatus !== filters.status && item.status !== filters.status) {
            return false;
          }
        }

        if (filters.localizacao) {
          const targetLoc = normalizeLocationFilterValue(filters.localizacao);
          const itemLoc = normalizeLocationFilterValue(item.detalhesSST?.localizacao);
          if (itemLoc !== targetLoc) {
            return false;
          }
        }

        const entrada = item.dataEntrada || item.dataExpedicao;
        if (filters.dataInicial && entrada < filters.dataInicial) {
          return false;
        }

        if (filters.dataFinal && entrada > filters.dataFinal) {
          return false;
        }

        const prazo = calcularPrazoProcesso(item);
        if (filters.vencimento === 'vencidos') {
          if (!prazo.isVencido) {
            return false;
          }
        } else if (filters.vencimento === 'no_prazo') {
          if (prazo.isVencido) {
            return false;
          }
        } else if (filters.vencimento === 'sem_validade') {
          const tramite = item.dataTramite || item.dataValidade;
          if (tramite && tramite !== '-') {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        const dir = filters.ordenacaoDirecao === 'asc' ? 1 : -1;

        if (filters.ordenacaoCampo === 'numero') {
          const parsedA = parseProcessoE27(a.processo !== undefined ? a.processo : a.numero);
          const parsedB = parseProcessoE27(b.processo !== undefined ? b.processo : b.numero);
          const numA = parsedA?.numero || (a.numero > 0 ? a.numero : extractProcessoNumero(a.processo));
          const numB = parsedB?.numero || (b.numero > 0 ? b.numero : extractProcessoNumero(b.processo));
          const anoA =
            parseInt(
              parsedA?.ano ||
                a.anoExercicio ||
                (a.dataEntrada || a.dataExpedicao || '').match(/\b(20\d{2}|19\d{2})\b/)?.[1] ||
                '2026',
              10
            ) || 2026;
          const anoB =
            parseInt(
              parsedB?.ano ||
                b.anoExercicio ||
                (b.dataEntrada || b.dataExpedicao || '').match(/\b(20\d{2}|19\d{2})\b/)?.[1] ||
                '2026',
              10
            ) || 2026;

          if (anoA !== anoB) return (anoA - anoB) * dir;
          if (numA !== numB) return (numA - numB) * dir;
          return 0;
        }

        let valA: any = a[filters.ordenacaoCampo];
        let valB: any = b[filters.ordenacaoCampo];

        if (filters.ordenacaoCampo === 'edificacao') {
          valA = (a.requerente || a.edificacao).toLowerCase();
          valB = (b.requerente || b.edificacao).toLowerCase();
        } else if (filters.ordenacaoCampo === 'dataExpedicao') {
          valA = a.dataEntrada || a.dataExpedicao;
          valB = b.dataEntrada || b.dataExpedicao;
        } else if (filters.ordenacaoCampo === 'dataValidade') {
          valA = calcularPrazoProcesso(a).dataLimiteISO || '9999-99-99';
          valB = calcularPrazoProcesso(b).dataLimiteISO || '9999-99-99';
        }

        if (valA < valB) return -1 * dir;
        if (valA > valB) return 1 * dir;
        return 0;
      });
  }, [sourceNotificationsForList, filters]);

  const latestActionContextRef = useRef({
    user,
    effectiveUid,
    canAccessDatabase,
    selectedYear,
    currentYear,
    notifications,
    allYearsNotifications,
    filteredNotifications,
  });
  latestActionContextRef.current = {
    user,
    effectiveUid,
    canAccessDatabase,
    selectedYear,
    currentYear,
    notifications,
    allYearsNotifications,
    filteredNotifications,
  };

  const ensureHydrated = useCallback(
    async (record: BuildingNotification): Promise<BuildingNotification> => {
      if (record._hydrated !== false) return record;
      const cached = hydratedByIdRef.current.get(record.id);
      if (
        cached &&
        cached._hydrated === true &&
        cached.atualizadoEm === record.atualizadoEm &&
        (cached.totalHistorico ?? cached.historico.length) === (record.totalHistorico ?? 0)
      ) {
        return {
          ...record,
          historico: cached.historico,
          dadosDgst: cached.dadosDgst || record.dadosDgst,
          _hydrated: true,
        };
      }

      const existingPromise = hydratingPromisesRef.current.get(record.id);
      if (existingPromise) return existingPromise;

      setHydratingIds((prev) => {
        const next = new Set(prev);
        next.add(record.id);
        return next;
      });

      const promise = (async () => {
        try {
          const hydrated = await hydrateProcessoDetails(record, false);
          hydratedByIdRef.current.set(hydrated.id, hydrated);
          const patchArr = (arr: BuildingNotification[]) =>
            arr.map((n) => (n.id === hydrated.id ? hydrated : n));
          setNotifications((prev) => patchArr(prev));
          setGlobalSearchResults((prev) => (prev ? patchArr(prev) : prev));
          setEditingRecord((prev) => (prev && prev.id === hydrated.id ? hydrated : prev));
          setSinglePrintRecord((prev) => (prev && prev.id === hydrated.id ? hydrated : prev));
          return hydrated;
        } finally {
          hydratingPromisesRef.current.delete(record.id);
          setHydratingIds((prev) => {
            const next = new Set(prev);
            next.delete(record.id);
            return next;
          });
        }
      })();

      hydratingPromisesRef.current.set(record.id, promise);
      return promise;
    },
    []
  );

  // Handlers
  const handleClearGlobalSearch = useCallback(() => {
    setGlobalSearchResults(null);
    setGlobalSearchNotice(null);
  }, []);

  const handleGlobalSearch = useCallback(
    async (term: string) => {
      if (!canAccessDatabase || !effectiveUid) return;
      const clean = term.trim();
      if (clean.length < 2) {
        addToast('info', 'Digite ao menos 2 caracteres para buscar em todos os anos (2014–Hoje).');
        return;
      }
      setIsGlobalSearching(true);
      setGlobalSearchNotice(null);
      try {
        const res = await searchProcessosGlobal(clean);
        const mapped = applyHydrationCache(res.records);
        setGlobalSearchResults(mapped);
        setGlobalSearchNotice(res.notice || null);
        addToast(
          'info',
          'Busca global 2014–Hoje concluída',
          `${mapped.length} processo(s) carregado(s) para análise de "${clean}".`
        );
      } catch (err) {
        addToast(
          'warning',
          'Falha na busca global',
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        setIsGlobalSearching(false);
      }
    },
    [canAccessDatabase, effectiveUid, applyHydrationCache, addToast]
  );

  useEffect(() => {
    if (!filters.termoBusca.trim() && globalSearchResults !== null) {
      setGlobalSearchResults(null);
      setGlobalSearchNotice(null);
    }
  }, [filters.termoBusca, globalSearchResults]);

  const handleResetFilters = useCallback(() => {
    setFilters(defaultFilters);
    setGlobalSearchResults(null);
    setGlobalSearchNotice(null);
    addToast('info', 'Filtros redefinidos', 'Visualizando todos os registros ativos em ordem numérica.');
  }, [addToast]);

  const handleApplyTipoClassificacaoFilters = useCallback(
    (patch: { tipoProcesso?: string; classificacao?: string }) => {
      setFilters((prev) => ({
        ...prev,
        ...(patch.tipoProcesso !== undefined ? { tipoProcesso: patch.tipoProcesso } : {}),
        ...(patch.classificacao !== undefined ? { classificacao: patch.classificacao } : {}),
      }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      addToast('info', 'Filtro aplicado', 'Listagem principal atualizada com o agrupamento selecionado.');
    },
    [addToast]
  );

  const handleOpenNewRecordModal = useCallback(() => {
    setEditingRecord(null);
    setIsRecordModalOpen(true);
  }, []);

  const handleOpenImportModal = useCallback(() => {
    setIsImportModalOpen(true);
  }, []);

  const handleEdit = useCallback(
    (notification: BuildingNotification) => {
      setEditingRecord(notification);
      setIsRecordModalOpen(true);
      if (notification._hydrated === false) {
        void ensureHydrated(notification);
      }
    },
    [ensureHydrated]
  );

  const handleCloseRecordModal = useCallback(() => {
    setIsRecordModalOpen(false);
  }, []);

  const handleEnsureProcessVisible = useCallback(
    (target: BuildingNotification) => {
      const isVisible = latestActionContextRef.current.filteredNotifications.some(
        (n) => n.id === target.id
      );
      if (!isVisible) {
        setFilters(defaultFilters);
        addToast(
          'info',
          'Filtro ajustado',
          `Exibindo o processo vinculado ${formatProcessoNumeroAno(target.processo ?? target.numero, { ano: target.anoExercicio })}.`
        );
      }
    },
    [addToast]
  );

  const handleSaveRecord = async (record: BuildingNotification, isEditing: boolean) => {
    if (!canAccessDatabase || !effectiveUid) return;
    const fallbackYear = selectedYear === 'TODOS' ? currentYear : selectedYear;
    const prevYear = editingRecord ? inferAnoExercicio(editingRecord, fallbackYear) : undefined;
    try {
      const saved = await saveNotificationToFirestore(
        effectiveUid,
        record,
        isEditing,
        fallbackYear,
        prevYear
      );

      // Mantém vínculo recíproco atualizado no processo relacionado quando editado manualmente
      const savedMeta = getRecordYearAndNumber(saved, saved.anoExercicio || fallbackYear);
      const segRef = parseProcessLinkRef(saved.detalhesSST?.processoSeguinte, savedMeta.ano);
      const antRef = parseProcessLinkRef(saved.detalhesSST?.processoAntigo, savedMeta.ano);

      const reciprocalUpdates: BuildingNotification[] = [];
      const todayBR = new Date().toLocaleDateString('pt-BR');
      const timeBR = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

      if (segRef?.isMatchableNumeric && segRef.numero > 0 && segRef.numero !== savedMeta.numero) {
        const child = notifications.find((n) => {
          const m = getRecordYearAndNumber(n, fallbackYear);
          return n.id !== saved.id && m.numero === segRef.numero && m.ano === segRef.ano;
        });
        if (child && !cleanProcessLinkValue(child.detalhesSST?.processoAntigo)) {
          const docGer = cleanProcessLinkValue(saved.detalhesSST?.docGerado);
          reciprocalUpdates.push({
            ...child,
            detalhesSST: {
              ...(child.detalhesSST || {}),
              processoAntigo: `${savedMeta.numero}/${savedMeta.ano.slice(-2)}`,
              ...(!cleanProcessLinkValue(child.detalhesSST?.numDocAntigo) && docGer
                ? { numDocAntigo: docGer }
                : {}),
            },
            historico: [
              {
                id: `log-link-rec-${Date.now()}`,
                data: `${todayBR} ${timeBR}`,
                autor: 'Vínculo Automático',
                acao: 'Processo Anterior Vinculado',
                detalhes: `Vinculado automaticamente ao processo ${savedMeta.formatted}.`,
              },
              ...(child.historico || []),
            ].slice(0, 150),
            atualizadoEm: new Date().toISOString(),
          });
        }
      }

      if (antRef?.isMatchableNumeric && antRef.numero > 0 && antRef.numero !== savedMeta.numero) {
        const parent = notifications.find((n) => {
          const m = getRecordYearAndNumber(n, fallbackYear);
          return n.id !== saved.id && m.numero === antRef.numero && m.ano === antRef.ano;
        });
        if (parent && !cleanProcessLinkValue(parent.detalhesSST?.processoSeguinte)) {
          reciprocalUpdates.push({
            ...parent,
            detalhesSST: {
              ...(parent.detalhesSST || {}),
              processoSeguinte: String(savedMeta.numero),
            },
            historico: [
              {
                id: `log-link-fwd-${Date.now()}`,
                data: `${todayBR} ${timeBR}`,
                autor: 'Vínculo Automático',
                acao: 'Processo Seguinte Vinculado',
                detalhes: `Continuação vinculada automaticamente para o processo ${savedMeta.formatted}.`,
              },
              ...(parent.historico || []),
            ].slice(0, 150),
            atualizadoEm: new Date().toISOString(),
          });
        }
      }

      if (reciprocalUpdates.length > 0) {
        await syncDgstCorrelationToFirestore(effectiveUid, reciprocalUpdates, [], fallbackYear);
      }

      if (saved._hydrated !== false) {
        hydratedByIdRef.current.set(saved.id, saved);
      } else {
        hydratedByIdRef.current.delete(saved.id);
      }
      setGlobalSearchResults((prev) =>
        prev ? prev.map((n) => (n.id === saved.id ? saved : n)) : prev
      );

      const savedYear = saved.anoExercicio || inferAnoExercicio(saved, fallbackYear);
      setExtraYearsCache((prev) => {
        if (!prev[savedYear]) return prev;
        const exists = prev[savedYear].some((n) => n.id === saved.id);
        return {
          ...prev,
          [savedYear]: exists
            ? prev[savedYear].map((n) => (n.id === saved.id ? saved : n))
            : [saved, ...prev[savedYear]],
        };
      });

      if (selectedYear !== 'TODOS' && saved.anoExercicio && saved.anoExercicio !== selectedYear) {
        setSelectedYear(saved.anoExercicio);
      }
      if (isEditing) {
        addToast(
          'success',
          'Registro atualizado no Firestore!',
          `As alterações em "${record.edificacao}" foram gravadas na nuvem (Exercício ${saved.anoExercicio}).`
        );
      } else {
        addToast(
          'success',
          'Novo registro gravado na nuvem!',
          `Edificação "${record.edificacao}" inserida no exercício ${saved.anoExercicio} como Registro nº ${record.numero}.`
        );
      }
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const handleAddQuickNote = useCallback(async (id: string, noteText: string, author: string) => {
    const {
      effectiveUid: activeUid,
      canAccessDatabase: activeAccess,
      notifications: currentNotifs,
      allYearsNotifications: allNotifs,
      selectedYear: selYear,
      currentYear: curYear,
    } = latestActionContextRef.current;
    if (!activeAccess || !activeUid) return;
    const target =
      currentNotifs.find((n) => n.id === id) || allNotifs.find((n) => n.id === id);
    if (!target) return;

    const timestamp = `${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    const newLog = {
      id: `log-${Date.now()}`,
      data: timestamp,
      autor: author,
      acao: 'Despacho Técnico / Parecer',
      detalhes: noteText,
    };
    const newHistorico = [newLog, ...(target.historico || [])];
    const fallbackYear = selYear === 'TODOS' ? curYear : selYear;

    try {
      await updateHistoricoAndDetailsInFirestore(activeUid, target, newHistorico, fallbackYear);
      const targetYear = inferAnoExercicio(target, fallbackYear);
      setExtraYearsCache((prev) => {
        if (!prev[targetYear]) return prev;
        return {
          ...prev,
          [targetYear]: prev[targetYear].map((n) =>
            n.id === target.id
              ? { ...n, historico: newHistorico, atualizadoEm: new Date().toISOString() }
              : n
          ),
        };
      });
      addToast('success', 'Despacho salvo no Firestore!', 'Novo evento gravado na linha do tempo do processo.');
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [addToast]);

  const handleOpenPrintReport = useCallback(() => {
    setSinglePrintRecord(null);
    setIsPrintModalOpen(true);
  }, []);

  const handlePrintSingle = useCallback(
    (notification: BuildingNotification) => {
      setSinglePrintRecord(notification);
      setIsPrintModalOpen(true);
      if (notification._hydrated === false) {
        void ensureHydrated(notification);
      }
    },
    [ensureHydrated]
  );

  const handleExportCSV = () => {
    exportToCSV(
      filteredNotifications,
      `notificacoes-edificacoes-${selectedYear}-${new Date().toISOString().split('T')[0]}.csv`
    );
    addToast('success', 'Planilha exportada com sucesso!', 'Arquivo CSV gerado com todos os campos e filtros aplicados.');
  };

  const handleImportCsv = async (items: BuildingNotification[], replaceExisting: boolean) => {
    if (!canAccessDatabase || !effectiveUid) return;
    if (items.length > 10) {
      addToast(
        'info',
        'Gravando registros no Firestore...',
        `Enviando ${items.length} registro(s) em lotes seguros para a nuvem.`
      );
    }
    try {
      const result = await batchImportNotificationsToFirestore(
        effectiveUid,
        items,
        replaceExisting,
        selectedYear,
        notifications
      );

      if (
        selectedYear !== 'TODOS' &&
        result.yearsTouched.length === 1 &&
        result.yearsTouched[0] !== selectedYear
      ) {
        setSelectedYear(result.yearsTouched[0]);
      }

      addToast(
        'success',
        replaceExisting ? 'Base sincronizada no Firestore!' : 'Registros incorporados no Firestore!',
        `${result.importedCount} registro(s) gravados na nuvem (Exercício(s): ${result.yearsTouched.join(', ')}).`
      );
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const handleDgstSyncToFirestore = async (
    updates: BuildingNotification[],
    creates: BuildingNotification[],
    onProgress: (completed: number, total: number) => void
  ) => {
    if (!canAccessDatabase || !effectiveUid) return;
    const result = await syncDgstCorrelationToFirestore(
      effectiveUid,
      updates,
      creates,
      selectedYear,
      onProgress
    );

    if (
      selectedYear !== 'TODOS' &&
      result.yearsTouched.length === 1 &&
      result.yearsTouched[0] !== selectedYear
    ) {
      setSelectedYear(result.yearsTouched[0]);
    }

    addToast(
      'success',
      'Correlação DGST gravada no Firestore!',
      `${result.updatedCount} processo(s) atualizado(s) e ${result.createdCount} novo(s) inserido(s) (Exercício(s): ${result.yearsTouched.join(', ')}).`
    );
  };

  const handleMigrateLocalToFirestore = async () => {
    if (!canAccessDatabase || !effectiveUid || legacyLocalRecords.length === 0) return;
    setIsMigratingLocal(true);
    try {
      const result = await batchImportNotificationsToFirestore(
        effectiveUid,
        legacyLocalRecords,
        false,
        selectedYear,
        notifications
      );
      localStorage.removeItem(STORAGE_KEY);
      setLegacyLocalRecords([]);
      addToast(
        'success',
        'Migração concluída com sucesso!',
        `${result.importedCount} registro(s) locais foram enviados ao Firestore (Exercício(s): ${result.yearsTouched.join(', ')}).`
      );
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsMigratingLocal(false);
    }
  };

  const handleDiscardLocalDraft = () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    setLegacyLocalRecords([]);
    addToast('info', 'Rascunho local descartado', 'A plataforma utiliza exclusivamente os dados do Firestore.');
  };

  const handleRequestDelete = useCallback((notification: BuildingNotification) => {
    setDeletingRecord(notification);
  }, []);

  const executeDeleteSingleRecord = async () => {
    if (!canAccessDatabase || !effectiveUid || !deletingRecord || isDeletingSingle) return;
    setIsDeletingSingle(true);
    const target = deletingRecord;
    const fallbackYear = selectedYear === 'TODOS' ? currentYear : selectedYear;
    const procLabel = formatProcessoNumeroAno(
      target.processo !== undefined ? target.processo : target.numero,
      { ano: target.anoExercicio, dataRef: target.dataEntrada || target.dataExpedicao }
    );

    try {
      await deleteNotificationFromFirestore(effectiveUid, target, fallbackYear);
      if (target.numero === 73456 || extractProcessoNumero(target.processo) === 73456) {
        try {
          localStorage.setItem('cbmerj_sst_open42_73456_created', '1');
        } catch {
          // ignore
        }
      }
      if (editingRecord?.id === target.id) {
        setEditingRecord(null);
        setIsRecordModalOpen(false);
      }
      if (singlePrintRecord?.id === target.id) {
        setSinglePrintRecord(null);
      }
      const deletedYear = inferAnoExercicio(target, fallbackYear);
      setExtraYearsCache((prev) => {
        if (!prev[deletedYear]) return prev;
        return {
          ...prev,
          [deletedYear]: prev[deletedYear].filter((n) => n.id !== target.id),
        };
      });
      setDeletingRecord(null);
      addToast(
        'warning',
        'Processo excluído do Firestore!',
        `O processo ${procLabel} (${target.requerente || target.edificacao}) foi removido permanentemente.`
      );
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsDeletingSingle(false);
    }
  };

  const handleClearAllData = () => {
    setIsClearConfirmOpen(true);
  };

  const executeClearAllData = async () => {
    if (!canAccessDatabase || !effectiveUid) return;
    setIsClearingRemote(true);
    const yearsToClear =
      selectedYear === 'TODOS'
        ? availableYears
        : [selectedYear];

    try {
      const deletedCount = await clearYearNotificationsInFirestore(effectiveUid, yearsToClear);
      setFilters(defaultFilters);
      setEditingRecord(null);
      setSinglePrintRecord(null);
      setIsClearConfirmOpen(false);
      try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem('cbmerj_sst_notificacoes_v7');
        localStorage.removeItem('cbmerj_sst_notificacoes_v6');
        localStorage.removeItem('cbmerj_sst_notificacoes_v5');
        setLegacyLocalRecords([]);
      } catch {
        // ignore
      }
      addToast(
        'warning',
        'Registros excluídos do Firestore!',
        `${deletedCount} registro(s) removidos de ${selectedYear === 'TODOS' ? 'todos os exercícios' : `exercício ${selectedYear}`}. Base pronta para nova planilha CSV.`
      );
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsClearingRemote(false);
    }
  };

  const handleUpdateNotification = useCallback(async (updated: BuildingNotification) => {
    const {
      effectiveUid: activeUid,
      canAccessDatabase: activeAccess,
      selectedYear: selYear,
      currentYear: curYear,
    } = latestActionContextRef.current;
    if (!activeAccess || !activeUid) return;
    const fallbackYear = selYear === 'TODOS' ? curYear : selYear;
    const prevYear = inferAnoExercicio(updated, fallbackYear);
    try {
      const saved = await saveNotificationToFirestore(
        activeUid,
        updated,
        true,
        fallbackYear,
        prevYear
      );
      if (updated._hydrated !== false) {
        hydratedByIdRef.current.set(saved.id, saved);
      } else {
        hydratedByIdRef.current.delete(saved.id);
      }
      setGlobalSearchResults((prev) =>
        prev ? prev.map((n) => (n.id === saved.id ? saved : n)) : prev
      );
      const savedYear = saved.anoExercicio || prevYear;
      setExtraYearsCache((prev) => {
        if (!prev[savedYear]) return prev;
        return {
          ...prev,
          [savedYear]: prev[savedYear].map((n) => (n.id === saved.id ? saved : n)),
        };
      });
      addToast(
        'success',
        'Processo atualizado no Firestore!',
        `Bilhetes e dados de "${updated.requerente || updated.edificacao}" salvos na nuvem.`
      );
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [addToast]);

  const handleSignOut = async () => {
    try {
      await signOutFirebase();
    } catch (err) {
      console.error('Erro ao sair:', err);
    }
  };

  // ── Receptor DGST em segundo plano (Tampermonkey -> SSE / Fila) ───────────
  const ackDgstQueueIds = useCallback(async (ids: string[]) => {
    const cleanIds = ids.filter(Boolean);
    if (cleanIds.length === 0) return;
    if (cleanIds.length === 1) {
      await fetch(`/api/dgst/ack/${encodeURIComponent(cleanIds[0])}`, { method: 'POST' }).catch(
        () => {}
      );
      return;
    }
    const res = await fetch('/api/dgst/ack-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: cleanIds }),
    }).catch(() => null);
    if (!res || !res.ok) {
      for (let i = 0; i < cleanIds.length; i += 20) {
        const chunk = cleanIds.slice(i, i + 20);
        await Promise.all(
          chunk.map((id) =>
            fetch(`/api/dgst/ack/${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => {})
          )
        );
      }
    }
  }, []);

  const processIncomingDgstItem = useCallback(
    async (item: DgstIngestQueueItem) => {
      if (!item?.id || !item.payload) return;
      if (processedDgstQueueIdsRef.current.has(item.id)) return;
      processedDgstQueueIdsRef.current.add(item.id);

      const {
        effectiveUid: activeUid,
        canAccessDatabase: activeAccess,
        notifications: currentList,
        selectedYear: selYear,
        currentYear: curYear,
      } = latestActionContextRef.current;

      if (!activeAccess || !activeUid) {
        processedDgstQueueIdsRef.current.delete(item.id);
        return;
      }

      try {
        const parsed = parseDgstTampermonkeyPayload(item.payload);
        let { match } = findMatchingProcessForDgst(parsed, currentList);

        // Busca cruzada no Firestore se o processo pertencer a outro exercício diferente do selecionado
        if (!match && parsed.ano && selYear !== 'TODOS' && selYear !== parsed.ano) {
          const otherYearRecords = await fetchNotificationsForYearOnce(
            activeUid,
            parsed.ano,
            true
          ).catch(() => []);
          if (otherYearRecords.length > 0) {
            match = findMatchingProcessForDgst(parsed, otherYearRecords).match;
          }
        }

        if (!match && !parsed.ano && parsed.daem && selYear !== 'TODOS' && selYear !== curYear) {
          const currentYearRecords = await fetchNotificationsForYearOnce(
            activeUid,
            curYear,
            true
          ).catch(() => []);
          if (currentYearRecords.length > 0) {
            match = findMatchingProcessForDgst(parsed, currentYearRecords).match;
          }
        }

        const procLabel =
          parsed.e27Processo ||
          (parsed.numero > 0
            ? `${parsed.numero}/${parsed.ano || selYear || curYear}`
            : parsed.daem
            ? `DAEM ${parsed.daem}`
            : 'Sem número');

        if (match) {
          const hydratedMatch =
            match._hydrated === false ? await ensureHydrated(match).catch(() => match) : match;
          const { updated, changes } = mergeDgstIntoNotification(hydratedMatch, parsed);
          const fallbackYear = parsed.ano || (selYear === 'TODOS' ? curYear : selYear);
          const targetYear = inferAnoExercicio(updated, fallbackYear);
          const prevYear = inferAnoExercicio(hydratedMatch, targetYear);

          const saved = await saveNotificationToFirestore(
            activeUid,
            updated,
            true,
            targetYear,
            prevYear
          );
          if (saved._hydrated !== false) {
            hydratedByIdRef.current.set(saved.id, saved);
          }
          await ackDgstQueueIds([item.id]);

          const blocoLabel = parsed.blocosDetectados.map(getDgstBlockLabel).join(' + ');
          setDgstActivityLogs((prev) =>
            [
              {
                id: `dgst-act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                timestamp: new Date().toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                }),
                action: 'updated' as const,
                processoLabel: formatProcessoNumeroAno(updated.processo ?? updated.numero, {
                  ano: updated.anoExercicio,
                  dataRef: updated.dataEntrada || updated.dataExpedicao,
                }),
                targetId: updated.id,
                targetYear,
                blocoLabel,
                requerente: updated.requerente || updated.edificacao || '-',
                changes: changes.length > 0 ? changes : ['Dados conferidos sem divergências'],
              },
              ...prev,
            ].slice(0, 60)
          );

          addToast(
            'success',
            `DGST recebido: ${procLabel} atualizado`,
            changes.length > 0
              ? changes.slice(0, 3).join(' · ')
              : `${blocoLabel} integrado ao processo existente.`
          );
          return;
        }

        // Processo não localizado -> agrupa pendente para confirmação antes de cadastrar
        const groupKey =
          parsed.numero > 0 && parsed.ano
            ? `num:${parsed.numero}:${parsed.ano}`
            : parsed.daem
            ? `daem:${parsed.daem.replace(/\s+/g, '')}`
            : parsed.numero > 0
            ? `numonly:${parsed.numero}`
            : `item:${item.id}`;

        setPendingDgstGroups((prev) => {
          const idx = prev.findIndex((g) => g.groupKey === groupKey);
          if (idx >= 0) {
            const existingGroup = prev[idx];
            const nextGroup: PendingNewDgstGroup = {
              ...existingGroup,
              queueIds: existingGroup.queueIds.includes(item.id)
                ? existingGroup.queueIds
                : [...existingGroup.queueIds, item.id],
              receivedAt: item.receivedAt || existingGroup.receivedAt,
              parsed: mergeParsedDgstPayloads(existingGroup.parsed, parsed),
            };
            const copy = [...prev];
            copy[idx] = nextGroup;
            return copy;
          }
          return [
            {
              groupKey,
              queueIds: [item.id],
              receivedAt: item.receivedAt || new Date().toISOString(),
              parsed,
            },
            ...prev,
          ];
        });

        addToast(
          'warning',
          `Processo DGST não localizado (${procLabel})`,
          'Abra o Receptor DGST para revisar e confirmar antes de cadastrar.'
        );
      } catch (err) {
        processedDgstQueueIdsRef.current.delete(item.id);
        const msg = err instanceof Error ? err.message : String(err);
        addToast('warning', 'Falha ao processar envio do DGST', msg);
      }
    },
    [ackDgstQueueIds, addToast, ensureHydrated]
  );

  useEffect(() => {
    if (!canAccessDatabase || !effectiveUid || !hasInitialNotificationsLoaded) return;

    let cancelled = false;
    const intakeBuffer: DgstIngestQueueItem[] = [];
    let activeWorkers = 0;
    const MAX_DGST_CONCURRENCY = 5;

    const pumpIntakeQueue = () => {
      while (!cancelled && activeWorkers < MAX_DGST_CONCURRENCY && intakeBuffer.length > 0) {
        const nextItem = intakeBuffer.shift();
        if (!nextItem) break;
        activeWorkers++;
        void processIncomingDgstItem(nextItem).finally(() => {
          activeWorkers--;
          pumpIntakeQueue();
        });
      }
    };

    const enqueueIntakeItem = (item: DgstIngestQueueItem) => {
      if (cancelled || !item?.id) return;
      intakeBuffer.push(item);
      pumpIntakeQueue();
    };

    fetch('/api/dgst/pending')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.items)) return;
        for (const item of data.items as DgstIngestQueueItem[]) {
          enqueueIntakeItem(item);
        }
      })
      .catch(() => {
        // servidor pode estar em atualização momentânea
      });

    const eventSource = new EventSource('/api/dgst/stream');

    const handleReady = () => {
      if (!cancelled) setDgstSseConnected(true);
    };

    const handleIngest = (ev: MessageEvent) => {
      if (cancelled) return;
      try {
        const item = JSON.parse(ev.data) as DgstIngestQueueItem;
        enqueueIntakeItem(item);
      } catch {
        // ignora payload inválido
      }
    };

    eventSource.onopen = handleReady;
    eventSource.addEventListener('ready', handleReady);
    eventSource.addEventListener('dgst-ingest', handleIngest as EventListener);
    eventSource.onerror = () => {
      if (!cancelled) setDgstSseConnected(false);
    };

    return () => {
      cancelled = true;
      setDgstSseConnected(false);
      eventSource.removeEventListener('ready', handleReady);
      eventSource.removeEventListener('dgst-ingest', handleIngest as EventListener);
      eventSource.close();
    };
  }, [canAccessDatabase, effectiveUid, hasInitialNotificationsLoaded, processIncomingDgstItem]);

  const handleConfirmCreateNewFromDgst = useCallback(
    async (
      group: PendingNewDgstGroup,
      overrides: { tipoProcesso: string; localizacao: string }
    ) => {
      if (!canAccessDatabase || !effectiveUid) {
        return {
          ok: false,
          createdCount: 0,
          failedCount: 1,
          title: 'Banco de dados indisponível',
          detail: 'Aguarde a conexão com o Firestore antes de cadastrar.',
        };
      }
      try {
        const fallbackYear = selectedYear === 'TODOS' ? currentYear : selectedYear;
        const draft = buildNewNotificationFromDgst(group.parsed, effectiveUid, fallbackYear);
        const nextDet = {
          ...(draft.detalhesSST || {}),
          localizacao: overrides.localizacao || draft.detalhesSST?.localizacao || 'PROTOCOLO',
        };
        const nextTipo =
          overrides.tipoProcesso || draft.tipoProcesso || 'CERTIFICADO DE APROVAÇÃO';
        const prazoCalc = calcularPrazoProcesso({
          dataEntrada: draft.dataEntrada,
          tipoProcesso: nextTipo,
          status: draft.status,
          detalhesSST: nextDet,
        });

        const finalRecord: BuildingNotification = {
          ...draft,
          tipoProcesso: nextTipo,
          detalhesSST: nextDet,
          dataValidade:
            prazoCalc.dataLimiteBR && prazoCalc.dataLimiteBR !== '-'
              ? prazoCalc.dataLimiteBR
              : draft.dataValidade,
          dataTramite:
            prazoCalc.dataLimiteBR && prazoCalc.dataLimiteBR !== '-'
              ? prazoCalc.dataLimiteBR
              : draft.dataTramite,
        };

        const targetYear = inferAnoExercicio(finalRecord, fallbackYear);
        const saved = await saveNotificationToFirestore(
          effectiveUid,
          finalRecord,
          false,
          targetYear,
          undefined,
          (existingDoc) => mergeDgstIntoNotification(existingDoc, group.parsed).updated
        );
        await ackDgstQueueIds(group.queueIds);
        setPendingDgstGroups((prev) => prev.filter((g) => g.groupKey !== group.groupKey));

        const procLabel = formatProcessoNumeroAno(saved.processo ?? saved.numero, {
          ano: saved.anoExercicio,
          dataRef: saved.dataEntrada || saved.dataExpedicao,
        });

        setDgstActivityLogs((prev) =>
          [
            {
              id: `dgst-new-${Date.now()}`,
              timestamp: new Date().toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit',
              }),
              action: 'created' as const,
              processoLabel: procLabel,
              targetId: saved.id,
              targetYear,
              blocoLabel: group.parsed.blocosDetectados.map(getDgstBlockLabel).join(' + '),
              requerente: saved.requerente || saved.edificacao || '-',
              changes: [`Cadastrado em ${targetYear}`, nextTipo, nextDet.localizacao || 'PROTOCOLO'],
            },
            ...prev,
          ].slice(0, 60)
        );

        if (selectedYear !== 'TODOS' && targetYear !== selectedYear) {
          setSelectedYear(targetYear);
        }

        const title = `Pronto! Processo ${procLabel} cadastrado!`;
        const detail = `${saved.requerente || saved.edificacao} salvo no Firestore (${targetYear}).`;
        addToast('success', title, detail);
        return { ok: true, createdCount: 1, failedCount: 0, title, detail };
      } catch (err) {
        console.error('Erro ao cadastrar processo DGST:', err);
        const detail =
          err instanceof Error ? err.message : 'Não foi possível salvar no Firestore.';
        const title = 'Erro ao cadastrar processo';
        addToast('warning', title, detail);
        return { ok: false, createdCount: 0, failedCount: 1, title, detail };
      }
    },
    [ackDgstQueueIds, addToast, canAccessDatabase, currentYear, effectiveUid, selectedYear]
  );

  const handleConfirmCreateNewBatchFromDgst = useCallback(
    async (
      items: Array<{
        group: PendingNewDgstGroup;
        overrides: { tipoProcesso: string; localizacao: string };
      }>,
      onProgress?: (progress: {
        done: number;
        total: number;
        created: number;
        failed: number;
      }) => void
    ) => {
      if (!canAccessDatabase || !effectiveUid || items.length === 0) {
        return {
          ok: false,
          createdCount: 0,
          failedCount: items.length,
          title: 'Nada para cadastrar',
          detail: 'Nenhum processo selecionado ou banco indisponível.',
        };
      }
      if (items.length === 1) {
        const res = await handleConfirmCreateNewFromDgst(items[0].group, items[0].overrides);
        onProgress?.({
          done: 1,
          total: 1,
          created: res.createdCount,
          failed: res.failedCount,
        });
        return res;
      }

      const fallbackYear = selectedYear === 'TODOS' ? currentYear : selectedYear;
      const confirmedGroupKeys = new Set<string>();
      const ackIds: string[] = [];
      const newLogs: DgstActivityLogItem[] = [];
      const yearsSet = new Set<string>();
      let failedCount = 0;
      let doneCount = 0;
      let nextIndex = 0;
      const CONCURRENCY = 5;

      const worker = async () => {
        while (true) {
          const idx = nextIndex++;
          if (idx >= items.length) break;
          const { group, overrides } = items[idx];
          try {
            const draft = buildNewNotificationFromDgst(group.parsed, effectiveUid, fallbackYear);
            const nextDet = {
              ...(draft.detalhesSST || {}),
              localizacao: overrides.localizacao || draft.detalhesSST?.localizacao || 'PROTOCOLO',
            };
            const nextTipo =
              overrides.tipoProcesso || draft.tipoProcesso || 'CERTIFICADO DE APROVAÇÃO';
            const prazoCalc = calcularPrazoProcesso({
              dataEntrada: draft.dataEntrada,
              tipoProcesso: nextTipo,
              status: draft.status,
              detalhesSST: nextDet,
            });

            const finalRecord: BuildingNotification = {
              ...draft,
              tipoProcesso: nextTipo,
              detalhesSST: nextDet,
              dataValidade:
                prazoCalc.dataLimiteBR && prazoCalc.dataLimiteBR !== '-'
                  ? prazoCalc.dataLimiteBR
                  : draft.dataValidade,
              dataTramite:
                prazoCalc.dataLimiteBR && prazoCalc.dataLimiteBR !== '-'
                  ? prazoCalc.dataLimiteBR
                  : draft.dataTramite,
            };

            const targetYear = inferAnoExercicio(finalRecord, fallbackYear);
            const saved = await saveNotificationToFirestore(
              effectiveUid,
              finalRecord,
              false,
              targetYear,
              undefined,
              (existingDoc) => mergeDgstIntoNotification(existingDoc, group.parsed).updated
            );
            confirmedGroupKeys.add(group.groupKey);
            ackIds.push(...group.queueIds);
            yearsSet.add(targetYear);

            const procLabel = formatProcessoNumeroAno(saved.processo ?? saved.numero, {
              ano: saved.anoExercicio,
              dataRef: saved.dataEntrada || saved.dataExpedicao,
            });

            newLogs.push({
              id: `dgst-new-${Date.now()}-${idx}`,
              timestamp: new Date().toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit',
              }),
              action: 'created' as const,
              processoLabel: procLabel,
              targetId: saved.id,
              targetYear,
              blocoLabel: group.parsed.blocosDetectados.map(getDgstBlockLabel).join(' + '),
              requerente: saved.requerente || saved.edificacao || '-',
              changes: [`Cadastrado em ${targetYear}`, nextTipo, nextDet.localizacao || 'PROTOCOLO'],
            });
          } catch (err) {
            console.error('Erro ao cadastrar processo DGST em lote:', err);
            failedCount++;
          } finally {
            doneCount++;
            onProgress?.({
              done: doneCount,
              total: items.length,
              created: confirmedGroupKeys.size,
              failed: failedCount,
            });
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker())
      );

      if (ackIds.length > 0) {
        await ackDgstQueueIds(ackIds);
      }
      if (confirmedGroupKeys.size > 0) {
        setPendingDgstGroups((prev) => prev.filter((g) => !confirmedGroupKeys.has(g.groupKey)));
      }
      if (newLogs.length > 0) {
        setDgstActivityLogs((prev) => [...newLogs.reverse(), ...prev].slice(0, 60));
      }

      if (yearsSet.size === 1 && selectedYear !== 'TODOS') {
        const onlyYear = Array.from(yearsSet)[0];
        if (onlyYear !== selectedYear) {
          setSelectedYear(onlyYear);
        }
      }

      if (confirmedGroupKeys.size > 0) {
        const title = `Pronto! ${confirmedGroupKeys.size} processo(s) cadastrado(s)!`;
        const detail =
          failedCount > 0
            ? `${failedCount} item(ns) falhou(aram) e permanece(m) na lista.`
            : 'Todos os processos selecionados foram salvos no Firestore.';
        addToast(failedCount > 0 ? 'warning' : 'success', title, detail);
        return {
          ok: true,
          createdCount: confirmedGroupKeys.size,
          failedCount,
          title,
          detail,
        };
      }

      const errTitle = 'Erro ao cadastrar em lote';
      const errDetail = 'Não foi possível salvar os processos selecionados.';
      addToast('warning', errTitle, errDetail);
      return {
        ok: false,
        createdCount: 0,
        failedCount,
        title: errTitle,
        detail: errDetail,
      };
    },
    [
      ackDgstQueueIds,
      addToast,
      canAccessDatabase,
      currentYear,
      effectiveUid,
      handleConfirmCreateNewFromDgst,
      selectedYear,
    ]
  );

  const handleLinkPendingToExisting = useCallback(
    async (group: PendingNewDgstGroup, target: BuildingNotification) => {
      if (!canAccessDatabase || !effectiveUid) return;
      const hydratedTarget =
        target._hydrated === false ? await ensureHydrated(target).catch(() => target) : target;
      const { updated, changes } = mergeDgstIntoNotification(hydratedTarget, group.parsed);
      const fallbackYear = selectedYear === 'TODOS' ? currentYear : selectedYear;
      const targetYear = inferAnoExercicio(updated, fallbackYear);
      const prevYear = inferAnoExercicio(hydratedTarget, targetYear);

      const saved = await saveNotificationToFirestore(
        effectiveUid,
        updated,
        true,
        targetYear,
        prevYear
      );
      if (saved._hydrated !== false) {
        hydratedByIdRef.current.set(saved.id, saved);
      }
      await ackDgstQueueIds(group.queueIds);
      setPendingDgstGroups((prev) => prev.filter((g) => g.groupKey !== group.groupKey));

      const procLabel = formatProcessoNumeroAno(updated.processo ?? updated.numero, {
        ano: updated.anoExercicio,
        dataRef: updated.dataEntrada || updated.dataExpedicao,
      });

      setDgstActivityLogs((prev) =>
        [
          {
            id: `dgst-link-${Date.now()}`,
            timestamp: new Date().toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
            }),
            action: 'updated' as const,
            processoLabel: procLabel,
            targetId: updated.id,
            targetYear,
            blocoLabel: group.parsed.blocosDetectados.map(getDgstBlockLabel).join(' + '),
            requerente: updated.requerente || updated.edificacao || '-',
            changes: changes.length > 0 ? changes : ['Vinculado manualmente ao processo'],
          },
          ...prev,
        ].slice(0, 60)
      );

      addToast(
        'success',
        `Dados DGST vinculados a ${procLabel}`,
        changes.slice(0, 3).join(' · ') || 'Processo atualizado com sucesso.'
      );
    },
    [
      ackDgstQueueIds,
      addToast,
      canAccessDatabase,
      currentYear,
      effectiveUid,
      ensureHydrated,
      selectedYear,
    ]
  );

  const handleDismissPendingDgst = useCallback(
    async (group: PendingNewDgstGroup) => {
      await ackDgstQueueIds(group.queueIds);
      setPendingDgstGroups((prev) => prev.filter((g) => g.groupKey !== group.groupKey));
      const procLabel =
        group.parsed.e27Processo ||
        (group.parsed.numero > 0
          ? `${group.parsed.numero}/${group.parsed.ano || currentYear}`
          : group.parsed.daem || 'Sem número');

      setDgstActivityLogs((prev) =>
        [
          {
            id: `dgst-dismiss-${Date.now()}`,
            timestamp: new Date().toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
            }),
            action: 'dismissed' as const,
            processoLabel: procLabel,
            blocoLabel: group.parsed.blocosDetectados.map(getDgstBlockLabel).join(' + '),
            requerente: group.parsed.nomeEmpresarial || '-',
            changes: ['Descartado pelo operador'],
          },
          ...prev,
        ].slice(0, 60)
      );

      addToast('info', 'Envio DGST descartado', `${procLabel} não foi cadastrado.`);
    },
    [ackDgstQueueIds, addToast, currentYear]
  );

  const handleManualIngestJson = useCallback(
    async (rawInput: string) => {
      let parsedPayload: Record<string, unknown> | null = null;
      try {
        const candidate = JSON.parse(rawInput);
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsedPayload = candidate as Record<string, unknown>;
        }
      } catch {
        parsedPayload = parseRawObmReportToPayload(rawInput);
      }
      if (!parsedPayload) {
        throw new Error(
          'Conteúdo não reconhecido. Cole um JSON válido do DGST ou o texto do Relatório de Processos por OBM.'
        );
      }
      const res = await fetch('/api/dgst/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: parsedPayload, source: 'manual_test' }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `Erro HTTP ${res.status}`);
      }
      const data = await res.json();
      if (Array.isArray(data?.items) && data.items.length > 0) {
        for (const it of data.items as DgstIngestQueueItem[]) {
          await processIncomingDgstItem(it);
        }
      } else if (data?.item) {
        await processIncomingDgstItem(data.item as DgstIngestQueueItem);
      }
    },
    [processIncomingDgstItem]
  );

  const handleOpenExistingFromDgstLog = useCallback(
    (targetId: string, targetYear?: string) => {
      if (targetYear && selectedYear !== 'TODOS' && selectedYear !== targetYear) {
        hasManualYearSelectionRef.current = true;
        setSelectedYear(targetYear);
      }
      const found = latestActionContextRef.current.notifications.find((n) => n.id === targetId);
      setIsDgstInboxModalOpen(false);
      setActiveView('listagem');
      setListagemSubTab('processos');
      if (found) {
        setEditingRecord(found);
        setIsRecordModalOpen(true);
      } else {
        addToast(
          'info',
          'Exercício selecionado',
          'Localize o processo na listagem após o carregamento do ano correspondente.'
        );
      }
    },
    [addToast, selectedYear]
  );

  // ── Diagnóstico e Leitura Direta do Servidor ─────────────────────────────
  const handleForceServerRefresh = useCallback(async () => {
    if (!canAccessDatabase || !effectiveUid || isForcingServerRead) return;
    setIsForcingServerRead(true);
    setSyncFallbackNote(null);
    try {
      hydratedByIdRef.current.clear();
      const discovered = await fetchYearBucketsOnce(effectiveUid, true);
      setRemoteYears(discovered);

      const targetYears =
        selectedYear === 'TODOS'
          ? Array.from(
              new Set(
                discovered.length > 0
                  ? [...discovered, currentYear]
                  : ['2026', '2027', currentYear]
              )
            ).filter((y) => /^\d{4}$/.test(y))
          : [selectedYear];

      const perYear = await Promise.all(
        targetYears.map((yr) => fetchNotificationsForYearOnce(effectiveUid, yr, true))
      );
      const merged = applyHydrationCache(perYear.flat());
      setNotifications(merged);
      setIsSyncing(false);

      if (merged.length > 0) {
        addToast(
          'success',
          'Dados carregados do servidor!',
          `${merged.length} processo(s) recebido(s) diretamente do Firestore.`
        );
      } else {
        addToast(
          'info',
          'Consulta ao servidor concluída',
          `0 processos encontrados no espaço compartilhado (${WORKSPACE_ID}) em ${selectedYear === 'TODOS' ? 'todos os anos' : selectedYear}.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSyncFallbackNote(msg);
      setIsSyncing(false);
      addToast('warning', 'Erro na leitura direta', msg);
    } finally {
      setIsForcingServerRead(false);
    }
  }, [
    canAccessDatabase,
    effectiveUid,
    isForcingServerRead,
    selectedYear,
    currentYear,
    applyHydrationCache,
    addToast,
  ]);

  const handleRunDiagnostic = useCallback(async () => {
    if (!canAccessDatabase || !effectiveUid || isRunningDiagnostic) return;
    setIsRunningDiagnostic(true);
    try {
      const report = await runFirestoreDiagnostic(
        effectiveUid,
        AUTH_GATE_ENABLED ? isDiretorAnalise : true
      );
      setDiagnosticReport(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSyncFallbackNote(msg);
      addToast('warning', 'Falha ao diagnosticar Firestore', msg);
    } finally {
      setIsRunningDiagnostic(false);
    }
  }, [canAccessDatabase, effectiveUid, isRunningDiagnostic, isDiretorAnalise, addToast]);

  // ── Exportar Backup Completo (100% do Firestore) ──────────────────────────
  const [isExportingBackup, setIsExportingBackup] = useState(false);

  const handleExportBackup = useCallback(async () => {
    if (isExportingBackup || !canAccessDatabase || !effectiveUid) return;
    setIsExportingBackup(true);
    try {
      const backup = await buildFullBackupPayloadFromSupabase({
        uid: effectiveUid,
        email: user?.email || sessionDisplayLabel || '',
        projectId: firebaseConfig.projectId,
        databaseId: 'supabase-postgresql',
      });

      const json = JSON.stringify(backup, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const dataStr = new Date().toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dgst-backup-${dataStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      addToast(
        'success',
        'Backup completo exportado (Supabase)',
        `${backup.processosV2.length} processos · ${backup.fiscalizacoes.length} fiscalizações · ${backup.modelosV2.length} modelos · ${backup.minutasV2.length} minutas`
      );
    } catch (err: any) {
      addToast('warning', 'Erro ao exportar', err?.message ?? 'Falha desconhecida.');
    } finally {
      setIsExportingBackup(false);
    }
  }, [
    isExportingBackup,
    canAccessDatabase,
    effectiveUid,
    user,
    sessionDisplayLabel,
    addToast,
  ]);

  // Loading auth screen
  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3 text-slate-600">
          <Loader2 className="w-8 h-8 animate-spin text-red-700" />
          <p className="text-sm font-medium">Conectando ao Firebase Firestore...</p>
        </div>
      </div>
    );
  }

  // Bravo Sign-In Gate (desativado temporariamente quando AUTH_GATE_ENABLED = false)
  if (AUTH_GATE_ENABLED && !user) {
    return (
      <AuthGate
        onError={(msg) => addToast('warning', 'Autenticação necessária', msg)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-100/70 text-slate-900 flex flex-col font-sans print:bg-white">
      {/* Top Header with Year Selector & Auth Status */}
      <div className="print:hidden">
        <Header
          notifications={notifications}
          fiscalizacoes={fiscalizacoes}
          userEmail={
            sessionDisplayLabel || user?.email || user?.displayName || 'Acesso Direto · SST 10º GBM'
          }
          onSignOut={AUTH_GATE_ENABLED ? handleSignOut : undefined}
          selectedYear={
            activeView === 'listagem' && listagemSubTab === 'fiscalizacoes'
              ? fiscalizacaoYear
              : selectedYear
          }
          availableYears={
            activeView === 'listagem' && listagemSubTab === 'fiscalizacoes'
              ? availableFiscalizacaoYears
              : availableYears
          }
          onSelectYear={
            activeView === 'listagem' && listagemSubTab === 'fiscalizacoes'
              ? setFiscalizacaoYear
              : !(
                    activeView === 'listagem' &&
                    listagemSubTab === 'relatorios' &&
                    reportModality === 'fiscalizacao'
                  )
                ? handleSelectNotificationYear
                : undefined
          }
          yearScopeHint={
            activeView === 'listagem' && listagemSubTab === 'fiscalizacoes'
              ? fiscalizacaoYear === 'TODOS'
                ? 'Exibindo fiscalizações de todos os exercícios cadastrados.'
                : `Filtrando fiscalizações pelo exercício ${fiscalizacaoYear} (numeração sequencial 1/${fiscalizacaoYear} do mais antigo ao mais atual).`
              : undefined
          }
          isSyncing={
            isSyncing ||
            isFiscalizacoesLoading ||
            isTextTemplatesLoading ||
            isFunesbomTemplatesLoading ||
            isMinutasLoading ||
            isMinutasVistoriaLoading
          }
          isModelsViewActive={activeView === 'modelos'}
          onGoToModels={() => {
            setHasActivatedModelosTab(true);
            if (modelosSubTab === 'funesbom') {
              setHasActivatedFunesbomTab(true);
            }
            setActiveView('modelos');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onExportBackup={handleExportBackup}
          isExportingBackup={isExportingBackup}
          annualKPIs={annualKPIs}
          onOpenMigrationModal={() => {
            setMigrationModalTab('firestore');
            setIsMigrationModalOpen(true);
          }}
          onOpenSupabaseModal={() => {
            setMigrationModalTab('supabase');
            setIsMigrationModalOpen(true);
          }}
        />
      </div>

      {/* Main Content Area */}
      <main className="flex-1 max-w-[1680px] w-full mx-auto px-4 sm:px-6 py-6 space-y-5 print:p-0 print:max-w-none">
        {/* Segmented Workspace Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl shadow-2xs">
            <button
              type="button"
              onClick={() => {
                if (listagemSubTab === 'fiscalizacoes') {
                  setHasActivatedNotificacoesTab(true);
                }
                setActiveView('listagem');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'listagem'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>Listagem de Processos / Fiscalizações</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setHasActivatedModelosTab(true);
                if (modelosSubTab === 'funesbom') {
                  setHasActivatedFunesbomTab(true);
                }
                setActiveView('modelos');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'modelos'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>Modelos para digitação</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('minuta')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'minuta'
                  ? 'bg-red-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span>Minutas em andamento</span>
              {totalMinutasPendentesCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded tabular-nums ${
                    activeView === 'minuta'
                      ? 'bg-red-900/70 text-white'
                      : 'bg-red-100 text-red-800'
                  }`}
                >
                  {totalMinutasPendentesCount}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setDgstInboxInitialTab(pendingDgstGroups.length > 0 ? 'pendentes' : 'script');
              setIsDgstInboxModalOpen(true);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-xl border transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-2xs ${
              pendingDgstGroups.length > 0
                ? 'bg-amber-50 hover:bg-amber-100 text-amber-950 border-amber-300'
                : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
            }`}
            title="Receptor de dados em tempo real do Tampermonkey (DGST CBMERJ)"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                dgstSseConnected ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            <Radio className="w-4 h-4 text-red-700 shrink-0" />
            <span>Receptor DGST</span>
            {pendingDgstGroups.length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-amber-600 text-white tabular-nums">
                {pendingDgstGroups.length}
              </span>
            )}
          </button>
        </div>

        {/* Alerta de Processos Recebidos do DGST Aguardando Confirmação de Cadastro */}
        {pendingDgstGroups.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs print:hidden">
            <div className="flex items-start gap-3 min-w-0">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-amber-950 min-w-0">
                <p className="font-bold">
                  {pendingDgstGroups.length} processo(s) recebido(s) do DGST não localizado(s) na base atual
                </p>
                <p className="text-xs text-amber-800 mt-0.5 truncate">
                  {pendingDgstGroups
                    .map((g) => {
                      const p = g.parsed;
                      const label =
                        p.e27Processo ||
                        (p.numero > 0 ? `${p.numero}/${p.ano || currentYear}` : p.daem || 'S/N');
                      return `${label}${p.nomeEmpresarial ? ` (${p.nomeEmpresarial})` : ''}`;
                    })
                    .join(' · ')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDgstInboxInitialTab('pendentes');
                setIsDgstInboxModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Revisar e Confirmar Cadastro</span>
            </button>
          </div>
        )}
        {/* Banner opcional de migração caso existam registros locais salvos antes do Firestore */}
        {legacyLocalRecords.length > 0 && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-3">
              <CloudUpload className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-blue-950">
                <p className="font-bold">
                  Foram encontrados {legacyLocalRecords.length} registro(s) salvos localmente neste
                  navegador.
                </p>
                <p className="text-blue-800 text-xs mt-0.5">
                  Deseja enviá-los para o banco de dados Firestore na nuvem ou descartar a cópia local?
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDiscardLocalDraft}
                disabled={isMigratingLocal}
                className="px-3 py-1.5 text-xs font-medium text-blue-800 bg-white hover:bg-blue-100 border border-blue-300 rounded-lg transition-colors cursor-pointer"
              >
                Descartar local
              </button>
              <button
                type="button"
                onClick={handleMigrateLocalToFirestore}
                disabled={isMigratingLocal}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg shadow-2xs transition-colors cursor-pointer"
              >
                {isMigratingLocal ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Enviando...</span>
                  </>
                ) : (
                  <>
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>Enviar para o Firestore</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {activeView === 'listagem' ? (
          <div className="space-y-4">
            {/* Separação interna entre Processos, Fiscalizações e Gráficos e Relatórios Estatísticos */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-3 sm:px-4 sm:py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500 mr-1">
                  Visualização:
                </span>
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setListagemSubTab('processos')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      listagemSubTab === 'processos'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Processos</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHasActivatedNotificacoesTab(true);
                      setListagemSubTab('fiscalizacoes');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      listagemSubTab === 'fiscalizacoes'
                        ? 'bg-amber-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <FileWarning className="w-3.5 h-3.5" />
                    <span>Fiscalizações</span>
                    {fiscalizacoes.length > 0 && (
                      <span
                        className={`px-1.5 py-0.2 text-[10px] font-mono font-bold rounded tabular-nums ${
                          listagemSubTab === 'fiscalizacoes'
                            ? 'bg-amber-800/70 text-white'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {fiscalizacoes.length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setListagemSubTab('relatorios')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      listagemSubTab === 'relatorios'
                        ? 'bg-red-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Gráficos e Relatórios Estatísticos</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (listagemSubTab === 'processos') {
                    setHasActivatedNotificacoesTab(true);
                    setListagemSubTab('fiscalizacoes');
                  } else {
                    setListagemSubTab('processos');
                  }
                }}
                className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  listagemSubTab === 'processos'
                    ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-300'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>
                  {listagemSubTab === 'processos'
                    ? 'Alternar para Fiscalizações'
                    : 'Alternar para Processos'}
                </span>
              </button>
            </div>

            {listagemSubTab === 'processos' ? (
              <>
                {notifications.length === 0 && (
              <div
                className={`border rounded-xl p-4 shadow-xs space-y-3 ${
                  isSyncing
                    ? 'bg-blue-50 border-blue-200 text-blue-950'
                    : 'bg-amber-50 border-amber-200 text-amber-950'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {isSyncing ? (
                      <Loader2 className="w-5 h-5 text-blue-700 animate-spin shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                    )}
                    <div className="text-xs space-y-1">
                      <p className="font-bold text-sm">
                        {isSyncing
                          ? `Consultando processos no Firestore (${selectedYear === 'TODOS' ? 'Todos os Anos' : selectedYear})...`
                          : `Nenhum processo encontrado no Firestore para o exercício selecionado (${selectedYear === 'TODOS' ? 'Todos os Anos' : selectedYear})`}
                      </p>
                      <p className="opacity-90">
                        Projeto: <code className="bg-white/80 px-1.5 py-0.5 rounded border border-slate-200 font-mono">{firebaseConfig.projectId}</code>{' '}
                        · Banco: <code className="bg-white/80 px-1.5 py-0.5 rounded border border-slate-200 font-mono">{firebaseConfig.firestoreDatabaseId}</code>{' '}
                        · Espaço: <code className="bg-white/80 px-1.5 py-0.5 rounded border border-slate-200 font-mono">{WORKSPACE_ID}</code>{' '}
                        · Operador:{' '}
                        <strong className="font-mono">
                          {sessionDisplayLabel || user?.email || effectiveUid}
                        </strong>
                      </p>
                      <p className="opacity-90">
                        Exercícios no espaço compartilhado: <strong>{remoteYears.length > 0 ? remoteYears.join(', ') : 'nenhum'}</strong>{' '}
                        · Fiscalizações: <strong>{fiscalizacoes.length}</strong>{' '}
                        · Minutas compartilhadas: <strong>{minutasAndamento.length}</strong>
                      </p>
                      {!isSyncing && (
                        <p className="font-semibold text-amber-900">
                          Nenhum processo cadastrado para o exercício selecionado no espaço compartilhado ({WORKSPACE_ID}). Selecione outro exercício no cabeçalho ou clique em &quot;Ler Direto do Servidor&quot;.
                        </p>
                      )}
                      {syncFallbackNote && (
                        <p className="font-mono text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                          {syncFallbackNote}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => void handleForceServerRefresh()}
                      disabled={isForcingServerRead}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-slate-800 hover:bg-slate-900 disabled:opacity-60 rounded-lg shadow-2xs transition-colors cursor-pointer"
                    >
                      {isForcingServerRead ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Ler Direto do Servidor</span>
                    </button>
                    {selectedYear !== 'TODOS' && (
                      <button
                        type="button"
                        onClick={() => handleSelectNotificationYear('TODOS')}
                        className="px-3 py-1.5 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg shadow-2xs transition-colors cursor-pointer"
                      >
                        Buscar em Todos os Anos
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRunDiagnostic()}
                      disabled={isRunningDiagnostic}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      {isRunningDiagnostic ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Stethoscope className="w-3.5 h-3.5" />
                      )}
                      <span>Diagnosticar Banco</span>
                    </button>
                    {AUTH_GATE_ENABLED && (
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors cursor-pointer"
                      >
                        Trocar Conta
                      </button>
                    )}
                  </div>
                </div>

                {diagnosticReport && (
                  <div className="bg-white/90 border border-slate-200 rounded-lg p-3 text-xs text-slate-700 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                      <span className="font-bold text-slate-900">
                        Diagnóstico Direto do Servidor ({diagnosticReport.checkedAt})
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        Operador {diagnosticReport.uid}:{' '}
                        {diagnosticReport.userDocError
                          ? `ERRO (${diagnosticReport.userDocError})`
                          : diagnosticReport.userDocExists
                            ? 'Perfil ativo'
                            : 'Acesso direto (sem login)'}
                        {diagnosticReport.bravoRg54444Exists === true
                          ? ' · Atenção: existe cadastro em users/rg:54444'
                          : ''}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {diagnosticReport.checks.map((chk) => (
                        <div
                          key={chk.path}
                          className={`rounded border px-2.5 py-1.5 ${
                            chk.error
                              ? 'bg-rose-50 border-rose-200 text-rose-900'
                              : chk.count > 0
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 font-semibold">
                            <span>{chk.label}</span>
                            <span className="font-mono">{chk.error ? 'ERRO' : chk.count}</span>
                          </div>
                          <div className="font-mono text-[10px] opacity-75 truncate" title={chk.path}>
                            {chk.path}
                          </div>
                          {chk.error && (
                            <div className="text-[10px] text-rose-700 mt-1 break-all">
                              {chk.error}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Filter Bar */}
            <FilterBar
              filters={filters}
              setFilters={setFilters}
              onResetFilters={handleResetFilters}
              onOpenNewRecordModal={handleOpenNewRecordModal}
              onOpenImportModal={() => setIsImportModalOpen(true)}
              onOpenDgstSyncModal={() => {
                setDgstSeedCsv(null);
                setIsDgstSyncModalOpen(true);
              }}
              onOpenDgstInboxModal={() => {
                setDgstInboxInitialTab(pendingDgstGroups.length > 0 ? 'pendentes' : 'script');
                setIsDgstInboxModalOpen(true);
              }}
              pendingDgstCount={pendingDgstGroups.length}
              onOpenPrintModal={handleOpenPrintReport}
              onExportCSV={handleExportCSV}
              totalFilteredCount={filteredNotifications.length}
              locationOptions={availableLocations}
              tipoOptions={availableTipoOptions}
              classificacaoOptions={availableClassificacaoOptions}
              isLoadingClassifications={isLoadingClassifications}
              onGlobalSearch={handleGlobalSearch}
              isGlobalSearching={isGlobalSearching}
              globalSearchActive={globalSearchResults !== null}
              onClearGlobalSearch={handleClearGlobalSearch}
              globalSearchNotice={globalSearchNotice}
            />

            {/* Data Table with Expandable Rows */}
            <NotificationTable
              notifications={filteredNotifications}
              allNotifications={enrichedNotifications}
              allYearsNotifications={allYearsNotifications}
              isLoadingAllYears={isLoadingAllYears}
              hasLoadedAllYears={hasLoadedAllYears}
              selectedYear={selectedYear}
              onEnsureAllYearsLoaded={() => void loadAllYearsForComparison(false)}
              onEdit={handleEdit}
              onDelete={handleRequestDelete}
              onAddQuickNote={handleAddQuickNote}
              onPrintSingle={handlePrintSingle}
              onResetFilters={handleResetFilters}
              onUpdateNotification={handleUpdateNotification}
              selectedLocalizacao={filters.localizacao}
              onEnsureProcessVisible={handleEnsureProcessVisible}
              onOpenImportModal={handleOpenImportModal}
              onOpenNewRecordModal={handleOpenNewRecordModal}
              hydratingIds={hydratingIds}
              onHydrateNotification={(rec) => {
                void ensureHydrated(rec);
              }}
              isLoadingClassifications={isLoadingClassifications}
              onRefreshClassifications={handleRefreshClassifications}
              onApplyTipoClassificacaoFilters={handleApplyTipoClassificacaoFilters}
                />
              </>
            ) : listagemSubTab === 'relatorios' ? (
              <div className="space-y-4">
                {/* Seletor / Botão de Intercâmbio de Modalidade Estatística (Assuntos Separados) */}
                <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-3 sm:px-4 sm:py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 print:hidden">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-500 mr-1">
                      Modalidade Estatística:
                    </span>
                    <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setReportModality('processos')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          reportModality === 'processos'
                            ? 'bg-red-700 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Processos Administrativos</span>
                        <span
                          className={`px-1.5 py-0.2 text-[10px] font-mono font-bold rounded ${
                            reportModality === 'processos'
                              ? 'bg-red-900/60 text-white'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {notifications.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setHasActivatedNotificacoesTab(true);
                          setReportModality('fiscalizacao');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          reportModality === 'fiscalizacao'
                            ? 'bg-amber-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                        }`}
                      >
                        <FileWarning className="w-3.5 h-3.5" />
                        <span>Fiscalizações</span>
                        {fiscalizacoes.length > 0 && (
                          <span
                            className={`px-1.5 py-0.2 text-[10px] font-mono font-bold rounded ${
                              reportModality === 'fiscalizacao'
                                ? 'bg-amber-800/70 text-white'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {fiscalizacoes.length}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (reportModality === 'processos') {
                        setHasActivatedNotificacoesTab(true);
                        setReportModality('fiscalizacao');
                      } else {
                        setReportModality('processos');
                      }
                    }}
                    className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      reportModality === 'processos'
                        ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                        : 'bg-red-50 hover:bg-red-100 text-red-900 border-red-300'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>
                      {reportModality === 'processos'
                        ? 'Alternar para Estatísticas de Fiscalizações'
                        : 'Alternar para Estatísticas de Processos'}
                    </span>
                  </button>
                </div>

                {reportModality === 'processos' ? (
                  <Suspense fallback={LazySectionFallback}>
                    <StatisticalReportDashboard
                      notifications={notifications}
                      allYearsNotifications={allYearsNotifications}
                      isLoadingAllYears={isLoadingAllYears}
                      onEnsureAllYearsLoaded={() => void loadAllYearsForComparison(false)}
                      onRefreshAllYears={() => void loadAllYearsForComparison(true)}
                      selectedYear={selectedYear}
                      availableYears={availableYears}
                      onEditRecord={handleEdit}
                    />
                  </Suspense>
                ) : (
                  <Suspense fallback={LazySectionFallback}>
                    <FiscalizacaoStatisticalDashboard
                      records={fiscalizacoes}
                      isLoading={isFiscalizacoesLoading}
                      onOpenFiscalizacoesTab={() => {
                        setActiveView('listagem');
                        setListagemSubTab('fiscalizacoes');
                      }}
                      onSaveRecord={async (rec, isEditing) => {
                        if (!canAccessDatabase || !effectiveUid) return;
                        try {
                          await saveFiscalizacaoToFirestore(effectiveUid, rec, isEditing);
                          addToast(
                            'success',
                            isEditing ? 'Fiscalização atualizada!' : 'Fiscalização cadastrada!',
                            `Registro #${String(rec.codigo).padStart(4, '0')} (${rec.edificacao}) salvo no Firestore.`
                          );
                        } catch (err) {
                          setFatalError(err instanceof Error ? err : new Error(String(err)));
                        }
                      }}
                    />
                  </Suspense>
                )}
              </div>
            ) : (
              <Suspense fallback={LazySectionFallback}>
                <FiscalizacoesWorkspace
                  records={fiscalizacoes}
                  isLoading={isFiscalizacoesLoading}
                  selectedYear={fiscalizacaoYear}
                  onSelectYear={setFiscalizacaoYear}
                  onSaveRecord={async (rec, isEditing) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    try {
                      await saveFiscalizacaoToFirestore(effectiveUid, rec, isEditing);
                      addToast(
                        'success',
                        isEditing ? 'Notificação atualizada!' : 'Notificação cadastrada!',
                        `Registro #${String(rec.codigo).padStart(4, '0')} (${rec.edificacao}) salvo no Firestore.`
                      );
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                    }
                  }}
                  onDeleteRecord={async (recId) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    try {
                      await deleteFiscalizacaoFromFirestore(effectiveUid, recId);
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                    }
                  }}
                  onBatchImport={async (items, replaceExisting, onProgress) => {
                    if (!canAccessDatabase || !effectiveUid) return 0;
                    try {
                      const existingIds = new Set(fiscalizacoes.map((f) => f.id));
                      return await batchImportFiscalizacoesToFirestore(
                        effectiveUid,
                        items,
                        replaceExisting,
                        existingIds,
                        onProgress
                      );
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                      return 0;
                    }
                  }}
                  onClearAll={async () => {
                    if (!canAccessDatabase || !effectiveUid) return 0;
                    try {
                      return await clearAllFiscalizacoesInFirestore(effectiveUid);
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                      return 0;
                    }
                  }}
                  onNotify={addToast}
                />
              </Suspense>
            )}
          </div>
        ) : activeView === 'modelos' ? (
          <div className="space-y-4">
            {/* Separação interna entre Modelos Processuais e FUNESBOM */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-3 sm:px-4 sm:py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500 mr-1">
                  Modelos para Digitação:
                </span>
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setHasActivatedModelosTab(true);
                      setModelosSubTab('processuais');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      modelosSubTab === 'processuais'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Processuais</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHasActivatedFunesbomTab(true);
                      setModelosSubTab('funesbom');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      modelosSubTab === 'funesbom'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    <span>FUNESBOM</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (modelosSubTab === 'processuais') {
                    setHasActivatedFunesbomTab(true);
                    setModelosSubTab('funesbom');
                  } else {
                    setHasActivatedModelosTab(true);
                    setModelosSubTab('processuais');
                  }
                }}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>
                  {modelosSubTab === 'processuais'
                    ? 'Alternar para FUNESBOM'
                    : 'Alternar para Processuais'}
                </span>
              </button>
            </div>

            {modelosSubTab === 'processuais' ? (
              <Suspense fallback={LazySectionFallback}>
                <TextModelsWorkspace
                  customTemplates={textTemplates}
                  isLoading={isTextTemplatesLoading}
                  notifications={notifications}
                  fiscalizacoes={fiscalizacoes}
                  onSaveTemplate={async (tpl) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    try {
                      await saveTextTemplateToFirestore(effectiveUid, tpl);
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                    }
                  }}
                  onDeleteTemplate={async (tplId) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    try {
                      await deleteTextTemplateFromFirestore(effectiveUid, tplId);
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                    }
                  }}
                  onNotify={addToast}
                />
              </Suspense>
            ) : (
              <Suspense fallback={LazySectionFallback}>
                <FunesbomWorkspace
                  customTemplates={funesbomTemplates}
                  isLoading={isFunesbomTemplatesLoading}
                  notifications={notifications}
                  onSaveTemplate={async (tpl) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    try {
                      await saveFunesbomTemplateToFirestore(effectiveUid, tpl);
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                    }
                  }}
                  onDeleteTemplate={async (tplId) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    try {
                      await deleteFunesbomTemplateFromFirestore(effectiveUid, tplId);
                    } catch (err) {
                      setFatalError(err instanceof Error ? err : new Error(String(err)));
                    }
                  }}
                  onNotify={addToast}
                />
              </Suspense>
            )}
          </div>
        ) : activeView === 'minuta' ? (
          <div className="space-y-4">
            {/* Separação interna entre Minuta Processual e Minuta de Vistoria/Notificação */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-3 sm:px-4 sm:py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-500 mr-1">
                  Minutas em Andamento:
                </span>
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setMinutaSubTab('processual')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      minutaSubTab === 'processual'
                        ? 'bg-red-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                    <span>Processual</span>
                    {minutasPendentesCount > 0 && (
                      <span
                        className={`px-1.5 py-0.2 text-[10px] font-mono font-bold rounded tabular-nums ${
                          minutaSubTab === 'processual'
                            ? 'bg-red-900/70 text-white'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {minutasPendentesCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setMinutaSubTab('vistoria')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      minutaSubTab === 'vistoria'
                        ? 'bg-red-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>Vistoria/Notificação</span>
                    {minutasVistoriaPendentesCount > 0 && (
                      <span
                        className={`px-1.5 py-0.2 text-[10px] font-mono font-bold rounded tabular-nums ${
                          minutaSubTab === 'vistoria'
                            ? 'bg-red-900/70 text-white'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {minutasVistoriaPendentesCount}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  setMinutaSubTab((prev) => (prev === 'processual' ? 'vistoria' : 'processual'))
                }
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>
                  {minutaSubTab === 'processual'
                    ? 'Alternar para Vistoria/Notificação'
                    : 'Alternar para Processual'}
                </span>
              </button>
            </div>

            {minutaSubTab === 'processual' ? (
              <Suspense fallback={LazySectionFallback}>
                <MinutaAndamentoWorkspace
                  items={minutasAndamento}
                  isLoading={isMinutasLoading}
                  isDiretorAnalise={AUTH_GATE_ENABLED ? isDiretorAnalise : true}
                  currentUserUid={effectiveUid}
                  currentUserLabel={
                    sessionDisplayLabel || user?.email || user?.displayName || 'Acesso Direto · SST 10º GBM'
                  }
                  notifications={notifications}
                  onCreateMinuta={async (input) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    await createMinutaAndamento(
                      effectiveUid,
                      sessionDisplayLabel || user?.email || user?.displayName || 'Diretor de Análise',
                      input
                    );
                  }}
                  onUpdateDiretriz={async (item, patch) => {
                    await updateMinutaDiretriz(item, patch);
                  }}
                  onUpdateExecucaoEquipe={async (item, params) => {
                    await updateMinutaExecucaoEquipe(item, params);
                  }}
                  onArchiveCompleted={async (allItems) => {
                    const count = await archiveCompletedMinutas(allItems);
                    if (count > 0) {
                      addToast(
                        'success',
                        'Itens prontos arquivados!',
                        `${count} determinação(ões) concluída(s) movida(s) para Arquivados.`
                      );
                    }
                  }}
                  onDeleteMinuta={async (minutaId) => {
                    await deleteMinutaAndamento(minutaId);
                    addToast('info', 'Item removido da Minuta de Andamento.');
                  }}
                  onOpenProcess={(processId, processNumero) => {
                    const byId = processId ? notifications.find((n) => n.id === processId) : undefined;
                    const cleanNum = (processNumero || '').replace(/[^\d]/g, '');
                    const byNum =
                      byId ||
                      notifications.find(
                        (n) =>
                          (cleanNum && String(n.numero) === cleanNum) ||
                          (processNumero &&
                            (n.processo || '').toLowerCase() === processNumero.toLowerCase())
                      );
                    if (byNum) {
                      handleEdit(byNum);
                    } else {
                      addToast(
                        'info',
                        'Processo não encontrado no exercício atual',
                        'Altere o Ano de Exercício no cabeçalho para "Todos os Anos" se o processo for de outro exercício.'
                      );
                    }
                  }}
                  onPushBilheteToProcess={async (targetProc, textoBilhete, actorName) => {
                    const hydratedProc =
                      targetProc._hydrated === false
                        ? await ensureHydrated(targetProc).catch(() => targetProc)
                        : targetProc;
                    const todayBR = new Date().toLocaleDateString('pt-BR');
                    const nowTimeBR = new Date().toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    const nowISO = new Date().toISOString();
                    const existingBilhetes = Array.isArray(hydratedProc.detalhesSST?.listaBilhetes)
                      ? hydratedProc.detalhesSST.listaBilhetes
                      : [];
                    const nextOrdem = existingBilhetes.length + 1;
                    const novoBilhete = {
                      id: `bilhete-minuta-${Date.now()}`,
                      ordem: nextOrdem,
                      tipo: (nextOrdem === 1 ? 'primeiro' : 'intermediario') as
                        | 'primeiro'
                        | 'intermediario'
                        | 'ultimo',
                      tipoDetalhe: 'BILHETE' as const,
                      rotulo: `${nextOrdem}º Bilhete (Minuta)`,
                      data: todayBR,
                      dias: 0,
                      autoContagemDias: true,
                      statusOuParecer: 'EMITIDO',
                      despacho: textoBilhete.slice(0, 500),
                      autor: actorName.slice(0, 120),
                    };

                    const updatedProc: BuildingNotification = {
                      ...hydratedProc,
                      detalhesSST: {
                        ...(hydratedProc.detalhesSST || {}),
                        dataBilhete: hydratedProc.detalhesSST?.dataBilhete || todayBR,
                        ultimoBilhete: todayBR,
                        listaBilhetes: [...existingBilhetes, novoBilhete],
                      },
                      historico: [
                        {
                          id: `log-minuta-bilhete-${Date.now()}`,
                          data: `${todayBR} ${nowTimeBR}`,
                          autor: actorName,
                          acao: 'Bilhete via Minuta de Andamento',
                          detalhes: textoBilhete.slice(0, 1000),
                        },
                        ...(hydratedProc.historico || []),
                      ].slice(0, 150),
                      atualizadoEm: nowISO,
                    };

                    await handleUpdateNotification(updatedProc);
                  }}
                  onNotify={addToast}
                />
              </Suspense>
            ) : (
              <Suspense fallback={LazySectionFallback}>
                <MinutaVistoriaWorkspace
                  items={minutasVistoria}
                  isLoading={isMinutasVistoriaLoading}
                  isDiretorAnalise={AUTH_GATE_ENABLED ? isDiretorAnalise : true}
                  currentUserUid={effectiveUid}
                  currentUserLabel={
                    sessionDisplayLabel || user?.email || user?.displayName || 'Acesso Direto · SST 10º GBM'
                  }
                  notifications={notifications}
                  onCreateMinuta={async (input) => {
                    if (!canAccessDatabase || !effectiveUid) return;
                    await createMinutaVistoria(
                      effectiveUid,
                      sessionDisplayLabel || user?.email || user?.displayName || 'Diretor de Análise',
                      input
                    );
                  }}
                  onUpdateDiretriz={async (item, patch) => {
                    await updateMinutaVistoriaDiretriz(item, patch);
                  }}
                  onUpdateExecucaoEquipe={async (item, params) => {
                    await updateMinutaVistoriaExecucaoEquipe(item, params);
                  }}
                  onArchiveCompleted={async (allItems) => {
                    const count = await archiveCompletedMinutasVistoria(allItems);
                    if (count > 0) {
                      addToast(
                        'success',
                        'Itens prontos arquivados!',
                        `${count} registro(s) concluído(s) movido(s) para Arquivados.`
                      );
                    }
                  }}
                  onDeleteMinuta={async (minutaId) => {
                    await deleteMinutaVistoria(minutaId);
                    addToast('info', 'Item removido da Minuta de Vistoria/Notificação.');
                  }}
                  onOpenProcess={(processId, processNumero) => {
                    const byId = processId ? notifications.find((n) => n.id === processId) : undefined;
                    const cleanNum = (processNumero || '').replace(/[^\d]/g, '');
                    const byNum =
                      byId ||
                      notifications.find(
                        (n) =>
                          (cleanNum && String(n.numero) === cleanNum) ||
                          (processNumero &&
                            (n.processo || '').toLowerCase() === processNumero.toLowerCase())
                      );
                    if (byNum) {
                      handleEdit(byNum);
                    } else {
                      addToast(
                        'info',
                        'Processo não encontrado no exercício atual',
                        'Altere o Ano de Exercício no cabeçalho para "Todos os Anos" se o processo for de outro exercício.'
                      );
                    }
                  }}
                  onNotify={addToast}
                />
              </Suspense>
            )}
          </div>
        ) : null}
      </main>

      {/* Institutional Footer */}
      <footer className="bg-white border-t border-slate-200 mt-12 py-5 text-center text-xs text-slate-500 print:hidden">
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-red-700" />
            <span className="font-semibold text-slate-700">
              Corpo de Bombeiros Militar do Estado do Rio de Janeiro · CBMERJ
            </span>
          </div>
          <div className="flex items-center gap-4 text-slate-500">
            <span>SST - 10º GBM (Angra dos Reis)</span>
          </div>
        </div>
      </footer>

      {/* Record Creation / Edition Modal */}
      {isRecordModalOpen && (
        <RecordModal
          key={editingRecord ? editingRecord.id : 'new'}
          isOpen={isRecordModalOpen}
          onClose={handleCloseRecordModal}
          onSave={handleSaveRecord}
          editingRecord={editingRecord}
          nextNumber={nextNumber}
          vocabularySuggestions={classificacaoVocabularySuggestions}
        />
      )}

      {/* Import CSV Modal */}
      {isImportModalOpen && (
        <Suspense fallback={null}>
          <ImportCsvModal
            isOpen={isImportModalOpen}
            onClose={() => setIsImportModalOpen(false)}
            onImport={handleImportCsv}
            onOpenDgstSyncWithText={(csvText, fileName) => {
              setDgstSeedCsv({ text: csvText, fileName });
              setIsDgstSyncModalOpen(true);
            }}
            currentCount={notifications.length}
          />
        </Suspense>
      )}

      {/* DGST Reconciliation & Push to Firestore Modal */}
      {isDgstSyncModalOpen && (
        <Suspense fallback={null}>
          <DgstSyncModal
            key={dgstSeedCsv ? dgstSeedCsv.fileName : 'dgst-default'}
            isOpen={isDgstSyncModalOpen}
            onClose={() => {
              setIsDgstSyncModalOpen(false);
              setDgstSeedCsv(null);
            }}
            existingNotifications={notifications}
            initialCsvText={dgstSeedCsv?.text}
            initialFileName={dgstSeedCsv?.fileName}
            onSyncToFirestore={handleDgstSyncToFirestore}
          />
        </Suspense>
      )}

      {/* DGST Tampermonkey Receiver & Confirmation Modal */}
      {isDgstInboxModalOpen && (
        <DgstInboxModal
          key={`dgst-inbox-${dgstInboxInitialTab}`}
          isOpen={isDgstInboxModalOpen}
          onClose={() => setIsDgstInboxModalOpen(false)}
          sseConnected={dgstSseConnected}
          pendingGroups={pendingDgstGroups}
          activityLogs={dgstActivityLogs}
          existingNotifications={notifications}
          onConfirmCreateNew={handleConfirmCreateNewFromDgst}
          onConfirmCreateNewBatch={handleConfirmCreateNewBatchFromDgst}
          onLinkToExisting={handleLinkPendingToExisting}
          onDismissPending={handleDismissPendingDgst}
          onOpenExistingProcess={handleOpenExistingFromDgstLog}
          onManualIngestJson={handleManualIngestJson}
          initialTab={dgstInboxInitialTab}
        />
      )}

      {/* Print Document Modal */}
      {isPrintModalOpen && (
        <Suspense fallback={null}>
          <PrintReportModal
            isOpen={isPrintModalOpen}
            onClose={() => setIsPrintModalOpen(false)}
            singleRecord={singlePrintRecord}
            recordsList={filteredNotifications}
          />
        </Suspense>
      )}

      {/* Modal de Confirmação de Exclusão Total (compatível com iFrame, sem window.confirm) */}
      {isClearConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-rose-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-100 shrink-0" />
                <h3 className="text-sm font-bold">Excluir Registros do Firestore</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(false)}
                disabled={isClearingRemote}
                className="p-1 rounded-lg text-rose-100 hover:text-white hover:bg-rose-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs sm:text-sm text-slate-700">
              <p>
                Tem certeza de que deseja{' '}
                <strong>excluir todos os {notifications.length} registro(s)</strong>{' '}
                {selectedYear === 'TODOS'
                  ? 'de todos os anos de exercício'
                  : `do exercício ${selectedYear}`}{' '}
                no banco de dados Firestore?
              </p>
              <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                {selectedYear === 'TODOS'
                  ? 'Atenção: todos os exercícios exibidos serão apagados permanentemente da nuvem.'
                  : `Apenas os registros do exercício ${selectedYear} serão apagados; os demais anos cadastrados permanecem preservados.`}
              </p>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(false)}
                disabled={isClearingRemote}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeClearAllData}
                disabled={isClearingRemote}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 active:bg-rose-900 disabled:opacity-60 rounded-lg shadow-xs transition-colors cursor-pointer"
              >
                {isClearingRemote ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isClearingRemote ? 'Excluindo...' : 'Sim, Excluir Tudo'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão Individual */}
      {deletingRecord && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-single-modal-title"
        >
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-rose-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-100 shrink-0" />
                <h3 id="delete-single-modal-title" className="text-sm font-bold">
                  Confirmar Exclusão de Processo
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeletingRecord(null)}
                disabled={isDeletingSingle}
                className="p-1 rounded-lg text-rose-100 hover:text-white hover:bg-rose-800 transition-colors cursor-pointer"
                aria-label="Fechar confirmação de exclusão"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs sm:text-sm text-slate-700">
              <p>
                Tem certeza de que deseja <strong>excluir permanentemente</strong> este processo do banco de dados Firestore?
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
                <p>
                  <span className="text-slate-500">Processo:</span>{' '}
                  <strong className="font-mono text-slate-900">
                    {formatProcessoNumeroAno(
                      deletingRecord.processo !== undefined ? deletingRecord.processo : deletingRecord.numero,
                      {
                        ano: deletingRecord.anoExercicio,
                        dataRef: deletingRecord.dataEntrada || deletingRecord.dataExpedicao,
                      }
                    )}
                  </strong>
                </p>
                <p className="truncate">
                  <span className="text-slate-500">Requerente:</span>{' '}
                  <strong className="text-slate-900 uppercase">
                    {deletingRecord.requerente || deletingRecord.edificacao}
                  </strong>
                </p>
                {deletingRecord.tipoProcesso && (
                  <p className="truncate">
                    <span className="text-slate-500">Tipo:</span>{' '}
                    <span className="font-medium text-slate-800">{deletingRecord.tipoProcesso}</span>
                  </p>
                )}
              </div>
              <p className="text-[11px] text-rose-700 font-medium">
                Esta ação não pode ser desfeita. Todos os dados, bilhetes e histórico deste processo serão removidos.
              </p>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingRecord(null)}
                disabled={isDeletingSingle}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void executeDeleteSingleRecord()}
                disabled={isDeletingSingle}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 active:bg-rose-900 disabled:opacity-60 rounded-lg shadow-xs transition-colors cursor-pointer"
              >
                {isDeletingSingle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isDeletingSingle ? 'Excluindo...' : 'Sim, Excluir Processo'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assistente de Migração & Reestruturação Firestore V2 */}
      {isMigrationModalOpen && (
        <Suspense fallback={null}>
          <MigrationAssistantModal
            isOpen={isMigrationModalOpen}
            onClose={() => setIsMigrationModalOpen(false)}
            uid={effectiveUid}
            onExportBackup={handleExportBackup}
            isExportingBackup={isExportingBackup}
            onDualReadToggled={() => setDualReadVersion((v) => v + 1)}
            onNotify={addToast}
            initialTab={migrationModalTab}
          />
        </Suspense>
      )}

      {/* Toast Alert Feedback */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
