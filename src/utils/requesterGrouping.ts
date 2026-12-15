import { BuildingNotification } from '../types';
import {
  calcularPrazoProcesso,
  formatCpfCnpj,
  resolveProcessStatusDisplay,
} from './helpers';
import { getRecordYearAndNumber } from './processLinks';

export interface RequesterDocCounts {
  le: number;
  ca: number;
  caa: number;
  di: number;
  cd: number;
  outros: number;
  total: number;
}

export interface RequesterGroupStats {
  total: number;
  emTramitacao: number;
  prontos: number;
  arquivados: number;
  vencidos: number;
  alertaPrazo: number;
  noPrazo: number;
  deferidos: number;
  indeferidos: number;
  emAnalise: number;
  docsGerados: RequesterDocCounts;
}

export interface RequesterAddressSummary {
  label: string;
  municipio: string;
  count: number;
}

export interface RequesterContactSummary {
  telefones: string[];
  emails: string[];
  responsaveis: string[];
  sindicos: string[];
  credenciados: string[];
}

export interface RequesterGroup {
  key: string;
  docDigits: string;
  docType: 'CNPJ' | 'CPF' | 'DOC' | 'NONE';
  docFormatted: string;
  cnpjRoot: string;
  displayName: string;
  aliasNames: string[];
  edificacoes: string[];
  municipios: string[];
  tiposProcesso: Array<{ tipo: string; count: number }>;
  years: string[];
  yearCounts: Record<string, number>;
  records: BuildingNotification[];
  stats: RequesterGroupStats;
  addresses: RequesterAddressSummary[];
  contacts: RequesterContactSummary;
  latestDateISO: string;
  daems: string[];
}

