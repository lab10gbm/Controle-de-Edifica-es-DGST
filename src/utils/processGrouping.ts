import { BuildingNotification } from '../types';
import { calcularPrazoProcesso } from './helpers';

export type ClassificationGranularity = 'divisao' | 'grupo' | 'texto_exato';

export interface CoscipGroupInfo {
  letter: string;
  label: string;
  shortLabel: string;
}

export const COSCIP_GROUPS: Record<string, CoscipGroupInfo> = {
  A: { letter: 'A', label: 'Grupo A — Residencial', shortLabel: 'Residencial' },
  B: { letter: 'B', label: 'Grupo B — Serviços de Hospedagem', shortLabel: 'Hospedagem' },
  C: { letter: 'C', label: 'Grupo C — Comercial', shortLabel: 'Comercial' },
  D: { letter: 'D', label: 'Grupo D — Serviços Profissionais e Técnicos', shortLabel: 'Serviços Prof.' },
  E: { letter: 'E', label: 'Grupo E — Educacional e Cultura Física', shortLabel: 'Educacional' },
  F: { letter: 'F', label: 'Grupo F — Local de Reunião de Público', shortLabel: 'Reunião de Público' },
  G: { letter: 'G', label: 'Grupo G — Serviços Automotivos e Assemelhados', shortLabel: 'Automotivo' },
  H: { letter: 'H', label: 'Grupo H — Serviços de Saúde e Institucional', shortLabel: 'Saúde / Instit.' },
  I: { letter: 'I', label: 'Grupo I — Industrial', shortLabel: 'Industrial' },
  J: { letter: 'J', label: 'Grupo J — Depósito', shortLabel: 'Depósito' },
  L: { letter: 'L', label: 'Grupo L — Explosivos', shortLabel: 'Explosivos' },
  M: { letter: 'M', label: 'Grupo M — Especial', shortLabel: 'Especial' },
};

/**
 * Sugestões de apoio para autocomplete e enriquecimento quando o registro contém apenas o código (ex: "F-7").
 * Sempre preserva o texto literal vindo do DGST ou do operador quando disponível.
 */
