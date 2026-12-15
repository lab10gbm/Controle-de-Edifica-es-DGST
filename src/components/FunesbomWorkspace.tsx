import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  Check,
  Copy,
  CopyPlus,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileText,
  Loader2,
  MousePointerClick,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { BuildingNotification } from '../types';
import {
  FunesbomFieldDef,
  FunesbomTemplate,
  FunesbomTemplateCategory,
  FUNESBOM_CATEGORY_LABELS,
} from '../types/funesbomTemplate';
import {
  DEFAULT_FUNESBOM_TEMPLATES,
  FUNESBOM_FIELDS_BY_ID,
} from '../data/funesbomTemplates';
import { PdfCanvasViewer } from './PdfCanvasViewer';
import {
  generateFilledFunesbomPdf,
  RJ_CREST_IMAGE_PATH,
} from '../utils/funesbomPdfGenerator';

interface FunesbomWorkspaceProps {
  customTemplates: FunesbomTemplate[];
  isLoading: boolean;
  notifications: BuildingNotification[];
  onSaveTemplate: (template: FunesbomTemplate) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onNotify: (type: 'success' | 'info' | 'warning', title: string, message?: string) => void;
}

const DEFAULT_TEMPLATE_MAP = new Map(
  DEFAULT_FUNESBOM_TEMPLATES.map((tpl) => [tpl.id, tpl])
);

const CATEGORY_ORDER: FunesbomTemplateCategory[] = [
  'ISENCAO',
  'DEVOLUCAO',
  'DECLARACAO',
  'EVENTO',
  'OUTRO',
];

const PT_MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

