import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDocs,
  getDocsFromServer,
  Query,
  query,
  QuerySnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { BuildingNotification, ResumoAnualKPI } from '../types';
import { FiscalizacaoRecord } from '../types/fiscalizacao';
import { MinutaAndamentoItem, MinutaVistoriaItem } from '../types/minuta';
import { ProcessTextTemplate } from '../types/textTemplate';
import { FunesbomTemplate } from '../types/funesbomTemplate';
import {
  clampUtf8,
  computeResumoAnualKPI,
  extractYear2014Plus,
  getLastBackupTimestamp,
  hasHeavyDgstDossier,
  markBackupCompletedNow,
} from '../utils/v2Mapping';
import {
  DEFAULT_OPERATOR_UID,
  ensureWorkspaceRoot,
  ensureYearBucket,
  fetchEstatisticasAnuaisOnce,
  fromFirestoreProcessoV2Doc,
  hydrateProcessoDetails,
  sanitizeDocId,
  saveNotificationToFirestore,
  upsertResumoAnualKPI,
  WORKSPACE_ID,
} from './firestoreNotifications';
import { fetchAllMinutasAndamentoV1AndV2 } from './firestoreMinutas';
import { fetchAllMinutasVistoriaV1AndV2 } from './firestoreMinutasVistoria';
import { fetchAllTextTemplatesV1AndV2 } from './firestoreTextTemplates';
import { fetchAllFunesbomTemplatesV1AndV2 } from './firestoreFunesbomTemplates';
import {
  buildUpdatableFiscalizacaoFields,
  fetchAllFiscalizacoesOnce,
} from './firestoreFiscalizacoes';

export interface YearMigrationInventory {
  year: string;
  v1Count: number;
  v2Count: number;
  pendingMigrationCount: number;
  kpiExists: boolean;
}

export interface MigrationInventoryReport {
  scannedAt: string;
  lastBackupAt: string | null;
  years: YearMigrationInventory[];
  totalProcessosV1: number;
  totalProcessosV2: number;
  totalProcessosPending: number;
  minutasAndamentoV1: number;
  minutasVistoriaV1: number;
  minutasV2: number;
  minutasPending: number;
  textTemplatesV1: number;
  funesbomTemplatesV1: number;
  modelosV2: number;
  modelosPending: number;
  fiscalizacoesTotal: number;
  fiscalizacoesPendingV2: number;
  estatisticasAnuaisCount: number;
  hasAnyLegacyV1Data: boolean;
  allMigrated: boolean;
}

export interface MigrationProgressEvent {
  stage: string;
  completed: number;
  total: number;
}

function fromLegacyV1DocRaw(data: Record<string, any>, docId: string, yearId: string): BuildingNotification {
  return {
    id: docId,
    scope: typeof data.scope === 'string' ? data.scope : WORKSPACE_ID,
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : DEFAULT_OPERATOR_UID,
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
    tipoDocumento: data.tipoDocumento || 'Notificação',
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
    _hydrated: true,
    _sourceVersion: 1,
    criadoEm: data.criadoEm || new Date().toISOString(),
    atualizadoEm: data.atualizadoEm || new Date().toISOString(),
  };
}

async function fetchServerOrCache(
  q: Query<DocumentData, DocumentData>
): Promise<QuerySnapshot<DocumentData, DocumentData>> {
  return getDocsFromServer(q).catch(() => getDocs(q));
}

