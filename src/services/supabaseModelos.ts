import type { SupabaseClient } from '@supabase/supabase-js';
import { ProcessTextTemplate, TextTemplateCategory } from '../types/textTemplate';
import { FunesbomTemplate, FunesbomTemplateCategory } from '../types/funesbomTemplate';
import { getSupabaseClient } from '../lib/supabase';
import { notifyLocalSyncChannel, sanitizeDocId, WORKSPACE_ID } from './supabaseNotifications';

type Unsubscribe = () => void;

const VALID_TEXT_CATEGORIES: TextTemplateCategory[] = [
  'LE',
  'CAA',
  'NOTIFICACAO',
  'DESPACHO',
  'OUTRO',
];
const VALID_FUNESBOM_CATEGORIES: FunesbomTemplateCategory[] = [
  'ISENCAO',
  'DEVOLUCAO',
  'DECLARACAO',
  'EVENTO',
  'OUTRO',
];

function getDb(): SupabaseClient<any, 'public', any> {
  return getSupabaseClient() as SupabaseClient<any, 'public', any>;
}

function strOrEmpty(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

function clamp(v: unknown, max: number): string {
  return strOrEmpty(v).slice(0, max);
}

function rowToTextTemplate(row: Record<string, any>): ProcessTextTemplate {
  const categoria: TextTemplateCategory = VALID_TEXT_CATEGORIES.includes(row.categoria)
    ? (row.categoria as TextTemplateCategory)
    : 'OUTRO';
  return {
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    origemModulo: 'DGST_TEXTO',
    titulo: strOrEmpty(row.titulo),
    subtitulo: strOrEmpty(row.subtitulo),
    categoria,
    instrucaoImportante: strOrEmpty(row.instrucao_importante),
    conteudo: strOrEmpty(row.conteudo),
    isPadrao: Boolean(row.is_padrao),
    ordem: Number.isFinite(Number(row.ordem)) ? Number(row.ordem) : 100,
    schemaVersion: 2,
    _sourceVersion: 2,
    criadoEm: strOrEmpty(row.criado_em || row.created_at),
    atualizadoEm: strOrEmpty(row.atualizado_em || row.updated_at),
  };
}

function rowToFunesbomTemplate(row: Record<string, any>): FunesbomTemplate {
  const categoria: FunesbomTemplateCategory = VALID_FUNESBOM_CATEGORIES.includes(row.categoria)
    ? (row.categoria as FunesbomTemplateCategory)
    : 'OUTRO';
  return {
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    origemModulo: 'FUNESBOM',
    titulo: strOrEmpty(row.titulo),
    subtitulo: strOrEmpty(row.subtitulo),
    categoria,
    instrucaoImportante: strOrEmpty(row.instrucao_importante),
    conteudo: strOrEmpty(row.conteudo),
    pdfPath: strOrEmpty(row.pdf_path),
    pdfFileName: strOrEmpty(row.pdf_file_name),
    isPadrao: Boolean(row.is_padrao),
    ordem: Number.isFinite(Number(row.ordem)) ? Number(row.ordem) : 100,
    schemaVersion: 2,
    _sourceVersion: 2,
    criadoEm: strOrEmpty(row.criado_em || row.created_at),
    atualizadoEm: strOrEmpty(row.atualizado_em || row.updated_at),
  };
}

function subscribeModelosByModulo<T extends { ordem: number; titulo: string }>(
  modulo: 'DGST_TEXTO' | 'FUNESBOM',
  mapper: (row: Record<string, any>) => T,
  onData: (items: T[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let cancelled = false;
  let timer: number | null = null;

  const load = async () => {
    try {
      const client = getDb();
      const { data, error } = await client
        .from('modelos')
        .select('*')
        .eq('scope', WORKSPACE_ID)
        .eq('origem_modulo', modulo)
        .order('ordem', { ascending: true });
      if (error) throw new Error(error.message);
      const items = (data || []).map(mapper).sort((a, b) => a.ordem - b.ordem || a.titulo.localeCompare(b.titulo));
      if (!cancelled) onData(items);
    } catch (err) {
      if (!cancelled && onError) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    }
  };

  const scheduleLoad = () => {
    if (cancelled) return;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), 200);
  };

  void load();

  const client = getDb();
  const channel = client
    .channel(`sst-modelos-${modulo}-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'modelos', filter: `origem_modulo=eq.${modulo}` },
      () => scheduleLoad()
    )
    .subscribe();

  const bc =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sst_supabase_sync') : null;
  const onBroadcast = (ev: MessageEvent) => {
    if (ev.data?.topic === 'modelos') scheduleLoad();
  };
  const onFocus = () => scheduleLoad();

  bc?.addEventListener('message', onBroadcast);
  window.addEventListener('focus', onFocus);

  return () => {
    cancelled = true;
    if (timer !== null) window.clearTimeout(timer);
    bc?.removeEventListener('message', onBroadcast);
    bc?.close();
    window.removeEventListener('focus', onFocus);
    void client.removeChannel(channel);
  };
}

// ── Modelos de Texto (DGST_TEXTO) ────────────────────────────────────────────

export function subscribeToTextTemplates(
  _uid: string,
  onData: (templates: ProcessTextTemplate[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeModelosByModulo('DGST_TEXTO', rowToTextTemplate, onData, onError);
}

export async function saveTextTemplateToFirestore(
  uid: string,
  template: ProcessTextTemplate
): Promise<ProcessTextTemplate> {
  const client = getDb();
  const safeId = sanitizeDocId(template.id || `modelo-${Date.now()}`);
  const nowISO = new Date().toISOString();
  const conteudo = clamp(template.conteudo.trim(), 12000);
  if (!conteudo) throw new Error('O conteúdo do modelo de texto não pode ficar vazio.');

  const row = {
    id: safeId,
    scope: WORKSPACE_ID,
    owner_uid: clamp(template.ownerUid || uid, 128),
    origem_modulo: 'DGST_TEXTO',
    titulo: clamp(template.titulo.trim() || 'Modelo de Texto', 200),
    subtitulo: clamp(template.subtitulo.trim(), 200),
    categoria: VALID_TEXT_CATEGORIES.includes(template.categoria) ? template.categoria : 'OUTRO',
    instrucao_importante: clamp(template.instrucaoImportante.trim(), 1000),
    conteudo,
    pdf_path: null,
    pdf_file_name: null,
    is_padrao: Boolean(template.isPadrao),
    ordem:
      typeof template.ordem === 'number' && Number.isFinite(template.ordem)
        ? Math.min(10000, Math.max(0, Math.round(template.ordem)))
        : 100,
    schema_version: 2,
    criado_em: clamp(template.criadoEm || nowISO, 64),
    atualizado_em: nowISO,
  };

  const { error } = await client.from('modelos').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(`Erro ao salvar modelo de texto: ${error.message}`);
  notifyLocalSyncChannel('modelos');
  return rowToTextTemplate(row);
}

export async function deleteTextTemplateFromFirestore(
  _uid: string,
  templateId: string
): Promise<void> {
  const client = getDb();
  const { error } = await client.from('modelos').delete().eq('id', sanitizeDocId(templateId));
  if (error) throw new Error(`Erro ao excluir modelo de texto: ${error.message}`);
  notifyLocalSyncChannel('modelos');
}

// ── Modelos FUNESBOM ─────────────────────────────────────────────────────────

export function subscribeToFunesbomTemplates(
  _uid: string,
  onData: (templates: FunesbomTemplate[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeModelosByModulo('FUNESBOM', rowToFunesbomTemplate, onData, onError);
}

export async function saveFunesbomTemplateToFirestore(
  uid: string,
  template: FunesbomTemplate
): Promise<FunesbomTemplate> {
  const client = getDb();
  const safeId = sanitizeDocId(template.id || `funesbom-${Date.now()}`);
  const nowISO = new Date().toISOString();
  const conteudo = clamp(template.conteudo.trim(), 12000);
  if (!conteudo) throw new Error('O conteúdo do modelo FUNESBOM não pode ficar vazio.');

  const row = {
    id: safeId,
    scope: WORKSPACE_ID,
    owner_uid: clamp(template.ownerUid || uid, 128),
    origem_modulo: 'FUNESBOM',
    titulo: clamp(template.titulo.trim() || 'Modelo FUNESBOM', 200),
    subtitulo: clamp(template.subtitulo.trim(), 200),
    categoria: VALID_FUNESBOM_CATEGORIES.includes(template.categoria) ? template.categoria : 'OUTRO',
    instrucao_importante: clamp(template.instrucaoImportante.trim(), 1000),
    conteudo,
    pdf_path: clamp((template.pdfPath || '').trim(), 300) || null,
    pdf_file_name: clamp((template.pdfFileName || '').trim(), 200) || null,
    is_padrao: Boolean(template.isPadrao),
    ordem:
      typeof template.ordem === 'number' && Number.isFinite(template.ordem)
        ? Math.min(10000, Math.max(0, Math.round(template.ordem)))
        : 100,
    schema_version: 2,
    criado_em: clamp(template.criadoEm || nowISO, 64),
    atualizado_em: nowISO,
  };

  const { error } = await client.from('modelos').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(`Erro ao salvar modelo FUNESBOM: ${error.message}`);
  notifyLocalSyncChannel('modelos');
  return rowToFunesbomTemplate(row);
}

export async function deleteFunesbomTemplateFromFirestore(
  _uid: string,
  templateId: string
): Promise<void> {
  const client = getDb();
  const { error } = await client.from('modelos').delete().eq('id', sanitizeDocId(templateId));
  if (error) throw new Error(`Erro ao excluir modelo FUNESBOM: ${error.message}`);
  notifyLocalSyncChannel('modelos');
}
