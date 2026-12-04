/**
 * migrar-firestore-para-neon.ts
 *
 * Extrai TODOS os dados do Firestore do DGST e grava no Neon (schema dgst).
 * Seguro para rodar múltiplas vezes: usa ON CONFLICT DO NOTHING (não sobrescreve).
 *
 * Uso:
 *   npx tsx --env-file=.env.local scripts/migrar-firestore-para-neon.ts
 *   npx tsx --env-file=.env.local scripts/migrar-firestore-para-neon.ts --dry-run
 *
 * Requer no .env.local:
 *   FIREBASE_SERVICE_ACCOUNT_JSON  — service account do projeto durable-reflection-cv0ns
 *   BOLETIM_DATABASE_URL           — connection string do Neon (já configurada)
 */

import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });
dotenv.config({ path: '.env.local', override: true, quiet: true });

const DRY_RUN = process.argv.includes('--dry-run');

// ─── Firebase Admin ───────────────────────────────────────────────────────────

function initFirebase() {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON não definido.');
  const sa = JSON.parse(raw);
  if (typeof sa.private_key === 'string') sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  const app = getApps().length > 0 ? getApps()[0] : initializeApp({ credential: cert(sa) });
  // databaseId específico do projeto
  const dbId = 'ai-studio-sistemadecontrol-cf307934-2a12-401b-bd2d-3a20b6a00837';
  return getFirestore(app, dbId);
}

// ─── DDL — schema dgst no Neon ───────────────────────────────────────────────

const DDL = `
CREATE SCHEMA IF NOT EXISTS dgst;

-- Perfis de usuário (users/{uid})
CREATE TABLE IF NOT EXISTS dgst.user_profiles (
  uid            text PRIMARY KEY,
  email          text,
  display_name   text,
  rg             text,
  is_admin       boolean NOT NULL DEFAULT false,
  dados          jsonb   NOT NULL DEFAULT '{}',
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

-- Notificações / processos SST (users/{uid}/notifications/{id})
CREATE TABLE IF NOT EXISTS dgst.notifications (
  id             text PRIMARY KEY,
  owner_uid      text NOT NULL,
  ano_exercicio  text,
  tipo_documento text,
  status         text,
  dados          jsonb NOT NULL DEFAULT '{}',
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_owner_uid_idx ON dgst.notifications(owner_uid);

-- Fiscalizações (users/{uid}/fiscalizacoes/{id})
CREATE TABLE IF NOT EXISTS dgst.fiscalizacoes (
  id                  text PRIMARY KEY,
  owner_uid           text NOT NULL,
  codigo              integer NOT NULL DEFAULT 0,
  edificacao          text NOT NULL DEFAULT '',
  documento_cpf_cnpj  text NOT NULL DEFAULT '',
  endereco_completo   text NOT NULL DEFAULT '',
  municipio           text NOT NULL DEFAULT 'Não Informado',
  processo_vinculado  text NOT NULL DEFAULT '',
  status              text NOT NULL DEFAULT 'Notificação',
  data_expedicao      text NOT NULL DEFAULT '',
  data_validade       text NOT NULL DEFAULT '',
  ano_expedicao       text NOT NULL DEFAULT '',
  rg_fiscal           text NOT NULL DEFAULT '',
  fiscal_responsavel  text NOT NULL DEFAULT '',
  orgao_principal     text NOT NULL DEFAULT '',
  ultimo_numero_ato   text NOT NULL DEFAULT '',
  historico_atos      jsonb NOT NULL DEFAULT '[]',
  historico_texto     text NOT NULL DEFAULT '',
  redacao             text NOT NULL DEFAULT '',
  observacoes         text NOT NULL DEFAULT '',
  criado_em           timestamptz NOT NULL DEFAULT now(),
  atualizado_em       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fiscalizacoes_owner_uid_idx ON dgst.fiscalizacoes(owner_uid);
CREATE INDEX IF NOT EXISTS fiscalizacoes_codigo_idx    ON dgst.fiscalizacoes(codigo);

-- Minutas de andamento (minutasAndamento/{id})
CREATE TABLE IF NOT EXISTS dgst.minutas_andamento (
  id                 text PRIMARY KEY,
  scope              text NOT NULL DEFAULT 'sst_10gbm',
  owner_uid          text NOT NULL,
  autor_nome         text NOT NULL DEFAULT '',
  processo_id        text NOT NULL DEFAULT '',
  processo_numero    text NOT NULL DEFAULT '',
  ano_exercicio      text NOT NULL DEFAULT '',
  edificacao         text NOT NULL DEFAULT '',
  tipo_acao          text NOT NULL DEFAULT 'BILHETE',
  instrucao          text NOT NULL DEFAULT '',
  status_execucao    text NOT NULL DEFAULT 'PENDENTE',
  concluido_por      text NOT NULL DEFAULT '',
  concluido_por_uid  text NOT NULL DEFAULT '',
  concluido_em       text NOT NULL DEFAULT '',
  observacao_equipe  text NOT NULL DEFAULT '',
  arquivado          boolean NOT NULL DEFAULT false,
  ordem              integer NOT NULL DEFAULT 0,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS minutas_scope_idx ON dgst.minutas_andamento(scope);

-- Modelos de texto (users/{uid}/textTemplates/{id})
CREATE TABLE IF NOT EXISTS dgst.text_templates (
  id                    text PRIMARY KEY,
  owner_uid             text,
  titulo                text NOT NULL DEFAULT '',
  subtitulo             text NOT NULL DEFAULT '',
  categoria             text NOT NULL DEFAULT 'OUTRO',
  instrucao_importante  text NOT NULL DEFAULT '',
  conteudo              text NOT NULL DEFAULT '',
  is_padrao             boolean NOT NULL DEFAULT false,
  ordem                 integer NOT NULL DEFAULT 100,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  atualizado_em         timestamptz NOT NULL DEFAULT now()
);
`;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeDate(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return val;
  // Firestore Timestamp
  if (typeof (val as any)?.toDate === 'function') return (val as any).toDate();
  const d = new Date(String(val));
  return isNaN(d.getTime()) ? null : d;
}

