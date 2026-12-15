import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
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
  DgstResumoData,
  DocumentType,
  ResumoAnualKPI,
  SSTProcessDetails,
} from '../types';
import {
  buildProcessoSearchTokens,
  clampUtf8,
  dedupeNotificationsPreferV2,
  extractDgstResumoFromDossier,
  extractDigits,
  extractQuerySearchToken,
  extractYear2014Plus,
  hasHeavyDgstDossier,
  isDualReadEnabled,
  mergeV2PartsToNotification,
  normalizeProcessoString,
  normalizeToISODateSafe,
} from '../utils/v2Mapping';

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
  return clampUtf8(val, maxLen);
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

  const brFullMatch = s.match(/^\d{1,2}[\/.-]\d{1,2}[\/.-](\d{4})$/);
  if (brFullMatch) return brFullMatch[1];

  const brShortMatch = s.match(/^\d{1,2}[\/.-]\d{1,2}[\/.-](\d{2})$/);
  if (brShortMatch) return `20${brShortMatch[1]}`;

  return null;
}

export function inferAnoExercicio(
  record: Partial<BuildingNotification>,
  fallbackYear?: string
): string {
  return extractYear2014Plus(record, fallbackYear);
}

function isFirestoreTimestampLike(val: unknown): boolean {
  return Boolean(
    val &&
      typeof val === 'object' &&
      typeof (val as { toMillis?: unknown }).toMillis === 'function'
  );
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

  for (const [key, limitLen] of strLimits) {
    if (det[key] !== undefined && det[key] !== null) {
      const clamped = clampStr(det[key], limitLen);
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

function sanitizeDadosDgstForSubcollection(
  raw: DgstDossierData | undefined,
  processoId: string
): Record<string, unknown> | undefined {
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
    ['parecerTexto', 4000],
    ['justificativaTexto', 4000],
    ['bilheteTexto', 4000],
    ['pdfUrl', 600],
    ['pdfTitulo', 240],
    ['pdfTextoResumo', 8000],
    ['ultimaSincronizacao', 64],
  ];

  for (const [key, limitLen] of strLimits) {
    const val = raw[key];
    if (typeof val === 'string') {
      const clamped = clampUtf8(val.trim(), limitLen);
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

  if (Object.keys(result).length === 0) return undefined;

  return {
    id: 'dgst',
    scope: WORKSPACE_ID,
    processoId,
    ...result,
  };
}

function sanitizeDgstResumoMap(raw?: DgstDossierData | DgstResumoData): DgstResumoData | undefined {
  return extractDgstResumoFromDossier(raw);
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

export function sanitizeHistoricoArray(raw?: AuditLog[]): AuditLog[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 500).map((h, idx) => ({
    id: sanitizeDocId(h?.id || `log-${idx + 1}`),
    data: clampStr(h?.data || '', 40),
    autor: clampStr(h?.autor || 'Operador', 120),
    acao: clampStr(h?.acao || 'Registro', 120),
    detalhes: clampStr(h?.detalhes || '', 1000),
  }));
}

function buildHistoricoItemPayload(
  item: AuditLog,
  processoId: string,
  ordem: number
): { docId: string; payload: Record<string, unknown> } {
  const docId = sanitizeDocId(item.id || `log-${ordem + 1}`);
  const dataStr = clampStr(item.data || '', 40);
  const dataISO = normalizeToISODateSafe(dataStr);
  const payload: Record<string, unknown> = {
    id: docId,
    scope: WORKSPACE_ID,
    processoId,
    data: dataStr,
    ...(dataISO ? { dataISO } : {}),
    autor: clampStr(item.autor || 'Operador', 120),
    acao: clampStr(item.acao || 'Registro', 120),
    detalhes: clampStr(item.detalhes || '', 1000),
    ordem: Math.max(0, ordem),
  };
  return { docId, payload };
}

export function buildProcessoV2SummaryFields(
  record: BuildingNotification,
  targetYear: string,
  nowISO: string,
  overrides?: {
    totalHistorico?: number;
    temDossieDgst?: boolean;
    dgstResumo?: DgstResumoData;
  }
): Record<string, unknown> {
  const docType: DocumentType = VALID_DOCUMENT_TYPES.includes(record.tipoDocumento)
    ? record.tipoDocumento
    : 'Notificação';

  const numeroLimpo = Number.isFinite(Number(record.numero))
    ? Math.max(0, Number(record.numero))
    : 0;

  const dataExpedicao = clampStr(record.dataExpedicao || '', 40);
  const dataEntrada = clampStr(record.dataEntrada || record.dataExpedicao || '', 40);
  const dataEntradaISO = normalizeToISODateSafe(
    record.detalhesSST?.entradaSST || dataEntrada || dataExpedicao
  );
  const dataValidade = record.dataValidade ? clampStr(record.dataValidade, 40) : null;
  const dataTramite = record.dataTramite ? clampStr(record.dataTramite, 40) : null;
  const dataTramiteISO = normalizeToISODateSafe(dataTramite || dataValidade);

  const reqCpf = record.requerenteCpfCnpj ? String(record.requerenteCpfCnpj).trim() : '';
  const cpfCnpjLimpo = clampStr(
    extractDigits(reqCpf || record.proprietario?.cpfOuCnpj || record.cpfCnpjLimpo),
    20
  );

  const processoNormalizado = normalizeProcessoString(
    record.processo,
    numeroLimpo,
    record.detalhesSST?.codigo,
    targetYear
  );

  const dgstResumo =
    overrides?.dgstResumo ??
    sanitizeDgstResumoMap(record.dadosDgst || record.dgstResumo);

  const temDossieDgst =
    overrides?.temDossieDgst ??
    (Boolean(record.temDossieDgst) || hasHeavyDgstDossier(record.dadosDgst));

  const totalHistorico =
    typeof overrides?.totalHistorico === 'number'
      ? Math.max(0, Math.min(5000, overrides.totalHistorico))
      : Array.isArray(record.historico) && record._hydrated !== false
        ? Math.min(5000, record.historico.length)
        : Math.max(0, Math.min(5000, record.totalHistorico ?? (record.historico?.length || 0)));

  const tokensBusca = buildProcessoSearchTokens(
    {
      ...record,
      anoExercicio: targetYear,
      cpfCnpjLimpo,
      dgstResumo,
    },
    targetYear
  );

  const result: Record<string, unknown> = {
    schemaVersion: 2,
    anoExercicio: targetYear,
    numero: numeroLimpo,
    processo: clampStr(record.processo || '', 64),
    processoNormalizado: clampStr(processoNormalizado, 64),
    codigoDocumento: clampStr(record.codigoDocumento || 'S/N', 120),
    edificacao: clampStr(record.edificacao || record.requerente || '', 300),
    requerente: clampStr(record.requerente || record.edificacao || '', 300),
    cpfCnpjLimpo,
    tipoProcesso: clampStr(record.tipoProcesso || '', 120),
    origem: clampStr(record.origem || '', 160),
    status: clampStr(record.status || 'EM ANÁLISE', 120),
    tipoDocumento: docType,
    obm: clampStr(record.obm || '', 160),
    dataExpedicao,
    dataEntrada,
    dataEntradaISO,
    dataValidade,
    dataTramite,
    dataTramiteISO: dataTramiteISO || null,
    oculto: Boolean(record.oculto),
    detalhesSST: sanitizeDetalhesSST(record.detalhesSST),
    endereco: sanitizeEndereco(record.endereco),
    proprietario: sanitizeProprietario(record.proprietario),
    fiscalResponsavel: clampStr(record.fiscalResponsavel || '', 160),
    matriculaFiscal: clampStr(record.matriculaFiscal || '', 60),
    processoAdministrativo: clampStr(record.processoAdministrativo || '', 120),
    exigencias: sanitizeExigencias(record.exigencias),
    observacoes: clampStr(record.observacoes || '', 4000),
    tokensBusca,
    temDossieDgst,
    totalHistorico,
    atualizadoEm: clampStr(record.atualizadoEm || nowISO, 64),
  };

  if (reqCpf.length > 0) {
    result.requerenteCpfCnpj = clampStr(reqCpf, 32);
  }
  if (dgstResumo && Object.keys(dgstResumo).length > 0) {
    result.dgstResumo = dgstResumo;
  }

  return result;
}

function fromFirestoreDocV1(
  data: Record<string, any>,
  docId: string,
  yearId: string
): BuildingNotification {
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
    schemaVersion: 1,
    totalHistorico: Array.isArray(data.historico) ? data.historico.length : 0,
    temDossieDgst: Boolean(data.dadosDgst && typeof data.dadosDgst === 'object'),
    _hydrated: true,
    _sourceVersion: 1,
    criadoEm: data.criadoEm || new Date().toISOString(),
    atualizadoEm: data.atualizadoEm || new Date().toISOString(),
  };
}

export function fromFirestoreProcessoV2Doc(
  data: Record<string, any>,
  docId: string
): BuildingNotification {
  const yearId =
    typeof data.anoExercicio === 'string' && /^\d{4}$/.test(data.anoExercicio)
      ? data.anoExercicio
      : extractYear2014Plus(data as Partial<BuildingNotification>);

  const dgstResumo: DgstResumoData | undefined =
    data.dgstResumo && typeof data.dgstResumo === 'object' ? data.dgstResumo : undefined;

  return {
    id: docId,
    scope: typeof data.scope === 'string' ? data.scope : WORKSPACE_ID,
    ownerUid: data.ownerUid,
    anoExercicio: yearId,
    numero: typeof data.numero === 'number' ? data.numero : 0,
    processo: data.processo || undefined,
    processoNormalizado: data.processoNormalizado || undefined,
    codigoDocumento: data.codigoDocumento || 'S/N',
    edificacao: data.edificacao || '',
    requerente: data.requerente || data.edificacao || '',
    requerenteCpfCnpj: data.requerenteCpfCnpj || '',
    cpfCnpjLimpo: data.cpfCnpjLimpo || '',
    tipoProcesso: data.tipoProcesso || '',
    origem: data.origem || '',
    status: data.status || 'EM ANÁLISE',
    tipoDocumento: (VALID_DOCUMENT_TYPES.includes(data.tipoDocumento)
      ? data.tipoDocumento
      : 'Notificação') as DocumentType,
    obm: data.obm || '',
    dataExpedicao: data.dataExpedicao || '',
    dataEntrada: data.dataEntrada || data.dataExpedicao || '',
    dataEntradaISO: data.dataEntradaISO || undefined,
    dataValidade: data.dataValidade ?? null,
    dataTramite: data.dataTramite ?? null,
    dataTramiteISO: data.dataTramiteISO ?? null,
    oculto: Boolean(data.oculto),
    detalhesSST: data.detalhesSST || {},
    ...(dgstResumo ? { dgstResumo, dadosDgst: { ...dgstResumo } } : {}),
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
    historico: [],
    schemaVersion: 2,
    tokensBusca: Array.isArray(data.tokensBusca) ? data.tokensBusca : [],
    temDossieDgst: Boolean(data.temDossieDgst),
    totalHistorico: typeof data.totalHistorico === 'number' ? data.totalHistorico : 0,
    _hydrated: false,
    _sourceVersion: 2,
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
let ensureWorkspacePromise: Promise<void> | null = null;
const verifiedV2Years = new Set<string>();
const inFlightV2Years = new Map<string, Promise<void>>();

export async function ensureWorkspaceRoot(): Promise<void> {
  if (workspaceVerified) return;
  if (ensureWorkspacePromise) return ensureWorkspacePromise;

  const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
  const path = `workspaces/${WORKSPACE_ID}`;

  ensureWorkspacePromise = (async () => {
    try {
      const snap = await getDocFromServer(wsRef).catch(() => getDoc(wsRef));
      if (!snap.exists()) {
        try {
          await setDoc(wsRef, {
            id: WORKSPACE_ID,
            scope: WORKSPACE_ID,
            nome: 'SST - 10º GBM (Angra dos Reis)',
            unidade: '10º GBM',
            schemaVersion: 2,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (createErr) {
          const code = (createErr as { code?: string })?.code;
          const msg = createErr instanceof Error ? createErr.message : String(createErr);
          if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
            const afterSnap = await getDocFromServer(wsRef).catch(() => null);
            if (!afterSnap?.exists()) throw createErr;
          } else {
            throw createErr;
          }
        }
      }
      workspaceVerified = true;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    } finally {
      ensureWorkspacePromise = null;
    }
  })();

  return ensureWorkspacePromise;
}

export async function ensureYearBucket(_uid: string, yearId: string): Promise<void> {
  if (!/^\d{4}$/.test(yearId)) {
    throw new Error(`Ano de exercício inválido: ${yearId}`);
  }
  if (verifiedV2Years.has(yearId)) return;
  const existingPromise = inFlightV2Years.get(yearId);
  if (existingPromise) return existingPromise;

  const kpiRef = doc(db, 'workspaces', WORKSPACE_ID, 'estatisticasAnuais', yearId);
  const path = `workspaces/${WORKSPACE_ID}/estatisticasAnuais/${yearId}`;

  const promise = (async () => {
    try {
      await ensureWorkspaceRoot();
      const snap = await getDocFromServer(kpiRef).catch(() => getDoc(kpiRef));
      if (!snap.exists()) {
        const nowISO = new Date().toISOString();
        try {
          await setDoc(kpiRef, {
            id: yearId,
            scope: WORKSPACE_ID,
            ano: yearId,
            totalProcessos: 0,
            totalFiscalizacoes: 0,
            notificacoesAtivas: 0,
            autosInfracao: 0,
            vencidos: 0,
            encerrados: 0,
            migradoV2Count: 0,
            atualizadoEm: nowISO,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (createErr) {
          const code = (createErr as { code?: string })?.code;
          const msg = createErr instanceof Error ? createErr.message : String(createErr);
          if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
            const afterSnap = await getDocFromServer(kpiRef).catch(() => null);
            if (!afterSnap?.exists()) throw createErr;
          } else {
            throw createErr;
          }
        }
      }
      verifiedV2Years.add(yearId);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    } finally {
      inFlightV2Years.delete(yearId);
    }
  })();

  inFlightV2Years.set(yearId, promise);
  return promise;
}

function fromFirestoreResumoAnualDoc(data: Record<string, any>, docId: string): ResumoAnualKPI {
  return {
    id: String(data.id || docId),
    scope: typeof data.scope === 'string' ? data.scope : WORKSPACE_ID,
    ano: String(data.ano || docId),
    totalProcessos: typeof data.totalProcessos === 'number' ? data.totalProcessos : 0,
    totalFiscalizacoes: typeof data.totalFiscalizacoes === 'number' ? data.totalFiscalizacoes : 0,
    notificacoesAtivas: typeof data.notificacoesAtivas === 'number' ? data.notificacoesAtivas : 0,
    autosInfracao: typeof data.autosInfracao === 'number' ? data.autosInfracao : 0,
    vencidos: typeof data.vencidos === 'number' ? data.vencidos : 0,
    encerrados: typeof data.encerrados === 'number' ? data.encerrados : 0,
    ...(typeof data.migradoV2Count === 'number' ? { migradoV2Count: data.migradoV2Count } : {}),
    atualizadoEm: String(data.atualizadoEm || new Date().toISOString()),
  };
}

export async function fetchEstatisticasAnuaisOnce(
  preferServer = false
): Promise<ResumoAnualKPI[]> {
  const path = `workspaces/${WORKSPACE_ID}/estatisticasAnuais`;
  const q = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'estatisticasAnuais'),
    where('scope', '==', WORKSPACE_ID)
  );
  try {
    const snap = preferServer
      ? await getDocsFromServer(q).catch(() => getDocs(q))
      : await getDocs(q);
    return snap.docs
      .map((d) => fromFirestoreResumoAnualDoc(d.data(), d.id))
      .filter((k) => /^\d{4}$/.test(k.ano))
      .sort((a, b) => a.ano.localeCompare(b.ano));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToEstatisticasAnuais(
  onData: (kpis: ResumoAnualKPI[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `workspaces/${WORKSPACE_ID}/estatisticasAnuais`;
  const q = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'estatisticasAnuais'),
    where('scope', '==', WORKSPACE_ID)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const kpis = snapshot.docs
        .map((d) => fromFirestoreResumoAnualDoc(d.data(), d.id))
        .filter((k) => /^\d{4}$/.test(k.ano))
        .sort((a, b) => a.ano.localeCompare(b.ano));
      onData(kpis);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );
}

export async function upsertResumoAnualKPI(kpi: ResumoAnualKPI): Promise<void> {
  if (!/^\d{4}$/.test(kpi.ano)) return;
  await ensureWorkspaceRoot();
  const ref = doc(db, 'workspaces', WORKSPACE_ID, 'estatisticasAnuais', kpi.ano);
  const path = `workspaces/${WORKSPACE_ID}/estatisticasAnuais/${kpi.ano}`;
  const payloadBase: Record<string, unknown> = {
    id: kpi.ano,
    scope: WORKSPACE_ID,
    ano: kpi.ano,
    totalProcessos: Math.max(0, Math.round(kpi.totalProcessos || 0)),
    totalFiscalizacoes: Math.max(0, Math.round(kpi.totalFiscalizacoes || 0)),
    notificacoesAtivas: Math.max(0, Math.round(kpi.notificacoesAtivas || 0)),
    autosInfracao: Math.max(0, Math.round(kpi.autosInfracao || 0)),
    vencidos: Math.max(0, Math.round(kpi.vencidos || 0)),
    encerrados: Math.max(0, Math.round(kpi.encerrados || 0)),
    ...(typeof kpi.migradoV2Count === 'number'
      ? { migradoV2Count: Math.max(0, Math.round(kpi.migradoV2Count)) }
      : {}),
    atualizadoEm: clampStr(kpi.atualizadoEm || new Date().toISOString(), 64),
  };

  try {
    const snap = await getDocFromServer(ref).catch(() => getDoc(ref));
    if (snap.exists() && isFirestoreTimestampLike(snap.data()?.createdAt)) {
      const { id: _i, scope: _s, ano: _a, ...updatable } = payloadBase;
      await updateDoc(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...payloadBase,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    verifiedV2Years.add(kpi.ano);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchYearBucketsOnce(
  _uid: string,
  preferServer = false
): Promise<string[]> {
  const yearsSet = new Set<string>();
  const pathV2 = `workspaces/${WORKSPACE_ID}/estatisticasAnuais`;
  const qV2 = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'estatisticasAnuais'),
    where('scope', '==', WORKSPACE_ID)
  );
  try {
    const snapV2 = preferServer
      ? await getDocsFromServer(qV2).catch(() => getDocs(qV2))
      : await getDocs(qV2);
    snapV2.docs.forEach((d) => {
      const y = String(d.data()?.ano || d.id);
      if (/^\d{4}$/.test(y)) yearsSet.add(y);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathV2);
  }

  if (isDualReadEnabled()) {
    const qV1 = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'years'),
      where('scope', '==', WORKSPACE_ID)
    );
    try {
      const snapV1 = preferServer
        ? await getDocsFromServer(qV1).catch(() => getDocs(qV1))
        : await getDocs(qV1);
      snapV1.docs.forEach((d) => {
        const y = String(d.data()?.year || d.id);
        if (/^\d{4}$/.test(y)) yearsSet.add(y);
      });
    } catch {
      // ignore if V1 years does not exist
    }
  }

  return Array.from(yearsSet).sort();
}

export function subscribeToYearBuckets(
  _uid: string,
  onData: (years: string[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const dualRead = isDualReadEnabled();
  let v2Years: string[] = [];
  let v1Years: string[] = [];
  let v2Ready = false;
  let v1Ready = !dualRead;

  const emit = () => {
    if (!v2Ready && !v1Ready) return;
    const merged = Array.from(new Set([...v2Years, ...v1Years]))
      .filter((y) => /^\d{4}$/.test(y))
      .sort();
    onData(merged);
  };

  const pathV2 = `workspaces/${WORKSPACE_ID}/estatisticasAnuais`;
  const qV2 = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'estatisticasAnuais'),
    where('scope', '==', WORKSPACE_ID)
  );

  const unsubV2 = onSnapshot(
    qV2,
    (snap) => {
      v2Years = snap.docs
        .map((d) => String(d.data()?.ano || d.id))
        .filter((y) => /^\d{4}$/.test(y));
      v2Ready = true;
      emit();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, pathV2);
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
    const qV1 = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'years'),
      where('scope', '==', WORKSPACE_ID)
    );
    unsubV1 = onSnapshot(
      qV1,
      (snap) => {
        v1Years = snap.docs
          .map((d) => String(d.data()?.year || d.id))
          .filter((y) => /^\d{4}$/.test(y));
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

export async function fetchNotificationsForYearOnce(
  _uid: string,
  yearId: string,
  preferServer = false
): Promise<BuildingNotification[]> {
  const pathV2 = `workspaces/${WORKSPACE_ID}/processos`;
  const qV2 = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
    where('scope', '==', WORKSPACE_ID),
    where('anoExercicio', '==', yearId)
  );

  let v2Items: BuildingNotification[] = [];
  try {
    const snapV2 = preferServer
      ? await getDocsFromServer(qV2).catch(() => getDocs(qV2))
      : await getDocs(qV2);
    v2Items = snapV2.docs.map((d) => fromFirestoreProcessoV2Doc(d.data(), d.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathV2);
  }

  let v1Items: BuildingNotification[] = [];
  if (isDualReadEnabled()) {
    const qV1 = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
      where('scope', '==', WORKSPACE_ID)
    );
    try {
      const snapV1 = preferServer
        ? await getDocsFromServer(qV1).catch(() => getDocs(qV1))
        : await getDocs(qV1);
      v1Items = snapV1.docs.map((d) => fromFirestoreDocV1(d.data(), d.id, yearId));
    } catch {
      // V1 bucket may not exist yet for newer years
    }
  }

  return dedupeNotificationsPreferV2(v2Items, v1Items);
}

export function subscribeToNotificationsForYear(
  _uid: string,
  yearId: string,
  onData: (records: BuildingNotification[]) => void,
  onError?: (err: Error) => void,
  onMeta?: (info: { fromCache: boolean; count: number }) => void
): Unsubscribe {
  const dualRead = isDualReadEnabled();
  const pathV2 = `workspaces/${WORKSPACE_ID}/processos`;
  const qV2 = query(
    collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
    where('scope', '==', WORKSPACE_ID),
    where('anoExercicio', '==', yearId)
  );

  let v2Items: BuildingNotification[] = [];
  let v1Items: BuildingNotification[] = [];
  let v2Settled = false;
  let v1Settled = !dualRead;
  let v2FromServer = false;
  let v1FromServer = !dualRead;

  const emitMerged = () => {
    const merged = dedupeNotificationsPreferV2(v2Items, v1Items);
    const allFromServer = v2FromServer && v1FromServer;
    onMeta?.({ fromCache: !allFromServer, count: merged.length });
    if (merged.length > 0 || (v2Settled && v1Settled)) {
      onData(merged);
    }
  };

  const unsubV2 = onSnapshot(
    qV2,
    { includeMetadataChanges: true },
    (snapshot) => {
      v2Items = snapshot.docs.map((d) => fromFirestoreProcessoV2Doc(d.data(), d.id));
      if (!snapshot.metadata.fromCache || v2Items.length > 0) {
        v2Settled = true;
      }
      if (!snapshot.metadata.fromCache) {
        v2FromServer = true;
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, pathV2);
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
    const qV1 = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
      where('scope', '==', WORKSPACE_ID)
    );
    unsubV1 = onSnapshot(
      qV1,
      { includeMetadataChanges: true },
      (snapshot) => {
        v1Items = snapshot.docs.map((d) => fromFirestoreDocV1(d.data(), d.id, yearId));
        if (!snapshot.metadata.fromCache || v1Items.length > 0) {
          v1Settled = true;
        }
        if (!snapshot.metadata.fromCache) {
          v1FromServer = true;
        }
        emitMerged();
      },
      () => {
        v1Settled = true;
        v1FromServer = true;
        emitMerged();
      }
    );
  }

  return () => {
    unsubV2();
    unsubV1?.();
  };
}

export async function hydrateProcessoDetails(
  record: BuildingNotification,
  forceServer = false
): Promise<BuildingNotification> {
  if (record._sourceVersion === 1) {
    return { ...record, _hydrated: true };
  }
  if (record._hydrated === true && !forceServer) {
    return record;
  }

  const safeId = sanitizeDocId(record.id);
  const histPath = `workspaces/${WORKSPACE_ID}/processos/${safeId}/historico`;
  const dgstRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', safeId, 'dossie', 'dgst');

  let historico: AuditLog[] = Array.isArray(record.historico) ? record.historico : [];
  try {
    const qHist = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'processos', safeId, 'historico'),
      where('scope', '==', WORKSPACE_ID)
    );
    const snapHist = forceServer
      ? await getDocsFromServer(qHist).catch(() => getDocs(qHist))
      : await getDocs(qHist);

    const parsedLogs = snapHist.docs.map((d) => {
      const data = d.data() as Record<string, any>;
      return {
        ordem: typeof data.ordem === 'number' ? data.ordem : 999999,
        item: {
          id: String(data.id || d.id),
          data: String(data.data || ''),
          autor: String(data.autor || 'Operador'),
          acao: String(data.acao || 'Registro'),
          detalhes: String(data.detalhes || ''),
        } as AuditLog,
      };
    });
    parsedLogs.sort((a, b) => a.ordem - b.ordem);
    historico = parsedLogs.map((x) => x.item);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, histPath);
  }

  let dossie: DgstDossierData | null = null;
  if (record.temDossieDgst || record.dgstResumo) {
    try {
      const snapDgst = forceServer
        ? await getDocFromServer(dgstRef).catch(() => getDoc(dgstRef))
        : await getDoc(dgstRef);
      if (snapDgst.exists()) {
        const raw = snapDgst.data() as Record<string, any>;
        const {
          id: _id,
          scope: _scope,
          processoId: _pid,
          createdAt: _c,
          updatedAt: _u,
          ...rest
        } = raw;
        dossie = rest as DgstDossierData;
      }
    } catch {
      // keep dgstResumo fallback if dossie doc missing
    }
  }

  return mergeV2PartsToNotification(record, historico, dossie);
}

export interface GlobalSearchResult {
  records: BuildingNotification[];
  usedFallbackScan: boolean;
  notice?: string;
}

export async function searchProcessosGlobal(rawTerm: string): Promise<GlobalSearchResult> {
  const token = extractQuerySearchToken(rawTerm);
  if (!token || token.length < 2) {
    return { records: [], usedFallbackScan: false };
  }

  const normalizedProc = normalizeProcessoString(rawTerm);
  const byKey = new Map<string, BuildingNotification>();

  try {
    const qToken = query(
      collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
      where('scope', '==', WORKSPACE_ID),
      where('tokensBusca', 'array-contains', token),
      limit(120)
    );
    const snapToken = await getDocsFromServer(qToken).catch(() => getDocs(qToken));
    snapToken.docs.forEach((d) => {
      const rec = fromFirestoreProcessoV2Doc(d.data(), d.id);
      byKey.set(`${rec.anoExercicio || ''}::${rec.id}`, rec);
    });

    if (normalizedProc && normalizedProc.includes('/')) {
      const qProc = query(
        collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
        where('scope', '==', WORKSPACE_ID),
        where('processoNormalizado', '==', normalizedProc),
        limit(20)
      );
      const snapProc = await getDocsFromServer(qProc).catch(() => getDocs(qProc));
      snapProc.docs.forEach((d) => {
        const rec = fromFirestoreProcessoV2Doc(d.data(), d.id);
        byKey.set(`${rec.anoExercicio || ''}::${rec.id}`, rec);
      });
    }

    return {
      records: Array.from(byKey.values()),
      usedFallbackScan: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code;
    const needsIndex =
      code === 'failed-precondition' || msg.toLowerCase().includes('index');

    if (!needsIndex) {
      handleFirestoreError(err, OperationType.LIST, `workspaces/${WORKSPACE_ID}/processos`);
    }

    // Fallback seguro: busca ano a ano nos exercícios existentes (inclui V1 + V2)
    const years = await fetchYearBucketsOnce(DEFAULT_OPERATOR_UID, false).catch(() => []);
    const allYears = Array.from(new Set(years)).sort().reverse();
    const perYear = await Promise.all(
      allYears.map((yr) => fetchNotificationsForYearOnce(DEFAULT_OPERATOR_UID, yr, false).catch(() => []))
    );
    const allRecords = perYear.flat();
    return {
      records: allRecords,
      usedFallbackScan: true,
      notice:
        'Índice composto global ainda não publicado no Console; busca executada por varredura nos exercícios.',
    };
  }
}

async function syncHistoricoSubcollection(
  processoId: string,
  historico: AuditLog[],
  replaceRemoved: boolean
): Promise<{ totalLogs: number }> {
  const cleanLogs = sanitizeHistoricoArray(historico);
  const histColRef = collection(db, 'workspaces', WORKSPACE_ID, 'processos', processoId, 'historico');
  const histPath = `workspaces/${WORKSPACE_ID}/processos/${processoId}/historico`;

  const existingDocsMap = new Map<string, Record<string, any>>();
  if (replaceRemoved || cleanLogs.length > 0) {
    try {
      const snap = await getDocsFromServer(
        query(histColRef, where('scope', '==', WORKSPACE_ID))
      ).catch(() => getDocs(query(histColRef, where('scope', '==', WORKSPACE_ID))));
      snap.docs.forEach((d) => {
        existingDocsMap.set(d.id, d.data() as Record<string, any>);
      });
    } catch {
      existingDocsMap.clear();
    }
  }

  const targetIds = new Set<string>();
  const batchOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  cleanLogs.forEach((logItem, idx) => {
    const { docId, payload } = buildHistoricoItemPayload(logItem, processoId, idx);
    let uniqueDocId = docId;
    if (targetIds.has(uniqueDocId)) {
      uniqueDocId = sanitizeDocId(`${docId}_${idx + 1}`);
      payload.id = uniqueDocId;
    }
    targetIds.add(uniqueDocId);

    const logRef = doc(histColRef, uniqueDocId);
    const existingLog = existingDocsMap.get(uniqueDocId);
    if (existingLog) {
      const isUnchanged =
        existingLog.data === payload.data &&
        existingLog.autor === payload.autor &&
        existingLog.acao === payload.acao &&
        existingLog.detalhes === payload.detalhes &&
        existingLog.ordem === payload.ordem &&
        (existingLog.dataISO || undefined) === (payload.dataISO || undefined);

      if (isUnchanged && isFirestoreTimestampLike(existingLog.createdAt)) {
        return;
      }

      const { id: _i, scope: _s, processoId: _p, ...updatable } = payload;
      if (isFirestoreTimestampLike(existingLog.createdAt)) {
        batchOps.push((batch) =>
          batch.update(logRef, {
            ...updatable,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        batchOps.push((batch) =>
          batch.set(logRef, {
            ...payload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
    } else {
      batchOps.push((batch) =>
        batch.set(logRef, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
  });

  if (replaceRemoved) {
    existingDocsMap.forEach((_docData, oldId) => {
      if (!targetIds.has(oldId)) {
        const delRef = doc(histColRef, oldId);
        batchOps.push((batch) => batch.delete(delRef));
      }
    });
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < batchOps.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    batchOps.slice(i, i + CHUNK_SIZE).forEach((apply) => apply(batch));
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, histPath);
    }
  }

  const totalLogs = replaceRemoved
    ? targetIds.size
    : new Set([...existingDocsMap.keys(), ...targetIds]).size;

  return { totalLogs: Math.min(5000, totalLogs) };
}

async function syncDossieDgstSubcollection(
  processoId: string,
  dadosDgst: DgstDossierData | undefined
): Promise<boolean> {
  const sanitized = sanitizeDadosDgstForSubcollection(dadosDgst, processoId);
  const dgstRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', processoId, 'dossie', 'dgst');

  if (!sanitized) {
    return false;
  }

  try {
    const existingSnap = await getDocFromServer(dgstRef).catch(() => getDoc(dgstRef));
    if (existingSnap.exists() && isFirestoreTimestampLike(existingSnap.data()?.createdAt)) {
      const { id: _id, scope: _sc, processoId: _pid, ...updatable } = sanitized;
      await updateDoc(dgstRef, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(dgstRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `workspaces/${WORKSPACE_ID}/processos/${processoId}/dossie/dgst`
    );
  }
}

async function upsertProcessoV2SummaryDoc(
  uid: string,
  safeId: string,
  targetYear: string,
  record: BuildingNotification,
  nowISO: string,
  overrides?: {
    totalHistorico?: number;
    temDossieDgst?: boolean;
    dgstResumo?: DgstResumoData;
  }
): Promise<void> {
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', safeId);
  const targetPath = `workspaces/${WORKSPACE_ID}/processos/${safeId}`;
  const summaryFields = buildProcessoV2SummaryFields(record, targetYear, nowISO, overrides);

  const existingSnap = await getDocFromServer(targetRef).catch(() => getDoc(targetRef));
  if (existingSnap.exists()) {
    const existingData = existingSnap.data() as Record<string, any>;
    const hasValidCreatedAt = isFirestoreTimestampLike(existingData.createdAt);
    const hasRequiredFields =
      existingData.id === safeId &&
      existingData.scope === WORKSPACE_ID &&
      typeof existingData.ownerUid === 'string' &&
      existingData.ownerUid.trim().length > 0 &&
      existingData.ownerUid.length <= 128 &&
      typeof existingData.criadoEm === 'string' &&
      existingData.criadoEm.length <= 64 &&
      hasValidCreatedAt;

    if (hasRequiredFields) {
      const updatePayload: Record<string, unknown> = {
        ...summaryFields,
        updatedAt: serverTimestamp(),
      };
      if (!('requerenteCpfCnpj' in summaryFields) && 'requerenteCpfCnpj' in existingData) {
        updatePayload.requerenteCpfCnpj = deleteField();
      }
      if (!('dgstResumo' in summaryFields) && 'dgstResumo' in existingData) {
        updatePayload.dgstResumo = deleteField();
      }
      try {
        await updateDoc(targetRef, updatePayload);
        return;
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, targetPath);
      }
    }

    const repairedOwnerUid = clampStr(
      (typeof existingData.ownerUid === 'string' && existingData.ownerUid.trim()) ||
        record.ownerUid ||
        uid,
      128
    );
    const repairedCriadoEm = clampStr(
      (typeof existingData.criadoEm === 'string' && existingData.criadoEm) ||
        record.criadoEm ||
        nowISO,
      64
    );
    try {
      await setDoc(targetRef, {
        ...summaryFields,
        id: safeId,
        scope: WORKSPACE_ID,
        ownerUid: repairedOwnerUid,
        criadoEm: repairedCriadoEm,
        createdAt: hasValidCreatedAt ? existingData.createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, targetPath);
    }
  }

  try {
    await setDoc(targetRef, {
      ...summaryFields,
      id: safeId,
      scope: WORKSPACE_ID,
      ownerUid: clampStr(record.ownerUid || uid, 128),
      criadoEm: clampStr(record.criadoEm || nowISO, 64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, targetPath);
  }
}

export async function saveNotificationToFirestore(
  uid: string,
  record: BuildingNotification,
  isEditing: boolean,
  selectedYearFallback: string,
  _previousYearId?: string,
  onExistingMerge?: (existing: BuildingNotification) => BuildingNotification
): Promise<BuildingNotification> {
  const safeId = sanitizeDocId(record.id);
  const nowISO = new Date().toISOString();
  const targetRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', safeId);
  const targetPath = `workspaces/${WORKSPACE_ID}/processos/${safeId}`;

  try {
    let workingRecord = record;

    // Se for criação com ID determinístico que já existe no V2, faz merge seguro com registro existente hidratado
    if (!isEditing && onExistingMerge) {
      const existingSnap = await getDocFromServer(targetRef).catch(() => getDoc(targetRef));
      if (existingSnap.exists()) {
        const baseExisting = fromFirestoreProcessoV2Doc(existingSnap.data(), safeId);
        const hydratedExisting = await hydrateProcessoDetails(baseExisting, true);
        workingRecord = onExistingMerge(hydratedExisting);
      }
    }

    const targetYear = inferAnoExercicio(workingRecord, selectedYearFallback);
    await ensureYearBucket(uid, targetYear);

    const isUnhydratedEdit = workingRecord._hydrated === false;

    let finalTotalHistorico = Math.max(
      0,
      workingRecord.totalHistorico ?? workingRecord.historico?.length ?? 0
    );
    let finalTemDossie =
      Boolean(workingRecord.temDossieDgst) || hasHeavyDgstDossier(workingRecord.dadosDgst);
    let finalDgstResumo = sanitizeDgstResumoMap(
      workingRecord.dadosDgst || workingRecord.dgstResumo
    );

    if (!isUnhydratedEdit) {
      const cleanLogs = sanitizeHistoricoArray(workingRecord.historico);
      finalTotalHistorico = cleanLogs.length;
      if (hasHeavyDgstDossier(workingRecord.dadosDgst)) {
        finalTemDossie = true;
        finalDgstResumo = sanitizeDgstResumoMap(workingRecord.dadosDgst);
      }
    } else {
      // Registro não hidratado: nunca apaga subcoleções existentes no servidor!
      const existingSnap = await getDocFromServer(targetRef).catch(() => getDoc(targetRef));
      if (existingSnap.exists()) {
        const exData = existingSnap.data() as Record<string, any>;
        if (typeof exData.totalHistorico === 'number') {
          finalTotalHistorico = Math.max(
            exData.totalHistorico,
            workingRecord.historico?.length || 0
          );
        }
        if (exData.temDossieDgst === true) {
          finalTemDossie = true;
        }
        if (!finalDgstResumo && exData.dgstResumo) {
          finalDgstResumo = exData.dgstResumo as DgstResumoData;
        }
      }
    }

    await upsertProcessoV2SummaryDoc(uid, safeId, targetYear, workingRecord, nowISO, {
      totalHistorico: finalTotalHistorico,
      temDossieDgst: finalTemDossie,
      dgstResumo: finalDgstResumo,
    });

    if (!isUnhydratedEdit) {
      const histRes = await syncHistoricoSubcollection(safeId, workingRecord.historico || [], true);
      finalTotalHistorico = histRes.totalLogs;
      if (hasHeavyDgstDossier(workingRecord.dadosDgst)) {
        await syncDossieDgstSubcollection(safeId, workingRecord.dadosDgst);
      }
    } else {
      // Se um novo log ou novo dadosDgst foi adicionado em um registro não hidratado, faz append/merge seguro
      if (Array.isArray(workingRecord.historico) && workingRecord.historico.length > 0) {
        const histRes = await syncHistoricoSubcollection(safeId, workingRecord.historico, false);
        if (histRes.totalLogs !== finalTotalHistorico) {
          finalTotalHistorico = histRes.totalLogs;
          await updateDoc(targetRef, {
            totalHistorico: finalTotalHistorico,
            updatedAt: serverTimestamp(),
          });
        }
      }
      if (hasHeavyDgstDossier(workingRecord.dadosDgst)) {
        const dgstRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', safeId, 'dossie', 'dgst');
        const exDgstSnap = await getDocFromServer(dgstRef).catch(() => getDoc(dgstRef));
        const mergedDgst = exDgstSnap.exists()
          ? { ...(exDgstSnap.data() as DgstDossierData), ...(workingRecord.dadosDgst || {}) }
          : workingRecord.dadosDgst;
        await syncDossieDgstSubcollection(safeId, mergedDgst);
      }
    }

    return {
      ...workingRecord,
      id: safeId,
      scope: WORKSPACE_ID,
      ownerUid: workingRecord.ownerUid || uid,
      anoExercicio: targetYear,
      schemaVersion: 2,
      totalHistorico: finalTotalHistorico,
      temDossieDgst: finalTemDossie,
      ...(finalDgstResumo ? { dgstResumo: finalDgstResumo } : {}),
      _sourceVersion: 2,
      atualizadoEm: clampStr(workingRecord.atualizadoEm || nowISO, 64),
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('{"error":')) {
      throw error;
    }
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
  const path = `workspaces/${WORKSPACE_ID}/processos/${safeId}`;
  const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', safeId);
  const nowISO = new Date().toISOString();

  try {
    const snap = await getDocFromServer(docRef).catch(() => getDoc(docRef));
    if (snap.exists()) {
      await updateDoc(docRef, {
        oculto: willHide,
        atualizadoEm: nowISO,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    // Se só existia na V1, promove para V2 com oculto atualizado
    await saveNotificationToFirestore(
      uid,
      { ...record, oculto: willHide, atualizadoEm: nowISO },
      false,
      yearId
    );
  } catch (error) {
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
  const path = `workspaces/${WORKSPACE_ID}/processos/${safeId}`;
  const docRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', safeId);
  const nowISO = new Date().toISOString();

  try {
    let finalLogs = newHistorico;
    if (record._hydrated === false) {
      const hydrated = await hydrateProcessoDetails(record, true);
      const existingIds = new Set(hydrated.historico.map((h) => h.id));
      const newOnes = newHistorico.filter((h) => !existingIds.has(h.id));
      finalLogs = [...newOnes, ...hydrated.historico];
    }

    const snap = await getDocFromServer(docRef).catch(() => getDoc(docRef));
    if (!snap.exists()) {
      await saveNotificationToFirestore(
        uid,
        { ...record, historico: finalLogs, atualizadoEm: nowISO, _hydrated: true },
        false,
        yearId
      );
      return;
    }

    await syncHistoricoSubcollection(safeId, finalLogs, true);
    await updateDoc(docRef, {
      detalhesSST: sanitizeDetalhesSST(record.detalhesSST),
      totalHistorico: Math.min(5000, finalLogs.length),
      atualizadoEm: nowISO,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function deleteDocRefsInBatches(
  refs: ReturnType<typeof doc>[],
  logPath: string
): Promise<void> {
  const CHUNK_SIZE = 300;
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

async function deleteProcessoSubcollectionsV2(processoId: string): Promise<void> {
  const histSnap = await getDocsFromServer(
    query(
      collection(db, 'workspaces', WORKSPACE_ID, 'processos', processoId, 'historico'),
      where('scope', '==', WORKSPACE_ID)
    )
  ).catch(() =>
    getDocs(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'processos', processoId, 'historico'),
        where('scope', '==', WORKSPACE_ID)
      )
    )
  );
  if (!histSnap.empty) {
    await deleteDocRefsInBatches(
      histSnap.docs.map((d) => d.ref),
      `workspaces/${WORKSPACE_ID}/processos/${processoId}/historico`
    );
  }

  const dgstRef = doc(db, 'workspaces', WORKSPACE_ID, 'processos', processoId, 'dossie', 'dgst');
  await deleteDoc(dgstRef).catch(() => undefined);
}

export async function deleteNotificationFromFirestore(
  _uid: string,
  record: BuildingNotification,
  fallbackYear: string
): Promise<void> {
  const safeId = sanitizeDocId(record.id);
  const yearId = inferAnoExercicio(record, fallbackYear);
  const pathV2 = `workspaces/${WORKSPACE_ID}/processos/${safeId}`;
  const docRefV2 = doc(db, 'workspaces', WORKSPACE_ID, 'processos', safeId);
  const docRefV1 = doc(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications', safeId);

  try {
    await deleteProcessoSubcollectionsV2(safeId);
    await deleteDoc(docRefV2).catch(() => undefined);
    await deleteDoc(docRefV1).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, pathV2);
  }
}

export async function clearYearNotificationsInFirestore(
  _uid: string,
  yearsToClear: string[]
): Promise<number> {
  let totalDeleted = 0;
  for (const yearId of yearsToClear) {
    if (!/^\d{4}$/.test(yearId)) continue;
    const pathV2 = `workspaces/${WORKSPACE_ID}/processos`;
    try {
      const qV2 = query(
        collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
        where('scope', '==', WORKSPACE_ID),
        where('anoExercicio', '==', yearId)
      );
      const snapV2 = await getDocsFromServer(qV2).catch(() => getDocs(qV2));
      for (const d of snapV2.docs) {
        await deleteProcessoSubcollectionsV2(d.id);
      }
      if (!snapV2.empty) {
        await deleteDocRefsInBatches(
          snapV2.docs.map((d) => d.ref),
          pathV2
        );
        totalDeleted += snapV2.size;
      }

      // Remove também cópias legadas V1 para o mesmo exercício evitando ressuscitação em leitura dupla
      const qV1 = query(
        collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
        where('scope', '==', WORKSPACE_ID)
      );
      const snapV1 = await getDocs(qV1).catch(() => null);
      if (snapV1 && !snapV1.empty) {
        await deleteDocRefsInBatches(
          snapV1.docs.map((d) => d.ref),
          `workspaces/${WORKSPACE_ID}/years/${yearId}/notifications`
        );
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, pathV2);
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

  const byYear = new Map<string, BuildingNotification[]>();
  for (const item of items) {
    const yearId = inferAnoExercicio(item, fallbackYear);
    const arr = byYear.get(yearId) || [];
    arr.push(item);
    byYear.set(yearId, arr);
  }

  const yearsTouched = Array.from(byYear.keys()).sort();

  for (const yearId of yearsTouched) {
    await ensureYearBucket(uid, yearId);
  }

  if (replaceExisting) {
    const yearsToWipe = new Set<string>(yearsTouched);
    if (/^\d{4}$/.test(targetYearScope)) {
      yearsToWipe.add(targetYearScope);
    }
    await clearYearNotificationsInFirestore(uid, Array.from(yearsToWipe));
  }

  const existingByYearAndNum = new Map<string, BuildingNotification>();
  if (!replaceExisting) {
    for (const rec of existingRecords) {
      const y = inferAnoExercicio(rec, fallbackYear);
      existingByYearAndNum.set(`${y}::${rec.numero}`, rec);
    }
  }

  const CONCURRENCY = 6;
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

      const shouldUpdate = Boolean(existingMatch && !usedDocIds.has(`updated::${yearId}::${docId}`));
      if (shouldUpdate) {
        usedDocIds.add(`updated::${yearId}::${docId}`);
      }

      const itemToSave: BuildingNotification = {
        ...rawItem,
        id: docId,
        anoExercicio: yearId,
        _hydrated: rawItem._hydrated !== false,
      };

      writeTasks.push(async () => {
        await saveNotificationToFirestore(uid, itemToSave, shouldUpdate, yearId, yearId);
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
  const CONCURRENCY = 6;
  const tasks: Array<() => Promise<void>> = [];

  for (const record of updates) {
    const safeId = sanitizeDocId(record.id);
    const yearId = inferAnoExercicio(record, fallbackYear);
    tasks.push(async () => {
      await saveNotificationToFirestore(
        uid,
        { ...record, id: safeId, anoExercicio: yearId },
        true,
        yearId,
        yearId
      );
      completed += 1;
      onProgress?.(completed, total);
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

    tasks.push(async () => {
      await saveNotificationToFirestore(
        uid,
        { ...record, id: safeId, anoExercicio: yearId },
        false,
        yearId
      );
      completed += 1;
      onProgress?.(completed, total);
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

  const yearsSet = new Set<string>();

  try {
    const v2ProcSnap = await getDocsFromServer(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'processos'), where('scope', '==', WORKSPACE_ID))
    );
    v2ProcSnap.docs.forEach((d) => {
      const y = String(d.data()?.anoExercicio || '');
      if (/^\d{4}$/.test(y)) yearsSet.add(y);
    });
    checks.push({
      label: 'V2 · Processos (Unificados)',
      path: `workspaces/${WORKSPACE_ID}/processos`,
      count: v2ProcSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V2 · Processos (Unificados)',
      path: `workspaces/${WORKSPACE_ID}/processos`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const kpiSnap = await getDocsFromServer(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'estatisticasAnuais'),
        where('scope', '==', WORKSPACE_ID)
      )
    );
    kpiSnap.docs.forEach((d) => {
      const y = String(d.data()?.ano || d.id);
      if (/^\d{4}$/.test(y)) yearsSet.add(y);
    });
    checks.push({
      label: 'V2 · Estatísticas Anuais',
      path: `workspaces/${WORKSPACE_ID}/estatisticasAnuais`,
      count: kpiSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V2 · Estatísticas Anuais',
      path: `workspaces/${WORKSPACE_ID}/estatisticasAnuais`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const v2MinSnap = await getDocsFromServer(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'minutas'), where('scope', '==', WORKSPACE_ID))
    );
    checks.push({
      label: 'V2 · Minutas Unificadas',
      path: `workspaces/${WORKSPACE_ID}/minutas`,
      count: v2MinSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V2 · Minutas Unificadas',
      path: `workspaces/${WORKSPACE_ID}/minutas`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const v2ModSnap = await getDocsFromServer(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'modelos'), where('scope', '==', WORKSPACE_ID))
    );
    checks.push({
      label: 'V2 · Modelos Unificados',
      path: `workspaces/${WORKSPACE_ID}/modelos`,
      count: v2ModSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V2 · Modelos Unificados',
      path: `workspaces/${WORKSPACE_ID}/modelos`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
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

  // Checagem das coleções legadas V1 para transparência durante leitura dupla
  let legacyYears: string[] = [];
  try {
    const yearsSnap = await getDocsFromServer(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'years'), where('scope', '==', WORKSPACE_ID))
    );
    legacyYears = yearsSnap.docs
      .map((d) => String(d.data()?.year || d.id))
      .filter((y) => /^\d{4}$/.test(y))
      .sort();
    legacyYears.forEach((y) => yearsSet.add(y));
    checks.push({
      label: 'V1 Legado · Anos (years)',
      path: `workspaces/${WORKSPACE_ID}/years`,
      count: yearsSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V1 Legado · Anos (years)',
      path: `workspaces/${WORKSPACE_ID}/years`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  for (const yr of legacyYears) {
    const path = `workspaces/${WORKSPACE_ID}/years/${yr}/notifications`;
    try {
      const snap = await getDocsFromServer(
        query(
          collection(db, 'workspaces', WORKSPACE_ID, 'years', yr, 'notifications'),
          where('scope', '==', WORKSPACE_ID)
        )
      );
      checks.push({
        label: `V1 Legado · Processos ${yr}`,
        path,
        count: snap.size,
      });
    } catch (err) {
      checks.push({
        label: `V1 Legado · Processos ${yr}`,
        path,
        count: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  try {
    const tplSnap = await getDocsFromServer(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'textTemplates'),
        where('scope', '==', WORKSPACE_ID)
      )
    );
    checks.push({
      label: 'V1 Legado · Textos DGST',
      path: `workspaces/${WORKSPACE_ID}/textTemplates`,
      count: tplSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V1 Legado · Textos DGST',
      path: `workspaces/${WORKSPACE_ID}/textTemplates`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const funSnap = await getDocsFromServer(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'funesbomTemplates'),
        where('scope', '==', WORKSPACE_ID)
      )
    );
    checks.push({
      label: 'V1 Legado · FUNESBOM',
      path: `workspaces/${WORKSPACE_ID}/funesbomTemplates`,
      count: funSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V1 Legado · FUNESBOM',
      path: `workspaces/${WORKSPACE_ID}/funesbomTemplates`,
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const minAndSnap = await getDocsFromServer(
      query(collection(db, 'minutasAndamento'), where('scope', '==', WORKSPACE_ID))
    );
    checks.push({
      label: 'V1 Legado · minutasAndamento',
      path: 'minutasAndamento',
      count: minAndSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V1 Legado · minutasAndamento',
      path: 'minutasAndamento',
      count: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const minVisSnap = await getDocsFromServer(
      query(collection(db, 'minutasVistoria'), where('scope', '==', WORKSPACE_ID))
    );
    checks.push({
      label: 'V1 Legado · minutasVistoria',
      path: 'minutasVistoria',
      count: minVisSnap.size,
    });
  } catch (err) {
    checks.push({
      label: 'V1 Legado · minutasVistoria',
      path: 'minutasVistoria',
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
    yearsFound: Array.from(yearsSet).sort(),
    checks,
    bravoRg54444Exists,
  };
}
