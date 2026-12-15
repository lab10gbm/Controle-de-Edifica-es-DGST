import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, cert, applicationDefault, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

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
app.use(express.json({ limit: '25mb' }));

// ---------------------------------------------------------------------------
// Fila de Recepção DGST (Tampermonkey -> App SST em Tempo Real via SSE)
// ---------------------------------------------------------------------------
const DGST_QUEUE_FILE = path.resolve(__dirname, '.dgst-inbox-queue.json');
const DGST_MAX_QUEUE_ITEMS = 3000;
const DGST_MAX_BATCH_ROWS = 2000;
const dgstSseClients = new Set();

function loadDgstQueue() {
  try {
    if (!fs.existsSync(DGST_QUEUE_FILE)) return [];
    const raw = fs.readFileSync(DGST_QUEUE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-DGST_MAX_QUEUE_ITEMS) : [];
  } catch {
    return [];
  }
}

function saveDgstQueue(items) {
  try {
    fs.writeFileSync(
      DGST_QUEUE_FILE,
      JSON.stringify(items.slice(-DGST_MAX_QUEUE_ITEMS), null, 2),
      'utf8'
    );
  } catch {
    // falha não-bloqueante em disco
  }
}

let dgstPendingQueue = loadDgstQueue();

function extractE27FromText(text) {
  if (typeof text !== 'string' || !text) return null;
  const m = text.match(/E-?27\/(\d{1,7})\/(\d{3,6})\/(\d{4})/i);
  if (!m) return null;
  const numBruto = m[1];
  const numero = parseInt(numBruto, 10) || 0;
  if (numero <= 0) return null;
  const codigo = m[2];
  const ano = m[3];
  const numPadded =
    numBruto.length >= 4 ? numBruto : String(numero).padStart(4, '0');
  return {
    numero,
    codigo,
    ano,
    e27Processo: `E27/${numPadded}/${codigo}/${ano}`,
  };
}

