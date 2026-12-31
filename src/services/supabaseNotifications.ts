import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AuditLog,
  BuildingNotification,
  DgstDossierData,
  DgstResumoData,
  DocumentType,
  ResumoAnualKPI,
} from '../types';
import { getSupabaseClient } from '../lib/supabase';
import {
  buildProcessoSearchTokens,
  extractDgstResumoFromDossier,
  extractDigits,
  extractQuerySearchToken,
  extractYear2014Plus,
  hasHeavyDgstDossier,
  normalizeProcessoString,
} from '../utils/v2Mapping';
import type {
  BravoUserClaims,
  FirestoreCollectionCheck,
  FirestoreDiagnosticReport,
  FiscalYearBucket,
  GlobalSearchResult,
} from './firestoreNotifications';

export const WORKSPACE_ID = 'sst_10gbm';
export const DEFAULT_OPERATOR_UID = 'sst_10gbm_direto';

export type {
  BravoUserClaims,
  FirestoreCollectionCheck,
  FirestoreDiagnosticReport,
  FiscalYearBucket,
  GlobalSearchResult,
};

type Unsubscribe = () => void;

const VALID_DOC_TYPES = new Set<DocumentType>([
  'Notificação',
  'Auto de Infração',
  'Notificação Preventiva',
  'Interdição',
  'TAC',
]);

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

