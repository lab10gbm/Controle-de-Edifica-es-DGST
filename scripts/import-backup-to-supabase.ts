import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Carrega .env.local se existir (sem sobrescrever variáveis já definidas no ambiente)
function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const fileArg = args.find((a) => !a.startsWith('--'));

if (!fileArg) {
  console.error('Uso: npx tsx scripts/import-backup-to-supabase.ts <caminho-do-backup.json> [--dry-run]');
  process.exit(1);
}

const resolvedFile = path.resolve(process.cwd(), fileArg);
if (!fs.existsSync(resolvedFile)) {
  console.error(`Arquivo não encontrado: ${resolvedFile}`);
  process.exit(1);
}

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

async function upsertInBatches(
  supabase: SupabaseClient<any, 'public', any>,
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  batchSize = 250
) {
  if (rows.length === 0) return;
  let done = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const slice = rows.slice(i, i + batchSize);
    const { error } = await supabase.from(table).upsert(slice, { onConflict });
    if (error) {
      throw new Error(`Erro ao inserir em "${table}" (lote ${i}-${i + slice.length}): ${error.message}`);
    }
    done += slice.length;
    console.log(`  [${table}] ${done}/${rows.length}`);
  }
}

async function main() {
  console.log(`Lendo backup: ${resolvedFile}`);
  const raw = JSON.parse(fs.readFileSync(resolvedFile, 'utf8')) as Record<string, any>;

  // Suporta tanto backup V2+V1 completo quanto backups anteriores
  const procById = new Map<string, Record<string, any>>();
  const v1ByYear = raw.processosV1LegadoPorAno || raw.notificationsByYear || {};
  for (const [yr, list] of Object.entries(v1ByYear)) {
    if (!Array.isArray(list)) continue;
    for (const item of list as Record<string, any>[]) {
      if (item?.id) procById.set(String(item.id), { ...item, anoExercicio: item.anoExercicio || yr });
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
      data_entrada_iso: toIsoDateOrNull(p.dataEntradaISO || p.detalhesSST?.entradaSST || p.dataEntrada || p.dataExpedicao),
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

  // Fiscalizações + Atos
  const fiscList: Record<string, any>[] = Array.isArray(raw.fiscalizacoes) ? raw.fiscalizacoes : [];
  const fiscRows: Record<string, unknown>[] = [];
  const fiscAtosRows: Record<string, unknown>[] = [];

  for (const f of fiscList) {
    if (!f?.id) continue;
    const fid = String(f.id);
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
  const minutasRows = Array.from(minutaMap.values()).map((m) => ({
    id: String(m.id),
    scope: 'sst_10gbm',
    owner_uid: strOrEmpty(m.ownerUid) || 'sst-10gbm-shared-operator',
    tipo_minuta: m.tipoMinuta === 'VISTORIA' ? 'VISTORIA' : 'ANDAMENTO',
    autor_nome: strOrEmpty(m.autorNome).trim() || 'Diretor de Análise',
    processo_id: strOrEmpty(m.processoId),
    processo_numero: strOrEmpty(m.processoNumero).trim() || 'S/N',
    ano_exercicio: strOrEmpty(m.anoExercicio),
    edificacao: strOrEmpty(m.edificacao),
    tipo_acao: strOrEmpty(m.tipoAcao),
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
  }));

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
  const modelosRows = Array.from(modeloMap.values()).map((t) => ({
    id: String(t.id),
    scope: 'sst_10gbm',
    owner_uid: strOrEmpty(t.ownerUid) || 'sst-10gbm-shared-operator',
    origem_modulo: t.origemModulo === 'FUNESBOM' ? 'FUNESBOM' : 'DGST_TEXTO',
    titulo: strOrEmpty(t.titulo).trim() || 'Modelo',
    subtitulo: strOrEmpty(t.subtitulo),
    categoria: strOrEmpty(t.categoria) || 'OUTRO',
    instrucao_importante: strOrEmpty(t.instrucaoImportante),
    conteudo: strOrEmpty(t.conteudo) || ' ',
    pdf_path: strOrNull(t.pdfPath),
    pdf_file_name: strOrNull(t.pdfFileName),
    is_padrao: Boolean(t.isPadrao),
    ordem: Math.round(Number(t.ordem) || 100),
    schema_version: 2,
    criado_em: strOrEmpty(t.criadoEm),
    atualizado_em: strOrEmpty(t.atualizadoEm),
  }));

  // Estatísticas Anuais
  const kpiList: Record<string, any>[] = Array.isArray(raw.estatisticasAnuais) ? raw.estatisticasAnuais : [];
  const kpiRows = kpiList
    .filter((k) => /^\d{4}$/.test(String(k?.ano || k?.id || '')))
    .map((k) => ({
      ano: String(k.ano || k.id),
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

  console.log('\nResumo preparado para Supabase:');
  console.log(`  processos:            ${processosRows.length}`);
  console.log(`  processo_historico:   ${historicoRows.length}`);
  console.log(`  processo_dossie_dgst: ${dossieRows.length}`);
  console.log(`  fiscalizacoes:        ${fiscRows.length}`);
  console.log(`  fiscalizacao_atos:    ${fiscAtosRows.length}`);
  console.log(`  minutas:              ${minutasRows.length}`);
  console.log(`  modelos:              ${modelosRows.length}`);
  console.log(`  estatisticas_anuais:  ${kpiRows.length}`);

  if (isDryRun) {
    console.log('\n[DRY-RUN] Validação concluída. Nenhum dado foi enviado ao Supabase.');
    process.exit(0);
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';

  if (!supabaseUrl || !supabaseKey) {
    console.error(
      'Erro: Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (ou VITE_SUPABASE_PUBLISHABLE_KEY) em .env.local.'
    );
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  console.log('\nIniciando importação em lotes (idempotente via upsert)...');
  await upsertInBatches(supabase, 'processos', processosRows, 'id', 200);
  await upsertInBatches(supabase, 'processo_historico', historicoRows, 'processo_id,id', 400);
  await upsertInBatches(supabase, 'processo_dossie_dgst', dossieRows, 'processo_id', 200);
  await upsertInBatches(supabase, 'fiscalizacoes', fiscRows, 'id', 200);
  await upsertInBatches(supabase, 'fiscalizacao_atos', fiscAtosRows, 'fiscalizacao_id,id', 400);
  await upsertInBatches(supabase, 'minutas', minutasRows, 'id', 200);
  await upsertInBatches(supabase, 'modelos', modelosRows, 'id', 200);
  await upsertInBatches(supabase, 'estatisticas_anuais', kpiRows, 'ano', 100);

  console.log('\nImportação concluída com sucesso!');
  process.exit(0);
}

main().catch((err) => {
  console.error('\nFalha na importação:', err instanceof Error ? err.message : err);
  process.exit(1);
});
