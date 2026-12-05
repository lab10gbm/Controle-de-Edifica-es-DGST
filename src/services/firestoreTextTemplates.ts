import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { ProcessTextTemplate, TextTemplateCategory } from '../types/textTemplate';
import {
  ensureUserProfile,
  ensureWorkspaceRoot,
  sanitizeDocId,
  WORKSPACE_ID,
} from './firestoreNotifications';

const VALID_CATEGORIES: TextTemplateCategory[] = [
  'LE',
  'CAA',
  'NOTIFICACAO',
  'DESPACHO',
  'OUTRO',
];

function clampStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function fromFirestoreTemplateDoc(
  data: Record<string, any>,
  docId: string
): ProcessTextTemplate {
  const cat = VALID_CATEGORIES.includes(data.categoria)
    ? (data.categoria as TextTemplateCategory)
    : 'OUTRO';

  return {
    id: docId,
    scope: typeof data.scope === 'string' ? data.scope : WORKSPACE_ID,
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    titulo: String(data.titulo || 'Modelo sem título'),
    subtitulo: String(data.subtitulo || ''),
    categoria: cat,
    instrucaoImportante: String(data.instrucaoImportante || ''),
    conteudo: String(data.conteudo || ''),
    isPadrao: Boolean(data.isPadrao),
    ordem: typeof data.ordem === 'number' && Number.isFinite(data.ordem) ? data.ordem : 100,
    criadoEm: String(data.criadoEm || new Date().toISOString()),
    atualizadoEm: String(data.atualizadoEm || new Date().toISOString()),
  };
}

export function subscribeToTextTemplates(
  _uid: string,
  onData: (templates: ProcessTextTemplate[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `workspaces/${WORKSPACE_ID}/textTemplates`;
  const q = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'textTemplates'),
    where('scope', '==', WORKSPACE_ID)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => fromFirestoreTemplateDoc(d.data(), d.id))
        .sort((a, b) => a.ordem - b.ordem || a.titulo.localeCompare(b.titulo, 'pt-BR'));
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

export async function saveTextTemplateToFirestore(
  uid: string,
  template: ProcessTextTemplate
): Promise<ProcessTextTemplate> {
  const safeId = sanitizeDocId(template.id || `modelo-${Date.now()}`);
  const path = `workspaces/${WORKSPACE_ID}/textTemplates/${safeId}`;
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'textTemplates', safeId);
  const nowISO = new Date().toISOString();

  const titulo = clampStr(template.titulo.trim() || 'Modelo de Texto', 200);
  const subtitulo = clampStr(template.subtitulo.trim(), 200);
  const categoria: TextTemplateCategory = VALID_CATEGORIES.includes(template.categoria)
    ? template.categoria
    : 'OUTRO';
  const instrucaoImportante = clampStr(template.instrucaoImportante.trim(), 1000);
  const conteudo = clampStr(template.conteudo.trim(), 12000);
  const isPadrao = Boolean(template.isPadrao);
  const ordem =
    typeof template.ordem === 'number' && Number.isFinite(template.ordem)
      ? Math.min(10000, Math.max(0, Math.round(template.ordem)))
      : 100;
  const criadoEm = clampStr(template.criadoEm || nowISO, 64);

  if (!conteudo) {
    throw new Error('O conteúdo do modelo de texto não pode ficar vazio.');
  }

  try {
    if (auth.currentUser && auth.currentUser.uid === uid) {
      await ensureUserProfile(auth.currentUser);
    }
    await ensureWorkspaceRoot();

    const snap = await getDocFromServer(targetRef);
    const updatable = {
      titulo,
      subtitulo,
      categoria,
      instrucaoImportante,
      conteudo,
      isPadrao,
      ordem,
      atualizadoEm: nowISO,
    };

    if (!snap.exists()) {
      await setDoc(targetRef, {
        ...updatable,
        id: safeId,
        scope: WORKSPACE_ID,
        ownerUid: uid,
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
      titulo,
      subtitulo,
      categoria,
      instrucaoImportante,
      conteudo,
      isPadrao,
      ordem,
      criadoEm,
      atualizadoEm: nowISO,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTextTemplateFromFirestore(
  _uid: string,
  templateId: string
): Promise<void> {
  const safeId = sanitizeDocId(templateId);
  const path = `workspaces/${WORKSPACE_ID}/textTemplates/${safeId}`;
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'textTemplates', safeId);
  try {
    await deleteDoc(targetRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
