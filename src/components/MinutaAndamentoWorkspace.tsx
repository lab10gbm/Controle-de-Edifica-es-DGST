import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowRightCircle,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Edit3,
  ExternalLink,
  FilePlus2,
  Loader2,
  Lock,
  MessageSquarePlus,
  MessageSquareWarning,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  SearchCheck,
  Send,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { BuildingNotification } from '../types';
import {
  MinutaAcaoTipo,
  MinutaAndamentoItem,
} from '../types/minuta';
import { extractProcessoNumero, formatProcessoNumeroAno } from '../utils/helpers';

interface MinutaAndamentoWorkspaceProps {
  items: MinutaAndamentoItem[];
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
    tipoAcao: MinutaAcaoTipo;
    instrucao: string;
  }) => Promise<void>;
  onUpdateDiretriz: (
    item: MinutaAndamentoItem,
    patch: Partial<
      Pick<
        MinutaAndamentoItem,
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
    item: MinutaAndamentoItem,
    params: {
      statusExecucao: 'PENDENTE' | 'PRONTO';
      actorName: string;
      actorUid: string;
      observacaoEquipe?: string;
    }
  ) => Promise<void>;
  onArchiveCompleted: (items: MinutaAndamentoItem[]) => Promise<void>;
  onDeleteMinuta: (minutaId: string) => Promise<void>;
  onOpenProcess: (processId?: string, processNumero?: string) => void;
  onPushBilheteToProcess?: (
    notification: BuildingNotification,
    textoBilhete: string,
    actorName: string
  ) => Promise<void>;
  onNotify: (type: 'success' | 'info' | 'warning', title: string, message?: string) => void;
}

type StatusViewFilter = 'ATIVOS' | 'PENDENTE' | 'PRONTO' | 'ARQUIVADOS';
type AcaoFilter = 'TODAS' | MinutaAcaoTipo;

const OPERATOR_NAME_STORAGE_KEY = 'cbmerj_sst_minuta_operador_nome_v1';

type BilheteSnippetCategory =
  | 'TODAS'
  | 'CABECALHO'
  | 'DOCUMENTACAO'
  | 'PROJETO'
  | 'OBRA'
  | 'BLOCOS';

interface BilheteSnippetItem {
  id: string;
  category: Exclude<BilheteSnippetCategory, 'TODAS'>;
  label: string;
  text: string;
}

const BILHETE_CATEGORY_LABELS: Record<BilheteSnippetCategory, string> = {
  TODAS: 'Todas',
  CABECALHO: 'Cabeçalhos',
  DOCUMENTACAO: 'Documentação / ART',
  PROJETO: 'Projeto / Planta',
  OBRA: 'Obra / Preventivos',
  BLOCOS: 'Blocos Prontos',
};

