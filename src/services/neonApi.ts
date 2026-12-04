/**
 * neonApi.ts — Browser-side data layer backed by the Neon (PostgreSQL) server routes.
 *
 * Replaces firestoreNotifications.ts, firestoreFiscalizacoes.ts,
 * firestoreMinutas.ts and firestoreTextTemplates.ts in App.tsx imports.
 *
 * Authentication is still handled by Firebase Auth — only the data storage
 * moves to Neon. Every mutating call sends the uid that the server validates
 * against the row's owner_uid.
 */

import { User } from 'firebase/auth';
import { Unsubscribe } from 'firebase/firestore';
import { BuildingNotification, AuditLog } from '../types';
import { FiscalizacaoRecord } from '../types/fiscalizacao';
import { ProcessTextTemplate } from '../types/textTemplate';
import { MinutaAndamentoItem, MinutaAcaoTipo, MinutaStatusExecucao } from '../types/minuta';

// ─── re-exported types expected by callers ────────────────────────────────────

export interface BravoUserClaims {
  rg?: string;
  name?: string;
  isAdmin?: boolean;
}

export interface FiscalYearBucket {
  year: string;
  ownerUid: string;
  label: string;
}

export interface CreateMinutaInput {
  processoId?: string;
  processoNumero: string;
  anoExercicio?: string;
  edificacao?: string;
  tipoAcao: MinutaAcaoTipo;
  instrucao: string;
}

// ─── pure helpers (no network) ───────────────────────────────────────────────

