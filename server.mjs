import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
// Carregar .env.local em desenvolvimento (sobrescreve .env)
if (process.env.NODE_ENV !== 'production' && !process.env.RENDER && !process.env.VERCEL) {
  dotenv.config({ path: new URL('.env.local', import.meta.url).pathname, override: true });
}
import { initializeApp, cert, applicationDefault, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import pg from 'pg';
import { createDgstRouter } from './src/server/dgstRoutes.mjs';
const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const distDir = path.resolve(__dirname, 'dist');
const indexHtmlPath = path.join(distDir, 'index.html');
const port = Number(process.env.PORT) || 3000;
const isDevMode = process.argv.includes('--dev');

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = 'durable-reflection-cv0ns';
try {
  if (fs.existsSync(firebaseConfigPath)) {
    const rawCfg = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));
    if (typeof rawCfg?.projectId === 'string' && rawCfg.projectId.trim()) {
      firebaseProjectId = rawCfg.projectId.trim();
    }
  }
} catch {
  // mantém fallback padrão do projeto
}

function getFirebaseAdminApp() {
  if (getApps().length > 0) {
    return { app: getApp(), error: null };
  }

  const serviceAccountJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const credentialsPath = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();

  if (serviceAccountJson) {
    try {
      const parsed = JSON.parse(serviceAccountJson);
      if (typeof parsed.private_key === 'string') {
        parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
      }
      const adminApp = initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || firebaseProjectId,
      });
      return { app: adminApp, error: null };
    } catch {
      return {
        app: null,
        error: 'FIREBASE_SERVICE_ACCOUNT_JSON inválido no servidor.',
      };
    }
  }

  if (credentialsPath) {
    const resolvedPath = path.resolve(credentialsPath);
    if (!fs.existsSync(resolvedPath)) {
      return {
        app: null,
        error: 'Arquivo indicado em GOOGLE_APPLICATION_CREDENTIALS não encontrado.',
      };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
      if (typeof parsed.private_key === 'string') {
        parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
      }
      const adminApp = initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || firebaseProjectId,
      });
      return { app: adminApp, error: null };
    } catch {
      return {
        app: null,
        error: 'Arquivo JSON de service account inválido em GOOGLE_APPLICATION_CREDENTIALS.',
      };
    }
  }

  // Fallback para Application Default Credentials apenas em ambientes gerenciados GCP/Cloud Run
  if (process.env.K_SERVICE || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT) {
    try {
      const adminApp = initializeApp({
        credential: applicationDefault(),
        projectId: firebaseProjectId,
      });
      return { app: adminApp, error: null };
    } catch {
      return {
        app: null,
        error: 'Falha ao inicializar Firebase Admin com Application Default Credentials.',
      };
    }
  }

  return {
    app: null,
    error:
      'Credencial do Firebase Admin não configurada (defina FIREBASE_SERVICE_ACCOUNT_JSON ou GOOGLE_APPLICATION_CREDENTIALS).',
  };
}

