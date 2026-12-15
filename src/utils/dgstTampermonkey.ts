import {
  AuditLog,
  BuildingNotification,
  DgstDocumentoAnexado,
  DgstDossierData,
  DgstParecerHistoryItem,
  StatusType,
} from '../types';
import {
  calcularPrazoProcesso,
  diffDaysISO,
  formatCpfCnpj,
  formatDateBR,
  inferTipoProcessoPorCodigo,
  normalizeToISODate,
  parseProcessoE27,
} from './helpers';

export type DgstBlockType =
  | 'detalhes_processo'
  | 'detalhe_daem'
  | 'detalhe_processo_2'
  | 'processos_lista'
  | 'pdf_documento'
  | 'pdf_relatorio'
  | 'misto';

export interface DgstIngestQueueItem {
  id: string;
  receivedAt: string;
  source?: string;
  blocoTipo: DgstBlockType;
  e27Processo: string;
  numero: number;
  codigo: string;
  ano: string;
  daem: string;
  payload: Record<string, unknown>;
}

export interface ParsedDgstPayload {
  blocoTipo: DgstBlockType;
  blocosDetectados: DgstBlockType[];
  e27Processo: string;
  numero: number;
  codigo: string;
  ano: string;
  daem: string;
  daemRetificado: string;
  cpfCnpj: string;
  nomeEmpresarial: string;
  tipoSolicitacao: string;
  tipoProcessoNormalizado: string;
  finalidade: string;
  obm: string;
  credenciado: string;
  numeroCredenciado: string;
  analistaCompleto: string;
  vistoriador: string;
  statusPortal: string;
  dataEntradaBR: string;
  dataEntradaISO: string;
  dataVistoriaBR: string;
  dataProntoBR: string;
  dataEntregaBR: string;
  docGerado: string;
  grafico: string;
  tipoDocumentoGerado: string;
  receita: string;
  valorPrevisto: string;
  parecerTexto: string;
  justificativaTexto: string;
  bilheteTexto: string;
  endereco: {
    logradouro: string;
    numero: string;
    complemento: string;
    bairro: string;
    municipio: string;
    estado: string;
    cep: string;
  };
  historicoPareceres: DgstParecerHistoryItem[];
  documentosAnexados: DgstDocumentoAnexado[];
  envioDirDivisaoBR: string;
  dataAoDiretorBR: string;
  aoDiretorLabel: string;
  prontoHistoricoBR: string;
  entregueHistoricoBR: string;
  analistaHistorico: string;
  pdfUrl?: string;
  pdfTitulo?: string;
  pdfPaginas?: number;
  pdfTexto?: string;
  textoSelecionado?: string;
  pdfErro?: string;
}

export interface DgstMilestoneEvent {
  dataHora: string;
  dataBR: string;
  usuario: string;
  analista: string;
  vistoriante: string;
  enviadoPara: string;
}

export interface DgstMilestonesSummary {
  protocolo?: DgstMilestoneEvent;
  arquivo?: DgstMilestoneEvent;
  diretorDivisao?: DgstMilestoneEvent;
  diretor?: DgstMilestoneEvent;
  pronto?: DgstMilestoneEvent;
  entregue?: DgstMilestoneEvent;
  orderedHistory: DgstParecerHistoryItem[];
}

const BLOCK_LABELS: Record<DgstBlockType, string> = {
  detalhes_processo: 'Detalhes do Processo (Bloco 1)',
  detalhe_daem: 'Detalhe do DAEM / Tramitação (Bloco 2)',
  detalhe_processo_2: 'Detalhe do Processo 2 (Bloco 3)',
  processos_lista: 'Lista de Processos (Doc. Gerado)',
  pdf_documento: 'PDF / Documento DGST',
  pdf_relatorio: 'Relatório PDF DGST',
  misto: 'Extração Combinada DGST',
};

export function getDgstBlockLabel(tipo: DgstBlockType | string): string {
  return BLOCK_LABELS[tipo as DgstBlockType] || 'Extração DGST';
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u00a0/g, ' ')
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeFieldKey(key: string): string {
  return cleanStr(key)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeCurrency(val: unknown): string {
  const raw = cleanStr(val);
  if (!raw || raw === '-') return '';
  // Trata casos como "R\n 574.07" ou "R 574.07" -> "R$ 574,07"
  const m = raw.match(/(\d+(?:[.,]\d{3})*[.,]\d{2})/);
  if (m) {
    const numStr = m[1];
    // Se tiver ponto como separador decimal (ex: 574.07) converte para vírgula
    const formatted = /\.\d{2}$/.test(numStr)
      ? numStr.replace(/,/g, '').replace(/\.(\d{2})$/, ',$1')
      : numStr;
    return `R$ ${formatted}`;
  }
  return raw;
}

function extractE27FromAny(text: string): {
  numero: number;
  codigo: string;
  ano: string;
  e27Processo: string;
} | null {
  if (!text) return null;
  const m = text.match(/E-?27\/(\d{1,7})\/(\d{3,6})\/(\d{4})/i);
  if (!m) return null;
  const parsed = parseProcessoE27(`E27/${m[1]}/${m[2]}/${m[3]}`);
  if (!parsed || !parsed.numero || !parsed.formattedE27) return null;
  return {
    numero: parsed.numero,
    codigo: parsed.codigo || m[2],
    ano: parsed.ano || m[3],
    e27Processo: parsed.formattedE27,
  };
}

function normalizeTipoSolicitacao(rawTipo: string, codigo?: string): string {
  const clean = cleanStr(rawTipo);
  if (!clean) return inferTipoProcessoPorCodigo(codigo);
  const norm = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();

  if (norm.includes('CERTIFICADO DE APROVACAO')) return 'CERTIFICADO DE APROVAÇÃO';
  if (norm.includes('LAUDO DE EXIGENCIA') || norm.includes('ANALISE DE PROJETO') || norm.includes('(LAUDO')) {
    return 'LAUDO DE EXIGENCIAS';
  }
  if (norm.includes('AUTORIZACAO DE EVENTO') || norm.includes('EVENTO')) return 'AUTORIZAÇÃO DE EVENTO';
  if (norm.includes('MODIFICACAO ITEM') || norm.includes('MODIFICACAO DE PROJETO')) {
    return 'MODIFICAÇÃO ITEM DE LE';
  }
  if (norm.includes('CERTIFICADO DE DESPACHO')) return 'CERTIFICADO DE DESPACHO';
  if (norm.includes('EMPRESTIMO DE PLANTA')) return 'EMPRESTIMO DE PLANTA';
  if (norm.includes('ACRESCIMO DE AREA')) return 'ACRESCIMO DE AREA';
  if (norm.includes('PRORROGACAO DE PRAZO')) return 'PRORROGAÇÃO DE PRAZO';
  if (norm.includes('BAIXA DE NOTIFICACAO')) return 'BAIXA DE NOTIFICAÇÃO';
  return clean.toUpperCase();
}

function inferGraficoFromDoc(docGerado: string, tipoDoc: string): string {
  const docClean = cleanStr(docGerado).toUpperCase();
  if (docClean) {
    const m = docClean.match(/^([A-Z]{1,6})-/);
    if (m) return m[1];
  }
  const tipoNorm = cleanStr(tipoDoc)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (tipoNorm.includes('ASSISTIDO')) return 'CAA';
  if (tipoNorm.includes('CERTIFICADO DE APROVACAO')) return 'CA';
  if (tipoNorm.includes('LAUDO DE EXIGENCIA')) return 'LE';
  if (tipoNorm.includes('DESPACHO')) return 'DI';
  return '';
}

function parseBrDateTimeSortKey(raw: string): number {
  const m = cleanStr(raw).match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return 0;
  const [, d, mo, y, h = '0', mi = '0', s = '0'] = m;
  return Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s)
  );
}

function extractOnlyDateBR(raw: string): string {
  const m = cleanStr(raw).match(/(\d{2}\/\d{2}\/\d{4})/);
  if (m) return m[1];
  const fmt = formatDateBR(cleanStr(raw));
  return fmt === '-' ? '' : fmt;
}

function formatCepBR(rawCep: string): string {
  const digits = cleanStr(rawCep).replace(/[^\d]/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return cleanStr(rawCep).replace(/[^\d-]/g, '');
}

/**
 * Extrai e ordena cronologicamente os marcos principais do histórico de pareceres DGST
 * (com foco em Data do Pronto e Data de Entrega, preservando hora, usuário e analista).
 */
export function extractDgstMilestones(
  historicoPareceres?: DgstParecerHistoryItem[],
  fallbackProntoBR?: string | null,
  fallbackEntregueBR?: string | null
): DgstMilestonesSummary {
  const orderedHistory = Array.isArray(historicoPareceres)
    ? [...historicoPareceres]
        .filter((h) => h && (h.data || h.usuario || h.enviadoPara))
        .sort((a, b) => parseBrDateTimeSortKey(a.data) - parseBrDateTimeSortKey(b.data))
    : [];

  let protocolo: DgstMilestoneEvent | undefined;
  let arquivo: DgstMilestoneEvent | undefined;
  let diretorDivisao: DgstMilestoneEvent | undefined;
  let diretor: DgstMilestoneEvent | undefined;
  let pronto: DgstMilestoneEvent | undefined;
  let entregue: DgstMilestoneEvent | undefined;

  for (const h of orderedHistory) {
    const destNorm = cleanStr(h.enviadoPara)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const ev: DgstMilestoneEvent = {
      dataHora: cleanStr(h.data),
      dataBR: extractOnlyDateBR(h.data),
      usuario: cleanStr(h.usuario),
      analista: cleanStr(h.analista),
      vistoriante: cleanStr(h.vistoriante),
      enviadoPara: cleanStr(h.enviadoPara),
    };

    if (!protocolo && destNorm.includes('protocolo')) {
      protocolo = ev;
    }
    if (!arquivo && destNorm.includes('arquivo')) {
      arquivo = ev;
    }
    if (destNorm.includes('diretor de divis')) {
      diretorDivisao = ev;
    } else if (destNorm === 'diretor' || destNorm.includes('diretor')) {
      diretor = ev;
    }
    if (destNorm === 'pronto' || destNorm.includes('pronto')) {
      pronto = ev;
    }
    if (destNorm === 'entregue' || destNorm.includes('entregue')) {
      entregue = ev;
    }
  }

  if (!protocolo && arquivo) {
    protocolo = arquivo;
  }

  const fbPronto = extractOnlyDateBR(cleanStr(fallbackProntoBR));
  if (!pronto && fbPronto) {
    pronto = {
      dataHora: fbPronto,
      dataBR: fbPronto,
      usuario: '',
      analista: '',
      vistoriante: '',
      enviadoPara: 'Pronto',
    };
  }

  const fbEntregue = extractOnlyDateBR(cleanStr(fallbackEntregueBR));
  if (!entregue && fbEntregue) {
    entregue = {
      dataHora: fbEntregue,
      dataBR: fbEntregue,
      usuario: '',
      analista: '',
      vistoriante: '',
      enviadoPara: 'Entregue',
    };
  }

  return {
    protocolo,
    arquivo,
    diretorDivisao,
    diretor,
    pronto,
    entregue,
    orderedHistory,
  };
}

function splitLogradouroNumero(rawLogradouro: string): { logradouro: string; numero: string } {
  const clean = cleanStr(rawLogradouro);
  if (!clean) return { logradouro: '', numero: '' };
  const m = clean.match(/^(.+?),\s*([^,]+)$/);
  if (!m) return { logradouro: clean, numero: '' };
  const street = m[1].trim();
  const numPart = m[2].trim();
  if (/^(\d+|S\/N|SN|0)$/i.test(numPart)) {
    return {
      logradouro: street,
      numero: numPart === '0' ? 'S/N' : numPart.toUpperCase(),
    };
  }
  return { logradouro: clean, numero: '' };
}

function splitBairroCidade(raw: string): { bairro: string; municipio: string } {
  const clean = cleanStr(raw);
  if (!clean) return { bairro: '', municipio: '' };
  const parts = clean.split('/').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return {
      bairro: parts[0],
      municipio: parts.slice(1).join(' / '),
    };
  }
  return { bairro: '', municipio: clean };
}

function isEmptyOrPlaceholder(val?: string | null): boolean {
  const clean = cleanStr(val)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
  return (
    !clean ||
    clean === '-' ||
    clean === '- - - -' ||
    clean === 'S/N' ||
    clean === 'NAO' ||
    clean === 'NAO INFORMADO' ||
    clean === 'SEM INFORMACAO' ||
    clean === 'SEM ENDERECO' ||
    clean === 'SEM REQUERENTE' ||
    clean === 'REQUERENTE DGST' ||
    clean === 'A DEFINIR' ||
    clean === 'A INFORMAR' ||
    clean === 'NAO IDENTIFICADO' ||
    /^PROCESSO\s*N[O°º]?\s*\d+$/.test(clean)
  );
}

function isPlaceholderAddress(end?: BuildingNotification['endereco']): boolean {
  if (!end) return true;
  return isEmptyOrPlaceholder(end.logradouro);
}

function isMutableLocationForPronto(loc?: string): boolean {
  const norm = cleanStr(loc)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  return (
    !norm ||
    norm === 'PROTOCOLO' ||
    norm === 'DIR. DIVISAO' ||
    norm === 'DIR DIVISAO' ||
    norm === 'DIRETOR' ||
    norm === 'EM ANALISE'
  );
}

function isMutableLocationForEntregue(loc?: string): boolean {
  const norm = cleanStr(loc)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (!norm) return true;
  return !(
    norm === 'INTERNET' ||
    norm === 'PASTA INTERNET' ||
    norm === 'PRANCHETA' ||
    norm === 'CX AUTORIZACOES' ||
    norm === 'CX DE AUTORIZACOES' ||
    norm === 'CAIXA AUTORIZACOES' ||
    norm === 'CAIXA DE AUTORIZACOES'
  );
}

function cleanPortalStatusText(rawStatus?: string): string {
  return cleanStr(rawStatus)
    .replace(/\s*filtro:.*$/i, '')
    .trim();
}

function normalizeStatusPortalToApp(rawStatus: string, currentStatus?: StatusType): StatusType | null {
  const norm = cleanPortalStatusText(rawStatus)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (!norm) return null;

  if (norm.includes('INDEFERID')) return 'INDEFERIDO';
  if (norm.includes('DEFERID')) return 'DEFERIDO';
  if (norm.includes('ENTREGU')) {
    const curNorm = cleanStr(currentStatus)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (curNorm === 'INDEFERIDO' || curNorm === 'DEFERIDO' || curNorm === 'APROVADO') {
      return null;
    }
    return 'ENTREGUE';
  }
  if (norm === 'PRONTO' || norm.includes('PRONTO')) {
    // Se já estava INDEFERIDO, DEFERIDO, APROVADO ou ENTREGUE, preserva o resultado técnico
    const curNorm = cleanStr(currentStatus)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (curNorm === 'INDEFERIDO' || curNorm === 'DEFERIDO' || curNorm === 'APROVADO' || curNorm === 'ENTREGUE') {
      return null;
    }
    return 'PRONTO';
  }
  if (norm.includes('ANALISE') || norm.includes('DIRETOR') || norm.includes('PROTOCOLO')) {
    const curNorm = cleanStr(currentStatus)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (!curNorm || curNorm === 'NOTIFICAÇÃO' || curNorm === 'NOTIFICACAO') {
      return 'EM ANÁLISE';
    }
  }
  return null;
}

const KNOWN_NON_DOC_KEYS = new Set([
  'numero do processo',
  'número do processo',
  'numero_processo_detectado',
  'daem',
  'daem retificado',
  'tipo da solicitacao',
  'tipo da solicitação',
  'finalidade',
  'obm',
  'credenciado',
  'numero do credenciado',
  'número do credenciado',
  'nome empresarial',
  'nome/empresa',
  'cpf/cnpj',
  'endereco',
  'endereço',
  'logradouro',
  'numero',
  'número',
  'complemento',
  'bairro',
  'bairro/cidade',
  'municipio',
  'município',
  'estado',
  'uf/estado',
  'cep',
  'receita',
  'valor previsto',
  'analista',
  'vistoriador',
  'status',
  'data de entrada',
  'data da vistoria',
  'data da pronto',
  'data da entrega',
  'documento gerado',
  'tipo do documento',
  'detalhe do processo',
  'historico_pareceres',
  'detalhe_daem',
  'bloco_tipo',
  'lista_titulo',
  'status_lista',
  'bilhete_lista',
  'documento',
  'numero_processo',
  'processos',
  'processos_selecionados',
  'processos_detectados',
  'selecao_usuario',
  'texto_selecionado',
  'pdf_texto',
  'texto_pdf',
  'pdf_paginas',
  'url_pdf',
  'titulo_pdf',
  'pdf_erro',
  'pdfs_detectados',
  'linha_pdf',
]);

function extractFieldsFromPdfText(rawText: string): {
  e27Info: ReturnType<typeof extractE27FromAny>;
  daem: string;
  cpfCnpj: string;
  nomeEmpresarial: string;
  obm: string;
  analista: string;
  docGerado: string;
  statusPortal: string;
  dataEntradaBR: string;
  dataProntoBR: string;
  dataEntregaBR: string;
  endereco: string;
  bairro: string;
  municipio: string;
  cep: string;
} {
  const txt = (rawText || '').replace(/\u00a0/g, ' ');
  if (!txt.trim()) {
    return {
      e27Info: null,
      daem: '',
      cpfCnpj: '',
      nomeEmpresarial: '',
      obm: '',
      analista: '',
      docGerado: '',
      statusPortal: '',
      dataEntradaBR: '',
      dataProntoBR: '',
      dataEntregaBR: '',
      endereco: '',
      bairro: '',
      municipio: '',
      cep: '',
    };
  }

  const e27Info = extractE27FromAny(txt);

  const matchLabel = (regex: RegExp): string => {
    const m = txt.match(regex);
    return m && m[1] ? cleanStr(m[1]) : '';
  };

  const daem = matchLabel(/\bDAEM(?:\s*n[º°o.]*)?\s*[:\-]\s*([0-9.\-\/]{5,25})/i);
  const cpfCnpj = matchLabel(
    /\b(?:CPF\/CNPJ|CNPJ\/CPF|CNPJ|CPF)\s*[:\-]?\s*(\d{2,3}\.?\d{3}\.?\d{3}(?:\/?\d{4})?-?\d{2})/i
  );
  const nomeEmpresarial = matchLabel(
    /(?:Nome\s+Empresarial|Raz[ãa]o\s+Social|Requerente|Interessado|Propriet[áa]rio)\s*[:\-]\s*([^\r\n|]{3,140})/i
  );
  const obmMatch = txt.match(/\b(\d{1,2}[º°o]?\s*GBM(?:\s*[-–]\s*[^\r\n,;]{2,40})?)/i);
  const obm = obmMatch ? cleanStr(obmMatch[1]) : '';

  const analista = matchLabel(/\bAnalista\s*[:\-]\s*([^\r\n|]{3,100})/i);

  const docMatch = txt.match(/\b((?:LE|CAA|CA|PAR|NOT|DI|PROC)[-\s]?\d{1,6}(?:\/\d{2,4})?)\b/i);
  const docGerado = docMatch ? cleanStr(docMatch[1]).toUpperCase().replace(/\s+/g, '-') : '';

  let statusPortal = matchLabel(/\bStatus(?:\s+do\s+Processo)?\s*[:\-]\s*([^\r\n|]{3,50})/i);
  if (!statusPortal) {
    if (/\bENTREGUE\b/i.test(txt)) statusPortal = 'Entregue';
    else if (/\bINDEFERIDO\b/i.test(txt)) statusPortal = 'Indeferido';
    else if (/\bDEFERIDO\b/i.test(txt)) statusPortal = 'Deferido';
    else if (/\bPRONTO\b/i.test(txt)) statusPortal = 'Pronto';
    else if (/\bEM\s+AN[ÁA]LISE\b/i.test(txt)) statusPortal = 'Em Análise';
  }

  const dataEntradaBR = matchLabel(/Data\s+d[ea]\s+Entrada\s*[:\-]?\s*(\d{2}\/\d{2}\/\d{4})/i);
  const dataProntoBR = matchLabel(/Data\s+d[ao]\s+Pronto\s*[:\-]?\s*(\d{2}\/\d{2}\/\d{4})/i);
  const dataEntregaBR = matchLabel(/Data\s+d[ae]\s+Entrega\s*[:\-]?\s*(\d{2}\/\d{2}\/\d{4})/i);

  const endereco = matchLabel(/(?:Endere[çc]o|Logradouro)\s*[:\-]\s*([^\r\n|]{4,140})/i);
  const bairro = matchLabel(/\bBairro\s*[:\-]\s*([^\r\n|,]{2,60})/i);
  const municipio = matchLabel(/\bMunic[íi]pio\s*[:\-]\s*([^\r\n|,]{2,60})/i);
  const cep = matchLabel(/\bCEP\s*[:\-]?\s*(\d{5}-?\d{3})/i);

  return {
    e27Info,
    daem,
    cpfCnpj,
    nomeEmpresarial,
    obm,
    analista,
    docGerado,
    statusPortal,
    dataEntradaBR,
    dataProntoBR,
    dataEntregaBR,
    endereco,
    bairro,
    municipio,
    cep,
  };
}