function extractDgstMetadataServer(payload) {
  let e27 = null;

  const directCandidates = [
    payload['Número do Processo'],
    payload.numero_processo_detectado,
    payload.numeroProcesso,
    payload.processo,
    payload.numero_processo,
  ];
  for (const cand of directCandidates) {
    if (typeof cand === 'string') {
      e27 = extractE27FromText(cand);
      if (e27) break;
    }
  }

  if (!e27 && Array.isArray(payload.processos_selecionados)) {
    for (const item of payload.processos_selecionados) {
      if (item && typeof item === 'object' && typeof item.numero_processo === 'string') {
        e27 = extractE27FromText(item.numero_processo);
        if (e27) break;
      }
    }
  }

  if (!e27 && Array.isArray(payload.processos)) {
    for (const item of payload.processos) {
      if (item && typeof item === 'object' && typeof item.numero_processo === 'string') {
        e27 = extractE27FromText(item.numero_processo);
        if (e27) break;
      }
    }
  }

  if (!e27 && payload.selecao_usuario && Array.isArray(payload.selecao_usuario.processos)) {
    for (const proc of payload.selecao_usuario.processos) {
      if (typeof proc === 'string') {
        e27 = extractE27FromText(proc);
        if (e27) break;
      }
    }
  }

  if (!e27 && Array.isArray(payload.processos_detectados)) {
    for (const proc of payload.processos_detectados) {
      if (typeof proc === 'string') {
        e27 = extractE27FromText(proc);
        if (e27) break;
      }
    }
  }

  if (!e27) {
    const textCandidates = [
      payload.texto_selecionado,
      payload.pdf_texto,
      payload.texto_pdf,
      payload.titulo_pdf,
      payload.url_pdf,
    ];
    for (const cand of textCandidates) {
      if (typeof cand === 'string' && cand) {
        e27 = extractE27FromText(cand);
        if (e27) break;
      }
    }
  }

  if (!e27) {
    for (const [k, v] of Object.entries(payload)) {
      e27 = extractE27FromText(k);
      if (e27) break;
      if (typeof v === 'string') {
        e27 = extractE27FromText(v);
        if (e27) break;
      }
    }
  }

  const daemRaw =
    (typeof payload.DAEM === 'string' && payload.DAEM.trim()) ||
    (payload.detalhe_daem &&
      typeof payload.detalhe_daem === 'object' &&
      typeof payload.detalhe_daem.DAEM === 'string' &&
      payload.detalhe_daem.DAEM.trim()) ||
    '';

  const keys = Object.keys(payload).map((k) => k.toLowerCase());
  const hasDetalheDaem =
    Boolean(payload.detalhe_daem) ||
    keys.some(
      (k) =>
        k.includes('valor previsto') ||
        k === 'receita' ||
        k.startsWith('tramitação do processo') ||
        k.startsWith('parecer do processo')
    );
  const hasDetalhe2 =
    'Documento Gerado' in payload ||
    'Data da Pronto' in payload ||
    'Data de Entrada' in payload ||
    'Analista' in payload ||
    'Tipo do Documento' in payload;
  const hasDetalhes1 =
    Array.isArray(payload.historico_pareceres) ||
    ('Nome Empresarial' in payload && !hasDetalhe2);
  const hasListaProcessos =
    payload.bloco_tipo === 'processos_lista' ||
    payload.bloco_tipo === 'pdf_relatorio' ||
    (Array.isArray(payload.processos_selecionados) && payload.processos_selecionados.length > 0) ||
    (Array.isArray(payload.processos) && payload.processos.length > 0);
  const hasPdfContent =
    payload.bloco_tipo === 'pdf_documento' ||
    payload.bloco_tipo === 'pdf_relatorio' ||
    Boolean(payload.pdf_texto || payload.texto_pdf || payload.url_pdf || payload.texto_selecionado);

  let blocoTipo = 'misto';
  if (payload.bloco_tipo === 'pdf_relatorio') {
    blocoTipo = 'pdf_relatorio';
  } else if (hasListaProcessos && !hasDetalheDaem && !hasDetalhes1 && !('Nome Empresarial' in payload) && !('Data da Pronto' in payload)) {
    blocoTipo = 'processos_lista';
  } else if (hasPdfContent && !hasDetalheDaem && !hasDetalhes1 && !hasDetalhe2) {
    blocoTipo = 'pdf_documento';
  } else if (hasDetalheDaem && !hasDetalhes1 && !hasDetalhe2) {
    blocoTipo = 'detalhe_daem';
  } else if (hasDetalhe2 && !hasDetalheDaem && !Array.isArray(payload.historico_pareceres)) {
    blocoTipo = 'detalhe_processo_2';
  } else if (hasDetalhes1 && !hasDetalheDaem && !hasDetalhe2) {
    blocoTipo = 'detalhes_processo';
  }

  return {
    blocoTipo,
    e27Processo: e27?.e27Processo || '',
    numero: e27?.numero || 0,
    codigo: e27?.codigo || '',
    ano: e27?.ano || '',
    daem: daemRaw.slice(0, 60),
  };
}

function broadcastDgstEvent(eventName, data) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const clientRes of dgstSseClients) {
    try {
      clientRes.write(frame);
    } catch {
      dgstSseClients.delete(clientRes);
    }
  }
}

app.use('/api/dgst', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-DGST-Source'
  );
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/api/dgst/health', (_req, res) => {
  res.status(200).json({
    ok: true,
    pendingCount: dgstPendingQueue.length,
    sseClients: dgstSseClients.size,
  });
});

app.get('/api/dgst/pending', (_req, res) => {
  res.status(200).json({
    success: true,
    items: dgstPendingQueue,
  });
});

