import {
  AuditLog,
  BuildingNotification,
  DgstDossierData,
  DgstResumoData,
  ResumoAnualKPI,
} from '../types';
import { FiscalizacaoRecord } from '../types/fiscalizacao';
import { calcularPrazoProcesso, getTodayISO, normalizeToISODate, parseProcessoE27 } from './helpers';

const TEXT_ENCODER = new TextEncoder();

export const DUAL_READ_STORAGE_KEY = 'sst_10gbm_v2_dual_read';
export const LAST_BACKUP_STORAGE_KEY = 'sst_10gbm_v2_last_backup_at';

export function isDualReadEnabled(): boolean {
  try {
    const val = localStorage.getItem(DUAL_READ_STORAGE_KEY);
    return val === null ? true : val === '1';
  } catch {
    return true;
  }
}

export function setDualReadEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DUAL_READ_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function getLastBackupTimestamp(): string | null {
  try {
    return localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function markBackupCompletedNow(): string {
  const iso = new Date().toISOString();
  try {
    localStorage.setItem(LAST_BACKUP_STORAGE_KEY, iso);
  } catch {
    // ignore storage errors
  }
  return iso;
}

export function clampUtf8(val: unknown, maxBytes: number): string {
  if (val === null || val === undefined) return '';
  let s = String(val);
  if (s.length * 3 <= maxBytes) return s;
  if (s.length > maxBytes) s = s.slice(0, maxBytes);
  while (s.length > 0 && TEXT_ENCODER.encode(s).length > maxBytes) {
    const excess = TEXT_ENCODER.encode(s).length - maxBytes;
    s = s.slice(0, Math.max(0, s.length - Math.max(1, Math.ceil(excess / 2))));
  }
  return s;
}

export function foldAsciiLower(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function extractDigits(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/[^\d]/g, '');
}

export function extractYear2014Plus(
  record: Partial<BuildingNotification>,
  fallbackYear?: string
): string {
  if (record.anoExercicio && /^(201[4-9]|20[2-9]\d)$/.test(record.anoExercicio)) {
    return record.anoExercicio;
  }

  const parsedProc = parseProcessoE27(record.processo);
  if (parsedProc?.ano && /^(201[4-9]|20[2-9]\d)$/.test(parsedProc.ano)) {
    return parsedProc.ano;
  }

  const candidates = [
    record.anoExercicio,
    record.detalhesSST?.entradaSST,
    record.dataEntrada,
    record.dataExpedicao,
    record.criadoEm,
  ];
  for (const c of candidates) {
    if (!c) continue;
    const s = String(c).trim();
    const isoMatch = s.match(/^(\d{4})-\d{2}-\d{2}/);
    if (isoMatch && Number(isoMatch[1]) >= 2010) return isoMatch[1];
    const brFull = s.match(/^\d{1,2}[\/.-]\d{1,2}[\/.-](\d{4})$/);
    if (brFull && Number(brFull[1]) >= 2010) return brFull[1];
    const brShort = s.match(/^\d{1,2}[\/.-]\d{1,2}[\/.-](\d{2})$/);
    if (brShort) return `20${brShort[1]}`;
    const any4 = s.match(/\b(201[4-9]|20[2-9]\d)\b/);
    if (any4) return any4[1];
  }

  if (fallbackYear && /^\d{4}$/.test(fallbackYear)) {
    return fallbackYear;
  }
  return String(new Date().getFullYear());
}

export function normalizeToISODateSafe(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '-' || trimmed === '- - - -' || trimmed === '00/00/0000') {
    return '';
  }
  const iso = normalizeToISODate(trimmed);
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return iso;
  }
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

export function normalizeProcessoString(
  processo?: string | null,
  numero?: number,
  codigo?: string | null,
  anoExercicio?: string | null
): string {
  const raw = String(processo || '').trim().toUpperCase();
  const parsed = parseProcessoE27(raw, {
    codigo: codigo || undefined,
    ano: anoExercicio || undefined,
  });
  if (parsed) {
    const numStr = parsed.numeroBruto || String(parsed.numero).padStart(5, '0');
    const codStr = (parsed.codigo || codigo || '').replace(/[^\d]/g, '');
    const yrStr = parsed.ano || anoExercicio || '';
    if (codStr && yrStr) return `E27/${numStr}/${codStr}/${yrStr}`;
    if (yrStr) return `E27/${numStr}//${yrStr}`;
  }
  if (raw) return clampUtf8(raw, 64);
  if (typeof numero === 'number' && numero > 0 && anoExercicio) {
    return `E27/${String(numero).padStart(5, '0')}/${codigo || '11220'}/${anoExercicio}`;
  }
  return '';
}

const STOPWORDS_PT = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'em',
  'na',
  'no',
  'para',
  'por',
  'com',
  'ltda',
  'me',
  'epp',
  'eireli',
  'sa',
  's/a',
  'cond',
  'condominio',
  'edificio',
  'edif',
  'rua',
  'av',
  'avenida',
]);

