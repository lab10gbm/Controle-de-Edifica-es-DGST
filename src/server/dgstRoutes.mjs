/**
 * dgstRoutes.mjs — Express routes for the dgst schema on Neon.
 *
 * All routes are protected only by their internal business logic (uid param).
 * Production hardening (JWT / session check) lives in the auth layer above this.
 *
 * Usage in server.mjs:
 *   import { createDgstRouter } from './src/server/dgstRoutes.mjs';
 *   import pg from 'pg';
 *   const { Pool } = pg;
 *   const pool = new Pool({ connectionString: process.env.BOLETIM_DATABASE_URL });
 *   app.use(createDgstRouter(pool));
 */

import { Router } from 'express';

// ─── helpers ────────────────────────────────────────────────────────────────

function safeUid(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 128) return null;
  if (!/^[a-zA-Z0-9_:.-]+$/.test(raw)) return null;
  return raw;
}

function safeYear(raw) {
  if (typeof raw !== 'string') return null;
  return /^\d{4}$/.test(raw) ? raw : null;
}

function safeId(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 128) return null;
  if (!/^[a-zA-Z0-9_:-]+$/.test(raw)) return null;
  return raw;
}

/** Middleware que aborta com 503 quando o pool não está configurado. */
function requirePool(pool, res) {
  if (!pool) {
    res.status(503).json({ error: 'NEON_UNAVAILABLE', message: 'BOLETIM_DATABASE_URL não configurada no servidor.' });
    return false;
  }
  return true;
}

/** Turn a Neon timestamptz into an ISO string (or fallback). */
function ts(val, fallback = new Date().toISOString()) {
  if (!val) return fallback;
  try { return new Date(val).toISOString(); } catch { return fallback; }
}

function handleDbError(err, res) {
  console.error('[dgstRoutes] DB error:', err?.message || err);
  const code = err?.code;
  // connection refused / timeout / ECONNREFUSED
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === '57P01' || code === '08006') {
    return res.status(503).json({ error: 'NEON_UNAVAILABLE', message: 'Banco de dados temporariamente indisponível.' });
  }
  return res.status(500).json({ error: 'DB_ERROR', message: err?.message || 'Erro interno.' });
}

// ─── row mappers ─────────────────────────────────────────────────────────────

function mapNotification(row) {
  let endereco = { logradouro: '', numero: '', bairro: '', municipio: '' };
  let proprietario = { nomeOuRazaoSocial: '', cpfOuCnpj: '', telefone: '', email: '' };
  try { if (row.endereco) endereco = JSON.parse(row.endereco); } catch {}
  try { if (row.proprietario) proprietario = JSON.parse(row.proprietario); } catch {}

  return {
    id: row.id,
    ownerUid: row.owner_uid,
    anoExercicio: row.ano_exercicio,
    numero: Number(row.numero) || 0,
    processo: row.processo || undefined,
    codigoDocumento: row.codigo_documento || 'S/N',
    edificacao: row.edificacao || '',
    requerente: row.requerente || '',
    requerenteCpfCnpj: row.requerente_cpf_cnpj || '',
    tipoProcesso: row.tipo_processo || '',
    origem: row.origem || '',
    status: row.status || 'EM ANÁLISE',
    tipoDocumento: row.tipo_documento || 'Notificação',
    obm: row.obm || '',
    dataExpedicao: row.data_expedicao || '',
    dataEntrada: row.data_entrada || '',
    dataValidade: row.data_validade ?? null,
    dataTramite: row.data_tramite ?? null,
    oculto: Boolean(row.oculto),
    detalhesSST: row.detalhes_sst || {},
    endereco,
    proprietario,
    fiscalResponsavel: row.fiscal_responsavel || '',
    matriculaFiscal: row.matricula_fiscal || '',
    processoAdministrativo: row.processo_administrativo || undefined,
    exigencias: (() => { try { return JSON.parse(row.exigencias || '[]'); } catch { return []; } })(),
    observacoes: row.observacoes || '',
    historico: row.historico || [],
    criadoEm: ts(row.criado_em),
    atualizadoEm: ts(row.atualizado_em),
  };
}

function mapFiscalizacao(row) {
  return {
    id: row.id,
    ownerUid: row.owner_uid,
    codigo: Number(row.codigo) || 0,
    edificacao: row.edificacao || '',
    documentoCpfCnpj: row.documento_cpf_cnpj || '',
    enderecoCompleto: row.endereco_completo || '',
    municipio: row.municipio || 'Não Informado',
    processoVinculado: row.processo_vinculado || '',
    status: row.status || 'Notificação',
    dataExpedicao: row.data_expedicao || '',
    dataValidade: row.data_validade || '',
    anoExpedicao: row.ano_expedicao || '',
    rgFiscal: row.rg_fiscal || '',
    fiscalResponsavel: row.fiscal_responsavel || '',
    orgaoPrincipal: row.orgao_principal || '',
    ultimoNumeroAto: row.ultimo_numero_ato || '',
    historicoAtos: row.historico_atos || [],
    historicoTexto: row.historico_texto || '',
    redacao: row.redacao || '',
    observacoes: row.observacoes || '',
    criadoEm: ts(row.criado_em),
    atualizadoEm: ts(row.atualizado_em),
  };
}