app.get('/api/dgst/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  dgstSseClients.add(res);
  res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, pendingCount: dgstPendingQueue.length })}\n\n`);

  const keepAliveTimer = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAliveTimer);
      dgstSseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAliveTimer);
    dgstSseClients.delete(res);
  });
});

app.post('/api/dgst/ingest', (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({
      success: false,
      error: 'INVALID_PAYLOAD',
      message: 'Envie um objeto JSON válido extraído do DGST.',
    });
    return;
  }

  const rawPayload =
    body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? body.payload
      : body;

  if (Object.keys(rawPayload).length === 0) {
    res.status(400).json({
      success: false,
      error: 'EMPTY_PAYLOAD',
      message: 'Nenhum dado estruturado encontrado no JSON enviado.',
    });
    return;
  }

  const selectedRows = Array.isArray(rawPayload.processos_selecionados)
    ? rawPayload.processos_selecionados.filter(
        (r) => r && typeof r === 'object' && typeof r.numero_processo === 'string' && r.numero_processo.trim()
      )
    : [];
  const listRows = Array.isArray(rawPayload.processos)
    ? rawPayload.processos.filter(
        (r) => r && typeof r === 'object' && typeof r.numero_processo === 'string' && r.numero_processo.trim()
      )
    : [];
  const isDetailPayload =
    Boolean(rawPayload['Nome Empresarial']) ||
    Boolean(rawPayload.detalhe_daem) ||
    (Array.isArray(rawPayload.historico_pareceres) && rawPayload.historico_pareceres.length > 0);

  const sourceLabel = typeof body.source === 'string' ? body.source.slice(0, 80) : 'tampermonkey';
  const payloadsToQueue = [];

  if (!isDetailPayload && (selectedRows.length > 0 || listRows.length > 0)) {
    const targetRows = (selectedRows.length > 0 ? selectedRows : listRows).slice(0, DGST_MAX_BATCH_ROWS);
    const {
      processos: _ignoredFullList,
      pdf_texto: _ignoredBigPdfText,
      texto_pdf: _ignoredBigPdfTextAlias,
      ...baseWithoutFullList
    } = rawPayload;
    const isPdfReport = rawPayload.bloco_tipo === 'pdf_relatorio';
    for (const row of targetRows) {
      const statusLista = String(row.status_lista || rawPayload.status_lista || '')
        .replace(/\s*filtro:.*$/i, '')
        .trim();
      const docLista = String(row.documento || '').trim();
      const analistaLista = String(row.analista || '').trim();
      const obmLista = String(row.obm || rawPayload.OBM || '').trim();
      const bilheteLista = String(row.bilhete || '').trim();
      const tipoSolicLista = String(row.tipo_solicitacao || '').trim();
      const linhaPdf = String(row.linha_pdf || '').trim();
      const dataEntradaLista = String(row.data_entrada || '').trim();
      const dataProntoLista = String(row.data_pronto || '').trim();
      const requerenteLista = String(row.requerente || '').trim();
      const enderecoLista = String(row.endereco || '').trim();
      const municipioLista = String(row.municipio || '').trim();
      const estadoLista = String(row.estado || '').trim();
      const cepLista = String(row.cep || '').trim();
      payloadsToQueue.push({
        ...baseWithoutFullList,
        bloco_tipo: isPdfReport ? 'pdf_relatorio' : 'processos_lista',
        'Número do Processo': String(row.numero_processo).trim(),
        ...(analistaLista ? { Analista: analistaLista } : {}),
        ...(obmLista ? { OBM: obmLista } : {}),
        ...(docLista ? { 'Documento Gerado': docLista } : {}),
        ...(statusLista ? { Status: statusLista } : {}),
        ...(bilheteLista ? { bilhete_lista: bilheteLista } : {}),
        ...(tipoSolicLista ? { 'Tipo da Solicitação': tipoSolicLista } : {}),
        ...(dataEntradaLista ? { 'Data de Entrada': dataEntradaLista } : {}),
        ...(dataProntoLista ? { 'Data da Pronto': dataProntoLista } : {}),
        ...(requerenteLista ? { 'Nome Empresarial': requerenteLista } : {}),
        ...(enderecoLista ? { 'Endereço': enderecoLista } : {}),
        ...(municipioLista ? { 'Município': municipioLista } : {}),
        ...(estadoLista ? { Estado: estadoLista } : {}),
        ...(cepLista ? { CEP: cepLista } : {}),
        ...(linhaPdf ? { pdf_texto: linhaPdf } : {}),
        processos_selecionados: [row],
      });
    }
  } else {
    payloadsToQueue.push(rawPayload);
  }

  const createdItems = payloadsToQueue.map((itemPayload, idx) => {
    const meta = extractDgstMetadataServer(itemPayload);
    return {
      id: `dgst-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
      receivedAt: new Date().toISOString(),
      source: sourceLabel,
      ...meta,
      payload: itemPayload,
    };
  });

  dgstPendingQueue.push(...createdItems);
  if (dgstPendingQueue.length > DGST_MAX_QUEUE_ITEMS) {
    dgstPendingQueue = dgstPendingQueue.slice(-DGST_MAX_QUEUE_ITEMS);
  }
  saveDgstQueue(dgstPendingQueue);

  for (const createdItem of createdItems) {
    broadcastDgstEvent('dgst-ingest', createdItem);
  }

  const firstItem = createdItems[0];
  const firstDoc =
    (typeof firstItem?.payload?.['Documento Gerado'] === 'string' &&
      firstItem.payload['Documento Gerado'].trim()) ||
    '';

  res.status(201).json({
    success: true,
    count: createdItems.length,
    id: firstItem.id,
    blocoTipo: firstItem.blocoTipo,
    e27Processo: firstItem.e27Processo,
    numero: firstItem.numero,
    codigo: firstItem.codigo,
    ano: firstItem.ano,
    daem: firstItem.daem,
    documento: firstDoc,
    connectedClients: dgstSseClients.size,
    item: firstItem,
    items: createdItems,
  });
});

