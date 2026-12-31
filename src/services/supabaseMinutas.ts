import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MinutaAcaoTipo,
  MinutaAndamentoItem,
  MinutaStatusExecucao,
  MinutaVistoriaAcaoTipo,
  MinutaVistoriaItem,
} from '../types/minuta';
import { getSupabaseClient } from '../lib/supabase';
import {
  BravoUserClaims,
  notifyLocalSyncChannel,
  sanitizeDocId,
  WORKSPACE_ID,
} from './supabaseNotifications';

type Unsubscribe = () => void;

const VALID_ANDAMENTO_ACOES: MinutaAcaoTipo[] = ['BILHETE', 'OK', 'VERIFIQUE'];
const VALID_VISTORIA_ACOES: MinutaVistoriaAcaoTipo[] = [
  'VISTORIAR',
  'NOTIFICAR',
  'VISTORIAR_NOTIFICAR',
];
const VALID_STATUS: MinutaStatusExecucao[] = ['PENDENTE', 'PRONTO'];

function getDb(): SupabaseClient<any, 'public', any> {
  return getSupabaseClient() as SupabaseClient<any, 'public', any>;
}

function strOrEmpty(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

function clamp(v: unknown, max: number): string {
  return strOrEmpty(v).slice(0, max);
}

function sortItems<T extends { arquivado: boolean; statusExecucao: MinutaStatusExecucao; ordem: number; criadoEm: string }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    if (a.arquivado !== b.arquivado) return a.arquivado ? 1 : -1;
    if (a.statusExecucao !== b.statusExecucao) {
      return a.statusExecucao === 'PENDENTE' ? -1 : 1;
    }
    if (b.ordem !== a.ordem) return b.ordem - a.ordem;
    return b.criadoEm.localeCompare(a.criadoEm);
  });
}

function rowToMinutaAndamento(row: Record<string, any>): MinutaAndamentoItem {
  const tipoAcao: MinutaAcaoTipo = VALID_ANDAMENTO_ACOES.includes(row.tipo_acao)
    ? (row.tipo_acao as MinutaAcaoTipo)
    : 'BILHETE';
  const statusExecucao: MinutaStatusExecucao = VALID_STATUS.includes(row.status_execucao)
    ? (row.status_execucao as MinutaStatusExecucao)
    : 'PENDENTE';

  return {
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    tipoMinuta: 'ANDAMENTO',
    autorNome: strOrEmpty(row.autor_nome) || 'Diretor de Análise',
    processoId: strOrEmpty(row.processo_id),
    processoNumero: strOrEmpty(row.processo_numero),
    anoExercicio: strOrEmpty(row.ano_exercicio),
    edificacao: strOrEmpty(row.edificacao),
    tipoAcao,
    instrucao: strOrEmpty(row.instrucao),
    statusExecucao,
    concluidoPor: strOrEmpty(row.concluido_por),
    concluidoPorUid: strOrEmpty(row.concluido_por_uid),
    concluidoEm: strOrEmpty(row.concluido_em),
    observacaoEquipe: strOrEmpty(row.observacao_equipe),
    arquivado: Boolean(row.arquivado),
    ordem: Number.isFinite(Number(row.ordem)) ? Number(row.ordem) : 0,
    schemaVersion: 2,
    _sourceVersion: 2,
    criadoEm: strOrEmpty(row.criado_em || row.created_at),
    atualizadoEm: strOrEmpty(row.atualizado_em || row.updated_at),
  };
}

function rowToMinutaVistoria(row: Record<string, any>): MinutaVistoriaItem {
  const tipoAcao: MinutaVistoriaAcaoTipo = VALID_VISTORIA_ACOES.includes(row.tipo_acao)
    ? (row.tipo_acao as MinutaVistoriaAcaoTipo)
    : 'VISTORIAR';
  const statusExecucao: MinutaStatusExecucao = VALID_STATUS.includes(row.status_execucao)
    ? (row.status_execucao as MinutaStatusExecucao)
    : 'PENDENTE';

  return {
    id: String(row.id),
    scope: WORKSPACE_ID,
    ownerUid: strOrEmpty(row.owner_uid),
    tipoMinuta: 'VISTORIA',
    autorNome: strOrEmpty(row.autor_nome) || 'Diretor de Análise',
    processoId: strOrEmpty(row.processo_id),
    processoNumero: strOrEmpty(row.processo_numero),
    anoExercicio: strOrEmpty(row.ano_exercicio),
    edificacao: strOrEmpty(row.edificacao),
    tipoAcao,
    instrucao: strOrEmpty(row.instrucao),
    statusExecucao,
    concluidoPor: strOrEmpty(row.concluido_por),
    concluidoPorUid: strOrEmpty(row.concluido_por_uid),
    concluidoEm: strOrEmpty(row.concluido_em),
    observacaoEquipe: strOrEmpty(row.observacao_equipe),
    arquivado: Boolean(row.arquivado),
    ordem: Number.isFinite(Number(row.ordem)) ? Number(row.ordem) : 0,
    schemaVersion: 2,
    _sourceVersion: 2,
    criadoEm: strOrEmpty(row.criado_em || row.created_at),
    atualizadoEm: strOrEmpty(row.atualizado_em || row.updated_at),
  };
}