const BILHETE_QUICK_SNIPPETS: BilheteSnippetItem[] = [
  // Cabeçalhos
  {
    id: 'cab-devera',
    category: 'CABECALHO',
    label: '+ O REQUERENTE DEVERÁ:',
    text: 'O REQUERENTE DEVERÁ:',
  },
  {
    id: 'cab-atentar',
    category: 'CABECALHO',
    label: '+ O REQUERENTE DEVERÁ ATENTAR:',
    text: 'O REQUERENTE DEVERÁ ATENTAR:',
  },

  // Documentação / ART / RRT / Laudo
  {
    id: 'doc-assinar-req',
    category: 'DOCUMENTACAO',
    label: '+ Assinar Requerimento',
    text: 'ASSINAR O REQUERIMENTO;',
  },
  {
    id: 'doc-rrt-pci',
    category: 'DOCUMENTACAO',
    label: '+ RRT Projeto Combate Incêndio',
    text: 'APRESENTAR RRT DO PROJETO DE COMBATE A INCÊNDIO;',
  },
  {
    id: 'doc-retificar-art-atc',
    category: 'DOCUMENTACAO',
    label: '+ Retificar ART (ATC)',
    text: 'RETIFICAR A ART COM O ATC DO PROJETO APRESENTADO;',
  },
  {
    id: 'doc-ato-constitutivo',
    category: 'DOCUMENTACAO',
    label: '+ Ato Constitutivo Empresa',
    text: 'APRESENTAR O ATO CONSTITUTIVO DA EMPRESA;',
  },
  {
    id: 'doc-ata',
    category: 'DOCUMENTACAO',
    label: '+ Ata do Estabelecimento',
    text: 'APRESENTAR ATA DO ESTABELECIMENTO;',
  },
  {
    id: 'doc-titulo-propriedade',
    category: 'DOCUMENTACAO',
    label: '+ Título de Propriedade',
    text: 'APRESENTAR TÍTULO DE PROPRIEDADE DO ESTABELECIMENTO;',
  },
  {
    id: 'doc-laudo-assinado',
    category: 'DOCUMENTACAO',
    label: '+ Laudo Circunstanciado Assinado',
    text: 'O LAUDO TÉCNICO CIRCUNSTANCIADO DEVERÁ SER ASSINADO PELO RESPONSÁVEL TÉCNICO;',
  },
  {
    id: 'doc-credenciamento-rt',
    category: 'DOCUMENTACAO',
    label: '+ Credenciamento RT CBMERJ',
    text: 'APRESENTAR O CREDENCIAMENTO JUNTO AO CORPO DE BOMBEIROS DO RESPONSÁVEL TÉCNICO.',
  },

  // Projeto / Planta / Digital / Memorial
  {
    id: 'proj-dwg',
    category: 'PROJETO',
    label: '+ Projeto Digital DWG',
    text: 'APRESENTAR PROJETO DIGITAL DWG;',
  },
  {
    id: 'proj-memorial-dwg',
    category: 'PROJETO',
    label: '+ Memorial (Quadro Projeto Digital)',
    text: 'APRESENTAR MEMORIAL DESCRITIVO DE ACORDO COM O QUADRO DE RESUMO NO PROJETO DIGITAL;',
  },
  {
    id: 'proj-quadro-resumo',
    category: 'PROJETO',
    label: '+ Quadro de Resumo',
    text: 'APRESENTAR QUADRO DE RESUMO REFERENTE AO PROJETO APRESENTADO;',
  },
  {
    id: 'proj-memorial-apresentado',
    category: 'PROJETO',
    label: '+ Memorial (Quadro Apresentado)',
    text: 'APRESENTAR MEMORIAL DESCRITIVO DE ACORDO COM O QUADRO DE RESUMO DO PROJETO APRESENTADO;',
  },
  {
    id: 'proj-rampa',
    category: 'PROJETO',
    label: '+ Largura e Inclinação da Rampa',
    text: 'APRESENTAR A LARGURA E INCLINAÇÃO DA RAMPA;',
  },
  {
    id: 'proj-isometrico',
    category: 'PROJETO',
    label: '+ Projeto Isométrico',
    text: 'APRESENTAR O PROJETO ISOMÉTRICO;',
  },
  {
    id: 'proj-iso-fachada-cores',
    category: 'PROJETO',
    label: '+ Isométrico, Fachada e Cores',
    text: 'APRESENTAR ISOMÉTRICO DO PROJETO, FACHADA E RETIFICAR AS CORES DOS DISPOSITIVOS DE SEGURANÇA;',
  },
  {
    id: 'proj-legenda-65-80',
    category: 'PROJETO',
    label: '+ Legenda Tubulação 65mm e 80mm',
    text: 'DIFERENCIAR A LEGENDA DA TUBULAÇÃO DE 65MM E 80MM;',
  },
  {
    id: 'proj-cni',
    category: 'PROJETO',
    label: '+ Projeto da CNI',
    text: 'APRESENTAR PROJETO DA CNI;',
  },

  // Obra / Preventivos (Atentar)
  {
    id: 'obra-pintar-tubulacao',
    category: 'OBRA',
    label: '+ Pintar Tubulação Vermelho',
    text: 'PINTAR A TUBULAÇÃO DE INCÊNDIO DE VERMELHO;',
  },
  {
    id: 'obra-alarme',
    category: 'OBRA',
    label: '+ Instalar Sistema de Alarme',
    text: 'INSTALAR O SISTEMA DE ALARME;',
  },
  {
    id: 'obra-co2-cmi',
    category: 'OBRA',
    label: '+ Extintor CO2 na CMI',
    text: 'PROVIDENCIAR UM EXTINTOR CO2 NA CMI.',
  },

  // Blocos Prontos completos
  {
    id: 'bloco-dwg-rrt',
    category: 'BLOCOS',
    label: 'Bloco: Requerimento + RRT + DWG + Memorial + Ato',
    text: [
      'O REQUERENTE DEVERÁ:',
      'ASSINAR O REQUERIMENTO;',
      'APRESENTAR RRT DO PROJETO DE COMBATE A INCÊNDIO;',
      'APRESENTAR PROJETO DIGITAL DWG;',
      'APRESENTAR MEMORIAL DESCRITIVO DE ACORDO COM O QUADRO DE RESUMO NO PROJETO DIGITAL;',
      'APRESENTAR O ATO CONSTITUTIVO DA EMPRESA.',
    ].join('\n'),
  },
  {
    id: 'bloco-quadro-rampa-cni',
    category: 'BLOCOS',
    label: 'Bloco: Quadro + Rampa + Isométrico + 65/80mm + CNI',
    text: [
      'O REQUERENTE DEVERÁ:',
      'APRESENTAR QUADRO DE RESUMO REFERENTE AO PROJETO APRESENTADO;',
      'APRESENTAR A LARGURA E INCLINAÇÃO DA RAMPA;',
      'APRESENTAR O PROJETO ISOMÉTRICO;',
      'DIFERENCIAR A LEGENDA DA TUBULAÇÃO DE 65MM E 80MM;',
      'APRESENTAR PROJETO DA CNI;',
      'APRESENTAR MEMORIAL DESCRITIVO DE ACORDO COM O QUADRO DE RESUMO DO PROJETO APRESENTADO.',
    ].join('\n'),
  },
  {
    id: 'bloco-atentar-obra',
    category: 'BLOCOS',
    label: 'Bloco: Atentar (Tubulação + Alarme + CO2 CMI)',
    text: [
      'O REQUERENTE DEVERÁ ATENTAR:',
      'PINTAR A TUBULAÇÃO DE INCÊNDIO DE VERMELHO;',
      'INSTALAR O SISTEMA DE ALARME;',
      'PROVIDENCIAR UM EXTINTOR CO2 NA CMI.',
    ].join('\n'),
  },
  {
    id: 'bloco-laudo-credenciamento',
    category: 'BLOCOS',
    label: 'Bloco: Laudo Técnico + Credenciamento CBMERJ',
    text: [
      'O LAUDO TÉCNICO CIRCUNSTANCIADO DEVERÁ SER ASSINADO PELO RESPONSÁVEL TÉCNICO;',
      'APRESENTAR O CREDENCIAMENTO JUNTO AO CORPO DE BOMBEIROS DO RESPONSÁVEL TÉCNICO.',
    ].join('\n'),
  },
];

