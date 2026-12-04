import React, { Suspense, lazy, useCallback, useState, useEffect, useMemo, useRef } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { Unsubscribe } from 'firebase/firestore';
import { BuildingNotification, FilterState } from './types';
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
import { auth, isAuthorizedUser, signOutFirebase } from './firebase';
import {
  batchImportNotificationsToFirestore,
  clearYearNotificationsInFirestore,
  deleteNotificationFromFirestore,
  ensureUserProfile,
  inferAnoExercicio,
  saveNotificationToFirestore,
  subscribeToNotificationsForYear,
  subscribeToYearBuckets,
  syncDgstCorrelationToFirestore,
  updateHistoricoAndDetailsInFirestore,
} from './services/firestoreNotifications';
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
} from 'lucide-react';
import { FiscalizacaoRecord } from './types/fiscalizacao';
import { ProcessTextTemplate } from './types/textTemplate';
import { MinutaAndamentoItem } from './types/minuta';
import {
  batchImportFiscalizacoesToFirestore,
  clearAllFiscalizacoesInFirestore,
  deleteFiscalizacaoFromFirestore,
  saveFiscalizacaoToFirestore,
  subscribeToFiscalizacoes,
} from './services/firestoreFiscalizacoes';
import {
  deleteTextTemplateFromFirestore,
  saveTextTemplateToFirestore,
  subscribeToTextTemplates,
} from './services/firestoreTextTemplates';
import {
  archiveCompletedMinutas,
  checkIsDiretorAnalise,
  createMinutaAndamento,
  deleteMinutaAndamento,
  subscribeToMinutasAndamento,
  updateMinutaDiretriz,
  updateMinutaExecucaoEquipe,
} from './services/firestoreMinutas';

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
const MinutaAndamentoWorkspace = lazy(() =>
  import('./components/MinutaAndamentoWorkspace').then((m) => ({
    default: m.MinutaAndamentoWorkspace,
  }))
);

const LazySectionFallback = (
  <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-2.5 text-sm text-slate-600 shadow-xs">
    <Loader2 className="w-4 h-4 animate-spin text-red-700" />
    <span>Carregando módulo...</span>
  </div>
);

