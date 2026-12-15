import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  MinutaAcaoTipo,
  MinutaAndamentoItem,
  MinutaStatusExecucao,
} from '../types/minuta';
import { isDualReadEnabled } from '../utils/v2Mapping';
import {
  BravoUserClaims,
  ensureUserProfile,
  ensureWorkspaceRoot,
  sanitizeDocId,
  WORKSPACE_ID,
} from './firestoreNotifications';

const VALID_ACOES: MinutaAcaoTipo[] = ['BILHETE', 'OK', 'VERIFIQUE'];
const VALID_STATUS: MinutaStatusExecucao[] = ['PENDENTE', 'PRONTO'];

function clampStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function fromFirestoreMinutaDoc(
  data: Record<string, any>,
  docId: string,
  sourceVersion: 1 | 2
): MinutaAndamentoItem {
  const tipoAcao = VALID_ACOES.includes(data.tipoAcao)
    ? (data.tipoAcao as MinutaAcaoTipo)
    : 'BILHETE';
  const statusExecucao = VALID_STATUS.includes(data.statusExecucao)
    ? (data.statusExecucao as MinutaStatusExecucao)
    : 'PENDENTE';

  return {
    id: docId,
    scope: 'sst_10gbm',
    ownerUid: String(data.ownerUid || ''),
    tipoMinuta: 'ANDAMENTO',
    autorNome: String(data.autorNome || 'Diretor de Análise'),
    processoId: String(data.processoId || ''),
    processoNumero: String(data.processoNumero || ''),
    anoExercicio: String(data.anoExercicio || ''),
    edificacao: String(data.edificacao || ''),
    tipoAcao,
    instrucao: String(data.instrucao || ''),
    statusExecucao,
    concluidoPor: String(data.concluidoPor || ''),
    concluidoPorUid: String(data.concluidoPorUid || ''),
    concluidoEm: String(data.concluidoEm || ''),
    observacaoEquipe: String(data.observacaoEquipe || ''),
    arquivado: Boolean(data.arquivado),
    ordem: typeof data.ordem === 'number' && Number.isFinite(data.ordem) ? data.ordem : 0,
    schemaVersion: sourceVersion,
    _sourceVersion: sourceVersion,
    criadoEm: String(data.criadoEm || new Date().toISOString()),
    atualizadoEm: String(data.atualizadoEm || new Date().toISOString()),
  };
}

function sortMinutas(items: MinutaAndamentoItem[]): MinutaAndamentoItem[] {
  return [...items].sort((a, b) => {
    if (a.arquivado !== b.arquivado) return a.arquivado ? 1 : -1;
    if (a.statusExecucao !== b.statusExecucao) {
      return a.statusExecucao === 'PENDENTE' ? -1 : 1;
    }
    if (b.ordem !== a.ordem) return b.ordem - a.ordem;
    return b.criadoEm.localeCompare(a.criadoEm);
  });
}

function mergeMinutasPreferV2(
  v2Items: MinutaAndamentoItem[],
  v1Items: MinutaAndamentoItem[]
): MinutaAndamentoItem[] {
  const map = new Map<string, MinutaAndamentoItem>();
  for (const item of v1Items) map.set(item.id, item);
  for (const item of v2Items) map.set(item.id, item);
  return sortMinutas(Array.from(map.values()));
}

export async function checkIsDiretorAnalise(
  uid: string,
  _email?: string | null,
  _emailVerified?: boolean,
  bravoClaims?: BravoUserClaims
): Promise<boolean> {
  if (!auth.currentUser) {
    return true;
  }
  if (bravoClaims?.isAdmin) {
    return true;
  }
  try {
    const adminSnap = await getDocFromServer(doc(db, 'admins', uid));
    if (adminSnap.exists()) return true;
  } catch {
    // non-admin read returns permission-denied or missing
  }
  return false;
}

export function subscribeToMinutasAndamento(
  onData: (items: MinutaAndamentoItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const v2Path = `workspaces/${WORKSPACE_ID}/minutas`;
  const v2Query = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'minutas'),
    where('scope', '==', WORKSPACE_ID),
    where('tipoMinuta', '==', 'ANDAMENTO'),
    limit(500)
  );

  let v2Items: MinutaAndamentoItem[] = [];
  let v1Items: MinutaAndamentoItem[] = [];
  let v2Ready = false;
  const dualRead = isDualReadEnabled();
  let v1Ready = !dualRead;

  const emit = () => {
    if (!v2Ready && !v1Ready) return;
    onData(mergeMinutasPreferV2(v2Items, v1Items));
  };

  const unsubV2 = onSnapshot(
    v2Query,
    (snapshot) => {
      v2Items = snapshot.docs.map((d) => fromFirestoreMinutaDoc(d.data(), d.id, 2));
      v2Ready = true;
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, v2Path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        } else {
          throw wrapped;
        }
      }
    }
  );

  let unsubV1: Unsubscribe | undefined;
  if (dualRead) {
    const v1Query = query(
      collection(db, 'minutasAndamento'),
      where('scope', '==', WORKSPACE_ID),
      limit(500)
    );
    unsubV1 = onSnapshot(
      v1Query,
      (snapshot) => {
        v1Items = snapshot.docs.map((d) => fromFirestoreMinutaDoc(d.data(), d.id, 1));
        v1Ready = true;
        emit();
      },
      () => {
        v1Ready = true;
        emit();
      }
    );
  }

  return () => {
    unsubV2();
    unsubV1?.();
  };
}