const OK_QUICK_SNIPPETS: Array<{ label: string; text: string }> = [
  { label: '+ CAA .... (LE-_____/__)', text: 'CAA .... (LE-_____/__)' },
  { label: '+ LE Simplificado (Com Gás)', text: 'LE SIMPLIFICADO (COM GÁS)' },
  { label: '+ LE Simplificado (Sem Gás)', text: 'LE SIMPLIFICADO (SEM GÁS)' },
  { label: '+ Deferido / Prosseguir', text: 'DEFERIDO — DAR PROSSEGUIMENTO' },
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

export const MinutaAndamentoWorkspace: React.FC<MinutaAndamentoWorkspaceProps> = ({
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
  onPushBilheteToProcess,
  onNotify,
}) => {
  // Permite ao Diretor de Análise alternar visualização (Controle do Diretor vs Visão da Equipe)
  const [simulateTeamView, setSimulateTeamView] = useState(false);
  const canManageDirectives = isDiretorAnalise && !simulateTeamView;

  // Identificação editável do operador ao dar "PRONTO" (útil em estações compartilhadas)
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

  // Filtros da tabela
  const [statusFilter, setStatusFilter] = useState<StatusViewFilter>('ATIVOS');
  const [acaoFilter, setAcaoFilter] = useState<AcaoFilter>('TODAS');
  const [searchTerm, setSearchTerm] = useState('');

  // Formulário de inclusão pelo Diretor de Análise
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
  const [draftAcao, setDraftAcao] = useState<MinutaAcaoTipo>('BILHETE');
  const [draftInstrucao, setDraftInstrucao] = useState('');
  const [snippetCategory, setSnippetCategory] = useState<BilheteSnippetCategory>('TODAS');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const visibleBilheteSnippets = useMemo(() => {
    if (snippetCategory === 'TODAS') return BILHETE_QUICK_SNIPPETS;
    return BILHETE_QUICK_SNIPPETS.filter((s) => s.category === snippetCategory);
  }, [snippetCategory]);

  // Estado de edição inline (Diretor)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editProcessoNumero, setEditProcessoNumero] = useState('');
  const [editEdificacao, setEditEdificacao] = useState('');
  const [editAcao, setEditAcao] = useState<MinutaAcaoTipo>('BILHETE');
  const [editInstrucao, setEditInstrucao] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Estado de observação/retorno da equipe inline
  const [noteOpenId, setNoteOpenId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  // Mapa rápido de processos para localizar vínculo e contexto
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

  const resolveLinkedNotification = (item: MinutaAndamentoItem): BuildingNotification | undefined => {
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

  // Contagem de processos em tramitação (espelha Listagem Geral · Processos em Tramitação)
  const tramitacaoProcessesCount = useMemo(
    () => notifications.filter((n) => getProcessStageLabel(n) === 'TRAMITACAO').length,
    [notifications]
  );

  // Resultados do seletor de processo no compositor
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

    const directMatches = baseList.filter((n) => {
      const shortNum = getProcessShortNumber(n).toLowerCase();
      const fullProc = formatProcessoNumeroAno(n.processo ?? n.numero, {
        ano: n.anoExercicio,
      }).toLowerCase();
      const req = (n.requerente || n.edificacao || '').toLowerCase();
      const tipo = (n.tipoProcesso || '').toLowerCase();
      const loc = (n.detalhesSST?.localizacao || '').toLowerCase();
      return (
        shortNum.includes(q) ||
        fullProc.includes(q) ||
        req.includes(q) ||
        tipo.includes(q) ||
        loc.includes(q)
      );
    });

    // Se digitou uma busca e não achou em Tramitação, busca automaticamente em toda a base
    if (processDropdownScope === 'TRAMITACAO' && directMatches.length === 0) {
      return sorted
        .filter((n) => {
          const shortNum = getProcessShortNumber(n).toLowerCase();
          const fullProc = formatProcessoNumeroAno(n.processo ?? n.numero, {
            ano: n.anoExercicio,
          }).toLowerCase();
          const req = (n.requerente || n.edificacao || '').toLowerCase();
          const tipo = (n.tipoProcesso || '').toLowerCase();
          const loc = (n.detalhesSST?.localizacao || '').toLowerCase();
          return (
            shortNum.includes(q) ||
            fullProc.includes(q) ||
            req.includes(q) ||
            tipo.includes(q) ||
            loc.includes(q)
          );
        })
        .slice(0, 40);
    }

    return directMatches.slice(0, 60);
  }, [notifications, processSearch, processDropdownScope]);

  // Contagens gerais
  const counts = useMemo(() => {
    let ativos = 0;
    let pendentes = 0;
    let prontos = 0;
    let arquivados = 0;
    let bilhetesPendentes = 0;
    let verifiquePendentes = 0;

    for (const item of items) {
      if (item.arquivado) {
        arquivados++;
      } else {
        ativos++;
        if (item.statusExecucao === 'PENDENTE') {
          pendentes++;
          if (item.tipoAcao === 'BILHETE') bilhetesPendentes++;
          if (item.tipoAcao === 'VERIFIQUE') verifiquePendentes++;
        } else {
          prontos++;
        }
      }
    }
    return { ativos, pendentes, prontos, arquivados, bilhetesPendentes, verifiquePendentes };
  }, [items]);

  // Lista filtrada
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
          linked?.tipoProcesso,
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

  const handleAppendBilheteSnippet = (snippet: string) => {
    setDraftInstrucao((prev) => {
      const trimmed = prev.trimEnd();
      if (!trimmed) return snippet;
      return `${trimmed}\n${snippet}`;
    });
  };

  const handleSubmitNewMinuta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageDirectives || isSubmitting) return;

    const procNum = (manualProcessNumero || processSearch).trim();
    if (!procNum) {
      onNotify('warning', 'Informe o processo', 'Selecione ou digite o número do processo.');
      return;
    }
    if ((draftAcao === 'BILHETE' || draftAcao === 'VERIFIQUE') && !draftInstrucao.trim()) {
      onNotify(
        'warning',
        'Instrução obrigatória',
        draftAcao === 'BILHETE'
          ? 'Informe o texto que deverá ser inserido no bilhete.'
          : 'Descreva o que a equipe deve verificar neste processo.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await onCreateMinuta({
        processoId: selectedProcess?.id || '',
        processoNumero: procNum,
        anoExercicio: selectedProcess?.anoExercicio || manualAno,
        edificacao: selectedProcess ? (selectedProcess.requerente || selectedProcess.edificacao) : manualEdificacao,
        tipoAcao: draftAcao,
        instrucao: draftInstrucao,
      });

      setSelectedProcess(null);
      setProcessSearch('');
      setManualProcessNumero('');
      setManualEdificacao('');
      setDraftInstrucao('');
      onNotify('success', 'Incluído na Minuta de Andamento', `Processo ${procNum} (${draftAcao}) registrado.`);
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

  const startInlineEdit = (item: MinutaAndamentoItem) => {
    setEditingId(item.id);
    setEditProcessoNumero(item.processoNumero);
    setEditEdificacao(item.edificacao);
    setEditAcao(item.tipoAcao);
    setEditInstrucao(item.instrucao);
  };

  const handleSaveInlineEdit = async (item: MinutaAndamentoItem) => {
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
      onNotify('success', 'Minuta atualizada', `Processo ${editProcessoNumero.trim()} atualizado.`);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleTogglePronto = async (item: MinutaAndamentoItem) => {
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
        nextStatus === 'PRONTO' ? 'Determinação marcada como PRONTO!' : 'Item reaberto como Pendente',
        `Processo ${item.processoNumero}`
      );
    } finally {
      setBusyRowId(null);
    }
  };

  const handleSaveTeamNote = async (item: MinutaAndamentoItem, markProntoAlso: boolean) => {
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

  const handleCopyInstrucao = async (item: MinutaAndamentoItem) => {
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

  const handlePushBilhete = async (item: MinutaAndamentoItem, linked: BuildingNotification) => {
    if (!onPushBilheteToProcess || busyRowId) return;
    const texto = item.instrucao.trim();
    if (!texto) return;
    const actor = operatorName.trim() || currentUserLabel || 'Equipe SST';
    setBusyRowId(item.id);
    try {
      await onPushBilheteToProcess(linked, texto, actor);
    } finally {
      setBusyRowId(null);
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

  return (
    <section className="space-y-4">
      {/* Cabeçalho Institucional e Controle de Perfil */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-red-700">Comunicação Interna SST</span>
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
              Minuta de Andamento
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-3xl">
              Rascunho de diretrizes do Diretor de Análise para os próximos passos dos processos
              (Bilhete, OK/Prosseguimento ou Verificação) e confirmação de execução pela equipe.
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
                <span>{isComposerOpen ? 'Ocultar Lançamento' : 'Nova Determinação'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handlePrintMinuta}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Imprimir tabela da Minuta de Andamento"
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
            <label htmlFor="minuta-operador-input" className="font-semibold text-slate-700 whitespace-nowrap">
              Assinar execução (Pronto) como:
            </label>
            <input
              id="minuta-operador-input"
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

      {/* Painel de Lançamento Rápido do Diretor de Análise */}
      {canManageDirectives && isComposerOpen && (
        <form
          onSubmit={handleSubmitNewMinuta}
          className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 print:hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-red-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Nova Instrução / Minuta do Oficial
              </h3>
            </div>
            <span className="text-xs text-slate-500">
              Escolha o processo, defina o próximo passo e digite a orientação para a equipe
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* 1. Seleção do Processo */}
            <div className="lg:col-span-5 space-y-2 relative">
              <label className="block text-xs font-semibold text-slate-700">
                1. Processo (buscar na base ou digitar número)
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
                  placeholder="Ex: 69070, E27/69070 ou nome do requerente..."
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

                    {matchedProcesses.length === 0 ? (
                      <div className="px-3 py-4 text-xs text-slate-500 text-center">
                        Nenhum processo encontrado para "{processSearch}". Você pode continuar digitando o número manualmente.
                      </div>
                    ) : (
                      matchedProcesses.map((proc) => {
                        const shortNum = getProcessShortNumber(proc);
                        const stage = getProcessStageLabel(proc);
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
                                {proc.detalhesSST?.localizacao
                                  ? ` · Loc.: ${proc.detalhesSST.localizacao}`
                                  : ''}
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
                <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex items-start justify-between gap-2">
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
                  </div>
                  <button
                    type="button"
                    onClick={handleClearSelectedProcess}
                    className="text-[11px] font-semibold text-slate-500 hover:text-red-700 shrink-0 cursor-pointer"
                  >
                    Desvincular
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <input
                      type="text"
                      value={manualEdificacao}
                      onChange={(e) => setManualEdificacao(e.target.value)}
                      placeholder="Edificação / Requerente (opcional)"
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

            {/* 2. Próximo Passo */}
            <div className="lg:col-span-7 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  2. Próximo Passo / Diretriz
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setDraftAcao('BILHETE')}
                    className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      draftAcao === 'BILHETE'
                        ? 'bg-amber-600 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-amber-50'
                    }`}
                  >
                    <MessageSquareWarning className="w-4 h-4 shrink-0" />
                    <span>BILHETE</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraftAcao('OK')}
                    className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      draftAcao === 'OK'
                        ? 'bg-emerald-700 text-white border-emerald-800'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                    }`}
                  >
                    <ArrowRightCircle className="w-4 h-4 shrink-0" />
                    <span>OK (Prosseguimento)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDraftAcao('VERIFIQUE')}
                    className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      draftAcao === 'VERIFIQUE'
                        ? 'bg-sky-700 text-white border-sky-800'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-sky-50'
                    }`}
                  >
                    <SearchCheck className="w-4 h-4 shrink-0" />
                    <span>VERIFIQUE</span>
                  </button>
                </div>
              </div>

              {/* 3. Instrução / Texto */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {draftAcao === 'BILHETE'
                      ? '3. O que colocar no Bilhete *'
                      : draftAcao === 'VERIFIQUE'
                      ? '3. O que deve ser verificado *'
                      : '3. Orientação do Prosseguimento (opcional — ex: CAA .... (LE-08055/26))'}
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
                  rows={draftAcao === 'BILHETE' ? 4 : 3}
                  value={draftInstrucao}
                  onChange={(e) => setDraftInstrucao(e.target.value)}
                  maxLength={4000}
                  placeholder={
                    draftAcao === 'BILHETE'
                      ? 'Ex:\nRetificar a ART com o ATC do projeto apresentado.\nApresentar ata do estabelecimento\nApresentar isométrico do projeto, fachada e retificar as cores dos dispositivos de segurança'
                      : draftAcao === 'VERIFIQUE'
                      ? 'Ex: Conferir se foi anexada a ART de execução e se a área construída bate com o requerimento.'
                      : 'Ex: CAA .... (LE-08055/26) ou deixe em branco para prosseguimento direto OK.'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700 leading-relaxed"
                />

                {draftAcao === 'BILHETE' && (
                  <div className="pt-1.5 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-slate-500 mr-1">
                        Atalhos de bilhete:
                      </span>
                      {(
                        Object.keys(BILHETE_CATEGORY_LABELS) as BilheteSnippetCategory[]
                      ).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSnippetCategory(cat)}
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                            snippetCategory === cat
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {BILHETE_CATEGORY_LABELS[cat]}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {visibleBilheteSnippets.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => handleAppendBilheteSnippet(s.text)}
                          title={s.text}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                            s.category === 'BLOCOS'
                              ? 'text-amber-900 bg-amber-50 hover:bg-amber-100 border-amber-300 font-semibold'
                              : s.category === 'CABECALHO'
                              ? 'text-slate-900 bg-slate-200/80 hover:bg-slate-200 border-slate-300 font-semibold'
                              : 'text-slate-700 bg-slate-100 hover:bg-slate-200 border-slate-200'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {draftAcao === 'OK' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] font-medium text-slate-500 mr-1">
                      Atalhos OK / CAA:
                    </span>
                    {OK_QUICK_SNIPPETS.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => handleAppendBilheteSnippet(s.text)}
                        title={s.text}
                        className="px-2.5 py-1 text-[11px] font-medium text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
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
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
              {(['TODAS', 'BILHETE', 'OK', 'VERIFIQUE'] as AcaoFilter[]).map((acao) => (
                <button
                  key={acao}
                  type="button"
                  onClick={() => setAcaoFilter(acao)}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    acaoFilter === acao
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {acao === 'TODAS' ? 'Todas Ações' : acao}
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
                placeholder="Buscar nº processo, edificação ou texto..."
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
          Minuta de Andamento de Processos
        </h1>
        <div className="text-xs text-slate-600 mt-0.5">
          Emissão: {new Date().toLocaleDateString('pt-BR')} · Total exibido: {filteredItems.length}
        </div>
      </div>

      {/* Tabela Principal (5 Colunas: Processo | Tipo de Processo | Próximo Passo | Instrução | Pronto) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print:border-slate-900 print:rounded-none">
        {isLoading ? (
          <div className="p-10 flex items-center justify-center gap-2.5 text-sm text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-red-700" />
            <span>Carregando Minuta de Andamento...</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ClipboardList className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">
              {items.length === 0
                ? 'Nenhuma determinação cadastrada na Minuta de Andamento ainda.'
                : 'Nenhum registro encontrado para o filtro selecionado.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {canManageDirectives
                ? 'Use o painel acima para selecionar um processo, indicar BILHETE, OK ou VERIFIQUE e orientar a equipe.'
                : 'Quando o Diretor de Análise lançar novas instruções, elas aparecerão automaticamente aqui.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600 print:bg-slate-100 print:border-slate-900">
                  <th className="py-3 px-4 w-72 min-w-[240px]">Processo</th>
                  <th className="py-3 px-4 w-48 min-w-[165px]">Tipo de Processo</th>
                  <th className="py-3 px-4 w-36">Próximo Passo</th>
                  <th className="py-3 px-4">Instrução / Rascunho do Oficial</th>
                  <th className="py-3 px-4 w-52 text-right print:text-center print:w-24">
                    Pronto
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm print:divide-slate-800">
                {filteredItems.map((item) => {
                  const linkedProc = resolveLinkedNotification(item);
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
                      {/* Coluna 1: Processo */}
                      <td className="py-3.5 px-4 align-top">
                        {isEditing ? (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              value={editProcessoNumero}
                              onChange={(e) => setEditProcessoNumero(e.target.value)}
                              className="w-full px-2 py-1 text-xs font-mono font-bold border border-slate-300 rounded bg-white"
                              placeholder="Nº Processo"
                            />
                            <input
                              type="text"
                              value={editEdificacao}
                              onChange={(e) => setEditEdificacao(e.target.value)}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                              placeholder="Edificação / Requerente"
                            />
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="font-mono font-bold text-base text-slate-900 tabular-nums">
                              {item.processoNumero}
                              {item.anoExercicio ? (
                                <span className="text-xs font-normal text-slate-500">
                                  /{item.anoExercicio}
                                </span>
                              ) : null}
                            </div>

                            {(item.edificacao || linkedProc?.requerente || linkedProc?.edificacao) && (
                              <div className="text-xs font-medium text-slate-700 leading-snug break-words">
                                {item.edificacao ||
                                  linkedProc?.requerente ||
                                  linkedProc?.edificacao}
                              </div>
                            )}

                            {linkedProc && (
                              <button
                                type="button"
                                onClick={() => onOpenProcess(linkedProc.id, item.processoNumero)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 hover:underline cursor-pointer print:hidden"
                                title="Abrir ficha completa deste processo"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Abrir processo</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Coluna 2: Tipo de Processo */}
                      <td className="py-3.5 px-4 align-top">
                        {linkedProc?.tipoProcesso ? (
                          <span className="inline-block text-xs font-semibold text-slate-800 leading-snug">
                            {linkedProc.tipoProcesso}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">-</span>
                        )}
                      </td>

                      {/* Coluna 3: Próximo Passo */}
                      <td className="py-3.5 px-4 align-top">
                        {isEditing ? (
                          <select
                            value={editAcao}
                            onChange={(e) => setEditAcao(e.target.value as MinutaAcaoTipo)}
                            className="w-full px-2 py-1.5 text-xs font-bold border border-slate-300 rounded bg-white"
                          >
                            <option value="BILHETE">BILHETE</option>
                            <option value="OK">OK</option>
                            <option value="VERIFIQUE">VERIFIQUE</option>
                          </select>
                        ) : (
                          <div className="space-y-1">
                            {item.tipoAcao === 'BILHETE' && (
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-md whitespace-nowrap">
                                <MessageSquareWarning className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span>BILHETE</span>
                              </span>
                            )}
                            {item.tipoAcao === 'OK' && (
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-md whitespace-nowrap">
                                <ArrowRightCircle className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>OK</span>
                              </span>
                            )}
                            {item.tipoAcao === 'VERIFIQUE' && (
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-bold text-sky-900 bg-sky-50 border border-sky-300 rounded-md whitespace-nowrap">
                                <SearchCheck className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                                <span>VERIFIQUE</span>
                              </span>
                            )}
                            <div className="text-[11px] text-slate-400 tabular-nums print:hidden">
                              {formatDateTimeShort(item.criadoEm)}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Coluna 3: Instrução / Texto */}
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
                                {item.tipoAcao === 'OK'
                                  ? 'Prosseguimento autorizado (OK)'
                                  : 'Sem texto detalhado'}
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
                                  Observação / Retorno ao Diretor de Análise
                                </label>
                                <textarea
                                  rows={2}
                                  value={noteDraft}
                                  onChange={(e) => setNoteDraft(e.target.value)}
                                  maxLength={1000}
                                  placeholder="Ex: Bilhete lançado na DGST, aguardando retorno do requerente..."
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

                            {/* Ações rápidas da linha */}
                            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs print:hidden">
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

                              {item.tipoAcao === 'BILHETE' &&
                                item.instrucao.trim() &&
                                linkedProc &&
                                onPushBilheteToProcess && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handlePushBilhete(item, linkedProc)}
                                    className="inline-flex items-center gap-1 font-medium text-amber-800 hover:text-amber-950 cursor-pointer disabled:opacity-50"
                                    title="Registrar este texto na aba de Bilhetes do processo"
                                  >
                                    <FilePlus2 className="w-3.5 h-3.5" />
                                    <span>Lançar no Bilhete do Processo</span>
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