const STORAGE_KEY = 'cbmerj_sst_notificacoes_v8_clean';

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
  const [sessionDisplayLabel, setSessionDisplayLabel] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  if (fatalError) {
    throw fatalError;
  }

  // Year Partitioning State (preserva 2026, prepara 2027+, economiza leituras diárias no Spark)
  const currentYear = String(new Date().getFullYear());
  const [selectedYear, setSelectedYear] = useState<string>(currentYear);
  const [fiscalizacaoYear, setFiscalizacaoYear] = useState<string>(currentYear);
  const [remoteYears, setRemoteYears] = useState<string[]>([]);

  // Cloud Notifications State
  const [notifications, setNotifications] = useState<BuildingNotification[]>([]);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  // Fiscalizações / Notificações State (Módulo independente)
  const [fiscalizacoes, setFiscalizacoes] = useState<FiscalizacaoRecord[]>([]);
  const [isFiscalizacoesLoading, setIsFiscalizacoesLoading] = useState<boolean>(false);
  const [hasActivatedNotificacoesTab, setHasActivatedNotificacoesTab] = useState<boolean>(false);

  // Modelos de Textos State
  const [textTemplates, setTextTemplates] = useState<ProcessTextTemplate[]>([]);
  const [isTextTemplatesLoading, setIsTextTemplatesLoading] = useState<boolean>(false);
  const [hasActivatedModelosTab, setHasActivatedModelosTab] = useState<boolean>(false);

  // Minuta de Andamento State (Mural compartilhado Diretor de Análise <-> Equipe)
  const [minutasAndamento, setMinutasAndamento] = useState<MinutaAndamentoItem[]>([]);
  const [isMinutasLoading, setIsMinutasLoading] = useState<boolean>(false);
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

  // Monitor Firebase Authentication
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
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

  // Listen to existing year buckets after auth is ready
  useEffect(() => {
    if (!authReady || !user) return;
    let unsub: Unsubscribe | undefined;
    try {
      unsub = subscribeToYearBuckets(user.uid, (years) => {
        setRemoteYears(years);
      });
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
    return () => {
      unsub?.();
    };
  }, [authReady, user]);

  // Listen to notifications for the selected year (or all discovered years) ONLY when authenticated
  useEffect(() => {
    if (!authReady || !user) return;

    setIsSyncing(true);
    const unsubs: Unsubscribe[] = [];
    const recordsByYear = new Map<string, BuildingNotification[]>();

    const targetYears =
      selectedYear === 'TODOS'
        ? Array.from(new Set([...remoteYears, '2026', '2027', currentYear])).filter((y) =>
            /^\d{4}$/.test(y)
          )
        : [selectedYear];

    try {
      targetYears.forEach((yr) => {
        const unsub = subscribeToNotificationsForYear(user.uid, yr, (items) => {
          recordsByYear.set(yr, items);
          const merged: BuildingNotification[] = [];
          recordsByYear.forEach((arr) => merged.push(...arr));
          setNotifications(merged);
          setIsSyncing(false);
        });
        unsubs.push(unsub);
      });

      if (targetYears.length === 0) {
        setNotifications([]);
        setIsSyncing(false);
      }
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, selectedYear, remoteYears, currentYear]);

  // Aplica no Firestore os 2 ajustes solicitados do confronto (64442 -> DIR. DIVISÃO e cadastro 73456/2026)
  const hasAppliedOpen42FixRef = useRef(false);
  useEffect(() => {
    if (!authReady || !user || isSyncing || notifications.length === 0) return;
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
          await saveNotificationToFirestore(user.uid, updated64442, true, yr64442, yr64442);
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
          await saveNotificationToFirestore(user.uid, record73456, false, '2026');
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
  }, [authReady, user, isSyncing, notifications, selectedYear]);

  // Sincronização idempotente de vínculos bidirecionais (PROCESSO ANTIGO <-> PROCESSO SEGUINTE) no Firestore
  const hasAppliedProcessLinksRef = useRef(false);
  useEffect(() => {
    if (!authReady || !user || isSyncing || notifications.length === 0) return;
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
        const res = await syncDgstCorrelationToFirestore(user.uid, updates, [], selectedYear);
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
  }, [authReady, user, isSyncing, notifications, selectedYear]);

  // Filters State
  const defaultFilters: FilterState = {
    dataInicial: '',
    dataFinal: '',
    obm: '',
    status: '',
    localizacao: '',
    vencimento: 'todos',
    ordenacaoCampo: 'numero',
    ordenacaoDirecao: 'asc',
    termoBusca: '',
    mostrarOcultos: false,
  };

  const [filters, setFilters] = useState<FilterState>(defaultFilters);

  // Active Workspace View ('listagem' | 'relatorios' | 'notificacoes' | 'modelos' | 'minuta')
  const [activeView, setActiveView] = useState<
    'listagem' | 'relatorios' | 'notificacoes' | 'modelos' | 'minuta'
  >('listagem');
  const [reportModality, setReportModality] = useState<'processos' | 'fiscalizacao'>('processos');

  // Assinatura global em tempo real de Fiscalizações / Notificações (com cache persistente local no Firestore)
  useEffect(() => {
    if (authReady && user && !hasActivatedNotificacoesTab) {
      setHasActivatedNotificacoesTab(true);
    }
  }, [authReady, user, hasActivatedNotificacoesTab]);

  useEffect(() => {
    if (!authReady || !user || !hasActivatedNotificacoesTab) return;
    setIsFiscalizacoesLoading(true);
    let unsub: Unsubscribe | undefined;
    try {
      unsub = subscribeToFiscalizacoes(user.uid, (items) => {
        setFiscalizacoes(items);
        setIsFiscalizacoesLoading(false);
      });
    } catch (err) {
      setIsFiscalizacoesLoading(false);
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
    return () => {
      unsub?.();
    };
  }, [authReady, user, hasActivatedNotificacoesTab]);

  // Assinatura sob demanda dos Modelos de Textos salvos no Firestore
  useEffect(() => {
    if (!authReady || !user || !hasActivatedModelosTab) return;
    setIsTextTemplatesLoading(true);
    let unsub: Unsubscribe | undefined;
    try {
      unsub = subscribeToTextTemplates(user.uid, (items) => {
        setTextTemplates(items);
        setIsTextTemplatesLoading(false);
      });
    } catch (err) {
      setIsTextTemplatesLoading(false);
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
    return () => {
      unsub?.();
    };
  }, [authReady, user, hasActivatedModelosTab]);

  // Assinatura em tempo real do mural compartilhado "Minuta de Andamento"
  useEffect(() => {
    if (!authReady || !user) return;
    setIsMinutasLoading(true);
    let unsub: Unsubscribe | undefined;
    try {
      unsub = subscribeToMinutasAndamento((items) => {
        setMinutasAndamento(items);
        setIsMinutasLoading(false);
      });
    } catch (err) {
      setIsMinutasLoading(false);
      console.error('Falha ao assinar Minuta de Andamento:', err);
    }
    return () => {
      unsub?.();
    };
  }, [authReady, user]);

  const minutasPendentesCount = useMemo(
    () => minutasAndamento.filter((m) => !m.arquivado && m.statusExecucao === 'PENDENTE').length,
    [minutasAndamento]
  );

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

  // Filtered & Sorted notifications
  const filteredNotifications = useMemo(() => {
    return notifications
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
            cleanProcessLinkValue(item.detalhesSST?.docGerado).toLowerCase().includes(term);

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
            !matchLinkedProc
          ) {
            return false;
          }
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
  }, [notifications, filters]);

  const latestActionContextRef = useRef({
    user,
    selectedYear,
    currentYear,
    notifications,
    filteredNotifications,
  });
  latestActionContextRef.current = {
    user,
    selectedYear,
    currentYear,
    notifications,
    filteredNotifications,
  };

  // Handlers
  const handleResetFilters = useCallback(() => {
    setFilters(defaultFilters);
    addToast('info', 'Filtros redefinidos', 'Visualizando todos os registros ativos em ordem numérica.');
  }, [addToast]);

  const handleOpenNewRecordModal = useCallback(() => {
    setEditingRecord(null);
    setIsRecordModalOpen(true);
  }, []);

  const handleOpenImportModal = useCallback(() => {
    setIsImportModalOpen(true);
  }, []);

  const handleEdit = useCallback((notification: BuildingNotification) => {
    setEditingRecord(notification);
    setIsRecordModalOpen(true);
  }, []);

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
    if (!user) return;
    const fallbackYear = selectedYear === 'TODOS' ? currentYear : selectedYear;
    const prevYear = editingRecord ? inferAnoExercicio(editingRecord, fallbackYear) : undefined;
    try {
      const saved = await saveNotificationToFirestore(
        user.uid,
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
        await syncDgstCorrelationToFirestore(user.uid, reciprocalUpdates, [], fallbackYear);
      }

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
    const { user: currentUser, notifications: currentNotifs, selectedYear: selYear, currentYear: curYear } =
      latestActionContextRef.current;
    if (!currentUser) return;
    const target = currentNotifs.find((n) => n.id === id);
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
      await updateHistoricoAndDetailsInFirestore(currentUser.uid, target, newHistorico, fallbackYear);
      addToast('success', 'Despacho salvo no Firestore!', 'Novo evento gravado na linha do tempo do processo.');
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [addToast]);

  const handleOpenPrintReport = useCallback(() => {
    setSinglePrintRecord(null);
    setIsPrintModalOpen(true);
  }, []);

  const handlePrintSingle = useCallback((notification: BuildingNotification) => {
    setSinglePrintRecord(notification);
    setIsPrintModalOpen(true);
  }, []);

  const handleExportCSV = () => {
    exportToCSV(
      filteredNotifications,
      `notificacoes-edificacoes-${selectedYear}-${new Date().toISOString().split('T')[0]}.csv`
    );
    addToast('success', 'Planilha exportada com sucesso!', 'Arquivo CSV gerado com todos os campos e filtros aplicados.');
  };

  const handleImportCsv = async (items: BuildingNotification[], replaceExisting: boolean) => {
    if (!user) return;
    if (items.length > 10) {
      addToast(
        'info',
        'Gravando registros no Firestore...',
        `Enviando ${items.length} registro(s) em lotes seguros para a nuvem.`
      );
    }
    try {
      const result = await batchImportNotificationsToFirestore(
        user.uid,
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
    if (!user) return;
    const result = await syncDgstCorrelationToFirestore(
      user.uid,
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
    if (!user || legacyLocalRecords.length === 0) return;
    setIsMigratingLocal(true);
    try {
      const result = await batchImportNotificationsToFirestore(
        user.uid,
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
    if (!user || !deletingRecord || isDeletingSingle) return;
    setIsDeletingSingle(true);
    const target = deletingRecord;
    const fallbackYear = selectedYear === 'TODOS' ? currentYear : selectedYear;
    const procLabel = formatProcessoNumeroAno(
      target.processo !== undefined ? target.processo : target.numero,
      { ano: target.anoExercicio, dataRef: target.dataEntrada || target.dataExpedicao }
    );

    try {
      await deleteNotificationFromFirestore(user.uid, target, fallbackYear);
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
    if (!user) return;
    setIsClearingRemote(true);
    const yearsToClear =
      selectedYear === 'TODOS'
        ? availableYears
        : [selectedYear];

    try {
      const deletedCount = await clearYearNotificationsInFirestore(user.uid, yearsToClear);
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
    const { user: currentUser, selectedYear: selYear, currentYear: curYear } =
      latestActionContextRef.current;
    if (!currentUser) return;
    const fallbackYear = selYear === 'TODOS' ? curYear : selYear;
    const prevYear = inferAnoExercicio(updated, fallbackYear);
    try {
      await saveNotificationToFirestore(currentUser.uid, updated, true, fallbackYear, prevYear);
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

  // ── Exportar Backup Completo ──────────────────────────────────────────────
  const [isExportingBackup, setIsExportingBackup] = useState(false);

  const handleExportBackup = useCallback(async () => {
    if (isExportingBackup) return;
    setIsExportingBackup(true);
    try {
      const { getDocs, collection } = await import('firebase/firestore');
      const { db } = await import('./firebase');
      const uid = user?.uid ?? 'desconhecido';

      // Buscar dados que ainda não estão em memória (textTemplates e minutas
      // podem estar vazios se o usuário não visitou aquela aba)
      let allTextTemplates = textTemplates;
      let allMinutas = minutasAndamento;
      try {
        if (allTextTemplates.length === 0) {
          const snap = await getDocs(collection(db, 'users', uid, 'textTemplates'));
          allTextTemplates = snap.docs.map((d) => ({ id: d.id, ...d.data() } as any));
        }
      } catch { /* usa o que tem em memória */ }
      try {
        if (allMinutas.length === 0) {
          const snap = await getDocs(collection(db, 'minutasAndamento'));
          allMinutas = snap.docs.map((d) => ({ id: d.id, ...d.data() } as any));
        }
      } catch { /* usa o que tem em memória */ }

      const backup = {
        exportadoEm: new Date().toISOString(),
        versao: '1.0',
        uid,
        email: user?.email ?? null,
        totais: {
          notifications: notifications.length,
          fiscalizacoes: fiscalizacoes.length,
          textTemplates: allTextTemplates.length,
          minutasAndamento: allMinutas.length,
        },
        notifications,
        fiscalizacoes,
        textTemplates: allTextTemplates,
        minutasAndamento: allMinutas,
      };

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
        'Backup exportado',
        `${backup.totais.notifications} processos · ${backup.totais.fiscalizacoes} fiscalizações · ${backup.totais.textTemplates} modelos · ${backup.totais.minutasAndamento} minutas`
      );
    } catch (err: any) {
      addToast('warning', 'Erro ao exportar', err?.message ?? 'Falha desconhecida.');
    } finally {
      setIsExportingBackup(false);
    }
  }, [isExportingBackup, user, notifications, fiscalizacoes, textTemplates, minutasAndamento]);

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

  // Google Sign-In Gate
  if (!user) {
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
          userEmail={sessionDisplayLabel || user.email || user.displayName || user.uid}
          onSignOut={handleSignOut}
          selectedYear={activeView === 'notificacoes' ? fiscalizacaoYear : selectedYear}
          availableYears={
            activeView === 'notificacoes' ? availableFiscalizacaoYears : availableYears
          }
          onSelectYear={
            activeView === 'notificacoes'
              ? setFiscalizacaoYear
              : !(activeView === 'relatorios' && reportModality === 'fiscalizacao')
              ? setSelectedYear
              : undefined
          }
          yearScopeHint={
            activeView === 'notificacoes'
              ? fiscalizacaoYear === 'TODOS'
                ? 'Exibindo fiscalizações de todos os exercícios cadastrados.'
                : `Filtrando fiscalizações pelo exercício ${fiscalizacaoYear} (numeração sequencial 1/${fiscalizacaoYear} do mais antigo ao mais atual).`
              : undefined
          }
          isSyncing={
            isSyncing || isFiscalizacoesLoading || isTextTemplatesLoading || isMinutasLoading
          }
          isModelsViewActive={activeView === 'modelos'}
          onGoToModels={() => {
            setHasActivatedModelosTab(true);
            setActiveView('modelos');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onExportBackup={handleExportBackup}
          isExportingBackup={isExportingBackup}
        />
      </div>

      {/* Main Content Area */}
      <main className="flex-1 max-w-[1680px] w-full mx-auto px-4 sm:px-6 py-6 space-y-5 print:p-0 print:max-w-none">
        {/* Segmented Workspace Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl shadow-2xs">
            <button
              type="button"
              onClick={() => setActiveView('listagem')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'listagem'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>Listagem de Processos</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('relatorios')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'relatorios'
                  ? 'bg-red-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Gráficos e Relatórios Estatísticos</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('notificacoes')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'notificacoes'
                  ? 'bg-amber-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <FileWarning className="w-4 h-4" />
              <span>Fiscalizações</span>
              {fiscalizacoes.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${
                    activeView === 'notificacoes'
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
              onClick={() => {
                setHasActivatedModelosTab(true);
                setActiveView('modelos');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'modelos'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>Modelos de Textos</span>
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
              <span>Minuta de Andamento</span>
              {minutasPendentesCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded tabular-nums ${
                    activeView === 'minuta'
                      ? 'bg-red-900/70 text-white'
                      : 'bg-red-100 text-red-800'
                  }`}
                >
                  {minutasPendentesCount}
                </span>
              )}
            </button>
          </div>
        </div>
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
          <>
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
              onOpenPrintModal={handleOpenPrintReport}
              onExportCSV={handleExportCSV}
              totalFilteredCount={filteredNotifications.length}
              locationOptions={availableLocations}
            />

            {/* Data Table with Expandable Rows */}
            <NotificationTable
              notifications={filteredNotifications}
              allNotifications={notifications}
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
            />
          </>
        ) : activeView === 'relatorios' ? (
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
                  onOpenFiscalizacoesTab={() => setActiveView('notificacoes')}
                  onSaveRecord={async (rec, isEditing) => {
                    if (!user) return;
                    try {
                      await saveFiscalizacaoToFirestore(user.uid, rec, isEditing);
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
        ) : activeView === 'modelos' ? (
          <Suspense fallback={LazySectionFallback}>
            <TextModelsWorkspace
              customTemplates={textTemplates}
              isLoading={isTextTemplatesLoading}
              notifications={notifications}
              fiscalizacoes={fiscalizacoes}
              onSaveTemplate={async (tpl) => {
                if (!user) return;
                try {
                  await saveTextTemplateToFirestore(user.uid, tpl);
                } catch (err) {
                  setFatalError(err instanceof Error ? err : new Error(String(err)));
                }
              }}
              onDeleteTemplate={async (tplId) => {
                if (!user) return;
                try {
                  await deleteTextTemplateFromFirestore(user.uid, tplId);
                } catch (err) {
                  setFatalError(err instanceof Error ? err : new Error(String(err)));
                }
              }}
              onNotify={addToast}
            />
          </Suspense>
        ) : activeView === 'minuta' ? (
          <Suspense fallback={LazySectionFallback}>
            <MinutaAndamentoWorkspace
              items={minutasAndamento}
              isLoading={isMinutasLoading}
              isDiretorAnalise={isDiretorAnalise}
              currentUserUid={user.uid}
              currentUserLabel={sessionDisplayLabel || user.email || user.displayName || 'Equipe SST'}
              notifications={notifications}
              onCreateMinuta={async (input) => {
                if (!user) return;
                await createMinutaAndamento(
                  user.uid,
                  sessionDisplayLabel || user.email || user.displayName || 'Diretor de Análise',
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
                  setEditingRecord(byNum);
                  setIsRecordModalOpen(true);
                } else {
                  addToast(
                    'info',
                    'Processo não encontrado no exercício atual',
                    'Altere o Ano de Exercício no cabeçalho para "Todos os Anos" se o processo for de outro exercício.'
                  );
                }
              }}
              onPushBilheteToProcess={async (targetProc, textoBilhete, actorName) => {
                const todayBR = new Date().toLocaleDateString('pt-BR');
                const nowTimeBR = new Date().toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                });
                const nowISO = new Date().toISOString();
                const existingBilhetes = Array.isArray(targetProc.detalhesSST?.listaBilhetes)
                  ? targetProc.detalhesSST.listaBilhetes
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
                  ...targetProc,
                  detalhesSST: {
                    ...(targetProc.detalhesSST || {}),
                    dataBilhete: targetProc.detalhesSST?.dataBilhete || todayBR,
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
                    ...(targetProc.historico || []),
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
            <FiscalizacoesWorkspace
              records={fiscalizacoes}
              isLoading={isFiscalizacoesLoading}
              selectedYear={fiscalizacaoYear}
              onSelectYear={setFiscalizacaoYear}
              onSaveRecord={async (rec, isEditing) => {
                if (!user) return;
                try {
                  await saveFiscalizacaoToFirestore(user.uid, rec, isEditing);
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
                if (!user) return;
                try {
                  await deleteFiscalizacaoFromFirestore(user.uid, recId);
                } catch (err) {
                  setFatalError(err instanceof Error ? err : new Error(String(err)));
                }
              }}
              onBatchImport={async (items, replaceExisting, onProgress) => {
                if (!user) return 0;
                try {
                  const existingIds = new Set(fiscalizacoes.map((f) => f.id));
                  return await batchImportFiscalizacoesToFirestore(
                    user.uid,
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
                if (!user) return 0;
                try {
                  return await clearAllFiscalizacoesInFirestore(user.uid);
                } catch (err) {
                  setFatalError(err instanceof Error ? err : new Error(String(err)));
                  return 0;
                }
              }}
              onNotify={addToast}
            />
          </Suspense>
        )}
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

      {/* Toast Alert Feedback */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
