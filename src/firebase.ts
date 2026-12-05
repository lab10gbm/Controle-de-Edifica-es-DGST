import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithCustomToken,
  signOut,
  User,
} from 'firebase/auth';
import {
  Firestore,
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

const configuredDatabaseId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? firebaseConfig.firestoreDatabaseId
    : undefined;

let dbInstance: Firestore;
try {
  dbInstance = configuredDatabaseId
    ? initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
          experimentalAutoDetectLongPolling: true,
        },
        configuredDatabaseId
      )
    : initializeFirestore(app, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
        experimentalAutoDetectLongPolling: true,
      });
} catch {
  dbInstance = configuredDatabaseId
    ? getFirestore(app, configuredDatabaseId)
    : getFirestore(app);
}

// Login Google desativado: apenas sessões via Custom Token do Bravo são aceitas quando o gate estiver ativo
export function isAuthorizedUser(user: User | null | undefined): boolean {
  if (!user || user.isAnonymous) return false;
  if (user.providerData.length === 0) {
    return Boolean(user.uid);
  }
  return false;
}

export const db = dbInstance;
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export interface BravoAuthResult {
  user: User;
  rg: string;
  name: string;
  isAdmin: boolean;
}

export class BravoAuthError extends Error {
  code: string;
  status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'BravoAuthError';
    this.code = code;
    this.status = status;
  }
}

export async function signInWithBravoRg(rg: string, password: string): Promise<BravoAuthResult> {
  const cleanRg = rg.trim();
  if (!cleanRg || !password) {
    throw new BravoAuthError('Informe o RG e a senha.', 'MISSING_FIELDS', 400);
  }

  let response: Response;
  try {
    response = await fetch('/api/auth/bravo-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ rg: cleanRg, password }),
    });
  } catch {
    throw new BravoAuthError(
      'Não foi possível conectar ao servidor de autenticação.',
      'NETWORK_ERROR',
      502
    );
  }

  const rawText = await response.text().catch(() => '');
  let payload: Record<string, any> | null = null;
  if (rawText) {
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }
  }

  if (!payload) {
    const looksLikeHtml = rawText.trim().startsWith('<');
    const diagnostic = looksLikeHtml
      ? `A rota /api/auth/bravo-login não está ativa neste ambiente (retornou HTML HTTP ${response.status}). O login por RG do Bravo exige o servidor Node (server.mjs).`
      : `Resposta inválida do servidor na rota /api/auth/bravo-login (HTTP ${response.status}).`;
    throw new BravoAuthError(diagnostic, 'INVALID_SERVER_RESPONSE', response.status || 502);
  }

  if (!response.ok || !payload?.customToken) {
    const code = String(payload?.code || payload?.error || 'BRAVO_AUTH_FAILED');
    const serverMessage = typeof payload?.message === 'string' ? payload.message : '';

    let friendlyMessage =
      serverMessage || `Falha na autenticação (HTTP ${response.status} · ${code}).`;
    if (response.status === 401 && code === 'INVALID_CREDENTIALS') {
      friendlyMessage = 'RG ou senha incorretos.';
    } else if (response.status === 401) {
      friendlyMessage =
        serverMessage || 'Acesso negado na comunicação com o servidor Bravo (verifique o segredo da ponte).';
    } else if (response.status === 403 && code === 'PASSWORD_SETUP_REQUIRED') {
      friendlyMessage =
        'Sua conta ainda usa a senha padrão inicial. Acesse o Bravo para definir sua senha pessoal antes de entrar.';
    } else if (response.status === 404 || code === 'USER_NOT_FOUND') {
      friendlyMessage = 'RG não encontrado no cadastro do Bravo.';
    } else if (response.status === 503) {
      friendlyMessage =
        serverMessage || 'A ponte de autenticação com o Bravo não está configurada no servidor.';
    }

    throw new BravoAuthError(friendlyMessage, code, response.status);
  }

  const credential = await signInWithCustomToken(auth, String(payload.customToken));
  return {
    user: credential.user,
    rg: String(payload.rg || cleanRg),
    name: String(payload.name || ''),
    isAdmin: Boolean(payload.isAdmin),
  };
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

testConnection();

export { firebaseConfig };