export async function scanMigrationInventory(): Promise<MigrationInventoryReport> {
  const [
    v2ProcSnap,
    kpis,
    v1YearsSnap,
    minAndData,
    minVisData,
    txtTplData,
    funTplData,
    fiscalizacoes,
  ] = await Promise.all([
    fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
        where('scope', '==', WORKSPACE_ID)
      )
    ),
    fetchEstatisticasAnuaisOnce(true).catch(() => [] as ResumoAnualKPI[]),
    fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'years'),
        where('scope', '==', WORKSPACE_ID)
      )
    ).catch(() => null),
    fetchAllMinutasAndamentoV1AndV2(),
    fetchAllMinutasVistoriaV1AndV2(),
    fetchAllTextTemplatesV1AndV2(),
    fetchAllFunesbomTemplatesV1AndV2(),
    fetchAllFiscalizacoesOnce().catch(() => [] as FiscalizacaoRecord[]),
  ]);

  const v2IdsByYear = new Map<string, Set<string>>();
  v2ProcSnap.docs.forEach((d) => {
    const data = d.data() as Record<string, any>;
    const yr =
      typeof data.anoExercicio === 'string' && /^\d{4}$/.test(data.anoExercicio)
        ? data.anoExercicio
        : extractYear2014Plus(data as Partial<BuildingNotification>);
    if (!v2IdsByYear.has(yr)) v2IdsByYear.set(yr, new Set<string>());
    v2IdsByYear.get(yr)!.add(sanitizeDocId(d.id));
  });

  const legacyYearsSet = new Set<string>();
  v1YearsSnap?.docs.forEach((d) => {
    const yr = String(d.data()?.year || d.id);
    if (/^\d{4}$/.test(yr)) legacyYearsSet.add(yr);
  });

  const kpiYearsSet = new Set(kpis.map((k) => k.ano));
  const allYears = Array.from(
    new Set([...v2IdsByYear.keys(), ...legacyYearsSet, ...kpiYearsSet])
  )
    .filter((y) => /^\d{4}$/.test(y))
    .sort();

  const yearReports: YearMigrationInventory[] = [];
  let totalProcessosV1 = 0;
  let totalProcessosPending = 0;

  for (const year of allYears) {
    const v2Ids = v2IdsByYear.get(year) || new Set<string>();
    let v1Ids: string[] = [];
    if (legacyYearsSet.has(year)) {
      const snapV1 = await fetchServerOrCache(
        query(
          collection(db, 'workspaces', WORKSPACE_ID, 'years', year, 'notifications'),
          where('scope', '==', WORKSPACE_ID)
        )
      ).catch(() => null);
      v1Ids = snapV1 ? snapV1.docs.map((d) => sanitizeDocId(d.id)) : [];
    }

    const pending = v1Ids.filter((id) => !v2Ids.has(id)).length;
    totalProcessosV1 += v1Ids.length;
    totalProcessosPending += pending;

    yearReports.push({
      year,
      v1Count: v1Ids.length,
      v2Count: v2Ids.size,
      pendingMigrationCount: pending,
      kpiExists: kpiYearsSet.has(year),
    });
  }

  const v2MinutasIds = new Set([
    ...minAndData.v2.map((m) => sanitizeDocId(m.id)),
    ...minVisData.v2.map((m) => sanitizeDocId(m.id)),
  ]);
  const minutasPending =
    minAndData.v1.filter((m) => !v2MinutasIds.has(sanitizeDocId(m.id))).length +
    minVisData.v1.filter((m) => !v2MinutasIds.has(sanitizeDocId(m.id))).length;

  const v2ModelosIds = new Set([
    ...txtTplData.v2.map((t) => sanitizeDocId(t.id)),
    ...funTplData.v2.map((t) => sanitizeDocId(t.id)),
  ]);
  const modelosPending =
    txtTplData.v1.filter((t) => !v2ModelosIds.has(sanitizeDocId(t.id))).length +
    funTplData.v1.filter((t) => !v2ModelosIds.has(sanitizeDocId(t.id))).length;

  const fiscalizacoesPendingV2 = fiscalizacoes.filter(
    (f) => f.schemaVersion !== 2 || !Array.isArray(f.tokensBusca) || f.tokensBusca.length === 0
  ).length;

  const hasAnyLegacyV1Data =
    legacyYearsSet.size > 0 ||
    totalProcessosV1 > 0 ||
    minAndData.v1.length > 0 ||
    minVisData.v1.length > 0 ||
    txtTplData.v1.length > 0 ||
    funTplData.v1.length > 0;

  const allMigrated =
    totalProcessosPending === 0 &&
    minutasPending === 0 &&
    modelosPending === 0 &&
    fiscalizacoesPendingV2 === 0;

  return {
    scannedAt: new Date().toLocaleTimeString('pt-BR'),
    lastBackupAt: getLastBackupTimestamp(),
    years: yearReports,
    totalProcessosV1,
    totalProcessosV2: v2ProcSnap.size,
    totalProcessosPending,
    minutasAndamentoV1: minAndData.v1.length,
    minutasVistoriaV1: minVisData.v1.length,
    minutasV2: minAndData.v2.length + minVisData.v2.length,
    minutasPending,
    textTemplatesV1: txtTplData.v1.length,
    funesbomTemplatesV1: funTplData.v1.length,
    modelosV2: txtTplData.v2.length + funTplData.v2.length,
    modelosPending,
    fiscalizacoesTotal: fiscalizacoes.length,
    fiscalizacoesPendingV2,
    estatisticasAnuaisCount: kpis.length,
    hasAnyLegacyV1Data,
    allMigrated,
  };
}