const normalizeLocalizacao = (loc?: string) =>
  (loc || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ');

const isInternetLocation = (loc?: string) => {
  const val = normalizeLocalizacao(loc);
  return (
    val === 'INTERNET' ||
    val === 'ENTREGUE NET' ||
    val === 'PASTA INTERNET' ||
    val === 'PRANCHETA'
  );
};

const isCxAutorizacoesLocation = (loc?: string) => {
  const val = normalizeLocalizacao(loc);
  return (
    val === 'CX AUTORIZACOES' ||
    val === 'CX DE AUTORIZACOES' ||
    val === 'CAIXA AUTORIZACOES' ||
    val === 'CAIXA DE AUTORIZACOES'
  );
};

const isNaturalArchiveLocation = (loc?: string) =>
  isInternetLocation(loc) || isCxAutorizacoesLocation(loc);

const isProntoLocation = (loc?: string) => normalizeLocalizacao(loc) === 'PRONTO';

export function normalizeRequesterName(raw?: string | null): string {
  return (raw || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[.,;:/\\|()[\]{}'"`-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractRequesterDocument(item: BuildingNotification): {
  digits: string;
  docType: 'CNPJ' | 'CPF' | 'DOC' | 'NONE';
  formatted: string;
  cnpjRoot: string;
} {
  const candidates = [item.requerenteCpfCnpj, item.proprietario?.cpfOuCnpj];
  for (const raw of candidates) {
    if (!raw || raw === '-' || raw === '- - - -') continue;
    let digits = String(raw).replace(/[^\d]/g, '');
    if (!digits || /^0+$/.test(digits)) continue;

    // Pad 10-digit CPF (leading zero omitted by spreadsheet)
    if (digits.length === 10) {
      digits = digits.padStart(11, '0');
    } else if (digits.length === 13) {
      // Pad 13-digit CNPJ (leading zero omitted by spreadsheet)
      digits = digits.padStart(14, '0');
    }

    if (digits.length === 14) {
      return {
        digits,
        docType: 'CNPJ',
        formatted: formatCpfCnpj(digits),
        cnpjRoot: digits.slice(0, 8),
      };
    }
    if (digits.length === 11) {
      return {
        digits,
        docType: 'CPF',
        formatted: formatCpfCnpj(digits),
        cnpjRoot: '',
      };
    }
    if (digits.length >= 8) {
      return {
        digits,
        docType: 'DOC',
        formatted: raw.trim(),
        cnpjRoot: digits.length > 11 ? digits.slice(0, 8) : '',
      };
    }
  }

  return {
    digits: '',
    docType: 'NONE',
    formatted: 'Sem CNPJ/CPF',
    cnpjRoot: '',
  };
}

function getRawRequesterName(item: BuildingNotification): string {
  const candidates = [
    item.requerente,
    item.proprietario?.nomeOuRazaoSocial,
    item.edificacao,
  ];
  for (const c of candidates) {
    const clean = (c || '').trim();
    if (clean && clean !== '-' && clean !== '- - - -') {
      return clean;
    }
  }
  return 'Requerente Não Identificado';
}

function pickCanonicalName(nameCounts: Map<string, number>): string {
  let bestName = 'Requerente Não Identificado';
  let bestScore = -1;
  nameCounts.forEach((count, name) => {
    // Prefer frequent and descriptive names (avoid very short placeholders unless only option)
    const lengthBonus = Math.min(name.length, 40) * 0.04;
    const score = count * 2 + lengthBonus;
    if (score > bestScore) {
      bestScore = score;
      bestName = name;
    }
  });
  return bestName;
}

export interface BuildRequesterGroupsOptions {
  groupBranchesByRoot?: boolean;
}

export function buildRequesterGroups(
  records: BuildingNotification[],
  options: BuildRequesterGroupsOptions = {}
): RequesterGroup[] {
  const { groupBranchesByRoot = false } = options;

  interface Bucket {
    key: string;
    docDigits: string;
    docType: 'CNPJ' | 'CPF' | 'DOC' | 'NONE';
    docFormatted: string;
    cnpjRoot: string;
    records: BuildingNotification[];
    nameCounts: Map<string, number>;
    edificacaoSet: Set<string>;
    municipioSet: Set<string>;
    branchDocs: Set<string>;
  }

  const buckets = new Map<string, Bucket>();

  for (const item of records) {
    const doc = extractRequesterDocument(item);
    const primaryName = getRawRequesterName(item);
    const normName = normalizeRequesterName(primaryName);

    let key: string;
    let docDigits = doc.digits;
    let docType = doc.docType;
    let docFormatted = doc.formatted;
    const cnpjRoot = doc.cnpjRoot;

    if (doc.docType === 'CNPJ' && groupBranchesByRoot && doc.cnpjRoot) {
      key = `root:${doc.cnpjRoot}`;
      docDigits = doc.cnpjRoot;
      docFormatted = `${doc.cnpjRoot.replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2.$3')}/••••-••`;
    } else if (doc.digits) {
      key = `doc:${doc.digits}`;
    } else if (normName) {
      key = `name:${normName}`;
    } else {
      key = `id:${item.id}`;
    }

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        docDigits,
        docType,
        docFormatted,
        cnpjRoot,
        records: [],
        nameCounts: new Map(),
        edificacaoSet: new Set(),
        municipioSet: new Set(),
        branchDocs: new Set(),
      };
      buckets.set(key, bucket);
    }

    bucket.records.push(item);
    if (doc.digits) {
      bucket.branchDocs.add(doc.formatted);
    }

    for (const candidateName of [
      item.requerente,
      item.proprietario?.nomeOuRazaoSocial,
      item.edificacao,
    ]) {
      const trimmed = (candidateName || '').trim();
      if (trimmed && trimmed !== '-' && trimmed !== '- - - -') {
        bucket.nameCounts.set(trimmed, (bucket.nameCounts.get(trimmed) || 0) + 1);
      }
    }

    const edif = (item.edificacao || '').trim();
    if (edif && edif !== '-' && edif !== '- - - -') {
      bucket.edificacaoSet.add(edif);
    }

    const mun = (item.endereco?.municipio || item.origem || '').trim();
    if (mun && mun !== '-' && mun !== '- - - -') {
      bucket.municipioSet.add(mun);
    }
  }

  const groups: RequesterGroup[] = [];

  buckets.forEach((bucket) => {
    const sortedRecords = [...bucket.records].sort((a, b) => {
      const ma = getRecordYearAndNumber(a);
      const mb = getRecordYearAndNumber(b);
      if (ma.ano !== mb.ano) return mb.ano.localeCompare(ma.ano);
      return mb.numero - ma.numero;
    });

    // If grouping by CNPJ root resulted in only 1 exact CNPJ, show the full formatted CNPJ instead of masked root
    let finalDocFormatted = bucket.docFormatted;
    let finalDocDigits = bucket.docDigits;
    if (bucket.branchDocs.size === 1) {
      finalDocFormatted = Array.from(bucket.branchDocs)[0];
      const exactDoc = extractRequesterDocument(sortedRecords[0]);
      if (exactDoc.digits) {
        finalDocDigits = exactDoc.digits;
      }
    }

    const yearCounts: Record<string, number> = {};
    const tipoMap = new Map<string, number>();
    const addressMap = new Map<string, { municipio: string; count: number }>();
    const telefones = new Set<string>();
    const emails = new Set<string>();
    const responsaveis = new Set<string>();
    const sindicos = new Set<string>();
    const credenciados = new Set<string>();
    const daemSet = new Set<string>();

    const stats: RequesterGroupStats = {
      total: sortedRecords.length,
      emTramitacao: 0,
      prontos: 0,
      arquivados: 0,
      vencidos: 0,
      alertaPrazo: 0,
      noPrazo: 0,
      deferidos: 0,
      indeferidos: 0,
      emAnalise: 0,
      docsGerados: {
        le: 0,
        ca: 0,
        caa: 0,
        di: 0,
        cd: 0,
        outros: 0,
        total: 0,
      },
    };

    let latestDateISO = '';

    for (const rec of sortedRecords) {
      const meta = getRecordYearAndNumber(rec);
      yearCounts[meta.ano] = (yearCounts[meta.ano] || 0) + 1;

      const prazo = calcularPrazoProcesso(rec);
      if (prazo.dataEntradaISO && prazo.dataEntradaISO > latestDateISO) {
        latestDateISO = prazo.dataEntradaISO;
      }

      const loc = rec.detalhesSST?.localizacao;
      if (isNaturalArchiveLocation(loc)) {
        stats.arquivados += 1;
      } else if (isProntoLocation(loc)) {
        stats.prontos += 1;
      } else {
        stats.emTramitacao += 1;
        if (!prazo.hasDataPronto && !prazo.isConcluido) {
          if (prazo.isVencido) {
            stats.vencidos += 1;
          } else if (prazo.diasRestantes !== null && prazo.diasRestantes <= 5) {
            stats.alertaPrazo += 1;
          } else {
            stats.noPrazo += 1;
          }
        }
      }

      const st = resolveProcessStatusDisplay(rec);
      const mainUpper = String(st.mainStatus || '').toUpperCase();
      if (mainUpper.includes('INDEFERID')) {
        stats.indeferidos += 1;
      } else if (
        mainUpper.includes('DEFERID') ||
        mainUpper.includes('APROVAD') ||
        mainUpper.includes('ENTREGU') ||
        mainUpper.includes('PRONTO')
      ) {
        stats.deferidos += 1;
      } else if (st.isEmAnalise) {
        stats.emAnalise += 1;
      }

      const docGerado = (rec.detalhesSST?.docGerado || '').trim().toUpperCase();
      if (docGerado && docGerado !== '-' && docGerado !== '- - - -') {
        stats.docsGerados.total += 1;
        if (docGerado.startsWith('DI')) stats.docsGerados.di += 1;
        else if (docGerado.startsWith('CAA')) stats.docsGerados.caa += 1;
        else if (docGerado.startsWith('CA')) stats.docsGerados.ca += 1;
        else if (docGerado.startsWith('LE') || docGerado.startsWith('A-')) stats.docsGerados.le += 1;
        else if (docGerado.startsWith('CD')) stats.docsGerados.cd += 1;
        else stats.docsGerados.outros += 1;
      }

      const tipo = (rec.tipoProcesso || rec.tipoDocumento || 'Não especificado').trim();
      tipoMap.set(tipo, (tipoMap.get(tipo) || 0) + 1);

      const logradouro = (rec.endereco?.logradouro || '').trim();
      const numeroEnd = (rec.endereco?.numero || '').trim();
      const bairro = (rec.endereco?.bairro || '').trim();
      const municipio = (rec.endereco?.municipio || rec.origem || '').trim();
      const isGenericPlaceholder = /^endere[cç]o registrado/i.test(logradouro);
      if ((logradouro && !isGenericPlaceholder) || bairro || municipio) {
        const line1 = [logradouro && !isGenericPlaceholder ? logradouro : '', numeroEnd && numeroEnd !== 's/n' ? `nº ${numeroEnd}` : '']
          .filter(Boolean)
          .join(', ');
        const line2 = [bairro, municipio].filter(Boolean).join(' · ');
        const fullAddr = [line1, line2].filter(Boolean).join(' — ');
        if (fullAddr) {
          const prevAddr = addressMap.get(fullAddr);
          addressMap.set(fullAddr, {
            municipio,
            count: (prevAddr?.count || 0) + 1,
          });
        }
      }

      const tel = (rec.proprietario?.telefone || '').trim();
      if (tel && tel !== '-') telefones.add(tel);
      const sindTel = (rec.proprietario?.sindicoTelefone || '').trim();
      if (sindTel && sindTel !== '-') telefones.add(sindTel);

      const email = (rec.proprietario?.email || '').trim();
      if (email && email !== '-') emails.add(email);

      const resp = (rec.proprietario?.nomeOuRazaoSocial || '').trim();
      if (resp && resp !== '-') responsaveis.add(resp);

      const sind = (rec.proprietario?.sindicoNome || '').trim();
      if (sind && sind !== '-') sindicos.add(sind);

      const cred = (rec.dadosDgst?.credenciado || '').trim();
      if (cred && cred !== '-') credenciados.add(cred);

      const daem = (rec.dadosDgst?.daem || '').trim();
      if (daem && daem !== '-') daemSet.add(daem);
    }

    const displayName = pickCanonicalName(bucket.nameCounts);
    const normDisplay = normalizeRequesterName(displayName);
    const aliasNames = Array.from(bucket.nameCounts.keys()).filter(
      (n) => normalizeRequesterName(n) !== normDisplay
    );

    const years = Object.keys(yearCounts).sort((a, b) => b.localeCompare(a));
    const tiposProcesso = Array.from(tipoMap.entries())
      .map(([tipo, count]) => ({ tipo, count }))
      .sort((a, b) => b.count - a.count);

    const addresses: RequesterAddressSummary[] = Array.from(addressMap.entries())
      .map(([label, meta]) => ({ label, municipio: meta.municipio, count: meta.count }))
      .sort((a, b) => b.count - a.count);

    groups.push({
      key: bucket.key,
      docDigits: finalDocDigits,
      docType: bucket.docType,
      docFormatted: finalDocFormatted,
      cnpjRoot: bucket.cnpjRoot,
      displayName,
      aliasNames,
      edificacoes: Array.from(bucket.edificacaoSet),
      municipios: Array.from(bucket.municipioSet),
      tiposProcesso,
      years,
      yearCounts,
      records: sortedRecords,
      stats,
      addresses,
      contacts: {
        telefones: Array.from(telefones),
        emails: Array.from(emails),
        responsaveis: Array.from(responsaveis),
        sindicos: Array.from(sindicos),
        credenciados: Array.from(credenciados),
      },
      latestDateISO,
      daems: Array.from(daemSet),
    });
  });

  // Sort default: most processes first, then most active/overdue, then alphabetical
  groups.sort((a, b) => {
    if (b.stats.total !== a.stats.total) return b.stats.total - a.stats.total;
    if (b.stats.emTramitacao !== a.stats.emTramitacao) {
      return b.stats.emTramitacao - a.stats.emTramitacao;
    }
    return a.displayName.localeCompare(b.displayName, 'pt-BR');
  });

  return groups;
}