function addToken(set: Set<string>, raw: string, minLen = 2): void {
  const cleaned = foldAsciiLower(raw).replace(/^[^a-z0-9/.-]+|[^a-z0-9/.-]+$/g, '');
  if (!cleaned || cleaned.length < minLen) return;
  const clamped = clampUtf8(cleaned, 64);
  if (clamped) set.add(clamped);
}

function tokenizeWords(set: Set<string>, text?: string | null, maxWords = 12): void {
  if (!text) return;
  const parts = foldAsciiLower(text)
    .split(/[^a-z0-9]+/g)
    .filter((w) => w.length >= 2 && !STOPWORDS_PT.has(w));
  for (const w of parts.slice(0, maxWords)) {
    addToken(set, w, 2);
  }
}

export function buildProcessoSearchTokens(
  record: Partial<BuildingNotification>,
  fallbackYear?: string
): string[] {
  const tokens = new Set<string>();
  const year = extractYear2014Plus(record, fallbackYear);
  const parsed = parseProcessoE27(record.processo, {
    codigo: record.detalhesSST?.codigo,
    ano: year,
  });

  const procNorm = normalizeProcessoString(
    record.processo,
    record.numero,
    record.detalhesSST?.codigo,
    year
  );
  if (procNorm) {
    addToken(tokens, procNorm, 2);
  }
  if (record.processo) {
    addToken(tokens, record.processo, 2);
  }
  if (record.processoAdministrativo) {
    addToken(tokens, record.processoAdministrativo, 2);
  }

  const num = parsed?.numero || (typeof record.numero === 'number' ? record.numero : 0);
  if (num > 0) {
    const rawNum = String(num);
    const pad4 = rawNum.padStart(4, '0');
    const pad5 = rawNum.padStart(5, '0');
    addToken(tokens, rawNum, 1);
    addToken(tokens, pad4, 2);
    addToken(tokens, pad5, 2);
    addToken(tokens, `${rawNum}/${year}`, 4);
    addToken(tokens, `${pad5}/${year}`, 4);
    addToken(tokens, `${rawNum}/${year.slice(-2)}`, 4);
  }

  addToken(tokens, year, 4);
  if (record.codigoDocumento) addToken(tokens, record.codigoDocumento, 2);
  if (record.detalhesSST?.docGerado) addToken(tokens, record.detalhesSST.docGerado, 2);
  if (record.detalhesSST?.processoAntigo) addToken(tokens, record.detalhesSST.processoAntigo, 2);
  if (record.detalhesSST?.processoSeguinte) addToken(tokens, record.detalhesSST.processoSeguinte, 2);
  if (record.detalhesSST?.codigo) addToken(tokens, record.detalhesSST.codigo, 2);

  const daem = record.dadosDgst?.daem || record.dgstResumo?.daem;
  const daemRet = record.dadosDgst?.daemRetificado || record.dgstResumo?.daemRetificado;
  if (daem) addToken(tokens, daem, 3);
  if (daemRet) addToken(tokens, daemRet, 3);

  const cpfCandidates = [
    record.requerenteCpfCnpj,
    record.cpfCnpjLimpo,
    record.proprietario?.cpfOuCnpj,
    record.proprietario?.sindicoCpf,
  ];
  for (const docRaw of cpfCandidates) {
    const d = extractDigits(docRaw);
    if (d.length >= 6) {
      addToken(tokens, d, 6);
      if (d.length === 14) {
        addToken(tokens, d.slice(0, 8), 8); // raiz CNPJ para agrupar filiais
      }
    }
  }

  tokenizeWords(tokens, record.requerente || record.edificacao, 10);
  if (record.edificacao && record.edificacao !== record.requerente) {
    tokenizeWords(tokens, record.edificacao, 6);
  }
  tokenizeWords(tokens, record.proprietario?.nomeOuRazaoSocial, 6);
  tokenizeWords(tokens, record.endereco?.bairro, 4);
  tokenizeWords(tokens, record.endereco?.municipio, 4);
  tokenizeWords(tokens, record.fiscalResponsavel, 3);

  return Array.from(tokens).slice(0, 40);
}