export async function migrateLegacyProcessosYearToV2(
  uid: string,
  yearId: string,
  onProgress?: (ev: MigrationProgressEvent) => void
): Promise<{ migratedCount: number; totalInYear: number }> {
  await ensureWorkspaceRoot();
  await ensureYearBucket(uid, yearId);

  const [v1Snap, v2Snap, allFiscalizacoes] = await Promise.all([
    fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
        where('scope', '==', WORKSPACE_ID)
      )
    ).catch(() => null),
    fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
        where('scope', '==', WORKSPACE_ID),
        where('anoExercicio', '==', yearId)
      )
    ),
    fetchAllFiscalizacoesOnce().catch(() => [] as FiscalizacaoRecord[]),
  ]);

  const v2Ids = new Set(v2Snap.docs.map((d) => sanitizeDocId(d.id)));
  const v1Docs = v1Snap ? v1Snap.docs : [];
  const pendingDocs = v1Docs.filter((d) => !v2Ids.has(sanitizeDocId(d.id)));

  let migratedCount = 0;
  const total = pendingDocs.length;
  onProgress?.({ stage: `Processos ${yearId}`, completed: 0, total });

  const CONCURRENCY = 5;
  for (let i = 0; i < pendingDocs.length; i += CONCURRENCY) {
    const wave = pendingDocs.slice(i, i + CONCURRENCY);
    await Promise.all(
      wave.map(async (d) => {
        const rec = fromLegacyV1DocRaw(d.data(), d.id, yearId);
        await saveNotificationToFirestore(
          uid || rec.ownerUid || DEFAULT_OPERATOR_UID,
          { ...rec, id: sanitizeDocId(d.id), anoExercicio: yearId, _hydrated: true },
          false,
          yearId
        );
        migratedCount += 1;
        onProgress?.({ stage: `Processos ${yearId}`, completed: migratedCount, total });
      })
    );
  }

  // Recomputa KPI consolidado do exercício após migrar
  const updatedV2Snap = await fetchServerOrCache(
    query(
      collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
      where('scope', '==', WORKSPACE_ID),
      where('anoExercicio', '==', yearId)
    )
  );
  const v2List: BuildingNotification[] = updatedV2Snap.docs.map((d) =>
    fromFirestoreProcessoV2Doc(d.data(), d.id)
  );
  const kpi = computeResumoAnualKPI(
    yearId,
    WORKSPACE_ID,
    v2List,
    allFiscalizacoes,
    updatedV2Snap.size
  );
  await upsertResumoAnualKPI(kpi);

  return { migratedCount, totalInYear: updatedV2Snap.size };
}

