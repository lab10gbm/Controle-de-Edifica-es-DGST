import type { SupabaseClient } from '@supabase/supabase-js';
import supabaseSchemaSql from '../../supabase/schema.sql?raw';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export const SUPABASE_SCHEMA_SQL = supabaseSchemaSql;

export interface SupabaseImportProgress {
  stage: string;
  table: string;
  completed: number;
  total: number;
}

export interface SupabaseBackupCounts {
  processos: number;
  processo_historico: number;
  processo_dossie_dgst: number;
  fiscalizacoes: number;
  fiscalizacao_atos: number;
  minutas: number;
  modelos: number;
  estatisticas_anuais: number;
  totalRows: number;
}

export interface PreparedSupabaseBackup {
  meta: {
    fileName: string;
    fileSizeBytes: number;
    exportadoEm: string | null;
    schemaBackup: string | null;
    workspace: string | null;
    processosV2Count: number;
    processosV1Count: number;
  };
  counts: SupabaseBackupCounts;
  rows: {
    processos: Record<string, unknown>[];
    processo_historico: Record<string, unknown>[];
    processo_dossie_dgst: Record<string, unknown>[];
    fiscalizacoes: Record<string, unknown>[];
    fiscalizacao_atos: Record<string, unknown>[];
    minutas: Record<string, unknown>[];
    modelos: Record<string, unknown>[];
    estatisticas_anuais: Record<string, unknown>[];
  };
}

export interface SupabaseSchemaStatus {
  configured: boolean;
  reachable: boolean;
  schemaReady: boolean;
  missingTables: string[];
  message: string;
}

export type SupabaseTableCounts = Record<
  | 'processos'
  | 'processo_historico'
  | 'processo_dossie_dgst'
  | 'fiscalizacoes'
  | 'fiscalizacao_atos'
  | 'minutas'
  | 'modelos'
  | 'estatisticas_anuais',
  number
>;

const SUPABASE_TABLES: Array<keyof SupabaseTableCounts> = [
  'processos',
  'processo_historico',
  'processo_dossie_dgst',
  'fiscalizacoes',
  'fiscalizacao_atos',
  'minutas',
  'modelos',
  'estatisticas_anuais',
];

const VALID_DOC_TYPES = new Set([
  'Notificação',
  'Auto de Infração',
  'Notificação Preventiva',
  'Interdição',
  'TAC',
]);

const VALID_FISC_STATUS = new Set([
  'Notificação',
  '1º Auto de Infração',
  '2º Auto de Infração',
  'Auto de Interdição por Inércia',
  'Auto de Interdição por Perigo iminente',
  'TAC em Andamento',
  'Encerrado',
  'Cancelado',
]);

const VALID_MINUTA_ANDAMENTO_ACOES = new Set(['BILHETE', 'OK', 'VERIFIQUE']);
const VALID_MINUTA_VISTORIA_ACOES = new Set(['VISTORIAR', 'NOTIFICAR', 'VISTORIAR_NOTIFICAR']);
const VALID_MODELO_CATEGORIAS = new Set([
  'LE',
  'CAA',
  'NOTIFICACAO',
  'DESPACHO',
  'ISENCAO',
  'DEVOLUCAO',
  'DECLARACAO',
  'EVENTO',
  'OUTRO',
]);

function toIsoDateOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s === '-' || s === '00/00/0000') return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const candidate = s.slice(0, 10);
    const d = new Date(`${candidate}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : candidate;
  }
  const br = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (br) {
    const dd = br[1].padStart(2, '0');
    const mm = br[2].padStart(2, '0');
    const yyyy = br[3];
    const candidate = `${yyyy}-${mm}-${dd}`;
    const d = new Date(`${candidate}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : candidate;
  }
  return null;
}