function ts(val: unknown): string {
  return (safeDate(val) ?? new Date()).toISOString();
}

function str(val: unknown, max = 32000): string {
  if (val === null || val === undefined) return '';
  return String(val).slice(0, max);
}

// ─── Coleta do Firestore ──────────────────────────────────────────────────────

interface Extracted {
  profiles: any[];
  notifications: any[];
  fiscalizacoes: any[];
  minutas: any[];
  templates: any[];
  adminUids: Set<string>;
}

async function extractAll(db: FirebaseFirestore.Firestore): Promise<Extracted> {
  const result: Extracted = {
    profiles: [],
    notifications: [],
    fiscalizacoes: [],
    minutas: [],
    templates: [],
    adminUids: new Set(),
  };

  console.log('\n[1/5] Extraindo admins...');
  try {
    const adminSnap = await db.collection('admins').get();
    adminSnap.docs.forEach((d) => result.adminUids.add(d.id));
    console.log(`  → ${result.adminUids.size} admin(s): ${[...result.adminUids].join(', ')}`);
  } catch (e: any) {
    console.warn(`  ⚠ admins: ${e.message}`);
  }

  console.log('[2/5] Extraindo users/{uid} e subcoleções...');
  try {
    const usersSnap = await db.collection('users').get();
    console.log(`  → ${usersSnap.size} usuário(s) encontrado(s)`);

    for (const userDoc of usersSnap.docs) {
      const uid = userDoc.id;
      const profileData = userDoc.data() || {};

      result.profiles.push({
        uid,
        email: str(profileData.email, 320),
        display_name: str(profileData.displayName || profileData.display_name, 160),
        rg: str(profileData.rg, 40),
        is_admin: result.adminUids.has(uid) || Boolean(profileData.isAdmin),
        dados: profileData,
        criado_em: ts(profileData.createdAt || profileData.criadoEm),
        atualizado_em: ts(profileData.updatedAt || profileData.atualizadoEm),
      });

      // notifications
      try {
        const notifSnap = await db.collection('users').doc(uid).collection('notifications').get();
        for (const nd of notifSnap.docs) {
          const d = nd.data();
          result.notifications.push({
            id: `${uid}__${nd.id}`,
            owner_uid: uid,
            ano_exercicio: str(d.anoExercicio || d.ano, 4),
            tipo_documento: str(d.tipoDocumento || d.documentType || d.tipo, 80),
            status: str(d.status, 80),
            dados: d,
            criado_em: ts(d.createdAt || d.criadoEm),
            atualizado_em: ts(d.updatedAt || d.atualizadoEm),
          });
        }
      } catch (e: any) {
        console.warn(`  ⚠ users/${uid}/notifications: ${e.message}`);
      }

      // fiscalizacoes
      try {
        const fiscSnap = await db.collection('users').doc(uid).collection('fiscalizacoes').get();
        for (const fd of fiscSnap.docs) {
          const d = fd.data();
          result.fiscalizacoes.push({
            id: fd.id,
            owner_uid: uid,
            codigo: typeof d.codigo === 'number' ? d.codigo : 0,
            edificacao: str(d.edificacao, 300),
            documento_cpf_cnpj: str(d.documentoCpfCnpj, 40),
            endereco_completo: str(d.enderecoCompleto, 400),
            municipio: str(d.municipio || 'Não Informado', 120),
            processo_vinculado: str(d.processoVinculado, 120),
            status: str(d.status || 'Notificação', 80),
            data_expedicao: str(d.dataExpedicao, 40),
            data_validade: str(d.dataValidade, 40),
            ano_expedicao: str(d.anoExpedicao, 4),
            rg_fiscal: str(d.rgFiscal, 40),
            fiscal_responsavel: str(d.fiscalResponsavel, 160),
            orgao_principal: str(d.orgaoPrincipal, 40),
            ultimo_numero_ato: str(d.ultimoNumeroAto, 40),
            historico_atos: JSON.stringify(Array.isArray(d.historicoAtos) ? d.historicoAtos : []),
            historico_texto: str(d.historicoTexto, 2000),
            redacao: str(d.redacao, 4000),
            observacoes: str(d.observacoes, 2000),
            criado_em: ts(d.createdAt || d.criadoEm),
            atualizado_em: ts(d.updatedAt || d.atualizadoEm),
          });
        }
      } catch (e: any) {
        console.warn(`  ⚠ users/${uid}/fiscalizacoes: ${e.message}`);
      }

      // textTemplates
      try {
        const tplSnap = await db.collection('users').doc(uid).collection('textTemplates').get();
        for (const td of tplSnap.docs) {
          const d = td.data();
          result.templates.push({
            id: td.id,
            owner_uid: uid,
            titulo: str(d.titulo || 'Modelo sem título', 200),
            subtitulo: str(d.subtitulo, 200),
            categoria: str(d.categoria || 'OUTRO', 40),
            instrucao_importante: str(d.instrucaoImportante, 1000),
            conteudo: str(d.conteudo, 12000),
            is_padrao: Boolean(d.isPadrao),
            ordem: typeof d.ordem === 'number' ? d.ordem : 100,
            criado_em: ts(d.createdAt || d.criadoEm),
            atualizado_em: ts(d.updatedAt || d.atualizadoEm),
          });
        }
      } catch (e: any) {
        console.warn(`  ⚠ users/${uid}/textTemplates: ${e.message}`);
      }

      console.log(`  uid ${uid}: ${result.notifications.filter(n => n.owner_uid === uid).length} notif, ${result.fiscalizacoes.filter(f => f.owner_uid === uid).length} fisc, ${result.templates.filter(t => t.owner_uid === uid).length} modelos`);
    }
  } catch (e: any) {
    console.error(`  ✗ users: ${e.message}`);
  }

  console.log('[3/5] Extraindo minutasAndamento...');
  try {
    const minutasSnap = await db.collection('minutasAndamento').get();
    for (const md of minutasSnap.docs) {
      const d = md.data();
      result.minutas.push({
        id: md.id,
        scope: str(d.scope || 'sst_10gbm', 40),
        owner_uid: str(d.ownerUid, 128),
        autor_nome: str(d.autorNome, 160),
        processo_id: str(d.processoId, 128),
        processo_numero: str(d.processoNumero, 64),
        ano_exercicio: str(d.anoExercicio, 4),
        edificacao: str(d.edificacao, 300),
        tipo_acao: str(d.tipoAcao || 'BILHETE', 20),
        instrucao: str(d.instrucao, 4000),
        status_execucao: str(d.statusExecucao || 'PENDENTE', 20),
        concluido_por: str(d.concluidoPor, 160),
        concluido_por_uid: str(d.concluidoPorUid, 128),
        concluido_em: str(d.concluidoEm, 64),
        observacao_equipe: str(d.observacaoEquipe, 1000),
        arquivado: Boolean(d.arquivado),
        ordem: typeof d.ordem === 'number' ? d.ordem : 0,
        criado_em: ts(d.createdAt || d.criadoEm),
        atualizado_em: ts(d.updatedAt || d.atualizadoEm),
      });
    }
    console.log(`  → ${result.minutas.length} minuta(s)`);
  } catch (e: any) {
    console.warn(`  ⚠ minutasAndamento: ${e.message}`);
  }

  return result;
}