export function sanitizeDocId(rawId: string | undefined | null): string {
  const cleaned = String(rawId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  if (cleaned.length > 0) return cleaned;
  return `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function extractYearFromDateString(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  const isoMatch = s.match(/^(\d{4})-\d{2}-\d{2}/);
  if (isoMatch) return isoMatch[1];
  const brFullMatch = s.match(/^\d{1,2}[\/.-]\d{1,2}[\/.-](\d{4})$/);
  if (brFullMatch) return brFullMatch[1];
  const brShortMatch = s.match(/^\d{1,2}[\/.-]\d{1,2}[\/.-](\d{2})$/);
  if (brShortMatch) return `20${brShortMatch[1]}`;
  return null;
}

export function inferAnoExercicio(
  record: Partial<BuildingNotification>,
  fallbackYear?: string
): string {
  return extractYear2014Plus(record, fallbackYear);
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

function rowToNotification(row: Record<string, any>): BuildingNotification {
  const docType: DocumentType = VALID_DOC_TYPES.has(row.tipo_documento as DocumentType)
    ? (row.tipo_documento as DocumentType)
    : 'Notificação';

  const result: BuildingNotification = {
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid) || DEFAULT_OPERATOR_UID,
    schemaVersion: 2,
    _sourceVersion: 2,
    _hydrated: false,
    anoExercicio: strOrEmpty(row.ano_exercicio),
    numero: Number.isFinite(Number(row.numero)) ? Number(row.numero) : 0,
    processo: strOrEmpty(row.processo),
    processoNormalizado: strOrEmpty(row.processo_normalizado || row.processo),
    codigoDocumento: strOrEmpty(row.codigo_documento) || 'S/N',
    edificacao: strOrEmpty(row.edificacao || row.requerente),
    requerente: strOrEmpty(row.requerente || row.edificacao),
    requerenteCpfCnpj: row.requerente_cpf_cnpj ?? undefined,
    cpfCnpjLimpo: strOrEmpty(row.cpf_cnpj_limpo),
    tipoProcesso: strOrEmpty(row.tipo_processo),
    origem: strOrEmpty(row.origem),
    status: strOrEmpty(row.status) || 'EM ANÁLISE',
    tipoDocumento: docType,
    obm: strOrEmpty(row.obm),
    dataExpedicao: strOrEmpty(row.data_expedicao),
    dataEntrada: strOrEmpty(row.data_entrada || row.data_expedicao),
    dataEntradaISO: row.data_entrada_iso ?? undefined,
    dataValidade: row.data_validade ?? undefined,
    dataTramite: row.data_tramite ?? undefined,
    dataTramiteISO: row.data_tramite_iso ?? undefined,
    oculto: Boolean(row.oculto),
    detalhesSST: row.detalhes_sst && typeof row.detalhes_sst === 'object' ? row.detalhes_sst : {},
    dgstResumo: row.dgst_resumo && typeof row.dgst_resumo === 'object' ? row.dgst_resumo : undefined,
    endereco: row.endereco && typeof row.endereco === 'object' ? row.endereco : {},
    proprietario: row.proprietario && typeof row.proprietario === 'object' ? row.proprietario : {},
    fiscalResponsavel: strOrEmpty(row.fiscal_responsavel),
    matriculaFiscal: strOrEmpty(row.matricula_fiscal),
    processoAdministrativo: strOrEmpty(row.processo_administrativo),
    exigencias: Array.isArray(row.exigencias) ? row.exigencias : [],
    observacoes: strOrEmpty(row.observacoes),
    tokensBusca: Array.isArray(row.tokens_busca) ? row.tokens_busca.map(String) : [],
    temDossieDgst: Boolean(row.tem_dossie_dgst),
    totalHistorico: typeof row.total_historico === 'number' ? row.total_historico : 0,
    historico: [],
    criadoEm: strOrEmpty(row.criado_em || row.created_at),
    atualizadoEm: strOrEmpty(row.atualizado_em || row.updated_at),
  };

  return result;
}

function rowToDossier(row: Record<string, any> | null): DgstDossierData | undefined {
  if (!row) return undefined;
  return {
    ...(row.daem ? { daem: String(row.daem) } : {}),
    ...(row.daem_retificado ? { daemRetificado: String(row.daem_retificado) } : {}),
    ...(row.receita ? { receita: String(row.receita) } : {}),
    ...(row.valor_previsto ? { valorPrevisto: String(row.valor_previsto) } : {}),
    ...(row.finalidade ? { finalidade: String(row.finalidade) } : {}),
    ...(row.credenciado ? { credenciado: String(row.credenciado) } : {}),
    ...(row.numero_credenciado ? { numeroCredenciado: String(row.numero_credenciado) } : {}),
    ...(row.analista_completo ? { analistaCompleto: String(row.analista_completo) } : {}),
    ...(row.vistoriador ? { vistoriador: String(row.vistoriador) } : {}),
    ...(row.data_vistoria ? { dataVistoria: String(row.data_vistoria) } : {}),
    ...(row.tipo_documento_gerado ? { tipoDocumentoGerado: String(row.tipo_documento_gerado) } : {}),
    ...(row.status_portal ? { statusPortal: String(row.status_portal) } : {}),
    ...(row.parecer_texto ? { parecerTexto: String(row.parecer_texto) } : {}),
    ...(row.justificativa_texto ? { justificativaTexto: String(row.justificativa_texto) } : {}),
    ...(row.bilhete_texto ? { bilheteTexto: String(row.bilhete_texto) } : {}),
    historicoPareceres: Array.isArray(row.historico_pareceres) ? row.historico_pareceres : [],
    documentosAnexados: Array.isArray(row.documentos_anexados) ? row.documentos_anexados : [],
    blocosRecebidos: Array.isArray(row.blocos_recebidos) ? row.blocos_recebidos.map(String) : [],
    ...(row.pdf_url ? { pdfUrl: String(row.pdf_url) } : {}),
    ...(row.pdf_titulo ? { pdfTitulo: String(row.pdf_titulo) } : {}),
    ...(row.pdf_texto_resumo ? { pdfTextoResumo: String(row.pdf_texto_resumo) } : {}),
    ...(typeof row.nome_possivelmente_truncado_pdf === 'boolean'
      ? { nomePossivelmenteTruncadoPdf: row.nome_possivelmente_truncado_pdf }
      : {}),
    ...(row.ultima_sincronizacao ? { ultimaSincronizacao: String(row.ultima_sincronizacao) } : {}),
  } as DgstDossierData;
}

function rowToKpi(row: Record<string, any>): ResumoAnualKPI {
  return {
    id: String(row.ano),
    ano: String(row.ano),
    scope: WORKSPACE_ID,
    totalProcessos: Number(row.total_processos) || 0,
    totalFiscalizacoes: Number(row.total_fiscalizacoes) || 0,
    notificacoesAtivas: Number(row.notificacoes_ativas) || 0,
    autosInfracao: Number(row.autos_infracao) || 0,
    vencidos: Number(row.vencidos) || 0,
    encerrados: Number(row.encerrados) || 0,
    ...(typeof row.migrado_v2_count === 'number' ? { migradoV2Count: row.migrado_v2_count } : {}),
    atualizadoEm: strOrEmpty(row.atualizado_em || row.updated_at),
  };
}

function notificationToRow(
  uid: string,
  safeId: string,
  yearId: string,
  record: BuildingNotification,
  nowISO: string,
  meta: { totalHistorico: number; temDossieDgst: boolean; dgstResumo?: DgstResumoData | null }
): Record<string, unknown> {
  const docType = VALID_DOC_TYPES.has(record.tipoDocumento as DocumentType)
    ? record.tipoDocumento
    : 'Notificação';
  const reqCpf = strOrNull(record.requerenteCpfCnpj);
  const procNorm = normalizeProcessoString(record.processoNormalizado || record.processo);
  const tokens = buildProcessoSearchTokens({
    ...record,
    anoExercicio: yearId,
    processoNormalizado: procNorm,
  });

  return {
    id: safeId,
    scope: WORKSPACE_ID,
    owner_uid: strOrEmpty(record.ownerUid) || uid || DEFAULT_OPERATOR_UID,
    schema_version: 2,
    ano_exercicio: yearId,
    numero: Number.isFinite(Number(record.numero)) ? Number(record.numero) : 0,
    processo: strOrEmpty(record.processo),
    processo_normalizado: procNorm || strOrEmpty(record.processo),
    codigo_documento: strOrEmpty(record.codigoDocumento) || 'S/N',
    edificacao: strOrEmpty(record.edificacao || record.requerente),
    requerente: strOrEmpty(record.requerente || record.edificacao),
    requerente_cpf_cnpj: reqCpf,
    cpf_cnpj_limpo: extractDigits(record.cpfCnpjLimpo || reqCpf || record.proprietario?.cpfOuCnpj),
    tipo_processo: strOrEmpty(record.tipoProcesso),
    origem: strOrEmpty(record.origem),
    status: strOrEmpty(record.status) || 'EM ANÁLISE',
    tipo_documento: docType,
    obm: strOrEmpty(record.obm),
    data_expedicao: strOrEmpty(record.dataExpedicao),
    data_entrada: strOrEmpty(record.dataEntrada || record.dataExpedicao),
    data_entrada_iso: toIsoDateOrNull(
      record.dataEntradaISO ||
        record.detalhesSST?.entradaSST ||
        record.dataEntrada ||
        record.dataExpedicao
    ),
    data_validade: strOrNull(record.dataValidade),
    data_tramite: strOrNull(record.dataTramite),
    data_tramite_iso: toIsoDateOrNull(
      record.dataTramiteISO || record.dataTramite || record.dataValidade
    ),
    oculto: Boolean(record.oculto),
    detalhes_sst: record.detalhesSST && typeof record.detalhesSST === 'object' ? record.detalhesSST : {},
    dgst_resumo: meta.dgstResumo ?? null,
    endereco: record.endereco && typeof record.endereco === 'object' ? record.endereco : {},
    proprietario:
      record.proprietario && typeof record.proprietario === 'object' ? record.proprietario : {},
    fiscal_responsavel: strOrEmpty(record.fiscalResponsavel),
    matricula_fiscal: strOrEmpty(record.matriculaFiscal),
    processo_administrativo: strOrEmpty(record.processoAdministrativo),
    exigencias: Array.isArray(record.exigencias) ? record.exigencias : [],
    observacoes: strOrEmpty(record.observacoes),
    tokens_busca: tokens,
    tem_dossie_dgst: meta.temDossieDgst,
    total_historico: Math.max(0, Math.round(meta.totalHistorico)),
    criado_em: strOrEmpty(record.criadoEm) || nowISO,
    atualizado_em: strOrEmpty(record.atualizadoEm) || nowISO,
  };
}

function dossierToRow(processoId: string, dgst: DgstDossierData): Record<string, unknown> {
  return {
    processo_id: processoId,
    scope: WORKSPACE_ID,
    daem: strOrNull(dgst.daem),
    daem_retificado: strOrNull(dgst.daemRetificado),
    receita: strOrNull(dgst.receita),
    valor_previsto: strOrNull(dgst.valorPrevisto),
    finalidade: strOrNull(dgst.finalidade),
    credenciado: strOrNull(dgst.credenciado),
    numero_credenciado: strOrNull(dgst.numeroCredenciado),
    analista_completo: strOrNull(dgst.analistaCompleto),
    vistoriador: strOrNull(dgst.vistoriador),
    data_vistoria: strOrNull(dgst.dataVistoria),
    tipo_documento_gerado: strOrNull(dgst.tipoDocumentoGerado),
    status_portal: strOrNull(dgst.statusPortal),
    parecer_texto: strOrNull(dgst.parecerTexto),
    justificativa_texto: strOrNull(dgst.justificativaTexto),
    bilhete_texto: strOrNull(dgst.bilheteTexto),
    historico_pareceres: Array.isArray(dgst.historicoPareceres) ? dgst.historicoPareceres : [],
    documentos_anexados: Array.isArray(dgst.documentosAnexados) ? dgst.documentosAnexados : [],
    blocos_recebidos: Array.isArray(dgst.blocosRecebidos) ? dgst.blocosRecebidos.map(String) : [],
    pdf_url: strOrNull(dgst.pdfUrl),
    pdf_titulo: strOrNull(dgst.pdfTitulo),
    pdf_texto_resumo: strOrNull(dgst.pdfTextoResumo),
    nome_possivelmente_truncado_pdf:
      typeof dgst.nomePossivelmenteTruncadoPdf === 'boolean'
        ? dgst.nomePossivelmenteTruncadoPdf
        : null,
    ultima_sincronizacao: strOrNull(dgst.ultimaSincronizacao),
  };
}

function buildHistoricoRows(processoId: string, logs: AuditLog[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  return logs.map((h, idx) => {
    let hid = sanitizeDocId(h?.id || `log-${idx + 1}`);
    if (seen.has(hid)) hid = `${hid}_${idx + 1}`;
    seen.add(hid);
    return {
      id: hid,
      processo_id: processoId,
      scope: WORKSPACE_ID,
      data: strOrEmpty(h?.data),
      data_iso: toIsoDateOrNull(h?.data),
      autor: strOrEmpty(h?.autor) || 'Operador',
      acao: strOrEmpty(h?.acao) || 'Registro',
      detalhes: strOrEmpty(h?.detalhes),
      ordem: idx,
    };
  });
}

const PROCESSO_LIST_COLUMNS = [
  'id',
  'scope',
  'owner_uid',
  'schema_version',
  'ano_exercicio',
  'numero',
  'processo',
  'processo_normalizado',
  'codigo_documento',
  'edificacao',
  'requerente',
  'requerente_cpf_cnpj',
  'cpf_cnpj_limpo',
  'tipo_processo',
  'origem',
  'status',
  'tipo_documento',
  'obm',
  'data_expedicao',
  'data_entrada',
  'data_entrada_iso',
  'data_validade',
  'data_tramite',
  'data_tramite_iso',
  'oculto',
  'detalhes_sst',
  'dgst_resumo',
  'endereco',
  'proprietario',
  'fiscal_responsavel',
  'matricula_fiscal',
  'processo_administrativo',
  'exigencias',
  'observacoes',
  'tem_dossie_dgst',
  'total_historico',
  'criado_em',
  'atualizado_em',
].join(',');

function isStatementTimeoutError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  const code = (err as { code?: string })?.code;
  return (
    code === '57014' ||
    msg.includes('statement timeout') ||
    msg.includes('canceling statement')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchAllRowsPaginated<T = Record<string, any>>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  initialPageSize = 500
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  let pageSize = Math.max(100, initialPageSize);
  let consecutiveTimeouts = 0;

  while (true) {
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      if (isStatementTimeoutError(error) && consecutiveTimeouts < 3) {
        consecutiveTimeouts += 1;
        pageSize = Math.max(100, Math.floor(pageSize / 2));
        await sleep(300 * consecutiveTimeouts);
        continue;
      }
      throw new Error(error.message || String(error));
    }
    consecutiveTimeouts = 0;
    const chunk = data || [];
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    from += chunk.length;
  }
  return all;
}

const inFlightYearLoads = new Map<string, Promise<BuildingNotification[]>>();

// Notificações cross-tab imediatas (mesmo navegador) + Supabase Realtime (multi-usuário)
const broadcastChannel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sst_supabase_sync') : null;

export function notifyLocalSyncChannel(topic: string): void {
  try {
    broadcastChannel?.postMessage({ topic, at: Date.now() });
  } catch {
    // ignore
  }
}

export async function ensureUserProfile(
  _user?: unknown,
  _bravoClaims?: BravoUserClaims
): Promise<void> {
  // No-op com Supabase sem login obrigatório
}

export async function ensureWorkspaceRoot(): Promise<void> {
  const client = getDb();
  const { error } = await client.from('workspaces').upsert(
    {
      id: WORKSPACE_ID,
      scope: WORKSPACE_ID,
      nome: 'SST - 10º GBM (Angra dos Reis)',
      unidade: '10º GBM',
      schema_version: 2,
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(`Erro ao validar workspace no Supabase: ${error.message}`);
}

export async function ensureYearBucket(_uid: string, yearId: string): Promise<void> {
  if (!/^\d{4}$/.test(yearId)) return;
  const client = getDb();
  const { data } = await client
    .from('estatisticas_anuais')
    .select('ano')
    .eq('ano', yearId)
    .maybeSingle();
  if (!data) {
    await client.from('estatisticas_anuais').upsert(
      {
        ano: yearId,
        scope: WORKSPACE_ID,
        total_processos: 0,
        total_fiscalizacoes: 0,
        notificacoes_ativas: 0,
        autos_infracao: 0,
        vencidos: 0,
        encerrados: 0,
        atualizado_em: new Date().toISOString(),
      },
      { onConflict: 'ano' }
    );
  }
}

export async function fetchEstatisticasAnuaisOnce(_force?: boolean): Promise<ResumoAnualKPI[]> {
  const client = getDb();
  const { data, error } = await client
    .from('estatisticas_anuais')
    .select('*')
    .eq('scope', WORKSPACE_ID)
    .order('ano', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map(rowToKpi);
}

export function subscribeToEstatisticasAnuais(
  onData: (kpis: ResumoAnualKPI[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let cancelled = false;
  let timer: number | null = null;

  const load = async () => {
    try {
      const kpis = await fetchEstatisticasAnuaisOnce();
      if (!cancelled) onData(kpis);
    } catch (err) {
      if (!cancelled && onError) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    }
  };

  const scheduleLoad = () => {
    if (cancelled) return;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), 250);
  };

  void load();

  const client = getDb();
  const channel = client
    .channel(`sst-kpis-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'estatisticas_anuais' },
      () => scheduleLoad()
    )
    .subscribe();

  const onBroadcast = (ev: MessageEvent) => {
    if (ev.data?.topic === 'estatisticas_anuais' || ev.data?.topic === 'processos') {
      scheduleLoad();
    }
  };
  broadcastChannel?.addEventListener('message', onBroadcast);

  return () => {
    cancelled = true;
    if (timer !== null) window.clearTimeout(timer);
    broadcastChannel?.removeEventListener('message', onBroadcast);
    void client.removeChannel(channel);
  };
}

