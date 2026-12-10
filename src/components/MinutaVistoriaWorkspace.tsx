import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Edit3,
  ExternalLink,
  FileWarning,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageSquarePlus,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { BuildingNotification } from '../types';
import {
  MinutaVistoriaAcaoTipo,
  MinutaVistoriaItem,
} from '../types/minuta';
import { extractProcessoNumero, formatProcessoNumeroAno } from '../utils/helpers';

interface MinutaVistoriaWorkspaceProps {
  items: MinutaVistoriaItem[];
  isLoading: boolean;
  isDiretorAnalise: boolean;
  currentUserUid: string;
  currentUserLabel: string;
  notifications: BuildingNotification[];
  onCreateMinuta: (input: {
    processoId?: string;
    processoNumero: string;
    anoExercicio?: string;
    edificacao?: string;
    tipoAcao: MinutaVistoriaAcaoTipo;
    instrucao: string;
  }) => Promise<void>;
  onUpdateDiretriz: (
    item: MinutaVistoriaItem,
    patch: Partial<
      Pick<
        MinutaVistoriaItem,
        | 'processoId'
        | 'processoNumero'
        | 'anoExercicio'
        | 'edificacao'
        | 'tipoAcao'
        | 'instrucao'
        | 'arquivado'
        | 'observacaoEquipe'
      >
    >
  ) => Promise<void>;
  onUpdateExecucaoEquipe: (
    item: MinutaVistoriaItem,
    params: {
      statusExecucao: 'PENDENTE' | 'PRONTO';
      actorName: string;
      actorUid: string;
      observacaoEquipe?: string;
    }
  ) => Promise<void>;
  onArchiveCompleted: (items: MinutaVistoriaItem[]) => Promise<void>;
  onDeleteMinuta: (minutaId: string) => Promise<void>;
  onOpenProcess: (processId?: string, processNumero?: string) => void;
  onNotify: (type: 'success' | 'info' | 'warning', title: string, message?: string) => void;
}

type StatusViewFilter = 'ATIVOS' | 'PENDENTE' | 'PRONTO' | 'ARQUIVADOS';
type AcaoFilter = 'TODAS' | MinutaVistoriaAcaoTipo;

const OPERATOR_NAME_STORAGE_KEY = 'cbmerj_sst_minuta_operador_nome_v1';

const NOTIFICAR_QUICK_SNIPPETS: Array<{ label: string; text: string }> = [
  {
    label: '+ Lavrar Notificação (COSCIP)',
    text: 'LAVRAR NOTIFICAÇÃO CONFORME DECRETO Nº 42/2018 (COSCIP);',
  },
  {
    label: '+ Regularizar CA / Projeto',
    text: 'NOTIFICAR O RESPONSÁVEL PARA REGULARIZAÇÃO E OBTENÇÃO DE CERTIFICADO DE APROVAÇÃO;',
  },
  {
    label: '+ Cumprir Exigências',
    text: 'NOTIFICAR PARA CUMPRIMENTO INTEGRAL DAS EXIGÊNCIAS PREVENTIVAS DO LAUDO;',
  },
  {
    label: '+ Prazo 30 dias',
    text: 'CONCEDER PRAZO DE 30 (TRINTA) DIAS CORRIDOS PARA CUMPRIMENTO;',
  },
  {
    label: '+ Verificar Reincidência / Auto',
    text: 'VERIFICAR NOTIFICAÇÃO ANTERIOR E LAVRATURA DE AUTO DE INFRAÇÃO SE DESCUMPRIDA.',
  },
];

const VISTORIAR_QUICK_SNIPPETS: Array<{ label: string; text: string }> = [
  {
    label: '+ Vistoria de Conferência (CA)',
    text: 'REALIZAR VISTORIA IN LOCO PARA CONFERÊNCIA DOS PREVENTIVOS E DO PROJETO APROVADO;',
  },
  {
    label: '+ Conferir Área e Ocupação',
    text: 'CONFERIR ÁREA CONSTRUÍDA REAL, PAVIMENTOS E CLASSIFICAÇÃO DE OCUPAÇÃO;',
  },
  {
    label: '+ Extintores / Sinalização / Iluminação',
    text: 'VERIFICAR EXTINTORES, ILUMINAÇÃO DE EMERGÊNCIA E SINALIZAÇÃO DE SAÍDA;',
  },
  {
    label: '+ Hidrantes / Alarme / Central GLP',
    text: 'VERIFICAR REDE DE HIDRANTES, SISTEMA DE ALARME E CENTRAL DE GLP;',
  },
  {
    label: '+ Registro Fotográfico',
    text: 'ANEXAR REGISTRO FOTOGRÁFICO E RELATÓRIO DE VISTORIA NO PROCESSO.',
  },
];

