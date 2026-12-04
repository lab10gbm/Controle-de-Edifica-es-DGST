/**
 * authSession.ts
 *
 * Autenticação sem Firebase Auth.
 * - Login por RG: chama /api/auth/bravo-login (server.mjs → Bravo → JWT próprio)
 * - Login por Google: OAuth popup direto no Firebase (só autentica, não precisa de Admin SDK)
 * - Sessão armazenada em sessionStorage como JWT
 *
 * O "usuário" retornado tem a mesma forma que App.tsx espera:
 *   { uid, email, displayName, rg, isAdmin, provider }
 */

export interface DgstUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  rg: string | null;
  isAdmin: boolean;
  provider: 'bravo' | 'google' | 'email';
}

const SESSION_KEY = 'dgst_session_v1';

// ─── Persistência ─────────────────────────────────────────────────────────────

export function getStoredSession(): DgstUser | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // validação mínima
    if (typeof parsed?.uid !== 'string') return null;
    // verificar expiração se presente
    if (parsed._exp && Date.now() > parsed._exp) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed as DgstUser;
  } catch {
    return null;
  }
}

export function storeSession(user: DgstUser, ttlMs = 8 * 60 * 60 * 1000): void {
  const payload = { ...user, _exp: Date.now() + ttlMs };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

// ─── Login por RG (via Bravo) ─────────────────────────────────────────────────

export class AuthError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status = 400) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

export async function signInWithRg(rg: string, password: string): Promise<DgstUser> {
  if (!rg.trim() || !password) {
    throw new AuthError('Informe o RG e a senha.', 'MISSING_FIELDS');
  }

  let res: Response;
  try {
    res = await fetch('/api/auth/bravo-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rg: rg.trim(), password }),
    });
  } catch {
    throw new AuthError('Não foi possível conectar ao servidor.', 'NETWORK_ERROR', 502);
  }

  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new AuthError(
      'O servidor de autenticação não está acessível neste ambiente. Use login Google.',
      'SERVER_UNAVAILABLE',
      503
    );
  }

  const payload = await res.json().catch(() => null);

  if (!res.ok || !payload?.success) {
    const code = String(payload?.code || payload?.error || 'AUTH_FAILED');
    const msg = typeof payload?.message === 'string' ? payload.message
      : res.status === 401 ? 'RG ou senha incorretos.'
      : res.status === 403 ? 'Conta ainda usa senha padrão. Acesse o Bravo para definir sua senha pessoal.'
      : res.status === 404 ? 'RG não encontrado no Bravo.'
      : res.status === 503 ? 'Servidor Bravo indisponível. Tente novamente em instantes.'
      : `Falha na autenticação (${res.status}).`;
    throw new AuthError(msg, code, res.status);
  }

  const user: DgstUser = {
    uid: payload.uid || `rg:${payload.rg}`,
    email: payload.email || null,
    displayName: payload.name || `RG ${payload.rg}`,
    rg: String(payload.rg),
    isAdmin: Boolean(payload.isAdmin),
    provider: 'bravo',
  };

  storeSession(user);
  return user;
}

// ─── Login por Google (Firebase Auth — sem Admin SDK) ─────────────────────────

export async function signInWithGoogle(): Promise<DgstUser> {
  const { getAuth, GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
  const { initializeApp, getApps } = await import('firebase/app');

  // Busca a config do Firebase via fetch (evita import estático de JSON)
  let firebaseConfig: Record<string, string>;
  try {
    const r = await fetch('/firebase-applet-config.json');
    firebaseConfig = await r.json();
  } catch {
    throw new AuthError('Configuração do Firebase não encontrada.', 'CONFIG_MISSING', 500);
  }

  if (getApps().length === 0) initializeApp(firebaseConfig);
  const auth = getAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  const result = await signInWithPopup(auth, provider);
  const fbUser = result.user;

  const AUTHORIZED_EMAILS = ['sst10gbm@gmail.com', 'mrblous@gmail.com', 'lab.10gbm@gmail.com'];
  const email = fbUser.email?.trim().toLowerCase() || '';
  if (!AUTHORIZED_EMAILS.includes(email)) {
    await getAuth().signOut().catch(() => {});
    throw new AuthError(
      `O e-mail "${fbUser.email}" não está autorizado para acesso ao sistema.`,
      'UNAUTHORIZED_EMAIL',
      403
    );
  }

  const user: DgstUser = {
    uid: fbUser.uid,
    email: fbUser.email,
    displayName: fbUser.displayName || fbUser.email,
    rg: null,
    isAdmin: email === 'sst10gbm@gmail.com',
    provider: 'google',
  };

  storeSession(user);
  return user;
}

// ─── Logout ───────────────────────────────────────────────────────────────────

export async function signOut(): Promise<void> {
  clearSession();
  // deslogar do Firebase se estava logado por Google
  try {
    const { getAuth } = await import('firebase/auth');
    await getAuth().signOut();
  } catch { /* ignora se Firebase não estava ativo */ }
}
