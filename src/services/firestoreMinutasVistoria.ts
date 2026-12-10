import {
  collection,
  deleteDoc,
  doc,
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
  MinutaStatusExecucao,
  MinutaVistoriaAcaoTipo,
  MinutaVistoriaItem,
} from '../types/minuta';
import { ensureUserProfile, sanitizeDocId } from './firestoreNotifications';

const VALID_ACOES: MinutaVistoriaAcaoTipo[] = [
  'VISTORIAR',
  'NOTIFICAR',
  'VISTORIAR_NOTIFICAR',
];
const VALID_STATUS: MinutaStatusExecucao[] = ['PENDENTE', 'PRONTO'];

function clampStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function fromFirestoreMinutaVistoriaDoc(
  data: Record<string, any>,
  docId: string
): MinutaVistoriaItem {
  const tipoAcao = VALID_ACOES.includes(data.tipoAcao)
    ? (data.tipoAcao as MinutaVistoriaAcaoTipo)
    : 'NOTIFICAR';
  const statusExecucao = VALID_STATUS.includes(data.statusExecucao)
    ? (data.statusExecucao as MinutaStatusExecucao)
    : 'PENDENTE';

  return {
    id: docId,
    scope: 'sst_10gbm',
    ownerUid: String(data.ownerUid || ''),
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
    criadoEm: String(data.criadoEm || new Date().toISOString()),
    atualizadoEm: String(data.atualizadoEm || new Date().toISOString()),
  };
}

export function subscribeToMinutasVistoria(
  onData: (items: MinutaVistoriaItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'minutasVistoria';
  const q = query(collection(db, 'minutasVistoria'), where('scope', '==', 'sst_10gbm'));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => fromFirestoreMinutaVistoriaDoc(d.data(), d.id))
        .sort((a, b) => {
          if (a.arquivado !== b.arquivado) return a.arquivado ? 1 : -1;
          if (a.statusExecucao !== b.statusExecucao) {
            return a.statusExecucao === 'PENDENTE' ? -1 : 1;
          }
          if (b.ordem !== a.ordem) return b.ordem - a.ordem;
          return b.criadoEm.localeCompare(a.criadoEm);
        });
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

export interface CreateMinutaVistoriaInput {
  processoId?: string;
  processoNumero: string;
  anoExercicio?: string;
  edificacao?: string;
  tipoAcao: MinutaVistoriaAcaoTipo;
  instrucao: string;
}

export async function createMinutaVistoria(
  uid: string,
  autorNome: string,
  input: CreateMinutaVistoriaInput
): Promise<MinutaVistoriaItem> {
  const safeId = sanitizeDocId(
    `vistoria-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );
  const path = `minutasVistoria/${safeId}`;
  const targetRef = doc(db, 'minutasVistoria', safeId);
  const nowISO = new Date().toISOString();

  const rawProcNum = (input.processoNumero || '').trim();
  const rawEdif = (input.edificacao || '').trim();
  if (!rawProcNum && !rawEdif) {
    throw new Error('Informe o número do processo ou um termo/edificação para registrar.');
  }
  const processoNumero = clampStr(rawProcNum || 'SEM PROCESSO', 64);

  const tipoAcao: MinutaVistoriaAcaoTipo = VALID_ACOES.includes(input.tipoAcao)
    ? input.tipoAcao
    : 'NOTIFICAR';
  const instrucao = clampStr((input.instrucao || '').trim(), 4000);

  const ordem = Math.min(1000000, Math.floor(Date.now() / 1000) % 1000000);
  const record: MinutaVistoriaItem = {
    id: safeId,
    scope: 'sst_10gbm',
    ownerUid: uid,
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
    criadoEm: nowISO,
    atualizadoEm: nowISO,
  };

  try {
    if (auth.currentUser && auth.currentUser.uid === uid) {
      await ensureUserProfile(auth.currentUser);
    }

    await setDoc(targetRef, {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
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
  const safeId = sanitizeDocId(item.id);
  const path = `minutasVistoria/${safeId}`;
  const targetRef = doc(db, 'minutasVistoria', safeId);
  const nowISO = new Date().toISOString();

  const nextRawProcNum = (
    patch.processoNumero !== undefined ? patch.processoNumero : item.processoNumero
  ).trim();
  const nextEdifTrimmed = (
    patch.edificacao !== undefined ? patch.edificacao : item.edificacao
  ).trim();
  if (!nextRawProcNum && !nextEdifTrimmed) {
    throw new Error('Informe o número do processo ou um termo/edificação.');
  }
  const nextProcessoNumero = clampStr(nextRawProcNum || 'SEM PROCESSO', 64);

  const nextTipoAcao: MinutaVistoriaAcaoTipo =
    patch.tipoAcao && VALID_ACOES.includes(patch.tipoAcao) ? patch.tipoAcao : item.tipoAcao;
  const nextInstrucao = clampStr(
    (patch.instrucao !== undefined ? patch.instrucao : item.instrucao).trim(),
    4000
  );

  try {
    await updateDoc(targetRef, {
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
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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
  const safeId = sanitizeDocId(item.id);
  const path = `minutasVistoria/${safeId}`;
  const targetRef = doc(db, 'minutasVistoria', safeId);
  const nowISO = new Date().toISOString();

  const isPronto = params.statusExecucao === 'PRONTO';
  const nextObservacao = clampStr(
    (params.observacaoEquipe !== undefined ? params.observacaoEquipe : item.observacaoEquipe).trim(),
    1000
  );

  try {
    await updateDoc(targetRef, {
      statusExecucao: isPronto ? 'PRONTO' : 'PENDENTE',
      concluidoPor: isPronto ? clampStr(params.actorName.trim() || 'Equipe SST', 160) : '',
      concluidoPorUid: isPronto ? clampStr(params.actorUid, 128) : '',
      concluidoEm: isPronto ? nowISO : '',
      observacaoEquipe: nextObservacao,
      atualizadoEm: nowISO,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveCompletedMinutasVistoria(
  items: MinutaVistoriaItem[]
): Promise<number> {
  const targets = items.filter((item) => !item.arquivado && item.statusExecucao === 'PRONTO');
  if (targets.length === 0) return 0;

  const nowISO = new Date().toISOString();
  try {
    await Promise.all(
      targets.map((item) => {
        const safeId = sanitizeDocId(item.id);
        return updateDoc(doc(db, 'minutasVistoria', safeId), {
          arquivado: true,
          atualizadoEm: nowISO,
          updatedAt: serverTimestamp(),
        });
      })
    );
    return targets.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'minutasVistoria');
  }
}

export async function deleteMinutaVistoria(minutaId: string): Promise<void> {
  const safeId = sanitizeDocId(minutaId);
  const path = `minutasVistoria/${safeId}`;
  try {
    await deleteDoc(doc(db, 'minutasVistoria', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