export async function migrateLegacyMinutasToV2(
  uid: string,
  onProgress?: (ev: MigrationProgressEvent) => void
): Promise<number> {
  await ensureWorkspaceRoot();
  const [andData, visData] = await Promise.all([
    fetchAllMinutasAndamentoV1AndV2(),
    fetchAllMinutasVistoriaV1AndV2(),
  ]);

  const v2Ids = new Set([
    ...andData.v2.map((m) => sanitizeDocId(m.id)),
    ...visData.v2.map((m) => sanitizeDocId(m.id)),
  ]);

  const pendingItems: Array<MinutaAndamentoItem | MinutaVistoriaItem> = [
    ...andData.v1.filter((m) => !v2Ids.has(sanitizeDocId(m.id))),
    ...visData.v1.filter((m) => !v2Ids.has(sanitizeDocId(m.id))),
  ];

  const total = pendingItems.length;
  onProgress?.({ stage: 'Minutas Unificadas', completed: 0, total });
  if (total === 0) return 0;

  let completed = 0;
  const CONCURRENCY = 8;
  for (let i = 0; i < pendingItems.length; i += CONCURRENCY) {
    const wave = pendingItems.slice(i, i + CONCURRENCY);
    await Promise.all(
      wave.map(async (item) => {
        const safeId = sanitizeDocId(item.id);
        const ref = doc(db, 'workspaces', WORKSPACE_ID, 'minutas', safeId);
        const nowISO = new Date().toISOString();
        await setDoc(ref, {
          id: safeId,
          scope: WORKSPACE_ID,
          ownerUid: clampUtf8(item.ownerUid || uid || DEFAULT_OPERATOR_UID, 128),
          tipoMinuta: item.tipoMinuta,
          autorNome: clampUtf8(String(item.autorNome || '').trim() || 'Diretor de Análise', 160),
          processoId: clampUtf8(item.processoId || '', 128),
          processoNumero: clampUtf8(String(item.processoNumero || '').trim() || 'S/N', 64),
          anoExercicio: clampUtf8(item.anoExercicio || '', 4),
          edificacao: clampUtf8(item.edificacao || '', 300),
          tipoAcao: item.tipoAcao,
          instrucao: clampUtf8(item.instrucao || '', 4000),
          statusExecucao: item.statusExecucao,
          concluidoPor: clampUtf8(item.concluidoPor || '', 160),
          concluidoPorUid: clampUtf8(item.concluidoPorUid || '', 128),
          concluidoEm: clampUtf8(item.concluidoEm || '', 64),
          observacaoEquipe: clampUtf8(item.observacaoEquipe || '', 1000),
          arquivado: Boolean(item.arquivado),
          ordem: Math.min(1000000, Math.max(0, Math.round(item.ordem || 0))),
          schemaVersion: 2,
          criadoEm: clampUtf8(item.criadoEm || nowISO, 64),
          atualizadoEm: clampUtf8(item.atualizadoEm || nowISO, 64),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        completed += 1;
        onProgress?.({ stage: 'Minutas Unificadas', completed, total });
      })
    );
  }

  return completed;
}

export async function migrateLegacyModelosToV2(
  uid: string,
  onProgress?: (ev: MigrationProgressEvent) => void
): Promise<number> {
  await ensureWorkspaceRoot();
  const [txtData, funData] = await Promise.all([
    fetchAllTextTemplatesV1AndV2(),
    fetchAllFunesbomTemplatesV1AndV2(),
  ]);

  const v2Ids = new Set([
    ...txtData.v2.map((t) => sanitizeDocId(t.id)),
    ...funData.v2.map((t) => sanitizeDocId(t.id)),
  ]);

  const pending: Array<ProcessTextTemplate | FunesbomTemplate> = [
    ...txtData.v1.filter((t) => !v2Ids.has(sanitizeDocId(t.id))),
    ...funData.v1.filter((t) => !v2Ids.has(sanitizeDocId(t.id))),
  ];

  const total = pending.length;
  onProgress?.({ stage: 'Modelos Unificados', completed: 0, total });
  if (total === 0) return 0;

  let completed = 0;
  const CONCURRENCY = 8;
  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    const wave = pending.slice(i, i + CONCURRENCY);
    await Promise.all(
      wave.map(async (tpl) => {
        const safeId = sanitizeDocId(tpl.id);
        const ref = doc(db, 'workspaces', WORKSPACE_ID, 'modelos', safeId);
        const nowISO = new Date().toISOString();
        const isFunesbom = tpl.origemModulo === 'FUNESBOM';
        const titulo = clampUtf8(tpl.titulo.trim() || 'Modelo', 200);
        const conteudo = clampUtf8(tpl.conteudo.trim() || titulo, 12000);

        const payload: Record<string, unknown> = {
          id: safeId,
          scope: WORKSPACE_ID,
          ownerUid: clampUtf8(tpl.ownerUid || uid || DEFAULT_OPERATOR_UID, 128),
          origemModulo: isFunesbom ? 'FUNESBOM' : 'DGST_TEXTO',
          titulo,
          subtitulo: clampUtf8(tpl.subtitulo || '', 200),
          categoria: tpl.categoria || 'OUTRO',
          instrucaoImportante: clampUtf8(tpl.instrucaoImportante || '', 1000),
          conteudo,
          isPadrao: Boolean(tpl.isPadrao),
          ordem: Math.min(10000, Math.max(0, Math.round(tpl.ordem || 100))),
          schemaVersion: 2,
          criadoEm: clampUtf8(tpl.criadoEm || nowISO, 64),
          atualizadoEm: clampUtf8(tpl.atualizadoEm || nowISO, 64),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        if (isFunesbom) {
          const fun = tpl as FunesbomTemplate;
          if (fun.pdfPath) payload.pdfPath = clampUtf8(fun.pdfPath, 300);
          if (fun.pdfFileName) payload.pdfFileName = clampUtf8(fun.pdfFileName, 200);
        }

        await setDoc(ref, payload);
        completed += 1;
        onProgress?.({ stage: 'Modelos Unificados', completed, total });
      })
    );
  }

  return completed;
}

export async function backfillFiscalizacoesV2(
  _uid: string,
  onProgress?: (ev: MigrationProgressEvent) => void
): Promise<number> {
  const all = await fetchAllFiscalizacoesOnce();
  const pending = all.filter(
    (f) => f.schemaVersion !== 2 || !Array.isArray(f.tokensBusca) || f.tokensBusca.length === 0
  );
  const total = pending.length;
  onProgress?.({ stage: 'Fiscalizações V2', completed: 0, total });
  if (total === 0) return 0;

  let completed = 0;
  const nowISO = new Date().toISOString();
  const CONCURRENCY = 6;
  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    const wave = pending.slice(i, i + CONCURRENCY);
    await Promise.all(
      wave.map(async (rec) => {
        const safeId = sanitizeDocId(rec.id);
        const ref = doc(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId);
        const fields = buildUpdatableFiscalizacaoFields(rec, nowISO);
        await updateDoc(ref, {
          ...fields,
          updatedAt: serverTimestamp(),
        });
        completed += 1;
        onProgress?.({ stage: 'Fiscalizações V2', completed, total });
      })
    );
  }

  return completed;
}

export async function rebuildAllEstatisticasAnuais(
  onProgress?: (ev: MigrationProgressEvent) => void
): Promise<ResumoAnualKPI[]> {
  const [v2ProcSnap, fiscalizacoes, inventory] = await Promise.all([
    fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
        where('scope', '==', WORKSPACE_ID)
      )
    ),
    fetchAllFiscalizacoesOnce().catch(() => [] as FiscalizacaoRecord[]),
    scanMigrationInventory(),
  ]);

  const procsByYear = new Map<string, BuildingNotification[]>();
  v2ProcSnap.docs.forEach((d) => {
    const data = d.data() as Record<string, any>;
    const yr =
      typeof data.anoExercicio === 'string' && /^\d{4}$/.test(data.anoExercicio)
        ? data.anoExercicio
        : extractYear2014Plus(data as Partial<BuildingNotification>);
    const rec = fromFirestoreProcessoV2Doc(data, d.id);
    if (!procsByYear.has(yr)) procsByYear.set(yr, []);
    procsByYear.get(yr)!.push(rec);
  });

  const fiscYears = new Set<string>();
  fiscalizacoes.forEach((f) => {
    if (f.anoExpedicao && /^\d{4}$/.test(f.anoExpedicao)) fiscYears.add(f.anoExpedicao);
  });

  const allYears = Array.from(
    new Set([
      ...inventory.years.map((y) => y.year),
      ...procsByYear.keys(),
      ...fiscYears,
    ])
  )
    .filter((y) => /^\d{4}$/.test(y))
    .sort();

  const total = allYears.length;
  onProgress?.({ stage: 'Consolidando KPIs Anuais', completed: 0, total });

  const results: ResumoAnualKPI[] = [];
  for (let i = 0; i < allYears.length; i++) {
    const yr = allYears[i];
    const yrProcs = procsByYear.get(yr) || [];
    const kpi = computeResumoAnualKPI(yr, WORKSPACE_ID, yrProcs, fiscalizacoes, yrProcs.length);
    await upsertResumoAnualKPI(kpi);
    results.push(kpi);
    onProgress?.({ stage: 'Consolidando KPIs Anuais', completed: i + 1, total });
  }

  return results;
}

