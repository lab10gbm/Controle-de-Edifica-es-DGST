import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  Unsubscribe,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  FISCALIZACAO_STATUS_LIST,
  FiscalizacaoAto,
  FiscalizacaoRecord,
  FiscalizacaoStatus,
} from '../types/fiscalizacao';
import {
  buildFiscalizacaoSearchTokens,
  clampUtf8,
  extractDigits,
  normalizeToISODateSafe,
} from '../utils/v2Mapping';
import {
  ensureUserProfile,
  ensureWorkspaceRoot,
  sanitizeDocId,
  WORKSPACE_ID,
} from './firestoreNotifications';

function clampStr(val: unknown, maxLen: number): string {
  return clampUtf8(val, maxLen);
}

function sanitizeHistoricoAtos(list?: FiscalizacaoAto[]): FiscalizacaoAto[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 50).map((a, idx) => {
    const item: FiscalizacaoAto = {
      id: clampStr(a?.id || `ato-${idx + 1}`, 60),
      data: clampStr(a?.data || '', 20),
      tipoAto: clampStr(a?.tipoAto || 'Ato Fiscal', 80),
      numeroAto: clampStr(a?.numeroAto || '', 40),
      orgao: clampStr(a?.orgao || '', 40),
    };
    if (a?.observacao) {
      item.observacao = clampStr(a.observacao, 400);
    }
    return item;
  });
}

export function buildUpdatableFiscalizacaoFields(
  record: FiscalizacaoRecord,
  nowISO: string
): Record<string, unknown> {
  const status: FiscalizacaoStatus = FISCALIZACAO_STATUS_LIST.includes(record.status)
    ? record.status
    : 'Notificação';

  const codigo = Number.isFinite(Number(record.codigo))
    ? Math.max(0, Number(record.codigo))
    : 0;

  const dataExpedicao = clampStr(record.dataExpedicao || '', 40);
  const dataValidade = clampStr(record.dataValidade || '', 40);
  const dataExpedicaoISO = normalizeToISODateSafe(dataExpedicao);
  const dataValidadeISO = normalizeToISODateSafe(dataValidade);
  const cpfCnpjLimpo = clampStr(extractDigits(record.documentoCpfCnpj), 20);
  const tokensBusca = buildFiscalizacaoSearchTokens(record);

  return {
    schemaVersion: 2,
    codigo,
    edificacao: clampStr(record.edificacao || 'EM BRANCO', 300),
    documentoCpfCnpj: clampStr(record.documentoCpfCnpj || '', 40),
    cpfCnpjLimpo,
    enderecoCompleto: clampStr(record.enderecoCompleto || '', 400),
    municipio: clampStr(record.municipio || 'Não Informado', 120),
    processoVinculado: clampStr(record.processoVinculado || '', 120),
    status,
    dataExpedicao,
    dataExpedicaoISO,
    dataValidade,
    dataValidadeISO,
    anoExpedicao: clampStr(record.anoExpedicao || '', 4),
    rgFiscal: clampStr(record.rgFiscal || '', 40),
    fiscalResponsavel: clampStr(record.fiscalResponsavel || '', 160),
    orgaoPrincipal: clampStr(record.orgaoPrincipal || '', 40),
    ultimoNumeroAto: clampStr(record.ultimoNumeroAto || '', 40),
    historicoAtos: sanitizeHistoricoAtos(record.historicoAtos),
    historicoTexto: clampStr(record.historicoTexto || '', 2000),
    redacao: clampStr(record.redacao || '', 4000),
    observacoes: clampStr(record.observacoes || '', 2000),
    tokensBusca,
    atualizadoEm: clampStr(record.atualizadoEm || nowISO, 64),
  };
}

function fromFirestoreFiscalizacaoDoc(
  data: Record<string, any>,
  docId: string
): FiscalizacaoRecord {
  const status: FiscalizacaoStatus = FISCALIZACAO_STATUS_LIST.includes(data.status)
    ? data.status
    : 'Notificação';

  return {
    id: String(data.id || docId),
    scope: typeof data.scope === 'string' ? data.scope : WORKSPACE_ID,
    ownerUid: data.ownerUid,
    schemaVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : 1,
    codigo: typeof data.codigo === 'number' ? data.codigo : 0,
    edificacao: data.edificacao || '',
    documentoCpfCnpj: data.documentoCpfCnpj || '',
    cpfCnpjLimpo: typeof data.cpfCnpjLimpo === 'string' ? data.cpfCnpjLimpo : undefined,
    enderecoCompleto: data.enderecoCompleto || '',
    municipio: data.municipio || 'Não Informado',
    processoVinculado: data.processoVinculado || '',
    status,
    dataExpedicao: data.dataExpedicao || '',
    dataExpedicaoISO: typeof data.dataExpedicaoISO === 'string' ? data.dataExpedicaoISO : undefined,
    dataValidade: data.dataValidade || '',
    dataValidadeISO: typeof data.dataValidadeISO === 'string' ? data.dataValidadeISO : undefined,
    anoExpedicao: data.anoExpedicao || '',
    rgFiscal: data.rgFiscal || '',
    fiscalResponsavel: data.fiscalResponsavel || '',
    orgaoPrincipal: data.orgaoPrincipal || '',
    ultimoNumeroAto: data.ultimoNumeroAto || '',
    historicoAtos: Array.isArray(data.historicoAtos) ? data.historicoAtos : [],
    historicoTexto: data.historicoTexto || '',
    redacao: data.redacao || '',
    observacoes: data.observacoes || '',
    tokensBusca: Array.isArray(data.tokensBusca) ? data.tokensBusca : undefined,
    criadoEm: data.criadoEm || new Date().toISOString(),
    atualizadoEm: data.atualizadoEm || new Date().toISOString(),
  };
}