export async function upsertResumoAnualKPI(kpi: ResumoAnualKPI): Promise<void> {
  if (!/^\d{4}$/.test(kpi.ano)) return;
  const client = getDb();
  const { error } = await client.from('estatisticas_anuais').upsert(
    {
      ano: kpi.ano,
      scope: WORKSPACE_ID,
      total_processos: Math.round(kpi.totalProcessos || 0),
      total_fiscalizacoes: Math.round(kpi.totalFiscalizacoes || 0),
      notificacoes_ativas: Math.round(kpi.notificacoesAtivas || 0),
      autos_infracao: Math.round(kpi.autosInfracao || 0),
      vencidos: Math.round(kpi.vencidos || 0),
      encerrados: Math.round(kpi.encerrados || 0),
      migrado_v2_count:
        typeof kpi.migradoV2Count === 'number' ? Math.round(kpi.migradoV2Count) : null,
      atualizado_em: kpi.atualizadoEm || new Date().toISOString(),
    },
    { onConflict: 'ano' }
  );
  if (error) throw new Error(error.message);
  notifyLocalSyncChannel('estatisticas_anuais');
}

export async function fetchYearBucketsOnce(
  _uid?: string,
  _forceServer?: boolean
): Promise<string[]> {
  const kpis = await fetchEstatisticasAnuaisOnce();
  const years = new Set<string>(kpis.map((k) => k.ano).filter((y) => /^\d{4}$/.test(y)));
  years.add(String(new Date().getFullYear()));
  return Array.from(years).sort((a, b) => b.localeCompare(a));
}