function strOrEmpty(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function digitsOnly(v: unknown): string {
  return strOrEmpty(v).replace(/[^\d]/g, '');
}

function inferYear(p: Record<string, any>): string {
  if (typeof p.anoExercicio === 'string' && /^\d{4}$/.test(p.anoExercicio)) return p.anoExercicio;
  const dt = toIsoDateOrNull(p.dataEntradaISO || p.dataEntrada || p.dataExpedicao || p.criadoEm);
  if (dt) return dt.slice(0, 4);
  return '2026';
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('could not find the table') || msg.includes('does not exist');
}

export function parseBackupForSupabase(
  rawInput: unknown,
  fileInfo: { fileName: string; fileSizeBytes: number }
): PreparedSupabaseBackup {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new Error('O arquivo selecionado não é um JSON de backup válido.');
  }

  const raw = rawInput as Record<string, any>;

  const hasRecognizedSection =
    Array.isArray(raw.processosV2) ||
    (raw.processosV1LegadoPorAno && typeof raw.processosV1LegadoPorAno === 'object') ||
    (raw.notificationsByYear && typeof raw.notificationsByYear === 'object') ||
    Array.isArray(raw.fiscalizacoes) ||
    Array.isArray(raw.minutasV2) ||
    Array.isArray(raw.modelosV2) ||
    Array.isArray(raw.estatisticasAnuais);

  if (!hasRecognizedSection) {
    throw new Error(
      'Formato não reconhecido. Selecione o arquivo .json gerado pelo botão "Exportar Backup".'
    );
  }

  // Processos (preferindo V2 e complementando com V1 sem duplicar)
  const procById = new Map<string, Record<string, any>>();
  const v1ByYear = raw.processosV1LegadoPorAno || raw.notificationsByYear || {};
  let processosV1Count = 0;
  for (const [yr, list] of Object.entries(v1ByYear)) {
    if (!Array.isArray(list)) continue;
    for (const item of list as Record<string, any>[]) {
      if (item?.id) {
        processosV1Count += 1;
        procById.set(String(item.id), { ...item, anoExercicio: item.anoExercicio || yr });
      }
    }
  }
  const v2Procs: Record<string, any>[] = Array.isArray(raw.processosV2) ? raw.processosV2 : [];
  for (const item of v2Procs) {
    if (item?.id) procById.set(String(item.id), item);
  }

  const processosRows: Record<string, unknown>[] = [];
  const historicoRows: Record<string, unknown>[] = [];
  const dossieRows: Record<string, unknown>[] = [];

  for (const p of procById.values()) {
    const id = String(p.id);
    const ano = inferYear(p);
    const histList: Record<string, any>[] = Array.isArray(p.historico) ? p.historico : [];
    const dgst = p.dadosDgst && typeof p.dadosDgst === 'object' ? p.dadosDgst : null;
    const hasDgst = Boolean(
      dgst &&
        Object.keys(dgst).some((k) => {
          const v = dgst[k];
          return Array.isArray(v) ? v.length > 0 : Boolean(v);
        })
    );

    const docType = VALID_DOC_TYPES.has(p.tipoDocumento) ? p.tipoDocumento : 'Notificação';
    const reqCpf = strOrNull(p.requerenteCpfCnpj);

    processosRows.push({
      id,
      scope: 'sst_10gbm',
      owner_uid: strOrEmpty(p.ownerUid) || 'sst-10gbm-shared-operator',
      schema_version: 2,
      ano_exercicio: ano,
      numero: Number.isFinite(Number(p.numero)) ? Number(p.numero) : 0,
      processo: strOrEmpty(p.processo),
      processo_normalizado: strOrEmpty(p.processoNormalizado || p.processo),
      codigo_documento: strOrEmpty(p.codigoDocumento) || 'S/N',
      edificacao: strOrEmpty(p.edificacao || p.requerente),
      requerente: strOrEmpty(p.requerente || p.edificacao),
      requerente_cpf_cnpj: reqCpf,
      cpf_cnpj_limpo: digitsOnly(p.cpfCnpjLimpo || reqCpf || p.proprietario?.cpfOuCnpj),
      tipo_processo: strOrEmpty(p.tipoProcesso),
      origem: strOrEmpty(p.origem),
      status: strOrEmpty(p.status) || 'EM ANÁLISE',
      tipo_documento: docType,
      obm: strOrEmpty(p.obm),
      data_expedicao: strOrEmpty(p.dataExpedicao),
      data_entrada: strOrEmpty(p.dataEntrada || p.dataExpedicao),
      data_entrada_iso: toIsoDateOrNull(
        p.dataEntradaISO || p.detalhesSST?.entradaSST || p.dataEntrada || p.dataExpedicao
      ),
      data_validade: strOrNull(p.dataValidade),
      data_tramite: strOrNull(p.dataTramite),
      data_tramite_iso: toIsoDateOrNull(p.dataTramiteISO || p.dataTramite || p.dataValidade),
      oculto: Boolean(p.oculto),
      detalhes_sst: p.detalhesSST && typeof p.detalhesSST === 'object' ? p.detalhesSST : {},
      dgst_resumo: p.dgstResumo && typeof p.dgstResumo === 'object' ? p.dgstResumo : null,
      endereco: p.endereco && typeof p.endereco === 'object' ? p.endereco : {},
      proprietario: p.proprietario && typeof p.proprietario === 'object' ? p.proprietario : {},
      fiscal_responsavel: strOrEmpty(p.fiscalResponsavel),
      matricula_fiscal: strOrEmpty(p.matriculaFiscal),
      processo_administrativo: strOrEmpty(p.processoAdministrativo),
      exigencias: Array.isArray(p.exigencias) ? p.exigencias : [],
      observacoes: strOrEmpty(p.observacoes),
      tokens_busca: Array.isArray(p.tokensBusca) ? p.tokensBusca.map(String) : [],
      tem_dossie_dgst: hasDgst || Boolean(p.temDossieDgst),
      total_historico: histList.length || (typeof p.totalHistorico === 'number' ? p.totalHistorico : 0),
      criado_em: strOrEmpty(p.criadoEm),
      atualizado_em: strOrEmpty(p.atualizadoEm),
    });

    const seenHistIds = new Set<string>();
    histList.forEach((h, idx) => {
      let hid = strOrEmpty(h?.id).trim() || `log-${idx + 1}`;
      if (seenHistIds.has(hid)) hid = `${hid}_${idx + 1}`;
      seenHistIds.add(hid);
      historicoRows.push({
        id: hid,
        processo_id: id,
        scope: 'sst_10gbm',
        data: strOrEmpty(h?.data),
        data_iso: toIsoDateOrNull(h?.data),
        autor: strOrEmpty(h?.autor) || 'Operador',
        acao: strOrEmpty(h?.acao) || 'Registro',
        detalhes: strOrEmpty(h?.detalhes),
        ordem: idx,
      });
    });

    if (hasDgst && dgst) {
      dossieRows.push({
        processo_id: id,
        scope: 'sst_10gbm',
        daem: strOrNull(dgst.daem),
        daem_retificado: strOrNull(dgst.daemRetificado),
        receita: strOrNull(dgst.receita),
        valor_previsto: strOrNull(dgst.valorPrevisto),
        finalidade: strOrNull(dgst.finalidade),
        credenciado: strOrNull(dgst.credenciado),
        numero_credenciado: strOrNull(dgst.numeroCredenciado),
        analista_completo: strOrNull(dgst.analistaCompleto),
        vistoriador: strOrNull(dgst.vistoriador),
        data_vistoria: strOrNull(dgst.dataVistoria),
        tipo_documento_gerado: strOrNull(dgst.tipoDocumentoGerado),
        status_portal: strOrNull(dgst.statusPortal),
        parecer_texto: strOrNull(dgst.parecerTexto),
        justificativa_texto: strOrNull(dgst.justificativaTexto),
        bilhete_texto: strOrNull(dgst.bilheteTexto),
        historico_pareceres: Array.isArray(dgst.historicoPareceres) ? dgst.historicoPareceres : [],
        documentos_anexados: Array.isArray(dgst.documentosAnexados) ? dgst.documentosAnexados : [],
        blocos_recebidos: Array.isArray(dgst.blocosRecebidos) ? dgst.blocosRecebidos.map(String) : [],
        pdf_url: strOrNull(dgst.pdfUrl),
        pdf_titulo: strOrNull(dgst.pdfTitulo),
        pdf_texto_resumo: strOrNull(dgst.pdfTextoResumo),
        nome_possivelmente_truncado_pdf:
          typeof dgst.nomePossivelmenteTruncadoPdf === 'boolean'
            ? dgst.nomePossivelmenteTruncadoPdf
            : null,
        ultima_sincronizacao: strOrNull(dgst.ultimaSincronizacao),
      });
    }
  }

  // Fiscalizações (deduplicadas por id) + Atos
  const fiscMap = new Map<string, Record<string, any>>();
  for (const f of Array.isArray(raw.fiscalizacoes) ? raw.fiscalizacoes : []) {
    if (f?.id) fiscMap.set(String(f.id), f);
  }
  const fiscRows: Record<string, unknown>[] = [];
  const fiscAtosRows: Record<string, unknown>[] = [];

  for (const [fid, f] of fiscMap.entries()) {
    const atos: Record<string, any>[] = Array.isArray(f.historicoAtos) ? f.historicoAtos : [];
    fiscRows.push({
      id: fid,
      scope: 'sst_10gbm',
      owner_uid: strOrEmpty(f.ownerUid) || 'sst-10gbm-shared-operator',
      schema_version: 2,
      codigo: Number.isFinite(Number(f.codigo)) ? Number(f.codigo) : 0,
      edificacao: strOrEmpty(f.edificacao),
      documento_cpf_cnpj: strOrEmpty(f.documentoCpfCnpj),
      cpf_cnpj_limpo: digitsOnly(f.cpfCnpjLimpo || f.documentoCpfCnpj),
      endereco_completo: strOrEmpty(f.enderecoCompleto),
      municipio: strOrEmpty(f.municipio) || 'Não Informado',
      processo_vinculado: strOrEmpty(f.processoVinculado),
      status: VALID_FISC_STATUS.has(f.status) ? f.status : 'Notificação',
      data_expedicao: strOrEmpty(f.dataExpedicao),
      data_expedicao_iso: toIsoDateOrNull(f.dataExpedicaoISO || f.dataExpedicao),
      data_validade: strOrEmpty(f.dataValidade),
      data_validade_iso: toIsoDateOrNull(f.dataValidadeISO || f.dataValidade),
      ano_expedicao: strOrEmpty(f.anoExpedicao),
      rg_fiscal: strOrEmpty(f.rgFiscal),
      fiscal_responsavel: strOrEmpty(f.fiscalResponsavel),
      orgao_principal: strOrEmpty(f.orgaoPrincipal),
      ultimo_numero_ato: strOrEmpty(f.ultimoNumeroAto),
      historico_atos: atos,
      historico_texto: strOrEmpty(f.historicoTexto),
      redacao: strOrEmpty(f.redacao),
      observacoes: strOrEmpty(f.observacoes),
      tokens_busca: Array.isArray(f.tokensBusca) ? f.tokensBusca.map(String) : [],
      criado_em: strOrEmpty(f.criadoEm),
      atualizado_em: strOrEmpty(f.atualizadoEm),
    });

    const seenAtoIds = new Set<string>();
    atos.forEach((a, idx) => {
      let aid = strOrEmpty(a?.id).trim() || `ato-${idx + 1}`;
      if (seenAtoIds.has(aid)) aid = `${aid}_${idx + 1}`;
      seenAtoIds.add(aid);
      fiscAtosRows.push({
        id: aid,
        fiscalizacao_id: fid,
        scope: 'sst_10gbm',
        data: strOrEmpty(a?.data),
        tipo_ato: strOrEmpty(a?.tipoAto),
        numero_ato: strOrEmpty(a?.numeroAto),
        orgao: strOrEmpty(a?.orgao),
        observacao: strOrNull(a?.observacao),
      });
    });
  }

  // Minutas (preferindo V2)
  const minutaMap = new Map<string, Record<string, any>>();
  for (const m of Array.isArray(raw.minutasV1Legado?.andamento) ? raw.minutasV1Legado.andamento : []) {
    if (m?.id) minutaMap.set(String(m.id), { ...m, tipoMinuta: 'ANDAMENTO' });
  }
  for (const m of Array.isArray(raw.minutasV1Legado?.vistoria) ? raw.minutasV1Legado.vistoria : []) {
    if (m?.id) minutaMap.set(String(m.id), { ...m, tipoMinuta: 'VISTORIA' });
  }
  for (const m of Array.isArray(raw.minutasV2) ? raw.minutasV2 : []) {
    if (m?.id) minutaMap.set(String(m.id), m);
  }
  const minutasRows = Array.from(minutaMap.values()).map((m) => {
    const tipoMinuta = m.tipoMinuta === 'VISTORIA' ? 'VISTORIA' : 'ANDAMENTO';
    const rawAcao = strOrEmpty(m.tipoAcao).toUpperCase().trim();
    const tipoAcao =
      tipoMinuta === 'VISTORIA'
        ? VALID_MINUTA_VISTORIA_ACOES.has(rawAcao)
          ? rawAcao
          : 'VISTORIAR'
        : VALID_MINUTA_ANDAMENTO_ACOES.has(rawAcao)
          ? rawAcao
          : 'BILHETE';

    return {
      id: String(m.id),
      scope: 'sst_10gbm',
      owner_uid: strOrEmpty(m.ownerUid) || 'sst-10gbm-shared-operator',
      tipo_minuta: tipoMinuta,
      autor_nome: strOrEmpty(m.autorNome).trim() || 'Diretor de Análise',
      processo_id: strOrEmpty(m.processoId),
      processo_numero: strOrEmpty(m.processoNumero).trim() || 'S/N',
      ano_exercicio: strOrEmpty(m.anoExercicio),
      edificacao: strOrEmpty(m.edificacao),
      tipo_acao: tipoAcao,
      instrucao: strOrEmpty(m.instrucao),
      status_execucao: m.statusExecucao === 'PRONTO' ? 'PRONTO' : 'PENDENTE',
      concluido_por: strOrEmpty(m.concluidoPor),
      concluido_por_uid: strOrEmpty(m.concluidoPorUid),
      concluido_em: strOrEmpty(m.concluidoEm),
      observacao_equipe: strOrEmpty(m.observacaoEquipe),
      arquivado: Boolean(m.arquivado),
      ordem: Math.round(Number(m.ordem) || 0),
      schema_version: 2,
      criado_em: strOrEmpty(m.criadoEm),
      atualizado_em: strOrEmpty(m.atualizadoEm),
    };
  });

  // Modelos (preferindo V2)
  const modeloMap = new Map<string, Record<string, any>>();
  for (const t of Array.isArray(raw.modelosV1Legado?.textTemplates) ? raw.modelosV1Legado.textTemplates : []) {
    if (t?.id) modeloMap.set(String(t.id), { ...t, origemModulo: 'DGST_TEXTO' });
  }
  for (const t of Array.isArray(raw.modelosV1Legado?.funesbomTemplates) ? raw.modelosV1Legado.funesbomTemplates : []) {
    if (t?.id) modeloMap.set(String(t.id), { ...t, origemModulo: 'FUNESBOM' });
  }
  for (const t of Array.isArray(raw.modelosV2) ? raw.modelosV2 : []) {
    if (t?.id) modeloMap.set(String(t.id), t);
  }
  const modelosRows = Array.from(modeloMap.values()).map((t) => {
    const rawCat = strOrEmpty(t.categoria).toUpperCase().trim();
    return {
      id: String(t.id),
      scope: 'sst_10gbm',
      owner_uid: strOrEmpty(t.ownerUid) || 'sst-10gbm-shared-operator',
      origem_modulo: t.origemModulo === 'FUNESBOM' ? 'FUNESBOM' : 'DGST_TEXTO',
      titulo: strOrEmpty(t.titulo).trim() || 'Modelo',
      subtitulo: strOrEmpty(t.subtitulo),
      categoria: VALID_MODELO_CATEGORIAS.has(rawCat) ? rawCat : 'OUTRO',
      instrucao_importante: strOrEmpty(t.instrucaoImportante),
      conteudo: strOrEmpty(t.conteudo) || ' ',
      pdf_path: strOrNull(t.pdfPath),
      pdf_file_name: strOrNull(t.pdfFileName),
      is_padrao: Boolean(t.isPadrao),
      ordem: Math.round(Number(t.ordem) || 100),
      schema_version: 2,
      criado_em: strOrEmpty(t.criadoEm),
      atualizado_em: strOrEmpty(t.atualizadoEm),
    };
  });

  // Estatísticas Anuais (deduplicadas por ano)
  const kpiMap = new Map<string, Record<string, any>>();
  for (const k of Array.isArray(raw.estatisticasAnuais) ? raw.estatisticasAnuais : []) {
    const ano = String(k?.ano || k?.id || '');
    if (/^\d{4}$/.test(ano)) {
      kpiMap.set(ano, k);
    }
  }
  const kpiRows = Array.from(kpiMap.entries()).map(([ano, k]) => ({
    ano,
    scope: 'sst_10gbm',
    total_processos: Math.round(Number(k.totalProcessos) || 0),
    total_fiscalizacoes: Math.round(Number(k.totalFiscalizacoes) || 0),
    notificacoes_ativas: Math.round(Number(k.notificacoesAtivas) || 0),
    autos_infracao: Math.round(Number(k.autosInfracao) || 0),
    vencidos: Math.round(Number(k.vencidos) || 0),
    encerrados: Math.round(Number(k.encerrados) || 0),
    migrado_v2_count: typeof k.migradoV2Count === 'number' ? Math.round(k.migradoV2Count) : null,
    atualizado_em: strOrEmpty(k.atualizadoEm),
  }));

  const counts: SupabaseBackupCounts = {
    processos: processosRows.length,
    processo_historico: historicoRows.length,
    processo_dossie_dgst: dossieRows.length,
    fiscalizacoes: fiscRows.length,
    fiscalizacao_atos: fiscAtosRows.length,
    minutas: minutasRows.length,
    modelos: modelosRows.length,
    estatisticas_anuais: kpiRows.length,
    totalRows:
      processosRows.length +
      historicoRows.length +
      dossieRows.length +
      fiscRows.length +
      fiscAtosRows.length +
      minutasRows.length +
      modelosRows.length +
      kpiRows.length,
  };

  return {
    meta: {
      fileName: fileInfo.fileName,
      fileSizeBytes: fileInfo.fileSizeBytes,
      exportadoEm: typeof raw.exportadoEm === 'string' ? raw.exportadoEm : null,
      schemaBackup: typeof raw.schemaBackup === 'string' ? raw.schemaBackup : null,
      workspace: typeof raw.workspace === 'string' ? raw.workspace : null,
      processosV2Count: v2Procs.length,
      processosV1Count,
    },
    counts,
    rows: {
      processos: processosRows,
      processo_historico: historicoRows,
      processo_dossie_dgst: dossieRows,
      fiscalizacoes: fiscRows,
      fiscalizacao_atos: fiscAtosRows,
      minutas: minutasRows,
      modelos: modelosRows,
      estatisticas_anuais: kpiRows,
    },
  };
}