export function buildFiscalizacaoSearchTokens(record: Partial<FiscalizacaoRecord>): string[] {
  const tokens = new Set<string>();
  if (typeof record.codigo === 'number' && record.codigo > 0) {
    const raw = String(record.codigo);
    addToken(tokens, raw, 1);
    addToken(tokens, raw.padStart(4, '0'), 2);
    if (record.anoExpedicao) {
      addToken(tokens, `${raw}/${record.anoExpedicao}`, 4);
    }
  }
  if (record.anoExpedicao) addToken(tokens, record.anoExpedicao, 4);
  if (record.ultimoNumeroAto) addToken(tokens, record.ultimoNumeroAto, 2);
  if (record.processoVinculado) addToken(tokens, record.processoVinculado, 2);
  const cpfDigits = extractDigits(record.documentoCpfCnpj || record.cpfCnpjLimpo);
  if (cpfDigits.length >= 6) {
    addToken(tokens, cpfDigits, 6);
    if (cpfDigits.length === 14) addToken(tokens, cpfDigits.slice(0, 8), 8);
  }
  tokenizeWords(tokens, record.edificacao, 10);
  tokenizeWords(tokens, record.enderecoCompleto, 8);
  tokenizeWords(tokens, record.municipio, 4);
  tokenizeWords(tokens, record.fiscalResponsavel, 3);
  if (record.rgFiscal) addToken(tokens, record.rgFiscal, 2);

  return Array.from(tokens).slice(0, 40);
}

export function extractQuerySearchToken(rawQuery: string): string {
  const trimmed = foldAsciiLower(rawQuery);
  if (!trimmed) return '';

  // Se parece número E27 ou número/ano, prioriza o token numérico ou E27 exato
  const parsed = parseProcessoE27(trimmed);
  if (parsed && parsed.numero > 0) {
    return String(parsed.numero);
  }

  const parts = trimmed.split(/\s+/g).filter(Boolean);
  for (const part of parts) {
    const digits = extractDigits(part);
    if (digits.length >= 11) return digits; // CPF/CNPJ
  }
  for (const part of parts) {
    const clean = part.replace(/^[^a-z0-9/.-]+|[^a-z0-9/.-]+$/g, '');
    if (clean.length >= 2 && !STOPWORDS_PT.has(clean)) {
      return clampUtf8(clean, 64);
    }
  }
  return clampUtf8(trimmed, 64);
}

export function extractDgstResumoFromDossier(
  dgst?: DgstDossierData | DgstResumoData
): DgstResumoData | undefined {
  if (!dgst || typeof dgst !== 'object') return undefined;
  const resumo: DgstResumoData = {};
  const assign = (key: keyof DgstResumoData, maxBytes: number) => {
    const v = dgst[key];
    if (typeof v === 'string' && v.trim()) {
      resumo[key] = clampUtf8(v.trim(), maxBytes);
    }
  };
  assign('daem', 60);
  assign('daemRetificado', 60);
  assign('finalidade', 240);
  assign('receita', 400);
  assign('analistaCompleto', 160);
  assign('vistoriador', 160);
  assign('tipoDocumentoGerado', 160);
  assign('statusPortal', 120);
  assign('ultimaSincronizacao', 64);
  assign('pdfTitulo', 240);
  return Object.keys(resumo).length > 0 ? resumo : undefined;
}

export function hasHeavyDgstDossier(dgst?: DgstDossierData): boolean {
  if (!dgst || typeof dgst !== 'object') return false;
  return Boolean(
    dgst.daem ||
      dgst.daemRetificado ||
      dgst.receita ||
      dgst.valorPrevisto ||
      dgst.finalidade ||
      dgst.credenciado ||
      dgst.numeroCredenciado ||
      dgst.analistaCompleto ||
      dgst.vistoriador ||
      dgst.dataVistoria ||
      dgst.tipoDocumentoGerado ||
      dgst.statusPortal ||
      dgst.parecerTexto ||
      dgst.justificativaTexto ||
      dgst.bilheteTexto ||
      dgst.pdfUrl ||
      dgst.pdfTitulo ||
      dgst.pdfTextoResumo ||
      (Array.isArray(dgst.historicoPareceres) && dgst.historicoPareceres.length > 0) ||
      (Array.isArray(dgst.documentosAnexados) && dgst.documentosAnexados.length > 0) ||
      (Array.isArray(dgst.blocosRecebidos) && dgst.blocosRecebidos.length > 0)
  );
}

export function mergeV2PartsToNotification(
  summary: BuildingNotification,
  historico?: AuditLog[],
  dossie?: DgstDossierData | null
): BuildingNotification {
  const mergedHistorico = Array.isArray(historico)
    ? historico
    : Array.isArray(summary.historico)
      ? summary.historico
      : [];

  const mergedDgst: DgstDossierData | undefined = dossie
    ? { ...(summary.dgstResumo || {}), ...dossie }
    : summary.dadosDgst || (summary.dgstResumo ? { ...summary.dgstResumo } : undefined);

  return {
    ...summary,
    historico: mergedHistorico,
    ...(mergedDgst ? { dadosDgst: mergedDgst } : {}),
    totalHistorico: Array.isArray(historico)
      ? historico.length
      : summary.totalHistorico ?? mergedHistorico.length,
    temDossieDgst: Boolean(dossie) || Boolean(summary.temDossieDgst),
    _hydrated: true,
    _sourceVersion: 2,
  };
}