export function sanitizeDocId(rawId: string | undefined | null): string {
  const cleaned = String(rawId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  if (cleaned.length > 0) return cleaned;
  return `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function extractYearFromDateString(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  const isoMatch = s.match(/^(\d{4})-\d{2}-\d{2}/);
  if (isoMatch) return isoMatch[1];
  const brFullMatch = s.match(/^\d{1,2}[\/.\-]\d{1,2}[\/.\-](\d{4})$/);
  if (brFullMatch) return brFullMatch[1];
  const brShortMatch = s.match(/^\d{1,2}[\/.\-]\d{1,2}[\/.\-](\d{2})$/);
  if (brShortMatch) return `20${brShortMatch[1]}`;
  return null;
}

export function inferAnoExercicio(
  record: Partial<BuildingNotification>,
  fallbackYear?: string
): string {
  if (record.anoExercicio && /^\d{4}$/.test(record.anoExercicio)) {
    return record.anoExercicio;
  }
  const fromDetails = extractYearFromDateString(record.detalhesSST?.entradaSST);
  if (fromDetails) return fromDetails;
  const fromEntrada = extractYearFromDateString(record.dataEntrada);
  if (fromEntrada) return fromEntrada;
  const fromExpedicao = extractYearFromDateString(record.dataExpedicao);
  if (fromExpedicao) return fromExpedicao;
  const fromCreated = extractYearFromDateString(record.criadoEm);
  if (fromCreated) return fromCreated;
  if (fallbackYear && /^\d{4}$/.test(fallbackYear)) return fallbackYear;
  return String(new Date().getFullYear());
}

// ─── fetch helpers ────────────────────────────────────────────────────────────

async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  return res;
}

async function apiGet<T>(url: string): Promise<T> {
  const res = await apiFetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`GET ${url} → ${res.status}: ${text.slice(0, 200)}`);
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`GET ${url} → resposta não-JSON (${ct})`);
  }
  return res.json() as Promise<T>;
}

async function apiPost<T = { ok: boolean }>(url: string, body: unknown): Promise<T> {
  const res = await apiFetch(url, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`POST ${url} → ${res.status}: ${text.slice(0, 200)}`);
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`POST ${url} → resposta não-JSON (${ct})`);
  }
  return res.json() as Promise<T>;
}

async function apiPatch<T = { ok: boolean }>(url: string, body: unknown): Promise<T> {
  const res = await apiFetch(url, { method: 'PATCH', body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`PATCH ${url} → ${res.status}: ${text.slice(0, 200)}`);
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`PATCH ${url} → resposta não-JSON (${ct})`);
  }
  return res.json() as Promise<T>;
}

async function apiDelete(url: string): Promise<void> {
  const res = await apiFetch(url, { method: 'DELETE' });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`DELETE ${url} → ${res.status}: ${text.slice(0, 200)}`);
  }
}

/** Polling-based subscribe. Returns an unsubscribe function. */
function pollingSubscribe<T>(
  buildUrl: () => string,
  onData: (items: T) => void,
  intervalMs = 5000
): Unsubscribe {
  let active = true;
  const poll = async () => {
    if (!active) return;
    try {
      const res = await fetch(buildUrl());
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await res.json();
          onData(data as T);
        }
        // resposta não-JSON (HTML de erro) é ignorada silenciosamente
      }
      // 503 / 404 / outros erros HTTP: ignorar, tentar de novo no próximo ciclo
    } catch {
      // erro de rede: ignorar, tentar de novo
    }
    if (active) setTimeout(poll, intervalMs);
  };
  poll();
  return () => { active = false; };
}

// ─── NOTIFICATIONS ────────────────────────────────────────────────────────────

export function subscribeToYearBuckets(
  uid: string,
  onData: (years: string[]) => void
): Unsubscribe {
  return pollingSubscribe<string[]>(
    () => `/api/dgst/years?uid=${encodeURIComponent(uid)}`,
    onData
  );
}

export function subscribeToNotificationsForYear(
  uid: string,
  yearId: string,
  onData: (records: BuildingNotification[]) => void
): Unsubscribe {
  return pollingSubscribe<BuildingNotification[]>(
    () => `/api/dgst/notifications?uid=${encodeURIComponent(uid)}&year=${encodeURIComponent(yearId)}`,
    onData
  );
}

export async function saveNotificationToFirestore(
  uid: string,
  record: BuildingNotification,
  _isEditing: boolean,
  selectedYearFallback: string,
  _previousYearId?: string
): Promise<BuildingNotification> {
  const targetYear = inferAnoExercicio(record, selectedYearFallback);
  const nowISO = new Date().toISOString();
  await apiPost('/api/dgst/notifications', {
    ownerUid: uid,
    record: { ...record, ownerUid: uid, anoExercicio: targetYear },
  });
  return {
    ...record,
    ownerUid: uid,
    anoExercicio: targetYear,
    atualizadoEm: nowISO,
  };
}

export async function deleteNotificationFromFirestore(
  uid: string,
  record: BuildingNotification,
  fallbackYear: string
): Promise<void> {
  const safeId = sanitizeDocId(record.id);
  await apiDelete(`/api/dgst/notifications/${encodeURIComponent(safeId)}?uid=${encodeURIComponent(uid)}`);
}

export async function updateHistoricoAndDetailsInFirestore(
  uid: string,
  record: BuildingNotification,
  newHistorico: AuditLog[],
  _fallbackYear: string
): Promise<void> {
  const safeId = sanitizeDocId(record.id);
  await apiPatch(`/api/dgst/notifications/${encodeURIComponent(safeId)}`, {
    historico: newHistorico,
    detalhesSST: record.detalhesSST || {},
  });
}

export async function clearYearNotificationsInFirestore(
  uid: string,
  yearsToClear: string[]
): Promise<number> {
  let total = 0;
  for (const year of yearsToClear) {
    if (!/^\d{4}$/.test(year)) continue;
    const res = await apiFetch(
      `/api/dgst/notifications?uid=${encodeURIComponent(uid)}&year=${encodeURIComponent(year)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      const data = await res.json() as { deleted?: number };
      total += data.deleted ?? 0;
    }
  }
  return total;
}