export interface DailyBudgetMigrationResult {
  usedWriteUnits: number;
  maxWriteUnits: number;
  migratedProcessos: number;
  migratedMinutas: number;
  migratedModelos: number;
  indexedFiscalizacoes: number;
  touchedYears: string[];
  stoppedByBudget: boolean;
}

export function estimateProcessoWriteUnits(rec: Pick<BuildingNotification, 'historico' | 'dadosDgst'>): number {
  const histUnits = Array.isArray(rec.historico) ? Math.min(500, rec.historico.length) : 0;
  const dgstUnits = hasHeavyDgstDossier(rec.dadosDgst) ? 2 : 0;
  return 2 + dgstUnits + histUnits;
}

export async function migrateSafeDailyBatchToV2(
  uid: string,
  maxWriteUnits = 19000,
  onProgress?: (ev: MigrationProgressEvent) => void
): Promise<DailyBudgetMigrationResult> {
  await ensureWorkspaceRoot();

  let usedWriteUnits = 0;
  let migratedMinutas = 0;
  let migratedModelos = 0;
  let indexedFiscalizacoes = 0;
  let migratedProcessos = 0;
  const touchedYears: string[] = [];
  let stoppedByBudget = false;

  // 1. Minutas & Modelos (baixo volume)
  if (usedWriteUnits + 50 <= maxWriteUnits) {
    migratedMinutas = await migrateLegacyMinutasToV2(uid, onProgress);
    usedWriteUnits += migratedMinutas;
  }
  if (usedWriteUnits + 50 <= maxWriteUnits) {
    migratedModelos = await migrateLegacyModelosToV2(uid, onProgress);
    usedWriteUnits += migratedModelos;
  }

  // 2. Fiscalizações V2 dentro do orçamento restante
  const allFisc = await fetchAllFiscalizacoesOnce().catch(() => [] as FiscalizacaoRecord[]);
  const pendingFisc = allFisc.filter(
    (f) => f.schemaVersion !== 2 || !Array.isArray(f.tokensBusca) || f.tokensBusca.length === 0
  );
  if (pendingFisc.length > 0 && usedWriteUnits + 2 <= maxWriteUnits) {
    const nowISO = new Date().toISOString();
    const totalFisc = pendingFisc.length;
    onProgress?.({ stage: 'Fiscalizações V2', completed: 0, total: totalFisc });
    const CONCURRENCY = 6;
    for (let i = 0; i < pendingFisc.length; i += CONCURRENCY) {
      const wave: FiscalizacaoRecord[] = [];
      for (const rec of pendingFisc.slice(i, i + CONCURRENCY)) {
        if (usedWriteUnits + 2 > maxWriteUnits) {
          stoppedByBudget = true;
          break;
        }
        usedWriteUnits += 2;
        wave.push(rec);
      }
      if (wave.length === 0) break;
      await Promise.all(
        wave.map(async (rec) => {
          const safeId = sanitizeDocId(rec.id);
          const ref = doc(db, 'workspaces', WORKSPACE_ID, 'fiscalizacoes', safeId);
          const fields = buildUpdatableFiscalizacaoFields(rec, nowISO);
          await updateDoc(ref, {
            ...fields,
            updatedAt: serverTimestamp(),
          });
          indexedFiscalizacoes += 1;
          onProgress?.({ stage: 'Fiscalizações V2', completed: indexedFiscalizacoes, total: totalFisc });
        })
      );
      if (stoppedByBudget) break;
    }
  }

  // 3. Processos (do ano mais recente para o mais antigo) dentro do orçamento
  if (!stoppedByBudget) {
    const inventory = await scanMigrationInventory();
    const pendingYears = inventory.years
      .filter((y) => y.pendingMigrationCount > 0)
      .map((y) => y.year)
      .sort((a, b) => b.localeCompare(a));

    for (const yearId of pendingYears) {
      await ensureYearBucket(uid, yearId);
      const [v1Snap, v2Snap] = await Promise.all([
        fetchServerOrCache(
          query(
            collection(db, 'workspaces', WORKSPACE_ID, 'years', yearId, 'notifications'),
            where('scope', '==', WORKSPACE_ID)
          )
        ).catch(() => null),
        fetchServerOrCache(
          query(
            collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
            where('scope', '==', WORKSPACE_ID),
            where('anoExercicio', '==', yearId)
          )
        ),
      ]);

      const v2Ids = new Set(v2Snap.docs.map((d) => sanitizeDocId(d.id)));
      const pendingDocs = (v1Snap ? v1Snap.docs : []).filter(
        (d) => !v2Ids.has(sanitizeDocId(d.id))
      );
      if (pendingDocs.length === 0) continue;

      let yearDone = 0;
      const yearTotal = pendingDocs.length;
      onProgress?.({ stage: `Processos ${yearId} (lote seguro)`, completed: 0, total: yearTotal });

      const CONCURRENCY = 5;
      let yearTouched = false;
      for (let i = 0; i < pendingDocs.length; i += CONCURRENCY) {
        const wave: Array<{ id: string; rec: BuildingNotification }> = [];
        for (const d of pendingDocs.slice(i, i + CONCURRENCY)) {
          const rec = fromLegacyV1DocRaw(d.data(), d.id, yearId);
          const cost = estimateProcessoWriteUnits(rec);
          if (usedWriteUnits + cost > maxWriteUnits) {
            stoppedByBudget = true;
            break;
          }
          usedWriteUnits += cost;
          wave.push({ id: d.id, rec });
        }
        if (wave.length === 0) break;

        await Promise.all(
          wave.map(async ({ id, rec }) => {
            await saveNotificationToFirestore(
              uid || rec.ownerUid || DEFAULT_OPERATOR_UID,
              { ...rec, id: sanitizeDocId(id), anoExercicio: yearId, _hydrated: true },
              false,
              yearId
            );
            migratedProcessos += 1;
            yearDone += 1;
            yearTouched = true;
            onProgress?.({
              stage: `Processos ${yearId} (lote seguro)`,
              completed: yearDone,
              total: yearTotal,
            });
          })
        );
        if (stoppedByBudget) break;
      }

      if (yearTouched) {
        touchedYears.push(yearId);
        const updatedV2Snap = await fetchServerOrCache(
          query(
            collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
            where('scope', '==', WORKSPACE_ID),
            where('anoExercicio', '==', yearId)
          )
        );
        const v2List: BuildingNotification[] = updatedV2Snap.docs.map((d) =>
          fromFirestoreProcessoV2Doc(d.data(), d.id)
        );
        const kpi = computeResumoAnualKPI(
          yearId,
          WORKSPACE_ID,
          v2List,
          allFisc,
          updatedV2Snap.size
        );
        await upsertResumoAnualKPI(kpi);
        usedWriteUnits += 1;
      }

      if (stoppedByBudget) break;
    }
  }

  return {
    usedWriteUnits,
    maxWriteUnits,
    migratedProcessos,
    migratedMinutas,
    migratedModelos,
    indexedFiscalizacoes,
    touchedYears,
    stoppedByBudget,
  };
}

