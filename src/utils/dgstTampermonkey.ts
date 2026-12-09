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
  analistaHistorico: string;
}

const BLOCK_LABELS: Record<DgstBlockType, string> = {
  detalhes_processo: 'Detalhes do Processo (Bloco 1)',
  detalhe_daem: 'Detalhe do DAEM / Tramitação (Bloco 2)',
  detalhe_processo_2: 'Detalhe do Processo 2 (Bloco 3)',
  misto: 'Extração Combinada DGST',
};

export function getDgstBlockLabel(tipo: DgstBlockType | string): string {
  return BLOCK_LABELS[tipo as DgstBlockType] || 'Extração DGST';
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u00a0/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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
  if (norm.includes('LAUDO DE EXIGENCIA')) return 'LAUDO DE EXIGENCIAS';
  if (norm.includes('AUTORIZACAO DE EVENTO') || norm.includes('EVENTO')) return 'AUTORIZAÇÃO DE EVENTO';
  if (norm.includes('MODIFICACAO ITEM')) return 'MODIFICAÇÃO ITEM DE LE';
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
    const m = docClean.match(/^([A-Z]{2,6})-/);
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
    .toUpperCase();
  return (
    !clean ||
    clean === '-' ||
    clean === '- - - -' ||
    clean === 'S/N' ||
    clean === 'NAO INFORMADO' ||
    clean === 'SEM ENDERECO' ||
    clean === 'SEM REQUERENTE' ||
    clean === 'A DEFINIR' ||
    clean === 'NAO IDENTIFICADO'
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

function normalizeStatusPortalToApp(rawStatus: string, currentStatus?: StatusType): StatusType | null {
  const norm = cleanStr(rawStatus)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (!norm) return null;

  if (norm.includes('INDEFERID')) return 'INDEFERIDO';
  if (norm.includes('DEFERID')) return 'DEFERIDO';
  if (norm.includes('ENTREGUE')) return 'ENTREGUE';
  if (norm === 'PRONTO' || norm.includes('PRONTO')) {
    // Se já estava INDEFERIDO ou DEFERIDO manualmente, preserva o resultado técnico
    const curNorm = cleanStr(currentStatus)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    if (curNorm === 'INDEFERIDO' || curNorm === 'DEFERIDO' || curNorm === 'ENTREGUE') {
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
]);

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

  // 1. Localiza o código E27/PROC/COD/ANO em campos diretos ou em títulos de chaves (ex: Bloco 2)
  let e27Info: ReturnType<typeof extractE27FromAny> = null;
  const directProcFields = [
    payload['Número do Processo'],
    payload['numero_processo_detectado'],
    payload['numeroProcesso'],
    payload['processo'],
  ];
  for (const cand of directProcFields) {
    if (typeof cand === 'string') {
      e27Info = extractE27FromAny(cand);
      if (e27Info) break;
    }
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

    if (keyLower.startsWith('bilhete -') || keyLower === 'bilhete') {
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

  let envioDirDivisaoBR = '';
  let dataAoDiretorBR = '';
  let aoDiretorLabel = '';
  let prontoHistoricoBR = '';
  let protocoloHistoricoBR = '';
  let analistaHistorico = '';

  for (const h of historicoPareceres) {
    const destNorm = h.enviadoPara
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const dBR = extractOnlyDateBR(h.data);
    if (h.analista) analistaHistorico = h.analista;
    if (!protocoloHistoricoBR && (destNorm.includes('protocolo') || destNorm.includes('arquivo'))) {
      protocoloHistoricoBR = dBR;
    }
    if (destNorm.includes('diretor de divis')) {
      envioDirDivisaoBR = dBR;
    } else if (destNorm === 'diretor' || destNorm.includes('diretor')) {
      dataAoDiretorBR = dBR;
      aoDiretorLabel = h.analista || h.usuario || 'Diretor';
    }
    if (destNorm === 'pronto' || destNorm.includes('pronto')) {
      prontoHistoricoBR = dBR;
    }
  }

  const daem = getField('DAEM');
  const daemRetificado = getField('DAEM retificado');
  const cpfCnpjRaw = getField('CPF/CNPJ');
  const cpfCnpjDigits = cpfCnpjRaw.replace(/[^\d]/g, '');
  const cpfCnpj = cpfCnpjDigits ? formatCpfCnpj(cpfCnpjDigits) : cpfCnpjRaw;

  const nomeEmpresarial = getField('Nome Empresarial', 'Nome/Empresa');
  const tipoSolicitacao = getField('Tipo da Solicitação', 'Tipo da Solicitacao');
  const tipoProcessoNormalizado = normalizeTipoSolicitacao(tipoSolicitacao, codigo);
  const finalidade = getField('Finalidade');
  const obm = getField('OBM');
  const credenciado = getField('Credenciado');
  const numeroCredenciado = getField('Número do Credenciado', 'Numero do Credenciado');

  const analistaCompleto = getField('Analista');
  const vistoriador = getField('Vistoriador');
  const statusPortal = getField('Status') || statusFromTramitacaoKey;

  const dataEntradaBR = extractOnlyDateBR(getField('Data de Entrada')) || protocoloHistoricoBR;
  if (!ano && dataEntradaBR) {
    const mAno = dataEntradaBR.match(/(\d{4})$/);
    if (mAno) ano = mAno[1];
  }
  const dataEntradaISO = normalizeToISODate(dataEntradaBR);

  const dataVistoriaBR = extractOnlyDateBR(getField('Data da Vistoria'));
  const dataProntoBR = extractOnlyDateBR(getField('Data da Pronto')) || prontoHistoricoBR;
  const dataEntregaBR = extractOnlyDateBR(getField('Data da Entrega'));

  const docGerado = getField('Documento Gerado');
  const tipoDocumentoGerado = getField('Tipo do Documento');
  const grafico = inferGraficoFromDoc(docGerado, tipoDocumentoGerado);

  const receita = getField('Receita');
  const valorPrevisto = normalizeCurrency(getField('Valor previsto'));

  // Endereço (prioriza campos estruturados de Bloco 1/3, depois fallback do Bloco 2)
  const logradouroDireto = getField('Endereço', 'Endereco');
  const numeroDireto = getField('Número', 'Numero');
  const complemento = getField('Complemento');
  const bairroDireto = getField('Bairro');
  const municipioDireto = getField('Município', 'Municipio');
  const estadoDireto = getField('Estado');
  const cep = getField('CEP').replace(/[^\d-]/g, '');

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
  const blocosDetectados: DgstBlockType[] = [];
  if (historicoPareceres.length > 0 || (logradouroDireto && !docGerado && !detalheDaem)) {
    blocosDetectados.push('detalhes_processo');
  }
  if (detalheDaem || receita || valorPrevisto || documentosAnexados.length > 0 || statusFromTramitacaoKey) {
    blocosDetectados.push('detalhe_daem');
  }
  if (docGerado || tipoDocumentoGerado || analistaCompleto || getField('Data de Entrada') || getField('Data da Pronto')) {
    blocosDetectados.push('detalhe_processo_2');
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
    analistaHistorico,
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
    nomeEmpresarial: incoming.nomeEmpresarial || base.nomeEmpresarial,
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
    analistaHistorico: incoming.analistaHistorico || base.analistaHistorico,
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
  const nextRequerente =
    parsed.nomeEmpresarial && isEmptyOrPlaceholder(existing.requerente)
      ? parsed.nomeEmpresarial
      : existing.requerente || existing.edificacao || parsed.nomeEmpresarial;
  const nextEdificacao =
    parsed.nomeEmpresarial && isEmptyOrPlaceholder(existing.edificacao)
      ? parsed.nomeEmpresarial
      : existing.edificacao || nextRequerente;
  if (nextRequerente !== existing.requerente && parsed.nomeEmpresarial) {
    changes.push('Requerente preenchido');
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
  const nextProprietario = {
    ...existing.proprietario,
    nomeOuRazaoSocial: existing.proprietario?.nomeOuRazaoSocial || nextRequerente || '',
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

  // 6. Datas & Detalhes SST
  const nextEntradaSST =
    !isEmptyOrPlaceholder(prevDet.entradaSST)
      ? prevDet.entradaSST
      : parsed.dataEntradaBR || formatDateBR(existing.dataEntrada || existing.dataExpedicao);
  const nextEntradaISO =
    existing.dataEntrada ||
    existing.dataExpedicao ||
    parsed.dataEntradaISO ||
    normalizeToISODate(nextEntradaSST);

  const nextEnvioDivisao =
    !isEmptyOrPlaceholder(prevDet.envioDirDivisao)
      ? prevDet.envioDirDivisao
      : parsed.envioDirDivisaoBR;

  const nextDataAoDiretor =
    !isEmptyOrPlaceholder(prevDet.dataAoDiretor)
      ? prevDet.dataAoDiretor
      : parsed.dataAoDiretorBR;

  const nextAoDiretor =
    !isEmptyOrPlaceholder(prevDet.aoDiretor)
      ? prevDet.aoDiretor
      : parsed.aoDiretorLabel;

  const nextDataPronto =
    parsed.dataProntoBR && isEmptyOrPlaceholder(prevDet.dataPronto)
      ? parsed.dataProntoBR
      : prevDet.dataPronto || parsed.dataProntoBR;
  if (parsed.dataProntoBR && nextDataPronto !== prevDet.dataPronto) {
    changes.push(`Data do Pronto: ${nextDataPronto}`);
  }

  const nextDataEntregue =
    parsed.dataEntregaBR && isEmptyOrPlaceholder(prevDet.dataEntregue)
      ? parsed.dataEntregaBR
      : prevDet.dataEntregue || parsed.dataEntregaBR;
  if (parsed.dataEntregaBR && nextDataEntregue !== prevDet.dataEntregue) {
    changes.push(`Data de Entrega: ${nextDataEntregue}`);
  }

  const nextDocGerado =
    parsed.docGerado && isEmptyOrPlaceholder(prevDet.docGerado)
      ? parsed.docGerado
      : prevDet.docGerado || parsed.docGerado;
  if (parsed.docGerado && nextDocGerado !== prevDet.docGerado) {
    changes.push(`Doc. Gerado: ${nextDocGerado}`);
  }

  const nextGrafico =
    parsed.grafico && isEmptyOrPlaceholder(prevDet.grafico)
      ? parsed.grafico
      : prevDet.grafico || parsed.grafico;

  const nextSituacaoDoc = nextDataEntregue
    ? prevDet.situacaoDocGerado || 'ENTREGUE'
    : prevDet.situacaoDocGerado;

  const nextStatus =
    normalizeStatusPortalToApp(parsed.statusPortal, existing.status) ||
    (nextDataPronto && normalizeStatusPortalToApp('Pronto', existing.status)) ||
    existing.status;
  if (nextStatus !== existing.status) {
    changes.push(`Status: ${existing.status} → ${nextStatus}`);
  }

  let nextLocalizacao = prevDet.localizacao || 'PROTOCOLO';
  if (nextDataEntregue && isMutableLocationForPronto(nextLocalizacao)) {
    nextLocalizacao = 'ENTREGUE NET';
  } else if (
    (nextDataPronto || /pronto/i.test(parsed.statusPortal)) &&
    isMutableLocationForPronto(nextLocalizacao)
  ) {
    nextLocalizacao = 'PRONTO';
  }
  if (nextLocalizacao !== (prevDet.localizacao || 'PROTOCOLO')) {
    changes.push(`Localização: ${nextLocalizacao}`);
  }

  const nextDetalhesSST = {
    ...prevDet,
    codigo: parsed.codigo || prevDet.codigo || '',
    ...(nextEntradaSST && nextEntradaSST !== '-' ? { entradaSST: nextEntradaSST } : {}),
    ...(nextEntradaSST && nextEntradaSST !== '-' && !prevDet.entradaOBM ? { entradaOBM: nextEntradaSST } : {}),
    ...(nextEnvioDivisao ? { envioDirDivisao: nextEnvioDivisao } : {}),
    ...(nextDataAoDiretor ? { dataAoDiretor: nextDataAoDiretor } : {}),
    ...(nextAoDiretor ? { aoDiretor: nextAoDiretor } : {}),
    ...(nextDataPronto ? { dataPronto: nextDataPronto } : {}),
    ...(nextDataEntregue ? { dataEntregue: nextDataEntregue } : {}),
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
    ultimaSincronizacao: nowISO,
  };

  if (parsed.daem && parsed.daem !== prevDgst.daem) {
    changes.push(`DAEM ${parsed.daem}`);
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
    dataExpedicao: existing.dataExpedicao || nextEntradaISO,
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
    (parsed.dataProntoBR ? 'PRONTO' : 'EM ANÁLISE');

  const localizacaoFinal = parsed.dataEntregaBR
    ? 'ENTREGUE NET'
    : parsed.dataProntoBR || statusFinal === 'PRONTO'
    ? 'PRONTO'
    : 'PROTOCOLO';

  const detalhesSST = {
    codigo: codigoFinal,
    entradaSST: entradaBR,
    entradaOBM: entradaBR,
    ...(parsed.envioDirDivisaoBR ? { envioDirDivisao: parsed.envioDirDivisaoBR } : {}),
    ...(parsed.dataAoDiretorBR ? { dataAoDiretor: parsed.dataAoDiretorBR } : {}),
    ...(parsed.aoDiretorLabel ? { aoDiretor: parsed.aoDiretorLabel } : {}),
    ...(parsed.dataProntoBR ? { dataPronto: parsed.dataProntoBR } : {}),
    ...(parsed.dataEntregaBR ? { dataEntregue: parsed.dataEntregaBR, situacaoDocGerado: 'ENTREGUE' } : {}),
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
    blocosRecebidos: parsed.blocosDetectados,
    ultimaSincronizacao: nowISO,
  };

  const docId = `dgst_${anoFinal}_${numeroFinal || Date.now()}`;
  const reqNome = parsed.nomeEmpresarial || 'Requerente DGST';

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
 * Gera o script Tampermonkey v16.0 pronto para uso no DGST com envio direto
 * em segundo plano via GM_xmlhttpRequest e backup na área de transferência.
 */
export function generateTampermonkeyUserscript(appBaseUrl: string): string {
  const cleanUrl = (appBaseUrl || '').replace(/\/+$/, '');
  return `// ==UserScript==
// @name         Extrator DGST CBMERJ - Integração SST 10º GBM
// @namespace    http://tampermonkey.net/
// @version      16.0
// @description  Extrai dados do processo, Histórico dos Pareceres e Detalhe do DAEM e envia diretamente em segundo plano ao app SST 10º GBM
// @author       SST 10º GBM
// @match        *://*.cbmerj.rj.gov.br/*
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
            .replace(/[\\r\\n\\t]+/g, ' ')
            .replace(/\\s+/g, ' ')
            .trim();
    }

    function obterValorElemento(el) {
        if (!el) return '';
        const campoInterno = el.matches('input, textarea, select')
            ? el
            : el.querySelector('input, textarea, select');

        if (campoInterno) {
            if (campoInterno.tagName === 'SELECT') {
                const opt = campoInterno.options[campoInterno.selectedIndex];
                return limparTexto(opt ? (opt.text || opt.value) : campoInterno.value);
            }
            return limparTexto(campoInterno.value);
        }

        return limparTexto(el.innerText);
    }

    function ehContenedorGigante(el, texto) {
        if (!el || texto.length > 260) return true;
        if (el.querySelector('tr, .z-row')) return true;
        return false;
    }

    function detectarProcessoNaTela() {
        const candidatos = Array.from(
            document.querySelectorAll('.z-caption-content, .z-window-header, .z-label, h1, h2, h3, td, .z-cell')
        );
        for (const el of candidatos) {
            const txt = limparTexto(el.innerText);
            if (!txt || txt.length > 180) continue;
            const m = txt.match(/E-?27\\/\\d{1,7}\\/\\d{3,6}\\/\\d{4}/i);
            if (m) return m[0].toUpperCase();
        }
        return '';
    }

    function extrairHistoricoPareceres() {
        const historico = [];
        const linhas = document.querySelectorAll('.z-row, tr');

        linhas.forEach((linha) => {
            const celulas = Array.from(linha.children).filter((el) =>
                el.matches('td, .z-cell, .z-row-inner')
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
                    historico.push({
                        data,
                        usuario,
                        analista,
                        vistoriante,
                        enviado_para: enviadoPara,
                    });
                }
            }
        });

        return historico;
    }

    function extrairDetalheDaem() {
        const janelas = Array.from(document.querySelectorAll('.z-window, [class*="z-window"]'));
        const modalDaem = janelas.find((win) => {
            const rect = win.getBoundingClientRect();
            const visivel = rect.width > 0 && rect.height > 0 && getComputedStyle(win).display !== 'none';
            const textoJanela = limparTexto(win.innerText).toLowerCase();
            return visivel && textoJanela.includes('detalhe do daem');
        });

        if (!modalDaem) return null;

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

        return Object.keys(dadosDaem).length > 0 ? dadosDaem : null;
    }

    function extrairDados() {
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

        const linhas = document.querySelectorAll('.z-row, tr');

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

        const historicoPareceres = extrairHistoricoPareceres();
        if (historicoPareceres.length > 0) {
            dadosFormulario.historico_pareceres = historicoPareceres;
        }

        const detalheDaem = extrairDetalheDaem();
        if (detalheDaem) {
            dadosFormulario.detalhe_daem = detalheDaem;
        }

        if (!dadosFormulario['Número do Processo']) {
            const procDetectado = detectarProcessoNaTela();
            if (procDetectado) {
                dadosFormulario.numero_processo_detectado = procDetectado;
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

        GM_xmlhttpRequest({
            method: 'POST',
            url: SST_APP_URL + '/api/dgst/ingest',
            headers: {
                'Content-Type': 'application/json',
                'X-DGST-Source': 'tampermonkey-v16',
            },
            data: JSON.stringify({
                source: 'tampermonkey-v16',
                payload: dados,
            }),
            timeout: 12000,
            onload: function (resp) {
                btn.disabled = false;
                try {
                    const resJson = JSON.parse(resp.responseText || '{}');
                    if (resp.status >= 200 && resp.status < 300 && resJson.success) {
                        const labelProc =
                            resJson.numero && resJson.ano
                                ? resJson.numero + '/' + resJson.ano
                                : resJson.daem
                                ? 'DAEM ' + resJson.daem
                                : 'Dados';
                        btn.style.backgroundColor = '#15803d';
                        btn.innerText = '✅ Enviado (' + labelProc + ')';
                        setTimeout(() => {
                            btn.style.backgroundColor = '#b91c1c';
                            btn.innerText = '📤 Enviar para SST App';
                        }, 2800);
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
        if (document.getElementById('btn-forçado-dgst')) return;
        if (!document.body) return;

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

        btn.onclick = () => {
            const dados = extrairDados();
            if (Object.keys(dados).length === 0) {
                btn.style.backgroundColor = '#d97706';
                btn.innerText = '⚠️ Nada detectado nesta tela';
                setTimeout(() => {
                    btn.style.backgroundColor = '#b91c1c';
                    btn.innerText = '📤 Enviar para SST App';
                }, 2500);
                return;
            }
            enviarParaAppSST(dados, btn);
        };

        document.body.appendChild(btn);
    }

    setInterval(injetarBotao, 1000);
})();
`;
}