function mapMinuta(row) {
  return {
    id: row.id,
    scope: row.scope || 'sst_10gbm',
    ownerUid: row.owner_uid,
    autorNome: row.autor_nome || '',
    processoId: row.processo_id || '',
    processoNumero: row.processo_numero || '',
    anoExercicio: row.ano_exercicio || '',
    edificacao: row.edificacao || '',
    tipoAcao: row.tipo_acao || 'BILHETE',
    instrucao: row.instrucao || '',
    statusExecucao: row.status_execucao || 'PENDENTE',
    concluidoPor: row.concluido_por || '',
    concluidoPorUid: row.concluido_por_uid || '',
    concluidoEm: row.concluido_em || '',
    observacaoEquipe: row.observacao_equipe || '',
    arquivado: Boolean(row.arquivado),
    ordem: Number(row.ordem) || 0,
    criadoEm: ts(row.criado_em),
    atualizadoEm: ts(row.atualizado_em),
  };
}

function mapTemplate(row) {
  return {
    id: row.id,
    ownerUid: row.owner_uid || undefined,
    titulo: row.titulo || 'Modelo sem título',
    subtitulo: row.subtitulo || '',
    categoria: row.categoria || 'OUTRO',
    instrucaoImportante: row.instrucao_importante || '',
    conteudo: row.conteudo || '',
    isPadrao: Boolean(row.is_padrao),
    ordem: Number(row.ordem) || 100,
    criadoEm: ts(row.criado_em),
    atualizadoEm: ts(row.atualizado_em),
  };
}

// ─── router factory ───────────────────────────────────────────────────────────