app.post('/api/dgst/ack/:id', (req, res) => {
  const targetId = String(req.params.id || '').trim();
  const prevLen = dgstPendingQueue.length;
  dgstPendingQueue = dgstPendingQueue.filter((item) => item.id !== targetId);
  if (dgstPendingQueue.length !== prevLen) {
    saveDgstQueue(dgstPendingQueue);
  }
  res.status(200).json({
    success: true,
    removed: prevLen - dgstPendingQueue.length,
    remaining: dgstPendingQueue.length,
  });
});

app.post('/api/dgst/ack-batch', (req, res) => {
  const ids = Array.isArray(req.body?.ids)
    ? req.body.ids.map((v) => String(v || '').trim()).filter(Boolean)
    : [];
  if (ids.length === 0) {
    res.status(200).json({
      success: true,
      removed: 0,
      remaining: dgstPendingQueue.length,
    });
    return;
  }
  const idSet = new Set(ids);
  const prevLen = dgstPendingQueue.length;
  dgstPendingQueue = dgstPendingQueue.filter((item) => !idSet.has(item.id));
  if (dgstPendingQueue.length !== prevLen) {
    saveDgstQueue(dgstPendingQueue);
  }
  res.status(200).json({
    success: true,
    removed: prevLen - dgstPendingQueue.length,
    remaining: dgstPendingQueue.length,
  });
});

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

  const { app: adminApp, error: adminError } = getFirebaseAdminApp();
  if (!adminApp) {
    res.status(503).json({
      success: false,
      error: 'FIREBASE_ADMIN_NOT_CONFIGURED',
      code: 'FIREBASE_ADMIN_NOT_CONFIGURED',
      message: adminError || 'Credencial do Firebase Admin não configurada no servidor.',
    });
    return;
  }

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

  try {
    const customToken = await getAuth(adminApp).createCustomToken(targetUid, {
      bravoAuth: true,
      rg: verifiedRg,
      name: verifiedName,
      isAdmin,
    });

    res.status(200).json({
      success: true,
      customToken,
      rg: verifiedRg,
      name: verifiedName,
      isAdmin,
    });
  } catch {
    res.status(500).json({
      success: false,
      error: 'TOKEN_MINT_FAILED',
      code: 'TOKEN_MINT_FAILED',
      message: 'Erro ao gerar token de sessão no Firebase.',
    });
  }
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
