import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calculator,
  Check,
  Copy,
  CopyPlus,
  Edit3,
  FileText,
  Flame,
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
import { FiscalizacaoRecord } from '../types/fiscalizacao';
import {
  ProcessTextTemplate,
  TemplateFieldDef,
  TEXT_TEMPLATE_CATEGORY_LABELS,
  TextTemplateCategory,
} from '../types/textTemplate';
import {
  buildLeSimplifiedContent,
  CAA_EXIGENCIAS_LIST,
  DEFAULT_TEXT_TEMPLATES,
  LE_CLAUSE_COM_GAS,
  LE_CLAUSE_SEM_GAS,
  TEMPLATE_FIELDS_BY_ID,
} from '../data/textTemplates';

interface TextModelsWorkspaceProps {
  customTemplates: ProcessTextTemplate[];
  isLoading: boolean;
  notifications: BuildingNotification[];
  fiscalizacoes?: FiscalizacaoRecord[];
  onSaveTemplate: (template: ProcessTextTemplate) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onNotify: (type: 'success' | 'info' | 'warning', title: string, message?: string) => void;
}

const DEFAULT_TEMPLATE_MAP = new Map(
  DEFAULT_TEXT_TEMPLATES.map((tpl) => [tpl.id, tpl])
);

const CATEGORY_ORDER: TextTemplateCategory[] = [
  'LE',
  'CAA',
  'NOTIFICACAO',
  'DESPACHO',
  'OUTRO',
];

function formatSlugId(raw: string): string {
  const base = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `modelo-${base || 'texto'}-${Date.now().toString(36)}`;
}

function parseBrDate(dateStr: string): Date | null {
  const m = dateStr.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const month = parseInt(m[2], 10) - 1;
  const year = parseInt(m[3], 10);
  const d = new Date(year, month, day);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
    return null;
  }
  return d;
}

function formatBrDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function addDays(base: Date, days: number): Date {
  const copy = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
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

export const TextModelsWorkspace: React.FC<TextModelsWorkspaceProps> = ({
  customTemplates,
  isLoading,
  notifications,
  fiscalizacoes = [],
  onSaveTemplate,
  onDeleteTemplate,
  onNotify,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | TextTemplateCategory>('ALL');
  const [selectedId, setSelectedId] = useState<string>(DEFAULT_TEXT_TEMPLATES[0].id);

  // Variant selector for unified Laudo de Exigências (Com Gás vs Sem Gás)
  const [leGasMode, setLeGasMode] = useState<'com_gas' | 'sem_gas'>('com_gas');

  // Values map per templateId -> fieldKey -> string
  const [fieldValuesByTpl, setFieldValuesByTpl] = useState<
    Record<string, Record<string, string>>
  >({});

  // Exigências adicionais marcadas para o modelo CAA
  const [selectedCaaExigencias, setSelectedCaaExigencias] = useState<number[]>([]);
  const [caaExigenciaSearch, setCaaExigenciaSearch] = useState('');

  const [isEditing, setIsEditing] = useState(false);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Form State
  const [formTitulo, setFormTitulo] = useState('');
  const [formSubtitulo, setFormSubtitulo] = useState('');
  const [formCategoria, setFormCategoria] = useState<TextTemplateCategory>('LE');
  const [formInstrucao, setFormInstrucao] = useState('');
  const [formConteudo, setFormConteudo] = useState('');

  const previewTextRef = useRef<HTMLPreElement | null>(null);

  // Merge official defaults with any Firestore overrides / user-created templates
  const mergedTemplates = useMemo(() => {
    const byId = new Map<string, ProcessTextTemplate>();
    for (const def of DEFAULT_TEXT_TEMPLATES) {
      byId.set(def.id, def);
    }
    for (const custom of customTemplates) {
      byId.set(custom.id, custom);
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
        TEXT_TEMPLATE_CATEGORY_LABELS[tpl.categoria].toLowerCase().includes(term)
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

  useEffect(() => {
    if (!isCreatingNew && activeTemplate && activeTemplate.id !== selectedId) {
      setSelectedId(activeTemplate.id);
    }
  }, [activeTemplate, selectedId, isCreatingNew]);

  // Suggestions from user's processes & fiscalizacoes
  const recentLeOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: { code: string; label: string }[] = [];
    for (const n of notifications) {
      const docGerado = (n.detalhesSST?.docGerado || '').trim();
      if (!docGerado) continue;
      if (!/\bLE\b|LAUDO/i.test(docGerado) && !/^LE[-\s]?\d+/i.test(docGerado)) continue;
      const normalized = docGerado.toUpperCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      const req = (n.requerente || n.edificacao || '').trim();
      list.push({
        code: normalized,
        label: req ? `${normalized} · ${req}` : normalized,
      });
      if (list.length >= 25) break;
    }
    return list;
  }, [notifications]);

  const recentProcessoOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: { value: string; label: string }[] = [];
    for (const n of notifications) {
      const proc = (n.processo || '').trim();
      if (!proc || seen.has(proc)) continue;
      seen.add(proc);
      const req = (n.requerente || n.edificacao || '').trim();
      list.push({ value: proc, label: req ? `${proc} · ${req}` : proc });
      if (list.length >= 25) break;
    }
    return list;
  }, [notifications]);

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

  const knownObmOptions = useMemo(() => {
    const set = new Set<string>([
      '10º GBM - Angra dos Reis',
      '10° GBM',
      '26º GBM - Paraty',
      '2º GBM - Barra Mansa',
      'DGST - Diretoria Geral de Serviços Técnicos',
    ]);
    for (const n of notifications) {
      const raw = (n.obm || '').trim();
      if (raw) set.add(raw);
    }
    return Array.from(set);
  }, [notifications]);

  const recentNotificacaoOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: { code: string; label: string; record: FiscalizacaoRecord }[] = [];
    for (const f of fiscalizacoes) {
      const num = (f.ultimoNumeroAto || `${f.codigo}/${f.anoExpedicao || '2026'}`).trim();
      if (!num || seen.has(num)) continue;
      seen.add(num);
      list.push({
        code: num,
        label: `${num} · ${f.edificacao}`,
        record: f,
      });
      if (list.length >= 25) break;
    }
    return list;
  }, [fiscalizacoes]);

  const isUnifiedLeTemplate = useMemo(() => {
    if (!activeTemplate) return false;
    return (
      activeTemplate.id === 'modelo-le-simplificado' ||
      activeTemplate.conteudo.includes(LE_CLAUSE_COM_GAS) ||
      activeTemplate.conteudo.includes(LE_CLAUSE_SEM_GAS)
    );
  }, [activeTemplate]);

  // Resolve structured fields for the active template (registered + any custom {{TOKEN}} found)
  const activeFields = useMemo<TemplateFieldDef[]>(() => {
    if (!activeTemplate) return [];
    const registered = TEMPLATE_FIELDS_BY_ID[activeTemplate.id] || [];
    const registeredKeys = new Set(registered.map((f) => f.key));

    // Also auto-detect any {{TOKEN}} in content not explicitly listed
    const extraFields: TemplateFieldDef[] = [];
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

  const handleApplyFiscalizacaoToProrrogacao = (notifCode: string) => {
    const found = recentNotificacaoOptions.find((o) => o.code === notifCode);
    if (!found || !activeTemplate) return;
    const rec = found.record;
    setFieldValuesByTpl((prev) => ({
      ...prev,
      [activeTemplate.id]: {
        ...(prev[activeTemplate.id] || {}),
        NUM_NOTIFICACAO: notifCode,
        OBM_LAVROU: prev[activeTemplate.id]?.OBM_LAVROU || '10º GBM - Angra dos Reis',
        DATA_LAVRATURA: rec.dataExpedicao || prev[activeTemplate.id]?.DATA_LAVRATURA || '',
        EXIGENCIAS_DESC:
          rec.redacao || rec.observacoes || prev[activeTemplate.id]?.EXIGENCIAS_DESC || '',
      },
    }));
  };

  const canAutoCalculateProrrogacaoDates = useMemo(() => {
    if (activeTemplate?.id !== 'modelo-cd-deferido-prorrogacao') return false;
    const baseDate = parseBrDate(activeValues.DATA_LAVRATURA || '');
    const days = parseInt((activeValues.PRAZO_DIAS || '').trim(), 10);
    return Boolean(baseDate && Number.isFinite(days) && days > 0 && days <= 1095);
  }, [activeTemplate, activeValues]);

  const handleCalculateProrrogacaoDates = () => {
    const baseDate = parseBrDate(activeValues.DATA_LAVRATURA || '');
    const days = parseInt((activeValues.PRAZO_DIAS || '').trim(), 10);
    if (!baseDate || !Number.isFinite(days) || days <= 0 || !activeTemplate) return;

    const originalEnd = addDays(baseDate, days);
    const extensionStart = addDays(originalEnd, 1);
    const extensionEnd = addDays(originalEnd, days);

    setFieldValuesByTpl((prev) => ({
      ...prev,
      [activeTemplate.id]: {
        ...(prev[activeTemplate.id] || {}),
        DATA_INICIO_PRORROGACAO: formatBrDate(extensionStart),
        DATA_FINAL_PRORROGACAO: formatBrDate(extensionEnd),
      },
    }));
    onNotify(
      'success',
      'Datas calculadas!',
      `Início em ${formatBrDate(extensionStart)} e término em ${formatBrDate(extensionEnd)}.`
    );
  };

  const renderedSubtitle = useMemo(() => {
    if (!activeTemplate) return '';
    if (isUnifiedLeTemplate) {
      const base =
        activeTemplate.subtitulo.replace(/\((COM|SEM)\s+GÁS\)/gi, '').trim() ||
        'FORMATO SIMPLIFICADO – LE';
      return `${base}\n(${leGasMode === 'com_gas' ? 'COM GÁS' : 'SEM GÁS'})`;
    }
    return activeTemplate.subtitulo;
  }, [activeTemplate, isUnifiedLeTemplate, leGasMode]);

  const renderedContent = useMemo(() => {
    if (!activeTemplate) return '';
    let text = activeTemplate.conteudo;

    if (isUnifiedLeTemplate) {
      if (text.includes(LE_CLAUSE_COM_GAS) || text.includes(LE_CLAUSE_SEM_GAS)) {
        const targetClause =
          leGasMode === 'com_gas' ? LE_CLAUSE_COM_GAS : LE_CLAUSE_SEM_GAS;
        text = text
          .replace(LE_CLAUSE_COM_GAS, targetClause)
          .replace(LE_CLAUSE_SEM_GAS, targetClause);
      } else if (!customIdsSet.has(activeTemplate.id)) {
        text = buildLeSimplifiedContent(leGasMode);
      }
    }

    // Replace registered & detected {{TOKEN}} + special CAA bracket placeholders
    for (const field of activeFields) {
      const rawVal = (activeValues[field.key] || '').trim();
      const replacement = rawVal || field.fallbackText;
      const tokenPattern = new RegExp(`\\{\\{${field.key}\\}\\}`, 'g');
      text = text.replace(tokenPattern, replacement);

      if (activeTemplate.id === 'modelo-caa-simplificado') {
        if (field.key === 'DOC_ANO') {
          text = text.replace(/\[DOC\.\/ANO\]/gi, replacement);
          if (rawVal) {
            text = text.replace(/LE-\d{3,6}\/\d{2,4}/gi, rawVal);
          }
        }
        if (field.key === 'OBM_UNIDADE') {
          text = text.replace(/\[OBM\s*-\s*UNIDADE\]/gi, replacement);
        }
      }
    }

    let baseText = text.replace(/[\r\n]+$/, '');

    if (
      activeTemplate.id === 'modelo-caa-simplificado' &&
      selectedCaaExigencias.length > 0
    ) {
      const selectedSet = new Set(selectedCaaExigencias);
      const selectedItems = CAA_EXIGENCIAS_LIST.filter((item) =>
        selectedSet.has(item.ordem)
      );

      if (selectedItems.length > 0) {
        let maxItemNumber = 0;
        for (const line of baseText.split('\n')) {
          const m = line.trim().match(/^(\d+)\s*[-–.)]/);
          if (m) {
            const num = parseInt(m[1], 10);
            if (Number.isFinite(num) && num > maxItemNumber) {
              maxItemNumber = num;
            }
          }
        }

        const appendedLines = selectedItems.map((item, idx) => {
          const itemNum = maxItemNumber + idx + 1;
          return `${itemNum}- ${item.texto}`;
        });

        baseText = baseText
          ? `${baseText}\n${appendedLines.join('\n')}`
          : appendedLines.join('\n');
      }
    }

    return baseText ? `${baseText}\n` : '';
  }, [
    activeTemplate,
    isUnifiedLeTemplate,
    leGasMode,
    customIdsSet,
    activeFields,
    activeValues,
    selectedCaaExigencias,
  ]);

  const filteredCaaExigencias = useMemo(() => {
    const term = caaExigenciaSearch.trim().toLowerCase();
    if (!term) return CAA_EXIGENCIAS_LIST;
    return CAA_EXIGENCIAS_LIST.filter(
      (item) =>
        String(item.ordem).includes(term) ||
        item.texto.toLowerCase().includes(term)
    );
  }, [caaExigenciaSearch]);

  const caaNextItemStartNumber = useMemo(() => {
    if (!activeTemplate || activeTemplate.id !== 'modelo-caa-simplificado') return 5;
    let maxNum = 0;
    for (const line of activeTemplate.conteudo.split('\n')) {
      const m = line.trim().match(/^(\d+)\s*[-–.)]/);
      if (m) {
        const num = parseInt(m[1], 10);
        if (Number.isFinite(num) && num > maxNum) maxNum = num;
      }
    }
    return maxNum + 1;
  }, [activeTemplate]);

  const caaAssignedNumberByOrdem = useMemo(() => {
    const selectedSet = new Set(selectedCaaExigencias);
    const map = new Map<number, number>();
    let cursor = caaNextItemStartNumber;
    for (const item of CAA_EXIGENCIAS_LIST) {
      if (selectedSet.has(item.ordem)) {
        map.set(item.ordem, cursor);
        cursor += 1;
      }
    }
    return map;
  }, [selectedCaaExigencias, caaNextItemStartNumber]);

  const toggleCaaExigencia = (ordem: number) => {
    setSelectedCaaExigencias((prev) =>
      prev.includes(ordem) ? prev.filter((id) => id !== ordem) : [...prev, ordem]
    );
  };

  const allVisibleCaaSelected =
    filteredCaaExigencias.length > 0 &&
    filteredCaaExigencias.every((item) => selectedCaaExigencias.includes(item.ordem));

  const toggleAllVisibleCaaExigencias = () => {
    const visibleIds = filteredCaaExigencias.map((item) => item.ordem);
    setSelectedCaaExigencias((prev) => {
      if (allVisibleCaaSelected) {
        const visibleSet = new Set(visibleIds);
        return prev.filter((id) => !visibleSet.has(id));
      }
      const next = new Set(prev);
      for (const id of visibleIds) next.add(id);
      return Array.from(next);
    });
  };

  const isCustomizedDefault = activeTemplate
    ? DEFAULT_TEMPLATE_MAP.has(activeTemplate.id) && customIdsSet.has(activeTemplate.id)
    : false;
  const isCustomOnly = activeTemplate
    ? !DEFAULT_TEMPLATE_MAP.has(activeTemplate.id)
    : false;

  const hasAnyFilledField = Object.values(activeValues).some((v) => v.trim().length > 0);

  const openNewTemplateForm = () => {
    setConfirmDeleteId(null);
    setIsCreatingNew(true);
    setIsEditing(true);
    setFormCategoria('DESPACHO');
    setFormTitulo('');
    setFormSubtitulo('');
    setFormInstrucao(
      'Para digitação do documento, selecione o texto abaixo, copie e cole no local apropriado da página da DGST.'
    );
    setFormConteudo('1- ');
  };

  const openEditTemplateForm = (tpl: ProcessTextTemplate) => {
    setConfirmDeleteId(null);
    setIsCreatingNew(false);
    setIsEditing(true);
    setFormCategoria(tpl.categoria);
    setFormTitulo(tpl.titulo);
    setFormSubtitulo(tpl.subtitulo);
    setFormInstrucao(tpl.instrucaoImportante);
    setFormConteudo(
      isUnifiedLeTemplate ? renderedContent.replace(/[\r\n]+$/, '') : tpl.conteudo
    );
  };

  const openDuplicateTemplateForm = (tpl: ProcessTextTemplate) => {
    setConfirmDeleteId(null);
    setIsCreatingNew(true);
    setIsEditing(true);
    setFormCategoria(tpl.categoria);
    setFormTitulo(`${tpl.titulo} (Cópia)`);
    setFormSubtitulo(
      isUnifiedLeTemplate ? renderedSubtitle.replace(/\n/g, ' ') : tpl.subtitulo
    );
    setFormInstrucao(tpl.instrucaoImportante);
    setFormConteudo(renderedContent.replace(/[\r\n]+$/, ''));
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setIsCreatingNew(false);
  };

  const handleInsertNextItem = () => {
    const lines = formConteudo.split('\n');
    let maxNum = 0;
    for (const line of lines) {
      const m = line.trim().match(/^(\d+)\s*[-–.)]/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    const nextNum = maxNum + 1;
    const prefix = formConteudo.trim().length > 0 ? '\n' : '';
    setFormConteudo((prev) => `${prev.replace(/\s+$/, '')}${prefix}${nextNum}- `);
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
    const isPadrao = !isCreatingNew && DEFAULT_TEMPLATE_MAP.has(targetId);
    const maxOrder = mergedTemplates.reduce((acc, t) => Math.max(acc, t.ordem || 0), 0);

    const payload: ProcessTextTemplate = {
      id: targetId,
      titulo: cleanTitulo,
      subtitulo: formSubtitulo.trim(),
      categoria: formCategoria,
      instrucaoImportante: formInstrucao.trim(),
      conteudo: cleanConteudo,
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
        isCreatingNew ? 'Novo modelo adicionado!' : 'Modelo atualizado na nuvem!',
        `"${payload.titulo}" salvo no Firestore e pronto para cópia.`
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyActiveText = async () => {
    if (!activeTemplate) return;
    const ok = await copyTextToClipboard(renderedContent);
    if (ok) {
      setCopiedId(activeTemplate.id);
      window.setTimeout(
        () => setCopiedId((prev) => (prev === activeTemplate.id ? null : prev)),
        2200
      );
      onNotify(
        'success',
        'Texto copiado!',
        'Cole diretamente no campo apropriado da página da DGST.'
      );
    } else {
      handleSelectAllPreview();
      onNotify(
        'info',
        'Texto selecionado',
        'Use Ctrl+C para copiar o texto selecionado para a área de transferência.'
      );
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
          ? 'O texto original oficial da DGST foi restabelecido.'
          : 'O modelo personalizado foi removido do Firestore.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const lineCount = renderedContent ? renderedContent.split('\n').length : 0;
  const charCount = renderedContent.length;

  const getDatalistId = (type?: TemplateFieldDef['datalistType']): string | undefined => {
    if (type === 'le') return 'tpl-datalist-le';
    if (type === 'obm') return 'tpl-datalist-obm';
    if (type === 'processo') return 'tpl-datalist-processo';
    if (type === 'notificacao') return 'tpl-datalist-notificacao';
    if (type === 'edificacao') return 'tpl-datalist-edificacao';
    return undefined;
  };

  return (
    <section
      aria-label="Modelos de Textos para Processos"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Datalists compartilhados para autopreenchimento a partir dos processos e fiscalizações */}
      <datalist id="tpl-datalist-le">
        {recentLeOptions.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.label}
          </option>
        ))}
      </datalist>
      <datalist id="tpl-datalist-obm">
        {knownObmOptions.map((obm) => (
          <option key={obm} value={obm} />
        ))}
      </datalist>
      <datalist id="tpl-datalist-processo">
        {recentProcessoOptions.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </datalist>
      <datalist id="tpl-datalist-notificacao">
        {recentNotificacaoOptions.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.label}
          </option>
        ))}
      </datalist>
      <datalist id="tpl-datalist-edificacao">
        {recentEdificacaoOptions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {/* Cabeçalho da Seção */}
      <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            Modelos de Textos para Processos
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Textos padronizados da DGST com campos preenchíveis em tempo real, prontos para selecionar, copiar e criar novos modelos.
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

      {/* Corpo Principal (Lista Lateral + Documento / Editor) */}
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
                placeholder="Buscar modelo ou texto..."
                className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-red-700"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'ALL', label: 'Todos' },
                  { id: 'LE', label: 'LE' },
                  { id: 'CAA', label: 'CAA' },
                  { id: 'DESPACHO', label: 'Despacho' },
                  { id: 'NOTIFICACAO', label: 'Notificação' },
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
                const subtitleDisplay =
                  tpl.id === 'modelo-le-simplificado'
                    ? 'FORMATO SIMPLIFICADO – LE (COM GÁS / SEM GÁS)'
                    : tpl.subtitulo;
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
                    {subtitleDisplay && (
                      <p className="text-xs font-medium text-slate-700 mt-0.5 line-clamp-1">
                        {subtitleDisplay}
                      </p>
                    )}
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-1.5 tabular-nums">
                      <span>{TEXT_TEMPLATE_CATEGORY_LABELS[tpl.categoria]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{isCustom ? 'Salvo na nuvem' : 'Padrão DGST'}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Coluna Direita: Visualização Pronta para Cópia OU Editor de Modelo */}
        <div className="flex-1 p-4 sm:p-6 lg:p-8 bg-white">
          {isEditing ? (
            <form onSubmit={handleSaveForm} className="max-w-3xl mx-auto space-y-5">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {isCreatingNew ? 'Novo Modelo de Texto' : 'Editar Modelo de Texto'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Use marcadores como <code className="font-mono text-slate-700">{'{{CAMPO}}'}</code> para criar campos preenchíveis automaticamente no texto.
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
                    htmlFor="tpl-categoria"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Categoria do Documento
                  </label>
                  <select
                    id="tpl-categoria"
                    value={formCategoria}
                    onChange={(e) => setFormCategoria(e.target.value as TextTemplateCategory)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                  >
                    {CATEGORY_ORDER.map((cat) => (
                      <option key={cat} value={cat}>
                        {TEXT_TEMPLATE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="tpl-subtitulo"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Subtítulo / Variação (opcional)
                  </label>
                  <input
                    id="tpl-subtitulo"
                    type="text"
                    maxLength={200}
                    value={formSubtitulo}
                    onChange={(e) => setFormSubtitulo(e.target.value)}
                    placeholder="Ex: FORMATO SIMPLIFICADO – LE"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="tpl-titulo"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Título do Modelo
                </label>
                <input
                  id="tpl-titulo"
                  type="text"
                  required
                  maxLength={200}
                  value={formTitulo}
                  onChange={(e) => setFormTitulo(e.target.value)}
                  placeholder="Ex: LAUDO DE EXIGÊNCIAS ou CERTIFICADO DE DESPACHO"
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                />
              </div>

              <div>
                <label
                  htmlFor="tpl-instrucao"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Orientação na caixa "Importante" (opcional)
                </label>
                <input
                  id="tpl-instrucao"
                  type="text"
                  maxLength={1000}
                  value={formInstrucao}
                  onChange={(e) => setFormInstrucao(e.target.value)}
                  placeholder="Ex: Para digitação do documento, selecione o texto abaixo, copie e cole na página da DGST."
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                />
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="tpl-conteudo"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Texto Padrão para Digitação / Cópia
                  </label>
                  <button
                    type="button"
                    onClick={handleInsertNextItem}
                    className="text-xs font-semibold text-red-700 hover:text-red-800 cursor-pointer whitespace-nowrap"
                  >
                    + Inserir próximo item numerado
                  </button>
                </div>
                <textarea
                  id="tpl-conteudo"
                  required
                  rows={12}
                  maxLength={12000}
                  value={formConteudo}
                  onChange={(e) => setFormConteudo(e.target.value)}
                  placeholder="Digite os itens numerados ou o texto completo do modelo..."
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
            <div className="max-w-3xl mx-auto space-y-6">
              {/* Barra de Ações do Modelo */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                  <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{TEXT_TEMPLATE_CATEGORY_LABELS[activeTemplate.categoria]}</span>
                  <span aria-hidden="true">·</span>
                  <span>{lineCount} linha(s)</span>
                  <span aria-hidden="true">·</span>
                  <span>{charCount} caracteres</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllPreview}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <MousePointerClick className="w-3.5 h-3.5" />
                    <span>Selecionar Texto</span>
                  </button>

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

              {/* Confirmação Inline de Exclusão / Restauração */}
              {confirmDeleteId === activeTemplate.id && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900">
                  <span>
                    {isCustomizedDefault
                      ? 'Deseja descartar as alterações salvas e restaurar o texto oficial da DGST?'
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

              {/* Seletor Com Gás / Sem Gás para o Laudo de Exigências unificado */}
              {isUnifiedLeTemplate && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Flame className="w-4 h-4 text-red-700 shrink-0" />
                    <div>
                      <p className="text-xs font-semibold text-slate-800">
                        Condição de Gás Combustível no Laudo (item 2)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Alterne entre Com Gás (GLP) e Sem Gás para atualizar o cabeçalho e o texto antes de copiar.
                      </p>
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg shrink-0">
                    <button
                      type="button"
                      onClick={() => setLeGasMode('com_gas')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        leGasMode === 'com_gas'
                          ? 'bg-red-700 text-white shadow-2xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      Com Gás (GLP)
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeGasMode('sem_gas')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        leGasMode === 'sem_gas'
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      Sem Gás
                    </button>
                  </div>
                </div>
              )}

              {/* Campos Preenchíveis Dinâmicos do Modelo */}
              {activeFields.length > 0 && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">
                      Preenchimento Rápido dos Campos do Modelo
                    </span>
                    <div className="flex items-center gap-3">
                      {activeTemplate.id === 'modelo-cd-deferido-prorrogacao' && (
                        <button
                          type="button"
                          onClick={handleCalculateProrrogacaoDates}
                          disabled={!canAutoCalculateProrrogacaoDates}
                          title="Informe a Data da Lavratura (DD/MM/AAAA) e o Prazo Original em dias para calcular início e término da prorrogação"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                        >
                          <Calculator className="w-3 h-3" />
                          <span>Calcular datas da prorrogação</span>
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
                      const val = activeValues[field.key] || '';
                      const inputId = `tpl-field-${field.key}`;
                      const datalistId = getDatalistId(field.datalistType);
                      const isCaaDocField =
                        activeTemplate.id === 'modelo-caa-simplificado' &&
                        field.key === 'DOC_ANO';

                      return (
                        <div
                          key={field.key}
                          className={`min-w-0 ${field.colSpan === 2 ? 'sm:col-span-2' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label
                              htmlFor={isCaaDocField ? 'caa-le-quickfill' : inputId}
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
                              value={val || field.options[0]}
                              onChange={(e) => setFieldValue(field.key, e.target.value)}
                              className="w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700"
                            >
                              {field.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              id={isCaaDocField ? 'caa-le-quickfill' : inputId}
                              type="text"
                              list={datalistId}
                              value={val}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                if (field.key === 'NUM_NOTIFICACAO') {
                                  const matched = recentNotificacaoOptions.find(
                                    (o) => o.code === nextVal
                                  );
                                  if (matched) {
                                    handleApplyFiscalizacaoToProrrogacao(nextVal);
                                    return;
                                  }
                                }
                                setFieldValue(field.key, nextVal);
                              }}
                              placeholder={field.placeholder}
                              className={`w-full px-3 py-2 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-700 ${
                                field.datalistType === 'le' || field.datalistType === 'processo'
                                  ? 'font-mono'
                                  : ''
                              }`}
                            />
                          )}

                          {field.helperText && (
                            <p className="text-[11px] text-slate-500 mt-1">{field.helperText}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Documento no Padrão DGST */}
              <div className="border border-slate-200 rounded-xl p-6 sm:p-10 bg-white space-y-6">
                <div className="text-center space-y-1.5">
                  <p className="text-xs sm:text-sm font-bold text-slate-700 tracking-wide">
                    TEXTO PARA DIGITAÇÃO DE
                  </p>
                  <h3 className="text-xl sm:text-2xl font-bold text-slate-950 tracking-tight text-balance">
                    {activeTemplate.titulo}
                  </h3>
                  {renderedSubtitle && (
                    <p className="text-sm sm:text-base font-bold text-slate-800 whitespace-pre-line">
                      {renderedSubtitle}
                    </p>
                  )}
                </div>

                {activeTemplate.instrucaoImportante && (
                  <div className="max-w-xl mx-auto border border-slate-800 px-5 py-3.5 text-center space-y-1 bg-white">
                    <p className="text-xs sm:text-sm font-bold text-slate-900 underline underline-offset-2">
                      Importante
                    </p>
                    <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                      {activeTemplate.instrucaoImportante}
                    </p>
                  </div>
                )}

                <div className="pt-2">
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

              {/* Dashboard Exigências para o modelo CAA */}
              {activeTemplate.id === 'modelo-caa-simplificado' && (
                <div className="border border-slate-300 rounded-xl bg-white overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">
                        Exigências
                      </h4>
                      <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        {selectedCaaExigencias.length === 0
                          ? 'Marque as exigências desejadas abaixo para incluí-las automaticamente no texto do CAA acima.'
                          : `${selectedCaaExigencias.length} de ${CAA_EXIGENCIAS_LIST.length} exigência(s) adicionada(s) ao modelo acima.`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={caaExigenciaSearch}
                          onChange={(e) => setCaaExigenciaSearch(e.target.value)}
                          placeholder="Filtrar exigência..."
                          className="w-48 sm:w-56 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-red-700"
                        />
                      </div>
                      {selectedCaaExigencias.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedCaaExigencias([])}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Limpar marcadas
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[420px] overflow-y-auto">
                    <table className="w-full border-collapse text-left">
                      <thead className="bg-stone-100 border-b border-slate-300 sticky top-0 z-10">
                        <tr>
                          <th className="w-24 px-3 py-2 text-xs font-bold text-slate-800 border-r border-slate-300 select-none">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={allVisibleCaaSelected}
                                onChange={toggleAllVisibleCaaExigencias}
                                aria-label="Selecionar todas as exigências"
                                className="w-4 h-4 rounded border-slate-400 text-red-700 focus:ring-red-700 cursor-pointer"
                              />
                              <span>Ordem</span>
                            </label>
                          </th>
                          <th className="px-3 py-2 text-xs font-bold text-slate-800">
                            Descrição
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs sm:text-[13px]">
                        {filteredCaaExigencias.length === 0 ? (
                          <tr>
                            <td
                              colSpan={2}
                              className="px-4 py-6 text-center text-xs text-slate-500"
                            >
                              Nenhuma exigência encontrada para "{caaExigenciaSearch}".
                            </td>
                          </tr>
                        ) : (
                          filteredCaaExigencias.map((item, idx) => {
                            const isChecked = selectedCaaExigencias.includes(item.ordem);
                            const assignedNum = caaAssignedNumberByOrdem.get(item.ordem);

                            return (
                              <tr
                                key={item.ordem}
                                onClick={() => toggleCaaExigencia(item.ordem)}
                                className={`cursor-pointer transition-colors ${
                                  isChecked
                                    ? 'bg-amber-50/90 hover:bg-amber-100/70'
                                    : idx % 2 === 1
                                      ? 'bg-stone-50/70 hover:bg-slate-100/80'
                                      : 'bg-white hover:bg-slate-100/80'
                                }`}
                              >
                                <td
                                  className="px-3 py-2.5 align-top border-r border-slate-200 tabular-nums font-medium text-slate-800 whitespace-nowrap"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() => toggleCaaExigencia(item.ordem)}
                                      className="w-4 h-4 rounded border-slate-400 text-red-700 focus:ring-red-700 cursor-pointer"
                                    />
                                    <span className={isChecked ? 'font-bold text-slate-950' : ''}>
                                      {item.ordem}
                                    </span>
                                  </label>
                                </td>
                                <td className="px-3 py-2.5 align-top text-slate-800 leading-relaxed">
                                  <div className="flex items-start justify-between gap-3">
                                    <span className={isChecked ? 'font-medium text-slate-950' : ''}>
                                      {item.texto}
                                    </span>
                                    {assignedNum !== undefined && (
                                      <span className="text-[11px] font-bold text-red-700 whitespace-nowrap shrink-0 tabular-nums pt-0.5">
                                        Item {assignedNum}
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
};