export async function checkSupabaseSchemaReady(): Promise<SupabaseSchemaStatus> {
  if (!isSupabaseConfigured || !supabase) {
    return {
      configured: false,
      reachable: false,
      schemaReady: false,
      missingTables: [],
      message: 'Variáveis VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY não estão configuradas.',
    };
  }

  try {
    const wsCheck = await supabase.from('workspaces').select('id').limit(1);
    if (wsCheck.error) {
      if (isMissingTableError(wsCheck.error)) {
        return {
          configured: true,
          reachable: true,
          schemaReady: false,
          missingTables: ['workspaces', ...SUPABASE_TABLES],
          message:
            'Conectado ao Supabase, mas as tabelas ainda não foram criadas. Execute o SQL do Passo 1 no SQL Editor do Supabase.',
        };
      }
      return {
        configured: true,
        reachable: true,
        schemaReady: false,
        missingTables: [],
        message: wsCheck.error.message,
      };
    }

    const checks = await Promise.all(
      SUPABASE_TABLES.map(async (table) => {
        const res = await supabase!.from(table).select('*', { head: true, count: 'exact' }).limit(1);
        return { table, error: res.error };
      })
    );
    const missingTables = checks.filter((c) => isMissingTableError(c.error)).map((c) => c.table);
    const otherError = checks.find((c) => c.error && !isMissingTableError(c.error))?.error;

    if (missingTables.length > 0) {
      return {
        configured: true,
        reachable: true,
        schemaReady: false,
        missingTables,
        message: `Faltam tabelas no Supabase (${missingTables.join(', ')}). Execute o SQL do Passo 1.`,
      };
    }
    if (otherError) {
      return {
        configured: true,
        reachable: true,
        schemaReady: false,
        missingTables: [],
        message: otherError.message,
      };
    }

    return {
      configured: true,
      reachable: true,
      schemaReady: true,
      missingTables: [],
      message: 'Conectado ao Supabase e todas as tabelas estão prontas para receber o backup.',
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      schemaReady: false,
      missingTables: [],
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function fetchSupabaseTableCounts(): Promise<SupabaseTableCounts> {
  if (!supabase) {
    throw new Error('Supabase não configurado.');
  }
  const client = supabase;
  const results = await Promise.all(
    SUPABASE_TABLES.map(async (table) => {
      const { count, error } = await client.from(table).select('*', { head: true, count: 'exact' });
      if (error) {
        throw new Error(`Erro ao contar "${table}": ${error.message}`);
      }
      return [table, count ?? 0] as const;
    })
  );
  return Object.fromEntries(results) as SupabaseTableCounts;
}

async function upsertInBatches(
  client: SupabaseClient<any, 'public', any>,
  table: string,
  stage: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  batchSize: number,
  state: { completed: number; total: number },
  onProgress?: (ev: SupabaseImportProgress) => void
) {
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += batchSize) {
    const slice = rows.slice(i, i + batchSize);
    const { error } = await client.from(table).upsert(slice, { onConflict });
    if (error) {
      if (isMissingTableError(error)) {
        throw new Error(
          `A tabela "${table}" ainda não existe no Supabase. Execute primeiro o SQL do Passo 1 no SQL Editor.`
        );
      }
      throw new Error(
        `Erro ao enviar lote para "${table}" (${i + 1}-${i + slice.length}): ${error.message}`
      );
    }
    state.completed += slice.length;
    onProgress?.({
      stage,
      table,
      completed: state.completed,
      total: state.total,
    });
  }
}

export async function importPreparedBackupToSupabase(
  prepared: PreparedSupabaseBackup,
  onProgress?: (ev: SupabaseImportProgress) => void
): Promise<SupabaseTableCounts> {
  if (!supabase) {
    throw new Error(
      'Supabase não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY.'
    );
  }

  const client = supabase as SupabaseClient<any, 'public', any>;
  const state = { completed: 0, total: Math.max(1, prepared.counts.totalRows) };

  // Garante o registro do workspace antes dos inserts com FK
  onProgress?.({
    stage: 'Validando workspace no Supabase...',
    table: 'workspaces',
    completed: 0,
    total: state.total,
  });

  const { error: wsError } = await client.from('workspaces').upsert(
    {
      id: 'sst_10gbm',
      scope: 'sst_10gbm',
      nome: 'SST - 10º GBM (Angra dos Reis)',
      unidade: '10º GBM',
      schema_version: 2,
    },
    { onConflict: 'id' }
  );
  if (wsError) {
    if (isMissingTableError(wsError)) {
      throw new Error(
        'As tabelas ainda não foram criadas no Supabase. Clique em "Copiar SQL" no Passo 1 e execute no SQL Editor do Supabase antes de importar.'
      );
    }
    throw new Error(`Erro ao validar workspace no Supabase: ${wsError.message}`);
  }

  await upsertInBatches(
    client,
    'processos',
    'Enviando processos...',
    prepared.rows.processos,
    'id',
    150,
    state,
    onProgress
  );
  await upsertInBatches(
    client,
    'processo_historico',
    'Enviando histórico dos processos...',
    prepared.rows.processo_historico,
    'processo_id,id',
    300,
    state,
    onProgress
  );
  await upsertInBatches(
    client,
    'processo_dossie_dgst',
    'Enviando dossiês DGST...',
    prepared.rows.processo_dossie_dgst,
    'processo_id',
    100,
    state,
    onProgress
  );
  await upsertInBatches(
    client,
    'fiscalizacoes',
    'Enviando fiscalizações...',
    prepared.rows.fiscalizacoes,
    'id',
    150,
    state,
    onProgress
  );
  await upsertInBatches(
    client,
    'fiscalizacao_atos',
    'Enviando atos de fiscalização...',
    prepared.rows.fiscalizacao_atos,
    'fiscalizacao_id,id',
    300,
    state,
    onProgress
  );
  await upsertInBatches(
    client,
    'minutas',
    'Enviando minutas...',
    prepared.rows.minutas,
    'id',
    150,
    state,
    onProgress
  );
  await upsertInBatches(
    client,
    'modelos',
    'Enviando modelos...',
    prepared.rows.modelos,
    'id',
    150,
    state,
    onProgress
  );
  await upsertInBatches(
    client,
    'estatisticas_anuais',
    'Enviando estatísticas anuais...',
    prepared.rows.estatisticas_anuais,
    'ano',
    100,
    state,
    onProgress
  );

  onProgress?.({
    stage: 'Conferindo totais gravados no Supabase...',
    table: 'verify',
    completed: state.total,
    total: state.total,
  });

  return fetchSupabaseTableCounts();
}