export function subscribeToYearBuckets(
  _uid: string,
  onData: (years: string[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeToEstatisticasAnuais(
    (kpis) => {
      const years = new Set<string>(kpis.map((k) => k.ano).filter((y) => /^\d{4}$/.test(y)));
      years.add(String(new Date().getFullYear()));
      onData(Array.from(years).sort((a, b) => b.localeCompare(a)));
    },
    onError
  );
}

export async function fetchNotificationsForYearOnce(
  _uid: string,
  yearId: string,
  _forceServer?: boolean
): Promise<BuildingNotification[]> {
  if (!/^\d{4}$/.test(yearId)) return [];
  const existing = inFlightYearLoads.get(yearId);
  if (existing) return existing;

  const client = getDb();
  const promise = (async () => {
    try {
      const rows = await fetchAllRowsPaginated(
        (from, to) =>
          client
            .from('processos')
            .select(PROCESSO_LIST_COLUMNS)
            .eq('scope', WORKSPACE_ID)
            .eq('ano_exercicio', yearId)
            .order('numero', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
        400
      );
      return rows.map(rowToNotification);
    } finally {
      inFlightYearLoads.delete(yearId);
    }
  })();

  inFlightYearLoads.set(yearId, promise);
  return promise;
}

export function subscribeToNotificationsForYear(
  uid: string,
  yearId: string,
  onData: (items: BuildingNotification[]) => void,
  onError?: (err: Error) => void,
  onMeta?: (meta: { fromCache: boolean }) => void
): Unsubscribe {
  let cancelled = false;
  let timer: number | null = null;

  const load = async (attempt = 0) => {
    try {
      const items = await fetchNotificationsForYearOnce(uid, yearId);
      if (!cancelled) {
        onMeta?.({ fromCache: false });
        onData(items);
      }
    } catch (err) {
      if (cancelled) return;
      if (isStatementTimeoutError(err) && attempt < 1) {
        await sleep(900);
        if (!cancelled) return load(attempt + 1);
        return;
      }
      if (onError) {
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
    .channel(`sst-processos-${yearId}-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'processos',
        filter: `ano_exercicio=eq.${yearId}`,
      },
      () => scheduleLoad()
    )
    .subscribe();

  const onBroadcast = (ev: MessageEvent) => {
    if (ev.data?.topic === 'processos' || ev.data?.topic === `processos:${yearId}`) {
      scheduleLoad();
    }
  };
  const onFocus = () => scheduleLoad();

  broadcastChannel?.addEventListener('message', onBroadcast);
  window.addEventListener('focus', onFocus);

  return () => {
    cancelled = true;
    if (timer !== null) window.clearTimeout(timer);
    broadcastChannel?.removeEventListener('message', onBroadcast);
    window.removeEventListener('focus', onFocus);
    void client.removeChannel(channel);
  };
}

export async function hydrateProcessoDetails(
  record: BuildingNotification,
  _forceServer?: boolean
): Promise<BuildingNotification> {
  const safeId = sanitizeDocId(record.id);
  const client = getDb();

  const [histRes, dossieRes] = await Promise.all([
    client
      .from('processo_historico')
      .select('*')
      .eq('processo_id', safeId)
      .order('ordem', { ascending: true }),
    client.from('processo_dossie_dgst').select('*').eq('processo_id', safeId).maybeSingle(),
  ]);

  const historico: AuditLog[] = (histRes.data || []).map((h: Record<string, any>) => ({
    id: String(h.id),
    data: strOrEmpty(h.data),
    autor: strOrEmpty(h.autor) || 'Operador',
    acao: strOrEmpty(h.acao) || 'Registro',
    detalhes: strOrEmpty(h.detalhes),
  }));

  const dadosDgst = rowToDossier((dossieRes.data as Record<string, any> | null) ?? null);

  return {
    ...record,
    historico,
    ...(dadosDgst ? { dadosDgst } : {}),
    totalHistorico: historico.length,
    temDossieDgst: Boolean(dadosDgst) || Boolean(record.temDossieDgst),
    _hydrated: true,
    _sourceVersion: 2,
    schemaVersion: 2,
  };
}

export interface DossierClassificationMeta {
  processoId: string;
  finalidade?: string;
  receita?: string;
  tipoDocumentoGerado?: string;
}

/**
 * Carrega em lote apenas finalidade/receita/tipo_documento_gerado da tabela processo_dossie_dgst
 * para exibir e agrupar classificações COSCIP na listagem sem hidratar histórico nem pareceres pesados.
 */
export async function fetchDossierClassificationsForIds(
  processoIds: string[]
): Promise<Map<string, DossierClassificationMeta>> {
  const result = new Map<string, DossierClassificationMeta>();
  const uniqueIds = Array.from(
    new Set(processoIds.map((id) => sanitizeDocId(id)).filter(Boolean))
  );
  if (uniqueIds.length === 0) return result;

  const client = getDb();
  const CHUNK_SIZE = 120;
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const { data, error } = await client
      .from('processo_dossie_dgst')
      .select('processo_id, finalidade, receita, tipo_documento_gerado')
      .in('processo_id', chunk);

    if (error) {
      console.warn('Falha não-bloqueante ao carregar classificações DGST:', error.message);
      continue;
    }

    for (const row of (data || []) as Array<Record<string, any>>) {
      const pid = String(row.processo_id || '');
      if (!pid) continue;
      const finalidade = row.finalidade ? String(row.finalidade).trim() : undefined;
      const receita = row.receita ? String(row.receita).trim() : undefined;
      const tipoDocumentoGerado = row.tipo_documento_gerado
        ? String(row.tipo_documento_gerado).trim()
        : undefined;
      if (finalidade || receita || tipoDocumentoGerado) {
        result.set(pid, {
          processoId: pid,
          ...(finalidade ? { finalidade } : {}),
          ...(receita ? { receita } : {}),
          ...(tipoDocumentoGerado ? { tipoDocumentoGerado } : {}),
        });
      }
    }
  }

  return result;
}

function escapeIlikePattern(val: string): string {
  return val.replace(/[%_\\,()]/g, ' ').trim();
}

export async function searchProcessosGlobal(rawTerm: string): Promise<GlobalSearchResult> {
  const trimmed = rawTerm.trim();
  const token = extractQuerySearchToken(trimmed);
  if ((!token || token.length < 2) && trimmed.length < 2) {
    return { records: [], usedFallbackScan: false };
  }

  const client = getDb();
  const safeTerm = escapeIlikePattern(trimmed);
  const cleanDigits = extractDigits(trimmed);
  const procNorm = escapeIlikePattern(normalizeProcessoString(trimmed));

  const orParts: string[] = [];
  if (safeTerm.length >= 2) {
    orParts.push(`edificacao.ilike.%${safeTerm}%`);
    orParts.push(`requerente.ilike.%${safeTerm}%`);
    orParts.push(`processo.ilike.%${safeTerm}%`);
    orParts.push(`codigo_documento.ilike.%${safeTerm}%`);
    orParts.push(`fiscal_responsavel.ilike.%${safeTerm}%`);
  }
  if (procNorm.length >= 2 && procNorm !== safeTerm) {
    orParts.push(`processo_normalizado.ilike.%${procNorm}%`);
  }
  if (cleanDigits.length >= 3) {
    orParts.push(`cpf_cnpj_limpo.ilike.%${cleanDigits}%`);
  }

  if (orParts.length === 0) {
    return { records: [], usedFallbackScan: false };
  }

  const { data, error } = await client
    .from('processos')
    .select(PROCESSO_LIST_COLUMNS)
    .eq('scope', WORKSPACE_ID)
    .or(orParts.join(','))
    .order('data_entrada_iso', { ascending: false, nullsFirst: false })
    .limit(150);

  if (error) {
    throw new Error(`Erro na busca global no Supabase: ${error.message}`);
  }

  return {
    records: (data || []).map(rowToNotification),
    usedFallbackScan: false,
  };
}

async function syncHistoricoTable(
  client: SupabaseClient<any, 'public', any>,
  processoId: string,
  logs: AuditLog[],
  replaceAll: boolean
): Promise<number> {
  if (replaceAll) {
    await client.from('processo_historico').delete().eq('processo_id', processoId);
  }
  const rows = buildHistoricoRows(processoId, logs);
  if (rows.length > 0) {
    for (let i = 0; i < rows.length; i += 250) {
      const { error } = await client
        .from('processo_historico')
        .upsert(rows.slice(i, i + 250), { onConflict: 'processo_id,id' });
      if (error) throw new Error(`Erro ao salvar histórico: ${error.message}`);
    }
  }
  const { count } = await client
    .from('processo_historico')
    .select('*', { head: true, count: 'exact' })
    .eq('processo_id', processoId);
  return count ?? rows.length;
}

export async function saveNotificationToFirestore(
  uid: string,
  record: BuildingNotification,
  isEditing: boolean,
  selectedYearFallback: string,
  _previousYearId?: string,
  onExistingMerge?: (existing: BuildingNotification) => BuildingNotification
): Promise<BuildingNotification> {
  const client = getDb();
  const safeId = sanitizeDocId(record.id);
  const nowISO = new Date().toISOString();

  let workingRecord = record;

  if (!isEditing && onExistingMerge) {
    const { data: exRow } = await client
      .from('processos')
      .select('*')
      .eq('id', safeId)
      .maybeSingle();
    if (exRow) {
      const hydrated = await hydrateProcessoDetails(rowToNotification(exRow), true);
      workingRecord = onExistingMerge(hydrated);
    }
  }

  const targetYear = inferAnoExercicio(workingRecord, selectedYearFallback);
  const isUnhydratedEdit = workingRecord._hydrated === false;

  let finalTotalHistorico = Math.max(
    0,
    workingRecord.totalHistorico ?? workingRecord.historico?.length ?? 0
  );
  let finalTemDossie =
    Boolean(workingRecord.temDossieDgst) || hasHeavyDgstDossier(workingRecord.dadosDgst);
  let finalDgstResumo: DgstResumoData | null =
    (workingRecord.dadosDgst ? extractDgstResumoFromDossier(workingRecord.dadosDgst) : undefined) ??
    workingRecord.dgstResumo ??
    null;

  if (isUnhydratedEdit) {
    const { data: exMeta } = await client
      .from('processos')
      .select('total_historico, tem_dossie_dgst, dgst_resumo')
      .eq('id', safeId)
      .maybeSingle();
    if (exMeta) {
      if (typeof exMeta.total_historico === 'number') {
        finalTotalHistorico = Math.max(
          exMeta.total_historico,
          workingRecord.historico?.length || 0
        );
      }
      if (exMeta.tem_dossie_dgst === true) finalTemDossie = true;
      if (!finalDgstResumo && exMeta.dgst_resumo) {
        finalDgstResumo = exMeta.dgst_resumo as DgstResumoData;
      }
    }
  }

  const row = notificationToRow(uid, safeId, targetYear, workingRecord, nowISO, {
    totalHistorico: finalTotalHistorico,
    temDossieDgst: finalTemDossie,
    dgstResumo: finalDgstResumo,
  });

  const { error: upsertErr } = await client.from('processos').upsert(row, { onConflict: 'id' });
  if (upsertErr) throw new Error(`Erro ao salvar processo no Supabase: ${upsertErr.message}`);

  if (!isUnhydratedEdit) {
    finalTotalHistorico = await syncHistoricoTable(
      client,
      safeId,
      workingRecord.historico || [],
      true
    );
    if (hasHeavyDgstDossier(workingRecord.dadosDgst) && workingRecord.dadosDgst) {
      const { error: dErr } = await client
        .from('processo_dossie_dgst')
        .upsert(dossierToRow(safeId, workingRecord.dadosDgst), { onConflict: 'processo_id' });
      if (dErr) throw new Error(`Erro ao salvar dossiê DGST: ${dErr.message}`);
      finalTemDossie = true;
    }
    await client
      .from('processos')
      .update({ total_historico: finalTotalHistorico, tem_dossie_dgst: finalTemDossie })
      .eq('id', safeId);
  } else {
    if (Array.isArray(workingRecord.historico) && workingRecord.historico.length > 0) {
      finalTotalHistorico = await syncHistoricoTable(
        client,
        safeId,
        workingRecord.historico,
        false
      );
      await client
        .from('processos')
        .update({ total_historico: finalTotalHistorico })
        .eq('id', safeId);
    }
    if (hasHeavyDgstDossier(workingRecord.dadosDgst) && workingRecord.dadosDgst) {
      const { data: exDgstRow } = await client
        .from('processo_dossie_dgst')
        .select('*')
        .eq('processo_id', safeId)
        .maybeSingle();
      const exDgst = rowToDossier((exDgstRow as Record<string, any> | null) ?? null);
      const merged: DgstDossierData = exDgst
        ? { ...exDgst, ...workingRecord.dadosDgst }
        : workingRecord.dadosDgst;
      const { error: dErr } = await client
        .from('processo_dossie_dgst')
        .upsert(dossierToRow(safeId, merged), { onConflict: 'processo_id' });
      if (dErr) throw new Error(`Erro ao atualizar dossiê DGST: ${dErr.message}`);
      finalTemDossie = true;
      await client.from('processos').update({ tem_dossie_dgst: true }).eq('id', safeId);
    }
  }

  void ensureYearBucket(uid, targetYear).catch(() => undefined);
  notifyLocalSyncChannel(`processos:${targetYear}`);
  notifyLocalSyncChannel('processos');

  return {
    ...workingRecord,
    id: safeId,
    scope: WORKSPACE_ID,
    ownerUid: workingRecord.ownerUid || uid,
    anoExercicio: targetYear,
    schemaVersion: 2,
    totalHistorico: finalTotalHistorico,
    temDossieDgst: finalTemDossie,
    ...(finalDgstResumo ? { dgstResumo: finalDgstResumo } : {}),
    _sourceVersion: 2,
    atualizadoEm: strOrEmpty(workingRecord.atualizadoEm) || nowISO,
  };
}

export async function updateHistoricoAndDetailsInFirestore(
  uid: string,
  record: BuildingNotification,
  newHistorico: AuditLog[],
  fallbackYear: string
): Promise<void> {
  const client = getDb();
  const safeId = sanitizeDocId(record.id);
  const yearId = inferAnoExercicio(record, fallbackYear);
  const nowISO = new Date().toISOString();

  let finalLogs = newHistorico;
  if (record._hydrated === false) {
    const hydrated = await hydrateProcessoDetails(record, true);
    const existingIds = new Set(hydrated.historico.map((h) => h.id));
    const newOnes = newHistorico.filter((h) => !existingIds.has(h.id));
    finalLogs = [...newOnes, ...hydrated.historico];
  }

  const { data: exists } = await client
    .from('processos')
    .select('id')
    .eq('id', safeId)
    .maybeSingle();

  if (!exists) {
    await saveNotificationToFirestore(
      uid,
      { ...record, historico: finalLogs, atualizadoEm: nowISO, _hydrated: true },
      false,
      yearId
    );
    return;
  }

  const totalHistorico = await syncHistoricoTable(client, safeId, finalLogs, true);
  const { error } = await client
    .from('processos')
    .update({
      detalhes_sst: record.detalhesSST || {},
      total_historico: totalHistorico,
      atualizado_em: nowISO,
    })
    .eq('id', safeId);
  if (error) throw new Error(`Erro ao atualizar histórico no Supabase: ${error.message}`);

  notifyLocalSyncChannel(`processos:${yearId}`);
  notifyLocalSyncChannel('processos');
}

export async function deleteNotificationFromFirestore(
  _uid: string,
  record: BuildingNotification,
  fallbackYear: string
): Promise<void> {
  const client = getDb();
  const safeId = sanitizeDocId(record.id);
  const yearId = inferAnoExercicio(record, fallbackYear);
  // FK ON DELETE CASCADE remove automaticamente processo_historico e processo_dossie_dgst
  const { error } = await client.from('processos').delete().eq('id', safeId);
  if (error) throw new Error(`Erro ao excluir processo no Supabase: ${error.message}`);
  notifyLocalSyncChannel(`processos:${yearId}`);
  notifyLocalSyncChannel('processos');
}

export async function clearYearNotificationsInFirestore(
  _uid: string,
  yearsToClear: string[]
): Promise<number> {
  const client = getDb();
  let totalDeleted = 0;
  for (const yearId of yearsToClear) {
    if (!/^\d{4}$/.test(yearId)) continue;
    const { count } = await client
      .from('processos')
      .select('*', { head: true, count: 'exact' })
      .eq('scope', WORKSPACE_ID)
      .eq('ano_exercicio', yearId);
    const { error } = await client
      .from('processos')
      .delete()
      .eq('scope', WORKSPACE_ID)
      .eq('ano_exercicio', yearId);
    if (error) throw new Error(`Erro ao limpar exercício ${yearId}: ${error.message}`);
    totalDeleted += count ?? 0;
    notifyLocalSyncChannel(`processos:${yearId}`);
  }
  notifyLocalSyncChannel('processos');
  return totalDeleted;
}

export async function batchImportNotificationsToFirestore(
  uid: string,
  items: BuildingNotification[],
  replaceExisting: boolean,
  targetYearScope: string,
  _existingRecords: BuildingNotification[]
): Promise<{ importedCount: number; yearsTouched: string[] }> {
  const fallbackYear = /^\d{4}$/.test(targetYearScope)
    ? targetYearScope
    : String(new Date().getFullYear());

  const yearsSet = new Set<string>();
  for (const item of items) {
    yearsSet.add(inferAnoExercicio(item, fallbackYear));
  }
  const yearsTouched = Array.from(yearsSet).sort();

  if (replaceExisting && yearsTouched.length > 0) {
    await clearYearNotificationsInFirestore(uid, yearsTouched);
  }

  for (const item of items) {
    const yearId = inferAnoExercicio(item, fallbackYear);
    await saveNotificationToFirestore(
      uid,
      { ...item, anoExercicio: yearId },
      false,
      yearId
    );
  }

  return { importedCount: items.length, yearsTouched };
}

export async function syncDgstCorrelationToFirestore(
  uid: string,
  updates: BuildingNotification[],
  creates: BuildingNotification[],
  targetYearScope: string,
  onProgress?: (completed: number, total: number) => void
): Promise<{ updatedCount: number; createdCount: number; yearsTouched: string[] }> {
  const fallbackYear = /^\d{4}$/.test(targetYearScope)
    ? targetYearScope
    : String(new Date().getFullYear());

  const yearsSet = new Set<string>();
  for (const item of [...updates, ...creates]) {
    yearsSet.add(inferAnoExercicio(item, fallbackYear));
  }
  const yearsTouched = Array.from(yearsSet).sort();

  const total = updates.length + creates.length;
  let completed = 0;
  const CONCURRENCY = 5;
  const tasks: Array<() => Promise<void>> = [];

  for (const record of updates) {
    const safeId = sanitizeDocId(record.id);
    const yearId = inferAnoExercicio(record, fallbackYear);
    tasks.push(async () => {
      await saveNotificationToFirestore(
        uid,
        { ...record, id: safeId, anoExercicio: yearId },
        true,
        yearId,
        yearId
      );
      completed += 1;
      onProgress?.(completed, total);
    });
  }

  const usedNewIds = new Set<string>();
  for (const record of creates) {
    const yearId = inferAnoExercicio(record, fallbackYear);
    let safeId = sanitizeDocId(record.id);
    if (usedNewIds.has(`${yearId}::${safeId}`)) {
      safeId = sanitizeDocId(`${safeId}_${Math.random().toString(36).slice(2, 6)}`);
    }
    usedNewIds.add(`${yearId}::${safeId}`);

    tasks.push(async () => {
      await saveNotificationToFirestore(
        uid,
        { ...record, id: safeId, anoExercicio: yearId },
        false,
        yearId
      );
      completed += 1;
      onProgress?.(completed, total);
    });
  }

  for (let i = 0; i < tasks.length; i += CONCURRENCY) {
    await Promise.all(tasks.slice(i, i + CONCURRENCY).map((run) => run()));
  }

  notifyLocalSyncChannel('processos');

  return {
    updatedCount: updates.length,
    createdCount: creates.length,
    yearsTouched,
  };
}

export async function runFirestoreDiagnostic(
  uid: string,
  _isAdmin: boolean
): Promise<FirestoreDiagnosticReport> {
  const client = getDb();
  const tableSpecs: Array<{ label: string; table: string }> = [
    { label: 'Workspace (Supabase)', table: 'workspaces' },
    { label: 'Processos', table: 'processos' },
    { label: 'Histórico de Processos', table: 'processo_historico' },
    { label: 'Dossiês DGST', table: 'processo_dossie_dgst' },
    { label: 'Fiscalizações', table: 'fiscalizacoes' },
    { label: 'Atos de Fiscalização', table: 'fiscalizacao_atos' },
    { label: 'Minutas (Andamento + Vistoria)', table: 'minutas' },
    { label: 'Modelos (Texto + FUNESBOM)', table: 'modelos' },
    { label: 'Estatísticas Anuais (KPIs)', table: 'estatisticas_anuais' },
  ];

  const checks: FirestoreCollectionCheck[] = await Promise.all(
    tableSpecs.map(async (spec) => {
      const { count, error } = await client
        .from(spec.table)
        .select('*', { head: true, count: 'exact' });
      return {
        label: spec.label,
        path: `public.${spec.table}`,
        count: count ?? 0,
        ...(error ? { error: error.message } : {}),
      };
    })
  );

  const kpis = await fetchEstatisticasAnuaisOnce().catch(() => []);
  return {
    checkedAt: new Date().toISOString(),
    uid,
    userDocExists: true,
    yearsFound: kpis.map((k) => k.ano).sort((a, b) => b.localeCompare(a)),
    checks,
    bravoRg54444Exists: null,
  };
}

export async function buildFullBackupPayloadFromSupabase(params: {
  uid: string;
  email: string;
  projectId: string;
  databaseId: string;
}) {
  const client = getDb();

  const [procRows, histRows, dossieRows, fiscRows, minRows, modRows, kpis] = await Promise.all([
    fetchAllRowsPaginated((from, to) =>
      client.from('processos').select('*').eq('scope', WORKSPACE_ID).order('id').range(from, to)
    ),
    fetchAllRowsPaginated((from, to) =>
      client
        .from('processo_historico')
        .select('*')
        .eq('scope', WORKSPACE_ID)
        .order('processo_id')
        .order('ordem')
        .range(from, to)
    ),
    fetchAllRowsPaginated((from, to) =>
      client
        .from('processo_dossie_dgst')
        .select('*')
        .eq('scope', WORKSPACE_ID)
        .order('processo_id')
        .range(from, to)
    ),
    fetchAllRowsPaginated((from, to) =>
      client
        .from('fiscalizacoes')
        .select('*')
        .eq('scope', WORKSPACE_ID)
        .order('codigo')
        .range(from, to)
    ),
    fetchAllRowsPaginated((from, to) =>
      client.from('minutas').select('*').eq('scope', WORKSPACE_ID).order('id').range(from, to)
    ),
    fetchAllRowsPaginated((from, to) =>
      client.from('modelos').select('*').eq('scope', WORKSPACE_ID).order('ordem').range(from, to)
    ),
    fetchEstatisticasAnuaisOnce().catch(() => [] as ResumoAnualKPI[]),
  ]);

  const histByProc = new Map<string, AuditLog[]>();
  for (const h of histRows) {
    const pid = String(h.processo_id);
    const list = histByProc.get(pid) || [];
    list.push({
      id: String(h.id),
      data: strOrEmpty(h.data),
      autor: strOrEmpty(h.autor) || 'Operador',
      acao: strOrEmpty(h.acao) || 'Registro',
      detalhes: strOrEmpty(h.detalhes),
    });
    histByProc.set(pid, list);
  }

  const dossieByProc = new Map<string, DgstDossierData>();
  for (const d of dossieRows) {
    const parsed = rowToDossier(d);
    if (parsed) dossieByProc.set(String(d.processo_id), parsed);
  }

  const processosV2: BuildingNotification[] = procRows.map((row) => {
    const base = rowToNotification(row);
    const historico = histByProc.get(base.id) || [];
    const dadosDgst = dossieByProc.get(base.id);
    return {
      ...base,
      historico,
      ...(dadosDgst ? { dadosDgst } : {}),
      totalHistorico: historico.length,
      temDossieDgst: Boolean(dadosDgst) || Boolean(base.temDossieDgst),
      _hydrated: true,
    };
  });

  const fiscalizacoes = fiscRows.map((row) => ({
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    schemaVersion: 2,
    codigo: Number(row.codigo) || 0,
    edificacao: strOrEmpty(row.edificacao),
    documentoCpfCnpj: strOrEmpty(row.documento_cpf_cnpj),
    cpfCnpjLimpo: strOrEmpty(row.cpf_cnpj_limpo),
    enderecoCompleto: strOrEmpty(row.endereco_completo),
    municipio: strOrEmpty(row.municipio) || 'Não Informado',
    processoVinculado: strOrEmpty(row.processo_vinculado),
    status: strOrEmpty(row.status) || 'Notificação',
    dataExpedicao: strOrEmpty(row.data_expedicao),
    dataExpedicaoISO: row.data_expedicao_iso ?? undefined,
    dataValidade: strOrEmpty(row.data_validade),
    dataValidadeISO: row.data_validade_iso ?? undefined,
    anoExpedicao: strOrEmpty(row.ano_expedicao),
    rgFiscal: strOrEmpty(row.rg_fiscal),
    fiscalResponsavel: strOrEmpty(row.fiscal_responsavel),
    orgaoPrincipal: strOrEmpty(row.orgao_principal),
    ultimoNumeroAto: strOrEmpty(row.ultimo_numero_ato),
    historicoAtos: Array.isArray(row.historico_atos) ? row.historico_atos : [],
    historicoTexto: strOrEmpty(row.historico_texto),
    redacao: strOrEmpty(row.redacao),
    observacoes: strOrEmpty(row.observacoes),
    tokensBusca: Array.isArray(row.tokens_busca) ? row.tokens_busca : [],
    criadoEm: strOrEmpty(row.criado_em),
    atualizadoEm: strOrEmpty(row.atualizado_em),
  }));

  const minutasV2 = minRows.map((row) => ({
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    tipoMinuta: row.tipo_minuta === 'VISTORIA' ? 'VISTORIA' : 'ANDAMENTO',
    autorNome: strOrEmpty(row.autor_nome),
    processoId: strOrEmpty(row.processo_id),
    processoNumero: strOrEmpty(row.processo_numero),
    anoExercicio: strOrEmpty(row.ano_exercicio),
    edificacao: strOrEmpty(row.edificacao),
    tipoAcao: strOrEmpty(row.tipo_acao),
    instrucao: strOrEmpty(row.instrucao),
    statusExecucao: row.status_execucao === 'PRONTO' ? 'PRONTO' : 'PENDENTE',
    concluidoPor: strOrEmpty(row.concluido_por),
    concluidoPorUid: strOrEmpty(row.concluido_por_uid),
    concluidoEm: strOrEmpty(row.concluido_em),
    observacaoEquipe: strOrEmpty(row.observacao_equipe),
    arquivado: Boolean(row.arquivado),
    ordem: Number(row.ordem) || 0,
    schemaVersion: 2,
    criadoEm: strOrEmpty(row.criado_em),
    atualizadoEm: strOrEmpty(row.atualizado_em),
  }));

  const modelosV2 = modRows.map((row) => ({
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    origemModulo: row.origem_modulo === 'FUNESBOM' ? 'FUNESBOM' : 'DGST_TEXTO',
    titulo: strOrEmpty(row.titulo),
    subtitulo: strOrEmpty(row.subtitulo),
    categoria: strOrEmpty(row.categoria),
    instrucaoImportante: strOrEmpty(row.instrucao_importante),
    conteudo: strOrEmpty(row.conteudo),
    pdfPath: row.pdf_path ?? '',
    pdfFileName: row.pdf_file_name ?? '',
    isPadrao: Boolean(row.is_padrao),
    ordem: Number(row.ordem) || 100,
    schemaVersion: 2,
    criadoEm: strOrEmpty(row.criado_em),
    atualizadoEm: strOrEmpty(row.atualizado_em),
  }));

  return {
    exportadoEm: new Date().toISOString(),
    schemaBackup: 'V2+V1' as const,
    workspace: WORKSPACE_ID,
    projetoFirebase: params.projectId,
    databaseId: 'supabase-postgresql',
    operadorEmail: params.email,
    operadorUid: params.uid,
    estatisticasAnuais: kpis,
    processosV2,
    processosV1LegadoPorAno: {} as Record<string, BuildingNotification[]>,
    fiscalizacoes,
    minutasV2,
    minutasV1Legado: { andamento: [], vistoria: [] },
    modelosV2,
    modelosV1Legado: { textTemplates: [], funesbomTemplates: [] },
  };
}