export function dedupeNotificationsPreferV2(
  v2List: BuildingNotification[],
  v1List: BuildingNotification[]
): BuildingNotification[] {
  const byKey = new Map<string, BuildingNotification>();

  const makeKey = (item: BuildingNotification) => {
    const yr = extractYear2014Plus(item);
    return `${yr}::${item.id}`;
  };

  for (const item of v1List) {
    byKey.set(makeKey(item), { ...item, _sourceVersion: 1, _hydrated: true });
  }

  for (const item of v2List) {
    const key = makeKey(item);
    const v1Fallback = byKey.get(key);
    // Se o registro V2 ainda não hidratou subcoleções mas já temos a versão V1 em memória,
    // reaproveitamos dadosDgst/historico em memória apenas para exibição imediata sem marcar persistência errada
    if (v1Fallback && item._hydrated === false) {
      byKey.set(key, {
        ...item,
        historico:
          item.historico.length > 0 ? item.historico : v1Fallback.historico,
        dadosDgst: item.dadosDgst || v1Fallback.dadosDgst,
        _sourceVersion: 2,
      });
    } else {
      byKey.set(key, { ...item, _sourceVersion: 2 });
    }
  }

  return Array.from(byKey.values());
}

function normalizeLocForKpi(loc?: string): string {
  return (loc || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function isProcessConcludedForKpi(n: BuildingNotification): boolean {
  const prazo = calcularPrazoProcesso(n);
  if (prazo.isConcluido) return true;
  const loc = normalizeLocForKpi(n.detalhesSST?.localizacao);
  return [
    'PRONTO',
    'INTERNET',
    'PASTA INTERNET',
    'PRANCHETA',
    'ENTREGUE NET',
    'CX AUTORIZACOES',
    'CX DE AUTORIZACOES',
    'CAIXA AUTORIZACOES',
    'CAIXA DE AUTORIZACOES',
  ].includes(loc);
}

function parseFiscalizacaoValidadeISO(raw?: string): string {
  const clean = (raw || '').trim();
  if (!clean || clean === '-' || clean === '00/00/0000') return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) return clean.slice(0, 10);
  const m = clean.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return '';
}

export function computeResumoAnualKPI(
  year: string,
  workspaceId: string,
  notifications: BuildingNotification[],
  fiscalizacoes: FiscalizacaoRecord[],
  migradoV2Count?: number
): ResumoAnualKPI {
  const todayISO = getTodayISO();
  const scopedProcs = notifications.filter((n) => extractYear2014Plus(n, year) === year);
  const scopedFisc = fiscalizacoes.filter((f) => {
    if (f.anoExpedicao && /^\d{4}$/.test(f.anoExpedicao)) return f.anoExpedicao === year;
    const m = (f.dataExpedicao || '').match(/\b(19\d{2}|20\d{2})\b/);
    return m ? m[1] === year : false;
  });

  const procNotifs = scopedProcs.filter((n) => n.status === 'Notificação').length;
  const fiscNotifs = scopedFisc.filter((f) => f.status === 'Notificação').length;

  const procAutos = scopedProcs.filter((n) => n.status === 'Auto de Infração').length;
  const fiscAutos = scopedFisc.filter(
    (f) => f.status === '1º Auto de Infração' || f.status === '2º Auto de Infração'
  ).length;

  let procEncerrados = 0;
  let procVencidos = 0;
  for (const n of scopedProcs) {
    if (isProcessConcludedForKpi(n)) {
      procEncerrados++;
    } else if (calcularPrazoProcesso(n).isVencido) {
      procVencidos++;
    }
  }

  let fiscEncerrados = 0;
  let fiscVencidas = 0;
  for (const f of scopedFisc) {
    if (f.status === 'Encerrado' || f.status === 'Cancelado') {
      fiscEncerrados++;
    } else {
      const valISO = parseFiscalizacaoValidadeISO(f.dataValidade);
      if (valISO && valISO < todayISO) {
        fiscVencidas++;
      }
    }
  }

  return {
    id: year,
    scope: workspaceId,
    ano: year,
    totalProcessos: scopedProcs.length,
    totalFiscalizacoes: scopedFisc.length,
    notificacoesAtivas: procNotifs + fiscNotifs,
    autosInfracao: procAutos + fiscAutos,
    vencidos: procVencidos + fiscVencidas,
    encerrados: procEncerrados + fiscEncerrados,
    ...(typeof migradoV2Count === 'number' ? { migradoV2Count } : {}),
    atualizadoEm: new Date().toISOString(),
  };
}