// ─── Gravação no Neon ─────────────────────────────────────────────────────────

async function insertBatch<T extends Record<string, unknown>>(
  client: pg.PoolClient,
  table: string,
  rows: T[],
  conflictCol = 'id'
): Promise<number> {
  if (rows.length === 0) return 0;
  const cols = Object.keys(rows[0]);
  let inserted = 0;
  const CHUNK = 50;

  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const values: unknown[] = [];
    const placeholders = chunk.map((row, ri) => {
      const params = cols.map((_, ci) => `$${ri * cols.length + ci + 1}`);
      cols.forEach((c) => values.push(row[c] ?? null));
      return `(${params.join(', ')})`;
    });

    const sql = `
      INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')})
      VALUES ${placeholders.join(',\n      ')}
      ON CONFLICT ("${conflictCol}") DO NOTHING
    `;
    const res = await client.query(sql, values);
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\n${'═'.repeat(60)}`);
  console.log('  Migração Firestore DGST → Neon (schema dgst)');
  if (DRY_RUN) console.log('  MODO DRY-RUN: nada será gravado no Neon');
  console.log(`${'═'.repeat(60)}`);

  // 1. Firebase
  console.log('\n[Init] Conectando ao Firestore...');
  const db = initFirebase();
  console.log('  ✓ Firestore conectado (projeto: durable-reflection-cv0ns)');

  // 2. Extrair
  const data = await extractAll(db);

  console.log('\n[Resumo da extração]');
  console.log(`  profiles:       ${data.profiles.length}`);
  console.log(`  notifications:  ${data.notifications.length}`);
  console.log(`  fiscalizacoes:  ${data.fiscalizacoes.length}`);
  console.log(`  minutas:        ${data.minutas.length}`);
  console.log(`  text_templates: ${data.templates.length}`);

  if (DRY_RUN) {
    console.log('\n✓ Dry-run concluído. Nenhum dado gravado.\n');
    process.exit(0);
  }

  // 3. Neon
  const url = (process.env.BOLETIM_DATABASE_URL || '').trim().replace(/^"|"$/g, '');
  if (!url) throw new Error('BOLETIM_DATABASE_URL não definido.');

  const pool = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10_000 });
  const client = await pool.connect();

  try {
    console.log('\n[4/5] Criando schema e tabelas no Neon (dgst)...');
    await client.query(DDL);
    console.log('  ✓ Schema dgst pronto');

    console.log('\n[5/5] Inserindo dados...');

    const pIns = await insertBatch(client, 'dgst.user_profiles', data.profiles, 'uid');
    console.log(`  user_profiles:    ${pIns} inserido(s) / ${data.profiles.length} total`);

    const nIns = await insertBatch(client, 'dgst.notifications', data.notifications);
    console.log(`  notifications:    ${nIns} inserido(s) / ${data.notifications.length} total`);

    const fIns = await insertBatch(client, 'dgst.fiscalizacoes', data.fiscalizacoes);
    console.log(`  fiscalizacoes:    ${fIns} inserido(s) / ${data.fiscalizacoes.length} total`);

    const mIns = await insertBatch(client, 'dgst.minutas_andamento', data.minutas);
    console.log(`  minutas_andamento:${mIns} inserido(s) / ${data.minutas.length} total`);

    const tIns = await insertBatch(client, 'dgst.text_templates', data.templates);
    console.log(`  text_templates:   ${tIns} inserido(s) / ${data.templates.length} total`);

    console.log(`\n${'═'.repeat(60)}`);
    console.log('  ✓ Migração concluída com sucesso!');
    console.log(`${'═'.repeat(60)}\n`);

  } finally {
    client.release();
    await pool.end();
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('\n✗ Erro fatal:', err.message);
  process.exit(1);
});