function splitObmReportAddress(rawAddr: string): {
  endereco: string;
  municipio: string;
  estado: string;
  cep: string;
} {
  let text = cleanStr(rawAddr);
  if (!text) return { endereco: '', municipio: '', estado: '', cep: '' };

  let cep = '';
  const mCep = text.match(/(?:\s+|,\s*)(\d{5}-?\d{3})$/);
  if (mCep) {
    cep = formatCepBR(mCep[1]);
    text = text.slice(0, mCep.index).trim();
  }

  let estado = '';
  const mUf = text.match(/\s+(RJ|SP|MG|ES)$/i);
  if (mUf) {
    estado = mUf[1].toUpperCase();
    text = text.slice(0, mUf.index).trim();
  }

  let municipio = '';
  const knownCities: Array<[RegExp, string]> = [
    [/\s+angra\s+dos\s+reis$/i, 'Angra dos Reis'],
    [/\s+itagua[ií]$/i, 'Itaguaí'],
    [/\s+mangaratiba$/i, 'Mangaratiba'],
    [/\s+paraty$/i, 'Paraty'],
    [/\s+rio\s+claro$/i, 'Rio Claro'],
    [/\s+serop[ée]dica$/i, 'Seropédica'],
    [/\s+rio\s+de\s+janeiro$/i, 'Rio de Janeiro'],
  ];
  for (const [rx, canonical] of knownCities) {
    const mCity = text.match(rx);
    if (mCity && mCity.index !== undefined) {
      municipio = canonical;
      text = text.slice(0, mCity.index).trim();
      break;
    }
  }

  return {
    endereco: text,
    municipio,
    estado,
    cep,
  };
}

function parseAfterProcAberto(rawAfter: string): {
  analista: string;
  documento: string;
  dataPronto: string;
  statusLista: string;
  bilhete: string;
} {
  let rest = cleanStr(rawAfter);
  let documento = '';
  const mDoc = rest.match(/\b((?:LE|CAA|CA|PAR|NOT|DAEM|DI|PROC)[-\s]?\d{1,6}(?:\/\d{2,4})?)\b/i);
  if (mDoc && mDoc.index !== undefined) {
    documento = mDoc[1].toUpperCase().replace(/\s+/g, '-');
    rest = `${rest.slice(0, mDoc.index)} ${rest.slice(mDoc.index + mDoc[0].length)}`.replace(/\s+/g, ' ').trim();
  }

  let dataPronto = '';
  const mPronto = rest.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);
  if (mPronto && mPronto.index !== undefined) {
    dataPronto = mPronto[1];
    rest = `${rest.slice(0, mPronto.index)} ${rest.slice(mPronto.index + mPronto[0].length)}`.replace(/\s+/g, ' ').trim();
  }

  let bilhete = '';
  const mBilhete = rest.match(/\b(retorno|bilhete|documento)$/i);
  if (mBilhete && mBilhete.index !== undefined) {
    bilhete = mBilhete[1].toLowerCase();
    rest = rest.slice(0, mBilhete.index).trim();
  }

  let statusLista = '';
  const mStatus = rest.match(
    /(Diretor\s+de\s+Divis[ãa]o|Diretor|Em\s+An[áa]lise|Pronto|Entregue|Protocolo|Arquivo|Vistoria|Indeferido|Deferido)\s*$/i
  );
  if (mStatus && mStatus.index !== undefined) {
    statusLista = cleanStr(mStatus[1]);
    rest = rest.slice(0, mStatus.index).trim();
  }

  return {
    analista: rest,
    documento,
    dataPronto,
    statusLista: statusLista || (dataPronto ? 'Pronto' : 'Em Análise'),
    bilhete,
  };
}

/**
 * Converte texto bruto copiado dos relatórios do DGST ("Relatório de Processos por OBM"
 * ou "Relatório de Processos em Aberto", com ou sem separador '|' ou rótulos Col=Val)
 * em payload estruturado `pdf_relatorio`.
 */
export function parseRawObmReportToPayload(rawText: string): Record<string, unknown> | null {
  let normalized = (rawText || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!normalized) return null;

  // Segmenta caso o usuário tenha colado várias linhas concatenadas em uma única linha
  normalized = normalized
    .replace(/\s+(?=\d{1,3}\s+\d{2}\/\d{2}\/\d{4}\s+E-?27\/)/gi, '\n')
    .replace(
      /\s+(?=(?:Modifica[çc][ãa]o\s+de\s+projeto|Modifica[çc][ãa]o\s+item\s+de\s+LE|Certificado\s+de\s+Aprova[çc][ãa]o|Certificado\s+de\s+Despacho|An[áa]lise\s+de\s+projeto(?:\s*\(Laudo(?:\s+de\s+Exig[êe]ncias?)?\)?)?|Laudo\s+de\s+Exig[êe]ncias?|Autoriza[çc][ãa]o\s+de\s+Evento|Prorroga[çc][ãa]o\s+de\s+Prazo|Acr[ée]scimo\s+de\s+[ÁA]rea|Empr[ée]stimo\s+de\s+Planta|Baixa\s+de\s+Notifica[çc][ãa]o)(?=\s)[^\n]*?\d{2}\/\d{2}\/\d{4}\s+\d{1,3}\s+E-?27\/)/gi,
      '\n'
    );

  const lines = normalized
    .split('\n')
    .map((l) => l.replace(/[\t ]+/g, ' ').trim())
    .filter(Boolean);

  let obmHeader = '';
  for (const line of lines.slice(0, 12)) {
    const mObm = line.match(/OBM\s*[:\-]\s*(.+?)(?=\s+(?:Seq\.|Entrada|Processo|Solicita[çc][ãa]o|Analista)\b|$)/i);
    if (mObm && mObm[1]) {
      obmHeader = cleanStr(mObm[1]);
      break;
    }
  }

  const regexProc = /(E-?27\/\d{1,7}\/\d{3,6}\/\d{4})/i;
  const regexStreetStart =
    /\b(?:Rua|R\.|Estrada|Est\.?|Rodovia|Rod\.?|Av\.?|Avenida|Travessa|Tv\.?|Alameda|Al\.?|Condom[íi]nio|Cond\.?|Pra[çc]a|P[çc]a\.?|Loteamento|Largo|Via|Beco|Servid[ãa]o|Viela|S[íi]tio|Fazenda|Ch[áa]cara|Ilha|Morro)\b/i;
  const regexSolicPrefix =
    /^(Modifica[çc][ãa]o\s+de\s+projeto|Modifica[çc][ãa]o\s+item(?:\s+de\s+LE)?|Certificado\s+de\s+Aprova[çc][ãa]o|Certificado\s+de\s+Despacho|An[áa]lise\s+de\s+projeto(?:\s*\(Laudo(?:\s+de\s+Exig[êe]ncias?)?\)?)?|Laudo\s+de\s+Exig[êe]ncias?|Autoriza[çc][ãa]o\s+de\s+Evento|Prorroga[çc][ãa]o\s+de\s+Prazo|Acr[ée]scimo\s+de\s+[ÁA]rea|Empr[ée]stimo\s+de\s+Planta|Baixa\s+de\s+Notifica[çc][ãa]o)\s+(.+)$/i;

  const isRelatorioAbertoGlobal =
    /(?:Solicita[çc][ãa]o|Bilhete|Analista)/i.test(normalized.slice(0, 400)) &&
    !/(?:Endere[çc]o)/i.test(normalized.slice(0, 400));

  const processos: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const mProc = line.match(regexProc);
    if (!mProc) continue;
    const numeroProcesso = mProc[1].toUpperCase();
    if (seen.has(numeroProcesso)) continue;

    let dataEntrada = '';
    let dataPronto = '';
    let requerente = '';
    let enderecoBruto = '';
    let tipoSolicitacao = '';
    let analista = '';
    let documento = '';
    let statusLista = '';
    let bilhete = '';

    // 1. Formato rotulado (Col=Valor | ...) gerado pelo pdf.js mapeado por cabeçalho
    if (line.includes('|') && /(?:Processo|Solicita[çc][ãa]o|Nome|Requerente|Endere[çc]o)=/i.test(line)) {
      const cols = new Map<string, string>();
      for (const seg of line.split('|')) {
        const eqIdx = seg.indexOf('=');
        if (eqIdx > 0) {
          const k = normalizeFieldKey(seg.slice(0, eqIdx));
          const v = cleanStr(seg.slice(eqIdx + 1));
          cols.set(k, v);
        }
      }
      dataEntrada = cols.get('entrada') || cols.get('data') || '';
      tipoSolicitacao = cols.get('solicitacao') || '';
      requerente = cols.get('requerente') || cols.get('nome') || '';
      enderecoBruto = cols.get('endereco') || '';
      statusLista = cols.get('status') || '';
      analista = cols.get('analista') || '';
      documento = cols.get('documento') || '';
      dataPronto = cols.get('pronto') || '';
      bilhete = cols.get('bilhete') || '';
    } else if (line.includes('|')) {
      const parts = line.split('|').map((p) => p.trim());
      const procIdx = parts.findIndex((p) => regexProc.test(p));
      const beforeProc = procIdx > 0 ? parts.slice(0, procIdx).join(' ') : '';
      const mEnt = beforeProc.match(/(\d{2}\/\d{2}\/\d{4})/);
      if (mEnt) dataEntrada = mEnt[1];
      const afterProc = procIdx >= 0 ? parts.slice(procIdx + 1) : [];
      if (afterProc.length > 0) {
        const last = afterProc[afterProc.length - 1];
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(last)) {
          dataPronto = last;
          afterProc.pop();
        }
      }
      if (afterProc.length >= 2) {
        requerente = afterProc[0];
        enderecoBruto = afterProc.slice(1).join(' ');
      } else if (afterProc.length === 1) {
        const resto = afterProc[0];
        const mStreet = resto.match(regexStreetStart);
        if (mStreet && mStreet.index !== undefined && mStreet.index > 0) {
          requerente = resto.slice(0, mStreet.index).trim();
          enderecoBruto = resto.slice(mStreet.index).trim();
        } else {
          requerente = resto;
        }
      }
    } else {
      const procIdx = mProc.index ?? 0;
      const beforeProc = line.slice(0, procIdx).trim();
      const afterProc = line.slice(procIdx + mProc[0].length).trim();

      // Detecta Relatório em Aberto quando há "<Solicitação> <Nome> <DD/MM/YYYY> <Seq>" antes de E27/...
      const mBeforeAberto = beforeProc.match(/^(.+?)\s+(\d{2}\/\d{2}\/\d{4})\s+\d{1,4}$/);
      if (mBeforeAberto || isRelatorioAbertoGlobal) {
        if (mBeforeAberto) {
          const textBeforeDate = mBeforeAberto[1].trim();
          dataEntrada = mBeforeAberto[2];
          const mSolic = textBeforeDate.match(regexSolicPrefix);
          if (mSolic) {
            tipoSolicitacao = cleanStr(mSolic[1]);
            requerente = cleanStr(mSolic[2]);
          } else {
            requerente = textBeforeDate;
          }
        } else {
          const mEnt = beforeProc.match(/(\d{2}\/\d{2}\/\d{4})/);
          if (mEnt) dataEntrada = mEnt[1];
        }

        const parsedAfter = parseAfterProcAberto(afterProc);
        analista = parsedAfter.analista;
        documento = parsedAfter.documento;
        dataPronto = parsedAfter.dataPronto;
        statusLista = parsedAfter.statusLista;
        bilhete = parsedAfter.bilhete;
      } else {
        // Relatório de Processos por OBM: "[Seq] <Data> E27/... <Requerente> <Endereço> [Pronto]"
        const mEnt = beforeProc.match(/(\d{2}\/\d{2}\/\d{4})/);
        if (mEnt) dataEntrada = mEnt[1];

        let restAfter = afterProc;
        const mPronto = restAfter.match(/\s+(\d{2}\/\d{2}\/\d{4})$/);
        if (mPronto && mPronto.index !== undefined) {
          dataPronto = mPronto[1];
          restAfter = restAfter.slice(0, mPronto.index).trim();
        }

        const mStreet = restAfter.match(regexStreetStart);
        if (mStreet && mStreet.index !== undefined && mStreet.index > 0) {
          requerente = restAfter.slice(0, mStreet.index).trim();
          enderecoBruto = restAfter.slice(mStreet.index).trim();
        } else {
          requerente = restAfter;
        }
      }
    }

    const addrParts = splitObmReportAddress(enderecoBruto);
    seen.add(numeroProcesso);
    processos.push({
      numero_processo: numeroProcesso,
      ...(dataEntrada ? { data_entrada: dataEntrada } : {}),
      ...(tipoSolicitacao ? { tipo_solicitacao: tipoSolicitacao } : {}),
      ...(requerente ? { requerente } : {}),
      ...(addrParts.endereco ? { endereco: addrParts.endereco } : {}),
      ...(addrParts.municipio ? { municipio: addrParts.municipio } : {}),
      ...(addrParts.estado ? { estado: addrParts.estado } : {}),
      ...(addrParts.cep ? { cep: addrParts.cep } : {}),
      ...(analista ? { analista } : {}),
      ...(documento ? { documento } : {}),
      ...(bilhete ? { bilhete } : {}),
      ...(obmHeader ? { obm: obmHeader } : {}),
      ...(dataPronto ? { data_pronto: dataPronto } : {}),
      status_lista: statusLista || (dataPronto ? 'Pronto' : 'Em Análise'),
      linha_pdf: line.slice(0, 300),
      marcado: false,
    });
  }

  if (processos.length === 0) return null;

  return {
    bloco_tipo: 'pdf_relatorio',
    ...(obmHeader ? { OBM: obmHeader } : {}),
    titulo_pdf: isRelatorioAbertoGlobal
      ? 'Relatório de Processos em Aberto'
      : 'Relatório de Processos por OBM',
    processos,
    texto_selecionado: normalized.slice(0, 12000),
  };
}

/**
 * Analisa e normaliza qualquer JSON extraído de qualquer uma das 3 telas do DGST
 * (ou combinação delas), extraindo identificadores, datas, pareceres, DAEM e documentos.
 */
