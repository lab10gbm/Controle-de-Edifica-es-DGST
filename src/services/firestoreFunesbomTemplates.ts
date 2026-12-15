import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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
import { FunesbomTemplate, FunesbomTemplateCategory } from '../types/funesbomTemplate';
import { isDualReadEnabled } from '../utils/v2Mapping';
import {
  ensureUserProfile,
  ensureWorkspaceRoot,
  sanitizeDocId,
  WORKSPACE_ID,
} from './firestoreNotifications';

const VALID_CATEGORIES: FunesbomTemplateCategory[] = [
  'ISENCAO',
  'DEVOLUCAO',
  'DECLARACAO',
  'EVENTO',
  'OUTRO',
];

function clampStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function fromFirestoreFunesbomDoc(
  data: Record<string, any>,
  docId: string,
  sourceVersion: 1 | 2
): FunesbomTemplate {
  const cat = VALID_CATEGORIES.includes(data.categoria)
    ? (data.categoria as FunesbomTemplateCategory)
    : 'OUTRO';

  return {
    id: docId,
    scope: typeof data.scope === 'string' ? data.scope : WORKSPACE_ID,
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    origemModulo: 'FUNESBOM',
    titulo: String(data.titulo || 'Modelo FUNESBOM'),
    subtitulo: String(data.subtitulo || ''),
    categoria: cat,
    instrucaoImportante: String(data.instrucaoImportante || ''),
    conteudo: String(data.conteudo || ''),
    pdfPath: typeof data.pdfPath === 'string' ? data.pdfPath : '',
    pdfFileName: typeof data.pdfFileName === 'string' ? data.pdfFileName : '',
    isPadrao: Boolean(data.isPadrao),
    ordem: typeof data.ordem === 'number' && Number.isFinite(data.ordem) ? data.ordem : 100,
    schemaVersion: sourceVersion,
    _sourceVersion: sourceVersion,
    criadoEm: String(data.criadoEm || new Date().toISOString()),
    atualizadoEm: String(data.atualizadoEm || new Date().toISOString()),
  };
}

function mergeFunesbomPreferV2(
  v2Items: FunesbomTemplate[],
  v1Items: FunesbomTemplate[]
): FunesbomTemplate[] {
  const map = new Map<string, FunesbomTemplate>();
  for (const t of v1Items) map.set(t.id, t);
  for (const t of v2Items) map.set(t.id, t);
  return Array.from(map.values()).sort(
    (a, b) => a.ordem - b.ordem || a.titulo.localeCompare(b.titulo, 'pt-BR')
  );
}

export function subscribeToFunesbomTemplates(
  _uid: string,
  onData: (templates: FunesbomTemplate[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `workspaces/${WORKSPACE_ID}/modelos`;
  const v2Query = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'modelos'),
    where('scope', '==', WORKSPACE_ID),
    where('origemModulo', '==', 'FUNESBOM'),
    limit(200)
  );

  let v2Items: FunesbomTemplate[] = [];
  let v1Items: FunesbomTemplate[] = [];
  let v2Ready = false;
  const dualRead = isDualReadEnabled();
  let v1Ready = !dualRead;

  const emit = () => {
    if (!v2Ready && !v1Ready) return;
    onData(mergeFunesbomPreferV2(v2Items, v1Items));
  };

  const unsubV2 = onSnapshot(
    v2Query,
    (snapshot) => {
      v2Items = snapshot.docs.map((d) => fromFirestoreFunesbomDoc(d.data(), d.id, 2));
      v2Ready = true;
      emit();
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

  let unsubV1: Unsubscribe | undefined;
  if (dualRead) {
    const v1Query = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'funesbomTemplates'),
      where('scope', '==', WORKSPACE_ID),
      limit(200)
    );
    unsubV1 = onSnapshot(
      v1Query,
      (snapshot) => {
        v1Items = snapshot.docs.map((d) => fromFirestoreFunesbomDoc(d.data(), d.id, 1));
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

export async function fetchAllFunesbomTemplatesV1AndV2(): Promise<{
  v2: FunesbomTemplate[];
  v1: FunesbomTemplate[];
}> {
  const [v2Snap, v1Snap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'modelos'),
        where('scope', '==', WORKSPACE_ID),
        where('origemModulo', '==', 'FUNESBOM')
      )
    ),
    getDocs(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'funesbomTemplates'),
        where('scope', '==', WORKSPACE_ID)
      )
    ).catch(() => null),
  ]);

  return {
    v2: v2Snap.docs.map((d) => fromFirestoreFunesbomDoc(d.data(), d.id, 2)),
    v1: v1Snap ? v1Snap.docs.map((d) => fromFirestoreFunesbomDoc(d.data(), d.id, 1)) : [],
  };
}