function extensoPartsToIso(dia?: string, mes?: string, ano?: string): string {
  const d = parseInt((dia || '').trim(), 10);
  const y = parseInt((ano || '').trim(), 10);
  const mNorm = (mes || '').trim().toLowerCase();
  const mIdx = PT_MONTHS.indexOf(mNorm);
  if (!Number.isFinite(d) || !Number.isFinite(y) || mIdx < 0 || d < 1 || d > 31 || y < 1900 || y > 2100) {
    return '';
  }
  return `${String(y).padStart(4, '0')}-${String(mIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function brDateToIso(raw?: string): string {
  const m = (raw || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return '';
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function isoDateToBr(iso: string): string {
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatSlugId(raw: string): string {
  const base = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `funesbom-${base || 'modelo'}-${Date.now().toString(36)}`;
}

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
    textarea.className = 'fixed opacity-0 pointer-events-none';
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

function getShortOptionLabel(option: string): string {
  const checkedLine = option
    .split('\n')
    .find((line) => line.trim().startsWith('[X]'));
  if (checkedLine) {
    return checkedLine.replace(/^\[X\]\s*/i, '').replace(/:\s*$/, '').trim();
  }
  return option;
}

export const FunesbomWorkspace: React.FC<FunesbomWorkspaceProps> = ({
  customTemplates,
  isLoading,
  notifications,
  onSaveTemplate,
  onDeleteTemplate,
  onNotify,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | FunesbomTemplateCategory>('ALL');
  const [selectedId, setSelectedId] = useState<string>(DEFAULT_FUNESBOM_TEMPLATES[0].id);
  const [viewMode, setViewMode] = useState<'text' | 'pdf'>('text');

  // Valores preenchidos por templateId -> fieldKey -> valor
  const [fieldValuesByTpl, setFieldValuesByTpl] = useState<
    Record<string, Record<string, string>>
  >({});

  const [isEditing, setIsEditing] = useState(false);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isDownloadingOriginalPdf, setIsDownloadingOriginalPdf] = useState(false);
  const [previewPdfBytes, setPreviewPdfBytes] = useState<Uint8Array | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Estado do formulário de criação / edição
  const [formTitulo, setFormTitulo] = useState('');
  const [formSubtitulo, setFormSubtitulo] = useState('');
  const [formCategoria, setFormCategoria] = useState<FunesbomTemplateCategory>('ISENCAO');
  const [formInstrucao, setFormInstrucao] = useState('');
  const [formConteudo, setFormConteudo] = useState('');

  const previewTextRef = useRef<HTMLPreElement | null>(null);

  // Mescla modelos oficiais com personalizações/novos modelos salvos no Firestore
  const mergedTemplates = useMemo(() => {
    const byId = new Map<string, FunesbomTemplate>();
    for (const def of DEFAULT_FUNESBOM_TEMPLATES) {
      byId.set(def.id, def);
    }
    for (const custom of customTemplates) {
      const def = DEFAULT_TEMPLATE_MAP.get(custom.id);
      byId.set(custom.id, {
        ...custom,
        pdfPath: custom.pdfPath || def?.pdfPath || '',
        pdfFileName: custom.pdfFileName || def?.pdfFileName || '',
        pdfIsBlank: def?.pdfIsBlank && !custom.pdfPath,
      });
    }
    return Array.from(byId.values()).sort(
      (a, b) => a.ordem - b.ordem || a.titulo.localeCompare(b.titulo, 'pt-BR')
    );
  }, [customTemplates]);

  const customIdsSet = useMemo(
    () => new Set(customTemplates.map((t) => t.id)),
    [customTemplates]
  );

  const filteredTemplates = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return mergedTemplates.filter((tpl) => {
      if (categoryFilter !== 'ALL' && tpl.categoria !== categoryFilter) {
        return false;
      }
      if (!term) return true;
      return (
        tpl.titulo.toLowerCase().includes(term) ||
        tpl.subtitulo.toLowerCase().includes(term) ||
        tpl.conteudo.toLowerCase().includes(term) ||
        FUNESBOM_CATEGORY_LABELS[tpl.categoria].toLowerCase().includes(term)
      );
    });
  }, [mergedTemplates, categoryFilter, searchTerm]);

  const activeTemplate = useMemo(() => {
    return (
      mergedTemplates.find((t) => t.id === selectedId) ||
      filteredTemplates[0] ||
      mergedTemplates[0]
    );
  }, [mergedTemplates, filteredTemplates, selectedId]);

  const hasValidPdf = Boolean(activeTemplate?.pdfPath && !activeTemplate?.pdfIsBlank);

  useEffect(() => {
    if (!isCreatingNew && activeTemplate && activeTemplate.id !== selectedId) {
      setSelectedId(activeTemplate.id);
    }
  }, [activeTemplate, selectedId, isCreatingNew]);

  const recentEdificacaoOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const n of notifications) {
      const name = (n.requerente || n.edificacao || '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      list.push(name);
      if (list.length >= 25) break;
    }
    return list;
  }, [notifications]);

  // Campos estruturados registrados + qualquer {{TOKEN}} customizado no conteúdo
  const activeFields = useMemo<FunesbomFieldDef[]>(() => {
    if (!activeTemplate) return [];
    const registered = FUNESBOM_FIELDS_BY_ID[activeTemplate.id] || [];
    const registeredKeys = new Set(registered.map((f) => f.key));

    const extraFields: FunesbomFieldDef[] = [];
    const tokenRegex = /\{\{([A-Z0-9_]+)\}\}/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(activeTemplate.conteudo)) !== null) {
      const key = match[1];
      if (!registeredKeys.has(key)) {
        registeredKeys.add(key);
        const pretty = key
          .toLowerCase()
          .split('_')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
        extraFields.push({
          key,
          label: pretty,
          placeholder: `Preencher ${pretty}`,
          fallbackText: `[${key}]`,
          type: 'text',
        });
      }
    }

    return [...registered, ...extraFields];
  }, [activeTemplate]);

  const activeValues = useMemo(() => {
    if (!activeTemplate) return {};
    return fieldValuesByTpl[activeTemplate.id] || {};
  }, [activeTemplate, fieldValuesByTpl]);

  const setFieldValue = (key: string, value: string) => {
    if (!activeTemplate) return;
    setFieldValuesByTpl((prev) => ({
      ...prev,
      [activeTemplate.id]: {
        ...(prev[activeTemplate.id] || {}),
        [key]: value,
      },
    }));
  };

  const clearTemplateFields = () => {
    if (!activeTemplate) return;
    setFieldValuesByTpl((prev) => {
      const next = { ...prev };
      delete next[activeTemplate.id];
      return next;
    });
  };

  const hasExtensoDateTriplet = useMemo(() => {
    const keys = new Set(activeFields.map((f) => f.key));
    return keys.has('DIA') && keys.has('MES') && keys.has('ANO');
  }, [activeFields]);

  const setExtensoDateValue = (iso: string) => {
    if (!activeTemplate) return;
    const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    setFieldValuesByTpl((prev) => {
      const current = { ...(prev[activeTemplate.id] || {}) };
      if (!m) {
        current.DIA = '';
        current.MES = '';
        current.ANO = '';
      } else {
        const monthIdx = parseInt(m[2], 10) - 1;
        current.ANO = m[1];
        current.MES = PT_MONTHS[monthIdx] || '';
        current.DIA = m[3];
      }
      return {
        ...prev,
        [activeTemplate.id]: current,
      };
    });
  };

  const hasDateFields = useMemo(() => {
    const keys = new Set(activeFields.map((f) => f.key));
    return hasExtensoDateTriplet || keys.has('DATA_ASSINATURA');
  }, [activeFields, hasExtensoDateTriplet]);

  const handleFillTodayDate = () => {
    if (!activeTemplate) return;
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const monthName = PT_MONTHS[now.getMonth()];
    const yyyy = String(now.getFullYear());
    const keys = new Set(activeFields.map((f) => f.key));

    setFieldValuesByTpl((prev) => {
      const current = { ...(prev[activeTemplate.id] || {}) };
      if (keys.has('DIA')) current.DIA = dd;
      if (keys.has('MES')) current.MES = monthName;
      if (keys.has('ANO')) current.ANO = yyyy;
      if (keys.has('DATA_ASSINATURA')) current.DATA_ASSINATURA = `${dd}/${mm}/${yyyy}`;
      return {
        ...prev,
        [activeTemplate.id]: current,
      };
    });
  };

  const renderedContent = useMemo(() => {
    if (!activeTemplate) return '';
    let text = activeTemplate.conteudo;
    for (const field of activeFields) {
      const rawVal = (activeValues[field.key] || '').trim();
      const replacement = rawVal || field.fallbackText;
      const tokenPattern = new RegExp(`\\{\\{${field.key}\\}\\}`, 'g');
      text = text.replace(tokenPattern, replacement);
    }
    const baseText = text.replace(/[\r\n]+$/, '');
    return baseText ? `${baseText}\n` : '';
  }, [activeTemplate, activeFields, activeValues]);

  const isCustomizedDefault = activeTemplate
    ? DEFAULT_TEMPLATE_MAP.has(activeTemplate.id) && customIdsSet.has(activeTemplate.id)
    : false;
  const isCustomOnly = activeTemplate
    ? !DEFAULT_TEMPLATE_MAP.has(activeTemplate.id)
    : false;
  const hasAnyFilledField = Object.values(activeValues).some((v) => v.trim().length > 0);

  useEffect(() => {
    if (viewMode !== 'pdf' || !activeTemplate || isEditing) {
      setPreviewPdfBytes(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const bytes = await generateFilledFunesbomPdf({
          template: activeTemplate,
          values: activeValues,
          renderedContent,
          isCustomizedDefault,
        });
        if (!cancelled) {
          setPreviewPdfBytes(bytes);
        }
      } catch {
        if (!cancelled) {
          setPreviewPdfBytes(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [viewMode, activeTemplate, activeValues, renderedContent, isCustomizedDefault, isEditing]);

  const openNewTemplateForm = () => {
    setConfirmDeleteId(null);
    setIsCreatingNew(true);
    setIsEditing(true);
    setViewMode('text');
    setFormCategoria('ISENCAO');
    setFormTitulo('');
    setFormSubtitulo('');
    setFormInstrucao(
      'Preencha os campos do modelo abaixo para copiar o texto ou gerar o documento em PDF.'
    );
    setFormConteudo('');
  };

  const openEditTemplateForm = (tpl: FunesbomTemplate) => {
    setConfirmDeleteId(null);
    setIsCreatingNew(false);
    setIsEditing(true);
    setViewMode('text');
    setFormCategoria(tpl.categoria);
    setFormTitulo(tpl.titulo);
    setFormSubtitulo(tpl.subtitulo);
    setFormInstrucao(tpl.instrucaoImportante);
    setFormConteudo(tpl.conteudo);
  };

  const openDuplicateTemplateForm = (tpl: FunesbomTemplate) => {
    setConfirmDeleteId(null);
    setIsCreatingNew(true);
    setIsEditing(true);
    setViewMode('text');
    setFormCategoria(tpl.categoria);
    setFormTitulo(`${tpl.titulo} (Cópia)`);
    setFormSubtitulo(tpl.subtitulo);
    setFormInstrucao(tpl.instrucaoImportante);
    setFormConteudo(tpl.conteudo);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setIsCreatingNew(false);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const cleanTitulo = formTitulo.trim();
    const cleanConteudo = formConteudo.trim();
    if (!cleanTitulo) {
      onNotify('warning', 'Título obrigatório', 'Informe um título para identificar o modelo.');
      return;
    }
    if (!cleanConteudo) {
      onNotify('warning', 'Texto obrigatório', 'Digite o texto do modelo antes de salvar.');
      return;
    }

    const nowISO = new Date().toISOString();
    const targetId = isCreatingNew
      ? formatSlugId(cleanTitulo)
      : activeTemplate?.id || formatSlugId(cleanTitulo);
    const defaultTpl = DEFAULT_TEMPLATE_MAP.get(targetId);
    const isPadrao = !isCreatingNew && Boolean(defaultTpl);
    const maxOrder = mergedTemplates.reduce((acc, t) => Math.max(acc, t.ordem || 0), 0);

    const payload: FunesbomTemplate = {
      id: targetId,
      titulo: cleanTitulo,
      subtitulo: formSubtitulo.trim(),
      categoria: formCategoria,
      instrucaoImportante: formInstrucao.trim(),
      conteudo: cleanConteudo,
      pdfPath: isCreatingNew ? '' : activeTemplate?.pdfPath || defaultTpl?.pdfPath || '',
      pdfFileName: isCreatingNew ? '' : activeTemplate?.pdfFileName || defaultTpl?.pdfFileName || '',
      isPadrao,
      ordem: isCreatingNew ? maxOrder + 1 : activeTemplate?.ordem ?? maxOrder + 1,
      criadoEm: isCreatingNew ? nowISO : activeTemplate?.criadoEm || nowISO,
      atualizadoEm: nowISO,
    };

    setIsSaving(true);
    try {
      await onSaveTemplate(payload);
      setSelectedId(payload.id);
      setIsEditing(false);
      setIsCreatingNew(false);
      onNotify(
        'success',
        isCreatingNew ? 'Novo modelo FUNESBOM adicionado!' : 'Modelo FUNESBOM atualizado!',
        `"${payload.titulo}" salvo no Firestore.`
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelectAllPreview = () => {
    const el = previewTextRef.current;
    if (!el) return;
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    const targetNode = el.firstChild || el;
    range.selectNodeContents(targetNode);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const handleCopyActiveText = async () => {
    if (!activeTemplate) return;
    const header =
      activeTemplate.id === 'funesbom-declaracao-autenticidade'
        ? `${activeTemplate.titulo}\n\n`
        : `Governo do Estado do Rio de Janeiro\nSecretaria de Estado de Defesa Civil\nCorpo de Bombeiros Militar do Estado do Rio de Janeiro\n\n${activeTemplate.titulo}\n\n`;
    const ok = await copyTextToClipboard(`${header}${renderedContent}`);
    if (ok) {
      setCopiedId(activeTemplate.id);
      window.setTimeout(
        () => setCopiedId((prev) => (prev === activeTemplate.id ? null : prev)),
        2200
      );
      onNotify(
        'success',
        'Texto copiado!',
        'O documento preenchido foi copiado para a área de transferência.'
      );
    } else {
      handleSelectAllPreview();
      onNotify(
        'info',
        'Texto selecionado',
        'Use Ctrl+C para copiar o texto selecionado.'
      );
    }
  };

  const handleDownloadFilledPdf = async () => {
    if (!activeTemplate || isGeneratingPdf) return;
    setIsGeneratingPdf(true);
    try {
      const pdfBytes = await generateFilledFunesbomPdf({
        template: activeTemplate,
        values: activeValues,
        renderedContent,
        isCustomizedDefault,
      });
      const safeFile =
        (activeTemplate.pdfFileName || `${activeTemplate.id}.pdf`).replace(/\.pdf$/i, '') +
        '_preenchido.pdf';
      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = safeFile;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
      onNotify('success', 'PDF gerado!', `Arquivo "${safeFile}" baixado no padrão oficial.`);
    } catch {
      onNotify(
        'warning',
        'Erro ao gerar PDF',
        'Não foi possível gerar o PDF preenchido. Tente novamente.'
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleDownloadOriginalPdf = async () => {
    if (!activeTemplate?.pdfPath || activeTemplate.pdfIsBlank || isDownloadingOriginalPdf) return;
    setIsDownloadingOriginalPdf(true);
    try {
      const res = await fetch(activeTemplate.pdfPath, { cache: 'no-cache' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength < 5) {
        throw new Error('Arquivo PDF vazio.');
      }
      const blob = new Blob([buffer], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      const fileName = activeTemplate.pdfFileName || `${activeTemplate.id}.pdf`;
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
      onNotify('success', 'Download iniciado!', `Arquivo "${fileName}" salvo.`);
    } catch {
      onNotify(
        'warning',
        'Erro ao baixar PDF',
        'Não foi possível baixar o PDF original. Tente novamente.'
      );
    } finally {
      setIsDownloadingOriginalPdf(false);
    }
  };

  const handleDeleteOrRestore = async (tplId: string) => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await onDeleteTemplate(tplId);
      setConfirmDeleteId(null);
      const wasDefault = DEFAULT_TEMPLATE_MAP.has(tplId);
      if (!wasDefault) {
        const nextRemaining = mergedTemplates.find((t) => t.id !== tplId);
        if (nextRemaining) {
          setSelectedId(nextRemaining.id);
        }
      }
      onNotify(
        'success',
        wasDefault ? 'Modelo restaurado ao padrão oficial!' : 'Modelo excluído!',
        wasDefault
          ? 'O texto original oficial do FUNESBOM foi restabelecido.'
          : 'O modelo personalizado foi removido do Firestore.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const lineCount = renderedContent ? renderedContent.split('\n').length : 0;
  const charCount = renderedContent.length;

  return (
    <section
      aria-label="Modelos e Formulários FUNESBOM"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      <datalist id="funesbom-datalist-edificacao">
        {recentEdificacaoOptions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {/* Cabeçalho da Seção */}
      <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            FUNESBOM — Requerimentos, Termos e Declarações
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Modelos oficiais do FUNESBOM / CBMERJ com preenchimento rápido, cópia de texto, exportação em PDF e acesso aos formulários originais.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openNewTemplateForm}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Adicionar Novo Modelo</span>
          </button>
        </div>
      </div>

      {/* Corpo Principal (Lista Lateral + Documento / PDF / Editor) */}
      <div className="flex flex-col lg:flex-row min-h-[620px]">
        {/* Coluna Esquerda: Catálogo e Busca */}
        <aside className="w-full lg:w-80 xl:w-96 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/50 flex flex-col shrink-0">
          <div className="p-4 space-y-3 border-b border-slate-200 bg-white">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar documento FUNESBOM..."
                className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-red-700"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'ALL', label: 'Todos' },
                  { id: 'ISENCAO', label: 'Isenção' },
                  { id: 'DEVOLUCAO', label: 'Indébito' },
                  { id: 'DECLARACAO', label: 'Declaração' },
                  { id: 'EVENTO', label: 'Eventos' },
                  { id: 'OUTRO', label: 'Outros' },
                ] as const
              ).map((tab) => {
                const isActive = categoryFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`px-2 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80">
            {isLoading && mergedTemplates.length === 0 ? (
              <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-red-700" />
                <span>Carregando modelos...</span>
              </div>
            ) : filteredTemplates.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-xs text-slate-500">
                  Nenhum modelo encontrado para os filtros atuais.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setCategoryFilter('ALL');
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Limpar busca
                </button>
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = !isCreatingNew && activeTemplate?.id === tpl.id;
                const isCustom = customIdsSet.has(tpl.id);
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(tpl.id);
                      setIsEditing(false);
                      setIsCreatingNew(false);
                      setConfirmDeleteId(null);
                    }}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer block ${
                      isSelected
                        ? 'bg-white text-slate-900'
                        : 'hover:bg-white/80 text-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`text-sm font-semibold leading-snug ${
                          isSelected ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {tpl.titulo}
                      </span>
                      {isSelected && (
                        <span className="text-[11px] font-semibold text-red-700 whitespace-nowrap shrink-0">
                          Ativo
                        </span>
                      )}
                    </div>
                    {tpl.subtitulo && (
                      <p className="text-xs font-medium text-slate-700 mt-0.5 line-clamp-1">
                        {tpl.subtitulo}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 mt-1.5">
                      <span>{FUNESBOM_CATEGORY_LABELS[tpl.categoria]}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isCustom
                          ? 'Salvo na nuvem'
                          : tpl.pdfIsBlank
                            ? 'PDF enviado em branco'
                            : 'PDF oficial'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Coluna Direita: Visualização / PDF Original / Editor */}
        <div className="flex-1 p-4 sm:p-6 lg:p-8 bg-white min-w-0">
          {isEditing ? (
            <form onSubmit={handleSaveForm} className="max-w-3xl mx-auto space-y-5">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {isCreatingNew ? 'Novo Modelo FUNESBOM' : 'Editar Modelo FUNESBOM'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Use marcadores como{' '}
                    <code className="font-mono text-slate-700">{'{{CAMPO}}'}</code> para criar campos preenchíveis automaticamente no documento.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={isSaving}
                  className="p-2 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
                  aria-label="Cancelar edição"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="funesbom-categoria"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Categoria do Documento
                  </label>
                  <select
                    id="funesbom-categoria"
                    value={formCategoria}
                    onChange={(e) => setFormCategoria(e.target.value as FunesbomTemplateCategory)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                  >
                    {CATEGORY_ORDER.map((cat) => (
                      <option key={cat} value={cat}>
                        {FUNESBOM_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="funesbom-subtitulo"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Subtítulo / Base Legal (opcional)
                  </label>
                  <input
                    id="funesbom-subtitulo"
                    type="text"
                    maxLength={200}
                    value={formSubtitulo}
                    onChange={(e) => setFormSubtitulo(e.target.value)}
                    placeholder="Ex: DECRETO Nº 39.284/2006"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="funesbom-titulo"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Título do Modelo
                </label>
                <input
                  id="funesbom-titulo"
                  type="text"
                  required
                  maxLength={200}
                  value={formTitulo}
                  onChange={(e) => setFormTitulo(e.target.value)}
                  placeholder="Ex: REQUERIMENTO DE ISENÇÃO..."
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                />
              </div>

              <div>
                <label
                  htmlFor="funesbom-instrucao"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Orientação na caixa &quot;Importante&quot; (opcional)
                </label>
                <input
                  id="funesbom-instrucao"
                  type="text"
                  maxLength={1000}
                  value={formInstrucao}
                  onChange={(e) => setFormInstrucao(e.target.value)}
                  placeholder="Ex: Preencha os campos obrigatórios antes de imprimir ou copiar."
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                />
              </div>

              <div>
                <label
                  htmlFor="funesbom-conteudo"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Texto do Documento
                </label>
                <textarea
                  id="funesbom-conteudo"
                  required
                  rows={14}
                  maxLength={12000}
                  value={formConteudo}
                  onChange={(e) => setFormConteudo(e.target.value)}
                  placeholder="Digite o texto completo do requerimento, termo ou declaração..."
                  className="w-full px-3.5 py-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg leading-relaxed focus:outline-none focus:border-red-700"
                />
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                  <span>Quebras de linha são preservadas exatamente como digitadas.</span>
                  <span>{formConteudo.length} / 12000 caracteres</span>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={isSaving}
                  className="px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{isSaving ? 'Salvando...' : 'Salvar Modelo'}</span>
                </button>
              </div>
            </form>
          ) : activeTemplate ? (
            <div className="max-w-3xl mx-auto space-y-5">
              {/* Barra de Ações do Modelo */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                  <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{FUNESBOM_CATEGORY_LABELS[activeTemplate.categoria]}</span>
                  <span aria-hidden="true">·</span>
                  <span>{lineCount} linha(s)</span>
                  <span aria-hidden="true">·</span>
                  <span>{charCount} caracteres</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {viewMode === 'text' && (
                    <button
                      type="button"
                      onClick={handleSelectAllPreview}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <MousePointerClick className="w-3.5 h-3.5" />
                      <span>Selecionar</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openEditTemplateForm(activeTemplate)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Editar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openDuplicateTemplateForm(activeTemplate)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <CopyPlus className="w-3.5 h-3.5" />
                    <span>Duplicar</span>
                  </button>

                  {isCustomizedDefault && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activeTemplate.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restaurar Padrão</span>
                    </button>
                  )}

                  {isCustomOnly && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activeTemplate.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleDownloadFilledPdf()}
                    disabled={isGeneratingPdf}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-60 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isGeneratingPdf ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileDown className="w-3.5 h-3.5" />
                    )}
                    <span>PDF Preenchido</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyActiveText()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedId === activeTemplate.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copiar Texto</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Alternador Preencher / Prévia do PDF Oficial */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setViewMode('text')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      viewMode === 'text'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Texto / Preencher</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('pdf')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      viewMode === 'pdf'
                        ? 'bg-red-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>
                      {hasAnyFilledField ? 'Prévia do PDF Preenchido' : 'Visualizar PDF Oficial'}
                    </span>
                  </button>
                </div>

                {hasValidPdf && activeTemplate.pdfPath && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadOriginalPdf()}
                    disabled={isDownloadingOriginalPdf}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 disabled:opacity-60 border border-red-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isDownloadingOriginalPdf ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isDownloadingOriginalPdf ? 'Baixando...' : 'Baixar PDF Original (Em Branco)'}
                    </span>
                  </button>
                )}
              </div>

              {/* Aviso quando o PDF enviado originalmente estava em branco */}
              {activeTemplate.pdfIsBlank && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    O arquivo <span className="font-mono font-semibold">req_dev_ind_pessoa_fisica.pdf</span> enviado estava em branco. Este texto foi pré-estruturado com base no requerimento oficial de Pessoa Jurídica — revise os campos, clique em <strong>Editar</strong> se precisar ajustar, ou reenvie o PDF original para anexá-lo.
                  </p>
                </div>
              )}

              {/* Confirmação Inline de Exclusão / Restauração */}
              {confirmDeleteId === activeTemplate.id && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900">
                  <span>
                    {isCustomizedDefault
                      ? 'Deseja descartar as alterações salvas e restaurar o texto oficial do FUNESBOM?'
                      : `Deseja excluir permanentemente o modelo "${activeTemplate.titulo}"?`}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      disabled={isDeleting}
                      className="px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteOrRestore(activeTemplate.id)}
                      disabled={isDeleting}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-md cursor-pointer"
                    >
                      {isDeleting && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{isCustomizedDefault ? 'Restaurar' : 'Confirmar Exclusão'}</span>
                    </button>
                  </div>
                </div>
              )}

              {viewMode === 'pdf' ? (
                <PdfCanvasViewer
                  url={hasValidPdf && !hasAnyFilledField ? activeTemplate.pdfPath : undefined}
                  pdfBytes={previewPdfBytes}
                  title={activeTemplate.titulo}
                  fileName={
                    hasAnyFilledField
                      ? (activeTemplate.pdfFileName || `${activeTemplate.id}.pdf`).replace(
                          /\.pdf$/i,
                          '_preenchido.pdf'
                        )
                      : activeTemplate.pdfFileName || `${activeTemplate.id}.pdf`
                  }
                  onDownload={() => void handleDownloadFilledPdf()}
                  isDownloading={isGeneratingPdf}
                  downloadLabel={hasAnyFilledField ? 'Baixar Preenchido' : 'Baixar PDF'}
                />
              ) : (
                <>
                  {/* Campos Preenchíveis Dinâmicos */}
                  {activeFields.length > 0 && (
                    <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          Preenchimento Rápido dos Campos do Documento
                        </span>
                        <div className="flex items-center gap-3">
                          {hasDateFields && (
                            <button
                              type="button"
                              onClick={handleFillTodayDate}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 cursor-pointer whitespace-nowrap"
                            >
                              <CalendarCheck className="w-3 h-3" />
                              <span>Data de hoje</span>
                            </button>
                          )}
                          {hasAnyFilledField && (
                            <button
                              type="button"
                              onClick={clearTemplateFields}
                              className="text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                            >
                              Limpar tudo
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {activeFields.map((field) => {
                          if (hasExtensoDateTriplet && (field.key === 'MES' || field.key === 'ANO')) {
                            return null;
                          }

                          if (hasExtensoDateTriplet && field.key === 'DIA') {
                            const isoVal = extensoPartsToIso(
                              activeValues.DIA,
                              activeValues.MES,
                              activeValues.ANO
                            );
                            return (
                              <div key="DATA_EXTENSO" className="min-w-0">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                  <label
                                    htmlFor="funesbom-field-DATA"
                                    className="block text-xs font-semibold text-slate-700 truncate"
                                  >
                                    Data
                                  </label>
                                  {isoVal && (
                                    <button
                                      type="button"
                                      onClick={() => setExtensoDateValue('')}
                                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer whitespace-nowrap"
                                    >
                                      Limpar
                                    </button>
                                  )}
                                </div>
                                <input
                                  id="funesbom-field-DATA"
                                  type="date"
                                  value={isoVal}
                                  onChange={(e) => setExtensoDateValue(e.target.value)}
                                  className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700 cursor-pointer"
                                />
                              </div>
                            );
                          }

                          const val = activeValues[field.key] || '';
                          const inputId = `funesbom-field-${field.key}`;
                          const datalistId =
                            field.datalistType === 'edificacao'
                              ? 'funesbom-datalist-edificacao'
                              : undefined;

                          return (
                            <div
                              key={field.key}
                              className={`min-w-0 ${field.colSpan === 2 ? 'sm:col-span-2' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <label
                                  htmlFor={inputId}
                                  className="block text-xs font-semibold text-slate-700 truncate"
                                >
                                  {field.label}
                                </label>
                                <div className="flex items-center gap-2 shrink-0">
                                  {field.shortcutLabel && field.shortcutValue && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setFieldValue(field.key, field.shortcutValue!)
                                      }
                                      className={`text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                        val === field.shortcutValue
                                          ? 'text-red-700'
                                          : 'text-slate-600 hover:text-red-700'
                                      }`}
                                    >
                                      {field.shortcutLabel}
                                    </button>
                                  )}
                                  {val && (
                                    <button
                                      type="button"
                                      onClick={() => setFieldValue(field.key, '')}
                                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer whitespace-nowrap"
                                    >
                                      Limpar
                                    </button>
                                  )}
                                </div>
                              </div>

                              {field.type === 'textarea' ? (
                                <textarea
                                  id={inputId}
                                  rows={3}
                                  value={val}
                                  onChange={(e) => setFieldValue(field.key, e.target.value)}
                                  placeholder={field.placeholder}
                                  className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                                />
                              ) : field.type === 'select' && field.options ? (
                                <select
                                  id={inputId}
                                  value={val}
                                  onChange={(e) => setFieldValue(field.key, e.target.value)}
                                  className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                                >
                                  <option value="">{field.placeholder || 'Selecione...'}</option>
                                  {field.options.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {getShortOptionLabel(opt)}
                                    </option>
                                  ))}
                                </select>
                              ) : field.type === 'date' ? (
                                <input
                                  id={inputId}
                                  type="date"
                                  value={brDateToIso(val)}
                                  onChange={(e) => setFieldValue(field.key, isoDateToBr(e.target.value))}
                                  className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700 cursor-pointer"
                                />
                              ) : (
                                <input
                                  id={inputId}
                                  type="text"
                                  list={datalistId}
                                  value={val}
                                  onChange={(e) => setFieldValue(field.key, e.target.value)}
                                  placeholder={field.placeholder}
                                  className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                                />
                              )}

                              {field.helperText && (
                                <p className="text-[11px] text-slate-500 mt-1">
                                  {field.helperText}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Documento no Padrão Institucional CBMERJ / FUNESBOM */}
                  <div className="border border-slate-200 rounded-xl p-6 sm:p-10 bg-white space-y-6">
                    <div className="text-center space-y-1">
                      <img
                        src={RJ_CREST_IMAGE_PATH}
                        alt="Brasão do Governo do Estado do Rio de Janeiro"
                        className="w-36 h-auto mx-auto mb-2"
                      />
                      <p className="text-xs font-bold text-slate-700">
                        Governo do Estado do Rio de Janeiro
                      </p>
                      {activeTemplate.id !== 'funesbom-declaracao-autenticidade' && (
                        <>
                          <p className="text-xs font-bold text-slate-700">
                            Secretaria de Estado de Defesa Civil
                          </p>
                          <p className="text-xs font-bold text-slate-700">
                            Corpo de Bombeiros Militar do Estado do Rio de Janeiro
                          </p>
                        </>
                      )}
                      <h3 className="text-base sm:text-lg font-bold text-slate-950 tracking-tight underline underline-offset-4 pt-3 text-balance">
                        {activeTemplate.titulo}
                      </h3>
                      {activeTemplate.subtitulo && (
                        <p className="text-xs font-semibold text-slate-600 pt-1">
                          {activeTemplate.subtitulo}
                        </p>
                      )}
                    </div>

                    {activeTemplate.instrucaoImportante && (
                      <div className="max-w-xl mx-auto border border-slate-800 px-5 py-3 text-center space-y-1 bg-white">
                        <p className="text-xs font-bold text-slate-900 underline underline-offset-2">
                          Importante
                        </p>
                        <p className="text-xs text-slate-800 leading-relaxed">
                          {activeTemplate.instrucaoImportante}
                        </p>
                      </div>
                    )}

                    <div className="pt-1">
                      <pre
                        ref={previewTextRef}
                        onCopy={(e) => {
                          const selection = window.getSelection();
                          const selectedText = selection ? selection.toString() : '';
                          const normalizedSelected = selectedText
                            .replace(/\u200B/g, '')
                            .replace(/[\r\n]+$/, '');
                          const normalizedFull = renderedContent.replace(/[\r\n]+$/, '');
                          if (normalizedSelected && normalizedSelected === normalizedFull) {
                            e.preventDefault();
                            e.clipboardData.setData('text/plain', renderedContent);
                          }
                        }}
                        className="whitespace-pre-wrap font-sans text-sm sm:text-[15px] text-slate-900 leading-7 select-text selection:bg-red-100 selection:text-slate-950"
                      >
                        <span>{renderedContent}</span>
                        <span aria-hidden="true" className="select-none">
                          {'\u200B'}
                        </span>
                      </pre>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
};