export function parseDgstTampermonkeyPayload(
  rawPayload: Record<string, unknown>
): ParsedDgstPayload {
  const payload = rawPayload || {};
  const detalheDaem =
    payload.detalhe_daem &&
    typeof payload.detalhe_daem === 'object' &&
    !Array.isArray(payload.detalhe_daem)
      ? (payload.detalhe_daem as Record<string, unknown>)
      : null;

  const rawProcessosSel = Array.isArray(payload.processos_selecionados)
    ? payload.processos_selecionados.filter(
        (r): r is Record<string, unknown> => Boolean(r && typeof r === 'object')
      )
    : [];
  const rawProcessosLista = Array.isArray(payload.processos)
    ? payload.processos.filter(
        (r): r is Record<string, unknown> => Boolean(r && typeof r === 'object')
      )
    : [];
  const primaryListaRow =
    rawProcessosSel[0] || (rawProcessosLista.length === 1 ? rawProcessosLista[0] : null);
  const rawSelecao =
    payload.selecao_usuario &&
    typeof payload.selecao_usuario === 'object' &&
    !Array.isArray(payload.selecao_usuario)
      ? (payload.selecao_usuario as Record<string, unknown>)
      : null;

  const pdfTextoRaw =
    typeof payload.pdf_texto === 'string'
      ? payload.pdf_texto
      : typeof payload.texto_pdf === 'string'
      ? payload.texto_pdf
      : '';
  const textoSelecionadoRaw =
    typeof payload.texto_selecionado === 'string'
      ? payload.texto_selecionado
      : rawSelecao && typeof rawSelecao.texto === 'string'
      ? rawSelecao.texto
      : '';
  const pdfUrl = typeof payload.url_pdf === 'string' ? cleanStr(payload.url_pdf) : '';
  const pdfTitulo = typeof payload.titulo_pdf === 'string' ? cleanStr(payload.titulo_pdf) : '';
  const pdfErro = typeof payload.pdf_erro === 'string' ? cleanStr(payload.pdf_erro) : '';
  const pdfPaginas =
    typeof payload.pdf_paginas === 'number' && Number.isFinite(payload.pdf_paginas)
      ? payload.pdf_paginas
      : undefined;

  const pdfExtracted = extractFieldsFromPdfText(
    [pdfTextoRaw, textoSelecionadoRaw].filter(Boolean).join('\n')
  );

  // 1. Localiza o código E27/PROC/COD/ANO em campos diretos ou em títulos de chaves (ex: Bloco 2 / Lista / PDF)
  let e27Info: ReturnType<typeof extractE27FromAny> = null;
  const directProcFields = [
    payload['Número do Processo'],
    payload['numero_processo_detectado'],
    payload['numeroProcesso'],
    payload['processo'],
    payload['numero_processo'],
    primaryListaRow?.numero_processo,
  ];
  for (const cand of directProcFields) {
    if (typeof cand === 'string') {
      e27Info = extractE27FromAny(cand);
      if (e27Info) break;
    }
  }
  if (!e27Info && rawSelecao && Array.isArray(rawSelecao.processos)) {
    for (const cand of rawSelecao.processos) {
      if (typeof cand === 'string') {
        e27Info = extractE27FromAny(cand);
        if (e27Info) break;
      }
    }
  }
  if (!e27Info && Array.isArray(payload.processos_detectados)) {
    for (const cand of payload.processos_detectados) {
      if (typeof cand === 'string') {
        e27Info = extractE27FromAny(cand);
        if (e27Info) break;
      }
    }
  }
  if (!e27Info) {
    e27Info =
      pdfExtracted.e27Info ||
      extractE27FromAny(pdfTitulo) ||
      extractE27FromAny(pdfUrl);
  }

  let parecerTexto = '';
  let justificativaTexto = '';
  let bilheteTexto = '';
  let statusFromTramitacaoKey = '';
  const documentosAnexados: DgstDocumentoAnexado[] = [];

  for (const [rawKey, rawVal] of Object.entries(payload)) {
    const keyClean = cleanStr(rawKey);
    const keyLower = keyClean.toLowerCase();
    const valClean = typeof rawVal === 'string' || typeof rawVal === 'number'
      ? cleanStr(rawVal)
      : '';

    if (!e27Info) {
      e27Info = extractE27FromAny(keyClean) || extractE27FromAny(valClean);
    }

    if (keyLower.startsWith('tramitação do processo') || keyLower.startsWith('tramitacao do processo')) {
      const mStatus = keyClean.match(/tramita[çc][ãa]o do processo\s*-\s*(.+)$/i);
      if (mStatus?.[1]) {
        statusFromTramitacaoKey = cleanStr(mStatus[1]);
      }
      continue;
    }

    if (keyLower.startsWith('parecer do processo')) {
      if (valClean) parecerTexto = valClean;
      continue;
    }

    if (keyLower.startsWith('justificativa da atualização') || keyLower.startsWith('justificativa da atualizacao')) {
      if (valClean) justificativaTexto = valClean;
      continue;
    }

    if (keyLower.startsWith('bilhete -') || keyLower === 'bilhete' || keyLower === 'bilhete_lista') {
      if (valClean) bilheteTexto = valClean;
      continue;
    }

    const keyNorm = keyLower.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const isKnownKey =
      KNOWN_NON_DOC_KEYS.has(keyLower) || KNOWN_NON_DOC_KEYS.has(keyNorm);

    if (!isKnownKey && typeof rawVal !== 'object' && keyClean) {
      // Itens da lista de documentos do Bloco 2 (ART, Comprovante de pagamento, Documentação Completa, etc.)
      if (valClean) {
        documentosAnexados.push({
          nome: keyClean.slice(0, 240),
          valor: valClean.slice(0, 80),
        });
      }
    }
  }

  const normalizedPayloadLookup = new Map<string, string>();
  for (const [k, v] of Object.entries(payload)) {
    if (typeof v === 'string' || typeof v === 'number') {
      const cleaned = cleanStr(v);
      if (cleaned) {
        normalizedPayloadLookup.set(normalizeFieldKey(k), cleaned);
      }
    }
  }
  if (detalheDaem) {
    for (const [k, v] of Object.entries(detalheDaem)) {
      if (typeof v === 'string' || typeof v === 'number') {
        const cleaned = cleanStr(v);
        const nk = normalizeFieldKey(k);
        if (cleaned && !normalizedPayloadLookup.has(nk)) {
          normalizedPayloadLookup.set(nk, cleaned);
        }
      }
    }
  }

  const getField = (...keys: string[]): string => {
    for (const k of keys) {
      if (payload[k] !== undefined && payload[k] !== null) {
        const v = cleanStr(payload[k]);
        if (v) return v;
      }
      if (detalheDaem && detalheDaem[k] !== undefined && detalheDaem[k] !== null) {
        const v = cleanStr(detalheDaem[k]);
        if (v) return v;
      }
      const normFound = normalizedPayloadLookup.get(normalizeFieldKey(k));
      if (normFound) return normFound;
    }
    return '';
  };

  // Fallback numérico se o campo "Número do Processo" vier apenas numérico
  let numero = e27Info?.numero || 0;
  let codigo = e27Info?.codigo || '';
  let ano = e27Info?.ano || '';
  let e27Processo = e27Info?.e27Processo || '';

  if (!numero) {
    const rawNum = getField('Número do Processo', 'numero_processo_detectado', 'processo');
    const parsedNum = parseProcessoE27(rawNum);
    if (parsedNum?.numero) {
      numero = parsedNum.numero;
      codigo = codigo || parsedNum.codigo || '';
      ano = ano || parsedNum.ano || '';
      e27Processo = parsedNum.formattedE27 || '';
    }
  }

  // Histórico dos pareceres (Bloco 1)
  const rawHist = Array.isArray(payload.historico_pareceres)
    ? payload.historico_pareceres
    : [];
  const historicoPareceres: DgstParecerHistoryItem[] = rawHist
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      data: cleanStr(item.data),
      usuario: cleanStr(item.usuario),
      analista: cleanStr(item.analista),
      vistoriante: cleanStr(item.vistoriante),
      enviadoPara: cleanStr(item.enviado_para || item.enviadoPara),
    }))
    .filter((item) => item.data || item.usuario || item.enviadoPara)
    .sort((a, b) => parseBrDateTimeSortKey(a.data) - parseBrDateTimeSortKey(b.data));

  const milestones = extractDgstMilestones(historicoPareceres);
  const envioDirDivisaoBR = milestones.diretorDivisao?.dataBR || '';
  const dataAoDiretorBR = milestones.diretor?.dataBR || '';
  const aoDiretorLabel =
    milestones.diretor?.analista ||
    milestones.diretor?.usuario ||
    (dataAoDiretorBR ? 'Diretor' : '');
  const prontoHistoricoBR = milestones.pronto?.dataBR || '';
  const entregueHistoricoBR = milestones.entregue?.dataBR || '';
  const protocoloHistoricoBR = milestones.protocolo?.dataBR || '';

  let analistaHistorico =
    milestones.pronto?.analista ||
    milestones.diretor?.analista ||
    '';
  if (!analistaHistorico) {
    for (const h of historicoPareceres) {
      if (h.analista) analistaHistorico = h.analista;
    }
  }

  const daem = getField('DAEM') || pdfExtracted.daem;
  const daemRetificado = getField('DAEM retificado');
  const cpfCnpjRaw = getField('CPF/CNPJ') || pdfExtracted.cpfCnpj;
  const cpfCnpjDigits = cpfCnpjRaw.replace(/[^\d]/g, '');
  const cpfCnpj = cpfCnpjDigits ? formatCpfCnpj(cpfCnpjDigits) : cpfCnpjRaw;

  const nomeEmpresarial =
    getField('Nome Empresarial', 'Nome/Empresa') ||
    cleanStr(primaryListaRow?.requerente) ||
    pdfExtracted.nomeEmpresarial;
  const tipoSolicitacao =
    getField('Tipo da Solicitação', 'Tipo da Solicitacao') ||
    cleanStr(primaryListaRow?.tipo_solicitacao);
  const tipoProcessoNormalizado = normalizeTipoSolicitacao(tipoSolicitacao, codigo);
  const finalidade = getField('Finalidade');
  const obm = getField('OBM') || cleanStr(primaryListaRow?.obm) || pdfExtracted.obm;
  if (!bilheteTexto && primaryListaRow?.bilhete) {
    bilheteTexto = cleanStr(primaryListaRow.bilhete);
  }
  const credenciado = getField('Credenciado');
  const numeroCredenciado = getField('Número do Credenciado', 'Numero do Credenciado');

  const analistaCompleto =
    getField('Analista') || cleanStr(primaryListaRow?.analista) || pdfExtracted.analista;
  const vistoriador = getField('Vistoriador');
  const statusPortal = cleanPortalStatusText(
    getField('Status') ||
      statusFromTramitacaoKey ||
      cleanStr(primaryListaRow?.status_lista) ||
      getField('status_lista') ||
      pdfExtracted.statusPortal
  );

  const dataEntradaBR =
    extractOnlyDateBR(getField('Data de Entrada') || cleanStr(primaryListaRow?.data_entrada)) ||
    protocoloHistoricoBR ||
    pdfExtracted.dataEntradaBR;
  if (!ano && dataEntradaBR) {
    const mAno = dataEntradaBR.match(/(\d{4})$/);
    if (mAno) ano = mAno[1];
  }
  const dataEntradaISO = normalizeToISODate(dataEntradaBR);

  const dataVistoriaBR = extractOnlyDateBR(getField('Data da Vistoria'));
  const dataProntoBR =
    extractOnlyDateBR(getField('Data da Pronto') || cleanStr(primaryListaRow?.data_pronto)) ||
    prontoHistoricoBR ||
    pdfExtracted.dataProntoBR;
  const dataEntregaBR =
    extractOnlyDateBR(getField('Data da Entrega')) ||
    entregueHistoricoBR ||
    pdfExtracted.dataEntregaBR;

  const docGerado =
    getField('Documento Gerado', 'documento', 'Documento') ||
    cleanStr(primaryListaRow?.documento) ||
    pdfExtracted.docGerado;
  const tipoDocumentoGerado = getField('Tipo do Documento');
  const grafico = inferGraficoFromDoc(docGerado, tipoDocumentoGerado || tipoSolicitacao);

  const receita = getField('Receita');
  const valorPrevisto = normalizeCurrency(getField('Valor previsto'));

  // Endereço (prioriza campos estruturados de Bloco 1/3, depois fallback do Bloco 2 e PDF)
  const logradouroDireto =
    getField('Endereço', 'Endereco') ||
    cleanStr(primaryListaRow?.endereco) ||
    pdfExtracted.endereco;
  const numeroDireto = getField('Número', 'Numero');
  const complemento = getField('Complemento');
  const bairroDireto = getField('Bairro') || pdfExtracted.bairro;
  const municipioDireto =
    getField('Município', 'Municipio') ||
    cleanStr(primaryListaRow?.municipio) ||
    pdfExtracted.municipio;
  const estadoDireto = getField('Estado') || cleanStr(primaryListaRow?.estado);
  const cep = formatCepBR(
    getField('CEP') || cleanStr(primaryListaRow?.cep) || pdfExtracted.cep
  );

  const logradouroDaemSplit = splitLogradouroNumero(getField('Logradouro'));
  const bairroCidadeSplit = splitBairroCidade(getField('Bairro/Cidade'));
  const ufEstado = getField('UF/Estado');

  const endereco = {
    logradouro: logradouroDireto || logradouroDaemSplit.logradouro,
    numero: numeroDireto || logradouroDaemSplit.numero,
    complemento,
    bairro: bairroDireto || bairroCidadeSplit.bairro,
    municipio: municipioDireto || bairroCidadeSplit.municipio,
    estado: estadoDireto || (ufEstado ? ufEstado.split('/')[0].trim() : ''),
    cep,
  };

  // Detecta blocos presentes
  const blocoTipoRaw = getField('bloco_tipo');
  const isPdfRelatorio = blocoTipoRaw === 'pdf_relatorio';
  const isPdfDocumento =
    blocoTipoRaw === 'pdf_documento' ||
    Boolean(pdfTextoRaw.trim() || pdfUrl || textoSelecionadoRaw.trim());
  const isListaPayload =
    !isPdfRelatorio &&
    (blocoTipoRaw === 'processos_lista' ||
      rawProcessosSel.length > 0 ||
      rawProcessosLista.length > 0);
  const blocosDetectados: DgstBlockType[] = [];
  if (historicoPareceres.length > 0 || (logradouroDireto && !docGerado && !detalheDaem && !isPdfDocumento)) {
    blocosDetectados.push('detalhes_processo');
  }
  if (detalheDaem || receita || valorPrevisto || documentosAnexados.length > 0 || statusFromTramitacaoKey) {
    blocosDetectados.push('detalhe_daem');
  }
  if (
    !isListaPayload &&
    !isPdfRelatorio &&
    !isPdfDocumento &&
    (docGerado || tipoDocumentoGerado || analistaCompleto || getField('Data de Entrada') || getField('Data da Pronto'))
  ) {
    blocosDetectados.push('detalhe_processo_2');
  }
  if (isPdfRelatorio) {
    blocosDetectados.push('pdf_relatorio');
  } else if (isPdfDocumento && blocosDetectados.length === 0) {
    blocosDetectados.push('pdf_documento');
  }
  if (isListaPayload) {
    blocosDetectados.push('processos_lista');
  }

  const uniqueBlocos = Array.from(new Set(blocosDetectados));
  const blocoTipo: DgstBlockType =
    uniqueBlocos.length === 1
      ? uniqueBlocos[0]
      : uniqueBlocos.length > 1
      ? 'misto'
      : 'detalhes_processo';

  return {
    blocoTipo,
    blocosDetectados: uniqueBlocos.length > 0 ? uniqueBlocos : [blocoTipo],
    e27Processo,
    numero,
    codigo,
    ano,
    daem,
    daemRetificado,
    cpfCnpj,
    nomeEmpresarial,
    tipoSolicitacao,
    tipoProcessoNormalizado,
    finalidade,
    obm,
    credenciado,
    numeroCredenciado,
    analistaCompleto,
    vistoriador,
    statusPortal,
    dataEntradaBR,
    dataEntradaISO,
    dataVistoriaBR,
    dataProntoBR,
    dataEntregaBR,
    docGerado,
    grafico,
    tipoDocumentoGerado,
    receita,
    valorPrevisto,
    parecerTexto,
    justificativaTexto,
    bilheteTexto,
    endereco,
    historicoPareceres,
    documentosAnexados,
    envioDirDivisaoBR,
    dataAoDiretorBR,
    aoDiretorLabel,
    prontoHistoricoBR,
    entregueHistoricoBR,
    analistaHistorico,
    ...(pdfUrl ? { pdfUrl } : {}),
    ...(pdfTitulo ? { pdfTitulo } : {}),
    ...(pdfPaginas ? { pdfPaginas } : {}),
    ...(pdfTextoRaw.trim() ? { pdfTexto: pdfTextoRaw.trim().slice(0, 12000) } : {}),
    ...(textoSelecionadoRaw.trim() ? { textoSelecionado: textoSelecionadoRaw.trim().slice(0, 6000) } : {}),
    ...(pdfErro ? { pdfErro } : {}),
  };
}

/**
 * Mescla dois ParsedDgstPayload (ex: quando operador envia Bloco 1, 2 e 3 antes de confirmar um processo novo).
 */
export function mergeParsedDgstPayloads(
  base: ParsedDgstPayload,
  incoming: ParsedDgstPayload
): ParsedDgstPayload {
  const docMap = new Map<string, DgstDocumentoAnexado>();
  for (const d of [...base.documentosAnexados, ...incoming.documentosAnexados]) {
    if (d.nome) docMap.set(d.nome, d);
  }

  const histMerged =
    incoming.historicoPareceres.length >= base.historicoPareceres.length
      ? incoming.historicoPareceres
      : base.historicoPareceres;

  const blocosMerged = Array.from(
    new Set([...base.blocosDetectados, ...incoming.blocosDetectados])
  );

  return {
    blocoTipo: blocosMerged.length > 1 ? 'misto' : blocosMerged[0] || incoming.blocoTipo,
    blocosDetectados: blocosMerged,
    e27Processo: incoming.e27Processo || base.e27Processo,
    numero: incoming.numero || base.numero,
    codigo: incoming.codigo || base.codigo,
    ano: incoming.ano || base.ano,
    daem: incoming.daem || base.daem,
    daemRetificado:
      incoming.daemRetificado && incoming.daemRetificado !== '-'
        ? incoming.daemRetificado
        : base.daemRetificado || incoming.daemRetificado,
    cpfCnpj: incoming.cpfCnpj || base.cpfCnpj,
    nomeEmpresarial: !isEmptyOrPlaceholder(incoming.nomeEmpresarial)
      ? incoming.nomeEmpresarial
      : !isEmptyOrPlaceholder(base.nomeEmpresarial)
      ? base.nomeEmpresarial
      : incoming.nomeEmpresarial || base.nomeEmpresarial,
    tipoSolicitacao: incoming.tipoSolicitacao || base.tipoSolicitacao,
    tipoProcessoNormalizado: incoming.tipoProcessoNormalizado || base.tipoProcessoNormalizado,
    finalidade: incoming.finalidade || base.finalidade,
    obm: incoming.obm || base.obm,
    credenciado: incoming.credenciado || base.credenciado,
    numeroCredenciado: incoming.numeroCredenciado || base.numeroCredenciado,
    analistaCompleto: incoming.analistaCompleto || base.analistaCompleto,
    vistoriador: incoming.vistoriador || base.vistoriador,
    statusPortal: incoming.statusPortal || base.statusPortal,
    dataEntradaBR: incoming.dataEntradaBR || base.dataEntradaBR,
    dataEntradaISO: incoming.dataEntradaISO || base.dataEntradaISO,
    dataVistoriaBR: incoming.dataVistoriaBR || base.dataVistoriaBR,
    dataProntoBR: incoming.dataProntoBR || base.dataProntoBR,
    dataEntregaBR: incoming.dataEntregaBR || base.dataEntregaBR,
    docGerado: incoming.docGerado || base.docGerado,
    grafico: incoming.grafico || base.grafico,
    tipoDocumentoGerado: incoming.tipoDocumentoGerado || base.tipoDocumentoGerado,
    receita: incoming.receita || base.receita,
    valorPrevisto: incoming.valorPrevisto || base.valorPrevisto,
    parecerTexto: incoming.parecerTexto || base.parecerTexto,
    justificativaTexto: incoming.justificativaTexto || base.justificativaTexto,
    bilheteTexto: incoming.bilheteTexto || base.bilheteTexto,
    endereco: {
      logradouro: incoming.endereco.logradouro || base.endereco.logradouro,
      numero: incoming.endereco.numero || base.endereco.numero,
      complemento: incoming.endereco.complemento || base.endereco.complemento,
      bairro: incoming.endereco.bairro || base.endereco.bairro,
      municipio: incoming.endereco.municipio || base.endereco.municipio,
      estado: incoming.endereco.estado || base.endereco.estado,
      cep: incoming.endereco.cep || base.endereco.cep,
    },
    historicoPareceres: histMerged,
    documentosAnexados: Array.from(docMap.values()),
    envioDirDivisaoBR: incoming.envioDirDivisaoBR || base.envioDirDivisaoBR,
    dataAoDiretorBR: incoming.dataAoDiretorBR || base.dataAoDiretorBR,
    aoDiretorLabel: incoming.aoDiretorLabel || base.aoDiretorLabel,
    prontoHistoricoBR: incoming.prontoHistoricoBR || base.prontoHistoricoBR,
    entregueHistoricoBR: incoming.entregueHistoricoBR || base.entregueHistoricoBR,
    analistaHistorico: incoming.analistaHistorico || base.analistaHistorico,
    pdfUrl: incoming.pdfUrl || base.pdfUrl,
    pdfTitulo: incoming.pdfTitulo || base.pdfTitulo,
    pdfPaginas: incoming.pdfPaginas || base.pdfPaginas,
    pdfTexto: incoming.pdfTexto || base.pdfTexto,
    textoSelecionado: incoming.textoSelecionado || base.textoSelecionado,
    pdfErro: incoming.pdfErro || base.pdfErro,
  };
}

function getRecordYear(rec: BuildingNotification): string {
  if (rec.anoExercicio && /^\d{4}$/.test(rec.anoExercicio)) return rec.anoExercicio;
  const parsed = parseProcessoE27(rec.processo ?? rec.numero);
  if (parsed?.ano) return parsed.ano;
  const dateRef = rec.detalhesSST?.entradaSST || rec.dataEntrada || rec.dataExpedicao || '';
  const m = dateRef.match(/(20\d{2}|19\d{2})/);
  return m ? m[1] : '';
}

function getRecordNumber(rec: BuildingNotification): number {
  const parsed = parseProcessoE27(rec.processo ?? rec.numero);
  if (parsed?.numero) return parsed.numero;
  return typeof rec.numero === 'number' && Number.isFinite(rec.numero) ? rec.numero : 0;
}

/**
 * Localiza o processo correspondente priorizando:
 * 1) 2ª informação (número do processo, ex: 56463 / 76726) + 4ª informação (ano, ex: 2026)
 * 2) Número do DAEM já vinculado em dadosDgst.daem
 * 3) Número do processo isolado (quando o bloco não trouxe o ano)
 */