export async function saveFunesbomTemplateToFirestore(
  uid: string,
  template: FunesbomTemplate
): Promise<FunesbomTemplate> {
  const safeId = sanitizeDocId(template.id || `funesbom-${Date.now()}`);
  const path = `workspaces/${WORKSPACE_ID}/modelos/${safeId}`;
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'modelos', safeId);
  const nowISO = new Date().toISOString();

  const titulo = clampStr(template.titulo.trim() || 'Modelo FUNESBOM', 200);
  const subtitulo = clampStr(template.subtitulo.trim(), 200);
  const categoria: FunesbomTemplateCategory = VALID_CATEGORIES.includes(template.categoria)
    ? template.categoria
    : 'OUTRO';
  const instrucaoImportante = clampStr(template.instrucaoImportante.trim(), 1000);
  const conteudo = clampStr(template.conteudo.trim(), 12000);
  const pdfPath = clampStr((template.pdfPath || '').trim(), 300);
  const pdfFileName = clampStr((template.pdfFileName || '').trim(), 200);
  const isPadrao = Boolean(template.isPadrao);
  const ordem =
    typeof template.ordem === 'number' && Number.isFinite(template.ordem)
      ? Math.min(10000, Math.max(0, Math.round(template.ordem)))
      : 100;
  const criadoEm = clampStr(template.criadoEm || nowISO, 64);

  if (!conteudo) {
    throw new Error('O conteúdo do modelo FUNESBOM não pode ficar vazio.');
  }

  try {
    if (auth.currentUser && auth.currentUser.uid === uid) {
      await ensureUserProfile(auth.currentUser);
    }
    await ensureWorkspaceRoot();

    const snap = await getDoc(targetRef).catch(() => null);
    const updatable = {
      titulo,
      subtitulo,
      categoria,
      instrucaoImportante,
      conteudo,
      pdfPath,
      pdfFileName,
      isPadrao,
      ordem,
      schemaVersion: 2,
      atualizadoEm: nowISO,
    };

    if (!snap || !snap.exists()) {
      await setDoc(targetRef, {
        ...updatable,
        id: safeId,
        scope: WORKSPACE_ID,
        ownerUid: clampStr(template.ownerUid || uid, 128),
        origemModulo: 'FUNESBOM',
        criadoEm,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data() as Record<string, any>;
      const resolvedOwnerUid = clampStr(
        (typeof existingData.ownerUid === 'string' && existingData.ownerUid) ||
          template.ownerUid ||
          uid,
        128
      );
      try {
        await updateDoc(targetRef, {
          ...updatable,
          updatedAt: serverTimestamp(),
        });
      } catch (updateErr) {
        const hasValidCreatedAt = Boolean(
          existingData.createdAt &&
            typeof existingData.createdAt === 'object' &&
            typeof existingData.createdAt.toMillis === 'function'
        );
        try {
          await setDoc(targetRef, {
            ...updatable,
            id: safeId,
            scope: WORKSPACE_ID,
            ownerUid: resolvedOwnerUid,
            origemModulo: 'FUNESBOM',
            criadoEm: clampStr(existingData.criadoEm || criadoEm, 64),
            createdAt: hasValidCreatedAt ? existingData.createdAt : serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch {
          throw updateErr;
        }
      }
    }

    return {
      ...template,
      id: safeId,
      scope: WORKSPACE_ID,
      ownerUid: template.ownerUid || uid,
      origemModulo: 'FUNESBOM',
      titulo,
      subtitulo,
      categoria,
      instrucaoImportante,
      conteudo,
      pdfPath,
      pdfFileName,
      isPadrao,
      ordem,
      schemaVersion: 2,
      _sourceVersion: 2,
      criadoEm,
      atualizadoEm: nowISO,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFunesbomTemplateFromFirestore(
  _uid: string,
  templateId: string
): Promise<void> {
  const safeId = sanitizeDocId(templateId);
  const path = `workspaces/${WORKSPACE_ID}/modelos/${safeId}`;
  try {
    await Promise.all([
      deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'modelos', safeId)).catch((err) => {
        const code = (err as { code?: string })?.code;
        if (code !== 'not-found') throw err;
      }),
      deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'funesbomTemplates', safeId)).catch(
        () => undefined
      ),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