export interface FullBackupPayloadV1AndV2 {
  exportadoEm: string;
  schemaBackup: 'V2+V1';
  workspace: string;
  projetoFirebase: string;
  databaseId: string;
  operadorEmail: string;
  operadorUid: string;
  estatisticasAnuais: ResumoAnualKPI[];
  processosV2: BuildingNotification[];
  processosV1LegadoPorAno: Record<string, BuildingNotification[]>;
  fiscalizacoes: FiscalizacaoRecord[];
  minutasV2: Array<MinutaAndamentoItem | MinutaVistoriaItem>;
  minutasV1Legado: {
    andamento: MinutaAndamentoItem[];
    vistoria: MinutaVistoriaItem[];
  };
  modelosV2: Array<ProcessTextTemplate | FunesbomTemplate>;
  modelosV1Legado: {
    textTemplates: ProcessTextTemplate[];
    funesbomTemplates: FunesbomTemplate[];
  };
}

export async function buildFullBackupPayloadV1AndV2(params: {
  uid: string;
  email: string;
  projectId: string;
  databaseId: string;
}): Promise<FullBackupPayloadV1AndV2> {
  const [
    v2ProcSnap,
    kpis,
    minAnd,
    minVis,
    txtTpl,
    funTpl,
    fiscalizacoes,
    v1YearsSnap,
  ] = await Promise.all([
    fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'processos'),
        where('scope', '==', WORKSPACE_ID)
      )
    ),
    fetchEstatisticasAnuaisOnce(true).catch(() => [] as ResumoAnualKPI[]),
    fetchAllMinutasAndamentoV1AndV2(),
    fetchAllMinutasVistoriaV1AndV2(),
    fetchAllTextTemplatesV1AndV2(),
    fetchAllFunesbomTemplatesV1AndV2(),
    fetchAllFiscalizacoesOnce().catch(() => [] as FiscalizacaoRecord[]),
    fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'years'),
        where('scope', '==', WORKSPACE_ID)
      )
    ).catch(() => null),
  ]);

  // Hidrata processos V2 para incluir subcoleções /historico e /dossie/dgst no backup completo
  const v2BaseList = v2ProcSnap.docs.map((d) => {
    const data = d.data() as Record<string, any>;
    const yr =
      typeof data.anoExercicio === 'string' && /^\d{4}$/.test(data.anoExercicio)
        ? data.anoExercicio
        : extractYear2014Plus(data as Partial<BuildingNotification>);
    return {
      ...fromLegacyV1DocRaw(data, d.id, yr),
      _hydrated: false,
      _sourceVersion: 2 as const,
      schemaVersion: 2 as const,
      temDossieDgst: Boolean(data.temDossieDgst),
      totalHistorico: typeof data.totalHistorico === 'number' ? data.totalHistorico : 0,
      ...(data.dgstResumo ? { dgstResumo: data.dgstResumo } : {}),
    } as BuildingNotification;
  });

  const hydratedProcessosV2: BuildingNotification[] = [];
  const CONCURRENCY = 6;
  for (let i = 0; i < v2BaseList.length; i += CONCURRENCY) {
    const wave = v2BaseList.slice(i, i + CONCURRENCY);
    const doneWave = await Promise.all(
      wave.map((item) => hydrateProcessoDetails(item, false).catch(() => item))
    );
    hydratedProcessosV2.push(...doneWave);
  }

  const processosV1PorAno: Record<string, BuildingNotification[]> = {};
  if (v1YearsSnap) {
    for (const yDoc of v1YearsSnap.docs) {
      const yr = String(yDoc.data()?.year || yDoc.id);
      if (!/^\d{4}$/.test(yr)) continue;
      const snap = await fetchServerOrCache(
        query(
          collection(db, 'workspaces', WORKSPACE_ID, 'years', yr, 'notifications'),
          where('scope', '==', WORKSPACE_ID)
        )
      ).catch(() => null);
      if (snap && !snap.empty) {
        processosV1PorAno[yr] = snap.docs.map((d) => fromLegacyV1DocRaw(d.data(), d.id, yr));
      }
    }
  }

  markBackupCompletedNow();

  return {
    exportadoEm: new Date().toISOString(),
    schemaBackup: 'V2+V1',
    workspace: WORKSPACE_ID,
    projetoFirebase: params.projectId,
    databaseId: params.databaseId,
    operadorEmail: params.email,
    operadorUid: params.uid,
    estatisticasAnuais: kpis,
    processosV2: hydratedProcessosV2,
    processosV1LegadoPorAno: processosV1PorAno,
    fiscalizacoes,
    minutasV2: [...minAnd.v2, ...minVis.v2],
    minutasV1Legado: {
      andamento: minAnd.v1,
      vistoria: minVis.v1,
    },
    modelosV2: [...txtTpl.v2, ...funTpl.v2],
    modelosV1Legado: {
      textTemplates: txtTpl.v1,
      funesbomTemplates: funTpl.v1,
    },
  };
}

