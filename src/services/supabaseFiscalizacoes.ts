import type { SupabaseClient } from '@supabase/supabase-js';
import { FiscalizacaoAto, FiscalizacaoRecord, FiscalizacaoStatus } from '../types/fiscalizacao';
import { getSupabaseClient } from '../lib/supabase';
import { buildFiscalizacaoSearchTokens, extractDigits } from '../utils/v2Mapping';
import { notifyLocalSyncChannel, sanitizeDocId, WORKSPACE_ID } from './supabaseNotifications';

type Unsubscribe = () => void;

const VALID_STATUS: FiscalizacaoStatus[] = [
  'Notificação',
  '1º Auto de Infração',
  '2º Auto de Infração',
  'Auto de Interdição por Inércia',
  'Auto de Interdição por Perigo iminente',
  'TAC em Andamento',
  'Encerrado',
  'Cancelado',
];

function getDb(): SupabaseClient<any, 'public', any> {
  return getSupabaseClient() as SupabaseClient<any, 'public', any>;
}

function strOrEmpty(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function toIsoDateOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s === '-' || s === '00/00/0000') return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const candidate = s.slice(0, 10);
    const d = new Date(`${candidate}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : candidate;
  }
  const br = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (br) {
    const candidate = `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
    const d = new Date(`${candidate}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : candidate;
  }
  return null;
}

function rowToFiscalizacao(row: Record<string, any>): FiscalizacaoRecord {
  const status: FiscalizacaoStatus = VALID_STATUS.includes(row.status as FiscalizacaoStatus)
    ? (row.status as FiscalizacaoStatus)
    : 'Notificação';
  return {
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    schemaVersion: 2,
    codigo: Number.isFinite(Number(row.codigo)) ? Number(row.codigo) : 0,
    edificacao: strOrEmpty(row.edificacao),
    documentoCpfCnpj: strOrEmpty(row.documento_cpf_cnpj),
    cpfCnpjLimpo: strOrEmpty(row.cpf_cnpj_limpo),
    enderecoCompleto: strOrEmpty(row.endereco_completo),
    municipio: strOrEmpty(row.municipio) || 'Não Informado',
    processoVinculado: strOrEmpty(row.processo_vinculado),
    status,
    dataExpedicao: strOrEmpty(row.data_expedicao),
    dataExpedicaoISO: row.data_expedicao_iso ?? undefined,
    dataValidade: strOrEmpty(row.data_validade),
    dataValidadeISO: row.data_validade_iso ?? undefined,
    anoExpedicao: strOrEmpty(row.ano_expedicao),
    rgFiscal: strOrEmpty(row.rg_fiscal),
    fiscalResponsavel: strOrEmpty(row.fiscal_responsavel),
    orgaoPrincipal: strOrEmpty(row.orgao_principal),
    ultimoNumeroAto: strOrEmpty(row.ultimo_numero_ato),
    historicoAtos: Array.isArray(row.historico_atos) ? (row.historico_atos as FiscalizacaoAto[]) : [],
    historicoTexto: strOrEmpty(row.historico_texto),
    redacao: strOrEmpty(row.redacao),
    observacoes: strOrEmpty(row.observacoes),
    tokensBusca: Array.isArray(row.tokens_busca) ? row.tokens_busca.map(String) : [],
    criadoEm: strOrEmpty(row.criado_em || row.created_at),
    atualizadoEm: strOrEmpty(row.atualizado_em || row.updated_at),
  };
}

function fiscalizacaoToRow(
  uid: string,
  safeId: string,
  record: FiscalizacaoRecord,
  nowISO: string
): Record<string, unknown> {
  const atos: FiscalizacaoAto[] = Array.isArray(record.historicoAtos) ? record.historicoAtos : [];
  const status: FiscalizacaoStatus = VALID_STATUS.includes(record.status)
    ? record.status
    : 'Notificação';
  return {
    id: safeId,
    scope: WORKSPACE_ID,
    owner_uid: strOrEmpty(record.ownerUid) || uid,
    schema_version: 2,
    codigo: Number.isFinite(Number(record.codigo)) ? Number(record.codigo) : 0,
    edificacao: strOrEmpty(record.edificacao),
    documento_cpf_cnpj: strOrEmpty(record.documentoCpfCnpj),
    cpf_cnpj_limpo: extractDigits(record.cpfCnpjLimpo || record.documentoCpfCnpj),
    endereco_completo: strOrEmpty(record.enderecoCompleto),
    municipio: strOrEmpty(record.municipio) || 'Não Informado',
    processo_vinculado: strOrEmpty(record.processoVinculado),
    status,
    data_expedicao: strOrEmpty(record.dataExpedicao),
    data_expedicao_iso: toIsoDateOrNull(record.dataExpedicaoISO || record.dataExpedicao),
    data_validade: strOrEmpty(record.dataValidade),
    data_validade_iso: toIsoDateOrNull(record.dataValidadeISO || record.dataValidade),
    ano_expedicao: strOrEmpty(record.anoExpedicao),
    rg_fiscal: strOrEmpty(record.rgFiscal),
    fiscal_responsavel: strOrEmpty(record.fiscalResponsavel),
    orgao_principal: strOrEmpty(record.orgaoPrincipal),
    ultimo_numero_ato: strOrEmpty(record.ultimoNumeroAto),
    historico_atos: atos,
    historico_texto: strOrEmpty(record.historicoTexto),
    redacao: strOrEmpty(record.redacao),
    observacoes: strOrEmpty(record.observacoes),
    tokens_busca: buildFiscalizacaoSearchTokens(record),
    criado_em: strOrEmpty(record.criadoEm) || nowISO,
    atualizado_em: nowISO,
  };
}

function buildAtosRows(fiscalizacaoId: string, atos: FiscalizacaoAto[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  return atos.map((a, idx) => {
    let aid = sanitizeDocId(a?.id || `ato-${idx + 1}`);
    if (seen.has(aid)) aid = `${aid}_${idx + 1}`;
    seen.add(aid);
    return {
      id: aid,
      fiscalizacao_id: fiscalizacaoId,
      scope: WORKSPACE_ID,
      data: strOrEmpty(a?.data),
      tipo_ato: strOrEmpty(a?.tipoAto),
      numero_ato: strOrEmpty(a?.numeroAto),
      orgao: strOrEmpty(a?.orgao),
      observacao: strOrNull(a?.observacao),
    };
  });
}

export async function fetchAllFiscalizacoesOnce(options?: {
  yearFilter?: string;
  maxLimit?: number;
}): Promise<FiscalizacaoRecord[]> {
  const client = getDb();
  const pageSize = 1000;
  const all: Record<string, any>[] = [];
  let from = 0;

  while (true) {
    let q = client
      .from('fiscalizacoes')
      .select('*')
      .eq('scope', WORKSPACE_ID)
      .order('codigo', { ascending: true })
      .order('id', { ascending: true });

    if (options?.yearFilter && /^\d{4}$/.test(options.yearFilter)) {
      q = q.eq('ano_expedicao', options.yearFilter);
    }

    const to = options?.maxLimit ? Math.min(from + pageSize - 1, options.maxLimit - 1) : from + pageSize - 1;
    const { data, error } = await q.range(from, to);
    if (error) throw new Error(`Erro ao carregar fiscalizações: ${error.message}`);

    const chunk = data || [];
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    if (options?.maxLimit && all.length >= options.maxLimit) break;
    from += pageSize;
  }

  return all.map(rowToFiscalizacao).sort((a, b) => a.codigo - b.codigo);
}

export function subscribeToFiscalizacoes(
  _uid: string,
  onData: (records: FiscalizacaoRecord[]) => void,
  onError?: (err: Error) => void,
  options?: { yearFilter?: string; maxLimit?: number }
): Unsubscribe {
  let cancelled = false;
  let timer: number | null = null;

  const load = async () => {
    try {
      const items = await fetchAllFiscalizacoesOnce(options);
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
    timer = window.setTimeout(() => void load(), 300);
  };

  void load();

  const client = getDb();
  const channel = client
    .channel(`sst-fisc-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'fiscalizacoes' },
      () => scheduleLoad()
    )
    .subscribe();

  const bc =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sst_supabase_sync') : null;
  const onBroadcast = (ev: MessageEvent) => {
    if (ev.data?.topic === 'fiscalizacoes') scheduleLoad();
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

export async function saveFiscalizacaoToFirestore(
  uid: string,
  record: FiscalizacaoRecord,
  isEditing: boolean
): Promise<FiscalizacaoRecord> {
  const client = getDb();
  let safeId = sanitizeDocId(record.id);
  const nowISO = new Date().toISOString();

  if (!isEditing) {
    const { data: existing } = await client
      .from('fiscalizacoes')
      .select('id')
      .eq('id', safeId)
      .maybeSingle();
    if (existing) {
      safeId = sanitizeDocId(`${safeId}-${Date.now().toString(36)}`);
    }
  }

  const row = fiscalizacaoToRow(uid, safeId, record, nowISO);
  const { error } = await client.from('fiscalizacoes').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(`Erro ao salvar fiscalização no Supabase: ${error.message}`);

  // Sincroniza tabela filha fiscalizacao_atos
  await client.from('fiscalizacao_atos').delete().eq('fiscalizacao_id', safeId);
  const atosRows = buildAtosRows(safeId, Array.isArray(record.historicoAtos) ? record.historicoAtos : []);
  if (atosRows.length > 0) {
    const { error: atoErr } = await client
      .from('fiscalizacao_atos')
      .upsert(atosRows, { onConflict: 'fiscalizacao_id,id' });
    if (atoErr) throw new Error(`Erro ao salvar atos da fiscalização: ${atoErr.message}`);
  }

  notifyLocalSyncChannel('fiscalizacoes');

  return {
    ...record,
    id: safeId,
    scope: WORKSPACE_ID,
    ownerUid: record.ownerUid || uid,
    schemaVersion: 2,
    atualizadoEm: nowISO,
  };
}

export async function deleteFiscalizacaoFromFirestore(
  _uid: string,
  recordId: string
): Promise<void> {
  const client = getDb();
  const safeId = sanitizeDocId(recordId);
  // ON DELETE CASCADE remove automaticamente fiscalizacao_atos
  const { error } = await client.from('fiscalizacoes').delete().eq('id', safeId);
  if (error) throw new Error(`Erro ao excluir fiscalização: ${error.message}`);
  notifyLocalSyncChannel('fiscalizacoes');
}

export async function clearAllFiscalizacoesInFirestore(_uid: string): Promise<number> {
  const client = getDb();
  const { count } = await client
    .from('fiscalizacoes')
    .select('*', { head: true, count: 'exact' })
    .eq('scope', WORKSPACE_ID);
  const { error } = await client.from('fiscalizacoes').delete().eq('scope', WORKSPACE_ID);
  if (error) throw new Error(`Erro ao limpar fiscalizações: ${error.message}`);
  notifyLocalSyncChannel('fiscalizacoes');
  return count ?? 0;
}

export async function batchImportFiscalizacoesToFirestore(
  uid: string,
  records: FiscalizacaoRecord[],
  replaceExisting: boolean,
  _existingIds: Set<string>,
  onProgress?: (completed: number, total: number) => void
): Promise<number> {
  const client = getDb();
  if (replaceExisting) {
    await clearAllFiscalizacoesInFirestore(uid);
  }

  const nowISO = new Date().toISOString();
  const BATCH = 150;
  let completed = 0;

  for (let i = 0; i < records.length; i += BATCH) {
    const slice = records.slice(i, i + BATCH);
    const dedupMap = new Map<string, Record<string, unknown>>();
    const allAtos: Record<string, unknown>[] = [];

    for (const rec of slice) {
      const safeId = sanitizeDocId(rec.id || `fisc-${String(rec.codigo).padStart(4, '0')}`);
      dedupMap.set(safeId, fiscalizacaoToRow(uid, safeId, rec, nowISO));
      allAtos.push(...buildAtosRows(safeId, Array.isArray(rec.historicoAtos) ? rec.historicoAtos : []));
    }

    const { error } = await client
      .from('fiscalizacoes')
      .upsert(Array.from(dedupMap.values()), { onConflict: 'id' });
    if (error) throw new Error(`Erro ao importar fiscalizações: ${error.message}`);

    if (allAtos.length > 0) {
      await client.from('fiscalizacao_atos').upsert(allAtos, { onConflict: 'fiscalizacao_id,id' });
    }

    completed += slice.length;
    onProgress?.(completed, records.length);
  }

  notifyLocalSyncChannel('fiscalizacoes');
  return records.length;
}