function parseBravoUrl(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function resolveTargetUid(verifiedRg) {
  // Permite mapa explícito JSON RG -> UID (ex: {"54444":"uidGoogleExistente"})
  const rawMap = (process.env.DGST_RG_UID_MAP || '').trim();
  if (rawMap) {
    try {
      const parsedMap = JSON.parse(rawMap);
      if (parsedMap && typeof parsedMap === 'object' && typeof parsedMap[verifiedRg] === 'string') {
        const mapped = parsedMap[verifiedRg].trim();
        if (mapped) return mapped;
      }
    } catch {
      // ignora JSON malformado e segue fallback
    }
  }

  const ownerRg = (process.env.DGST_OWNER_RG || '54444').trim();
  const ownerUid = (process.env.DGST_OWNER_UID || '').trim();
  if (ownerUid && verifiedRg === ownerRg) {
    return ownerUid;
  }

  const sharedUid = (process.env.DGST_SHARED_WORKSPACE_UID || '').trim();
  if (sharedUid) {
    return sharedUid;
  }

  const safeRg = verifiedRg.replace(/[^a-zA-Z0-9._-]/g, '');
  return `rg:${safeRg}`;
}

app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

// ─── Neon data-layer router ──────────────────────────────────────────────────
const rawNeonUrl = (process.env.BOLETIM_DATABASE_URL || process.env.DATABASE_URL || '').trim().replace(/^"|"$/g, '');
let neonPool = null;
if (rawNeonUrl) {
  neonPool = new Pool({
    connectionString: rawNeonUrl,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  neonPool.on('error', (err) => {
    console.error('[Neon] Pool error (non-fatal):', err.message);
  });
} else {
  console.warn('[Neon] BOLETIM_DATABASE_URL não definida — rotas /api/dgst/* retornarão 503.');
}
app.use(createDgstRouter(neonPool));
// ────────────────────────────────────────────────────────────────────────────

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.post('/api/auth/bravo-login', async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({
      success: false,
      error: 'MISSING_FIELDS',
      code: 'MISSING_FIELDS',
      message: 'Informe RG e senha.',
    });
    return;
  }

  const rawRg = body.rg;
  const rawPassword = body.password;
  const rg =
    typeof rawRg === 'string'
      ? rawRg.trim()
      : typeof rawRg === 'number' && Number.isFinite(rawRg)
      ? String(rawRg).trim()
      : '';
  const password = typeof rawPassword === 'string' ? rawPassword : '';

  if (!rg || !password) {
    res.status(400).json({
      success: false,
      error: 'MISSING_FIELDS',
      code: 'MISSING_FIELDS',
      message: 'Informe RG e senha.',
    });
    return;
  }

  const safeRg = rg.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '') || rg.replace(/[^A-Z0-9]/gi, '');
  if (rg.length > 32 || !safeRg || password.length > 256) {
    res.status(400).json({
      success: false,
      error: 'INVALID_INPUT',
      code: 'INVALID_INPUT',
      message: 'Formato de RG ou senha inválido.',
    });
    return;
  }

  const bravoBaseUrl = parseBravoUrl(process.env.BRAVO_URL);
  const bridgeSecret = (process.env.DGST_BRIDGE_SECRET || '').trim();

  if (!bravoBaseUrl || !bridgeSecret) {
    res.status(503).json({
      success: false,
      error: 'BRIDGE_NOT_CONFIGURED',
      code: 'BRIDGE_NOT_CONFIGURED',
      message: 'Ponte de autenticação Bravo não configurada no servidor.',
    });
    return;
  }

  // Firebase Admin é opcional — sem ele o login ainda funciona com sessão própria
  let bravoRes;
  let bravoText = '';
  try {
    bravoRes = await fetch(`${bravoBaseUrl}/api/dgst/verify-login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bridgeSecret}`,
      },
      body: JSON.stringify({ rg: safeRg, password }),
      signal: AbortSignal.timeout(12000),
    });
    bravoText = await bravoRes.text();
  } catch {
    res.status(502).json({
      success: false,
      error: 'BRAVO_UNREACHABLE',
      code: 'BRAVO_UNREACHABLE',
      message: 'Não foi possível conectar ao servidor do Bravo para validar o login.',
    });
    return;
  }

  let bravoData = null;
  if (bravoText) {
    try {
      bravoData = JSON.parse(bravoText);
    } catch {
      bravoData = null;
    }
  }

  if (!bravoRes.ok) {
    const code =
      (typeof bravoData?.code === 'string' && bravoData.code) ||
      (typeof bravoData?.error === 'string' && bravoData.error) ||
      'BRAVO_AUTH_FAILED';
    const message =
      (typeof bravoData?.message === 'string' && bravoData.message) ||
      (bravoRes.status === 401 && code === 'Acesso negado'
        ? 'A comunicação com o Bravo foi recusada. Verifique o segredo da ponte nos dois servidores.'
        : '') ||
      (bravoRes.status === 401
        ? 'RG ou senha inválidos.'
        : bravoRes.status === 403
        ? 'Acesso não autorizado para este RG.'
        : bravoRes.status === 404
        ? 'RG não encontrado no cadastro do Bravo.'
        : 'Falha ao validar credenciais no Bravo.');

    res.status(bravoRes.status).json({
      success: false,
      error: code,
      code,
      message,
    });
    return;
  }

  if (!bravoData || typeof bravoData !== 'object' || bravoData.success !== true || !bravoData.rg) {
    res.status(502).json({
      success: false,
      error: 'INVALID_BRAVO_RESPONSE',
      code: 'INVALID_BRAVO_RESPONSE',
      message:
        'O servidor configurado em BRAVO_URL não retornou uma resposta JSON válida em /api/dgst/verify-login. Verifique a variável BRAVO_URL.',
    });
    return;
  }

  const verifiedRg = String(bravoData.rg).trim();
  const verifiedName = String(bravoData.name || '').trim().slice(0, 160);
  const isAdmin = Boolean(bravoData.isAdmin);
  const targetUid = resolveTargetUid(verifiedRg);

  // Tentar emitir Firebase Custom Token (requer FIREBASE_SERVICE_ACCOUNT_JSON)
  // Se Firebase Admin não estiver configurado, retorna sessão própria sem custom token
  const { app: adminApp } = getFirebaseAdminApp();
  if (adminApp) {
    try {
      const customToken = await getAuth(adminApp).createCustomToken(targetUid, {
        bravoAuth: true,
        rg: verifiedRg,
        name: verifiedName,
        isAdmin,
      });
      return res.status(200).json({
        success: true,
        customToken,
        uid: targetUid,
        rg: verifiedRg,
        name: verifiedName,
        isAdmin,
      });
    } catch {
      // Firebase Admin falhou — continua para sessão própria
    }
  }

  // Sessão própria (sem Firebase): retorna uid + dados direto
  res.status(200).json({
    success: true,
    uid: targetUid,
    rg: verifiedRg,
    name: verifiedName,
    isAdmin,
  });
});

async function startServer() {
  if (isDevMode) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
      })
    );

    app.use(
      express.static(distDir, {
        index: false,
      })
    );

    app.use((_req, res) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res
          .status(503)
          .send(
            'Build não encontrado (dist/index.html). Execute "npm run build" ou "bun run build" antes de iniciar.'
          );
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Servidor online ouvindo em http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Erro ao iniciar servidor:', err);
  process.exit(1);
});