export async function batchImportNotificationsToFirestore(
  uid: string,
  items: BuildingNotification[],
  replaceExisting: boolean,
  targetYearScope: string,
  existingRecords: BuildingNotification[]
): Promise<{ importedCount: number; yearsTouched: string[] }> {
  const fallbackYear = /^\d{4}$/.test(targetYearScope)
    ? targetYearScope
    : String(new Date().getFullYear());
  const result = await apiPost<{ ok: boolean; importedCount: number; yearsTouched: string[] }>(
    '/api/dgst/notifications/batch',
    {
      uid,
      records: items.map((item) => ({
        ...item,
        ownerUid: uid,
        anoExercicio: inferAnoExercicio(item, fallbackYear),
      })),
      replace: replaceExisting,
      year: fallbackYear,
    }
  );
  return {
    importedCount: result.importedCount ?? items.length,
    yearsTouched: result.yearsTouched ?? [fallbackYear],
  };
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
  const total = updates.length + creates.length;
  const result = await apiPatch<{ ok: boolean; updatedCount: number; createdCount: number; yearsTouched: string[] }>(
    '/api/dgst/notifications/correlation',
    {
      uid,
      updates: updates.map((r) => ({ ...r, ownerUid: uid, anoExercicio: inferAnoExercicio(r, fallbackYear) })),
      creates: creates.map((r) => ({ ...r, ownerUid: uid, anoExercicio: inferAnoExercicio(r, fallbackYear) })),
    }
  );
  if (onProgress) onProgress(total, total);
  return {
    updatedCount: result.updatedCount ?? updates.length,
    createdCount: result.createdCount ?? creates.length,
    yearsTouched: result.yearsTouched ?? [fallbackYear],
  };
}

export async function ensureUserProfile(
  user: User,
  bravoClaims?: BravoUserClaims
): Promise<void> {
  await apiPost('/api/dgst/profile', {
    uid: user.uid,
    email: user.email || '',
    displayName: bravoClaims?.name || user.displayName || user.email || `RG ${bravoClaims?.rg || ''}`,
    role: bravoClaims?.isAdmin ? 'admin' : 'operator',
    photoURL: user.photoURL || null,
  });
}

// ─── FISCALIZACOES ────────────────────────────────────────────────────────────

export function subscribeToFiscalizacoes(
  uid: string,
  onData: (records: FiscalizacaoRecord[]) => void
): Unsubscribe {
  return pollingSubscribe<FiscalizacaoRecord[]>(
    () => `/api/dgst/fiscalizacoes?uid=${encodeURIComponent(uid)}`,
    onData
  );
}

export async function saveFiscalizacaoToFirestore(
  uid: string,
  record: FiscalizacaoRecord,
  _isEditing: boolean
): Promise<FiscalizacaoRecord> {
  const nowISO = new Date().toISOString();
  await apiPost('/api/dgst/fiscalizacoes', {
    ownerUid: uid,
    record: { ...record, ownerUid: uid },
  });
  return { ...record, ownerUid: uid, atualizadoEm: nowISO };
}

export async function deleteFiscalizacaoFromFirestore(
  uid: string,
  recordId: string
): Promise<void> {
  const safeId = sanitizeDocId(recordId);
  await apiDelete(`/api/dgst/fiscalizacoes/${encodeURIComponent(safeId)}?uid=${encodeURIComponent(uid)}`);
}

export async function clearAllFiscalizacoesInFirestore(uid: string): Promise<number> {
  const res = await apiFetch(
    `/api/dgst/fiscalizacoes?uid=${encodeURIComponent(uid)}`,
    { method: 'DELETE' }
  );
  if (!res.ok) throw new Error(`DELETE /api/dgst/fiscalizacoes → ${res.status}`);
  const data = await res.json() as { deleted?: number };
  return data.deleted ?? 0;
}

export async function batchImportFiscalizacoesToFirestore(
  uid: string,
  records: FiscalizacaoRecord[],
  replaceExisting: boolean,
  existingIds: Set<string>,
  onProgress?: (completed: number, total: number) => void
): Promise<number> {
  const result = await apiPost<{ ok: boolean; importedCount: number }>(
    '/api/dgst/fiscalizacoes/batch',
    {
      uid,
      records: records.map((r) => ({ ...r, ownerUid: uid })),
      replace: replaceExisting,
    }
  );
  if (onProgress) onProgress(records.length, records.length);
  return result.importedCount ?? records.length;
}

// ─── MINUTAS DE ANDAMENTO ─────────────────────────────────────────────────────

export function subscribeToMinutasAndamento(
  onData: (items: MinutaAndamentoItem[]) => void
): Unsubscribe {
  return pollingSubscribe<MinutaAndamentoItem[]>(
    () => '/api/dgst/minutas',
    onData
  );
}