export function subscribeToFiscalizacoes(
  _uid: string,
  onData: (records: FiscalizacaoRecord[]) => void,
  onError?: (err: Error) => void,
  options?: { yearFilter?: string; maxLimit?: number }
): Unsubscribe {
  const path = `workspaces/${WORKSPACE_ID}/fiscalizacoes`;
  const constraints = [where('scope', '==', WORKSPACE_ID)] as Parameters<typeof query>[1][];
  if (options?.yearFilter && /^\d{4}$/.test(options.yearFilter)) {
    constraints.push(where('anoExpedicao', '==', options.yearFilter));
  }
  if (options?.maxLimit && options.maxLimit > 0) {
    constraints.push(limit(options.maxLimit));
  }

  const q = query(collection(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes'), ...constraints);
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        fromFirestoreFiscalizacaoDoc(d.data(), d.id)
      );
      items.sort((a, b) => a.codigo - b.codigo);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        } else {
          throw wrapped;
        }
      }
    }
  );
}

export async function fetchAllFiscalizacoesOnce(): Promise<FiscalizacaoRecord[]> {
  const path = `workspaces/${WORKSPACE_ID}/fiscalizacoes`;
  try {
    const q = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes'),
      where('scope', '==', WORKSPACE_ID)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => fromFirestoreFiscalizacaoDoc(d.data(), d.id))
      .sort((a, b) => a.codigo - b.codigo);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveFiscalizacaoToFirestore(
  uid: string,
  record: FiscalizacaoRecord,
  isEditing: boolean
): Promise<FiscalizacaoRecord> {
  if (auth.currentUser && auth.currentUser.uid === uid) {
    await ensureUserProfile(auth.currentUser);
  }
  await ensureWorkspaceRoot();
  let safeId = sanitizeDocId(record.id);
  const nowISO = new Date().toISOString();
  const updatable = buildUpdatableFiscalizacaoFields(record, nowISO);
  let docPath = `workspaces/${WORKSPACE_ID}/fiscalizacoes/${safeId}`;
  let docRef = doc(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId);

  try {
    // Evita colisão de ID quando um novo registro recebe um código cujo documento já existe no Firestore
    if (!isEditing) {
      const existingSnap = await getDocFromServer(docRef)
        .catch(() => getDoc(docRef))
        .catch(() => null);
      if (existingSnap?.exists()) {
        safeId = sanitizeDocId(`${safeId}-${Date.now().toString(36)}`);
        docPath = `workspaces/${WORKSPACE_ID}/fiscalizacoes/${safeId}`;
        docRef = doc(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId);
      }
    }

    const existingAtoIds = new Set<string>();
    const existingAtoRefs = new Map<string, ReturnType<typeof doc>>();
    if (isEditing) {
      const atosSnap = await getDocs(
        query(
          collection(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId, 'atos'),
          where('scope', '==', WORKSPACE_ID)
        )
      ).catch(() => null);
      atosSnap?.docs.forEach((d) => {
        existingAtoIds.add(d.id);
        existingAtoRefs.set(d.id, d.ref);
      });
    }

    const batch = writeBatch(db);
    if (isEditing) {
      batch.update(docRef, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(docRef, {
        ...updatable,
        id: safeId,
        scope: WORKSPACE_ID,
        ownerUid: uid,
        criadoEm: clampStr(record.criadoEm || nowISO, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Sincroniza subcoleção /atos/{atoId} para histórico normalizado de atos fiscais
    const sanitizedAtos = (updatable.historicoAtos as FiscalizacaoAto[]) || [];
    const seenAtoIds = new Set<string>();
    for (let idx = 0; idx < sanitizedAtos.length; idx++) {
      const ato = sanitizedAtos[idx];
      let safeAtoId = sanitizeDocId(ato.id || `ato-${idx + 1}`);
      if (seenAtoIds.has(safeAtoId)) {
        safeAtoId = sanitizeDocId(`${safeAtoId}-${idx + 1}`);
      }
      seenAtoIds.add(safeAtoId);
      const atoRef = doc(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId, 'atos', safeAtoId);
      if (isEditing && existingAtoIds.has(safeAtoId)) {
        const updateAtoPayload: Record<string, unknown> = {
          data: clampStr(ato.data, 20),
          tipoAto: clampStr(ato.tipoAto, 80),
          numeroAto: clampStr(ato.numeroAto, 40),
          orgao: clampStr(ato.orgao, 40),
          observacao: ato.observacao ? clampStr(ato.observacao, 400) : deleteField(),
          updatedAt: serverTimestamp(),
        };
        batch.update(atoRef, updateAtoPayload);
      } else {
        const atoPayload: Record<string, unknown> = {
          id: safeAtoId,
          scope: WORKSPACE_ID,
          fiscalizacaoId: safeId,
          data: clampStr(ato.data, 20),
          tipoAto: clampStr(ato.tipoAto, 80),
          numeroAto: clampStr(ato.numeroAto, 40),
          orgao: clampStr(ato.orgao, 40),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (ato.observacao) {
          atoPayload.observacao = clampStr(ato.observacao, 400);
        }
        batch.set(atoRef, atoPayload);
      }
    }

    if (isEditing) {
      existingAtoRefs.forEach((ref, id) => {
        if (!seenAtoIds.has(id)) {
          batch.delete(ref);
        }
      });
    }

    await batch.commit();

    return {
      ...record,
      id: safeId,
      scope: WORKSPACE_ID,
      ownerUid: record.ownerUid || uid,
      schemaVersion: 2,
      atualizadoEm: String(updatable.atualizadoEm),
    };
  } catch (error) {
    handleFirestoreError(
      error,
      isEditing ? OperationType.UPDATE : OperationType.CREATE,
      docPath
    );
  }
}

export async function deleteFiscalizacaoFromFirestore(
  _uid: string,
  recordId: string
): Promise<void> {
  const safeId = sanitizeDocId(recordId);
  const docPath = `workspaces/${WORKSPACE_ID}/fiscalizacoes/${safeId}`;
  const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId);
  try {
    // Remove subcoleção atos antes de remover o pai
    const atosSnap = await getDocs(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId, 'atos'),
        where('scope', '==', WORKSPACE_ID)
      )
    ).catch(() => null);
    if (atosSnap && !atosSnap.empty) {
      const batch = writeBatch(db);
      atosSnap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(docRef);
      await batch.commit();
    } else {
      await deleteDoc(docRef);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function clearAllFiscalizacoesInFirestore(_uid: string): Promise<number> {
  const path = `workspaces/${WORKSPACE_ID}/fiscalizacoes`;
  try {
    const q = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes'),
      where('scope', '==', WORKSPACE_ID)
    );
    const snap = await getDocs(q);
    if (snap.empty) return 0;

    const CHUNK = 100;
    for (let i = 0; i < snap.docs.length; i += CHUNK) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + CHUNK).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    return snap.size;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchImportFiscalizacoesToFirestore(
  uid: string,
  records: FiscalizacaoRecord[],
  replaceExisting: boolean,
  existingIds: Set<string>,
  onProgress?: (completed: number, total: number) => void
): Promise<number> {
  if (auth.currentUser && auth.currentUser.uid === uid) {
    await ensureUserProfile(auth.currentUser);
  }
  await ensureWorkspaceRoot();

  const activeExistingIds = new Set(existingIds);
  if (replaceExisting && activeExistingIds.size > 0) {
    await clearAllFiscalizacoesInFirestore(uid);
    activeExistingIds.clear();
  }

  const nowISO = new Date().toISOString();
  const BATCH_SIZE = 100;
  let completed = 0;
  const path = `workspaces/${WORKSPACE_ID}/fiscalizacoes`;

  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const chunk = records.slice(i, i + BATCH_SIZE);
    const batch = writeBatch(db);

    for (const rec of chunk) {
      const safeId = sanitizeDocId(rec.id || `fisc-${String(rec.codigo).padStart(4, '0')}`);
      const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId);
      const updatable = buildUpdatableFiscalizacaoFields(rec, nowISO);

      if (!replaceExisting && activeExistingIds.has(safeId)) {
        batch.update(docRef, {
          ...updatable,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(docRef, {
          ...updatable,
          id: safeId,
          scope: WORKSPACE_ID,
          ownerUid: uid,
          criadoEm: clampStr(rec.criadoEm || nowISO, 64),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        activeExistingIds.add(safeId);
      }
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }

    completed += chunk.length;
    onProgress?.(completed, records.length);
  }

  return records.length;
}