const VISTORIAR_NOTIFICAR_QUICK_SNIPPETS: Array<{ label: string; text: string }> = [
  {
    label: '+ Vistoriar e Notificar se Irregular',
    text: 'REALIZAR VISTORIA IN LOCO E, CONSTATADA IRREGULARIDADE, LAVRAR NOTIFICAÇÃO;',
  },
  {
    label: '+ Vistoriar Funcionamento sem CA',
    text: 'VISTORIAR CONDIÇÕES DE FUNCIONAMENTO E NOTIFICAR PELA AUSÊNCIA DE CERTIFICADO DE APROVAÇÃO;',
  },
  {
    label: '+ Conferir Cumprimento de Notificação',
    text: 'VISTORIAR PARA CONFERÊNCIA DE CUMPRIMENTO DE NOTIFICAÇÃO ANTERIOR E ADOTAR MEDIDA CABÍVEL.',
  },
];

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback abaixo
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function formatDateTimeShort(raw?: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const datePart = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const timePart = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${datePart} ${timePart}`;
}

function getProcessShortNumber(n: BuildingNotification): string {
  const num = n.numero > 0 ? n.numero : extractProcessoNumero(n.processo);
  if (num > 0) return String(num);
  return (n.processo || n.codigoDocumento || '').trim();
}

function looksLikeProcessNumber(raw: string): boolean {
  const clean = raw.trim().replace(/\s+/g, '');
  if (!clean) return false;
  return /^(E-?\d{1,3}\/)?\d{2,}(\/\d+)*$/i.test(clean);
}

function normalizeProcessLoc(loc?: string): string {
  return (loc || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function getProcessStageLabel(n: BuildingNotification): 'TRAMITACAO' | 'PRONTO' | 'ARQUIVO' {
  const val = normalizeProcessLoc(n.detalhesSST?.localizacao);
  if (
    val === 'INTERNET' ||
    val === 'ENTREGUE NET' ||
    val === 'PASTA INTERNET' ||
    val === 'PRANCHETA' ||
    val === 'CX AUTORIZACOES' ||
    val === 'CX DE AUTORIZACOES' ||
    val === 'CAIXA AUTORIZACOES' ||
    val === 'CAIXA DE AUTORIZACOES'
  ) {
    return 'ARQUIVO';
  }
  if (val === 'PRONTO') {
    return 'PRONTO';
  }
  return 'TRAMITACAO';
}

function formatProcessAddressShort(n?: BuildingNotification): string {
  if (!n?.endereco) return '';
  const parts = [
    n.endereco.logradouro,
    n.endereco.numero,
    n.endereco.bairro,
    n.endereco.municipio,
  ]
    .map((p) => (p || '').trim())
    .filter(Boolean);
  return parts.join(', ');
}

export const MinutaVistoriaWorkspace: React.FC<MinutaVistoriaWorkspaceProps> = ({
  items,
  isLoading,
  isDiretorAnalise,
  currentUserUid,
  currentUserLabel,
  notifications,
  onCreateMinuta,
  onUpdateDiretriz,
  onUpdateExecucaoEquipe,
  onArchiveCompleted,
  onDeleteMinuta,
  onOpenProcess,
  onNotify,
}) => {
  const [simulateTeamView, setSimulateTeamView] = useState(false);
  const canManageDirectives = isDiretorAnalise && !simulateTeamView;

  const [operatorName, setOperatorName] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(OPERATOR_NAME_STORAGE_KEY);
      if (saved && saved.trim()) return saved;
    } catch {
      // ignore
    }
    return currentUserLabel || 'Equipe SST';
  });

  const handleOperatorNameChange = (val: string) => {
    setOperatorName(val);
    try {
      localStorage.setItem(OPERATOR_NAME_STORAGE_KEY, val);
    } catch {
      // ignore
    }
  };

  // Filtros
  const [statusFilter, setStatusFilter] = useState<StatusViewFilter>('ATIVOS');
  const [acaoFilter, setAcaoFilter] = useState<AcaoFilter>('TODAS');
  const [searchTerm, setSearchTerm] = useState('');

  // Compositor
  const [isComposerOpen, setIsComposerOpen] = useState<boolean>(isDiretorAnalise);
  const [processSearch, setProcessSearch] = useState('');
  const [isProcessDropdownOpen, setIsProcessDropdownOpen] = useState(false);
  const [processDropdownScope, setProcessDropdownScope] = useState<'TRAMITACAO' | 'TODOS'>(
    'TRAMITACAO'
  );
  const [selectedProcess, setSelectedProcess] = useState<BuildingNotification | null>(null);
  const [manualProcessNumero, setManualProcessNumero] = useState('');
  const [manualEdificacao, setManualEdificacao] = useState('');
  const [manualAno, setManualAno] = useState(String(new Date().getFullYear()));
  const [draftAcao, setDraftAcao] = useState<MinutaVistoriaAcaoTipo>('NOTIFICAR');
  const [draftInstrucao, setDraftInstrucao] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Edição inline
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editProcessoNumero, setEditProcessoNumero] = useState('');
  const [editEdificacao, setEditEdificacao] = useState('');
  const [editAcao, setEditAcao] = useState<MinutaVistoriaAcaoTipo>('NOTIFICAR');
  const [editInstrucao, setEditInstrucao] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Observação da equipe e vínculo posterior de processo
  const [noteOpenId, setNoteOpenId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [linkingRowId, setLinkingRowId] = useState<string | null>(null);
  const [linkSearchTerm, setLinkSearchTerm] = useState('');
  const [linkManualNum, setLinkManualNum] = useState('');
  const [linkManualAno, setLinkManualAno] = useState(String(new Date().getFullYear()));
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  const notificationById = useMemo(() => {
    const map = new Map<string, BuildingNotification>();
    notifications.forEach((n) => map.set(n.id, n));
    return map;
  }, [notifications]);

  const notificationByNumber = useMemo(() => {
    const map = new Map<string, BuildingNotification>();
    notifications.forEach((n) => {
      const shortNum = getProcessShortNumber(n);
      if (shortNum && !map.has(shortNum)) {
        map.set(shortNum, n);
      }
    });
    return map;
  }, [notifications]);

  const resolveLinkedNotification = (
    item: MinutaVistoriaItem
  ): BuildingNotification | undefined => {
    if (item.processoId && notificationById.has(item.processoId)) {
      return notificationById.get(item.processoId);
    }
    const cleanNum = item.processoNumero.replace(/[^\d]/g, '');
    if (cleanNum && notificationByNumber.has(cleanNum)) {
      return notificationByNumber.get(cleanNum);
    }
    const extracted = extractProcessoNumero(item.processoNumero);
    if (extracted > 0 && notificationByNumber.has(String(extracted))) {
      return notificationByNumber.get(String(extracted));
    }
    return undefined;
  };

  const tramitacaoProcessesCount = useMemo(
    () => notifications.filter((n) => getProcessStageLabel(n) === 'TRAMITACAO').length,
    [notifications]
  );

  const matchedProcesses = useMemo(() => {
    const q = processSearch.trim().toLowerCase();
    const sorted = [...notifications].sort((a, b) => {
      const stageA = getProcessStageLabel(a) === 'TRAMITACAO' ? 0 : 1;
      const stageB = getProcessStageLabel(b) === 'TRAMITACAO' ? 0 : 1;
      if (stageA !== stageB) return stageA - stageB;
      return (a.numero || 0) - (b.numero || 0);
    });

    if (!q) {
      if (processDropdownScope === 'TRAMITACAO') {
        return sorted.filter((n) => getProcessStageLabel(n) === 'TRAMITACAO');
      }
      return sorted.slice(0, 100);
    }

    const baseList =
      processDropdownScope === 'TRAMITACAO'
        ? sorted.filter((n) => getProcessStageLabel(n) === 'TRAMITACAO')
        : sorted;

    const filterFn = (n: BuildingNotification) => {
      const shortNum = getProcessShortNumber(n).toLowerCase();
      const fullProc = formatProcessoNumeroAno(n.processo ?? n.numero, {
        ano: n.anoExercicio,
      }).toLowerCase();
      const req = (n.requerente || n.edificacao || '').toLowerCase();
      const tipo = (n.tipoProcesso || '').toLowerCase();
      const loc = (n.detalhesSST?.localizacao || '').toLowerCase();
      const end = formatProcessAddressShort(n).toLowerCase();
      return (
        shortNum.includes(q) ||
        fullProc.includes(q) ||
        req.includes(q) ||
        tipo.includes(q) ||
        loc.includes(q) ||
        end.includes(q)
      );
    };

    const directMatches = baseList.filter(filterFn);
    if (processDropdownScope === 'TRAMITACAO' && directMatches.length === 0) {
      return sorted.filter(filterFn).slice(0, 40);
    }

    return directMatches.slice(0, 60);
  }, [notifications, processSearch, processDropdownScope]);

  const counts = useMemo(() => {
    let ativos = 0;
    let pendentes = 0;
    let prontos = 0;
    let arquivados = 0;

    for (const item of items) {
      if (item.arquivado) {
        arquivados++;
      } else {
        ativos++;
        if (item.statusExecucao === 'PENDENTE') {
          pendentes++;
        } else {
          prontos++;
        }
      }
    }
    return { ativos, pendentes, prontos, arquivados };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'ARQUIVADOS') {
        if (!item.arquivado) return false;
      } else {
        if (item.arquivado) return false;
        if (statusFilter === 'PENDENTE' && item.statusExecucao !== 'PENDENTE') return false;
        if (statusFilter === 'PRONTO' && item.statusExecucao !== 'PRONTO') return false;
      }

      if (acaoFilter !== 'TODAS' && item.tipoAcao !== acaoFilter) {
        return false;
      }

      if (q) {
        const linked = resolveLinkedNotification(item);
        const hay = [
          item.processoNumero,
          item.edificacao,
          formatProcessAddressShort(linked),
          item.instrucao,
          item.observacaoEquipe,
          item.concluidoPor,
          item.autorNome,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [items, statusFilter, acaoFilter, searchTerm, notificationById, notificationByNumber]);

  const handleSelectProcessFromDropdown = (proc: BuildingNotification) => {
    const shortNum = getProcessShortNumber(proc);
    setSelectedProcess(proc);
    setManualProcessNumero(shortNum);
    setManualEdificacao(proc.requerente || proc.edificacao || '');
    setManualAno(proc.anoExercicio || String(new Date().getFullYear()));
    setProcessSearch(`${shortNum} — ${proc.requerente || proc.edificacao || ''}`);
    setIsProcessDropdownOpen(false);
  };

  const handleClearSelectedProcess = () => {
    setSelectedProcess(null);
    setProcessSearch('');
    setManualProcessNumero('');
    setManualEdificacao('');
  };

  const handleAppendSnippet = (snippet: string) => {
    setDraftInstrucao((prev) => {
      const trimmed = prev.trimEnd();
      if (!trimmed) return snippet;
      return `${trimmed}\n${snippet}`;
    });
  };

  const handleUseSearchAsTerm = () => {
    const term = processSearch.trim();
    if (!term) return;
    setSelectedProcess(null);
    setManualEdificacao(term);
    setManualProcessNumero('');
    setProcessSearch('');
    setIsProcessDropdownOpen(false);
  };

  const handleSubmitNewMinuta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageDirectives || isSubmitting) return;

    const rawProcInput = (manualProcessNumero || '').trim();
    const rawEdifInput = manualEdificacao.trim();

    let finalProcNumero = '';
    let finalEdificacao = rawEdifInput;
    let finalAno = manualAno.trim();

    if (selectedProcess) {
      finalProcNumero = getProcessShortNumber(selectedProcess);
      finalEdificacao =
        rawEdifInput || selectedProcess.requerente || selectedProcess.edificacao || '';
      finalAno = selectedProcess.anoExercicio || finalAno;
    } else if (rawProcInput && looksLikeProcessNumber(rawProcInput)) {
      finalProcNumero = rawProcInput;
    } else {
      const combinedTerm = rawEdifInput || rawProcInput;
      if (!combinedTerm) {
        onNotify(
          'warning',
          'Informe o processo ou termo',
          'Selecione um processo, digite o número ou informe um termo (ex: SABOR NA BRASA).'
        );
        return;
      }
      finalProcNumero = 'SEM PROCESSO';
      finalEdificacao =
        rawProcInput && rawEdifInput && rawProcInput !== rawEdifInput
          ? `${rawProcInput} — ${rawEdifInput}`
          : combinedTerm;
      finalAno = '';
    }

    setIsSubmitting(true);
    try {
      await onCreateMinuta({
        processoId: selectedProcess?.id || '',
        processoNumero: finalProcNumero,
        anoExercicio: finalAno,
        edificacao: finalEdificacao,
        tipoAcao: draftAcao,
        instrucao: draftInstrucao,
      });

      setSelectedProcess(null);
      setProcessSearch('');
      setManualProcessNumero('');
      setManualEdificacao('');
      setDraftInstrucao('');
      onNotify(
        'success',
        'Incluído na Minuta de Vistoria/Notificação',
        `${
          finalProcNumero === 'SEM PROCESSO' ? finalEdificacao : `Processo ${finalProcNumero}`
        } cadastrado para ${
          draftAcao === 'NOTIFICAR'
            ? 'NOTIFICAR'
            : draftAcao === 'VISTORIAR'
            ? 'VISTORIAR'
            : 'VISTORIAR + NOTIFICAR'
        }.`
      );
    } catch (err) {
      onNotify(
        'warning',
        'Não foi possível salvar',
        err instanceof Error ? err.message : 'Verifique os dados informados.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const openLinkPanel = (item: MinutaVistoriaItem) => {
    setLinkingRowId(item.id);
    setLinkSearchTerm(item.edificacao || (item.processoNumero !== 'SEM PROCESSO' ? item.processoNumero : ''));
    setLinkManualNum(item.processoNumero !== 'SEM PROCESSO' ? item.processoNumero : '');
    setLinkManualAno(item.anoExercicio || String(new Date().getFullYear()));
    setNoteOpenId(null);
  };

  const handleLinkRowToNotification = async (
    item: MinutaVistoriaItem,
    proc: BuildingNotification
  ) => {
    if (busyRowId) return;
    const shortNum = getProcessShortNumber(proc);
    const nextEdif =
      item.edificacao.trim() || proc.requerente || proc.edificacao || '';
    setBusyRowId(item.id);
    try {
      await onUpdateDiretriz(item, {
        processoId: proc.id,
        processoNumero: shortNum,
        anoExercicio: proc.anoExercicio || '',
        edificacao: nextEdif,
      });
      setLinkingRowId(null);
      setLinkSearchTerm('');
      onNotify(
        'success',
        'Processo vinculado com sucesso!',
        `${nextEdif || shortNum} vinculado ao processo ${shortNum}${proc.anoExercicio ? `/${proc.anoExercicio}` : ''}.`
      );
    } finally {
      setBusyRowId(null);
    }
  };

  const handleLinkRowManualNumber = async (item: MinutaVistoriaItem) => {
    if (busyRowId) return;
    const num = linkManualNum.trim();
    if (!num) {
      onNotify('warning', 'Informe o número', 'Digite o número do processo para registrar.');
      return;
    }
    setBusyRowId(item.id);
    try {
      await onUpdateDiretriz(item, {
        processoId: '',
        processoNumero: num,
        anoExercicio: linkManualAno.trim(),
      });
      setLinkingRowId(null);
      setLinkSearchTerm('');
      onNotify(
        'success',
        'Número de processo registrado!',
        `${item.edificacao || 'Registro'} atualizado com o processo ${num}${linkManualAno.trim() ? `/${linkManualAno.trim()}` : ''}.`
      );
    } finally {
      setBusyRowId(null);
    }
  };

  const linkPanelCandidates = useMemo(() => {
    if (!linkingRowId) return [];
    const q = linkSearchTerm.trim().toLowerCase();
    const sorted = [...notifications].sort((a, b) => {
      const stageA = getProcessStageLabel(a) === 'TRAMITACAO' ? 0 : 1;
      const stageB = getProcessStageLabel(b) === 'TRAMITACAO' ? 0 : 1;
      if (stageA !== stageB) return stageA - stageB;
      return (b.numero || 0) - (a.numero || 0);
    });
    if (!q) return sorted.slice(0, 8);
    return sorted
      .filter((n) => {
        const shortNum = getProcessShortNumber(n).toLowerCase();
        const fullProc = formatProcessoNumeroAno(n.processo ?? n.numero, {
          ano: n.anoExercicio,
        }).toLowerCase();
        const req = (n.requerente || n.edificacao || '').toLowerCase();
        const addr = formatProcessAddressShort(n).toLowerCase();
        return (
          shortNum.includes(q) ||
          fullProc.includes(q) ||
          req.includes(q) ||
          addr.includes(q)
        );
      })
      .slice(0, 10);
  }, [linkingRowId, linkSearchTerm, notifications]);

  const startInlineEdit = (item: MinutaVistoriaItem) => {
    setEditingId(item.id);
    setEditProcessoNumero(item.processoNumero);
    setEditEdificacao(item.edificacao);
    setEditAcao(item.tipoAcao);
    setEditInstrucao(item.instrucao);
  };

  const handleSaveInlineEdit = async (item: MinutaVistoriaItem) => {
    if (!canManageDirectives || isSavingEdit) return;
    if (!editProcessoNumero.trim()) {
      onNotify('warning', 'Número obrigatório', 'Informe o número do processo.');
      return;
    }
    setIsSavingEdit(true);
    try {
      await onUpdateDiretriz(item, {
        processoNumero: editProcessoNumero.trim(),
        edificacao: editEdificacao.trim(),
        tipoAcao: editAcao,
        instrucao: editInstrucao.trim(),
      });
      setEditingId(null);
      onNotify(
        'success',
        'Minuta atualizada',
        `Processo ${editProcessoNumero.trim()} atualizado.`
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleTogglePronto = async (item: MinutaVistoriaItem) => {
    if (busyRowId) return;
    const nextStatus = item.statusExecucao === 'PRONTO' ? 'PENDENTE' : 'PRONTO';
    const actor = operatorName.trim() || currentUserLabel || 'Equipe SST';
    setBusyRowId(item.id);
    try {
      await onUpdateExecucaoEquipe(item, {
        statusExecucao: nextStatus,
        actorName: actor,
        actorUid: currentUserUid,
      });
      onNotify(
        nextStatus === 'PRONTO' ? 'success' : 'info',
        nextStatus === 'PRONTO'
          ? 'Diligência marcada como PRONTO!'
          : 'Item reaberto como Pendente',
        `Processo ${item.processoNumero}`
      );
    } finally {
      setBusyRowId(null);
    }
  };

  const handleSaveTeamNote = async (item: MinutaVistoriaItem, markProntoAlso: boolean) => {
    if (busyRowId) return;
    const actor = operatorName.trim() || currentUserLabel || 'Equipe SST';
    setBusyRowId(item.id);
    try {
      await onUpdateExecucaoEquipe(item, {
        statusExecucao: markProntoAlso ? 'PRONTO' : item.statusExecucao,
        actorName: actor,
        actorUid: currentUserUid,
        observacaoEquipe: noteDraft,
      });
      setNoteOpenId(null);
      setNoteDraft('');
      onNotify(
        'success',
        markProntoAlso ? 'Retorno registrado e marcado PRONTO!' : 'Observação da equipe salva',
        `Processo ${item.processoNumero}`
      );
    } finally {
      setBusyRowId(null);
    }
  };

  const handleCopyInstrucao = async (item: MinutaVistoriaItem) => {
    const text = item.instrucao.trim();
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedRowId(item.id);
      window.setTimeout(() => {
        setCopiedRowId((prev) => (prev === item.id ? null : prev));
      }, 2000);
      onNotify('success', 'Texto copiado!', `Instrução do processo ${item.processoNumero} copiada.`);
    }
  };

  const handleArchiveAllCompleted = async () => {
    if (!canManageDirectives || isArchiving || counts.prontos === 0) return;
    setIsArchiving(true);
    try {
      await onArchiveCompleted(items);
    } finally {
      setIsArchiving(false);
    }
  };

  const handlePrintMinuta = () => {
    window.print();
  };

  const currentSnippets =
    draftAcao === 'NOTIFICAR'
      ? NOTIFICAR_QUICK_SNIPPETS
      : draftAcao === 'VISTORIAR'
      ? VISTORIAR_QUICK_SNIPPETS
      : VISTORIAR_NOTIFICAR_QUICK_SNIPPETS;

  return (
    <section className="space-y-4">
      {/* Cabeçalho Institucional e Controle de Perfil */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-red-700">Comunicação Interna SST · Vistoria e Notificação</span>
              <span aria-hidden="true">·</span>
              <span>
                {isDiretorAnalise
                  ? 'Diretor de Análise (Controle Total)'
                  : 'Operador / Equipe SST (Baixa de Pronto)'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {counts.pendentes} pendente(s) · {counts.prontos} pronto(s)
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Minuta de Vistoria/Notificação
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-3xl">
              Relação compartilhada de processos encaminhados para lavratura de notificação ou vistoria em campo, com orientações e baixa de execução pela equipe.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isDiretorAnalise && (
              <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setSimulateTeamView(false);
                    setIsComposerOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    !simulateTeamView
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Diretor de Análise</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSimulateTeamView(true)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    simulateTeamView
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Visão Equipe</span>
                </button>
              </div>
            )}

            {canManageDirectives && (
              <button
                type="button"
                onClick={() => setIsComposerOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isComposerOpen ? 'Ocultar Lançamento' : 'Novo Cadastro'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handlePrintMinuta}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Imprimir tabela da Minuta de Vistoria/Notificação"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir Tabela</span>
            </button>
          </div>
        </div>

        {/* Barra de Identificação do Responsável pelo PRONTO */}
        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <label htmlFor="minuta-vistoria-operador-input" className="font-semibold text-slate-700 whitespace-nowrap">
              Assinar execução (Pronto) como:
            </label>
            <input
              id="minuta-vistoria-operador-input"
              type="text"
              value={operatorName}
              onChange={(e) => handleOperatorNameChange(e.target.value)}
              maxLength={80}
              placeholder="Nome / Graduação"
              className="px-2.5 py-1 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500 w-56"
            />
          </div>

          {!canManageDirectives && (
            <div className="flex items-center gap-1.5 text-xs text-slate-600">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                {isDiretorAnalise
                  ? 'Modo de visualização da equipe ativo (alterne para Diretor de Análise para editar diretrizes).'
                  : 'Inclusão e edição de diretrizes são exclusivas do Diretor de Análise. Você pode registrar observações e marcar PRONTO.'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Painel de Lançamento Rápido */}
      {canManageDirectives && isComposerOpen && (
        <form
          onSubmit={handleSubmitNewMinuta}
          className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 print:hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-red-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Cadastrar Processo para Vistoria / Notificação
              </h3>
            </div>
            <span className="text-xs text-slate-500">
              Escolha o processo, defina se é para Notificar ou Vistoriar e adicione orientações
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* 1. Seleção do Processo ou Termo Avulso */}
            <div className="lg:col-span-5 space-y-2 relative">
              <label className="block text-xs font-semibold text-slate-700">
                1. Processo ou Termo / Estabelecimento
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={processSearch}
                  onFocus={() => setIsProcessDropdownOpen(true)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setProcessSearch(val);
                    setIsProcessDropdownOpen(true);
                    if (selectedProcess) {
                      setSelectedProcess(null);
                    }
                    setManualProcessNumero(val);
                  }}
                  placeholder="Ex: 69070, E27/69070 ou termo (ex: SABOR NA BRASA)..."
                  className="w-full pl-9 pr-8 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                />
                {(processSearch || selectedProcess) && (
                  <button
                    type="button"
                    onClick={handleClearSelectedProcess}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="Limpar seleção"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Dropdown de Processos Encontrados */}
              {isProcessDropdownOpen && !selectedProcess && (
                <div className="relative z-50">
                  <div className="absolute left-0 right-0 top-0 mt-1 max-h-72 overflow-y-auto bg-white border border-slate-300 rounded-lg shadow-xl divide-y divide-slate-100">
                    <div className="sticky top-0 z-10 px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="inline-flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
                        <button
                          type="button"
                          onClick={() => setProcessDropdownScope('TRAMITACAO')}
                          className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                            processDropdownScope === 'TRAMITACAO'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Em Tramitação ({tramitacaoProcessesCount})
                        </button>
                        <button
                          type="button"
                          onClick={() => setProcessDropdownScope('TODOS')}
                          className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                            processDropdownScope === 'TODOS'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Base Completa ({notifications.length})
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsProcessDropdownOpen(false)}
                        className="font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        Fechar
                      </button>
                    </div>

                    {processSearch.trim() && (
                      <button
                        type="button"
                        onClick={handleUseSearchAsTerm}
                        className="w-full text-left px-3 py-2 bg-amber-50/70 hover:bg-amber-100/80 transition-colors cursor-pointer flex items-center justify-between gap-2 text-xs border-b border-amber-200"
                      >
                        <span className="text-amber-950 truncate">
                          Usar como termo avulso (sem processo):{' '}
                          <strong>{processSearch.trim()}</strong>
                        </span>
                        <span className="text-[11px] font-bold text-amber-800 shrink-0">
                          Usar termo
                        </span>
                      </button>
                    )}

                    {matchedProcesses.length === 0 ? (
                      <div className="px-3 py-4 text-xs text-slate-500 text-center">
                        Nenhum processo encontrado para "{processSearch}". Você pode cadastrar diretamente como termo avulso ou digitar o número.
                      </div>
                    ) : (
                      matchedProcesses.map((proc) => {
                        const shortNum = getProcessShortNumber(proc);
                        const stage = getProcessStageLabel(proc);
                        const addr = formatProcessAddressShort(proc);
                        return (
                          <button
                            key={proc.id}
                            type="button"
                            onClick={() => handleSelectProcessFromDropdown(proc)}
                            className="w-full text-left px-3 py-2 hover:bg-slate-50 transition-colors cursor-pointer flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-mono font-bold text-slate-900 tabular-nums">
                                  {shortNum}
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="font-medium text-slate-700 truncate">
                                  {proc.requerente || proc.edificacao || 'Sem requerente'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {proc.tipoProcesso || 'Processo SST'}
                                {addr ? ` · ${addr}` : ''}
                                {proc.anoExercicio ? ` · ${proc.anoExercicio}` : ''}
                                {stage !== 'TRAMITACAO'
                                  ? ` · (${stage === 'PRONTO' ? 'Em Pronto' : 'Arquivado'})`
                                  : ''}
                              </div>
                            </div>
                            <span className="text-[11px] font-semibold text-red-700 shrink-0">
                              Selecionar
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {selectedProcess ? (
                <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        Vinculado: {getProcessShortNumber(selectedProcess)} —{' '}
                        {selectedProcess.requerente || selectedProcess.edificacao}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {selectedProcess.tipoProcesso || 'Processo'} · Loc.:{' '}
                        {selectedProcess.detalhesSST?.localizacao || 'N/I'} · Sit.:{' '}
                        {selectedProcess.detalhesSST?.situacao || selectedProcess.status}
                      </div>
                      {formatProcessAddressShort(selectedProcess) && (
                        <div className="text-[11px] text-slate-600 flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate">{formatProcessAddressShort(selectedProcess)}</span>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleClearSelectedProcess}
                      className="text-[11px] font-semibold text-slate-500 hover:text-red-700 shrink-0 cursor-pointer"
                    >
                      Desvincular
                    </button>
                  </div>
                  <input
                    type="text"
                    value={manualEdificacao}
                    onChange={(e) => setManualEdificacao(e.target.value)}
                    placeholder="Nome / Termo personalizado (opcional, ex: SABOR NA BRASA)"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-800 focus:outline-none focus:border-slate-400"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <input
                      type="text"
                      value={manualEdificacao}
                      onChange={(e) => setManualEdificacao(e.target.value)}
                      placeholder="Termo / Edificação (ex: SABOR NA BRASA)"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 text-slate-800 focus:outline-none focus:border-slate-400"
                    />
                  </div>
                  <div>
                    <input
                      type="text"
                      value={manualAno}
                      onChange={(e) => setManualAno(e.target.value)}
                      maxLength={4}
                      placeholder="Ano"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50 text-slate-800 focus:outline-none focus:border-slate-400"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 2. Ação Solicitada */}
            <div className="lg:col-span-7 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  2. Ação Solicitada
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setDraftAcao('NOTIFICAR')}
                    className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      draftAcao === 'NOTIFICAR'
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                    }`}
                  >
                    <FileWarning className="w-4 h-4 shrink-0" />
                    <span>NOTIFICAR</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraftAcao('VISTORIAR')}
                    className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      draftAcao === 'VISTORIAR'
                        ? 'bg-sky-700 text-white border-sky-800'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-sky-50'
                    }`}
                  >
                    <ClipboardCheck className="w-4 h-4 shrink-0" />
                    <span>VISTORIAR</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraftAcao('VISTORIAR_NOTIFICAR')}
                    className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      draftAcao === 'VISTORIAR_NOTIFICAR'
                        ? 'bg-red-700 text-white border-red-800'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-red-50'
                    }`}
                  >
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>VISTORIAR + NOTIFICAR</span>
                  </button>
                </div>
              </div>

              {/* 3. Instrução / Detalhes */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {draftAcao === 'NOTIFICAR'
                      ? '3. Motivo / Pontos para a Notificação (opcional)'
                      : draftAcao === 'VISTORIAR'
                      ? '3. Pontos a Vistoriar / Endereço / Referência (opcional)'
                      : '3. Orientação da Vistoria e Notificação (opcional)'}
                  </label>
                  {draftInstrucao && (
                    <button
                      type="button"
                      onClick={() => setDraftInstrucao('')}
                      className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Limpar texto
                    </button>
                  )}
                </div>

                <textarea
                  rows={3}
                  value={draftInstrucao}
                  onChange={(e) => setDraftInstrucao(e.target.value)}
                  maxLength={4000}
                  placeholder={
                    draftAcao === 'NOTIFICAR'
                      ? 'Ex: Lavrar notificação por funcionamento sem Certificado de Aprovação / cumprimento do Laudo de Exigências.'
                      : draftAcao === 'VISTORIAR'
                      ? 'Ex: Conferir medidas preventivas no local, área construída e sistema de hidrantes.'
                      : 'Ex: Realizar vistoria de conferência no endereço e, caso persistam irregularidades, lavrar notificação.'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700 leading-relaxed"
                />

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-medium text-slate-500 mr-1">
                    {draftAcao === 'NOTIFICAR'
                      ? 'Atalhos de notificação:'
                      : draftAcao === 'VISTORIAR'
                      ? 'Atalhos de vistoria:'
                      : 'Atalhos combinados:'}
                  </span>
                  {currentSnippets.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => handleAppendSnippet(s.text)}
                      title={s.text}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                        draftAcao === 'NOTIFICAR'
                          ? 'text-amber-900 bg-amber-50 hover:bg-amber-100 border-amber-200'
                          : draftAcao === 'VISTORIAR'
                          ? 'text-sky-900 bg-sky-50 hover:bg-sky-100 border-sky-200'
                          : 'text-red-900 bg-red-50 hover:bg-red-100 border-red-200'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Salvando...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Incluir na Minuta</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Barra de Filtros, Contadores e Busca */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 sm:px-4 space-y-3 print:hidden">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Status Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() => setStatusFilter('ATIVOS')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                  statusFilter === 'ATIVOS'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Em Aberto ({counts.ativos})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('PENDENTE')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                  statusFilter === 'PENDENTE'
                    ? 'bg-amber-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pendentes ({counts.pendentes})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('PRONTO')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                  statusFilter === 'PRONTO'
                    ? 'bg-emerald-700 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Prontos ({counts.prontos})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('ARQUIVADOS')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                  statusFilter === 'ARQUIVADOS'
                    ? 'bg-slate-800 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Arquivados ({counts.arquivados})
              </button>
            </div>

            {/* Filtro por Ação */}
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
              {(
                [
                  { id: 'TODAS', label: 'Todas Ações' },
                  { id: 'NOTIFICAR', label: 'NOTIFICAR' },
                  { id: 'VISTORIAR', label: 'VISTORIAR' },
                  { id: 'VISTORIAR_NOTIFICAR', label: 'VISTORIA + NOTIF.' },
                ] as Array<{ id: AcaoFilter; label: string }>
              ).map((acao) => (
                <button
                  key={acao.id}
                  type="button"
                  onClick={() => setAcaoFilter(acao.id)}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    acaoFilter === acao.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {acao.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar nº processo, endereço ou texto..."
                className="w-full sm:w-64 pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-slate-500"
              />
            </div>

            {canManageDirectives && counts.prontos > 0 && statusFilter !== 'ARQUIVADOS' && (
              <button
                type="button"
                onClick={handleArchiveAllCompleted}
                disabled={isArchiving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                title="Mover todos os itens marcados como PRONTO para Arquivados"
              >
                {isArchiving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5" />
                )}
                <span>Arquivar Prontos ({counts.prontos})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Cabeçalho exclusivo para Impressão */}
      <div className="hidden print:block pb-3 border-b-2 border-slate-900">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
          CBMERJ · DGST · 10º GBM — Angra dos Reis / SST
        </div>
        <h1 className="text-lg font-bold text-slate-900 mt-0.5">
          Minuta de Vistoria e Notificação de Processos
        </h1>
        <div className="text-xs text-slate-600 mt-0.5">
          Emissão: {new Date().toLocaleDateString('pt-BR')} · Total exibido: {filteredItems.length}
        </div>
      </div>

      {/* Tabela Principal (4 Colunas: Processo | Ação | Instrução / Pontos | Pronto) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:border-slate-900 print:rounded-none">
        {isLoading ? (
          <div className="p-10 flex items-center justify-center gap-2.5 text-sm text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-red-700" />
            <span>Carregando Minuta de Vistoria/Notificação...</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ClipboardCheck className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">
              {items.length === 0
                ? 'Nenhum processo cadastrado na Minuta de Vistoria/Notificação ainda.'
                : 'Nenhum registro encontrado para o filtro selecionado.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {canManageDirectives
                ? 'Use o painel acima para selecionar um processo, indicar NOTIFICAR, VISTORIAR ou ambos e orientar a equipe.'
                : 'Quando novos processos forem encaminhados para vistoria ou notificação, eles aparecerão automaticamente aqui.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 print:bg-slate-100 print:border-slate-900">
                  <th className="py-3 px-4 w-48">Processo</th>
                  <th className="py-3 px-4 w-44">Ação</th>
                  <th className="py-3 px-4">Instrução / Diligência</th>
                  <th className="py-3 px-4 w-56 text-right print:text-center print:w-24">
                    Pronto
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm print:divide-slate-800">
                {filteredItems.map((item) => {
                  const linkedProc = resolveLinkedNotification(item);
                  const linkedAddr = formatProcessAddressShort(linkedProc);
                  const isEditing = editingId === item.id;
                  const isPronto = item.statusExecucao === 'PRONTO';
                  const isBusy = busyRowId === item.id;
                  const isNoteOpen = noteOpenId === item.id;

                  return (
                    <tr
                      key={item.id}
                      className={`align-top transition-colors ${
                        isPronto
                          ? 'bg-emerald-50/30 hover:bg-emerald-50/50 print:bg-white'
                          : 'bg-white hover:bg-slate-50/70'
                      }`}
                    >
                      {/* Coluna 1: Processo / Termo */}
                      <td className="py-3.5 px-4 align-top">
                        {isEditing ? (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              value={editProcessoNumero}
                              onChange={(e) => setEditProcessoNumero(e.target.value)}
                              className="w-full px-2 py-1 text-xs font-mono font-bold border border-slate-300 rounded bg-white"
                              placeholder="Nº Processo (ou SEM PROCESSO)"
                            />
                            <input
                              type="text"
                              value={editEdificacao}
                              onChange={(e) => setEditEdificacao(e.target.value)}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                              placeholder="Termo / Edificação / Requerente"
                            />
                          </div>
                        ) : (
                          <div className="space-y-1">
                            {item.processoNumero === 'SEM PROCESSO' ? (
                              <>
                                <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900 bg-amber-100 border border-amber-200 rounded">
                                  Sem processo
                                </span>
                                <div className="font-bold text-sm text-slate-900 leading-snug max-w-[210px]">
                                  {item.edificacao || 'Termo avulso'}
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="font-mono font-bold text-base text-slate-900 tabular-nums">
                                  {item.processoNumero}
                                  {item.anoExercicio ? (
                                    <span className="text-xs font-normal text-slate-500">
                                      /{item.anoExercicio}
                                    </span>
                                  ) : null}
                                </div>

                                {(item.edificacao || linkedProc?.requerente || linkedProc?.edificacao) && (
                                  <div className="text-xs text-slate-700 font-medium leading-snug line-clamp-2 max-w-[210px]">
                                    {item.edificacao ||
                                      linkedProc?.requerente ||
                                      linkedProc?.edificacao}
                                  </div>
                                )}
                              </>
                            )}

                            {linkedAddr && (
                              <div className="text-[11px] text-slate-500 leading-snug line-clamp-2 max-w-[210px] flex items-start gap-1">
                                <MapPin className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                                <span>{linkedAddr}</span>
                              </div>
                            )}

                            {linkedProc ? (
                              <button
                                type="button"
                                onClick={() => onOpenProcess(linkedProc.id, item.processoNumero)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 hover:underline cursor-pointer print:hidden"
                                title="Abrir ficha completa deste processo"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Abrir processo</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openLinkPanel(item)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:text-sky-900 hover:underline cursor-pointer print:hidden"
                                title="Vincular ou registrar número de processo"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>Vincular processo</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Coluna 2: Ação */}
                      <td className="py-3.5 px-4 align-top">
                        {isEditing ? (
                          <select
                            value={editAcao}
                            onChange={(e) =>
                              setEditAcao(e.target.value as MinutaVistoriaAcaoTipo)
                            }
                            className="w-full px-2 py-1.5 text-xs font-bold border border-slate-300 rounded bg-white"
                          >
                            <option value="NOTIFICAR">NOTIFICAR</option>
                            <option value="VISTORIAR">VISTORIAR</option>
                            <option value="VISTORIAR_NOTIFICAR">VISTORIAR + NOTIFICAR</option>
                          </select>
                        ) : (
                          <div className="space-y-1">
                            {item.tipoAcao === 'NOTIFICAR' && (
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-md whitespace-nowrap">
                                <FileWarning className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span>NOTIFICAR</span>
                              </span>
                            )}
                            {item.tipoAcao === 'VISTORIAR' && (
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-bold text-sky-900 bg-sky-50 border border-sky-300 rounded-md whitespace-nowrap">
                                <ClipboardCheck className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                                <span>VISTORIAR</span>
                              </span>
                            )}
                            {item.tipoAcao === 'VISTORIAR_NOTIFICAR' && (
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-bold text-red-900 bg-red-50 border border-red-300 rounded-md whitespace-nowrap">
                                <ShieldAlert className="w-3.5 h-3.5 text-red-700 shrink-0" />
                                <span>VISTORIA + NOTIF.</span>
                              </span>
                            )}
                            <div className="text-[11px] text-slate-400 tabular-nums print:hidden">
                              {formatDateTimeShort(item.criadoEm)}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Coluna 3: Instrução / Diligência */}
                      <td className="py-3.5 px-4 align-top">
                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              rows={4}
                              value={editInstrucao}
                              onChange={(e) => setEditInstrucao(e.target.value)}
                              maxLength={4000}
                              className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 leading-relaxed"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleSaveInlineEdit(item)}
                                disabled={isSavingEdit}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded cursor-pointer"
                              >
                                <Save className="w-3.5 h-3.5" />
                                <span>{isSavingEdit ? 'Salvando...' : 'Salvar'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Cancelar</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {item.instrucao.trim() ? (
                              <div className="text-sm text-slate-800 whitespace-pre-line leading-relaxed">
                                {item.instrucao}
                              </div>
                            ) : (
                              <div className="text-xs italic text-slate-400">
                                {item.tipoAcao === 'NOTIFICAR'
                                  ? 'Encaminhado para lavratura de notificação'
                                  : item.tipoAcao === 'VISTORIAR'
                                  ? 'Encaminhado para realização de vistoria'
                                  : 'Encaminhado para vistoria e eventual notificação'}
                              </div>
                            )}

                            {/* Retorno / Observação da Equipe */}
                            {item.observacaoEquipe.trim() && !isNoteOpen && (
                              <div className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
                                <span className="font-semibold text-slate-900">
                                  Retorno da equipe:{' '}
                                </span>
                                <span className="whitespace-pre-line">{item.observacaoEquipe}</span>
                              </div>
                            )}

                            {/* Caixa inline para registrar retorno/observação */}
                            {isNoteOpen && (
                              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2 print:hidden">
                                <label className="block text-[11px] font-semibold text-slate-700">
                                  Observação / Resultado da Vistoria ou Notificação
                                </label>
                                <textarea
                                  rows={2}
                                  value={noteDraft}
                                  onChange={(e) => setNoteDraft(e.target.value)}
                                  maxLength={1000}
                                  placeholder="Ex: Notificação nº ___/2026 lavrada em campo / Vistoria realizada sem alterações..."
                                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900"
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveTeamNote(item, false)}
                                    disabled={isBusy}
                                    className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded cursor-pointer"
                                  >
                                    Salvar Obs.
                                  </button>
                                  {!isPronto && (
                                    <button
                                      type="button"
                                      onClick={() => handleSaveTeamNote(item, true)}
                                      disabled={isBusy}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>Salvar e Dar Pronto</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setNoteOpenId(null);
                                      setNoteDraft('');
                                    }}
                                    className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Painel inline para vincular ou registrar processo depois */}
                            {linkingRowId === item.id && (
                              <div className="p-3 bg-sky-50/70 border border-sky-200 rounded-lg space-y-2.5 print:hidden">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-bold text-sky-950 flex items-center gap-1.5">
                                    <Link2 className="w-3.5 h-3.5 text-sky-700" />
                                    <span>Vincular / Registrar Processo</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setLinkingRowId(null)}
                                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                                  >
                                    Fechar
                                  </button>
                                </div>

                                <div className="relative">
                                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                  <input
                                    type="text"
                                    value={linkSearchTerm}
                                    onChange={(e) => setLinkSearchTerm(e.target.value)}
                                    placeholder="Buscar processo cadastrado por nº, requerente ou endereço..."
                                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:border-sky-600"
                                  />
                                </div>

                                <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded bg-white">
                                  {linkPanelCandidates.length === 0 ? (
                                    <div className="p-2.5 text-[11px] text-slate-500 text-center">
                                      Nenhum processo encontrado com este termo. Você pode registrar o número manualmente abaixo.
                                    </div>
                                  ) : (
                                    linkPanelCandidates.map((cand) => {
                                      const candShort = getProcessShortNumber(cand);
                                      return (
                                        <div
                                          key={cand.id}
                                          className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50"
                                        >
                                          <div className="min-w-0">
                                            <span className="font-mono font-bold text-slate-900 mr-1.5">
                                              {candShort}
                                              {cand.anoExercicio ? `/${cand.anoExercicio}` : ''}
                                            </span>
                                            <span className="text-slate-700 truncate">
                                              {cand.requerente || cand.edificacao || '-'}
                                            </span>
                                          </div>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => handleLinkRowToNotification(item, cand)}
                                            className="px-2 py-1 text-[11px] font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                                          >
                                            Vincular
                                          </button>
                                        </div>
                                      );
                                    })
                                  )}
                                </div>

                                <div className="pt-1 border-t border-sky-200/80 flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] text-slate-600 font-medium">
                                    Ou registrar nº manual:
                                  </span>
                                  <input
                                    type="text"
                                    value={linkManualNum}
                                    onChange={(e) => setLinkManualNum(e.target.value)}
                                    placeholder="Nº Processo (ex: 75344)"
                                    className="w-36 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                                  />
                                  <input
                                    type="text"
                                    value={linkManualAno}
                                    onChange={(e) => setLinkManualAno(e.target.value)}
                                    maxLength={4}
                                    placeholder="Ano"
                                    className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                                  />
                                  <button
                                    type="button"
                                    disabled={isBusy || !linkManualNum.trim()}
                                    onClick={() => handleLinkRowManualNumber(item)}
                                    className="px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded cursor-pointer disabled:opacity-50"
                                  >
                                    Salvar nº
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Ações rápidas da linha */}
                            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs print:hidden">
                              {!linkedProc && linkingRowId !== item.id && (
                                <button
                                  type="button"
                                  onClick={() => openLinkPanel(item)}
                                  className="inline-flex items-center gap-1 font-medium text-sky-700 hover:text-sky-900 cursor-pointer"
                                >
                                  <Link2 className="w-3.5 h-3.5" />
                                  <span>Vincular processo</span>
                                </button>
                              )}
                              {item.instrucao.trim() && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyInstrucao(item)}
                                  className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                                >
                                  {copiedRowId === item.id ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                      <span className="text-emerald-700">Copiado</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      <span>Copiar texto</span>
                                    </>
                                  )}
                                </button>
                              )}

                              {!item.arquivado && !isNoteOpen && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setNoteOpenId(item.id);
                                    setNoteDraft(item.observacaoEquipe || '');
                                  }}
                                  className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                                >
                                  <MessageSquarePlus className="w-3.5 h-3.5" />
                                  <span>
                                    {item.observacaoEquipe ? 'Editar retorno' : 'Obs. equipe'}
                                  </span>
                                </button>
                              )}

                              {canManageDirectives && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => startInlineEdit(item)}
                                    className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    <span>Editar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteMinuta(item.id)}
                                    className="inline-flex items-center gap-1 font-medium text-rose-700 hover:text-rose-900 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Excluir</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Coluna 4: Pronto / Confirmação da Equipe */}
                      <td className="py-3.5 px-4 align-top text-right print:text-center">
                        <div className="hidden print:block font-bold text-sm uppercase">
                          {isPronto ? 'OK' : ''}
                        </div>

                        <div className="flex flex-col items-end gap-1.5 print:hidden">
                          {isPronto ? (
                            <>
                              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold text-emerald-900 bg-emerald-100 border border-emerald-300 rounded-md whitespace-nowrap">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>PRONTO (OK)</span>
                              </div>
                              <div className="text-[11px] text-slate-500 text-right leading-tight">
                                {item.concluidoPor && (
                                  <div className="font-medium text-slate-700">
                                    {item.concluidoPor}
                                  </div>
                                )}
                                {item.concluidoEm && (
                                  <div className="tabular-nums">
                                    {formatDateTimeShort(item.concluidoEm)}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-2 pt-0.5">
                                {!item.arquivado && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleTogglePronto(item)}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                                    title="Voltar status para Pendente"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Reabrir</span>
                                  </button>
                                )}
                                {canManageDirectives && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      onUpdateDiretriz(item, { arquivado: !item.arquivado })
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                                  >
                                    {item.arquivado ? (
                                      <>
                                        <ArchiveRestore className="w-3 h-3" />
                                        <span>Restaurar</span>
                                      </>
                                    ) : (
                                      <>
                                        <Archive className="w-3 h-3" />
                                        <span>Arquivar</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleTogglePronto(item)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                )}
                                <span>Dar Pronto</span>
                              </button>
                              <span className="text-[11px] text-amber-700 font-medium">
                                Aguardando execução
                              </span>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