export function findMatchingProcessForDgst(
  parsed: ParsedDgstPayload,
  records: BuildingNotification[]
): { match: BuildingNotification | null; matchBy: 'numero_ano' | 'daem' | 'numero_only' | null } {
  if (parsed.numero > 0 && parsed.ano) {
    const exactYearNum = records.find(
      (rec) => getRecordNumber(rec) === parsed.numero && getRecordYear(rec) === parsed.ano
    );
    if (exactYearNum) {
      return { match: exactYearNum, matchBy: 'numero_ano' };
    }
  }

  if (parsed.daem) {
    const cleanTargetDaem = parsed.daem.replace(/\s+/g, '');
    const byDaem = records.find(
      (rec) =>
        rec.dadosDgst?.daem &&
        rec.dadosDgst.daem.replace(/\s+/g, '') === cleanTargetDaem
    );
    if (byDaem) {
      return { match: byDaem, matchBy: 'daem' };
    }
  }

  if (parsed.numero > 0 && !parsed.ano) {
    const byNumOnly = records.find((rec) => getRecordNumber(rec) === parsed.numero);
    if (byNumOnly) {
      return { match: byNumOnly, matchBy: 'numero_only' };
    }
  }

  return { match: null, matchBy: null };
}

/**
 * Coordena os dados extraídos de qualquer bloco do DGST dentro de um processo existente
 * sem sobrescrever bilhetes, notas manuais ou informações mais completas já registradas.
 */
export function mergeDgstIntoNotification(
  existing: BuildingNotification,
  parsed: ParsedDgstPayload
): { updated: BuildingNotification; changes: string[]; hasChanges: boolean } {
  const changes: string[] = [];
  const nowISO = new Date().toISOString();
  const todayBR = new Date().toLocaleDateString('pt-BR');
  const nowTimeBR = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const prevDet = existing.detalhesSST || {};
  const prevDgst: DgstDossierData = existing.dadosDgst || {};

  // 1. Número e Padrão E27
  const nextNumero = parsed.numero > 0 ? parsed.numero : existing.numero;
  const nextProcesso =
    parsed.e27Processo && existing.processo !== parsed.e27Processo
      ? parsed.e27Processo
      : existing.processo;
  if (parsed.e27Processo && existing.processo !== parsed.e27Processo) {
    changes.push(`Processo padronizado (${parsed.e27Processo})`);
  }

  const nextProcAdm =
    parsed.e27Processo && existing.processoAdministrativo !== parsed.e27Processo
      ? parsed.e27Processo
      : existing.processoAdministrativo || parsed.e27Processo;

  const nextCodigoDoc =
    parsed.e27Processo &&
    (isEmptyOrPlaceholder(existing.codigoDocumento) || existing.codigoDocumento.startsWith('NOT-'))
      ? `Processo ${parsed.e27Processo}`
      : existing.codigoDocumento;

  // 2. Requerente / Edificação / CPF-CNPJ / OBM / Origem
  // PDFs de relatório do DGST (JasperReports) podem truncar o Requerente/Nome por largura de coluna.
  // Por isso: (a) se o registro atual estiver vazio ou com nome temporário (ex: "Requerente DGST"),
  // qualquer importação com nome válido (incluindo relatório PDF) preenche o requerente;
  // (b) um nome real já salvo nunca é substituído por uma versão vinda apenas de PDF;
  // (c) se o nome atual veio de PDF e chegar a tela completa do DGST, o nome completo atualiza o truncado.
  const incomingIsFromPdfOnly =
    parsed.blocosDetectados.length > 0 &&
    parsed.blocosDetectados.every((b) => b === 'pdf_relatorio' || b === 'pdf_documento');
  const existingWasFromPdfOnly =
    Boolean(prevDgst.nomePossivelmenteTruncadoPdf) ||
    Boolean(
      prevDgst.blocosRecebidos?.length &&
        prevDgst.blocosRecebidos.every(
          (b) => b === 'pdf_relatorio' || b === 'pdf_documento' || b === 'processos_lista'
        )
    );
  const existingReqClean = cleanStr(existing.requerente);
  const incomingReqClean = cleanStr(parsed.nomeEmpresarial);
  const existingReqIsPlaceholder = isEmptyOrPlaceholder(existing.requerente);
  const hasValidIncomingReq = Boolean(incomingReqClean) && !isEmptyOrPlaceholder(incomingReqClean);
  const normalizeNameCmp = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/\s+/g, ' ');
  const existingReqNorm = normalizeNameCmp(existingReqClean);
  const incomingReqNorm = normalizeNameCmp(incomingReqClean);
  const shouldFillPlaceholderReq = hasValidIncomingReq && existingReqIsPlaceholder;
  const shouldUpgradeTruncatedReq =
    hasValidIncomingReq &&
    !incomingIsFromPdfOnly &&
    ((existingWasFromPdfOnly && incomingReqClean.length > existingReqClean.length) ||
      (Boolean(existingReqNorm) &&
        incomingReqNorm.startsWith(existingReqNorm) &&
        incomingReqNorm.length > existingReqNorm.length));
  const shouldUpdateRequerente = shouldFillPlaceholderReq || shouldUpgradeTruncatedReq;

  const nextRequerente = shouldUpdateRequerente
    ? incomingReqClean
    : existing.requerente || existing.edificacao || (hasValidIncomingReq ? incomingReqClean : '');

  const existingEdifClean = cleanStr(existing.edificacao);
  const existingEdifNorm = normalizeNameCmp(existingEdifClean);
  const shouldUpgradeEdificacao =
    hasValidIncomingReq &&
    (isEmptyOrPlaceholder(existing.edificacao) ||
      (shouldUpdateRequerente && (!existingEdifClean || existingEdifNorm === existingReqNorm)));
  const nextEdificacao = shouldUpgradeEdificacao
    ? incomingReqClean
    : existing.edificacao || nextRequerente;

  if (nextRequerente !== existing.requerente && hasValidIncomingReq) {
    changes.push(
      existingReqIsPlaceholder
        ? 'Requerente preenchido'
        : 'Requerente completado (DGST)'
    );
  }

  const cleanNewDocDigits = parsed.cpfCnpj.replace(/[^\d]/g, '');
  const cleanPrevReqDoc = (existing.requerenteCpfCnpj || '').replace(/[^\d]/g, '');
  const nextCpfCnpj =
    cleanNewDocDigits && !cleanPrevReqDoc
      ? parsed.cpfCnpj
      : existing.requerenteCpfCnpj || parsed.cpfCnpj;
  if (cleanNewDocDigits && !cleanPrevReqDoc) {
    changes.push(`CPF/CNPJ vinculado (${parsed.cpfCnpj})`);
  }

  const prevPropDoc = (existing.proprietario?.cpfOuCnpj || '').replace(/[^\d]/g, '');
  const prevPropName = cleanStr(existing.proprietario?.nomeOuRazaoSocial);
  const prevPropNameNorm = normalizeNameCmp(prevPropName);
  const nextPropName =
    hasValidIncomingReq &&
    (isEmptyOrPlaceholder(prevPropName) ||
      (shouldUpdateRequerente && prevPropNameNorm === existingReqNorm))
      ? nextRequerente
      : existing.proprietario?.nomeOuRazaoSocial || nextRequerente || '';
  const nextProprietario = {
    ...existing.proprietario,
    nomeOuRazaoSocial: nextPropName,
    cpfOuCnpj: !prevPropDoc && parsed.cpfCnpj ? parsed.cpfCnpj : existing.proprietario?.cpfOuCnpj || '',
  };

  const nextObm =
    parsed.obm && isEmptyOrPlaceholder(existing.obm)
      ? parsed.obm
      : existing.obm || parsed.obm || '10º GBM - Angra dos Reis';

  const nextOrigem =
    parsed.endereco.municipio && isEmptyOrPlaceholder(existing.origem)
      ? parsed.endereco.municipio.toUpperCase()
      : existing.origem || parsed.endereco.municipio?.toUpperCase() || '';

  // 3. Tipo de Processo
  const nextTipoProcesso =
    parsed.tipoProcessoNormalizado && isEmptyOrPlaceholder(existing.tipoProcesso)
      ? parsed.tipoProcessoNormalizado
      : existing.tipoProcesso || parsed.tipoProcessoNormalizado || inferTipoProcessoPorCodigo(parsed.codigo);

  // 4. Endereço coordenado (preenche campos ausentes sem destruir edições manuais completas)
  const prevEnd = existing.endereco || { logradouro: '', numero: '', bairro: '', municipio: '' };
  const nextEndereco = {
    ...prevEnd,
    logradouro: isEmptyOrPlaceholder(prevEnd.logradouro)
      ? parsed.endereco.logradouro || prevEnd.logradouro
      : prevEnd.logradouro,
    numero: isEmptyOrPlaceholder(prevEnd.numero)
      ? parsed.endereco.numero || prevEnd.numero
      : prevEnd.numero,
    complemento: isEmptyOrPlaceholder(prevEnd.complemento)
      ? parsed.endereco.complemento || prevEnd.complemento
      : prevEnd.complemento,
    bairro: isEmptyOrPlaceholder(prevEnd.bairro)
      ? parsed.endereco.bairro || prevEnd.bairro
      : prevEnd.bairro,
    municipio: isEmptyOrPlaceholder(prevEnd.municipio)
      ? parsed.endereco.municipio || prevEnd.municipio
      : prevEnd.municipio,
    cep: isEmptyOrPlaceholder(prevEnd.cep)
      ? parsed.endereco.cep || prevEnd.cep
      : prevEnd.cep,
  };
  if (isPlaceholderAddress(prevEnd) && !isPlaceholderAddress(nextEndereco)) {
    changes.push('Endereço completo preenchido');
  }

  // 5. Fiscal / Analista Responsável (Bloco 3 traz nome completo, Bloco 1 traz sobrenome)
  const nextFiscal =
    parsed.analistaCompleto &&
    (isEmptyOrPlaceholder(existing.fiscalResponsavel) ||
      parsed.analistaCompleto.length > (existing.fiscalResponsavel || '').length)
      ? parsed.analistaCompleto
      : existing.fiscalResponsavel || parsed.analistaHistorico || '';
  if (nextFiscal && nextFiscal !== existing.fiscalResponsavel) {
    changes.push(`Analista: ${nextFiscal}`);
  }

  // 6. Datas & Detalhes SST (aproveita todas as datas do relatório DGST)
  const parsedMilestones = extractDgstMilestones(
    parsed.historicoPareceres,
    parsed.dataProntoBR,
    parsed.dataEntregaBR
  );

  const prevEntradaRaw = !isEmptyOrPlaceholder(prevDet.entradaSST)
    ? prevDet.entradaSST
    : existing.dataEntrada || existing.dataExpedicao || '';
  const prevEntradaISO = normalizeToISODate(prevEntradaRaw);
  const incomingEntradaISO = parsed.dataEntradaISO || normalizeToISODate(parsed.dataEntradaBR);
  const processYearRef = parsed.ano || getRecordYear(existing);
  const refProntoISO = normalizeToISODate(parsed.dataProntoBR || prevDet.dataPronto);
  const refEntregueISO = normalizeToISODate(parsed.dataEntregaBR || prevDet.dataEntregue);

  const createdDateCandidates = new Set<string>();
  const criadoIso = normalizeToISODate(existing.criadoEm);
  if (criadoIso) createdDateCandidates.add(criadoIso);
  const createLog = (existing.historico || []).find((h) => h?.id?.startsWith('log-create-dgst-'));
  const createLogIso = createLog?.data ? normalizeToISODate(createLog.data) : '';
  if (createLogIso) createdDateCandidates.add(createLogIso);

  const createdFromLista =
    Boolean(prevDgst.blocosRecebidos?.includes('processos_lista')) ||
    Boolean(createLog && /Lista de Processos/i.test(createLog.detalhes || ''));
  const prevEntradaMatchesCreation = Boolean(prevEntradaISO) && createdDateCandidates.has(prevEntradaISO);
  const prevEntradaAfterProcessYear =
    Boolean(prevEntradaISO && processYearRef && /^\d{4}$/.test(processYearRef)) &&
    prevEntradaISO.slice(0, 4) > processYearRef &&
    incomingEntradaISO.slice(0, 4) <= processYearRef;
  const prevEntradaAfterMilestone =
    Boolean(prevEntradaISO) &&
    ((Boolean(refProntoISO) && prevEntradaISO > refProntoISO && incomingEntradaISO <= refProntoISO) ||
      (Boolean(refEntregueISO) && prevEntradaISO > refEntregueISO && incomingEntradaISO <= refEntregueISO));

  const prevEntradaWasEmpty = isEmptyOrPlaceholder(prevDet.entradaSST);
  const shouldReplaceFallbackEntrada =
    Boolean(parsed.dataEntradaBR && incomingEntradaISO) &&
    incomingEntradaISO !== prevEntradaISO &&
    (prevEntradaWasEmpty ||
      (prevEntradaMatchesCreation &&
        (createdFromLista || (existing.id.startsWith('dgst_') && incomingEntradaISO < prevEntradaISO))) ||
      prevEntradaAfterProcessYear ||
      prevEntradaAfterMilestone);

  const nextEntradaSST = shouldReplaceFallbackEntrada
    ? parsed.dataEntradaBR
    : !prevEntradaWasEmpty
    ? prevDet.entradaSST
    : parsed.dataEntradaBR || formatDateBR(existing.dataEntrada || existing.dataExpedicao);
  if (parsed.dataEntradaBR && nextEntradaSST !== prevDet.entradaSST) {
    changes.push(
      prevEntradaWasEmpty
        ? `Entrada SST: ${nextEntradaSST}`
        : `Entrada SST corrigida: ${prevDet.entradaSST} → ${nextEntradaSST}`
    );
  }

  const prevEntradaObmISO = normalizeToISODate(prevDet.entradaOBM);
  const nextEntradaOBM = shouldReplaceFallbackEntrada
    ? parsedMilestones.arquivo?.dataBR ||
      (!prevEntradaObmISO || prevEntradaObmISO === prevEntradaISO ? nextEntradaSST : prevDet.entradaOBM)
    : !isEmptyOrPlaceholder(prevDet.entradaOBM)
    ? prevDet.entradaOBM
    : parsedMilestones.arquivo?.dataBR || nextEntradaSST;

  const nextEntradaISO =
    shouldReplaceFallbackEntrada && incomingEntradaISO
      ? incomingEntradaISO
      : prevEntradaWasEmpty && parsed.dataEntradaISO
      ? parsed.dataEntradaISO
      : existing.dataEntrada ||
        existing.dataExpedicao ||
        parsed.dataEntradaISO ||
        normalizeToISODate(nextEntradaSST);

  const prevExpedicaoISO = normalizeToISODate(existing.dataExpedicao);
  const nextDataExpedicao =
    shouldReplaceFallbackEntrada && (!prevExpedicaoISO || prevExpedicaoISO === prevEntradaISO)
      ? nextEntradaISO
      : existing.dataExpedicao || nextEntradaISO;

  const nextEnvioDivisao =
    !isEmptyOrPlaceholder(prevDet.envioDirDivisao)
      ? prevDet.envioDirDivisao
      : parsed.envioDirDivisaoBR;
  if (parsed.envioDirDivisaoBR && nextEnvioDivisao !== prevDet.envioDirDivisao) {
    changes.push(`Envio Dir. Divisão: ${nextEnvioDivisao}`);
  }

  const nextDataAoDiretor =
    !isEmptyOrPlaceholder(prevDet.dataAoDiretor)
      ? prevDet.dataAoDiretor
      : parsed.dataAoDiretorBR;

  const nextAoDiretor =
    !isEmptyOrPlaceholder(prevDet.aoDiretor)
      ? prevDet.aoDiretor
      : parsed.aoDiretorLabel;
  if (parsed.dataAoDiretorBR && nextDataAoDiretor !== prevDet.dataAoDiretor) {
    changes.push(
      `Ao Diretor: ${nextDataAoDiretor}${nextAoDiretor ? ` (${nextAoDiretor})` : ''}`
    );
  }

  const nextDataPronto =
    parsed.dataProntoBR && isEmptyOrPlaceholder(prevDet.dataPronto)
      ? parsed.dataProntoBR
      : prevDet.dataPronto || parsed.dataProntoBR;
  if (parsed.dataProntoBR && nextDataPronto !== prevDet.dataPronto) {
    const prontoActor = [
      parsedMilestones.pronto?.usuario,
      parsedMilestones.pronto?.analista ? `Analista ${parsedMilestones.pronto.analista}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    changes.push(
      `Data do Pronto: ${nextDataPronto}${prontoActor ? ` (${prontoActor})` : ''}`
    );
  }

  const nextDataEntregue =
    parsed.dataEntregaBR && isEmptyOrPlaceholder(prevDet.dataEntregue)
      ? parsed.dataEntregaBR
      : prevDet.dataEntregue || parsed.dataEntregaBR;
  if (parsed.dataEntregaBR && nextDataEntregue !== prevDet.dataEntregue) {
    const entregueActor = parsedMilestones.entregue?.usuario;
    changes.push(
      `Data de Entrega: ${nextDataEntregue}${entregueActor ? ` (${entregueActor})` : ''}`
    );
  }

  const hasPrevDocWithNumber =
    !isEmptyOrPlaceholder(prevDet.docGerado) && /\d/.test(prevDet.docGerado || '');
  const nextDocGerado =
    parsed.docGerado && (isEmptyOrPlaceholder(prevDet.docGerado) || (!hasPrevDocWithNumber && /\d/.test(parsed.docGerado)))
      ? parsed.docGerado
      : prevDet.docGerado || parsed.docGerado;
  if (parsed.docGerado && nextDocGerado !== prevDet.docGerado) {
    changes.push(`Doc. Gerado: ${nextDocGerado}`);
  }

  const nextGrafico =
    parsed.grafico && isEmptyOrPlaceholder(prevDet.grafico)
      ? parsed.grafico
      : prevDet.grafico || parsed.grafico;

  const statusPortalNorm = cleanPortalStatusText(parsed.statusPortal)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  const nextStatus =
    normalizeStatusPortalToApp(parsed.statusPortal, existing.status) ||
    (nextDataEntregue && normalizeStatusPortalToApp('Entregue', existing.status)) ||
    (nextDataPronto && normalizeStatusPortalToApp('Pronto', existing.status)) ||
    existing.status;
  if (nextStatus !== existing.status) {
    changes.push(`Status: ${existing.status} → ${nextStatus}`);
  }

  const portalIndicatesEntregue =
    statusPortalNorm.includes('ENTREGU') ||
    Boolean(nextDataEntregue) ||
    nextStatus === 'ENTREGUE';
  const portalIndicatesPronto =
    !portalIndicatesEntregue &&
    (statusPortalNorm.includes('PRONTO') || Boolean(nextDataPronto) || nextStatus === 'PRONTO');

  const nextSituacaoDoc = portalIndicatesEntregue
    ? 'ENTREGUE'
    : portalIndicatesPronto && isEmptyOrPlaceholder(prevDet.situacaoDocGerado)
    ? 'PRONTO'
    : prevDet.situacaoDocGerado;

  const portalIndicatesDirDivisao =
    !portalIndicatesEntregue &&
    !portalIndicatesPronto &&
    statusPortalNorm.includes('DIRETOR DE DIVIS');
  const portalIndicatesDiretor =
    !portalIndicatesEntregue &&
    !portalIndicatesPronto &&
    !portalIndicatesDirDivisao &&
    statusPortalNorm.includes('DIRETOR');

  let nextLocalizacao = prevDet.localizacao || 'PROTOCOLO';
  if (portalIndicatesEntregue && isMutableLocationForEntregue(nextLocalizacao)) {
    nextLocalizacao = 'INTERNET';
  } else if (portalIndicatesPronto && isMutableLocationForPronto(nextLocalizacao)) {
    nextLocalizacao = 'PRONTO';
  } else if (
    portalIndicatesDiretor &&
    (!nextLocalizacao ||
      nextLocalizacao === 'PROTOCOLO' ||
      nextLocalizacao === 'DIR. DIVISÃO' ||
      nextLocalizacao === 'DIR. DIVISAO')
  ) {
    nextLocalizacao = 'DIRETOR';
  } else if (portalIndicatesDirDivisao && (!nextLocalizacao || nextLocalizacao === 'PROTOCOLO')) {
    nextLocalizacao = 'DIR. DIVISÃO';
  }
  if (nextLocalizacao !== (prevDet.localizacao || 'PROTOCOLO')) {
    changes.push(`Localização: ${nextLocalizacao}`);
  }

  const entradaSSTISO = normalizeToISODate(nextEntradaSST);
  const entradaOBMISO = normalizeToISODate(nextEntradaOBM);
  const envioDivISO = normalizeToISODate(nextEnvioDivisao);
  const diretorISO = normalizeToISODate(nextDataAoDiretor);
  const prontoISO = normalizeToISODate(nextDataPronto);
  const entregueISO = normalizeToISODate(nextDataEntregue);

  const calcDiasEntrada =
    !shouldReplaceFallbackEntrada && prevDet.diasEntrada !== undefined && prevDet.diasEntrada !== ''
      ? prevDet.diasEntrada
      : entradaSSTISO && entradaOBMISO && entradaSSTISO >= entradaOBMISO
      ? String(diffDaysISO(entradaOBMISO, entradaSSTISO))
      : undefined;

  const calcDiasEnvioDivisao =
    !shouldReplaceFallbackEntrada &&
    prevDet.diasEnvioDivisao !== undefined &&
    prevDet.diasEnvioDivisao !== ''
      ? prevDet.diasEnvioDivisao
      : entradaSSTISO && envioDivISO && envioDivISO >= entradaSSTISO
      ? String(diffDaysISO(entradaSSTISO, envioDivISO))
      : undefined;

  const calcDiasAoDiretor =
    !shouldReplaceFallbackEntrada &&
    prevDet.diasAoDiretor !== undefined &&
    prevDet.diasAoDiretor !== ''
      ? prevDet.diasAoDiretor
      : diretorISO && (envioDivISO || entradaSSTISO) && diretorISO >= (envioDivISO || entradaSSTISO)
      ? String(diffDaysISO(envioDivISO || entradaSSTISO, diretorISO))
      : undefined;

  const calcDiasEntrega =
    prevDet.diasEntrega !== undefined && prevDet.diasEntrega !== ''
      ? prevDet.diasEntrega
      : entregueISO && prontoISO && entregueISO >= prontoISO
      ? String(diffDaysISO(prontoISO, entregueISO))
      : undefined;

  const nextDetalhesSST = {
    ...prevDet,
    codigo: parsed.codigo || prevDet.codigo || '',
    ...(nextEntradaSST && nextEntradaSST !== '-' ? { entradaSST: nextEntradaSST } : {}),
    ...(nextEntradaOBM && nextEntradaOBM !== '-' ? { entradaOBM: nextEntradaOBM } : {}),
    ...(calcDiasEntrada !== undefined ? { diasEntrada: calcDiasEntrada } : {}),
    ...(nextEnvioDivisao ? { envioDirDivisao: nextEnvioDivisao } : {}),
    ...(calcDiasEnvioDivisao !== undefined ? { diasEnvioDivisao: calcDiasEnvioDivisao } : {}),
    ...(nextDataAoDiretor ? { dataAoDiretor: nextDataAoDiretor } : {}),
    ...(nextAoDiretor ? { aoDiretor: nextAoDiretor } : {}),
    ...(calcDiasAoDiretor !== undefined ? { diasAoDiretor: calcDiasAoDiretor } : {}),
    ...(nextDataPronto ? { dataPronto: nextDataPronto } : {}),
    ...(nextDataEntregue ? { dataEntregue: nextDataEntregue } : {}),
    ...(calcDiasEntrega !== undefined ? { diasEntrega: calcDiasEntrega } : {}),
    ...(nextDocGerado ? { docGerado: nextDocGerado } : {}),
    ...(nextGrafico ? { grafico: nextGrafico } : {}),
    ...(nextSituacaoDoc ? { situacaoDocGerado: nextSituacaoDoc } : {}),
    localizacao: nextLocalizacao,
  };

  // Recalcula data limite com o motor oficial da SST
  const prazoCalc = calcularPrazoProcesso({
    dataEntrada: nextEntradaISO || nextEntradaSST,
    tipoProcesso: nextTipoProcesso,
    status: nextStatus,
    detalhesSST: nextDetalhesSST,
  });
  const nextDataValidade =
    prazoCalc.dataLimiteBR && prazoCalc.dataLimiteBR !== '-'
      ? prazoCalc.dataLimiteBR
      : existing.dataValidade;

  // 7. Dossiê estruturado DGST (mescla cumulativa dos 3 blocos)
  const docMap = new Map<string, DgstDocumentoAnexado>();
  for (const d of prevDgst.documentosAnexados || []) {
    if (d.nome) docMap.set(d.nome, d);
  }
  for (const d of parsed.documentosAnexados) {
    if (d.nome) docMap.set(d.nome, d);
  }
  const mergedDocs = Array.from(docMap.values()).slice(0, 80);

  const mergedHistoricoPareceres =
    parsed.historicoPareceres.length > 0 &&
    parsed.historicoPareceres.length >= (prevDgst.historicoPareceres?.length || 0)
      ? parsed.historicoPareceres.slice(0, 50)
      : prevDgst.historicoPareceres || [];

  const mergedBlocos = Array.from(
    new Set([...(prevDgst.blocosRecebidos || []), ...parsed.blocosDetectados])
  ).slice(0, 10);

  const nextDadosDgst: DgstDossierData = {
    ...prevDgst,
    ...(parsed.daem || prevDgst.daem ? { daem: parsed.daem || prevDgst.daem } : {}),
    ...(parsed.daemRetificado || prevDgst.daemRetificado
      ? { daemRetificado: parsed.daemRetificado || prevDgst.daemRetificado }
      : {}),
    ...(parsed.receita || prevDgst.receita ? { receita: parsed.receita || prevDgst.receita } : {}),
    ...(parsed.valorPrevisto || prevDgst.valorPrevisto
      ? { valorPrevisto: parsed.valorPrevisto || prevDgst.valorPrevisto }
      : {}),
    ...(parsed.finalidade || prevDgst.finalidade
      ? { finalidade: parsed.finalidade || prevDgst.finalidade }
      : {}),
    ...(parsed.credenciado || prevDgst.credenciado
      ? { credenciado: parsed.credenciado || prevDgst.credenciado }
      : {}),
    ...(parsed.numeroCredenciado || prevDgst.numeroCredenciado
      ? { numeroCredenciado: parsed.numeroCredenciado || prevDgst.numeroCredenciado }
      : {}),
    ...(parsed.analistaCompleto || prevDgst.analistaCompleto
      ? { analistaCompleto: parsed.analistaCompleto || prevDgst.analistaCompleto }
      : {}),
    ...(parsed.vistoriador || prevDgst.vistoriador
      ? { vistoriador: parsed.vistoriador || prevDgst.vistoriador }
      : {}),
    ...(parsed.dataVistoriaBR || prevDgst.dataVistoria
      ? { dataVistoria: parsed.dataVistoriaBR || prevDgst.dataVistoria }
      : {}),
    ...(parsed.tipoDocumentoGerado || prevDgst.tipoDocumentoGerado
      ? { tipoDocumentoGerado: parsed.tipoDocumentoGerado || prevDgst.tipoDocumentoGerado }
      : {}),
    ...(parsed.statusPortal || prevDgst.statusPortal
      ? { statusPortal: parsed.statusPortal || prevDgst.statusPortal }
      : {}),
    ...(parsed.parecerTexto || prevDgst.parecerTexto
      ? { parecerTexto: parsed.parecerTexto || prevDgst.parecerTexto }
      : {}),
    ...(parsed.justificativaTexto || prevDgst.justificativaTexto
      ? { justificativaTexto: parsed.justificativaTexto || prevDgst.justificativaTexto }
      : {}),
    ...(parsed.bilheteTexto || prevDgst.bilheteTexto
      ? { bilheteTexto: parsed.bilheteTexto || prevDgst.bilheteTexto }
      : {}),
    ...(mergedHistoricoPareceres.length > 0 ? { historicoPareceres: mergedHistoricoPareceres } : {}),
    ...(mergedDocs.length > 0 ? { documentosAnexados: mergedDocs } : {}),
    ...(mergedBlocos.length > 0 ? { blocosRecebidos: mergedBlocos } : {}),
    ...(parsed.pdfUrl || prevDgst.pdfUrl ? { pdfUrl: parsed.pdfUrl || prevDgst.pdfUrl } : {}),
    ...(parsed.pdfTitulo || prevDgst.pdfTitulo
      ? { pdfTitulo: parsed.pdfTitulo || prevDgst.pdfTitulo }
      : {}),
    ...(parsed.pdfTexto || parsed.textoSelecionado || prevDgst.pdfTextoResumo
      ? {
          pdfTextoResumo: (
            parsed.pdfTexto ||
            parsed.textoSelecionado ||
            prevDgst.pdfTextoResumo ||
            ''
          ).slice(0, 4000),
        }
      : {}),
    ...(!incomingIsFromPdfOnly && hasValidIncomingReq
      ? { nomePossivelmenteTruncadoPdf: false }
      : incomingIsFromPdfOnly && existingReqIsPlaceholder && hasValidIncomingReq
      ? { nomePossivelmenteTruncadoPdf: true }
      : prevDgst.nomePossivelmenteTruncadoPdf !== undefined
      ? { nomePossivelmenteTruncadoPdf: prevDgst.nomePossivelmenteTruncadoPdf }
      : {}),
    ultimaSincronizacao: nowISO,
  };

  if (parsed.daem && parsed.daem !== prevDgst.daem) {
    changes.push(`DAEM ${parsed.daem}`);
  }
  if (parsed.credenciado && parsed.credenciado !== prevDgst.credenciado) {
    changes.push(`Credenciado: ${parsed.credenciado}`);
  }
  if (parsed.historicoPareceres.length > (prevDgst.historicoPareceres?.length || 0)) {
    changes.push(`${parsed.historicoPareceres.length} parecer(es) sincronizado(s)`);
  }
  if (mergedDocs.length > (prevDgst.documentosAnexados?.length || 0)) {
    changes.push(`${mergedDocs.length} documento(s) do portal`);
  }

  const blockDesc = parsed.blocosDetectados.map(getDgstBlockLabel).join(' + ');
  const summaryDetails =
    changes.length > 0
      ? `${blockDesc}: ${changes.join(' · ')}.`
      : `${blockDesc} recebido e conferido sem divergências.`;

  const newAuditLog: AuditLog = {
    id: `log-tm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    data: `${todayBR} ${nowTimeBR}`,
    autor: 'Extrator DGST (Tampermonkey)',
    acao: 'Recepção Direta DGST',
    detalhes: summaryDetails.slice(0, 1000),
  };

  const updated: BuildingNotification = {
    ...existing,
    numero: nextNumero,
    processo: nextProcesso,
    processoAdministrativo: nextProcAdm,
    codigoDocumento: nextCodigoDoc,
    edificacao: nextEdificacao,
    requerente: nextRequerente,
    requerenteCpfCnpj: nextCpfCnpj,
    tipoProcesso: nextTipoProcesso,
    origem: nextOrigem,
    status: nextStatus,
    obm: nextObm,
    dataExpedicao: nextDataExpedicao,
    dataEntrada: nextEntradaISO,
    dataValidade: nextDataValidade,
    dataTramite: nextDataValidade,
    detalhesSST: nextDetalhesSST,
    dadosDgst: nextDadosDgst,
    endereco: nextEndereco,
    proprietario: nextProprietario,
    fiscalResponsavel: nextFiscal,
    historico: [newAuditLog, ...(existing.historico || [])].slice(0, 150),
    atualizadoEm: nowISO,
  };

  return {
    updated,
    changes,
    hasChanges: changes.length > 0 || Boolean(parsed.blocosDetectados.length),
  };
}