export function createDgstRouter(pool) {

  const r = Router();

  // Rejeita toda rota /api/dgst/* imediatamente se o pool não estiver disponível
  r.use('/api/dgst', (_req, res, next) => {
    if (!pool) {
      return res.status(503).json({ error: 'NEON_UNAVAILABLE', message: 'BOLETIM_DATABASE_URL não configurada no servidor.' });
    }
    next();
  });

  // ══════════════════════════════════════════════════════
  // NOTIFICATIONS
  // ══════════════════════════════════════════════════════

  /** GET /api/dgst/years?uid=... */
  r.get('/api/dgst/years', async (req, res) => {
    const uid = safeUid(req.query.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    try {
      const { rows } = await pool.query(
        `SELECT DISTINCT ano_exercicio AS year FROM dgst.notifications WHERE owner_uid = $1 ORDER BY year`,
        [uid]
      );
      return res.json(rows.map(r => r.year));
    } catch (err) { return handleDbError(err, res); }
  });

  /** GET /api/dgst/notifications?uid=...&year=... (year=TODOS returns all) */
  r.get('/api/dgst/notifications', async (req, res) => {
    const uid = safeUid(req.query.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const year = req.query.year;
    try {
      let rows;
      if (!year || year === 'TODOS') {
        ({ rows } = await pool.query(
          `SELECT * FROM dgst.notifications WHERE owner_uid = $1 ORDER BY numero`,
          [uid]
        ));
      } else {
        const yr = safeYear(year);
        if (!yr) return res.status(400).json({ error: 'INVALID_YEAR' });
        ({ rows } = await pool.query(
          `SELECT * FROM dgst.notifications WHERE owner_uid = $1 AND ano_exercicio = $2 ORDER BY numero`,
          [uid, yr]
        ));
      }
      return res.json(rows.map(mapNotification));
    } catch (err) { return handleDbError(err, res); }
  });

  /** POST /api/dgst/notifications — upsert */
  r.post('/api/dgst/notifications', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const uid = safeUid(body.ownerUid || body.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const record = body.record || body;
    const id = safeId(record.id);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    const nowISO = new Date().toISOString();
    try {
      await pool.query(`
        INSERT INTO dgst.notifications (
          id, owner_uid, ano_exercicio, numero, processo, codigo_documento, edificacao,
          requerente, requerente_cpf_cnpj, tipo_processo, origem, status, tipo_documento,
          obm, data_expedicao, data_entrada, data_validade, data_tramite, oculto,
          detalhes_sst, endereco, proprietario, fiscal_responsavel, matricula_fiscal,
          processo_administrativo, exigencias, observacoes, historico, criado_em, atualizado_em
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
          $20::jsonb,$21,$22,$23,$24,$25,$26,$27,$28::jsonb,
          COALESCE($29::timestamptz, NOW()), NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          owner_uid = EXCLUDED.owner_uid,
          ano_exercicio = EXCLUDED.ano_exercicio,
          numero = EXCLUDED.numero,
          processo = EXCLUDED.processo,
          codigo_documento = EXCLUDED.codigo_documento,
          edificacao = EXCLUDED.edificacao,
          requerente = EXCLUDED.requerente,
          requerente_cpf_cnpj = EXCLUDED.requerente_cpf_cnpj,
          tipo_processo = EXCLUDED.tipo_processo,
          origem = EXCLUDED.origem,
          status = EXCLUDED.status,
          tipo_documento = EXCLUDED.tipo_documento,
          obm = EXCLUDED.obm,
          data_expedicao = EXCLUDED.data_expedicao,
          data_entrada = EXCLUDED.data_entrada,
          data_validade = EXCLUDED.data_validade,
          data_tramite = EXCLUDED.data_tramite,
          oculto = EXCLUDED.oculto,
          detalhes_sst = EXCLUDED.detalhes_sst,
          endereco = EXCLUDED.endereco,
          proprietario = EXCLUDED.proprietario,
          fiscal_responsavel = EXCLUDED.fiscal_responsavel,
          matricula_fiscal = EXCLUDED.matricula_fiscal,
          processo_administrativo = EXCLUDED.processo_administrativo,
          exigencias = EXCLUDED.exigencias,
          observacoes = EXCLUDED.observacoes,
          historico = EXCLUDED.historico,
          atualizado_em = NOW()
      `, [
        id,
        uid,
        record.anoExercicio || String(new Date().getFullYear()),
        String(record.numero ?? '0'),
        record.processo ?? null,
        record.codigoDocumento || 'S/N',
        record.edificacao || '',
        record.requerente || '',
        record.requerenteCpfCnpj || '',
        record.tipoProcesso || '',
        record.origem || '',
        record.status || 'EM ANÁLISE',
        record.tipoDocumento || 'Notificação',
        record.obm || '',
        record.dataExpedicao || '',
        record.dataEntrada || '',
        record.dataValidade ?? null,
        record.dataTramite ?? null,
        Boolean(record.oculto),
        JSON.stringify(record.detalhesSST || {}),
        JSON.stringify(record.endereco || { logradouro: '', numero: '', bairro: '', municipio: '' }),
        JSON.stringify(record.proprietario || { nomeOuRazaoSocial: '', cpfOuCnpj: '', telefone: '', email: '' }),
        record.fiscalResponsavel || '',
        record.matriculaFiscal || '',
        record.processoAdministrativo ?? null,
        JSON.stringify(record.exigencias || []),
        record.observacoes || '',
        JSON.stringify(record.historico || []),
        record.criadoEm ? new Date(record.criadoEm).toISOString() : null,
      ]);
      return res.status(200).json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** DELETE /api/dgst/notifications/:id */
  r.delete('/api/dgst/notifications/:id', async (req, res) => {
    const id = safeId(req.params.id);
    const uid = safeUid(req.query.uid);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    try {
      const whereUid = uid ? ' AND owner_uid = $2' : '';
      const params = uid ? [id, uid] : [id];
      await pool.query(`DELETE FROM dgst.notifications WHERE id = $1${whereUid}`, params);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** PATCH /api/dgst/notifications/:id — update historico + detalhes_sst */
  r.patch('/api/dgst/notifications/:id', async (req, res) => {
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    const body = req.body;
    try {
      await pool.query(
        `UPDATE dgst.notifications SET historico = $1::jsonb, detalhes_sst = $2::jsonb, atualizado_em = NOW() WHERE id = $3`,
        [
          JSON.stringify(body.historico || []),
          JSON.stringify(body.detalhesSST || {}),
          id,
        ]
      );
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** DELETE /api/dgst/notifications?uid=...&year=... — clear by uid+year */
  r.delete('/api/dgst/notifications', async (req, res) => {
    const uid = safeUid(req.query.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const year = req.query.year;
    try {
      let result;
      if (year && year !== 'TODOS') {
        const yr = safeYear(year);
        if (!yr) return res.status(400).json({ error: 'INVALID_YEAR' });
        ({ rowCount: result } = await pool.query(
          `DELETE FROM dgst.notifications WHERE owner_uid = $1 AND ano_exercicio = $2`,
          [uid, yr]
        ));
      } else {
        ({ rowCount: result } = await pool.query(
          `DELETE FROM dgst.notifications WHERE owner_uid = $1`,
          [uid]
        ));
      }
      return res.json({ ok: true, deleted: result || 0 });
    } catch (err) { return handleDbError(err, res); }
  });

  /** POST /api/dgst/notifications/batch — batch upsert */
  r.post('/api/dgst/notifications/batch', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const uid = safeUid(body.uid || body.ownerUid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const records = Array.isArray(body.records) ? body.records : [];
    const replaceExisting = Boolean(body.replace);
    const year = body.year;

    try {
      if (replaceExisting) {
        // Determine years to wipe based on the records being imported
        const yearsInBatch = new Set();
        for (const rec of records) {
          const y = rec.anoExercicio || year;
          if (y && /^\d{4}$/.test(y)) yearsInBatch.add(y);
        }
        for (const yr of yearsInBatch) {
          await pool.query(`DELETE FROM dgst.notifications WHERE owner_uid = $1 AND ano_exercicio = $2`, [uid, yr]);
        }
        if (yearsInBatch.size === 0 && year && year !== 'TODOS') {
          await pool.query(`DELETE FROM dgst.notifications WHERE owner_uid = $1 AND ano_exercicio = $2`, [uid, year]);
        }
      }

      const nowISO = new Date().toISOString();
      const CHUNK = 50;
      let imported = 0;

      for (let i = 0; i < records.length; i += CHUNK) {
        const chunk = records.slice(i, i + CHUNK);
        // Build multi-row upsert
        const values = [];
        const params = [];
        let p = 1;
        for (const rec of chunk) {
          const id = safeId(rec.id) || `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          values.push(`($${p},$${p+1},$${p+2},$${p+3},$${p+4},$${p+5},$${p+6},$${p+7},$${p+8},$${p+9},$${p+10},$${p+11},$${p+12},$${p+13},$${p+14},$${p+15},$${p+16},$${p+17},$${p+18},$${p+19}::jsonb,$${p+20},$${p+21},$${p+22},$${p+23},$${p+24},$${p+25},$${p+26},$${p+27}::jsonb,COALESCE($${p+28}::timestamptz,NOW()),NOW())`);
          params.push(
            id, uid,
            rec.anoExercicio || String(new Date().getFullYear()),
            String(rec.numero ?? '0'),
            rec.processo ?? null,
            rec.codigoDocumento || 'S/N',
            rec.edificacao || '',
            rec.requerente || '',
            rec.requerenteCpfCnpj || '',
            rec.tipoProcesso || '',
            rec.origem || '',
            rec.status || 'EM ANÁLISE',
            rec.tipoDocumento || 'Notificação',
            rec.obm || '',
            rec.dataExpedicao || '',
            rec.dataEntrada || '',
            rec.dataValidade ?? null,
            rec.dataTramite ?? null,
            Boolean(rec.oculto),
            JSON.stringify(rec.detalhesSST || {}),
            JSON.stringify(rec.endereco || { logradouro: '', numero: '', bairro: '', municipio: '' }),
            JSON.stringify(rec.proprietario || { nomeOuRazaoSocial: '', cpfOuCnpj: '', telefone: '', email: '' }),
            rec.fiscalResponsavel || '',
            rec.matriculaFiscal || '',
            rec.processoAdministrativo ?? null,
            JSON.stringify(rec.exigencias || []),
            rec.observacoes || '',
            JSON.stringify(rec.historico || []),
            rec.criadoEm ? new Date(rec.criadoEm).toISOString() : null,
          );
          p += 29;
        }

        await pool.query(`
          INSERT INTO dgst.notifications (
            id, owner_uid, ano_exercicio, numero, processo, codigo_documento, edificacao,
            requerente, requerente_cpf_cnpj, tipo_processo, origem, status, tipo_documento,
            obm, data_expedicao, data_entrada, data_validade, data_tramite, oculto,
            detalhes_sst, endereco, proprietario, fiscal_responsavel, matricula_fiscal,
            processo_administrativo, exigencias, observacoes, historico, criado_em, atualizado_em
          ) VALUES ${values.join(',')}
          ON CONFLICT (id) DO UPDATE SET
            owner_uid = EXCLUDED.owner_uid, ano_exercicio = EXCLUDED.ano_exercicio,
            numero = EXCLUDED.numero, processo = EXCLUDED.processo,
            codigo_documento = EXCLUDED.codigo_documento, edificacao = EXCLUDED.edificacao,
            requerente = EXCLUDED.requerente, requerente_cpf_cnpj = EXCLUDED.requerente_cpf_cnpj,
            tipo_processo = EXCLUDED.tipo_processo, origem = EXCLUDED.origem,
            status = EXCLUDED.status, tipo_documento = EXCLUDED.tipo_documento,
            obm = EXCLUDED.obm, data_expedicao = EXCLUDED.data_expedicao,
            data_entrada = EXCLUDED.data_entrada, data_validade = EXCLUDED.data_validade,
            data_tramite = EXCLUDED.data_tramite, oculto = EXCLUDED.oculto,
            detalhes_sst = EXCLUDED.detalhes_sst, endereco = EXCLUDED.endereco,
            proprietario = EXCLUDED.proprietario, fiscal_responsavel = EXCLUDED.fiscal_responsavel,
            matricula_fiscal = EXCLUDED.matricula_fiscal,
            processo_administrativo = EXCLUDED.processo_administrativo,
            exigencias = EXCLUDED.exigencias, observacoes = EXCLUDED.observacoes,
            historico = EXCLUDED.historico, atualizado_em = NOW()
        `, params);

        imported += chunk.length;
      }

      const yearsTouched = [...new Set(records.map(r => r.anoExercicio || year).filter(Boolean))].sort();
      return res.json({ ok: true, importedCount: imported, yearsTouched });
    } catch (err) { return handleDbError(err, res); }
  });

  /** PATCH /api/dgst/notifications/correlation — bulk update processo_vinculado / detalhes_sst */
  r.patch('/api/dgst/notifications/correlation', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const uid = safeUid(body.uid || body.ownerUid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const updates = Array.isArray(body.updates) ? body.updates : [];
    const creates = Array.isArray(body.creates) ? body.creates : [];

    try {
      let updatedCount = 0;
      let createdCount = 0;
      const yearsTouched = new Set();

      for (const rec of updates) {
        const id = safeId(rec.id);
        if (!id) continue;
        const yr = rec.anoExercicio || String(new Date().getFullYear());
        yearsTouched.add(yr);
        await pool.query(
          `UPDATE dgst.notifications SET detalhes_sst = $1::jsonb, historico = $2::jsonb, atualizado_em = NOW() WHERE id = $3 AND owner_uid = $4`,
          [JSON.stringify(rec.detalhesSST || {}), JSON.stringify(rec.historico || []), id, uid]
        );
        updatedCount++;
      }

      for (const rec of creates) {
        const id = safeId(rec.id) || `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const yr = rec.anoExercicio || String(new Date().getFullYear());
        yearsTouched.add(yr);
        await pool.query(`
          INSERT INTO dgst.notifications (
            id, owner_uid, ano_exercicio, numero, processo, codigo_documento, edificacao,
            requerente, requerente_cpf_cnpj, tipo_processo, origem, status, tipo_documento,
            obm, data_expedicao, data_entrada, data_validade, data_tramite, oculto,
            detalhes_sst, endereco, proprietario, fiscal_responsavel, matricula_fiscal,
            processo_administrativo, exigencias, observacoes, historico, criado_em, atualizado_em
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21,$22,$23,$24,$25,$26,$27,$28::jsonb,NOW(),NOW())
          ON CONFLICT (id) DO UPDATE SET detalhes_sst = EXCLUDED.detalhes_sst, historico = EXCLUDED.historico, atualizado_em = NOW()
        `, [
          id, uid, yr,
          String(rec.numero ?? '0'),
          rec.processo ?? null,
          rec.codigoDocumento || 'S/N',
          rec.edificacao || '',
          rec.requerente || '',
          rec.requerenteCpfCnpj || '',
          rec.tipoProcesso || '',
          rec.origem || '',
          rec.status || 'EM ANÁLISE',
          rec.tipoDocumento || 'Notificação',
          rec.obm || '',
          rec.dataExpedicao || '',
          rec.dataEntrada || '',
          rec.dataValidade ?? null,
          rec.dataTramite ?? null,
          Boolean(rec.oculto),
          JSON.stringify(rec.detalhesSST || {}),
          JSON.stringify(rec.endereco || { logradouro: '', numero: '', bairro: '', municipio: '' }),
          JSON.stringify(rec.proprietario || { nomeOuRazaoSocial: '', cpfOuCnpj: '', telefone: '', email: '' }),
          rec.fiscalResponsavel || '',
          rec.matriculaFiscal || '',
          rec.processoAdministrativo ?? null,
          JSON.stringify(rec.exigencias || []),
          rec.observacoes || '',
          JSON.stringify(rec.historico || []),
        ]);
        createdCount++;
      }

      return res.json({ ok: true, updatedCount, createdCount, yearsTouched: [...yearsTouched].sort() });
    } catch (err) { return handleDbError(err, res); }
  });

  // ══════════════════════════════════════════════════════
  // FISCALIZACOES
  // ══════════════════════════════════════════════════════

  /** GET /api/dgst/fiscalizacoes?uid=... */
  r.get('/api/dgst/fiscalizacoes', async (req, res) => {
    const uid = safeUid(req.query.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    try {
      const { rows } = await pool.query(
        `SELECT * FROM dgst.fiscalizacoes WHERE owner_uid = $1 ORDER BY codigo`,
        [uid]
      );
      return res.json(rows.map(mapFiscalizacao));
    } catch (err) { return handleDbError(err, res); }
  });

  /** POST /api/dgst/fiscalizacoes — upsert */
  r.post('/api/dgst/fiscalizacoes', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const uid = safeUid(body.ownerUid || body.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const record = body.record || body;
    const id = safeId(record.id);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    try {
      await pool.query(`
        INSERT INTO dgst.fiscalizacoes (
          id, owner_uid, codigo, edificacao, documento_cpf_cnpj, endereco_completo,
          municipio, processo_vinculado, status, data_expedicao, data_validade,
          ano_expedicao, rg_fiscal, fiscal_responsavel, orgao_principal,
          ultimo_numero_ato, historico_atos, historico_texto, redacao, observacoes,
          criado_em, atualizado_em
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,COALESCE($21::timestamptz,NOW()),NOW())
        ON CONFLICT (id) DO UPDATE SET
          owner_uid = EXCLUDED.owner_uid, codigo = EXCLUDED.codigo,
          edificacao = EXCLUDED.edificacao, documento_cpf_cnpj = EXCLUDED.documento_cpf_cnpj,
          endereco_completo = EXCLUDED.endereco_completo, municipio = EXCLUDED.municipio,
          processo_vinculado = EXCLUDED.processo_vinculado, status = EXCLUDED.status,
          data_expedicao = EXCLUDED.data_expedicao, data_validade = EXCLUDED.data_validade,
          ano_expedicao = EXCLUDED.ano_expedicao, rg_fiscal = EXCLUDED.rg_fiscal,
          fiscal_responsavel = EXCLUDED.fiscal_responsavel, orgao_principal = EXCLUDED.orgao_principal,
          ultimo_numero_ato = EXCLUDED.ultimo_numero_ato, historico_atos = EXCLUDED.historico_atos,
          historico_texto = EXCLUDED.historico_texto, redacao = EXCLUDED.redacao,
          observacoes = EXCLUDED.observacoes, atualizado_em = NOW()
      `, [
        id, uid,
        Number(record.codigo) || 0,
        record.edificacao || '',
        record.documentoCpfCnpj || '',
        record.enderecoCompleto || '',
        record.municipio || 'Não Informado',
        record.processoVinculado || '',
        record.status || 'Notificação',
        record.dataExpedicao || '',
        record.dataValidade || '',
        record.anoExpedicao || '',
        record.rgFiscal || '',
        record.fiscalResponsavel || '',
        record.orgaoPrincipal || '',
        record.ultimoNumeroAto || '',
        JSON.stringify(record.historicoAtos || []),
        record.historicoTexto || '',
        record.redacao || '',
        record.observacoes || '',
        record.criadoEm ? new Date(record.criadoEm).toISOString() : null,
      ]);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** DELETE /api/dgst/fiscalizacoes/:id */
  r.delete('/api/dgst/fiscalizacoes/:id', async (req, res) => {
    const id = safeId(req.params.id);
    const uid = safeUid(req.query.uid);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    try {
      const whereUid = uid ? ' AND owner_uid = $2' : '';
      const params = uid ? [id, uid] : [id];
      await pool.query(`DELETE FROM dgst.fiscalizacoes WHERE id = $1${whereUid}`, params);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** DELETE /api/dgst/fiscalizacoes?uid=... — clear all for uid */
  r.delete('/api/dgst/fiscalizacoes', async (req, res) => {
    const uid = safeUid(req.query.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    try {
      const { rowCount } = await pool.query(`DELETE FROM dgst.fiscalizacoes WHERE owner_uid = $1`, [uid]);
      return res.json({ ok: true, deleted: rowCount || 0 });
    } catch (err) { return handleDbError(err, res); }
  });

  /** POST /api/dgst/fiscalizacoes/batch */
  r.post('/api/dgst/fiscalizacoes/batch', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const uid = safeUid(body.uid || body.ownerUid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const records = Array.isArray(body.records) ? body.records : [];
    const replaceExisting = Boolean(body.replace);

    try {
      if (replaceExisting) {
        await pool.query(`DELETE FROM dgst.fiscalizacoes WHERE owner_uid = $1`, [uid]);
      }

      const CHUNK = 50;
      let imported = 0;

      for (let i = 0; i < records.length; i += CHUNK) {
        const chunk = records.slice(i, i + CHUNK);
        const values = [];
        const params = [];
        let p = 1;
        for (const rec of chunk) {
          const id = safeId(rec.id) || `fisc-${String(rec.codigo || 0).padStart(4, '0')}-${Date.now()}`;
          values.push(`($${p},$${p+1},$${p+2},$${p+3},$${p+4},$${p+5},$${p+6},$${p+7},$${p+8},$${p+9},$${p+10},$${p+11},$${p+12},$${p+13},$${p+14},$${p+15},$${p+16}::jsonb,$${p+17},$${p+18},$${p+19},COALESCE($${p+20}::timestamptz,NOW()),NOW())`);
          params.push(
            id, uid,
            Number(rec.codigo) || 0,
            rec.edificacao || '',
            rec.documentoCpfCnpj || '',
            rec.enderecoCompleto || '',
            rec.municipio || 'Não Informado',
            rec.processoVinculado || '',
            rec.status || 'Notificação',
            rec.dataExpedicao || '',
            rec.dataValidade || '',
            rec.anoExpedicao || '',
            rec.rgFiscal || '',
            rec.fiscalResponsavel || '',
            rec.orgaoPrincipal || '',
            rec.ultimoNumeroAto || '',
            JSON.stringify(rec.historicoAtos || []),
            rec.historicoTexto || '',
            rec.redacao || '',
            rec.observacoes || '',
            rec.criadoEm ? new Date(rec.criadoEm).toISOString() : null,
          );
          p += 21;
        }

        await pool.query(`
          INSERT INTO dgst.fiscalizacoes (
            id, owner_uid, codigo, edificacao, documento_cpf_cnpj, endereco_completo,
            municipio, processo_vinculado, status, data_expedicao, data_validade,
            ano_expedicao, rg_fiscal, fiscal_responsavel, orgao_principal,
            ultimo_numero_ato, historico_atos, historico_texto, redacao, observacoes,
            criado_em, atualizado_em
          ) VALUES ${values.join(',')}
          ON CONFLICT (id) DO UPDATE SET
            codigo = EXCLUDED.codigo, edificacao = EXCLUDED.edificacao,
            documento_cpf_cnpj = EXCLUDED.documento_cpf_cnpj, endereco_completo = EXCLUDED.endereco_completo,
            municipio = EXCLUDED.municipio, processo_vinculado = EXCLUDED.processo_vinculado,
            status = EXCLUDED.status, data_expedicao = EXCLUDED.data_expedicao,
            data_validade = EXCLUDED.data_validade, ano_expedicao = EXCLUDED.ano_expedicao,
            rg_fiscal = EXCLUDED.rg_fiscal, fiscal_responsavel = EXCLUDED.fiscal_responsavel,
            orgao_principal = EXCLUDED.orgao_principal, ultimo_numero_ato = EXCLUDED.ultimo_numero_ato,
            historico_atos = EXCLUDED.historico_atos, historico_texto = EXCLUDED.historico_texto,
            redacao = EXCLUDED.redacao, observacoes = EXCLUDED.observacoes, atualizado_em = NOW()
        `, params);

        imported += chunk.length;
      }

      return res.json({ ok: true, importedCount: imported });
    } catch (err) { return handleDbError(err, res); }
  });

  // ══════════════════════════════════════════════════════
  // MINUTAS DE ANDAMENTO
  // ══════════════════════════════════════════════════════

  /** GET /api/dgst/minutas */
  r.get('/api/dgst/minutas', async (req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT * FROM dgst.minutas_andamento WHERE scope = 'sst_10gbm' ORDER BY arquivado ASC, status_execucao DESC, ordem DESC, criado_em DESC`
      );
      return res.json(rows.map(mapMinuta));
    } catch (err) { return handleDbError(err, res); }
  });

  /** POST /api/dgst/minutas — create */
  r.post('/api/dgst/minutas', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const id = safeId(body.id) || `minuta-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const uid = safeUid(body.ownerUid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    try {
      await pool.query(`
        INSERT INTO dgst.minutas_andamento (
          id, scope, owner_uid, autor_nome, processo_id, processo_numero,
          ano_exercicio, edificacao, tipo_acao, instrucao, status_execucao,
          concluido_por, concluido_por_uid, concluido_em, observacao_equipe,
          arquivado, ordem, criado_em, atualizado_em
        ) VALUES ($1,'sst_10gbm',$2,$3,$4,$5,$6,$7,$8,$9,'PENDENTE','','','','',$10,$11,NOW(),NOW())
      `, [
        id, uid,
        body.autorNome || 'Diretor de Análise',
        body.processoId || '',
        body.processoNumero || '',
        body.anoExercicio || '',
        body.edificacao || '',
        body.tipoAcao || 'BILHETE',
        body.instrucao || '',
        false,
        body.ordem ?? Math.min(1000000, Math.floor(Date.now() / 1000) % 1000000),
      ]);
      const { rows } = await pool.query(`SELECT * FROM dgst.minutas_andamento WHERE id = $1`, [id]);
      return res.json(rows[0] ? mapMinuta(rows[0]) : { id });
    } catch (err) { return handleDbError(err, res); }
  });

  /** PATCH /api/dgst/minutas/:id — update diretriz */
  r.patch('/api/dgst/minutas/:id', async (req, res) => {
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    const body = req.body;
    try {
      await pool.query(`
        UPDATE dgst.minutas_andamento SET
          processo_id = COALESCE($1, processo_id),
          processo_numero = COALESCE($2, processo_numero),
          ano_exercicio = COALESCE($3, ano_exercicio),
          edificacao = COALESCE($4, edificacao),
          tipo_acao = COALESCE($5, tipo_acao),
          instrucao = COALESCE($6, instrucao),
          arquivado = COALESCE($7, arquivado),
          observacao_equipe = COALESCE($8, observacao_equipe),
          atualizado_em = NOW()
        WHERE id = $9
      `, [
        body.processoId ?? null,
        body.processoNumero ?? null,
        body.anoExercicio ?? null,
        body.edificacao ?? null,
        body.tipoAcao ?? null,
        body.instrucao ?? null,
        body.arquivado != null ? Boolean(body.arquivado) : null,
        body.observacaoEquipe ?? null,
        id,
      ]);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** PATCH /api/dgst/minutas/:id/execucao — update execução da equipe */
  r.patch('/api/dgst/minutas/:id/execucao', async (req, res) => {
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    const body = req.body;
    const isPronto = body.statusExecucao === 'PRONTO';
    try {
      await pool.query(`
        UPDATE dgst.minutas_andamento SET
          status_execucao = $1,
          concluido_por = $2,
          concluido_por_uid = $3,
          concluido_em = $4,
          observacao_equipe = COALESCE($5, observacao_equipe),
          atualizado_em = NOW()
        WHERE id = $6
      `, [
        isPronto ? 'PRONTO' : 'PENDENTE',
        isPronto ? (body.actorName || 'Equipe SST') : '',
        isPronto ? (body.actorUid || '') : '',
        isPronto ? new Date().toISOString() : '',
        body.observacaoEquipe ?? null,
        id,
      ]);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** POST /api/dgst/minutas/archive — archive completed minutas */
  r.post('/api/dgst/minutas/archive', async (req, res) => {
    const body = req.body;
    const ids = Array.isArray(body?.ids) ? body.ids.filter(safeId) : [];
    if (ids.length === 0) return res.json({ ok: true, archived: 0 });
    try {
      const { rowCount } = await pool.query(
        `UPDATE dgst.minutas_andamento SET arquivado = true, atualizado_em = NOW() WHERE id = ANY($1) AND status_execucao = 'PRONTO' AND arquivado = false`,
        [ids]
      );
      return res.json({ ok: true, archived: rowCount || 0 });
    } catch (err) { return handleDbError(err, res); }
  });

  /** DELETE /api/dgst/minutas/:id */
  r.delete('/api/dgst/minutas/:id', async (req, res) => {
    const id = safeId(req.params.id);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    try {
      await pool.query(`DELETE FROM dgst.minutas_andamento WHERE id = $1`, [id]);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  // ══════════════════════════════════════════════════════
  // TEXT TEMPLATES
  // ══════════════════════════════════════════════════════

  /** GET /api/dgst/templates?uid=... */
  r.get('/api/dgst/templates', async (req, res) => {
    const uid = safeUid(req.query.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    try {
      const { rows } = await pool.query(
        `SELECT * FROM dgst.text_templates WHERE owner_uid = $1 ORDER BY ordem ASC, titulo ASC`,
        [uid]
      );
      return res.json(rows.map(mapTemplate));
    } catch (err) { return handleDbError(err, res); }
  });

  /** POST /api/dgst/templates — upsert */
  r.post('/api/dgst/templates', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const uid = safeUid(body.ownerUid || body.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    const template = body.template || body;
    const id = safeId(template.id) || `modelo-${Date.now()}`;
    try {
      await pool.query(`
        INSERT INTO dgst.text_templates (
          id, owner_uid, titulo, subtitulo, categoria, instrucao_importante,
          conteudo, is_padrao, ordem, criado_em, atualizado_em
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10::timestamptz,NOW()),NOW())
        ON CONFLICT (id) DO UPDATE SET
          owner_uid = EXCLUDED.owner_uid, titulo = EXCLUDED.titulo,
          subtitulo = EXCLUDED.subtitulo, categoria = EXCLUDED.categoria,
          instrucao_importante = EXCLUDED.instrucao_importante, conteudo = EXCLUDED.conteudo,
          is_padrao = EXCLUDED.is_padrao, ordem = EXCLUDED.ordem, atualizado_em = NOW()
      `, [
        id, uid,
        template.titulo || 'Modelo de Texto',
        template.subtitulo || '',
        template.categoria || 'OUTRO',
        template.instrucaoImportante || '',
        template.conteudo || '',
        Boolean(template.isPadrao),
        Number(template.ordem) || 100,
        template.criadoEm ? new Date(template.criadoEm).toISOString() : null,
      ]);
      return res.json({ ok: true, id });
    } catch (err) { return handleDbError(err, res); }
  });

  /** DELETE /api/dgst/templates/:id */
  r.delete('/api/dgst/templates/:id', async (req, res) => {
    const id = safeId(req.params.id);
    const uid = safeUid(req.query.uid);
    if (!id) return res.status(400).json({ error: 'INVALID_ID' });
    try {
      const whereUid = uid ? ' AND owner_uid = $2' : '';
      const params = uid ? [id, uid] : [id];
      await pool.query(`DELETE FROM dgst.text_templates WHERE id = $1${whereUid}`, params);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  // ══════════════════════════════════════════════════════
  // USER PROFILE
  // ══════════════════════════════════════════════════════

  /** POST /api/dgst/profile — upsert user profile */
  r.post('/api/dgst/profile', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'BAD_BODY' });
    const uid = safeUid(body.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    try {
      await pool.query(`
        INSERT INTO dgst.user_profiles (uid, email, display_name, dados, criado_em, atualizado_em)
        VALUES ($1,$2,$3,$4::jsonb,NOW(),NOW())
        ON CONFLICT (uid) DO UPDATE SET
          email = EXCLUDED.email,
          display_name = EXCLUDED.display_name,
          dados = EXCLUDED.dados,
          atualizado_em = NOW()
      `, [
        uid,
        body.email || '',
        body.displayName || '',
        JSON.stringify({ role: body.role || 'operator', photoURL: body.photoURL || null }),
      ]);
      return res.json({ ok: true });
    } catch (err) { return handleDbError(err, res); }
  });

  /** GET /api/dgst/profile/is-admin?uid=... */
  r.get('/api/dgst/profile/is-admin', async (req, res) => {
    const uid = safeUid(req.query.uid);
    if (!uid) return res.status(400).json({ error: 'INVALID_UID' });
    try {
      const { rows } = await pool.query(
        `SELECT dados FROM dgst.user_profiles WHERE uid = $1`,
        [uid]
      );
      if (rows.length === 0) return res.json({ isAdmin: false });
      const dados = rows[0].dados || {};
      return res.json({ isAdmin: dados.role === 'admin' });
    } catch (err) { return handleDbError(err, res); }
  });

  return r;
}
