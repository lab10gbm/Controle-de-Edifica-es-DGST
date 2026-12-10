import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  AuditLog,
  BilheteItem,
  BuildingNotification,
  DgstDossierData,
  DocumentType,
  SSTProcessDetails,
} from '../types';

export const WORKSPACE_ID = 'sst_10gbm';
export const DEFAULT_OPERATOR_UID = 'sst_10gbm_direto';

export interface FiscalYearBucket {
  year: string;
  scope?: string;
  ownerUid: string;
  label: string;
}

const VALID_DOCUMENT_TYPES: DocumentType[] = [
  'Notificação',
  'Auto de Infração',
  'Notificação Preventiva',
  'Interdição',
  'TAC',
];

export function sanitizeDocId(rawId: string | undefined | null): string {
  const cleaned = String(rawId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  if (cleaned.length > 0) return cleaned;
  return `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampStr(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampUtf8Str(val: unknown, maxBytes: number): string {
  if (val === null || val === undefined) return '';
  let s = String(val);
  if (s.length > maxBytes) s = s.slice(0, maxBytes);
  const enc = new TextEncoder();
  while (s.length > 0 && enc.encode(s).length > maxBytes) {
    const excess = enc.encode(s).length - maxBytes;
    s = s.slice(0, Math.max(0, s.length - Math.max(1, Math.ceil(excess / 2))));
  }
  return s;
}

function clampStrOrNumber(val: unknown, maxLen: number): string | number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return clampStr(val, maxLen);
}

export function extractYearFromDateString(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  const isoMatch = s.match(/^(\d{4})-\d{2}-\d{2}/);
  if (isoMatch) return isoMatch[1];

  const brFullMatch = s.match(/^\d{1,2}[\/\.-]\d{1,2}[\/\.-](\d{4})$/);
  if (brFullMatch) return brFullMatch[1];

  const brShortMatch = s.match(/^\d{1,2}[\/\.-]\d{1,2}[\/\.-](\d{2})$/);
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

  if (fallbackYear && /^\d{4}$/.test(fallbackYear)) {
    return fallbackYear;
  }

  return String(new Date().getFullYear());
}

function sanitizeBilhetesList(list?: BilheteItem[]): BilheteItem[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 50).map((b, idx) => {
    const item: BilheteItem = {
      id: clampStr(b?.id || `b-${idx + 1}`, 120),
      ordem: typeof b?.ordem === 'number' && Number.isFinite(b.ordem) ? b.ordem : idx + 1,
      tipo:
        b?.tipo === 'primeiro' || b?.tipo === 'intermediario' || b?.tipo === 'ultimo'
          ? b.tipo
          : 'intermediario',
      rotulo: clampStr(b?.rotulo || 'Bilhete', 100),
      data: clampStr(b?.data || '', 40),
      dias: clampStrOrNumber(b?.dias ?? '', 20),
      statusOuParecer: clampStr(b?.statusOuParecer || '', 120),
      despacho: clampStr(b?.despacho || '', 500),
      autor: clampStr(b?.autor || '', 120),
    };
    if (b?.tipoDetalhe === 'BILHETE' || b?.tipoDetalhe === 'RETORNO') {
      item.tipoDetalhe = b.tipoDetalhe;
    }
    if (b?.dataBilheteOrigem) {
      const origem = clampStr(b.dataBilheteOrigem, 40);
      if (origem) item.dataBilheteOrigem = origem;
    }
    if (typeof b?.autoContagemDias === 'boolean') {
      item.autoContagemDias = b.autoContagemDias;
    }
    return item;
  });
}

function sanitizeDetalhesSST(raw?: SSTProcessDetails): Record<string, unknown> {
  const det = raw || {};
  const result: Record<string, unknown> = {};

  const strLimits: Array<[keyof SSTProcessDetails, number]> = [
    ['codigo', 60],
    ['dataBase', 40],
    ['entradaSST', 40],
    ['entradaOBM', 40],
    ['processoAntigo', 80],
    ['numDocAntigo', 80],
    ['envioDirDivisao', 40],
    ['situacao', 120],
    ['bilhetes', 60],
    ['aoDiretor', 120],
    ['dataAoDiretor', 60],
    ['grafico', 60],
    ['docGerado', 80],
    ['situacaoDocGerado', 80],
    ['previsaoPronto', 40],
    ['dataPronto', 40],
    ['processoSeguinte', 80],
    ['dataEntregue', 40],
    ['localizacao', 120],
    ['dataBilhete', 40],
    ['outrosBilhetes', 200],
    ['ultimoBilhete', 40],
  ];

  const strOrNumKeys: Array<keyof SSTProcessDetails> = [
    'diasEntrada',
    'diasEnvioDivisao',
    'diasBilhetes',
    'diasAoDiretor',
    'diasPrevisao',
    'diasEntrega',
    'diasEmAtraso',
    'diasNaSST',
    'noGeral',
    'diasBilhete',
    'diasUltimoBilhete',
  ];

  for (const [key, limit] of strLimits) {
    if (det[key] !== undefined && det[key] !== null) {
      const clamped = clampStr(det[key], limit);
      if (clamped.length > 0) {
        result[key] = clamped;
      }
    }
  }

  for (const key of strOrNumKeys) {
    if (det[key] !== undefined && det[key] !== null) {
      const val = clampStrOrNumber(det[key], 20);
      if (typeof val === 'number' || val.length > 0) {
        result[key] = val;
      }
    }
  }

  if (Array.isArray(det.listaBilhetes) && det.listaBilhetes.length > 0) {
    result.listaBilhetes = sanitizeBilhetesList(det.listaBilhetes);
  }

  return result;
}

function sanitizeDadosDgst(raw?: DgstDossierData): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const result: Record<string, unknown> = {};

  const strLimits: Array<[keyof DgstDossierData, number]> = [
    ['daem', 60],
    ['daemRetificado', 60],
    ['receita', 600],
    ['valorPrevisto', 40],
    ['finalidade', 240],
    ['credenciado', 200],
    ['numeroCredenciado', 60],
    ['analistaCompleto', 160],
    ['vistoriador', 160],
    ['dataVistoria', 40],
    ['tipoDocumentoGerado', 160],
    ['statusPortal', 120],
    ['parecerTexto', 2000],
    ['justificativaTexto', 2000],
    ['bilheteTexto', 2000],
    ['pdfUrl', 600],
    ['pdfTitulo', 240],
    ['pdfTextoResumo', 4000],
    ['ultimaSincronizacao', 64],
  ];

  for (const [key, limit] of strLimits) {
    const val = raw[key];
    if (typeof val === 'string') {
      const clamped = clampUtf8Str(val.trim(), limit);
      if (clamped.length > 0) {
        result[key] = clamped;
      }
    }
  }

  if (typeof raw.nomePossivelmenteTruncadoPdf === 'boolean') {
    result.nomePossivelmenteTruncadoPdf = raw.nomePossivelmenteTruncadoPdf;
  }

  if (Array.isArray(raw.historicoPareceres) && raw.historicoPareceres.length > 0) {
    result.historicoPareceres = raw.historicoPareceres.slice(0, 50).map((item) => ({
      data: clampStr(item?.data || '', 40),
      usuario: clampStr(item?.usuario || '', 120),
      analista: clampStr(item?.analista || '', 120),
      vistoriante: clampStr(item?.vistoriante || '', 120),
      enviadoPara: clampStr(item?.enviadoPara || '', 120),
    }));
  }

  if (Array.isArray(raw.documentosAnexados) && raw.documentosAnexados.length > 0) {
    result.documentosAnexados = raw.documentosAnexados.slice(0, 80).map((docItem) => ({
      nome: clampStr(docItem?.nome || '', 240),
      valor: clampStr(docItem?.valor || '', 80),
    }));
  }

  if (Array.isArray(raw.blocosRecebidos) && raw.blocosRecebidos.length > 0) {
    const cleanBlocos = raw.blocosRecebidos
      .slice(0, 10)
      .map((b) => clampStr(b, 40))
      .filter((b) => b.length > 0);
    if (cleanBlocos.length > 0) {
      result.blocosRecebidos = cleanBlocos;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function sanitizeEndereco(raw?: BuildingNotification['endereco']): Record<string, string> {
  const end = raw || { logradouro: '', numero: '', bairro: '', municipio: '' };
  const result: Record<string, string> = {
    logradouro: clampStr(end.logradouro, 240),
    numero: clampStr(end.numero, 40),
    bairro: clampStr(end.bairro, 120),
    municipio: clampStr(end.municipio, 120),
  };
  if (end.complemento) result.complemento = clampStr(end.complemento, 120);
  if (end.cep) result.cep = clampStr(end.cep, 20);
  if (end.pontoReferencia) result.pontoReferencia = clampStr(end.pontoReferencia, 200);
  return result;
}

function sanitizeProprietario(
  raw?: BuildingNotification['proprietario']
): Record<string, string> {
  const prop = raw || {
    nomeOuRazaoSocial: '',
    cpfOuCnpj: '',
    telefone: '',
    email: '',
  };
  const result: Record<string, string> = {
    nomeOuRazaoSocial: clampStr(prop.nomeOuRazaoSocial, 300),
    cpfOuCnpj: clampStr(prop.cpfOuCnpj, 32),
    telefone: clampStr(prop.telefone, 40),
    email: clampStr(prop.email, 200),
  };
  if (prop.tipoVinculo) result.tipoVinculo = clampStr(prop.tipoVinculo, 60);
  if (prop.sindicoNome) result.sindicoNome = clampStr(prop.sindicoNome, 300);
  if (prop.sindicoCpf) result.sindicoCpf = clampStr(prop.sindicoCpf, 32);
  if (prop.sindicoTelefone) result.sindicoTelefone = clampStr(prop.sindicoTelefone, 40);
  return result;
}

function sanitizeExigencias(raw?: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 100)
    .map((item) => clampStr(item, 500))
    .filter((item) => item.length > 0);
}

function sanitizeHistorico(raw?: AuditLog[]): AuditLog[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 150).map((h, idx) => ({
    id: clampStr(h?.id || `log-${idx + 1}`, 120),
    data: clampStr(h?.data || '', 40),
    autor: clampStr(h?.autor || 'Operador', 120),
    acao: clampStr(h?.acao || 'Registro', 120),
    detalhes: clampStr(h?.detalhes || '', 1000),
  }));
}

function buildUpdatableNotificationFields(
  record: BuildingNotification,
  nowISO: string
): Record<string, unknown> {
  const docType: DocumentType = VALID_DOCUMENT_TYPES.includes(record.tipoDocumento)
    ? record.tipoDocumento
    : 'Notificação';

  const numeroLimpo = Number.isFinite(Number(record.numero))
    ? Math.max(0, Number(record.numero))
    : 0;

  const result: Record<string, unknown> = {
    numero: numeroLimpo,
    processo: clampStr(record.processo || '', 64),
    codigoDocumento: clampStr(record.codigoDocumento || 'S/N', 120),
    edificacao: clampStr(record.edificacao || record.requerente || '', 300),
    requerente: clampStr(record.requerente || record.edificacao || '', 300),
    tipoProcesso: clampStr(record.tipoProcesso || '', 120),
    origem: clampStr(record.origem || '', 160),
    status: clampStr(record.status || 'EM ANÁLISE', 120),
    tipoDocumento: docType,
    obm: clampStr(record.obm || '', 160),
    dataExpedicao: clampStr(record.dataExpedicao || '', 40),
    dataEntrada: clampStr(record.dataEntrada || record.dataExpedicao || '', 40),
    dataValidade: record.dataValidade ? clampStr(record.dataValidade, 40) : null,
    dataTramite: record.dataTramite ? clampStr(record.dataTramite, 40) : null,
    oculto: Boolean(record.oculto),
    detalhesSST: sanitizeDetalhesSST(record.detalhesSST),
    endereco: sanitizeEndereco(record.endereco),
    proprietario: sanitizeProprietario(record.proprietario),
    fiscalResponsavel: clampStr(record.fiscalResponsavel || '', 160),
    matriculaFiscal: clampStr(record.matriculaFiscal || '', 60),
    processoAdministrativo: clampStr(record.processoAdministrativo || '', 120),
    exigencias: sanitizeExigencias(record.exigencias),
    observacoes: clampStr(record.observacoes || '', 4000),
    historico: sanitizeHistorico(record.historico),
    atualizadoEm: clampStr(record.atualizadoEm || nowISO, 64),
  };

  if (record.requerenteCpfCnpj && String(record.requerenteCpfCnpj).trim().length > 0) {
    result.requerenteCpfCnpj = clampStr(String(record.requerenteCpfCnpj).trim(), 32);
  }

  const sanitizedDgst = sanitizeDadosDgst(record.dadosDgst);
  if (sanitizedDgst) {
    result.dadosDgst = sanitizedDgst;
  }

  return result;
}

function fromFirestoreDoc(data: Record<string, any>, docId: string, yearId: string): BuildingNotification {
  return {
    id: docId,
    scope: typeof data.scope === 'string' ? data.scope : WORKSPACE_ID,
    ownerUid: data.ownerUid,
    anoExercicio: yearId,
    numero: typeof data.numero === 'number' ? data.numero : 0,
    processo: data.processo || undefined,
    codigoDocumento: data.codigoDocumento || 'S/N',
    edificacao: data.edificacao || '',
    requerente: data.requerente || data.edificacao || '',
    requerenteCpfCnpj: data.requerenteCpfCnpj || '',
    tipoProcesso: data.tipoProcesso || '',
    origem: data.origem || '',
    status: data.status || 'EM ANÁLISE',
    tipoDocumento: (VALID_DOCUMENT_TYPES.includes(data.tipoDocumento)
      ? data.tipoDocumento
      : 'Notificação') as DocumentType,
    obm: data.obm || '',
    dataExpedicao: data.dataExpedicao || '',
    dataEntrada: data.dataEntrada || data.dataExpedicao || '',
    dataValidade: data.dataValidade ?? null,
    dataTramite: data.dataTramite ?? null,
    oculto: Boolean(data.oculto),
    detalhesSST: data.detalhesSST || {},
    ...(data.dadosDgst && typeof data.dadosDgst === 'object' ? { dadosDgst: data.dadosDgst } : {}),
    endereco: data.endereco || { logradouro: '', numero: '', bairro: '', municipio: '' },
    proprietario: data.proprietario || {
      nomeOuRazaoSocial: '',
      cpfOuCnpj: '',
      telefone: '',
      email: '',
    },
    fiscalResponsavel: data.fiscalResponsavel || '',
    matriculaFiscal: data.matriculaFiscal || '',
    processoAdministrativo: data.processoAdministrativo || undefined,
    exigencias: Array.isArray(data.exigencias) ? data.exigencias : [],
    observacoes: data.observacoes || '',
    historico: Array.isArray(data.historico) ? data.historico : [],
    criadoEm: data.criadoEm || new Date().toISOString(),
    atualizadoEm: data.atualizadoEm || new Date().toISOString(),
  };
}

export interface BravoUserClaims {
  rg?: string;
  name?: string;
  isAdmin?: boolean;
}

export async function ensureUserProfile(
  user: User,
  bravoClaims?: BravoUserClaims
): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  try {
    const snap = await getDocFromServer(userRef);
    const email = clampStr(user.email || '', 200);
    const fallbackLabel = bravoClaims?.rg ? `RG ${bravoClaims.rg}` : 'Operador SST';
    const displayName = clampStr(
      bravoClaims?.name || user.displayName || user.email || fallbackLabel,
      160
    );
    const photoURL = user.photoURL ? clampStr(user.photoURL, 500) : undefined;

    if (!snap.exists()) {
      const isGoogleAdmin = email.toLowerCase() === 'sst10gbm@gmail.com' && user.emailVerified;
      const role = isGoogleAdmin || bravoClaims?.isAdmin ? 'admin' : 'operator';
      const payload: Record<string, unknown> = {
        uid: user.uid,
        email,
        displayName,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      await setDoc(userRef, payload);
    } else {
      const existing = snap.data() as Record<string, any>;
      const nextEmail = email || clampStr(existing.email || '', 200);
      const nextDisplayName =
        bravoClaims?.name || user.displayName
          ? displayName
          : clampStr(existing.displayName || displayName, 160);

      const isGoogleAdmin = nextEmail.toLowerCase() === 'sst10gbm@gmail.com' && user.emailVerified;
      const resolvedRole =
        existing.role === 'admin' || existing.role === 'operator'
          ? existing.role
          : isGoogleAdmin || bravoClaims?.isAdmin
            ? 'admin'
            : 'operator';
      const hasValidCreatedAt = isFirestoreTimestampLike(existing.createdAt);

      if (
        existing.email !== nextEmail ||
        existing.displayName !== nextDisplayName ||
        (photoURL && existing.photoURL !== photoURL) ||
        existing.uid !== user.uid ||
        !hasValidCreatedAt ||
        (existing.role !== 'admin' && existing.role !== 'operator')
      ) {
        const updatePayload: Record<string, unknown> = {
          email: nextEmail,
          displayName: nextDisplayName,
          updatedAt: serverTimestamp(),
        };
        if (photoURL) updatePayload.photoURL = photoURL;
        try {
          await updateDoc(userRef, updatePayload);
        } catch (updateErr) {
          const repairPayload: Record<string, unknown> = {
            uid: user.uid,
            email: nextEmail,
            displayName: nextDisplayName,
            role: resolvedRole,
            createdAt: hasValidCreatedAt ? existing.createdAt : serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (photoURL) {
            repairPayload.photoURL = photoURL;
          } else if (typeof existing.photoURL === 'string' && existing.photoURL) {
            repairPayload.photoURL = clampStr(existing.photoURL, 500);
          }
          try {
            await setDoc(userRef, repairPayload);
          } catch {
            throw updateErr;
          }
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

let workspaceVerified = false;

export async function ensureWorkspaceRoot(): Promise<void> {
  if (workspaceVerified) return;
  const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
  const path = `workspaces/${WORKSPACE_ID}`;
  try {
    const snap = await getDocFromServer(wsRef);
    if (!snap.exists()) {
      await setDoc(wsRef, {
        id: WORKSPACE_ID,
        scope: WORKSPACE_ID,
        nome: 'SST - 10º GBM (Angra dos Reis)',
        unidade: '10º GBM',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    workspaceVerified = true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function ensureYearBucket(uid: string, yearId: string): Promise<void> {
  if (!/^\d{4}$/.test(yearId)) {
    throw new Error(`Ano de exercício inválido: ${yearId}`);
  }
  await ensureWorkspaceRoot();
  const yearRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId);
  const path = `workspaces/${WORKSPACE_ID}/years/${yearId}`;
  try {
    const snap = await getDocFromServer(yearRef);
    if (!snap.exists()) {
      if (auth.currentUser && auth.currentUser.uid === uid) {
        await ensureUserProfile(auth.currentUser);
      }
      await setDoc(yearRef, {
        year: yearId,
        scope: WORKSPACE_ID,
        ownerUid: uid,
        label: `Exercício ${yearId}`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchYearBucketsOnce(
  _uid: string,
  preferServer = false
): Promise<string[]> {
  const path = `workspaces/${WORKSPACE_ID}/years`;
  const q = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'years'),
    where('scope', '==', WORKSPACE_ID)
  );
  try {
    const snapshot = preferServer
      ? await getDocsFromServer(q).catch(() => getDocs(q))
      : await getDocs(q);
    return snapshot.docs
      .map((d) => String(d.data()?.year || d.id))
      .filter((y) => /^\d{4}$/.test(y))
      .sort();
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchNotificationsForYearOnce(
  _uid: string,
  yearId: string,
  preferServer = false
): Promise<BuildingNotification[]> {
  const path = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications`;
  const q = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
    where('scope', '==', WORKSPACE_ID)
  );
  try {
    const snapshot = preferServer
      ? await getDocsFromServer(q).catch(() => getDocs(q))
      : await getDocs(q);
    return snapshot.docs.map((d) => fromFirestoreDoc(d.data(), d.id, yearId));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface FirestoreCollectionCheck {
  label: string;
  path: string;
  count: number;
  error?: string;
}

export interface FirestoreDiagnosticReport {
  checkedAt: string;
  uid: string;
  userDocExists: boolean;
  userDocError?: string;
  yearsFound: string[];
  checks: FirestoreCollectionCheck[];
  bravoRg54444Exists?: boolean | null;
}

export async function runFirestoreDiagnostic(
  uid: string,
  isAdmin: boolean
): Promise<FirestoreDiagnosticReport> {
  const checks: FirestoreCollectionCheck[] = [];
  let userDocExists = false;
  let userDocError: string | undefined;

  if (auth.currentUser && auth.currentUser.uid === uid) {
    try {
      const userSnap = await getDocFromServer(doc(db, 'users', uid));
      userDocExists = userSnap.exists();
    } catch (err) {
      userDocError = err instanceof Error ? err.message : String(err);
    }
  }

  let yearsFound: string[] = [];
  try {
    const yearsSnap = await getDocsFromServer(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'years'), where('scope', '==', WORKSPACE_ID))
    );
    yearsFound = yearsSnap.docs
      .map((d) => String(d.data()?.year || d.id))
      .filter((y) => /^\d{4}$/.test(y))
      .sort();
    checks.push({
      label: 'Anos (years)',
      path: `workspaces/${WORKSPACE_ID}/years`,
      count: yearsSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'Anos (years)',
      path: `workspaces/${WORKSPACE_ID}/years`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const currentYr = String(new Date().getFullYear());
  const yearsToProbe = Array.from(
    new Set([...yearsFound, '2024', '2025', '2026', '2027', currentYr])
  )
    .filter((y) => /^\d{4}$/.test(y))
    .sort();

  for (const yr of yearsToProbe) {
    const path = `workspaces/${WORKSPACE_ID}/years/${yr}/notifications`;
    try {
      const snap = await getDocsFromServer(
        query(
          collection(db, 'workspaces', WORKSPACE_ID, 'years', yr, 'notifications'),
          where('scope', '==', WORKSPACE_ID)
        )
      );
      checks.push({
        label: `Processos ${yr}`,
        path,
        count: snap.size,
      });
    } catch (err) {
      checks.push({
        label: `Processos ${yr}`,
        path,
        count: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  try {
    const fiscSnap = await getDocsFromServer(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes'),
        where('scope', '==', WORKSPACE_ID)
      )
    );
    checks.push({
      label: 'Fiscalizações',
      path: `workspaces/${WORKSPACE_ID}/fiscalizacoes`,
      count: fiscSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'Fiscalizações',
      path: `workspaces/${WORKSPACE_ID}/fiscalizacoes`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const tplSnap = await getDocsFromServer(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'textTemplates'),
        where('scope', '==', WORKSPACE_ID)
      )
    );
    checks.push({
      label: 'Modelos de Textos',
      path: `workspaces/${WORKSPACE_ID}/textTemplates`,
      count: tplSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'Modelos de Textos',
      path: `workspaces/${WORKSPACE_ID}/textTemplates`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const minSnap = await getDocsFromServer(
      query(collection(db, 'minutasAndamento'), where('scope', '==', WORKSPACE_ID))
    );
    checks.push({
      label: 'Minutas Compartilhadas',
      path: 'minutasAndamento',
      count: minSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'Minutas Compartilhadas',
      path: 'minutasAndamento',
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  let bravoRg54444Exists: boolean | null | undefined;
  if (auth.currentUser && isAdmin && uid !== 'rg:54444') {
    try {
      const rgSnap = await getDocFromServer(doc(db, 'users', 'rg:54444'));
      bravoRg54444Exists = rgSnap.exists();
    } catch {
      bravoRg54444Exists = null;
    }
  }

  return {
    checkedAt: new Date().toLocaleTimeString('pt-BR'),
    uid,
    userDocExists,
    userDocError,
    yearsFound,
    checks,
    bravoRg54444Exists,
  };
}

export function subscribeToYearBuckets(
  _uid: string,
  onData: (years: string[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `workspaces/${WORKSPACE_ID}/years`;
  const q = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'years'),
    where('scope', '==', WORKSPACE_ID)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const years = snapshot.docs
        .map((d) => String(d.data()?.year || d.id))
        .filter((y) => /^\d{4}$/.test(y))
        .sort();
      onData(years);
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

export function subscribeToNotificationsForYear(
  _uid: string,
  yearId: string,
  onData: (records: BuildingNotification[]) => void,
  onError?: (err: Error) => void,
  onMeta?: (info: { fromCache: boolean; count: number }) => void
): Unsubscribe {
  const path = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications`;
  const q = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
    where('scope', '==', WORKSPACE_ID)
  );
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const items = snapshot.docs.map((d) => fromFirestoreDoc(d.data(), d.id, yearId));
      onMeta?.({ fromCache: snapshot.metadata.fromCache, count: items.length });
      if (!snapshot.metadata.fromCache || items.length > 0) {
        onData(items);
      }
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

const ALLOWED_NOTIFICATION_KEYS = new Set([
  'id',
  'scope',
  'ownerUid',
  'anoExercicio',
  'numero',
  'processo',
  'codigoDocumento',
  'edificacao',
  'requerente',
  'requerenteCpfCnpj',
  'tipoProcesso',
  'origem',
  'status',
  'tipoDocumento',
  'obm',
  'dataExpedicao',
  'dataEntrada',
  'dataValidade',
  'dataTramite',
  'oculto',
  'detalhesSST',
  'dadosDgst',
  'endereco',
  'proprietario',
  'fiscalResponsavel',
  'matriculaFiscal',
  'processoAdministrativo',
  'exigencias',
  'observacoes',
  'historico',
  'criadoEm',
  'atualizadoEm',
  'createdAt',
  'updatedAt',
]);

const REQUIRED_NOTIFICATION_KEYS = [
  'id',
  'scope',
  'ownerUid',
  'anoExercicio',
  'numero',
  'processo',
  'codigoDocumento',
  'edificacao',
  'requerente',
  'tipoProcesso',
  'origem',
  'status',
  'tipoDocumento',
  'obm',
  'dataExpedicao',
  'dataEntrada',
  'dataValidade',
  'dataTramite',
  'oculto',
  'detalhesSST',
  'endereco',
  'proprietario',
  'fiscalResponsavel',
  'matriculaFiscal',
  'processoAdministrativo',
  'exigencias',
  'observacoes',
  'historico',
  'criadoEm',
  'atualizadoEm',
  'createdAt',
  'updatedAt',
];

function isFirestoreTimestampLike(val: unknown): boolean {
  return Boolean(
    val &&
      typeof val === 'object' &&
      typeof (val as { toMillis?: unknown }).toMillis === 'function'
  );
}

const ALLOWED_DETALHES_SST_KEYS = new Set([
  'codigo', 'dataBase', 'entradaSST', 'entradaOBM', 'diasEntrada',
  'processoAntigo', 'numDocAntigo', 'envioDirDivisao', 'diasEnvioDivisao',
  'situacao', 'bilhetes', 'diasBilhetes', 'aoDiretor', 'dataAoDiretor',
  'diasAoDiretor', 'grafico', 'docGerado', 'situacaoDocGerado',
  'previsaoPronto', 'diasPrevisao', 'dataPronto', 'processoSeguinte',
  'dataEntregue', 'diasEntrega', 'diasEmAtraso', 'diasNaSST', 'noGeral',
  'localizacao', 'dataBilhete', 'diasBilhete', 'outrosBilhetes',
  'ultimoBilhete', 'diasUltimoBilhete', 'listaBilhetes',
]);

const ALLOWED_DADOS_DGST_KEYS = new Set([
  'daem', 'daemRetificado', 'receita', 'valorPrevisto', 'finalidade',
  'credenciado', 'numeroCredenciado', 'analistaCompleto', 'vistoriador',
  'dataVistoria', 'tipoDocumentoGerado', 'statusPortal', 'parecerTexto',
  'justificativaTexto', 'bilheteTexto', 'historicoPareceres',
  'documentosAnexados', 'blocosRecebidos', 'pdfUrl', 'pdfTitulo',
  'pdfTextoResumo', 'nomePossivelmenteTruncadoPdf', 'ultimaSincronizacao',
]);

const ALLOWED_ENDERECO_KEYS = new Set([
  'logradouro', 'numero', 'complemento', 'bairro', 'municipio', 'cep', 'pontoReferencia',
]);

const ALLOWED_PROPRIETARIO_KEYS = new Set([
  'nomeOuRazaoSocial', 'cpfOuCnpj', 'telefone', 'email',
  'tipoVinculo', 'sindicoNome', 'sindicoCpf', 'sindicoTelefone',
]);

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function findNotificationRuleViolations(
  data: Record<string, unknown>,
  uid: string,
  yearId: string,
  docId: string
): string[] {
  const violations: string[] = [];
  if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(uid)) violations.push('invalid_uid');
  if (!/^[0-9]{4}$/.test(yearId)) violations.push('invalid_yearId');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(docId)) violations.push('invalid_docId');

  for (const reqKey of REQUIRED_NOTIFICATION_KEYS) {
    if (reqKey === 'createdAt' || reqKey === 'updatedAt') continue;
    if (!(reqKey in data)) violations.push(`missing:${reqKey}`);
  }
  for (const key of Object.keys(data)) {
    if (!ALLOWED_NOTIFICATION_KEYS.has(key)) violations.push(`extra:${key}`);
  }

  if (data.id !== docId) violations.push('mismatch:id');
  if (data.scope !== WORKSPACE_ID) violations.push('mismatch:scope');
  if (typeof data.ownerUid !== 'string' || !/^[a-zA-Z0-9_:-]{1,128}$/.test(data.ownerUid)) {
    violations.push('invalid:ownerUid');
  }
  if (data.anoExercicio !== yearId) violations.push('mismatch:anoExercicio');
  if (typeof data.numero !== 'number' || !Number.isFinite(data.numero) || data.numero < 0) {
    violations.push('invalid:numero');
  }

  const utf8Len = (s: string) => new TextEncoder().encode(s).length;
  const checkStr = (field: string, max: number) => {
    const val = data[field];
    if (typeof val !== 'string' || val.length > max) {
      violations.push(`invalid:${field}`);
    } else if (utf8Len(val) > max) {
      violations.push(`utf8:${field}:${utf8Len(val)}>${max}`);
    }
  };
  checkStr('processo', 64);
  checkStr('codigoDocumento', 120);
  checkStr('edificacao', 300);
  checkStr('requerente', 300);
  if ('requerenteCpfCnpj' in data) {
    if (typeof data.requerenteCpfCnpj !== 'string' || data.requerenteCpfCnpj.length > 32) {
      violations.push('invalid:requerenteCpfCnpj');
    } else if (utf8Len(data.requerenteCpfCnpj) > 32) {
      violations.push(`utf8:requerenteCpfCnpj:${utf8Len(data.requerenteCpfCnpj)}>32`);
    }
  }
  checkStr('tipoProcesso', 120);
  checkStr('origem', 160);
  checkStr('status', 120);
  if (typeof data.tipoDocumento !== 'string' || !VALID_DOCUMENT_TYPES.includes(data.tipoDocumento as DocumentType)) {
    violations.push('invalid:tipoDocumento');
  }
  checkStr('obm', 160);
  checkStr('dataExpedicao', 40);
  checkStr('dataEntrada', 40);
  if (data.dataValidade !== null && (typeof data.dataValidade !== 'string' || data.dataValidade.length > 40 || utf8Len(data.dataValidade) > 40)) {
    violations.push('invalid:dataValidade');
  }
  if (data.dataTramite !== null && (typeof data.dataTramite !== 'string' || data.dataTramite.length > 40 || utf8Len(data.dataTramite) > 40)) {
    violations.push('invalid:dataTramite');
  }
  if (typeof data.oculto !== 'boolean') violations.push('invalid:oculto');
  checkStr('fiscalResponsavel', 160);
  checkStr('matriculaFiscal', 60);
  checkStr('processoAdministrativo', 120);
  checkStr('observacoes', 4000);
  checkStr('criadoEm', 64);
  checkStr('atualizadoEm', 64);

  if (!isPlainObject(data.detalhesSST)) {
    violations.push('invalid:detalhesSST');
  } else {
    const det = data.detalhesSST;
    const detKeys = Object.keys(det);
    if (detKeys.length > 34) violations.push('invalid:detalhesSST_size');
    for (const k of detKeys) {
      if (!ALLOWED_DETALHES_SST_KEYS.has(k)) violations.push(`invalid:detalhesSST_key:${k}`);
    }
    if ('situacao' in det && (typeof det.situacao !== 'string' || det.situacao.length > 120 || utf8Len(det.situacao) > 120)) {
      violations.push('invalid:detalhesSST.situacao');
    }
    if ('dataPronto' in det && (typeof det.dataPronto !== 'string' || det.dataPronto.length > 40 || utf8Len(det.dataPronto) > 40)) {
      violations.push('invalid:detalhesSST.dataPronto');
    }
    if ('listaBilhetes' in det) {
      if (!Array.isArray(det.listaBilhetes) || det.listaBilhetes.length > 50) {
        violations.push('invalid:detalhesSST.listaBilhetes');
      } else if (det.listaBilhetes.length > 0 && !isPlainObject(det.listaBilhetes[0])) {
        violations.push('invalid:detalhesSST.listaBilhetes[0]');
      }
    }
  }

  if ('dadosDgst' in data) {
    if (!isPlainObject(data.dadosDgst)) {
      violations.push('invalid:dadosDgst');
    } else {
      const dgst = data.dadosDgst;
      const dgstKeys = Object.keys(dgst);
      if (dgstKeys.length > 23) violations.push('invalid:dadosDgst_size');
      for (const k of dgstKeys) {
        if (!ALLOWED_DADOS_DGST_KEYS.has(k)) violations.push(`extra:dadosDgst.${k}`);
      }
      const dgstStrLimits: Record<string, number> = {
        daem: 60,
        daemRetificado: 60,
        receita: 600,
        valorPrevisto: 40,
        finalidade: 240,
        credenciado: 200,
        numeroCredenciado: 60,
        analistaCompleto: 160,
        vistoriador: 160,
        dataVistoria: 40,
        tipoDocumentoGerado: 160,
        statusPortal: 120,
        parecerTexto: 2000,
        justificativaTexto: 2000,
        bilheteTexto: 2000,
        pdfUrl: 600,
        pdfTitulo: 240,
        pdfTextoResumo: 4000,
        ultimaSincronizacao: 64,
      };
      for (const [k, max] of Object.entries(dgstStrLimits)) {
        if (k in dgst && (typeof dgst[k] !== 'string' || (dgst[k] as string).length > max || utf8Len(dgst[k] as string) > max)) {
          violations.push(`invalid:dadosDgst.${k}`);
        }
      }
      if ('nomePossivelmenteTruncadoPdf' in dgst && typeof dgst.nomePossivelmenteTruncadoPdf !== 'boolean') {
        violations.push('invalid:dadosDgst.nomePossivelmenteTruncadoPdf');
      }
      if ('historicoPareceres' in dgst) {
        if (!Array.isArray(dgst.historicoPareceres) || dgst.historicoPareceres.length > 50) {
          violations.push('invalid:dadosDgst.historicoPareceres');
        } else if (dgst.historicoPareceres.length > 0 && !isPlainObject(dgst.historicoPareceres[0])) {
          violations.push('invalid:dadosDgst.historicoPareceres[0]');
        }
      }
      if ('documentosAnexados' in dgst) {
        if (!Array.isArray(dgst.documentosAnexados) || dgst.documentosAnexados.length > 80) {
          violations.push('invalid:dadosDgst.documentosAnexados');
        } else if (dgst.documentosAnexados.length > 0 && !isPlainObject(dgst.documentosAnexados[0])) {
          violations.push('invalid:dadosDgst.documentosAnexados[0]');
        }
      }
      if ('blocosRecebidos' in dgst) {
        if (!Array.isArray(dgst.blocosRecebidos) || dgst.blocosRecebidos.length > 10) {
          violations.push('invalid:dadosDgst.blocosRecebidos');
        } else if (
          dgst.blocosRecebidos.length > 0 &&
          (typeof dgst.blocosRecebidos[0] !== 'string' || dgst.blocosRecebidos[0].length > 40)
        ) {
          violations.push('invalid:dadosDgst.blocosRecebidos[0]');
        }
      }
    }
  }

  if (!isPlainObject(data.endereco)) {
    violations.push('invalid:endereco');
  } else {
    const end = data.endereco;
    for (const req of ['logradouro', 'numero', 'bairro', 'municipio']) {
      if (!(req in end)) violations.push(`missing:endereco.${req}`);
    }
    for (const k of Object.keys(end)) {
      if (!ALLOWED_ENDERECO_KEYS.has(k)) violations.push(`extra:endereco.${k}`);
    }
    const endLimits: Record<string, number> = {
      logradouro: 240,
      numero: 40,
      complemento: 120,
      bairro: 120,
      municipio: 120,
      cep: 20,
      pontoReferencia: 200,
    };
    for (const [k, max] of Object.entries(endLimits)) {
      if (k in end && (typeof end[k] !== 'string' || (end[k] as string).length > max || utf8Len(end[k] as string) > max)) {
        violations.push(`invalid:endereco.${k}`);
      }
    }
  }

  if (!isPlainObject(data.proprietario)) {
    violations.push('invalid:proprietario');
  } else {
    const prop = data.proprietario;
    for (const req of ['nomeOuRazaoSocial', 'cpfOuCnpj', 'telefone', 'email']) {
      if (!(req in prop)) violations.push(`missing:proprietario.${req}`);
    }
    for (const k of Object.keys(prop)) {
      if (!ALLOWED_PROPRIETARIO_KEYS.has(k)) violations.push(`extra:proprietario.${k}`);
    }
    const propLimits: Record<string, number> = {
      nomeOuRazaoSocial: 300,
      cpfOuCnpj: 32,
      telefone: 40,
      email: 200,
      tipoVinculo: 60,
      sindicoNome: 300,
      sindicoCpf: 32,
      sindicoTelefone: 40,
    };
    for (const [k, max] of Object.entries(propLimits)) {
      if (k in prop && (typeof prop[k] !== 'string' || (prop[k] as string).length > max || utf8Len(prop[k] as string) > max)) {
        violations.push(`invalid:proprietario.${k}`);
      }
    }
  }

  if (!Array.isArray(data.exigencias) || data.exigencias.length > 100) {
    violations.push('invalid:exigencias');
  } else if (data.exigencias.length > 0 && (typeof data.exigencias[0] !== 'string' || data.exigencias[0].length > 500 || utf8Len(data.exigencias[0]) > 500)) {
    violations.push('invalid:exigencias[0]');
  }

  if (!Array.isArray(data.historico) || data.historico.length > 150) {
    violations.push('invalid:historico');
  } else if (data.historico.length > 0 && !isPlainObject(data.historico[0])) {
    violations.push('invalid:historico[0]');
  }

  return violations;
}

async function updateNotificationDocWithRepair(
  uid: string,
  yearId: string,
  docId: string,
  updatable: Record<string, unknown>,
  fallbackRecord: BuildingNotification,
  nowISO: string
): Promise<void> {
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', docId);
  try {
    await updateDoc(targetRef, {
      ...updatable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    const msg = error instanceof Error ? error.message : String(error);
    const isRecoverableRuleOrMissing =
      code === 'permission-denied' ||
      code === 'not-found' ||
      msg.includes('Missing or insufficient permissions') ||
      msg.includes('No document to update');

    if (!isRecoverableRuleOrMissing) {
      throw error;
    }

    let repairStep = 'refreshToken';
    let existingDiag = '';
    try {
      let tokenInfoDiag = 'token=none';
      if (auth.currentUser) {
        await auth.currentUser.getIdToken(true).catch(() => undefined);
        const tokenRes = await auth.currentUser.getIdTokenResult().catch(() => null);
        if (tokenRes) {
          const claims = tokenRes.claims || {};
          tokenInfoDiag = `tokenEmail=${String(claims.email || '')};tokenVerified=${String(claims.email_verified)};provider=${String(tokenRes.signInProvider || '')}`;
        }
      }

      repairStep = 'getDocFromServer';
      const snap = await getDocFromServer(targetRef);
      if (!snap.exists()) {
        const missingDocCandidate: Record<string, unknown> = {
          ...updatable,
          id: docId,
          scope: WORKSPACE_ID,
          ownerUid: uid,
          anoExercicio: yearId,
          criadoEm: clampStr(fallbackRecord.criadoEm || nowISO, 64),
        };
        const missingViolations = findNotificationRuleViolations(
          missingDocCandidate,
          uid,
          yearId,
          docId
        );
        if (missingViolations.length > 0) {
          throw new Error(`${msg} [violations=${missingViolations.join(',')}]`);
        }

        repairStep = 'setDoc_missing';
        await setDoc(targetRef, {
          ...missingDocCandidate,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const existingData = snap.data() as Record<string, any>;
      const missingExisting = REQUIRED_NOTIFICATION_KEYS.filter((k) => !(k in existingData));
      const extraExisting = Object.keys(existingData).filter((k) => !ALLOWED_NOTIFICATION_KEYS.has(k));
      const hasValidTs = isFirestoreTimestampLike(existingData.createdAt);
      const detObj = isPlainObject(updatable.detalhesSST) ? updatable.detalhesSST : {};
      const exigArr = Array.isArray(updatable.exigencias) ? updatable.exigencias : [];
      const histArr = Array.isArray(updatable.historico) ? updatable.historico : [];
      const bilArr = Array.isArray(detObj.listaBilhetes) ? detObj.listaBilhetes : [];

      const resolvedOwnerUid = clampStr(
        (typeof existingData.ownerUid === 'string' && existingData.ownerUid) ||
          fallbackRecord.ownerUid ||
          uid,
        128
      );

      const resolvedCriadoEm = clampStr(
        (typeof existingData.criadoEm === 'string' && existingData.criadoEm) ||
          fallbackRecord.criadoEm ||
          nowISO,
        64
      );

      const candidateDoc: Record<string, unknown> = {
        ...updatable,
        id: docId,
        scope: WORKSPACE_ID,
        ownerUid: resolvedOwnerUid,
        anoExercicio: yearId,
        criadoEm: resolvedCriadoEm,
      };

      const changedKeys = Array.from(
        new Set([...Object.keys(existingData), ...Object.keys(candidateDoc)])
      ).filter((k) => {
        if (k === 'createdAt' || k === 'updatedAt') return false;
        try {
          return JSON.stringify(existingData[k]) !== JSON.stringify(candidateDoc[k]);
        } catch {
          return true;
        }
      });

      const endObj = isPlainObject(updatable.endereco) ? updatable.endereco : {};
      const propObj = isPlainObject(updatable.proprietario) ? updatable.proprietario : {};
      const hist0Keys = histArr.length > 0 && isPlainObject(histArr[0]) ? Object.keys(histArr[0]).length : -1;
      const bil0Keys = bilArr.length > 0 && isPlainObject(bilArr[0]) ? Object.keys(bilArr[0]).length : -1;

      existingDiag = [
        `idMatch=${existingData.id === docId}`,
        `ownerMatch=${existingData.ownerUid === uid}`,
        `yearMatch=${existingData.anoExercicio === yearId}`,
        `ts=${hasValidTs}`,
        `tsSec=${hasValidTs ? String((existingData.createdAt as { seconds?: unknown }).seconds ?? '') : 'none'}`,
        `exUpdatedAt=${isFirestoreTimestampLike(existingData.updatedAt)}`,
        `authMatch=${auth.currentUser?.uid === uid}:${Boolean(auth.currentUser?.emailVerified)}`,
        tokenInfoDiag,
        `exReqCpf=${'requerenteCpfCnpj' in existingData}`,
        `exStatus=${typeof existingData.status === 'string' ? existingData.status : typeof existingData.status}`,
        `exCriado=${typeof existingData.criadoEm === 'string' ? existingData.criadoEm.length : typeof existingData.criadoEm}`,
        `candNum=${typeof updatable.numero}:${String(updatable.numero)}`,
        `candDocType=${String(updatable.tipoDocumento)}`,
        `candDet=${Object.keys(detObj).length}(sit=${typeof detObj.situacao === 'string' ? detObj.situacao.length : -1},pr=${typeof detObj.dataPronto === 'string' ? detObj.dataPronto.length : -1},bil0=${bil0Keys})`,
        `candEnd=${Object.keys(endObj).join(',')}`,
        `candProp=${Object.keys(propObj).join(',')}`,
        `candDates=${typeof updatable.dataExpedicao}:${String(updatable.dataExpedicao).length}/${typeof updatable.dataEntrada}:${String(updatable.dataEntrada).length}/${updatable.dataValidade === null ? 'null' : String(updatable.dataValidade).length}/${updatable.dataTramite === null ? 'null' : String(updatable.dataTramite).length}`,
        `candBil=${bilArr.length}`,
        `candExig=${exigArr.length}`,
        `candHist=${histArr.length}(h0=${hist0Keys})`,
        `candObs=${typeof updatable.observacoes === 'string' ? updatable.observacoes.length : -1}`,
        changedKeys.length ? `changed=${changedKeys.join(',')}` : '',
        missingExisting.length ? `missing=${missingExisting.join(',')}` : '',
        extraExisting.length ? `extra=${extraExisting.join(',')}` : '',
      ]
        .filter(Boolean)
        .join(';');

      const violations = findNotificationRuleViolations(candidateDoc, uid, yearId, docId);
      if (violations.length > 0) {
        console.error('Firestore notification payload rule violations:', {
          docId,
          yearId,
          violations,
        });
        throw new Error(`${msg} [violations=${violations.join(',')}; ${existingDiag}]`);
      }

      const preservedCreatedAt = hasValidTs
        ? existingData.createdAt
        : serverTimestamp();

      // Atualização atômica in-place: nunca exclui o documento existente antes de gravar,
      // evitando qualquer perda de dados caso uma regra bloqueie ou a rede falhe.
      repairStep = 'setDoc_inplace_repair';
      try {
        await setDoc(targetRef, {
          ...candidateDoc,
          createdAt: preservedCreatedAt,
          updatedAt: serverTimestamp(),
        });
      } catch (setErr) {
        const setMsg = setErr instanceof Error ? setErr.message : String(setErr);
        const exViolations = findNotificationRuleViolations(existingData, uid, yearId, docId);
        let noopUpd = 'skipped';
        if (typeof existingData.atualizadoEm === 'string' && exViolations.length === 0) {
          try {
            await updateDoc(targetRef, {
              atualizadoEm: existingData.atualizadoEm,
              updatedAt: serverTimestamp(),
            });
            noopUpd = 'ok';
          } catch (noopErr) {
            noopUpd = noopErr instanceof Error ? noopErr.message : String(noopErr);
          }
        } else if (exViolations.length > 0) {
          noopUpd = `exViol=${exViolations.join(',')}`;
        }

        let probeYearUpd = 'skipped';
        let probeNew = 'skipped';
        try {
          await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId), {
            label: `Exercício ${yearId}`,
            updatedAt: serverTimestamp(),
          });
          probeYearUpd = 'ok';
        } catch (pyErr) {
          probeYearUpd = pyErr instanceof Error ? pyErr.message : String(pyErr);
        }

        const probeId = `probe_diag_${Date.now()}`;
        const probeRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', probeId);
        try {
          await setDoc(probeRef, {
            ...candidateDoc,
            id: probeId,
            scope: WORKSPACE_ID,
            ownerUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          probeNew = 'create:ok';
          try {
            await updateDoc(probeRef, {
              atualizadoEm: candidateDoc.atualizadoEm,
              updatedAt: serverTimestamp(),
            });
            probeNew += ',update:ok';
          } catch (puErr) {
            probeNew += `,update:err=${puErr instanceof Error ? puErr.message : String(puErr)}`;
            try {
              const probeSnap = await getDocFromServer(probeRef);
              const pd = probeSnap.exists() ? (probeSnap.data() as Record<string, unknown>) : null;
              probeNew += `,snap=${probeSnap.exists()}:${isFirestoreTimestampLike(pd?.createdAt)}`;
              if (pd && isFirestoreTimestampLike(pd.createdAt)) {
                await setDoc(probeRef, {
                  ...candidateDoc,
                  id: probeId,
                  createdAt: pd.createdAt,
                  updatedAt: serverTimestamp(),
                });
                probeNew += ',setUpd:ok';
              }
            } catch (psErr) {
              probeNew += `,setUpd:err=${psErr instanceof Error ? psErr.message : String(psErr)}`;
            }
          }
          try {
            await deleteDoc(probeRef);
            probeNew += ',del:ok';
          } catch (pdErr) {
            probeNew += `,del:err=${pdErr instanceof Error ? pdErr.message : String(pdErr)}`;
          }
        } catch (pcErr) {
          probeNew = `create:err=${pcErr instanceof Error ? pcErr.message : String(pcErr)}`;
        }

        throw new Error(
          `${setMsg} [repairStep=${repairStep}; ${existingDiag}; noopUpd=${noopUpd}; probeYear=${probeYearUpd}; probeNew=${probeNew}; initialError=${msg}]`
        );
      }
    } catch (repairError) {
      const repairMsg =
        repairError instanceof Error ? repairError.message : String(repairError);
      if (repairMsg.includes('[violations=') || repairMsg.includes('[repairStep=')) {
        throw repairError;
      }
      throw new Error(
        `${repairMsg} [repairStep=${repairStep}; ${existingDiag}; initialError=${msg}]`
      );
    }
  }
}

export async function saveNotificationToFirestore(
  uid: string,
  record: BuildingNotification,
  isEditing: boolean,
  selectedYearFallback: string,
  previousYearId?: string
): Promise<BuildingNotification> {
  const safeId = sanitizeDocId(record.id);
  const targetYear = inferAnoExercicio(record, selectedYearFallback);
  const nowISO = new Date().toISOString();

  await ensureYearBucket(uid, targetYear);

  const updatable = buildUpdatableNotificationFields(record, nowISO);
  const targetPath = `workspaces/${WORKSPACE_ID}/years/${targetYear}/notifications/${safeId}`;
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', targetYear, 'notifications', safeId);

  try {
    if (isEditing && previousYearId && previousYearId !== targetYear) {
      // Processo mudou de ano (ex: usuário corrigiu data de entrada de 2026 -> 2027)
      const oldRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', previousYearId, 'notifications', safeId);
      await updateNotificationDocWithRepair(
        uid,
        targetYear,
        safeId,
        updatable,
        record,
        nowISO
      );
      await deleteDoc(oldRef);
    } else if (isEditing) {
      await updateNotificationDocWithRepair(
        uid,
        targetYear,
        safeId,
        updatable,
        record,
        nowISO
      );
    } else {
      await setDoc(targetRef, {
        ...updatable,
        id: safeId,
        scope: WORKSPACE_ID,
        ownerUid: uid,
        anoExercicio: targetYear,
        criadoEm: clampStr(record.criadoEm || nowISO, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      ...record,
      id: safeId,
      scope: WORKSPACE_ID,
      ownerUid: record.ownerUid || uid,
      anoExercicio: targetYear,
      atualizadoEm: String(updatable.atualizadoEm),
    };
  } catch (error) {
    handleFirestoreError(error, isEditing ? OperationType.UPDATE : OperationType.CREATE, targetPath);
  }
}

export async function toggleHideNotificationInFirestore(
  uid: string,
  record: BuildingNotification,
  willHide: boolean,
  fallbackYear: string
): Promise<void> {
  const safeId = sanitizeDocId(record.id);
  const yearId = inferAnoExercicio(record, fallbackYear);
  const path = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications/${safeId}`;
  const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', safeId);
  const nowISO = new Date().toISOString();
  try {
    await updateDoc(docRef, {
      oculto: willHide,
      atualizadoEm: nowISO,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    const msg = error instanceof Error ? error.message : String(error);
    if (
      code === 'permission-denied' ||
      code === 'not-found' ||
      msg.includes('Missing or insufficient permissions') ||
      msg.includes('No document to update')
    ) {
      try {
        await auth.currentUser?.getIdToken(true).catch(() => undefined);
        await ensureYearBucket(uid, yearId);
        const updatable = buildUpdatableNotificationFields(
          { ...record, oculto: willHide },
          nowISO
        );
        await updateNotificationDocWithRepair(uid, yearId, safeId, updatable, record, nowISO);
        return;
      } catch (repairError) {
        handleFirestoreError(repairError, OperationType.UPDATE, path);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateHistoricoAndDetailsInFirestore(
  uid: string,
  record: BuildingNotification,
  newHistorico: AuditLog[],
  fallbackYear: string
): Promise<void> {
  const safeId = sanitizeDocId(record.id);
  const yearId = inferAnoExercicio(record, fallbackYear);
  const path = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications/${safeId}`;
  const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', safeId);
  const nowISO = new Date().toISOString();
  try {
    await updateDoc(docRef, {
      historico: sanitizeHistorico(newHistorico),
      detalhesSST: sanitizeDetalhesSST(record.detalhesSST),
      atualizadoEm: nowISO,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    const msg = error instanceof Error ? error.message : String(error);
    if (
      code === 'permission-denied' ||
      code === 'not-found' ||
      msg.includes('Missing or insufficient permissions') ||
      msg.includes('No document to update')
    ) {
      try {
        await auth.currentUser?.getIdToken(true).catch(() => undefined);
        await ensureYearBucket(uid, yearId);
        const updatable = buildUpdatableNotificationFields(
          { ...record, historico: newHistorico },
          nowISO
        );
        await updateNotificationDocWithRepair(uid, yearId, safeId, updatable, record, nowISO);
        return;
      } catch (repairError) {
        handleFirestoreError(repairError, OperationType.UPDATE, path);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteNotificationFromFirestore(
  _uid: string,
  record: BuildingNotification,
  fallbackYear: string
): Promise<void> {
  const safeId = sanitizeDocId(record.id);
  const yearId = inferAnoExercicio(record, fallbackYear);
  const path = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications/${safeId}`;
  const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', safeId);
  try {
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

async function deleteDocRefsInBatches(refs: ReturnType<typeof doc>[], logPath: string): Promise<void> {
  const CHUNK_SIZE = 30;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const chunk = refs.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((ref) => batch.delete(ref));
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, logPath);
    }
  }
}

export async function clearYearNotificationsInFirestore(
  _uid: string,
  yearsToClear: string[]
): Promise<number> {
  let totalDeleted = 0;
  for (const yearId of yearsToClear) {
    if (!/^\d{4}$/.test(yearId)) continue;
    const path = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications`;
    try {
      const q = query(
        collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
        where('scope', '==', WORKSPACE_ID)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        await deleteDocRefsInBatches(
          snap.docs.map((d) => d.ref),
          path
        );
        totalDeleted += snap.size;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
  return totalDeleted;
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

  // Agrupa os registros por ano de exercício
  const byYear = new Map<string, BuildingNotification[]>();
  for (const item of items) {
    const yearId = inferAnoExercicio(item, fallbackYear);
    const arr = byYear.get(yearId) || [];
    arr.push(item);
    byYear.set(yearId, arr);
  }

  const yearsTouched = Array.from(byYear.keys()).sort();

  // Garante existência dos contêineres de ano antes de gravar
  for (const yearId of yearsTouched) {
    await ensureYearBucket(uid, yearId);
  }

  // Se replaceExisting === true, limpa os documentos existentes dos anos afetados (ou do ano selecionado)
  if (replaceExisting) {
    const yearsToWipe = new Set<string>(yearsTouched);
    if (/^\d{4}$/.test(targetYearScope)) {
      yearsToWipe.add(targetYearScope);
    }
    await clearYearNotificationsInFirestore(uid, Array.from(yearsToWipe));
  }

  // Mapa para preservar IDs/createdAt quando for importação em modo "Mesclar / Adicionar"
  const existingByYearAndNum = new Map<string, BuildingNotification>();
  if (!replaceExisting) {
    for (const rec of existingRecords) {
      const y = inferAnoExercicio(rec, fallbackYear);
      existingByYearAndNum.set(`${y}::${rec.numero}`, rec);
    }
  }

  const CONCURRENCY = 8;
  const nowISO = new Date().toISOString();
  const usedDocIds = new Set<string>();

  for (const [yearId, yearItems] of byYear.entries()) {
    const writeTasks: Array<() => Promise<void>> = [];

    for (const rawItem of yearItems) {
      const existingMatch = !replaceExisting
        ? existingByYearAndNum.get(`${yearId}::${rawItem.numero}`)
        : undefined;

      let docId = existingMatch
        ? sanitizeDocId(existingMatch.id)
        : sanitizeDocId(rawItem.id);

      if (usedDocIds.has(`${yearId}::${docId}`)) {
        docId = sanitizeDocId(`${docId}_${Math.random().toString(36).slice(2, 6)}`);
      }
      usedDocIds.add(`${yearId}::${docId}`);

      const docPath = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications/${docId}`;
      const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', docId);
      const updatable = buildUpdatableNotificationFields(rawItem, nowISO);
      const shouldUpdate = Boolean(existingMatch && !usedDocIds.has(`updated::${yearId}::${docId}`));
      if (shouldUpdate) {
        usedDocIds.add(`updated::${yearId}::${docId}`);
      }

      writeTasks.push(async () => {
        try {
          if (shouldUpdate) {
            await updateNotificationDocWithRepair(
              uid,
              yearId,
              docId,
              updatable,
              rawItem,
              nowISO
            );
          } else {
            await setDoc(docRef, {
              ...updatable,
              id: docId,
              scope: WORKSPACE_ID,
              ownerUid: uid,
              anoExercicio: yearId,
              criadoEm: clampStr(rawItem.criadoEm || nowISO, 64),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(
            error,
            shouldUpdate ? OperationType.UPDATE : OperationType.CREATE,
            docPath
          );
        }
      });
    }

    for (let i = 0; i < writeTasks.length; i += CONCURRENCY) {
      const wave = writeTasks.slice(i, i + CONCURRENCY);
      await Promise.all(wave.map((run) => run()));
    }
  }

  return { importedCount: items.length, yearsTouched };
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

  const allRecords = [...updates, ...creates];
  const yearsSet = new Set<string>();
  for (const item of allRecords) {
    yearsSet.add(inferAnoExercicio(item, fallbackYear));
  }
  const yearsTouched = Array.from(yearsSet).sort();

  for (const yearId of yearsTouched) {
    await ensureYearBucket(uid, yearId);
  }

  const total = updates.length + creates.length;
  let completed = 0;
  const CONCURRENCY = 8;
  const nowISO = new Date().toISOString();

  const tasks: Array<() => Promise<void>> = [];

  for (const record of updates) {
    const safeId = sanitizeDocId(record.id);
    const yearId = inferAnoExercicio(record, fallbackYear);
    const docPath = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications/${safeId}`;
    const updatable = buildUpdatableNotificationFields(record, nowISO);

    tasks.push(async () => {
      try {
        await updateNotificationDocWithRepair(uid, yearId, safeId, updatable, record, nowISO);
        completed += 1;
        onProgress?.(completed, total);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, docPath);
      }
    });
  }

  const usedNewIds = new Set<string>();
  for (const record of creates) {
    const yearId = inferAnoExercicio(record, fallbackYear);
    let safeId = sanitizeDocId(record.id);
    if (usedNewIds.has(`${yearId}::${safeId}`)) {
      safeId = sanitizeDocId(`${safeId}_${Math.random().toString(36).slice(2, 6)}`);
    }
    usedNewIds.add(`${yearId}::${safeId}`);

    const docPath = `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications/${safeId}`;
    const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', safeId);
    const updatable = buildUpdatableNotificationFields(record, nowISO);

    tasks.push(async () => {
      try {
        await setDoc(docRef, {
          ...updatable,
          id: safeId,
          scope: WORKSPACE_ID,
          ownerUid: uid,
          anoExercicio: yearId,
          criadoEm: clampStr(record.criadoEm || nowISO, 64),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        completed += 1;
        onProgress?.(completed, total);
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, docPath);
      }
    });
  }

  for (let i = 0; i < tasks.length; i += CONCURRENCY) {
    const wave = tasks.slice(i, i + CONCURRENCY);
    await Promise.all(wave.map((run) => run()));
  }

  return {
    updatedCount: updates.length,
    createdCount: creates.length,
    yearsTouched,
  };
}