export const COSCIP_DIVISION_SUGGESTIONS: Array<{ code: string; desc: string }> = [
  { code: 'A-1', desc: 'Habitação unifamiliar' },
  { code: 'A-2', desc: 'Habitação multifamiliar' },
  { code: 'A-3', desc: 'Habitação coletiva' },
  { code: 'A-4', desc: 'Condomínio / residencial privativo' },
  { code: 'A-5', desc: 'Agrupamento residencial privativo multifamiliar' },
  { code: 'B-1', desc: 'Hotel e assemelhado' },
  { code: 'B-2', desc: 'Hotel residencial / pousada / apart-hotel' },
  { code: 'C-1', desc: 'Comércio com baixa carga de incêndio' },
  { code: 'C-2', desc: 'Comércio com média e alta carga de incêndio' },
  { code: 'C-3', desc: 'Shopping center / centro comercial' },
  { code: 'D-1', desc: 'Local para prestação de serviço profissional ou condução de negócios' },
  { code: 'D-2', desc: 'Agência bancária' },
  { code: 'D-3', desc: 'Serviço de reparação (exceto G e I)' },
  { code: 'D-4', desc: 'Laboratório' },
  { code: 'E-1', desc: 'Escola em geral' },
  { code: 'E-2', desc: 'Escola especial' },
  { code: 'E-3', desc: 'Espaço para cultura física' },
  { code: 'E-4', desc: 'Centro de treinamento profissional' },
  { code: 'E-5', desc: 'Pré-escola / creche' },
  { code: 'E-6', desc: 'Escola para portadores de deficiências' },
  { code: 'F-1', desc: 'Local onde há objeto de valor inestimável (museu, biblioteca)' },
  { code: 'F-2', desc: 'Local religioso e velório' },
  { code: 'F-3', desc: 'Centro esportivo e de exibição' },
  { code: 'F-4', desc: 'Estação e terminal de passageiro' },
  { code: 'F-5', desc: 'Arte cênica e auditório' },
  { code: 'F-6', desc: 'Clube social e diversão' },
  { code: 'F-7', desc: 'Construção provisória / parque de diversão / evento temporário' },
  { code: 'F-8', desc: 'Local para refeição (restaurante, bar, lanchonete)' },
  { code: 'F-9', desc: 'Recreação pública' },
  { code: 'F-10', desc: 'Exposição de objetos ou animais' },
  { code: 'F-11', desc: 'Boate, danceteria, casa noturna e assemelhados' },
  { code: 'G-1', desc: 'Garagem sem acesso de público e sem abastecimento' },
  { code: 'G-2', desc: 'Garagem com acesso de público e sem abastecimento' },
  { code: 'G-3', desc: 'Local dotado de abastecimento de combustível' },
  { code: 'G-4', desc: 'Serviço de conservação, manutenção e reparos automotivos' },
  { code: 'G-5', desc: 'Hangar' },
  { code: 'H-1', desc: 'Hospital veterinário e assemelhados' },
  { code: 'H-2', desc: 'Local com restrição de mobilidade / asilo / creche' },
  { code: 'H-3', desc: 'Hospital e assemelhados' },
  { code: 'H-4', desc: 'Repartição pública / edificação das forças armadas e policiais' },
  { code: 'H-5', desc: 'Local com restrição de liberdade' },
  { code: 'H-6', desc: 'Clínica e consultório médico/odontológico sem internação' },
  { code: 'I-1', desc: 'Indústria com carga de incêndio até 300 MJ/m²' },
  { code: 'I-2', desc: 'Indústria com carga de incêndio entre 300 e 1.200 MJ/m²' },
  { code: 'I-3', desc: 'Indústria com carga de incêndio superior a 1.200 MJ/m²' },
  { code: 'J-1', desc: 'Depósito de material incombustível' },
  { code: 'J-2', desc: 'Depósito com baixa carga de incêndio' },
  { code: 'J-3', desc: 'Depósito com média carga de incêndio' },
  { code: 'J-4', desc: 'Depósito com alta carga de incêndio' },
  { code: 'L-1', desc: 'Comércio de explosivos' },
  { code: 'L-2', desc: 'Indústria de explosivos' },
  { code: 'L-3', desc: 'Depósito de explosivos' },
  { code: 'M-1', desc: 'Túnel' },
  { code: 'M-2', desc: 'Líquido ou gás inflamável ou combustível' },
  { code: 'M-3', desc: 'Central de comunicação e energia' },
  { code: 'M-4', desc: 'Propriedade em transformação (canteiro de obras)' },
  { code: 'M-5', desc: 'Silo' },
  { code: 'M-6', desc: 'Terra selvagem / área florestal' },
  { code: 'M-7', desc: 'Pátio de contêineres' },
];

const DIVISION_DESC_MAP = new Map<string, string>(
  COSCIP_DIVISION_SUGGESTIONS.map((item) => [item.code, item.desc])
);

const UNCLASSIFIED_KEY = '__NAO_CLASSIFICADO__';
const UNCLASSIFIED_LABEL = 'Não Classificado';

export const UNCLASSIFIED_CLASSIFICATION_KEY = UNCLASSIFIED_KEY;