function subscribeMinutasByTipo<T>(
  tipo: 'ANDAMENTO' | 'VISTORIA',
  mapper: (row: Record<string, any>) => T,
  sorter: (items: T[]) => T[],
  onData: (items: T[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  let cancelled = false;
  let timer: number | null = null;

  const load = async () => {
    try {
      const client = getDb();
      const { data, error } = await client
        .from('minutas')
        .select('*')
        .eq('scope', WORKSPACE_ID)
        .eq('tipo_minuta', tipo);
      if (error) throw new Error(error.message);
      if (!cancelled) onData(sorter((data || []).map(mapper)));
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
    .channel(`sst-minutas-${tipo}-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'minutas', filter: `tipo_minuta=eq.${tipo}` },
      () => scheduleLoad()
    )
    .subscribe();

  const bc =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sst_supabase_sync') : null;
  const onBroadcast = (ev: MessageEvent) => {
    if (ev.data?.topic === 'minutas') scheduleLoad();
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

export async function checkIsDiretorAnalise(
  _uid: string,
  _email?: string | null,
  _emailVerified?: boolean,
  bravoClaims?: BravoUserClaims
): Promise<boolean> {
  if (bravoClaims?.isAdmin !== undefined) return Boolean(bravoClaims.isAdmin);
  return true;
}

// ── Minutas de Andamento ─────────────────────────────────────────────────────

export interface CreateMinutaInput {
  processoId?: string;
  processoNumero: string;
  anoExercicio?: string;
  edificacao?: string;
  tipoAcao: MinutaAcaoTipo;
  instrucao: string;
}

export function subscribeToMinutasAndamento(
  onData: (items: MinutaAndamentoItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeMinutasByTipo('ANDAMENTO', rowToMinutaAndamento, sortItems, onData, onError);
}

export async function createMinutaAndamento(
  uid: string,
  autorNome: string,
  input: CreateMinutaInput
): Promise<MinutaAndamentoItem> {
  const client = getDb();
  const safeId = sanitizeDocId(`minuta-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const nowISO = new Date().toISOString();
  const processoNumero = clamp(input.processoNumero.trim(), 64);
  if (!processoNumero) {
    throw new Error('Informe o número do processo para registrar na Minuta de Andamento.');
  }
  const tipoAcao: MinutaAcaoTipo = VALID_ANDAMENTO_ACOES.includes(input.tipoAcao)
    ? input.tipoAcao
    : 'BILHETE';
  const instrucao = clamp(input.instrucao.trim(), 4000);
  if ((tipoAcao === 'BILHETE' || tipoAcao === 'VERIFIQUE') && !instrucao) {
    throw new Error('Informe a instrução para este tipo de minuta.');
  }

  const row = {
    id: safeId,
    scope: WORKSPACE_ID,
    owner_uid: clamp(uid, 128),
    tipo_minuta: 'ANDAMENTO',
    autor_nome: clamp(autorNome.trim() || 'Diretor de Análise', 160),
    processo_id: clamp((input.processoId || '').trim(), 128),
    processo_numero: processoNumero,
    ano_exercicio: clamp((input.anoExercicio || '').trim(), 4),
    edificacao: clamp((input.edificacao || '').trim(), 300),
    tipo_acao: tipoAcao,
    instrucao,
    status_execucao: 'PENDENTE',
    concluido_por: '',
    concluido_por_uid: '',
    concluido_em: '',
    observacao_equipe: '',
    arquivado: false,
    ordem: Date.now(),
    schema_version: 2,
    criado_em: nowISO,
    atualizado_em: nowISO,
  };

  const { error } = await client.from('minutas').insert(row);
  if (error) throw new Error(`Erro ao criar minuta: ${error.message}`);
  notifyLocalSyncChannel('minutas');
  return rowToMinutaAndamento(row);
}

export async function updateMinutaDiretriz(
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
): Promise<void> {
  const client = getDb();
  const nextProcessoNumero = clamp(
    (patch.processoNumero !== undefined ? patch.processoNumero : item.processoNumero).trim(),
    64
  );
  if (!nextProcessoNumero) throw new Error('O número do processo não pode ficar em branco.');
  const nowISO = new Date().toISOString();

  const { error } = await client
    .from('minutas')
    .update({
      processo_id: clamp((patch.processoId ?? item.processoId).trim(), 128),
      processo_numero: nextProcessoNumero,
      ano_exercicio: clamp((patch.anoExercicio ?? item.anoExercicio).trim(), 4),
      edificacao: clamp((patch.edificacao ?? item.edificacao).trim(), 300),
      tipo_acao:
        patch.tipoAcao && VALID_ANDAMENTO_ACOES.includes(patch.tipoAcao)
          ? patch.tipoAcao
          : item.tipoAcao,
      instrucao: clamp((patch.instrucao ?? item.instrucao).trim(), 4000),
      arquivado: patch.arquivado !== undefined ? Boolean(patch.arquivado) : item.arquivado,
      observacao_equipe: clamp((patch.observacaoEquipe ?? item.observacaoEquipe).trim(), 1000),
      atualizado_em: nowISO,
    })
    .eq('id', sanitizeDocId(item.id));
  if (error) throw new Error(`Erro ao atualizar minuta: ${error.message}`);
  notifyLocalSyncChannel('minutas');
}

export async function updateMinutaExecucaoEquipe(
  item: MinutaAndamentoItem,
  params: {
    statusExecucao: MinutaStatusExecucao;
    actorName: string;
    actorUid: string;
    observacaoEquipe?: string;
  }
): Promise<void> {
  const client = getDb();
  const nowISO = new Date().toISOString();
  const isPronto = params.statusExecucao === 'PRONTO';

  const { error } = await client
    .from('minutas')
    .update({
      status_execucao: isPronto ? 'PRONTO' : 'PENDENTE',
      concluido_por: isPronto ? clamp(params.actorName.trim() || 'Equipe SST', 160) : '',
      concluido_por_uid: isPronto ? clamp(params.actorUid, 128) : '',
      concluido_em: isPronto ? nowISO : '',
      observacao_equipe: clamp((params.observacaoEquipe ?? item.observacaoEquipe).trim(), 1000),
      atualizado_em: nowISO,
    })
    .eq('id', sanitizeDocId(item.id));
  if (error) throw new Error(`Erro ao atualizar execução da minuta: ${error.message}`);
  notifyLocalSyncChannel('minutas');
}

export async function archiveCompletedMinutas(items: MinutaAndamentoItem[]): Promise<number> {
  const targets = items.filter((item) => !item.arquivado && item.statusExecucao === 'PRONTO');
  if (targets.length === 0) return 0;
  const client = getDb();
  const { error } = await client
    .from('minutas')
    .update({ arquivado: true, atualizado_em: new Date().toISOString() })
    .in(
      'id',
      targets.map((t) => sanitizeDocId(t.id))
    );
  if (error) throw new Error(`Erro ao arquivar minutas: ${error.message}`);
  notifyLocalSyncChannel('minutas');
  return targets.length;
}

export async function deleteMinutaAndamento(minutaId: string): Promise<void> {
  const client = getDb();
  const { error } = await client.from('minutas').delete().eq('id', sanitizeDocId(minutaId));
  if (error) throw new Error(`Erro ao excluir minuta: ${error.message}`);
  notifyLocalSyncChannel('minutas');
}

// ── Minutas de Vistoria ──────────────────────────────────────────────────────

export interface CreateMinutaVistoriaInput {
  processoId?: string;
  processoNumero: string;
  anoExercicio?: string;
  edificacao?: string;
  tipoAcao: MinutaVistoriaAcaoTipo;
  instrucao: string;
}

export function subscribeToMinutasVistoria(
  onData: (items: MinutaVistoriaItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeMinutasByTipo('VISTORIA', rowToMinutaVistoria, sortItems, onData, onError);
}

export async function createMinutaVistoria(
  uid: string,
  autorNome: string,
  input: CreateMinutaVistoriaInput
): Promise<MinutaVistoriaItem> {
  const client = getDb();
  const safeId = sanitizeDocId(`vistoria-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const nowISO = new Date().toISOString();
  const rawProcNum = (input.processoNumero || '').trim();
  const rawEdif = (input.edificacao || '').trim();
  if (!rawProcNum && !rawEdif) {
    throw new Error('Informe o número do processo ou um termo/edificação para registrar.');
  }
  const tipoAcao: MinutaVistoriaAcaoTipo = VALID_VISTORIA_ACOES.includes(input.tipoAcao)
    ? input.tipoAcao
    : 'VISTORIAR';

  const row = {
    id: safeId,
    scope: WORKSPACE_ID,
    owner_uid: clamp(uid, 128),
    tipo_minuta: 'VISTORIA',
    autor_nome: clamp(autorNome.trim() || 'Diretor de Análise', 160),
    processo_id: clamp((input.processoId || '').trim(), 128),
    processo_numero: clamp(rawProcNum || 'SEM PROCESSO', 64),
    ano_exercicio: clamp((input.anoExercicio || '').trim(), 4),
    edificacao: clamp(rawEdif, 300),
    tipo_acao: tipoAcao,
    instrucao: clamp((input.instrucao || '').trim(), 4000),
    status_execucao: 'PENDENTE',
    concluido_por: '',
    concluido_por_uid: '',
    concluido_em: '',
    observacao_equipe: '',
    arquivado: false,
    ordem: Date.now(),
    schema_version: 2,
    criado_em: nowISO,
    atualizado_em: nowISO,
  };

  const { error } = await client.from('minutas').insert(row);
  if (error) throw new Error(`Erro ao criar minuta de vistoria: ${error.message}`);
  notifyLocalSyncChannel('minutas');
  return rowToMinutaVistoria(row);
}

export async function updateMinutaVistoriaDiretriz(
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
): Promise<void> {
  const client = getDb();
  const nextRawProcNum = (patch.processoNumero ?? item.processoNumero).trim();
  const nextEdif = (patch.edificacao ?? item.edificacao).trim();
  if (!nextRawProcNum && !nextEdif) {
    throw new Error('Informe o número do processo ou um termo/edificação.');
  }

  const { error } = await client
    .from('minutas')
    .update({
      processo_id: clamp((patch.processoId ?? item.processoId).trim(), 128),
      processo_numero: clamp(nextRawProcNum || 'SEM PROCESSO', 64),
      ano_exercicio: clamp((patch.anoExercicio ?? item.anoExercicio).trim(), 4),
      edificacao: clamp(nextEdif, 300),
      tipo_acao:
        patch.tipoAcao && VALID_VISTORIA_ACOES.includes(patch.tipoAcao)
          ? patch.tipoAcao
          : item.tipoAcao,
      instrucao: clamp((patch.instrucao ?? item.instrucao).trim(), 4000),
      arquivado: patch.arquivado !== undefined ? Boolean(patch.arquivado) : item.arquivado,
      observacao_equipe: clamp((patch.observacaoEquipe ?? item.observacaoEquipe).trim(), 1000),
      atualizado_em: new Date().toISOString(),
    })
    .eq('id', sanitizeDocId(item.id));
  if (error) throw new Error(`Erro ao atualizar minuta de vistoria: ${error.message}`);
  notifyLocalSyncChannel('minutas');
}

export async function updateMinutaVistoriaExecucaoEquipe(
  item: MinutaVistoriaItem,
  params: {
    statusExecucao: MinutaStatusExecucao;
    actorName: string;
    actorUid: string;
    observacaoEquipe?: string;
  }
): Promise<void> {
  const client = getDb();
  const nowISO = new Date().toISOString();
  const isPronto = params.statusExecucao === 'PRONTO';

  const { error } = await client
    .from('minutas')
    .update({
      status_execucao: isPronto ? 'PRONTO' : 'PENDENTE',
      concluido_por: isPronto ? clamp(params.actorName.trim() || 'Equipe SST', 160) : '',
      concluido_por_uid: isPronto ? clamp(params.actorUid, 128) : '',
      concluido_em: isPronto ? nowISO : '',
      observacao_equipe: clamp((params.observacaoEquipe ?? item.observacaoEquipe).trim(), 1000),
      atualizado_em: nowISO,
    })
    .eq('id', sanitizeDocId(item.id));
  if (error) throw new Error(`Erro ao atualizar execução da vistoria: ${error.message}`);
  notifyLocalSyncChannel('minutas');
}

export async function archiveCompletedMinutasVistoria(
  items: MinutaVistoriaItem[]
): Promise<number> {
  const targets = items.filter((item) => !item.arquivado && item.statusExecucao === 'PRONTO');
  if (targets.length === 0) return 0;
  const client = getDb();
  const { error } = await client
    .from('minutas')
    .update({ arquivado: true, atualizado_em: new Date().toISOString() })
    .in(
      'id',
      targets.map((t) => sanitizeDocId(t.id))
    );
  if (error) throw new Error(`Erro ao arquivar minutas de vistoria: ${error.message}`);
  notifyLocalSyncChannel('minutas');
  return targets.length;
}

export async function deleteMinutaVistoria(minutaId: string): Promise<void> {
  const client = getDb();
  const { error } = await client.from('minutas').delete().eq('id', sanitizeDocId(minutaId));
  if (error) throw new Error(`Erro ao excluir minuta de vistoria: ${error.message}`);
  notifyLocalSyncChannel('minutas');
}