async function deleteCollectionDocsInBatches(
  docs: Array<{ ref: ReturnType<typeof doc> }>
): Promise<number> {
  const CHUNK = 250;
  let removed = 0;
  for (let i = 0; i < docs.length; i += CHUNK) {
    const batch = writeBatch(db);
    const slice = docs.slice(i, i + CHUNK);
    slice.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    removed += slice.length;
  }
  return removed;
}

export async function purgeLegacyV1AfterVerification(
  onProgress?: (ev: MigrationProgressEvent) => void
): Promise<{ removedDocs: number }> {
  if (!getLastBackupTimestamp()) {
    throw new Error('Exporte primeiro o backup completo em JSON antes de limpar coleções legadas.');
  }

  const report = await scanMigrationInventory();
  if (!report.allMigrated) {
    throw new Error(
      'Ainda existem registros V1 pendentes de migração para V2. Conclua a migração antes de limpar o legado.'
    );
  }

  let removedDocs = 0;

  onProgress?.({ stage: 'Limpando processos V1 por ano', completed: 0, total: report.years.length });
  for (let i = 0; i < report.years.length; i++) {
    const yr = report.years[i].year;
    const snap = await fetchServerOrCache(
      query(
        collection(db, 'workspaces', WORKSPACE_ID, 'years', yr, 'notifications'),
        where('scope', '==', WORKSPACE_ID)
      )
    ).catch(() => null);
    if (snap && !snap.empty) {
      removedDocs += await deleteCollectionDocsInBatches(snap.docs);
    }
    await deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'years', yr)).catch(() => undefined);
    onProgress?.({ stage: 'Limpando processos V1 por ano', completed: i + 1, total: report.years.length });
  }

  const legacyTargets = [
    {
      label: 'Limpando minutasAndamento legado',
      q: query(collection(db, 'minutasAndamento'), where('scope', '==', WORKSPACE_ID)),
    },
    {
      label: 'Limpando minutasVistoria legado',
      q: query(collection(db, 'minutasVistoria'), where('scope', '==', WORKSPACE_ID)),
    },
    {
      label: 'Limpando textTemplates legado',
      q: query(
        collection(db, 'workspaces', WORKSPACE_ID, 'textTemplates'),
        where('scope', '==', WORKSPACE_ID)
      ),
    },
    {
      label: 'Limpando funesbomTemplates legado',
      q: query(
        collection(db, 'workspaces', WORKSPACE_ID, 'funesbomTemplates'),
        where('scope', '==', WORKSPACE_ID)
      ),
    },
  ];

  for (let idx = 0; idx < legacyTargets.length; idx++) {
    const target = legacyTargets[idx];
    onProgress?.({ stage: target.label, completed: idx, total: legacyTargets.length });
    const snap = await fetchServerOrCache(target.q).catch(() => null);
    if (snap && !snap.empty) {
      removedDocs += await deleteCollectionDocsInBatches(snap.docs);
    }
  }

  onProgress?.({
    stage: 'Limpeza concluída',
    completed: legacyTargets.length,
    total: legacyTargets.length,
  });

  return { removedDocs };
}