export async function fetchAllMinutasAndamentoV1AndV2(): Promise<{
  v2: MinutaAndamentoItem[];
  v1: MinutaAndamentoItem[];
}> {
  const [v2Snap, v1Snap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'minutas'),
        where('scope', '==', WORKSPACE_ID),
        where('tipoMinuta', '==', 'ANDAMENTO')
      )
    ),
    getDocs(
      query(collection(db, 'minutasAndamento'), where('scope', '==', WORKSPACE_ID))
    ).catch(() => null),
  ]);

  return {
    v2: v2Snap.docs.map((d) => fromFirestoreMinutaDoc(d.data(), d.id, 2)),
    v1: v1Snap ? v1Snap.docs.map((d) => fromFirestoreMinutaDoc(d.data(), d.id, 1)) : [],
  };
}

export interface CreateMinutaInput {
  processoId?: string;
  processoNumero: string;
  anoExercicio?: string;
  edificacao?: string;
  tipoAcao: MinutaAcaoTipo;
  instrucao: string;
}

export async function createMinutaAndamento(
  uid: string,
  autorNome: string,
  input: CreateMinutaInput
): Promise<MinutaAndamentoItem> {
  const safeId = sanitizeDocId(`minuta-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const path = `workspaces/${WORKSPACE_ID}/minutas/${safeId}`;
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'minutas', safeId);
  const nowISO = new Date().toISOString();

  const processoNumero = clampStr(input.processoNumero.trim(), 64);
  if (!processoNumero) {
    throw new Error('Informe o número do processo para registrar na Minuta de Andamento.');
  }

  const tipoAcao: MinutaAcaoTipo = VALID_ACOES.includes(input.tipoAcao) ? input.tipoAcao : 'BILHETE';
  const instrucao = clampStr(input.instrucao.trim(), 4000);
  if ((tipoAcao === 'BILHETE' || tipoAcao === 'VERIFIQUE') && !instrucao) {
    throw new Error(
      tipoAcao === 'BILHETE'
        ? 'Descreva o que deve ser colocado no bilhete.'
        : 'Descreva o que deve ser verificado no processo.'
    );
  }

  const ordem = Math.min(1000000, Math.floor(Date.now() / 1000) % 1000000);
  const record: MinutaAndamentoItem = {
    id: safeId,
    scope: 'sst_10gbm',
    ownerUid: uid,
    tipoMinuta: 'ANDAMENTO',
    autorNome: clampStr(autorNome.trim() || 'Diretor de Análise', 160),
    processoId: clampStr((input.processoId || '').trim(), 128),
    processoNumero,
    anoExercicio: clampStr((input.anoExercicio || '').trim(), 4),
    edificacao: clampStr((input.edificacao || '').trim(), 300),
    tipoAcao,
    instrucao,
    statusExecucao: 'PENDENTE',
    concluidoPor: '',
    concluidoPorUid: '',
    concluidoEm: '',
    observacaoEquipe: '',
    arquivado: false,
    ordem,
    schemaVersion: 2,
    criadoEm: nowISO,
    atualizadoEm: nowISO,
  };

  try {
    if (auth.currentUser && auth.currentUser.uid === uid) {
      await ensureUserProfile(auth.currentUser);
    }
    await ensureWorkspaceRoot();

    const { _sourceVersion: _ignored, ...payload } = record;
    await setDoc(targetRef, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ...record, _sourceVersion: 2 };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function ensurePromotedV2AndUpdate(
  item: MinutaAndamentoItem,
  updateFields: Record<string, unknown>
): Promise<void> {
  const safeId = sanitizeDocId(item.id);
  const v2Ref = doc(db, 'workspaces', WORKSPACE_ID, 'minutas', safeId);
  const path = `workspaces/${WORKSPACE_ID}/minutas/${safeId}`;

  if (item._sourceVersion === 2) {
    try {
      await updateDoc(v2Ref, {
        ...updateFields,
        schemaVersion: 2,
        updatedAt: serverTimestamp(),
      });
      return;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code !== 'not-found') throw err;
    }
  }

  await ensureWorkspaceRoot();
  const basePayload = {
    id: safeId,
    scope: WORKSPACE_ID,
    ownerUid: clampStr(item.ownerUid || 'sst_10gbm_direto', 128),
    tipoMinuta: 'ANDAMENTO',
    autorNome: clampStr(item.autorNome || 'Diretor de Análise', 160),
    processoId: clampStr(item.processoId || '', 128),
    processoNumero: clampStr(item.processoNumero || 'S/N', 64),
    anoExercicio: clampStr(item.anoExercicio || '', 4),
    edificacao: clampStr(item.edificacao || '', 300),
    tipoAcao: VALID_ACOES.includes(item.tipoAcao) ? item.tipoAcao : 'BILHETE',
    instrucao: clampStr(item.instrucao || '', 4000),
    statusExecucao: VALID_STATUS.includes(item.statusExecucao) ? item.statusExecucao : 'PENDENTE',
    concluidoPor: clampStr(item.concluidoPor || '', 160),
    concluidoPorUid: clampStr(item.concluidoPorUid || '', 128),
    concluidoEm: clampStr(item.concluidoEm || '', 64),
    observacaoEquipe: clampStr(item.observacaoEquipe || '', 1000),
    arquivado: Boolean(item.arquivado),
    ordem: Math.min(1000000, Math.max(0, Number(item.ordem) || 0)),
    schemaVersion: 2,
    criadoEm: clampStr(item.criadoEm || new Date().toISOString(), 64),
    atualizadoEm: clampStr(item.atualizadoEm || new Date().toISOString(), 64),
    ...updateFields,
  };

  try {
    await setDoc(v2Ref, {
      ...basePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (createErr) {
    const code = (createErr as { code?: string })?.code;
    const msg = createErr instanceof Error ? createErr.message : String(createErr);
    if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
      try {
        await updateDoc(v2Ref, {
          ...updateFields,
          schemaVersion: 2,
          updatedAt: serverTimestamp(),
        });
        return;
      } catch {
        handleFirestoreError(createErr, OperationType.WRITE, path);
      }
    }
    handleFirestoreError(createErr, OperationType.WRITE, path);
  }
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
  const path = `workspaces/${WORKSPACE_ID}/minutas/${safeId}`;
  const nowISO = new Date().toISOString();

  const nextProcessoNumero = clampStr(
    (patch.processoNumero !== undefined ? patch.processoNumero : item.processoNumero).trim(),
    64
  );
  if (!nextProcessoNumero) {
    throw new Error('O número do processo não pode ficar em branco.');
  }

  const nextTipoAcao: MinutaAcaoTipo =
    patch.tipoAcao && VALID_ACOES.includes(patch.tipoAcao) ? patch.tipoAcao : item.tipoAcao;
  const nextInstrucao = clampStr(
    (patch.instrucao !== undefined ? patch.instrucao : item.instrucao).trim(),
    4000
  );

  try {
    await ensurePromotedV2AndUpdate(item, {
      processoId: clampStr(
        (patch.processoId !== undefined ? patch.processoId : item.processoId).trim(),
        128
      ),
      processoNumero: nextProcessoNumero,
      anoExercicio: clampStr(
        (patch.anoExercicio !== undefined ? patch.anoExercicio : item.anoExercicio).trim(),
        4
      ),
      edificacao: clampStr(
        (patch.edificacao !== undefined ? patch.edificacao : item.edificacao).trim(),
        300
      ),
      tipoAcao: nextTipoAcao,
      instrucao: nextInstrucao,
      arquivado: patch.arquivado !== undefined ? Boolean(patch.arquivado) : item.arquivado,
      observacaoEquipe: clampStr(
        (patch.observacaoEquipe !== undefined ? patch.observacaoEquipe : item.observacaoEquipe).trim(),
        1000
      ),
      atualizadoEm: nowISO,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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
  const path = `workspaces/${WORKSPACE_ID}/minutas/${safeId}`;
  const nowISO = new Date().toISOString();

  const isPronto = params.statusExecucao === 'PRONTO';
  const nextObservacao = clampStr(
    (params.observacaoEquipe !== undefined ? params.observacaoEquipe : item.observacaoEquipe).trim(),
    1000
  );

  try {
    await ensurePromotedV2AndUpdate(item, {
      statusExecucao: isPronto ? 'PRONTO' : 'PENDENTE',
      concluidoPor: isPronto ? clampStr(params.actorName.trim() || 'Equipe SST', 160) : '',
      concluidoPorUid: isPronto ? clampStr(params.actorUid, 128) : '',
      concluidoEm: isPronto ? nowISO : '',
      observacaoEquipe: nextObservacao,
      atualizadoEm: nowISO,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveCompletedMinutas(items: MinutaAndamentoItem[]): Promise<number> {
  const targets = items.filter((item) => !item.arquivado && item.statusExecucao === 'PRONTO');
  if (targets.length === 0) return 0;

  const nowISO = new Date().toISOString();
  try {
    await Promise.all(
      targets.map((item) =>
        ensurePromotedV2AndUpdate(item, {
          arquivado: true,
          atualizadoEm: nowISO,
        })
      )
    );
    return targets.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${WORKSPACE_ID}/minutas`);
  }
}

export async function deleteMinutaAndamento(minutaId: string): Promise<void> {
  const safeId = sanitizeDocId(minutaId);
  const path = `workspaces/${WORKSPACE_ID}/minutas/${safeId}`;
  try {
    await Promise.all([
      deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'minutas', safeId)).catch((err) => {
        const code = (err as { code?: string })?.code;
        if (code !== 'not-found') throw err;
      }),
      deleteDoc(doc(db, 'minutasAndamento', safeId)).catch(() => undefined),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