/**
 * Monta um rascunho completo de novo BuildingNotification a partir dos dados coordenados
 * do DGST para ser exibido na confirmação antes de gravar no Firestore.
 */
export function buildNewNotificationFromDgst(
  parsed: ParsedDgstPayload,
  ownerUid: string,
  fallbackYear?: string
): BuildingNotification {
  const nowISO = new Date().toISOString();
  const todayBR = new Date().toLocaleDateString('pt-BR');
  const nowTimeBR = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const anoFinal =
    parsed.ano ||
    (parsed.dataEntradaISO ? parsed.dataEntradaISO.slice(0, 4) : '') ||
    fallbackYear ||
    String(new Date().getFullYear());

  const numeroFinal = parsed.numero || 0;
  const codigoFinal = parsed.codigo || '11220';
  const procStr =
    parsed.e27Processo ||
    (numeroFinal > 0
      ? `E27/${String(numeroFinal).padStart(4, '0')}/${codigoFinal}/${anoFinal}`
      : 'S/N');

  const entradaISO = parsed.dataEntradaISO || normalizeToISODate(todayBR);
  const entradaBR = parsed.dataEntradaBR || todayBR;
  const tipoProcesso =
    parsed.tipoProcessoNormalizado || inferTipoProcessoPorCodigo(codigoFinal) || 'CERTIFICADO DE APROVAÇÃO';

  const statusFinal: StatusType =
    normalizeStatusPortalToApp(parsed.statusPortal) ||
    (parsed.dataEntregaBR
      ? 'ENTREGUE'
      : parsed.dataProntoBR
      ? 'PRONTO'
      : 'EM ANÁLISE');

  const portalEntregueDraft =
    Boolean(parsed.dataEntregaBR) ||
    statusFinal === 'ENTREGUE' ||
    /entregu/i.test(parsed.statusPortal);
  const portalProntoDraft =
    !portalEntregueDraft &&
    (Boolean(parsed.dataProntoBR) || statusFinal === 'PRONTO' || /pronto/i.test(parsed.statusPortal));

  const statusPortalDraftNorm = cleanPortalStatusText(parsed.statusPortal)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const localizacaoFinal = portalEntregueDraft
    ? 'INTERNET'
    : portalProntoDraft
    ? 'PRONTO'
    : statusPortalDraftNorm.includes('DIRETOR DE DIVIS')
    ? 'DIR. DIVISÃO'
    : statusPortalDraftNorm.includes('DIRETOR')
    ? 'DIRETOR'
    : 'PROTOCOLO';

  const draftMilestones = extractDgstMilestones(
    parsed.historicoPareceres,
    parsed.dataProntoBR,
    parsed.dataEntregaBR
  );
  const entradaOBMBR = draftMilestones.arquivo?.dataBR || entradaBR;
  const envioDivISO = normalizeToISODate(parsed.envioDirDivisaoBR);
  const diretorISO = normalizeToISODate(parsed.dataAoDiretorBR);
  const prontoISO = normalizeToISODate(parsed.dataProntoBR);
  const entregueISO = normalizeToISODate(parsed.dataEntregaBR);
  const entradaOBMISO = normalizeToISODate(entradaOBMBR);

  const diasEntradaDraft =
    entradaISO && entradaOBMISO && entradaISO >= entradaOBMISO
      ? String(diffDaysISO(entradaOBMISO, entradaISO))
      : '0';
  const diasEnvioDivDraft =
    entradaISO && envioDivISO && envioDivISO >= entradaISO
      ? String(diffDaysISO(entradaISO, envioDivISO))
      : undefined;
  const diasAoDiretorDraft =
    diretorISO && (envioDivISO || entradaISO) && diretorISO >= (envioDivISO || entradaISO)
      ? String(diffDaysISO(envioDivISO || entradaISO, diretorISO))
      : undefined;
  const diasEntregaDraft =
    entregueISO && prontoISO && entregueISO >= prontoISO
      ? String(diffDaysISO(prontoISO, entregueISO))
      : undefined;

  const detalhesSST = {
    codigo: codigoFinal,
    entradaSST: entradaBR,
    entradaOBM: entradaOBMBR,
    diasEntrada: diasEntradaDraft,
    ...(parsed.envioDirDivisaoBR ? { envioDirDivisao: parsed.envioDirDivisaoBR } : {}),
    ...(diasEnvioDivDraft !== undefined ? { diasEnvioDivisao: diasEnvioDivDraft } : {}),
    ...(parsed.dataAoDiretorBR ? { dataAoDiretor: parsed.dataAoDiretorBR } : {}),
    ...(parsed.aoDiretorLabel ? { aoDiretor: parsed.aoDiretorLabel } : {}),
    ...(diasAoDiretorDraft !== undefined ? { diasAoDiretor: diasAoDiretorDraft } : {}),
    ...(parsed.dataProntoBR ? { dataPronto: parsed.dataProntoBR } : {}),
    ...(parsed.dataEntregaBR
      ? { dataEntregue: parsed.dataEntregaBR, situacaoDocGerado: 'ENTREGUE' }
      : portalEntregueDraft
      ? { situacaoDocGerado: 'ENTREGUE' }
      : {}),
    ...(diasEntregaDraft !== undefined ? { diasEntrega: diasEntregaDraft } : {}),
    ...(parsed.docGerado ? { docGerado: parsed.docGerado } : {}),
    ...(parsed.grafico ? { grafico: parsed.grafico } : {}),
    localizacao: localizacaoFinal,
  };

  const prazo = calcularPrazoProcesso({
    dataEntrada: entradaISO,
    tipoProcesso,
    status: statusFinal,
    detalhesSST,
  });

  const dataValidade =
    prazo.dataLimiteBR && prazo.dataLimiteBR !== '-' ? prazo.dataLimiteBR : null;

  const dadosDgst: DgstDossierData = {
    ...(parsed.daem ? { daem: parsed.daem } : {}),
    ...(parsed.daemRetificado ? { daemRetificado: parsed.daemRetificado } : {}),
    ...(parsed.receita ? { receita: parsed.receita } : {}),
    ...(parsed.valorPrevisto ? { valorPrevisto: parsed.valorPrevisto } : {}),
    ...(parsed.finalidade ? { finalidade: parsed.finalidade } : {}),
    ...(parsed.credenciado ? { credenciado: parsed.credenciado } : {}),
    ...(parsed.numeroCredenciado ? { numeroCredenciado: parsed.numeroCredenciado } : {}),
    ...(parsed.analistaCompleto ? { analistaCompleto: parsed.analistaCompleto } : {}),
    ...(parsed.vistoriador ? { vistoriador: parsed.vistoriador } : {}),
    ...(parsed.dataVistoriaBR ? { dataVistoria: parsed.dataVistoriaBR } : {}),
    ...(parsed.tipoDocumentoGerado ? { tipoDocumentoGerado: parsed.tipoDocumentoGerado } : {}),
    ...(parsed.statusPortal ? { statusPortal: parsed.statusPortal } : {}),
    ...(parsed.parecerTexto ? { parecerTexto: parsed.parecerTexto } : {}),
    ...(parsed.justificativaTexto ? { justificativaTexto: parsed.justificativaTexto } : {}),
    ...(parsed.bilheteTexto ? { bilheteTexto: parsed.bilheteTexto } : {}),
    ...(parsed.historicoPareceres.length > 0 ? { historicoPareceres: parsed.historicoPareceres.slice(0, 50) } : {}),
    ...(parsed.documentosAnexados.length > 0 ? { documentosAnexados: parsed.documentosAnexados.slice(0, 80) } : {}),
    ...(parsed.pdfUrl ? { pdfUrl: parsed.pdfUrl } : {}),
    ...(parsed.pdfTitulo ? { pdfTitulo: parsed.pdfTitulo } : {}),
    ...(parsed.pdfTexto || parsed.textoSelecionado
      ? { pdfTextoResumo: (parsed.pdfTexto || parsed.textoSelecionado || '').slice(0, 4000) }
      : {}),
    ...(!isEmptyOrPlaceholder(parsed.nomeEmpresarial) &&
    parsed.blocosDetectados.length > 0 &&
    parsed.blocosDetectados.every(
      (b) => b === 'pdf_relatorio' || b === 'pdf_documento' || b === 'processos_lista'
    )
      ? { nomePossivelmenteTruncadoPdf: true }
      : {}),
    blocosRecebidos: parsed.blocosDetectados,
    ultimaSincronizacao: nowISO,
  };

  const docId = `dgst_${anoFinal}_${numeroFinal || Date.now()}`;
  const reqNome = !isEmptyOrPlaceholder(parsed.nomeEmpresarial)
    ? cleanStr(parsed.nomeEmpresarial)
    : 'Requerente DGST';

  return {
    id: docId,
    scope: 'sst_10gbm',
    ownerUid,
    anoExercicio: anoFinal,
    numero: numeroFinal,
    processo: procStr,
    processoAdministrativo: procStr,
    codigoDocumento: `Processo ${procStr}`,
    edificacao: reqNome,
    requerente: reqNome,
    requerenteCpfCnpj: parsed.cpfCnpj || '',
    tipoProcesso,
    origem: parsed.endereco.municipio ? parsed.endereco.municipio.toUpperCase() : 'ANGRA DOS REIS',
    status: statusFinal,
    tipoDocumento: 'Notificação',
    obm: parsed.obm || '10º GBM - Angra dos Reis',
    dataExpedicao: entradaISO,
    dataEntrada: entradaISO,
    dataValidade,
    dataTramite: dataValidade,
    oculto: false,
    detalhesSST,
    dadosDgst,
    endereco: {
      logradouro: parsed.endereco.logradouro || '',
      numero: parsed.endereco.numero || '',
      ...(parsed.endereco.complemento ? { complemento: parsed.endereco.complemento } : {}),
      bairro: parsed.endereco.bairro || '',
      municipio: parsed.endereco.municipio || 'Angra dos Reis',
      ...(parsed.endereco.cep ? { cep: parsed.endereco.cep } : {}),
    },
    proprietario: {
      nomeOuRazaoSocial: reqNome,
      cpfOuCnpj: parsed.cpfCnpj || '',
      telefone: '',
      email: '',
    },
    fiscalResponsavel: parsed.analistaCompleto || parsed.analistaHistorico || '',
    matriculaFiscal: '',
    exigencias: [],
    observacoes: parsed.bilheteTexto
      ? `Bilhete DGST: ${parsed.bilheteTexto}`
      : parsed.parecerTexto
      ? `Parecer DGST: ${parsed.parecerTexto}`
      : '',
    historico: [
      {
        id: `log-create-dgst-${Date.now()}`,
        data: `${todayBR} ${nowTimeBR}`,
        autor: 'Extrator DGST (Tampermonkey)',
        acao: 'Cadastro via Recepção DGST',
        detalhes: `Processo ${procStr} cadastrado após confirmação (${parsed.blocosDetectados
          .map(getDgstBlockLabel)
          .join(' + ')}).`,
      },
    ],
    criadoEm: nowISO,
    atualizadoEm: nowISO,
  };
}