function foldUpper(str?: string | null): string {
  return (str || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function cleanRawLabel(raw?: string | null): string {
  const s = (raw || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s === '-' || s === '- - - -' || s.toUpperCase() === 'N/A') return '';
  return s;
}

const CANONICAL_TIPO_MAP: Record<string, string> = {
  'MODIFICACAO ITEM DE LE': 'Modificação Item de LE',
  'MODIFICACAO DE PROJETO': 'Modificação Item de LE',
  'CERTIFICADO DE APROVACAO': 'Certificado de Aprovação',
  'LAUDO DE EXIGENCIAS': 'Laudo de Exigências',
  'LAUDO DE EXIGENCIA': 'Laudo de Exigências',
  'ANALISE DE PROJETO': 'Laudo de Exigências',
  'ANALISE DE PROJETO (LAUDO DE EXIGENCIAS)': 'Laudo de Exigências',
  'AUTORIZACAO DE EVENTO': 'Autorização de Evento',
  'CERTIFICADO DE DESPACHO': 'Certificado de Despacho',
  'EMPRESTIMO DE PLANTA': 'Empréstimo de Planta',
  'ACRESCIMO DE AREA': 'Acréscimo de Área',
  'PRORROGACAO DE PRAZO': 'Prorrogação de Prazo',
  'BAIXA DE NOTIFICACAO': 'Baixa de Notificação',
};

export function normalizeTipoProcessoInfo(item: BuildingNotification): {
  key: string;
  label: string;
} {
  const raw = cleanRawLabel(item.tipoProcesso || item.tipoDocumento || '');
  if (!raw) {
    return { key: '__TIPO_NAO_INFORMADO__', label: 'Não Informado' };
  }
  const folded = foldUpper(raw);
  if (CANONICAL_TIPO_MAP[folded]) {
    const label = CANONICAL_TIPO_MAP[folded];
    return { key: foldUpper(label), label };
  }
  if (folded.includes('MODIFICACAO') && (folded.includes('LE') || folded.includes('PROJETO'))) {
    return { key: 'MODIFICACAO ITEM DE LE', label: 'Modificação Item de LE' };
  }
  if (folded.includes('CERTIFICADO DE APROVACAO')) {
    return { key: 'CERTIFICADO DE APROVACAO', label: 'Certificado de Aprovação' };
  }
  if (folded.includes('LAUDO DE EXIGENCIA')) {
    return { key: 'LAUDO DE EXIGENCIAS', label: 'Laudo de Exigências' };
  }
  if (folded.includes('AUTORIZACAO') && folded.includes('EVENTO')) {
    return { key: 'AUTORIZACAO DE EVENTO', label: 'Autorização de Evento' };
  }
  if (folded.includes('CERTIFICADO DE DESPACHO')) {
    return { key: 'CERTIFICADO DE DESPACHO', label: 'Certificado de Despacho' };
  }
  return { key: folded, label: raw };
}

/**
 * Extrai códigos COSCIP normalizados (ex: F-7, F-11, G-3, A-1..A-5) de um texto livre.
 * Suporta formatos: "F-7", "F7", "f 7", "A-1 a A-5", "A1-A5", "F-7 PARQUE DE DIVERSÃO", etc.
 */
export function extractCoscipCodesFromText(rawText?: string | null): string[] {
  const clean = cleanRawLabel(rawText);
  if (!clean) return [];

  const text = foldUpper(clean);
  const found: string[] = [];
  const seen = new Set<string>();

  const pushCode = (letter: string, num: number) => {
    if (!COSCIP_GROUPS[letter] || num < 1 || num > 19) return;
    const code = `${letter}-${num}`;
    if (!seen.has(code)) {
      seen.add(code);
      found.push(code);
    }
  };

  // Detecta faixas explícitas como "A-1 a A-5", "A1 - A5", "A1-A5", "A-1 ATÉ A-5"
  const rangeRegex = /\b([A-M])\s*-?\s*(\d{1,2})\s*(?:A|ATE|ATÉ|-|–|\/)\s*\1?\s*-?\s*(\d{1,2})\b/gi;
  let rangeMatch: RegExpExecArray | null;
  while ((rangeMatch = rangeRegex.exec(text)) !== null) {
    const letter = rangeMatch[1].toUpperCase();
    const start = parseInt(rangeMatch[2], 10);
    const end = parseInt(rangeMatch[3], 10);
    if (
      COSCIP_GROUPS[letter] &&
      start >= 1 &&
      end >= start &&
      end <= 15 &&
      end - start <= 10
    ) {
      // Confirma que é realmente uma faixa COSCIP (ex: "A-1 a A-5" ou "A1-A5")
      const fullSnippet = rangeMatch[0];
      const looksLikeCoscipRange =
        fullSnippet.includes(letter) &&
        (/\s+(?:A|ATE)\s+/i.test(fullSnippet) || new RegExp(`${letter}\\s*-?\\s*\\d+\\s*[-–]\\s*${letter}`, 'i').test(fullSnippet));
      if (looksLikeCoscipRange) {
        for (let n = start; n <= end; n += 1) {
          pushCode(letter, n);
        }
      }
    }
  }

  // Detecta ocorrências individuais como "F-7", "F11", "G-3", "A-2", evitando confundir com "E-27" ou "M2" ou "H24"
  const singleRegex = /(?:^|[^A-Z0-9])([A-M])\s*-?\s*(\d{1,2})(?=$|[^A-Z0-9])/gi;
  let m: RegExpExecArray | null;
  while ((m = singleRegex.exec(text)) !== null) {
    const letter = m[1].toUpperCase();
    const num = parseInt(m[2], 10);
    if (!COSCIP_GROUPS[letter]) continue;
    // Evita falsos positivos comuns como "E-27" (já filtrado por <=19), "M2" (área), "A4" (papel), "C1" isolado em CNPJ/datas
    const rawMatch = m[0].trim();
    if (letter === 'M' && !rawMatch.includes('-') && num === 2) continue;
    if (letter === 'A' && !rawMatch.includes('-') && num === 4 && /\bPAPEL\b|\bFOLHA\b/.test(text)) continue;
    // Evita "D-15" / "D-30" (prazos em dias)
    if (num > 15) continue;
    if (letter === 'D' && num > 6) continue;
    if (letter === 'A' && num > 6) continue;
    if (letter === 'B' && num > 4) continue;
    if (letter === 'C' && num > 5) continue;
    if (letter === 'E' && num > 8) continue;
    if (letter === 'G' && num > 6) continue;
    if (letter === 'H' && num > 8) continue;
    if (letter === 'I' && num > 4) continue;
    if (letter === 'J' && num > 5) continue;
    if (letter === 'L' && num > 4) continue;
    pushCode(letter, num);
  }

  return found;
}

export interface ResolvedClassification {
  hasClassification: boolean;
  source: 'manual' | 'finalidade' | 'receita' | 'none';
  raw: string;
  codes: string[];
  primaryCode: string;
  groupLetters: string[];
  primaryGroupLetter: string;
  primaryGroupLabel: string;
  shortBadge: string;
  displayLabel: string;
  exactKey: string;
  searchText: string;
}

export function resolveProcessClassification(item: BuildingNotification): ResolvedClassification {
  const manual = cleanRawLabel(item.detalhesSST?.classificacaoSolicitacao);
  const finalidade = cleanRawLabel(item.dadosDgst?.finalidade || item.dgstResumo?.finalidade);
  const receita = cleanRawLabel(item.dadosDgst?.receita || item.dgstResumo?.receita);

  let source: ResolvedClassification['source'] = 'none';
  let raw = '';
  let codes: string[] = [];

  if (manual) {
    source = 'manual';
    raw = manual;
    codes = extractCoscipCodesFromText(manual);
  } else if (finalidade) {
    source = 'finalidade';
    raw = finalidade;
    codes = extractCoscipCodesFromText(finalidade);
  } else if (receita) {
    // Só utiliza Receita se realmente contiver código COSCIP explícito (ex: F-7, G-3, A-2)
    const receitaCodes = extractCoscipCodesFromText(receita);
    if (receitaCodes.length > 0) {
      source = 'receita';
      raw = receita;
      codes = receitaCodes;
    }
  }

  if (!raw) {
    return {
      hasClassification: false,
      source: 'none',
      raw: '',
      codes: [],
      primaryCode: '',
      groupLetters: [],
      primaryGroupLetter: '',
      primaryGroupLabel: UNCLASSIFIED_LABEL,
      shortBadge: '',
      displayLabel: UNCLASSIFIED_LABEL,
      exactKey: UNCLASSIFIED_KEY,
      searchText: 'nao classificado sem classificacao sem finalidade',
    };
  }

  const primaryCode = codes[0] || '';
  const groupLetters = Array.from(new Set(codes.map((c) => c[0]).filter((l) => Boolean(COSCIP_GROUPS[l]))));
  const primaryGroupLetter = groupLetters[0] || '';
  const primaryGroupLabel = primaryGroupLetter
    ? COSCIP_GROUPS[primaryGroupLetter].label
    : 'Outras Classificações';

  // Quando a finalidade vem do Conexão COSCIP no formato "<Tipo do Processo> · C-1 - Comercial 1",
  // remove o prefixo redundante do tipo para não duplicar o nome nem o código.
  let effectiveRaw = raw;
  if (codes.length > 0 && raw.includes('·')) {
    const parts = raw.split('·').map((p) => p.trim()).filter(Boolean);
    const matchingPart = parts.find((p) => extractCoscipCodesFromText(p).length > 0);
    if (matchingPart) {
      effectiveRaw = matchingPart;
    }
  }

  // Monta rótulo legível preservando o vocabulário original
  let displayLabel = effectiveRaw;
  if (codes.length === 1) {
    const code = codes[0];
    const cleanWithoutCode = effectiveRaw
      .replace(new RegExp(`^\\s*${code[0]}\\s*-?\\s*${code.slice(2)}\\s*[-–—:·]*\\s*`, 'i'), '')
      .trim();
    if (cleanWithoutCode) {
      displayLabel = `${code} · ${cleanWithoutCode}`;
    } else {
      const hint = DIVISION_DESC_MAP.get(code);
      displayLabel = hint ? `${code} · ${hint}` : code;
    }
  }

  const shortBadge =
    codes.length === 0
      ? effectiveRaw.length > 22
        ? `${effectiveRaw.slice(0, 20)}…`
        : effectiveRaw
      : codes.length === 1
        ? codes[0]
        : `${codes[0]} +${codes.length - 1}`;

  const exactKey = foldUpper(raw);
  const searchParts = [
    raw,
    displayLabel,
    ...codes,
    ...codes.map((c) => c.replace('-', '')),
    ...codes.map((c) => DIVISION_DESC_MAP.get(c) || ''),
    ...groupLetters.map((l) => COSCIP_GROUPS[l]?.label || ''),
  ];

  return {
    hasClassification: true,
    source,
    raw,
    codes,
    primaryCode,
    groupLetters,
    primaryGroupLetter,
    primaryGroupLabel,
    shortBadge,
    displayLabel,
    exactKey,
    searchText: foldUpper(searchParts.join(' ')),
  };
}

export function getClassificationKeysForGranularity(
  cls: ResolvedClassification,
  granularity: ClassificationGranularity
): Array<{ key: string; label: string; badge: string; groupLabel: string; descriptions: string[] }> {
  if (!cls.hasClassification) {
    return [
      {
        key: UNCLASSIFIED_KEY,
        label: UNCLASSIFIED_LABEL,
        badge: 'S/C',
        groupLabel: UNCLASSIFIED_LABEL,
        descriptions: [],
      },
    ];
  }

  if (granularity === 'texto_exato') {
    return [
      {
        key: `exact:${cls.exactKey}`,
        label: cls.raw,
        badge: cls.shortBadge,
        groupLabel: cls.primaryGroupLabel,
        descriptions: [cls.raw],
      },
    ];
  }

  if (granularity === 'grupo') {
    if (cls.groupLetters.length === 0) {
      return [
        {
          key: `other:${cls.exactKey}`,
          label: cls.raw,
          badge: cls.shortBadge,
          groupLabel: 'Outras Classificações',
          descriptions: [cls.raw],
        },
      ];
    }
    return cls.groupLetters.map((letter) => ({
      key: `grp:${letter}`,
      label: COSCIP_GROUPS[letter].label,
      badge: `Grupo ${letter}`,
      groupLabel: COSCIP_GROUPS[letter].label,
      descriptions: [cls.raw],
    }));
  }

  // granularity === 'divisao'
  if (cls.codes.length === 0) {
    return [
      {
        key: `text:${cls.exactKey}`,
        label: cls.raw,
        badge: cls.shortBadge,
        groupLabel: 'Outras Classificações',
        descriptions: [cls.raw],
      },
    ];
  }

  return cls.codes.map((code) => {
    const descFromRaw = cls.codes.length === 1
      ? cls.raw.replace(new RegExp(`^\\s*${code[0]}\\s*-?\\s*${code.slice(2)}\\s*[-–—:·]*\\s*`, 'i'), '').trim()
      : cls.raw;
    const hint = DIVISION_DESC_MAP.get(code) || '';
    return {
      key: `code:${code}`,
      label: hint ? `${code} · ${hint}` : code,
      badge: code,
      groupLabel: COSCIP_GROUPS[code[0]]?.label || 'Outras Classificações',
      descriptions: descFromRaw ? [descFromRaw] : [],
    };
  });
}

export function matchesClassificationFilter(
  item: BuildingNotification,
  filterValue?: string
): boolean {
  const rawFilter = (filterValue || '').trim();
  if (!rawFilter) return true;

  const cls = resolveProcessClassification(item);
  if (rawFilter === UNCLASSIFIED_KEY) {
    return !cls.hasClassification;
  }

  if (rawFilter.startsWith('code:')) {
    const targetCode = rawFilter.slice(5).toUpperCase();
    return cls.codes.includes(targetCode);
  }
  if (rawFilter.startsWith('grp:')) {
    const targetLetter = rawFilter.slice(4).toUpperCase();
    return cls.groupLetters.includes(targetLetter);
  }
  if (rawFilter.startsWith('exact:')) {
    const target = foldUpper(rawFilter.slice(6));
    return cls.exactKey === target;
  }
  if (rawFilter.startsWith('text:') || rawFilter.startsWith('other:')) {
    const target = foldUpper(rawFilter.split(':').slice(1).join(':'));
    return cls.exactKey === target;
  }

  // Busca livre (ex: usuário digitou "f-7", "f7", "parque", "g3", "a2")
  const normQuery = foldUpper(rawFilter);
  const compactQuery = normQuery.replace(/[\s-]/g, '');
  if (!cls.hasClassification) return false;
  if (cls.searchText.includes(normQuery)) return true;
  if (cls.codes.some((c) => c.replace('-', '') === compactQuery || c === normQuery)) return true;
  return false;
}

export function matchesTipoProcessoFilter(
  item: BuildingNotification,
  filterValue?: string
): boolean {
  const rawFilter = (filterValue || '').trim();
  if (!rawFilter) return true;
  const info = normalizeTipoProcessoInfo(item);
  return info.key === foldUpper(rawFilter) || foldUpper(item.tipoProcesso) === foldUpper(rawFilter);
}

export interface GroupStatsSummary {
  total: number;
  emTramitacao: number;
  vencidos: number;
  alertaPrazo: number;
  noPrazo: number;
  prontos: number;
  arquivados: number;
}

const normalizeLoc = (loc?: string) => foldUpper(loc);
const isArchivedLoc = (loc?: string) => {
  const v = normalizeLoc(loc);
  return [
    'INTERNET',
    'ENTREGUE NET',
    'PASTA INTERNET',
    'PRANCHETA',
    'CX AUTORIZACOES',
    'CX DE AUTORIZACOES',
    'CAIXA AUTORIZACOES',
    'CAIXA DE AUTORIZACOES',
  ].includes(v);
};
const isProntoLoc = (loc?: string) => normalizeLoc(loc) === 'PRONTO';

export function computeGroupStats(records: BuildingNotification[]): GroupStatsSummary {
  let emTramitacao = 0;
  let vencidos = 0;
  let alertaPrazo = 0;
  let noPrazo = 0;
  let prontos = 0;
  let arquivados = 0;

  for (const item of records) {
    const loc = item.detalhesSST?.localizacao;
    if (isArchivedLoc(loc)) {
      arquivados += 1;
    } else if (isProntoLoc(loc)) {
      prontos += 1;
    } else {
      emTramitacao += 1;
      const prazo = calcularPrazoProcesso(item);
      if (!prazo.hasDataPronto && !prazo.isConcluido) {
        if (prazo.isVencido) vencidos += 1;
        else if (prazo.diasRestantes !== null && prazo.diasRestantes <= 5) alertaPrazo += 1;
        else noPrazo += 1;
      }
    }
  }

  return {
    total: records.length,
    emTramitacao,
    vencidos,
    alertaPrazo,
    noPrazo,
    prontos,
    arquivados,
  };
}

export interface ProcessGroupBucket {
  key: string;
  label: string;
  badge: string;
  groupLabel?: string;
  rawTerms: string[];
  records: BuildingNotification[];
  stats: GroupStatsSummary;
  subGroups?: ProcessGroupBucket[];
}

export function buildTipoGroups(records: BuildingNotification[]): ProcessGroupBucket[] {
  const map = new Map<string, { label: string; records: BuildingNotification[] }>();

  for (const item of records) {
    const info = normalizeTipoProcessoInfo(item);
    let bucket = map.get(info.key);
    if (!bucket) {
      bucket = { label: info.label, records: [] };
      map.set(info.key, bucket);
    }
    bucket.records.push(item);
  }

  return Array.from(map.entries())
    .map(([key, bucket]) => ({
      key,
      label: bucket.label,
      badge: bucket.label.slice(0, 3).toUpperCase(),
      rawTerms: [bucket.label],
      records: bucket.records,
      stats: computeGroupStats(bucket.records),
    }))
    .sort((a, b) => {
      if (b.stats.total !== a.stats.total) return b.stats.total - a.stats.total;
      return a.label.localeCompare(b.label, 'pt-BR');
    });
}

export function buildClassificacaoGroups(
  records: BuildingNotification[],
  granularity: ClassificationGranularity
): ProcessGroupBucket[] {
  const map = new Map<
    string,
    {
      label: string;
      badge: string;
      groupLabel: string;
      rawTerms: Set<string>;
      recordIds: Set<string>;
      records: BuildingNotification[];
    }
  >();

  for (const item of records) {
    const cls = resolveProcessClassification(item);
    const keys = getClassificationKeysForGranularity(cls, granularity);
    for (const k of keys) {
      let bucket = map.get(k.key);
      if (!bucket) {
        bucket = {
          label: k.label,
          badge: k.badge,
          groupLabel: k.groupLabel,
          rawTerms: new Set(),
          recordIds: new Set(),
          records: [],
        };
        map.set(k.key, bucket);
      }
      if (!bucket.recordIds.has(item.id)) {
        bucket.recordIds.add(item.id);
        bucket.records.push(item);
      }
      for (const d of k.descriptions) {
        if (d) bucket.rawTerms.add(d);
      }
    }
  }

  return Array.from(map.entries())
    .map(([key, bucket]) => ({
      key,
      label: bucket.label,
      badge: bucket.badge,
      groupLabel: bucket.groupLabel,
      rawTerms: Array.from(bucket.rawTerms).sort((a, b) => a.localeCompare(b, 'pt-BR')),
      records: bucket.records,
      stats: computeGroupStats(bucket.records),
    }))
    .sort((a, b) => {
      // Mantém "Não Classificado" sempre por último
      if (a.key === UNCLASSIFIED_KEY && b.key !== UNCLASSIFIED_KEY) return 1;
      if (b.key === UNCLASSIFIED_KEY && a.key !== UNCLASSIFIED_KEY) return -1;
      if (b.stats.total !== a.stats.total) return b.stats.total - a.stats.total;
      return a.badge.localeCompare(b.badge, 'pt-BR', { numeric: true });
    });
}

export interface CumulativeMatrixResult {
  tipos: ProcessGroupBucket[];
  classificacoes: ProcessGroupBucket[];
  cells: Map<string, BuildingNotification[]>; // key: `${tipoKey}||${clsKey}`
  tipoToClassificacoes: ProcessGroupBucket[];
  classificacaoToTipos: ProcessGroupBucket[];
  totalClassifiedRecords: number;
  totalUnclassifiedRecords: number;
}

export function buildCumulativeMatrix(
  records: BuildingNotification[],
  granularity: ClassificationGranularity
): CumulativeMatrixResult {
  const tipos = buildTipoGroups(records);
  const classificacoes = buildClassificacaoGroups(records, granularity);
  const cells = new Map<string, BuildingNotification[]>();
  const cellIds = new Map<string, Set<string>>();

  let totalClassifiedRecords = 0;
  let totalUnclassifiedRecords = 0;

  for (const item of records) {
    const tipo = normalizeTipoProcessoInfo(item);
    const cls = resolveProcessClassification(item);
    if (cls.hasClassification) totalClassifiedRecords += 1;
    else totalUnclassifiedRecords += 1;

    const clsKeys = getClassificationKeysForGranularity(cls, granularity);
    for (const ck of clsKeys) {
      const cellKey = `${tipo.key}||${ck.key}`;
      let list = cells.get(cellKey);
      let idSet = cellIds.get(cellKey);
      if (!list || !idSet) {
        list = [];
        idSet = new Set();
        cells.set(cellKey, list);
        cellIds.set(cellKey, idSet);
      }
      if (!idSet.has(item.id)) {
        idSet.add(item.id);
        list.push(item);
      }
    }
  }

  const tipoToClassificacoes: ProcessGroupBucket[] = tipos.map((t) => {
    const subGroups = buildClassificacaoGroups(t.records, granularity);
    return {
      ...t,
      subGroups,
    };
  });

  const classificacaoToTipos: ProcessGroupBucket[] = classificacoes.map((c) => {
    const subGroups = buildTipoGroups(c.records);
    return {
      ...c,
      subGroups,
    };
  });

  return {
    tipos,
    classificacoes,
    cells,
    tipoToClassificacoes,
    classificacaoToTipos,
    totalClassifiedRecords,
    totalUnclassifiedRecords,
  };
}

export interface ClassificationFilterOption {
  value: string;
  label: string;
  badge: string;
  count: number;
  group: 'grupo' | 'divisao' | 'texto' | 'sem';
}

export function buildAvailableClassificationOptions(
  records: BuildingNotification[]
): {
  tipoOptions: Array<{ value: string; label: string; count: number }>;
  classificacaoOptions: ClassificationFilterOption[];
  vocabularySuggestions: string[];
} {
  const tipoGroups = buildTipoGroups(records);
  const tipoOptions = tipoGroups.map((g) => ({
    value: g.key,
    label: g.label,
    count: g.stats.total,
  }));

  const grpBuckets = buildClassificacaoGroups(records, 'grupo').filter(
    (g) => g.key !== UNCLASSIFIED_KEY && g.key.startsWith('grp:')
  );
  const divBuckets = buildClassificacaoGroups(records, 'divisao');

  const options: ClassificationFilterOption[] = [];

  for (const g of grpBuckets) {
    options.push({
      value: g.key,
      label: `${g.label} (${g.stats.total})`,
      badge: g.badge,
      count: g.stats.total,
      group: 'grupo',
    });
  }

  for (const d of divBuckets) {
    if (d.key === UNCLASSIFIED_KEY) {
      options.push({
        value: d.key,
        label: `Não Classificado (${d.stats.total})`,
        badge: 'S/C',
        count: d.stats.total,
        group: 'sem',
      });
    } else {
      options.push({
        value: d.key,
        label: `${d.label} (${d.stats.total})`,
        badge: d.badge,
        count: d.stats.total,
        group: d.key.startsWith('code:') ? 'divisao' : 'texto',
      });
    }
  }

  // Vocabulário único para autocomplete no RecordModal
  const vocabSet = new Set<string>();
  for (const item of records) {
    const cls = resolveProcessClassification(item);
    if (cls.raw) vocabSet.add(cls.raw);
  }
  for (const s of COSCIP_DIVISION_SUGGESTIONS) {
    vocabSet.add(`${s.code} - ${s.desc}`);
  }

  return {
    tipoOptions,
    classificacaoOptions: options,
    vocabularySuggestions: Array.from(vocabSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
  };
}

export function exportGroupedSummaryCSV(
  mode: 'tipo' | 'classificacao' | 'cumulado',
  granularity: ClassificationGranularity,
  records: BuildingNotification[]
): void {
  const rows: string[] = [];

  if (mode === 'tipo') {
    rows.push(['TIPO', 'TOTAL', 'EM TRAMITAÇÃO', 'VENCIDOS', 'ATÉ 5 DIAS', 'NO PRAZO', 'PRONTOS', 'ARQUIVADOS'].join(';'));
    for (const g of buildTipoGroups(records)) {
      rows.push(
        [
          `"${g.label.replace(/"/g, '""')}"`,
          g.stats.total,
          g.stats.emTramitacao,
          g.stats.vencidos,
          g.stats.alertaPrazo,
          g.stats.noPrazo,
          g.stats.prontos,
          g.stats.arquivados,
        ].join(';')
      );
    }
  } else if (mode === 'classificacao') {
    rows.push(['CÓDIGO/GRUPO', 'CLASSIFICAÇÃO', 'VOCABULÁRIO ENCONTRADO', 'TOTAL', 'EM TRAMITAÇÃO', 'VENCIDOS', 'ATÉ 5 DIAS', 'NO PRAZO', 'PRONTOS', 'ARQUIVADOS'].join(';'));
    for (const g of buildClassificacaoGroups(records, granularity)) {
      rows.push(
        [
          `"${g.badge.replace(/"/g, '""')}"`,
          `"${g.label.replace(/"/g, '""')}"`,
          `"${g.rawTerms.slice(0, 5).join(' | ').replace(/"/g, '""')}"`,
          g.stats.total,
          g.stats.emTramitacao,
          g.stats.vencidos,
          g.stats.alertaPrazo,
          g.stats.noPrazo,
          g.stats.prontos,
          g.stats.arquivados,
        ].join(';')
      );
    }
  } else {
    const matrix = buildCumulativeMatrix(records, granularity);
    rows.push(['TIPO', 'CÓDIGO/GRUPO', 'CLASSIFICAÇÃO', 'TOTAL', 'EM TRAMITAÇÃO', 'VENCIDOS', 'NO PRAZO'].join(';'));
    for (const tipo of matrix.tipoToClassificacoes) {
      for (const sub of tipo.subGroups || []) {
        rows.push(
          [
            `"${tipo.label.replace(/"/g, '""')}"`,
            `"${sub.badge.replace(/"/g, '""')}"`,
            `"${sub.label.replace(/"/g, '""')}"`,
            sub.stats.total,
            sub.stats.emTramitacao,
            sub.stats.vencidos,
            sub.stats.noPrazo,
          ].join(';')
        );
      }
    }
  }

  const bom = '\uFEFF';
  const blob = new Blob([bom + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `agrupamento-${mode}-${granularity}-cbmerj.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