export async function createMinutaAndamento(
  uid: string,
  autorNome: string,
  input: CreateMinutaInput
): Promise<MinutaAndamentoItem> {
  const id = sanitizeDocId(`minuta-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const ordem = Math.min(1000000, Math.floor(Date.now() / 1000) % 1000000);
  const result = await apiPost<MinutaAndamentoItem>('/api/dgst/minutas', {
    id,
    ownerUid: uid,
    autorNome,
    processoId: input.processoId || '',
    processoNumero: input.processoNumero,
    anoExercicio: input.anoExercicio || '',
    edificacao: input.edificacao || '',
    tipoAcao: input.tipoAcao,
    instrucao: input.instrucao,
    ordem,
  });
  return result;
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
  const safeId = sanitizeDocId(item.id);
  await apiPatch(`/api/dgst/minutas/${encodeURIComponent(safeId)}`, {
    processoId: patch.processoId !== undefined ? patch.processoId : item.processoId,
    processoNumero: patch.processoNumero !== undefined ? patch.processoNumero : item.processoNumero,
    anoExercicio: patch.anoExercicio !== undefined ? patch.anoExercicio : item.anoExercicio,
    edificacao: patch.edificacao !== undefined ? patch.edificacao : item.edificacao,
    tipoAcao: patch.tipoAcao !== undefined ? patch.tipoAcao : item.tipoAcao,
    instrucao: patch.instrucao !== undefined ? patch.instrucao : item.instrucao,
    arquivado: patch.arquivado !== undefined ? patch.arquivado : item.arquivado,
    observacaoEquipe: patch.observacaoEquipe !== undefined ? patch.observacaoEquipe : item.observacaoEquipe,
  });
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
  const safeId = sanitizeDocId(item.id);
  await apiPatch(`/api/dgst/minutas/${encodeURIComponent(safeId)}/execucao`, {
    statusExecucao: params.statusExecucao,
    actorName: params.actorName,
    actorUid: params.actorUid,
    observacaoEquipe: params.observacaoEquipe !== undefined ? params.observacaoEquipe : item.observacaoEquipe,
  });
}

export async function archiveCompletedMinutas(
  items: MinutaAndamentoItem[]
): Promise<number> {
  const targets = items.filter((m) => !m.arquivado && m.statusExecucao === 'PRONTO');
  if (targets.length === 0) return 0;
  const result = await apiPost<{ ok: boolean; archived: number }>(
    '/api/dgst/minutas/archive',
    { ids: targets.map((m) => m.id) }
  );
  return result.archived ?? targets.length;
}

export async function deleteMinutaAndamento(minutaId: string): Promise<void> {
  const safeId = sanitizeDocId(minutaId);
  await apiDelete(`/api/dgst/minutas/${encodeURIComponent(safeId)}`);
}

export async function checkIsDiretorAnalise(
  uid: string,
  _email?: string | null,
  _emailVerified?: boolean,
  bravoClaims?: BravoUserClaims
): Promise<boolean> {
  // Fast path: trust the JWT claims delivered by the Bravo login bridge
  if (bravoClaims?.isAdmin) return true;
  try {
    const result = await apiGet<{ isAdmin: boolean }>(
      `/api/dgst/profile/is-admin?uid=${encodeURIComponent(uid)}`
    );
    return Boolean(result.isAdmin);
  } catch {
    return false;
  }
}

// ─── TEXT TEMPLATES ───────────────────────────────────────────────────────────

export function subscribeToTextTemplates(
  uid: string,
  onData: (templates: ProcessTextTemplate[]) => void
): Unsubscribe {
  return pollingSubscribe<ProcessTextTemplate[]>(
    () => `/api/dgst/templates?uid=${encodeURIComponent(uid)}`,
    onData
  );
}

export async function saveTextTemplateToFirestore(
  uid: string,
  template: ProcessTextTemplate
): Promise<ProcessTextTemplate> {
  const nowISO = new Date().toISOString();
  const result = await apiPost<{ ok: boolean; id: string }>(
    '/api/dgst/templates',
    {
      ownerUid: uid,
      template: { ...template, ownerUid: uid },
    }
  );
  return {
    ...template,
    id: result.id || template.id,
    ownerUid: uid,
    atualizadoEm: nowISO,
  };
}

export async function deleteTextTemplateFromFirestore(
  uid: string,
  templateId: string
): Promise<void> {
  const safeId = sanitizeDocId(templateId);
  await apiDelete(`/api/dgst/templates/${encodeURIComponent(safeId)}?uid=${encodeURIComponent(uid)}`);
}