/**
 * Gera o script Tampermonkey v18.2 pronto para uso no DGST com envio direto
 * em segundo plano via GM_xmlhttpRequest, suporte a iframes ZK, leitura de PDFs
 * (RelDocumento.pdf / Relatório por OBM / Relatório em Aberto / iframe / blob) via pdf.js e seleção manual.
 */
export function generateTampermonkeyUserscript(appBaseUrl: string): string {
  const cleanUrl = (appBaseUrl || '').replace(/\/+$/, '');
  return `// ==UserScript==
// @name         Extrator DGST CBMERJ - Integração SST 10º GBM
// @namespace    http://tampermonkey.net/
// @version      18.2
// @description  Extrai Lista de Processos, Dados do Processo, Histórico, DAEM e PDFs em tela (RelDocumento.pdf / Relatório por OBM / Relatório em Aberto via pdf.js) e envia ao app SST 10º GBM
// @author       SST 10º GBM
// @match        *://*.cbmerj.rj.gov.br/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @connect      *
// ==/UserScript==

(function () {
    'use strict';

    const SST_APP_URL = '${cleanUrl}';

    function limparTexto(texto) {
        return (texto || '')
            .replace(/\\u00a0/g, ' ')
            .replace(/[\\u00ad\\u200b-\\u200d\\ufeff]/g, '')
            .replace(/[\\r\\n\\t]+/g, ' ')
            .replace(/\\s+/g, ' ')
            .trim();
    }

    function limparTextoPreservandoLinhas(texto) {
        return (texto || '')
            .replace(/\\u00a0/g, ' ')
            .replace(/[\\u00ad\\u200b-\\u200d\\ufeff]/g, '')
            .replace(/\\r\\n?/g, '\\n')
            .split('\\n')
            .map((l) => l.replace(/[\\t ]+/g, ' ').trim())
            .filter(Boolean)
            .join('\\n')
            .trim();
    }

    function obterValorElemento(el) {
        if (!el) return '';
        const selectorCampo =
            'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="button"]):not([type="submit"]), textarea, select';
        const campoInterno = el.matches(selectorCampo)
            ? el
            : el.querySelector(selectorCampo);

        if (campoInterno) {
            if (campoInterno.tagName === 'SELECT') {
                const opt = campoInterno.options[campoInterno.selectedIndex];
                const valSel = limparTexto(opt ? (opt.text || opt.value) : campoInterno.value);
                if (valSel) return valSel;
            } else {
                const valInput = limparTexto(campoInterno.value);
                if (valInput) return valInput;
            }
        }

        return limparTexto(el.innerText);
    }

    function ehContenedorGigante(el, texto) {
        if (!el || texto.length > 260) return true;
        if (el.querySelector('tr, .z-row, .z-listitem')) return true;
        return false;
    }

    function obterDocumentosAcessiveis() {
        const docs = [];
        const visitados = new Set();

        function coletar(doc) {
            if (!doc || visitados.has(doc)) return;
            visitados.add(doc);
            docs.push(doc);

            const frames = doc.querySelectorAll('iframe, frame');
            frames.forEach((frame) => {
                try {
                    if (frame.contentDocument) {
                        coletar(frame.contentDocument);
                    }
                } catch (e) {
                    // iframe cross-origin ou visualizador nativo de PDF ignorado com segurança
                }
            });
        }

        coletar(document);
        return docs;
    }

    function resolverUrlAbsoluta(rawUrl, baseDoc) {
        const raw = (rawUrl || '').trim();
        if (!raw || raw === 'about:blank' || raw.startsWith('javascript:')) return '';
        try {
            const base = (baseDoc && baseDoc.baseURI) || window.location.href;
            return new URL(raw, base).href;
        } catch (e) {
            return raw;
        }
    }

    function extrairUrlInternaExtensaoPdf(extUrl) {
        if (!extUrl || !extUrl.startsWith('chrome-extension://')) return '';
        try {
            const u = new URL(extUrl);
            const candidatos = [
                u.searchParams.get('file'),
                u.searchParams.get('src'),
                u.searchParams.get('url'),
                u.hash ? u.hash.replace(/^#/, '') : '',
            ];
            for (const c of candidatos) {
                if (c && /^(https?:|blob:|data:|\\/)/i.test(c)) {
                    return decodeURIComponent(c);
                }
            }
        } catch (e) {}
        return '';
    }

    function pareceUrlPdf(url) {
        return /\\.pdf(?:\\?|#|$)|RelDocumento|relatorio|gerarRelatorio|imprimir|url\\?id=|data:application\\/pdf|^blob:/i.test(
            url || ''
        );
    }

    function detectarFontesPdf(docs) {
        const listaDocs = docs || obterDocumentosAcessiveis();
        const fontes = [];
        const urlsVistas = new Set();
        let temViewerNativoSemUrlDireta = false;

        function adicionarFonte(url, titulo, origem) {
            if (!url || url === 'about:blank') return;
            if (url.startsWith('chrome-extension://')) {
                temViewerNativoSemUrlDireta = true;
                const interna = extrairUrlInternaExtensaoPdf(url);
                if (!interna) return;
                url = interna;
            }
            if (urlsVistas.has(url)) return;
            urlsVistas.add(url);
            fontes.push({
                url,
                titulo: limparTexto(titulo || ''),
                origem,
            });
        }

        // 1. Aba atual aberta diretamente como PDF
        try {
            const topUrl = window.location.href;
            const isTopPdf =
                document.contentType === 'application/pdf' ||
                pareceUrlPdf(topUrl) ||
                Boolean(document.querySelector('embed[type="application/pdf"]'));
            if (isTopPdf) {
                adicionarFonte(topUrl, document.title || 'Documento PDF', 'pagina_atual');
            }
        } catch (e) {}

        // 2. Iframes, frames, embeds e objects dentro dos documentos acessíveis
        listaDocs.forEach((doc) => {
            try {
                if (doc !== document && doc.contentType === 'application/pdf' && doc.URL) {
                    adicionarFonte(doc.URL, doc.title || 'PDF', 'frame_contentType');
                }
            } catch (e) {}

            const els = doc.querySelectorAll('iframe, frame, embed, object');
            els.forEach((el) => {
                const tag = (el.tagName || '').toLowerCase();
                const typeAttr = (el.getAttribute('type') || '').toLowerCase();
                const rawSrc =
                    el.getAttribute('src') ||
                    el.getAttribute('data') ||
                    el.src ||
                    el.data ||
                    '';
                const absUrl = resolverUrlAbsoluta(rawSrc, doc);

                let frameWinHref = '';
                if (tag === 'iframe' || tag === 'frame') {
                    try {
                        if (el.contentWindow && el.contentWindow.location) {
                            frameWinHref = el.contentWindow.location.href || '';
                        }
                    } catch (e) {
                        // Cross-origin ou plugin PDF do Chrome
                        temViewerNativoSemUrlDireta = true;
                    }
                }

                const containerJanela = el.closest('.z-window, .z-panel, .z-modal');
                const headerEl = containerJanela
                    ? containerJanela.querySelector('.z-window-header, .z-caption-content, .z-panel-header')
                    : null;
                const titulo =
                    (headerEl ? limparTexto(headerEl.innerText) : '') ||
                    el.getAttribute('title') ||
                    el.getAttribute('name') ||
                    '';

                const ehPdfPorAtributo =
                    typeAttr.includes('pdf') ||
                    pareceUrlPdf(absUrl) ||
                    pareceUrlPdf(frameWinHref) ||
                    /pdf|RelDocumento/i.test(titulo);

                if (absUrl.startsWith('chrome-extension://') || frameWinHref.startsWith('chrome-extension://')) {
                    temViewerNativoSemUrlDireta = true;
                }

                if (ehPdfPorAtributo) {
                    if (absUrl && !absUrl.startsWith('chrome-extension://')) {
                        adicionarFonte(absUrl, titulo || 'RelDocumento.pdf', tag);
                    }
                    if (frameWinHref && !frameWinHref.startsWith('chrome-extension://')) {
                        adicionarFonte(frameWinHref, titulo || 'RelDocumento.pdf', tag + '_location');
                    }
                }
            });
        });

        // 3. Fallback via PerformanceResourceTiming quando Chrome mascara o src como chrome-extension://
        if (fontes.length === 0 && temViewerNativoSemUrlDireta && typeof performance !== 'undefined' && performance.getEntriesByType) {
            try {
                const entries = performance.getEntriesByType('resource') || [];
                for (let i = entries.length - 1; i >= 0; i--) {
                    const name = entries[i] && entries[i].name;
                    if (name && /\\.pdf(?:\\?|#|$)|RelDocumento|gerarRelatorio|relatorio.*pdf/i.test(name)) {
                        adicionarFonte(name, 'RelDocumento.pdf', 'performance_resource');
                        if (fontes.length >= 3) break;
                    }
                }
            } catch (e) {}
        }

        return { fontes, temViewerNativoSemUrlDireta };
    }

    function ehBufferPdf(buf) {
        if (!buf || buf.byteLength < 5) return false;
        const view = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024));
        const header = String.fromCharCode.apply(null, Array.from(view));
        return header.indexOf('%PDF-') !== -1;
    }

    function decodificarDataUrlPdf(dataUrl) {
        const idx = dataUrl.indexOf(',');
        if (idx === -1) return null;
        const meta = dataUrl.slice(0, idx);
        const corpo = dataUrl.slice(idx + 1);
        if (/;base64/i.test(meta)) {
            const bin = atob(corpo);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) {
                bytes[i] = bin.charCodeAt(i);
            }
            return bytes.buffer;
        }
        const decoded = decodeURIComponent(corpo);
        const enc = new TextEncoder().encode(decoded);
        return enc.buffer;
    }

    async function baixarBytesPdf(url) {
        if (!url) throw new Error('URL do PDF vazia');
        if (url.startsWith('data:')) {
            const buf = decodificarDataUrlPdf(url);
            if (buf && ehBufferPdf(buf)) return buf;
            throw new Error('Data URL não contém assinatura %PDF-');
        }

        try {
            const resp = await fetch(url, { credentials: 'include' });
            if (resp.ok) {
                const buf = await resp.arrayBuffer();
                if (ehBufferPdf(buf)) return buf;
            }
        } catch (e) {}

        if (typeof GM_xmlhttpRequest === 'function') {
            return await new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    responseType: 'arraybuffer',
                    withCredentials: true,
                    timeout: 15000,
                    onload: function (resp) {
                        if (resp.status >= 200 && resp.status < 300 && resp.response && ehBufferPdf(resp.response)) {
                            resolve(resp.response);
                        } else {
                            reject(new Error('Resposta inválida ao baixar PDF (status ' + resp.status + ')'));
                        }
                    },
                    onerror: function () {
                        reject(new Error('Falha de rede ao baixar PDF via GM_xmlhttpRequest'));
                    },
                    ontimeout: function () {
                        reject(new Error('Tempo esgotado ao baixar PDF'));
                    },
                });
            });
        }

        throw new Error('Não foi possível baixar os bytes do PDF');
    }

    async function extrairTextoPdfComPdfJs(arrayBuffer) {
        const lib =
            (typeof pdfjsLib !== 'undefined' && pdfjsLib) ||
            (typeof window !== 'undefined' && window.pdfjsLib) ||
            (typeof globalThis !== 'undefined' && globalThis.pdfjsLib);

        if (!lib || typeof lib.getDocument !== 'function') {
            throw new Error('pdf.js não carregado no Tampermonkey');
        }

        if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) {
            lib.GlobalWorkerOptions.workerSrc =
                'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }

        const loadingTask = lib.getDocument({
            data: new Uint8Array(arrayBuffer),
            disableWorker: true,
            isEvalSupported: false,
            useWorkerFetch: false,
        });

        const pdf = await loadingTask.promise;
        const paginasTexto = [];
        let colDefs = null;

        for (let p = 1; p <= pdf.numPages; p++) {
            const page = await pdf.getPage(p);
            const content = await page.getTextContent();
            const linhasMap = new Map();

            (content.items || []).forEach((item) => {
                if (!item || typeof item.str !== 'string') return;
                const str = item.str.replace(/\\u00a0/g, ' ');
                if (!str.trim()) return;
                const tr = item.transform || [1, 0, 0, 1, 0, 0];
                const x = Number(tr[4]) || 0;
                const y = Number(tr[5]) || 0;
                const w = Number(item.width) || 0;
                const yBucket = Math.round(y / 3) * 3;
                if (!linhasMap.has(yBucket)) {
                    linhasMap.set(yBucket, []);
                }
                linhasMap.get(yBucket).push({ x, w, str });
            });

            const ysOrdenados = Array.from(linhasMap.keys()).sort((a, b) => b - a);

            const linhasPagina = ysOrdenados
                .map((yKey) => {
                    const itens = linhasMap.get(yKey).sort((a, b) => a.x - b.x);
                    const textoLinhaSimples = itens
                        .map((it) => it.str.trim())
                        .filter(Boolean)
                        .join(' ')
                        .replace(/\\s+/g, ' ')
                        .trim();

                    // Detecta qualquer cabeçalho tabular de relatório DGST:
                    // - Relatório de Processos por OBM: Seq. Data Processo Requerente Endereço Pronto
                    // - Relatório de Processos em Aberto: Seq. Entrada Processo Solicitação Nome Status Analista Documento Pronto Bilhete
                    const temColProcesso = /\\bProcesso\\b/i.test(textoLinhaSimples);
                    const temOutrasCols =
                        /\\b(Requerente|Nome|Solicita[çc][ãa]o|Endere[çc]o|Status|Analista|Documento|Bilhete)\\b/i.test(
                            textoLinhaSimples
                        );
                    if (temColProcesso && temOutrasCols) {
                        const detectedCols = [];
                        itens.forEach((it) => {
                            const tok = it.str.trim().replace(/:+$/, '');
                            if (!tok) return;
                            if (
                                /^(?:Seq\\.?|Data|Entrada|Processo|Solicita[çc][ãa]o|Requerente|Nome|Endere[çc]o|Status|Analista|Documento|Pronto|Bilhete)$/i.test(
                                    tok
                                )
                            ) {
                                detectedCols.push({ name: tok, x: it.x });
                            }
                        });
                        if (detectedCols.length >= 4) {
                            colDefs = detectedCols.sort((a, b) => a.x - b.x);
                        }
                        return textoLinhaSimples;
                    }

                    // Quando as colunas estão mapeadas por X, preserva todas as colunas (inclusive vazias) em formato Col=Val | ...
                    if (colDefs && colDefs.length >= 4 && /E-?27\\/\\d{1,7}\\/\\d{3,6}\\/\\d{4}/i.test(textoLinhaSimples)) {
                        const buckets = colDefs.map(() => []);
                        itens.forEach((it) => {
                            const t = it.str.trim();
                            if (!t) return;
                            let targetIdx = 0;
                            if (colDefs.length >= 2 && it.x < colDefs[1].x - 6) {
                                targetIdx = 0;
                            } else {
                                for (let ci = colDefs.length - 1; ci >= 0; ci--) {
                                    if (it.x >= colDefs[ci].x - 10) {
                                        targetIdx = ci;
                                        break;
                                    }
                                }
                            }
                            buckets[targetIdx].push(t);
                        });
                        return colDefs
                            .map((c, idx) => c.name + '=' + buckets[idx].join(' ').replace(/\\s+/g, ' ').trim())
                            .join(' | ');
                    }

                    // Caso geral: insere ' | ' quando há grande espaçamento horizontal entre colunas
                    let out = '';
                    let prevEnd = null;
                    itens.forEach((it) => {
                        const t = it.str.trim();
                        if (!t) return;
                        if (out) {
                            const gap = prevEnd !== null ? it.x - prevEnd : 0;
                            out += gap > 14 ? ' | ' : ' ';
                        }
                        out += t;
                        prevEnd = it.x + (it.w || t.length * 4);
                    });
                    return out.trim();
                })
                .filter(Boolean);

            if (linhasPagina.length > 0) {
                paginasTexto.push(linhasPagina.join('\\n'));
            }
        }

        return {
            texto: paginasTexto.join('\\n\\n').trim(),
            paginas: pdf.numPages || 0,
        };
    }

    function extrairEnderecoRelatorioObm(rawAddr) {
        let text = limparTexto(rawAddr);
        if (!text) return { endereco: '', municipio: '', estado: '', cep: '' };

        let cep = '';
        const mCep = text.match(/(?:\\s+|,\\s*)(\\d{5}-?\\d{3})$/);
        if (mCep) {
            const digits = mCep[1].replace(/[^\\d]/g, '');
            cep = digits.length === 8 ? digits.slice(0, 5) + '-' + digits.slice(5) : mCep[1];
            text = text.slice(0, mCep.index).trim();
        }

        let estado = '';
        const mUf = text.match(/\\s+(RJ|SP|MG|ES)$/i);
        if (mUf) {
            estado = mUf[1].toUpperCase();
            text = text.slice(0, mUf.index).trim();
        }

        let municipio = '';
        const cidades = [
            [/\\s+angra\\s+dos\\s+reis$/i, 'Angra dos Reis'],
            [/\\s+itagua[ií]$/i, 'Itaguaí'],
            [/\\s+mangaratiba$/i, 'Mangaratiba'],
            [/\\s+paraty$/i, 'Paraty'],
            [/\\s+rio\\s+claro$/i, 'Rio Claro'],
            [/\\s+serop[ée]dica$/i, 'Seropédica'],
            [/\\s+rio\\s+de\\s+janeiro$/i, 'Rio de Janeiro'],
        ];
        for (const [rx, nome] of cidades) {
            const mCity = text.match(rx);
            if (mCity) {
                municipio = nome;
                text = text.slice(0, mCity.index).trim();
                break;
            }
        }

        return { endereco: text, municipio, estado, cep };
    }

    function normalizarChaveColunaPdf(chave) {
        return limparTexto(chave)
            .normalize('NFD')
            .replace(/[\\u0300-\\u036f]/g, '')
            .toLowerCase();
    }

    function parseDepoisProcAbertoPdf(rawAfter) {
        let rest = limparTexto(rawAfter);
        let documento = '';
        const mDoc = rest.match(/\\b((?:LE|CAA|CA|PAR|NOT|DAEM|DI|PROC)[-\\s]?\\d{1,6}(?:\\/\\d{2,4})?)\\b/i);
        if (mDoc && typeof mDoc.index === 'number') {
            documento = mDoc[1].toUpperCase().replace(/\\s+/g, '-');
            rest = (rest.slice(0, mDoc.index) + ' ' + rest.slice(mDoc.index + mDoc[0].length))
                .replace(/\\s+/g, ' ')
                .trim();
        }

        let dataPronto = '';
        const mPronto = rest.match(/\\b(\\d{2}\\/\\d{2}\\/\\d{4})\\b/);
        if (mPronto && typeof mPronto.index === 'number') {
            dataPronto = mPronto[1];
            rest = (rest.slice(0, mPronto.index) + ' ' + rest.slice(mPronto.index + mPronto[0].length))
                .replace(/\\s+/g, ' ')
                .trim();
        }

        let bilhete = '';
        const mBilhete = rest.match(/\\b(retorno|bilhete|documento)$/i);
        if (mBilhete && typeof mBilhete.index === 'number') {
            bilhete = mBilhete[1].toLowerCase();
            rest = rest.slice(0, mBilhete.index).trim();
        }

        let statusLista = '';
        const mStatus = rest.match(
            /(Diretor\\s+de\\s+Divis[ãa]o|Diretor|Em\\s+An[áa]lise|Pronto|Entregue|Protocolo|Arquivo|Vistoria|Indeferido|Deferido)\\s*$/i
        );
        if (mStatus && typeof mStatus.index === 'number') {
            statusLista = limparTexto(mStatus[1]);
            rest = rest.slice(0, mStatus.index).trim();
        }

        return {
            analista: rest,
            documento,
            dataPronto,
            statusLista: statusLista || (dataPronto ? 'Pronto' : 'Em Análise'),
            bilhete,
        };
    }

    function extrairProcessosDeTextoPdf(texto, tituloContexto) {
        let bruto = limparTextoPreservandoLinhas(texto);
        if (!bruto) return [];

        // Segmenta se vier em linha contínua (cópia do PDF no Chrome sem quebras de linha)
        bruto = bruto
            .replace(/\\s+(?=\\d{1,3}\\s+\\d{2}\\/\\d{2}\\/\\d{4}\\s+E-?27\\/)/gi, '\\n')
            .replace(
                /\\s+(?=(?:Modifica[çc][ãa]o\\s+de\\s+projeto|Modifica[çc][ãa]o\\s+item\\s+de\\s+LE|Certificado\\s+de\\s+Aprova[çc][ãa]o|Certificado\\s+de\\s+Despacho|An[áa]lise\\s+de\\s+projeto(?:\\s*\\(Laudo(?:\\s+de\\s+Exig[êe]ncias?)?\\)?)?|Laudo\\s+de\\s+Exig[êe]ncias?|Autoriza[çc][ãa]o\\s+de\\s+Evento|Prorroga[çc][ãa]o\\s+de\\s+Prazo|Acr[ée]scimo\\s+de\\s+[ÁA]rea|Empr[ée]stimo\\s+de\\s+Planta|Baixa\\s+de\\s+Notifica[çc][ãa]o)(?=\\s)[^\\n]*?\\d{2}\\/\\d{2}\\/\\d{4}\\s+\\d{1,3}\\s+E-?27\\/)/gi,
                '\\n'
            );

        const regexProcesso = /E-?27\\/\\d{1,7}\\/\\d{3,6}\\/\\d{4}/i;
        const regexLogradouro =
            /\\b(?:Rua|R\\.|Estrada|Est\\.?|Rodovia|Rod\\.?|Av\\.?|Avenida|Travessa|Tv\\.?|Alameda|Al\\.?|Condom[íi]nio|Cond\\.?|Pra[çc]a|P[çc]a\\.?|Loteamento|Largo|Via|Beco|Servid[ãa]o|Viela|S[íi]tio|Fazenda|Ch[áa]cara|Ilha|Morro)\\b/i;
        const regexSolicPrefix =
            /^(Modifica[çc][ãa]o\\s+de\\s+projeto|Modifica[çc][ãa]o\\s+item(?:\\s+de\\s+LE)?|Certificado\\s+de\\s+Aprova[çc][ãa]o|Certificado\\s+de\\s+Despacho|An[áa]lise\\s+de\\s+projeto(?:\\s*\\(Laudo(?:\\s+de\\s+Exig[êe]ncias?)?\\)?)?|Laudo\\s+de\\s+Exig[êe]ncias?|Autoriza[çc][ãa]o\\s+de\\s+Evento|Prorroga[çc][ãa]o\\s+de\\s+Prazo|Acr[ée]scimo\\s+de\\s+[ÁA]rea|Empr[ée]stimo\\s+de\\s+Planta|Baixa\\s+de\\s+Notifica[çc][ãa]o)\\s+(.+)$/i;

        let obmCabecalho = '';
        const linhas = bruto.split('\\n');
        for (const l of linhas.slice(0, 12)) {
            const mObmHdr = l.match(/OBM\\s*[:\\-]\\s*(.+?)(?=\\s+(?:Seq\\.|Entrada|Processo|Solicita[çc][ãa]o|Analista)\\b|$)/i);
            if (mObmHdr && mObmHdr[1]) {
                obmCabecalho = limparTexto(mObmHdr[1].replace(/\\|/g, ' '));
                break;
            }
        }

        const ehRelatorioAbertoGlobal =
            /(?:Solicita[çc][ãa]o|Bilhete|Analista)/i.test(bruto.slice(0, 500)) &&
            !/(?:Endere[çc]o)/i.test(bruto.slice(0, 500));

        const mapa = new Map();

        linhas.forEach((linha) => {
            const mProc = linha.match(regexProcesso);
            if (!mProc) return;

            const numProc = mProc[0].toUpperCase();
            if (mapa.has(numProc)) return;

            let dataEntrada = '';
            let dataPronto = '';
            let tipoSolicitacao = '';
            let requerente = '';
            let enderecoBruto = '';
            let analista = '';
            let doc = '';
            let statusLista = '';
            let bilhete = '';
            let obmLinha = obmCabecalho;

            const mObmInline = linha.match(/\\b(\\d{1,2}[º°o]?\\s*GBM(?:\\s*[-–]\\s*[^|\\r\\n]{2,35})?)\\b/i);
            if (mObmInline && !obmLinha) {
                obmLinha = limparTexto(mObmInline[1]);
            }

            if (linha.indexOf('|') !== -1 && /(?:Processo|Solicita[çc][ãa]o|Nome|Requerente|Endere[çc]o)=/i.test(linha)) {
                const cols = new Map();
                linha.split('|').forEach((seg) => {
                    const eqIdx = seg.indexOf('=');
                    if (eqIdx > 0) {
                        const k = normalizarChaveColunaPdf(seg.slice(0, eqIdx));
                        const v = limparTexto(seg.slice(eqIdx + 1));
                        cols.set(k, v);
                    }
                });
                dataEntrada = cols.get('entrada') || cols.get('data') || '';
                tipoSolicitacao = cols.get('solicitacao') || '';
                requerente = cols.get('requerente') || cols.get('nome') || '';
                enderecoBruto = cols.get('endereco') || '';
                statusLista = cols.get('status') || '';
                analista = cols.get('analista') || '';
                doc = cols.get('documento') || '';
                dataPronto = cols.get('pronto') || '';
                bilhete = cols.get('bilhete') || '';
            } else if (linha.indexOf('|') !== -1) {
                const partes = linha.split('|').map((p) => p.trim()).filter(Boolean);
                const idxProc = partes.findIndex((p) => regexProcesso.test(p));
                const antes = idxProc > 0 ? partes.slice(0, idxProc).join(' ') : '';
                const mEnt = antes.match(/(\\d{2}\\/\\d{2}\\/\\d{4})/);
                if (mEnt) dataEntrada = mEnt[1];

                const depois = idxProc >= 0 ? partes.slice(idxProc + 1) : [];
                if (depois.length > 0 && /^\\d{2}\\/\\d{2}\\/\\d{4}$/.test(depois[depois.length - 1])) {
                    dataPronto = depois.pop();
                }
                if (depois.length >= 2) {
                    requerente = depois[0];
                    enderecoBruto = depois.slice(1).join(' ');
                } else if (depois.length === 1) {
                    const mStr = depois[0].match(regexLogradouro);
                    if (mStr && mStr.index > 0) {
                        requerente = depois[0].slice(0, mStr.index).trim();
                        enderecoBruto = depois[0].slice(mStr.index).trim();
                    } else {
                        requerente = depois[0];
                    }
                }
            } else {
                const idx = mProc.index || 0;
                const antes = linha.slice(0, idx).trim();
                const depois = linha.slice(idx + mProc[0].length).trim();

                const mAntesAberto = antes.match(/^(.+?)\\s+(\\d{2}\\/\\d{2}\\/\\d{4})\\s+\\d{1,4}$/);
                if (mAntesAberto || ehRelatorioAbertoGlobal) {
                    if (mAntesAberto) {
                        const antesData = mAntesAberto[1].trim();
                        dataEntrada = mAntesAberto[2];
                        const mSolic = antesData.match(regexSolicPrefix);
                        if (mSolic) {
                            tipoSolicitacao = limparTexto(mSolic[1]);
                            requerente = limparTexto(mSolic[2]);
                        } else {
                            requerente = antesData;
                        }
                    } else {
                        const mEnt = antes.match(/(\\d{2}\\/\\d{2}\\/\\d{4})/);
                        if (mEnt) dataEntrada = mEnt[1];
                    }

                    const parsedAfter = parseDepoisProcAbertoPdf(depois);
                    analista = parsedAfter.analista;
                    doc = parsedAfter.documento;
                    dataPronto = parsedAfter.dataPronto;
                    statusLista = parsedAfter.statusLista;
                    bilhete = parsedAfter.bilhete;
                } else {
                    const mEnt = antes.match(/(\\d{2}\\/\\d{2}\\/\\d{4})/);
                    if (mEnt) dataEntrada = mEnt[1];

                    let restAfter = depois;
                    const mPronto = restAfter.match(/\\s+(\\d{2}\\/\\d{2}\\/\\d{4})$/);
                    if (mPronto) {
                        dataPronto = mPronto[1];
                        restAfter = restAfter.slice(0, mPronto.index).trim();
                    }

                    const mStr = restAfter.match(regexLogradouro);
                    if (mStr && mStr.index > 0) {
                        requerente = restAfter.slice(0, mStr.index).trim();
                        enderecoBruto = restAfter.slice(mStr.index).trim();
                    } else {
                        requerente = restAfter;
                    }
                }
            }

            const addr = extrairEnderecoRelatorioObm(enderecoBruto);

            mapa.set(numProc, {
                numero_processo: numProc,
                ...(dataEntrada ? { data_entrada: dataEntrada } : {}),
                ...(tipoSolicitacao ? { tipo_solicitacao: tipoSolicitacao } : {}),
                ...(requerente ? { requerente } : {}),
                ...(addr.endereco ? { endereco: addr.endereco } : {}),
                ...(addr.municipio ? { municipio: addr.municipio } : {}),
                ...(addr.estado ? { estado: addr.estado } : {}),
                ...(addr.cep ? { cep: addr.cep } : {}),
                analista,
                obm: obmLinha,
                documento: doc,
                bilhete,
                ...(dataPronto ? { data_pronto: dataPronto } : {}),
                status_lista: statusLista || (dataPronto ? 'Pronto' : 'Em Análise'),
                linha_pdf: linha.slice(0, 300),
                marcado: false,
            });
        });

        return Array.from(mapa.values());
    }

    function detectarProcessoNaTela(docs) {
        const listaDocs = docs || obterDocumentosAcessiveis();
        for (const doc of listaDocs) {
            const candidatos = Array.from(
                doc.querySelectorAll('.z-caption-content, .z-window-header, .z-label, h1, h2, h3, td, .z-cell, .z-listcell')
            );
            for (const el of candidatos) {
                const txt = limparTexto(el.innerText);
                if (!txt || txt.length > 180) continue;
                const m = txt.match(/E-?27\\/\\d{1,7}\\/\\d{3,6}\\/\\d{4}/i);
                if (m) return m[0].toUpperCase();
            }
        }
        return '';
    }

    function extrairSelecaoUsuario(docs) {
        const listaDocs = docs || obterDocumentosAcessiveis();
        for (const doc of listaDocs) {
            try {
                const win = doc.defaultView || window;
                const sel = win && win.getSelection ? win.getSelection() : null;
                if (!sel || sel.isCollapsed) continue;

                const textoSelecionado = limparTextoPreservandoLinhas(sel.toString());
                if (!textoSelecionado) continue;

                const processosNaSelecao = Array.from(
                    textoSelecionado.matchAll(/E-?27\\/\\d{1,7}\\/\\d{3,6}\\/\\d{4}/gi)
                ).map((m) => m[0].toUpperCase());

                return {
                    texto: textoSelecionado,
                    processos: [...new Set(processosNaSelecao)],
                };
            } catch (e) {}
        }
        return null;
    }

    function extrairContextoLista(linha) {
        const container =
            linha.closest('.z-window, .z-panel, .z-groupbox, .z-fieldset') ||
            linha.closest('.z-listbox, .z-grid');
        let titulo = '';
        if (container) {
            const headerEl = container.querySelector(
                '.z-caption-content, .z-window-header, .z-panel-header, .z-groupbox-header'
            );
            if (headerEl) {
                titulo = limparTexto(headerEl.innerText).replace(/\\s*filtro:.*$/i, '').trim();
            }
        }
        let statusLista = '';
        if (titulo) {
            const mStatus = titulo.match(/-\\s*([^-]+)$/);
            if (mStatus && mStatus[1]) {
                statusLista = limparTexto(mStatus[1]).replace(/\\s*filtro:.*$/i, '').trim();
            }
        }
        return { titulo, statusLista };
    }

    function obterCelulasOrdenadas(linha) {
        let celulas = Array.from(linha.children).filter((el) =>
            el.matches('td, .z-cell, .z-row-inner, .z-listcell')
        );

        // Fallback para estruturas ZK onde há contêiner intermediário
        if (celulas.length < 4) {
            const candidatos = Array.from(linha.querySelectorAll('td, .z-listcell, .z-cell, .z-row-inner'));
            celulas = candidatos.filter(
                (el) => !el.querySelector('td, .z-listcell, .z-cell, .z-row-inner')
            );
        }

        return celulas.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            return ra.left - rb.left;
        });
    }

    function extrairListaProcessos(docs) {
        const listaDocs = docs || obterDocumentosAcessiveis();
        const mapa = new Map();
        const regexProcesso = /E-?27\\/\\d{1,7}\\/\\d{3,6}\\/\\d{4}/i;

        listaDocs.forEach((doc) => {
            const linhas = Array.from(doc.querySelectorAll('.z-row, .z-listitem, tr'));

            linhas.forEach((linha) => {
                // Ignora linhas que contêm outras linhas aninhadas
                if (linha.querySelector('.z-row, .z-listitem, tr')) return;

                const textoLinha = limparTexto(linha.innerText);
                const matchLinha = textoLinha.match(regexProcesso);
                if (!matchLinha) return;

                const celulas = obterCelulasOrdenadas(linha);
                if (celulas.length < 2) return;

                // Remove célula vazia ou que só contém checkbox/ícone sem texto
                const celulasComConteudo = celulas.filter((c) => {
                    const val = obterValorElemento(c);
                    return Boolean(val);
                });

                const baseCols =
                    celulasComConteudo.length >= 5
                        ? celulasComConteudo.slice(-5)
                        : celulasComConteudo;

                let colProc = '';
                let colAnalista = '';
                let colObm = '';
                let colDoc = '';
                let colBilhete = '';

                if (baseCols.length === 5) {
                    [colProc, colAnalista, colObm, colDoc, colBilhete] = baseCols.map(obterValorElemento);
                } else {
                    const valores = baseCols.map(obterValorElemento).filter(Boolean);
                    colProc = valores.find((v) => regexProcesso.test(v)) || matchLinha[0];
                    const restantes = valores.filter((v) => v !== colProc);

                    colObm = restantes.find((v) => /\\bGBM\\b|Angra|OBM/i.test(v)) || '';
                    colDoc = restantes.find((v) => /\\b(LE|CAA|CA|PAR|NOT|DAEM|DI|PROC)[-\\s]?\\d+/i.test(v)) || '';

                    const sobra = restantes.filter((v) => v !== colObm && v !== colDoc);
                    colAnalista = sobra[0] || '';
                    colBilhete = sobra.slice(1).join(' | ') || '';
                }

                const matchProc = (colProc || matchLinha[0]).match(regexProcesso);
                if (!matchProc) return;

                const numeroProcesso = matchProc[0].toUpperCase();
                const checkbox = linha.querySelector('input[type="checkbox"]');
                const marcado =
                    (checkbox ? Boolean(checkbox.checked) : false) ||
                    linha.classList.contains('z-listitem-selected') ||
                    linha.classList.contains('z-listitem-seld') ||
                    linha.classList.contains('z-row-selected') ||
                    linha.classList.contains('z-row-seld') ||
                    linha.getAttribute('aria-selected') === 'true';

                const ctx = extrairContextoLista(linha);
                const item = {
                    numero_processo: numeroProcesso,
                    analista: colAnalista,
                    obm: colObm,
                    documento: colDoc,
                    bilhete: colBilhete,
                    ...(ctx.statusLista ? { status_lista: ctx.statusLista } : {}),
                    ...(ctx.titulo ? { lista_titulo: ctx.titulo } : {}),
                    marcado,
                };

                const existente = mapa.get(numeroProcesso);
                if (!existente || (!existente.marcado && item.marcado)) {
                    mapa.set(numeroProcesso, item);
                }
            });
        });

        return Array.from(mapa.values());
    }

    function extrairHistoricoPareceres(docs) {
        const listaDocs = docs || obterDocumentosAcessiveis();
        const historico = [];
        const vistos = new Set();

        listaDocs.forEach((doc) => {
            const linhas = doc.querySelectorAll('.z-row, tr');

            linhas.forEach((linha) => {
                const celulas = Array.from(linha.children).filter((el) =>
                    el.matches('td, .z-cell, .z-row-inner, .z-listcell')
                );

                if (celulas.length === 5) {
                    const valores = celulas.map((c) => obterValorElemento(c));
                    const [data, usuario, analista, vistoriante, enviadoPara] = valores;

                    const dataLower = data.toLowerCase();
                    const isCabecalho =
                        dataLower === 'data' &&
                        usuario.toLowerCase().includes('usuario') &&
                        analista.toLowerCase().includes('analista');

                    const pareceRegistro = /\\d{2}\\/\\d{2}\\/\\d{4}/.test(data) || /\\d{2}:\\d{2}/.test(data);

                    if (!isCabecalho && pareceRegistro) {
                        const chaveDup = [data, usuario, analista, vistoriante, enviadoPara].join('|');
                        if (!vistos.has(chaveDup)) {
                            vistos.add(chaveDup);
                            historico.push({
                                data,
                                usuario,
                                analista,
                                vistoriante,
                                enviado_para: enviadoPara,
                            });
                        }
                    }
                }
            });
        });

        return historico;
    }

    function extrairDetalheDaem(docs) {
        const listaDocs = docs || obterDocumentosAcessiveis();

        for (const doc of listaDocs) {
            const win = doc.defaultView || window;
            const janelas = Array.from(doc.querySelectorAll('.z-window, [class*="z-window"]'));
            const modalDaem = janelas.find((winEl) => {
                const rect = winEl.getBoundingClientRect();
                const visivel = rect.width > 0 && rect.height > 0 && win.getComputedStyle(winEl).display !== 'none';
                const textoJanela = limparTexto(winEl.innerText).toLowerCase();
                return visivel && textoJanela.includes('detalhe do daem');
            });

            if (!modalDaem) continue;

            const dadosDaem = {};
            const linhas = modalDaem.querySelectorAll('.z-row, tr');

            linhas.forEach((linha) => {
                const colunas = Array.from(linha.children).filter((el) =>
                    el.matches('td, .z-cell, .z-row-inner')
                );

                if (colunas.length >= 2) {
                    const chaveRaw = limparTexto(colunas[0].innerText);
                    const valor = obterValorElemento(colunas[1]);

                    const chave = chaveRaw.replace(/:+$/, '').trim();
                    const chaveLower = chave.toLowerCase();

                    if (!chave || chaveLower === 'detalhe do daem' || chaveLower === 'fechar') return;
                    if (chave === valor && !colunas[1].querySelector('input, textarea')) return;

                    if (!(chave in dadosDaem) || !dadosDaem[chave]) {
                        dadosDaem[chave] = valor;
                    }
                }
            });

            if (Object.keys(dadosDaem).length > 0) {
                return dadosDaem;
            }
        }

        return null;
    }

    async function extrairDados() {
        const docs = obterDocumentosAcessiveis();
        const dadosFormulario = {};

        const termosIgnorar = [
            'arquivo',
            'requerimento',
            'processo',
            'segurança',
            'relatórios',
            'usuário',
            'detalhes do processo',
            'detalhe do daem',
            'histórico dos pareceres',
            'parecer',
            'voltar',
            'fechar',
            'www.dgst.cbmerj.rj.gov.br',
            'www.dgdp.cbmerj.rj.gov.br',
            'praça da república',
            'rua do senado',
        ];

        docs.forEach((doc) => {
            const linhas = doc.querySelectorAll('.z-row, tr');

            linhas.forEach((linha) => {
                const colunas = Array.from(linha.children).filter((el) =>
                    el.matches('td, .z-cell, .z-row-inner')
                );

                if (colunas.length !== 2) return;

                const celulaEsq = colunas[0];
                const celulaDir = colunas[1];

                const chaveRaw = limparTexto(celulaEsq.innerText);
                const valorRaw = obterValorElemento(celulaDir);

                if (ehContenedorGigante(celulaEsq, chaveRaw) || ehContenedorGigante(celulaDir, valorRaw)) {
                    return;
                }

                const chave = chaveRaw.replace(/:+$/, '').trim();
                const valor = valorRaw.trim();
                const chaveLower = chave.toLowerCase();

                if (!chave || chave === valor) return;

                const ehIndesejado = termosIgnorar.some(
                    (termo) =>
                        chaveLower === termo ||
                        chaveLower.startsWith('usuário') ||
                        chaveLower.includes('www.dgst') ||
                        chaveLower.includes('www.dgdp') ||
                        chaveLower.includes('praça da república') ||
                        chaveLower.includes('rua do senado')
                );

                if (ehIndesejado) return;

                if (!(chave in dadosFormulario) || !dadosFormulario[chave]) {
                    dadosFormulario[chave] = valor;
                }
            });
        });

        const historicoPareceres = extrairHistoricoPareceres(docs);
        if (historicoPareceres.length > 0) {
            dadosFormulario.historico_pareceres = historicoPareceres;
        }

        const detalheDaem = extrairDetalheDaem(docs);
        if (detalheDaem) {
            dadosFormulario.detalhe_daem = detalheDaem;
        }

        const selecao = extrairSelecaoUsuario(docs);
        if (selecao) {
            dadosFormulario.selecao_usuario = selecao;
            dadosFormulario.texto_selecionado = selecao.texto;
        }

        const listaProcessos = extrairListaProcessos(docs);
        if (listaProcessos.length > 0) {
            dadosFormulario.processos = listaProcessos;

            if (listaProcessos[0].lista_titulo && !dadosFormulario.lista_titulo) {
                dadosFormulario.lista_titulo = listaProcessos[0].lista_titulo;
            }
            if (listaProcessos[0].status_lista && !dadosFormulario.status_lista) {
                dadosFormulario.status_lista = listaProcessos[0].status_lista;
            }

            let selecionados = [];
            if (selecao && selecao.processos.length > 0) {
                selecionados = listaProcessos.filter((p) =>
                    selecao.processos.includes(p.numero_processo.toUpperCase())
                );
            } else {
                selecionados = listaProcessos.filter((p) => p.marcado);
            }

            if (selecionados.length > 0) {
                dadosFormulario.processos_selecionados = selecionados;
            }

            const ehTelaApenasLista =
                !dadosFormulario['Nome Empresarial'] &&
                !dadosFormulario.historico_pareceres &&
                !dadosFormulario.detalhe_daem;

            if (ehTelaApenasLista) {
                dadosFormulario.bloco_tipo = 'processos_lista';
                const alvoUnico =
                    selecionados.length === 1
                        ? selecionados[0]
                        : listaProcessos.length === 1
                        ? listaProcessos[0]
                        : null;
                if (alvoUnico) {
                    if (!dadosFormulario['Número do Processo']) {
                        dadosFormulario['Número do Processo'] = alvoUnico.numero_processo;
                    }
                    if (alvoUnico.analista && !dadosFormulario['Analista']) {
                        dadosFormulario['Analista'] = alvoUnico.analista;
                    }
                    if (alvoUnico.obm && !dadosFormulario['OBM']) {
                        dadosFormulario['OBM'] = alvoUnico.obm;
                    }
                    if (alvoUnico.documento && !dadosFormulario['Documento Gerado']) {
                        dadosFormulario['Documento Gerado'] = alvoUnico.documento;
                    }
                    if (alvoUnico.status_lista && !dadosFormulario['Status']) {
                        dadosFormulario['Status'] = alvoUnico.status_lista;
                    }
                }
            }
        }

        // Leitura de PDF aberto em tela (iframe / RelDocumento.pdf / visualizador nativo)
        const { fontes: fontesPdf, temViewerNativoSemUrlDireta } = detectarFontesPdf(docs);
        if (fontesPdf.length > 0) {
            dadosFormulario.pdfs_detectados = fontesPdf;
            dadosFormulario.url_pdf = fontesPdf[0].url;
            if (fontesPdf[0].titulo) {
                dadosFormulario.titulo_pdf = fontesPdf[0].titulo;
            }

            const textosPdf = [];
            let totalPaginas = 0;
            const errosPdf = [];

            for (const fonte of fontesPdf) {
                try {
                    const bytes = await baixarBytesPdf(fonte.url);
                    const resPdf = await extrairTextoPdfComPdfJs(bytes);
                    if (resPdf.texto) {
                        textosPdf.push(resPdf.texto);
                    }
                    totalPaginas += resPdf.paginas || 0;
                } catch (err) {
                    errosPdf.push(fonte.url + ': ' + (err && err.message ? err.message : String(err)));
                }
            }

            if (totalPaginas > 0) {
                dadosFormulario.pdf_paginas = totalPaginas;
            }
            if (textosPdf.length > 0) {
                dadosFormulario.pdf_texto = textosPdf.join('\\n\\n---\\n\\n');
            } else if (errosPdf.length > 0) {
                dadosFormulario.pdf_erro = errosPdf.join(' | ');
            }
        } else if (temViewerNativoSemUrlDireta && !dadosFormulario.texto_selecionado) {
            dadosFormulario.pdf_erro =
                'Visualizador nativo do navegador bloqueou a URL direta do PDF. Selecione o texto no PDF (Ctrl+A) e clique novamente.';
        }

        // Se não havia linhas ZK mas há texto de PDF ou seleção manual, extrai processos e marca bloco PDF
        const textoBrutoFallback = dadosFormulario.pdf_texto || dadosFormulario.texto_selecionado || '';
        if (textoBrutoFallback) {
            const processosTexto = extrairProcessosDeTextoPdf(
                textoBrutoFallback,
                dadosFormulario.titulo_pdf || ''
            );
            if (processosTexto.length > 0) {
                dadosFormulario.processos_detectados = processosTexto.map((p) => p.numero_processo);
            }

            if (!dadosFormulario.processos || dadosFormulario.processos.length === 0) {
                if (processosTexto.length > 1) {
                    dadosFormulario.processos = processosTexto;
                    dadosFormulario.bloco_tipo = 'pdf_relatorio';
                    if (processosTexto[0].obm && !dadosFormulario['OBM']) {
                        dadosFormulario['OBM'] = processosTexto[0].obm;
                    }
                } else if (processosTexto.length === 1) {
                    const unico = processosTexto[0];
                    if (!dadosFormulario.bloco_tipo) {
                        dadosFormulario.bloco_tipo = /Relat[óo]rio\\s+de\\s+Processos/i.test(textoBrutoFallback)
                            ? 'pdf_relatorio'
                            : 'pdf_documento';
                    }
                    if (!dadosFormulario['Número do Processo']) {
                        dadosFormulario['Número do Processo'] = unico.numero_processo;
                    }
                    if (!dadosFormulario.numero_processo_detectado) {
                        dadosFormulario.numero_processo_detectado = unico.numero_processo;
                    }
                    if (unico.requerente && !dadosFormulario['Nome Empresarial']) {
                        dadosFormulario['Nome Empresarial'] = unico.requerente;
                    }
                    if (unico.tipo_solicitacao && !dadosFormulario['Tipo da Solicitação']) {
                        dadosFormulario['Tipo da Solicitação'] = unico.tipo_solicitacao;
                    }
                    if (unico.data_entrada && !dadosFormulario['Data de Entrada']) {
                        dadosFormulario['Data de Entrada'] = unico.data_entrada;
                    }
                    if (unico.data_pronto && !dadosFormulario['Data da Pronto']) {
                        dadosFormulario['Data da Pronto'] = unico.data_pronto;
                    }
                    if (unico.documento && !dadosFormulario['Documento Gerado']) {
                        dadosFormulario['Documento Gerado'] = unico.documento;
                    }
                    if (unico.obm && !dadosFormulario['OBM']) {
                        dadosFormulario['OBM'] = unico.obm;
                    }
                    if (unico.analista && !dadosFormulario['Analista']) {
                        dadosFormulario['Analista'] = unico.analista;
                    }
                    if (unico.status_lista && !dadosFormulario['Status']) {
                        dadosFormulario['Status'] = unico.status_lista;
                    }
                    if (unico.bilhete && !dadosFormulario.bilhete_lista) {
                        dadosFormulario.bilhete_lista = unico.bilhete;
                    }
                } else if (!dadosFormulario.bloco_tipo) {
                    dadosFormulario.bloco_tipo = 'pdf_documento';
                }
            }
        } else if (dadosFormulario.url_pdf && !dadosFormulario.bloco_tipo) {
            dadosFormulario.bloco_tipo = 'pdf_documento';
        }

        if (!dadosFormulario['Número do Processo'] && !(dadosFormulario.processos && dadosFormulario.processos.length > 0)) {
            if (selecao && selecao.processos.length === 1) {
                dadosFormulario.numero_processo_detectado = selecao.processos[0];
            } else {
                const procDetectado = detectarProcessoNaTela(docs);
                if (procDetectado) {
                    dadosFormulario.numero_processo_detectado = procDetectado;
                }
            }
        }

        return dadosFormulario;
    }

    function copiarFallback(textoJson) {
        try {
            if (typeof GM_setClipboard === 'function') {
                GM_setClipboard(textoJson, 'text');
                return true;
            }
        } catch (e) {}
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(textoJson).catch(function () {});
            return true;
        }
        return false;
    }

    function enviarParaAppSST(dados, btn) {
        const textoJson = JSON.stringify(dados, null, 2);
        copiarFallback(textoJson);

        if (typeof GM_xmlhttpRequest !== 'function') {
            btn.style.backgroundColor = '#d97706';
            btn.innerText = '📋 Copiado (ative GM_xmlhttpRequest)';
            setTimeout(() => {
                btn.style.backgroundColor = '#b91c1c';
                btn.innerText = '📤 Enviar para SST App';
            }, 3000);
            return;
        }

        btn.disabled = true;
        btn.style.backgroundColor = '#1e293b';
        btn.innerText = '⏳ Enviando ao App SST...';

        const payloadEnvio =
            Array.isArray(dados.processos) && dados.processos.length > 1
                ? Object.assign({}, dados, { pdf_texto: undefined, processos_detectados: undefined })
                : dados;

        GM_xmlhttpRequest({
            method: 'POST',
            url: SST_APP_URL + '/api/dgst/ingest',
            headers: {
                'Content-Type': 'application/json',
                'X-DGST-Source': 'tampermonkey-v18.2',
            },
            data: JSON.stringify({
                source: 'tampermonkey-v18.2',
                payload: payloadEnvio,
            }),
            timeout: 60000,
            onload: function (resp) {
                btn.disabled = false;
                try {
                    const resJson = JSON.parse(resp.responseText || '{}');
                    if (resp.status >= 200 && resp.status < 300 && resJson.success) {
                        let labelMsg = 'Dados';
                        if (resJson.count && resJson.count > 1) {
                            labelMsg = resJson.count + ' processos';
                        } else if (resJson.numero && resJson.ano) {
                            labelMsg = resJson.numero + '/' + resJson.ano + (resJson.documento ? ' · ' + resJson.documento : '');
                        } else if (resJson.daem) {
                            labelMsg = 'DAEM ' + resJson.daem;
                        } else if (dados.pdf_paginas) {
                            labelMsg = 'PDF ' + dados.pdf_paginas + ' pág.';
                        }
                        btn.style.backgroundColor = '#15803d';
                        btn.innerText = '✅ Enviado (' + labelMsg + ')';
                        setTimeout(() => {
                            btn.style.backgroundColor = '#b91c1c';
                            btn.innerText = '📤 Enviar para SST App';
                        }, 3000);
                        return;
                    }
                } catch (e) {}

                btn.style.backgroundColor = '#d97706';
                btn.innerText = '⚠️ Erro envio · JSON copiado';
                setTimeout(() => {
                    btn.style.backgroundColor = '#b91c1c';
                    btn.innerText = '📤 Enviar para SST App';
                }, 3200);
            },
            onerror: function () {
                btn.disabled = false;
                btn.style.backgroundColor = '#d97706';
                btn.innerText = '⚠️ App offline · JSON copiado';
                setTimeout(() => {
                    btn.style.backgroundColor = '#b91c1c';
                    btn.innerText = '📤 Enviar para SST App';
                }, 3200);
            },
            ontimeout: function () {
                btn.disabled = false;
                btn.style.backgroundColor = '#d97706';
                btn.innerText = '⚠️ Tempo esgotado · JSON copiado';
                setTimeout(() => {
                    btn.style.backgroundColor = '#b91c1c';
                    btn.innerText = '📤 Enviar para SST App';
                }, 3200);
            },
        });
    }

    function injetarBotao() {
        if (window.top !== window.self) return;
        if (document.getElementById('btn-forçado-dgst')) return;
        const container = document.body || document.documentElement;
        if (!container) return;

        const btn = document.createElement('button');
        btn.id = 'btn-forçado-dgst';
        btn.innerText = '📤 Enviar para SST App';
        btn.style.position = 'fixed';
        btn.style.bottom = '28px';
        btn.style.right = '28px';
        btn.style.zIndex = '999999999';
        btn.style.padding = '13px 20px';
        btn.style.backgroundColor = '#b91c1c';
        btn.style.color = '#fff';
        btn.style.border = '2px solid #fff';
        btn.style.borderRadius = '8px';
        btn.style.cursor = 'pointer';
        btn.style.fontSize = '13.5px';
        btn.style.fontWeight = 'bold';
        btn.style.boxShadow = '0 6px 20px rgba(0,0,0,0.45)';
        btn.style.fontFamily = 'Arial, sans-serif';

        btn.onclick = async () => {
            btn.disabled = true;
            btn.style.backgroundColor = '#1e293b';
            btn.innerText = '⏳ Lendo tela / PDF...';
            try {
                const dados = await extrairDados();
                if (typeof console !== 'undefined' && console.info) {
                    console.info('[DGST Extrator v18.2] Extraído:', dados);
                }
                if (Object.keys(dados).length === 0) {
                    btn.disabled = false;
                    btn.style.backgroundColor = '#d97706';
                    btn.innerText = '⚠️ Nada detectado nesta tela';
                    setTimeout(() => {
                        btn.style.backgroundColor = '#b91c1c';
                        btn.innerText = '📤 Enviar para SST App';
                    }, 2500);
                    return;
                }
                enviarParaAppSST(dados, btn);
            } catch (err) {
                btn.disabled = false;
                btn.style.backgroundColor = '#d97706';
                btn.innerText = '⚠️ Erro ao ler tela/PDF';
                setTimeout(() => {
                    btn.style.backgroundColor = '#b91c1c';
                    btn.innerText = '📤 Enviar para SST App';
                }, 3000);
            }
        };

        container.appendChild(btn);
    }

    setInterval(injetarBotao, 1000);
})();
`;
}

