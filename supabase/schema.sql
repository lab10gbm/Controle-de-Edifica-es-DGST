-- =============================================================================
-- Conexão SST · 10º GBM — Schema PostgreSQL (Supabase)
-- Espelha integralmente a estrutura V2 do backup JSON (2014–Presente)
-- Execute este script no Supabase Dashboard → SQL Editor → New query → Run
-- =============================================================================

-- Extensão útil para busca por texto sem acento (opcional, suportada no Supabase)
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- -----------------------------------------------------------------------------
-- 1. Workspace Institucional
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspaces (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm',
  nome TEXT NOT NULL DEFAULT 'SST - 10º GBM (Angra dos Reis)',
  unidade TEXT NOT NULL DEFAULT '10º GBM',
  schema_version INTEGER NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.workspaces (id, scope, nome, unidade, schema_version)
VALUES ('sst_10gbm', 'sst_10gbm', 'SST - 10º GBM (Angra dos Reis)', '10º GBM', 2)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Processos (tabela principal leve, 2014–Presente)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.processos (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm' REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  owner_uid TEXT NOT NULL DEFAULT 'sst-10gbm-shared-operator',
  schema_version INTEGER NOT NULL DEFAULT 2,
  ano_exercicio TEXT NOT NULL CHECK (ano_exercicio ~ '^[0-9]{4}$'),
  numero NUMERIC NOT NULL DEFAULT 0,
  processo TEXT NOT NULL DEFAULT '',
  processo_normalizado TEXT NOT NULL DEFAULT '',
  codigo_documento TEXT NOT NULL DEFAULT 'S/N',
  edificacao TEXT NOT NULL DEFAULT '',
  requerente TEXT NOT NULL DEFAULT '',
  requerente_cpf_cnpj TEXT,
  cpf_cnpj_limpo TEXT NOT NULL DEFAULT '',
  tipo_processo TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'EM ANÁLISE',
  tipo_documento TEXT NOT NULL DEFAULT 'Notificação' CHECK (
    tipo_documento IN ('Notificação', 'Auto de Infração', 'Notificação Preventiva', 'Interdição', 'TAC')
  ),
  obm TEXT NOT NULL DEFAULT '',
  data_expedicao TEXT NOT NULL DEFAULT '',
  data_entrada TEXT NOT NULL DEFAULT '',
  data_entrada_iso DATE,
  data_validade TEXT,
  data_tramite TEXT,
  data_tramite_iso DATE,
  oculto BOOLEAN NOT NULL DEFAULT FALSE,
  detalhes_sst JSONB NOT NULL DEFAULT '{}'::jsonb,
  dgst_resumo JSONB,
  endereco JSONB NOT NULL DEFAULT '{}'::jsonb,
  proprietario JSONB NOT NULL DEFAULT '{}'::jsonb,
  fiscal_responsavel TEXT NOT NULL DEFAULT '',
  matricula_fiscal TEXT NOT NULL DEFAULT '',
  processo_administrativo TEXT NOT NULL DEFAULT '',
  exigencias JSONB NOT NULL DEFAULT '[]'::jsonb,
  observacoes TEXT NOT NULL DEFAULT '',
  tokens_busca TEXT[] NOT NULL DEFAULT '{}'::text[],
  tem_dossie_dgst BOOLEAN NOT NULL DEFAULT FALSE,
  total_historico INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT '',
  atualizado_em TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'portuguese',
      COALESCE(processo, '') || ' ' ||
      COALESCE(processo_normalizado, '') || ' ' ||
      COALESCE(edificacao, '') || ' ' ||
      COALESCE(requerente, '') || ' ' ||
      COALESCE(cpf_cnpj_limpo, '') || ' ' ||
      COALESCE(codigo_documento, '') || ' ' ||
      COALESCE(fiscal_responsavel, '') || ' ' ||
      COALESCE(endereco->>'logradouro', '') || ' ' ||
      COALESCE(endereco->>'bairro', '') || ' ' ||
      COALESCE(endereco->>'municipio', '')
    )
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_processos_ano_data ON public.processos (ano_exercicio, data_entrada_iso DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_processos_ano_numero ON public.processos (ano_exercicio, numero ASC);
CREATE INDEX IF NOT EXISTS idx_processos_ano_status ON public.processos (ano_exercicio, status);
CREATE INDEX IF NOT EXISTS idx_processos_proc_norm ON public.processos (processo_normalizado);
CREATE INDEX IF NOT EXISTS idx_processos_cpf_cnpj ON public.processos (cpf_cnpj_limpo) WHERE cpf_cnpj_limpo <> '';
CREATE INDEX IF NOT EXISTS idx_processos_tokens ON public.processos USING GIN (tokens_busca);
CREATE INDEX IF NOT EXISTS idx_processos_search ON public.processos USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_processos_req_trgm ON public.processos USING GIN (requerente gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- 3. Histórico de Auditoria dos Processos (subcoleção normalizada)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.processo_historico (
  id TEXT NOT NULL,
  processo_id TEXT NOT NULL REFERENCES public.processos(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm',
  data TEXT NOT NULL DEFAULT '',
  data_iso TEXT,
  autor TEXT NOT NULL DEFAULT 'Operador',
  acao TEXT NOT NULL DEFAULT 'Registro',
  detalhes TEXT NOT NULL DEFAULT '',
  ordem INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (processo_id, id)
);

CREATE INDEX IF NOT EXISTS idx_proc_hist_processo ON public.processo_historico (processo_id, ordem ASC);

-- -----------------------------------------------------------------------------
-- 4. Dossiê Completo DGST (1:1 sob demanda)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.processo_dossie_dgst (
  processo_id TEXT PRIMARY KEY REFERENCES public.processos(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm',
  daem TEXT,
  daem_retificado TEXT,
  receita TEXT,
  valor_previsto TEXT,
  finalidade TEXT,
  credenciado TEXT,
  numero_credenciado TEXT,
  analista_completo TEXT,
  vistoriador TEXT,
  data_vistoria TEXT,
  tipo_documento_gerado TEXT,
  status_portal TEXT,
  parecer_texto TEXT,
  justificativa_texto TEXT,
  bilhete_texto TEXT,
  historico_pareceres JSONB NOT NULL DEFAULT '[]'::jsonb,
  documentos_anexados JSONB NOT NULL DEFAULT '[]'::jsonb,
  blocos_recebidos TEXT[] NOT NULL DEFAULT '{}'::text[],
  pdf_url TEXT,
  pdf_titulo TEXT,
  pdf_texto_resumo TEXT,
  nome_possivelmente_truncado_pdf BOOLEAN,
  ultima_sincronizacao TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dossie_daem ON public.processo_dossie_dgst (daem) WHERE daem IS NOT NULL AND daem <> '';

-- -----------------------------------------------------------------------------
-- 5. Fiscalizações & Atos Fiscais
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fiscalizacoes (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm' REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  owner_uid TEXT NOT NULL DEFAULT 'sst-10gbm-shared-operator',
  schema_version INTEGER NOT NULL DEFAULT 2,
  codigo NUMERIC NOT NULL DEFAULT 0,
  edificacao TEXT NOT NULL DEFAULT '',
  documento_cpf_cnpj TEXT NOT NULL DEFAULT '',
  cpf_cnpj_limpo TEXT NOT NULL DEFAULT '',
  endereco_completo TEXT NOT NULL DEFAULT '',
  municipio TEXT NOT NULL DEFAULT 'Não Informado',
  processo_vinculado TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Notificação' CHECK (
    status IN (
      'Notificação',
      '1º Auto de Infração',
      '2º Auto de Infração',
      'Auto de Interdição por Inércia',
      'Auto de Interdição por Perigo iminente',
      'TAC em Andamento',
      'Encerrado',
      'Cancelado'
    )
  ),
  data_expedicao TEXT NOT NULL DEFAULT '',
  data_expedicao_iso DATE,
  data_validade TEXT NOT NULL DEFAULT '',
  data_validade_iso DATE,
  ano_expedicao TEXT NOT NULL DEFAULT '',
  rg_fiscal TEXT NOT NULL DEFAULT '',
  fiscal_responsavel TEXT NOT NULL DEFAULT '',
  orgao_principal TEXT NOT NULL DEFAULT '',
  ultimo_numero_ato TEXT NOT NULL DEFAULT '',
  historico_atos JSONB NOT NULL DEFAULT '[]'::jsonb,
  historico_texto TEXT NOT NULL DEFAULT '',
  redacao TEXT NOT NULL DEFAULT '',
  observacoes TEXT NOT NULL DEFAULT '',
  tokens_busca TEXT[] NOT NULL DEFAULT '{}'::text[],
  criado_em TEXT NOT NULL DEFAULT '',
  atualizado_em TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fisc_ano_codigo ON public.fiscalizacoes (ano_expedicao, codigo ASC);
CREATE INDEX IF NOT EXISTS idx_fisc_status_val ON public.fiscalizacoes (status, data_validade_iso ASC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_fisc_tokens ON public.fiscalizacoes USING GIN (tokens_busca);

CREATE TABLE IF NOT EXISTS public.fiscalizacao_atos (
  id TEXT NOT NULL,
  fiscalizacao_id TEXT NOT NULL REFERENCES public.fiscalizacoes(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm',
  data TEXT NOT NULL DEFAULT '',
  tipo_ato TEXT NOT NULL DEFAULT '',
  numero_ato TEXT NOT NULL DEFAULT '',
  orgao TEXT NOT NULL DEFAULT '',
  observacao TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (fiscalizacao_id, id)
);

-- -----------------------------------------------------------------------------
-- 6. Minutas Unificadas (ANDAMENTO | VISTORIA)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.minutas (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm' REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  owner_uid TEXT NOT NULL DEFAULT 'sst-10gbm-shared-operator',
  tipo_minuta TEXT NOT NULL CHECK (tipo_minuta IN ('ANDAMENTO', 'VISTORIA')),
  autor_nome TEXT NOT NULL DEFAULT 'Diretor de Análise',
  processo_id TEXT NOT NULL DEFAULT '',
  processo_numero TEXT NOT NULL DEFAULT 'S/N',
  ano_exercicio TEXT NOT NULL DEFAULT '',
  edificacao TEXT NOT NULL DEFAULT '',
  tipo_acao TEXT NOT NULL CHECK (
    (tipo_minuta = 'ANDAMENTO' AND tipo_acao IN ('BILHETE', 'OK', 'VERIFIQUE')) OR
    (tipo_minuta = 'VISTORIA' AND tipo_acao IN ('VISTORIAR', 'NOTIFICAR', 'VISTORIAR_NOTIFICAR'))
  ),
  instrucao TEXT NOT NULL DEFAULT '',
  status_execucao TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status_execucao IN ('PENDENTE', 'PRONTO')),
  concluido_por TEXT NOT NULL DEFAULT '',
  concluido_por_uid TEXT NOT NULL DEFAULT '',
  concluido_em TEXT NOT NULL DEFAULT '',
  observacao_equipe TEXT NOT NULL DEFAULT '',
  arquivado BOOLEAN NOT NULL DEFAULT FALSE,
  ordem INTEGER NOT NULL DEFAULT 0,
  schema_version INTEGER NOT NULL DEFAULT 2,
  criado_em TEXT NOT NULL DEFAULT '',
  atualizado_em TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_minutas_tipo_arq ON public.minutas (tipo_minuta, arquivado, status_execucao, ordem DESC);

-- -----------------------------------------------------------------------------
-- 7. Modelos Unificados (DGST_TEXTO | FUNESBOM)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.modelos (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'sst_10gbm' REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  owner_uid TEXT NOT NULL DEFAULT 'sst-10gbm-shared-operator',
  origem_modulo TEXT NOT NULL CHECK (origem_modulo IN ('DGST_TEXTO', 'FUNESBOM')),
  titulo TEXT NOT NULL,
  subtitulo TEXT NOT NULL DEFAULT '',
  categoria TEXT NOT NULL CHECK (
    categoria IN ('LE', 'CAA', 'NOTIFICACAO', 'DESPACHO', 'ISENCAO', 'DEVOLUCAO', 'DECLARACAO', 'EVENTO', 'OUTRO')
  ),
  instrucao_importante TEXT NOT NULL DEFAULT '',
  conteudo TEXT NOT NULL,
  pdf_path TEXT,
  pdf_file_name TEXT,
  is_padrao BOOLEAN NOT NULL DEFAULT FALSE,
  ordem INTEGER NOT NULL DEFAULT 100,
  schema_version INTEGER NOT NULL DEFAULT 2,
  criado_em TEXT NOT NULL DEFAULT '',
  atualizado_em TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_modelos_origem_ordem ON public.modelos (origem_modulo, ordem ASC);

-- -----------------------------------------------------------------------------
-- 8. Estatísticas Anuais Consolidadas (2014–Presente)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.estatisticas_anuais (
  ano TEXT PRIMARY KEY CHECK (ano ~ '^[0-9]{4}$'),
  scope TEXT NOT NULL DEFAULT 'sst_10gbm' REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  total_processos INTEGER NOT NULL DEFAULT 0,
  total_fiscalizacoes INTEGER NOT NULL DEFAULT 0,
  notificacoes_ativas INTEGER NOT NULL DEFAULT 0,
  autos_infracao INTEGER NOT NULL DEFAULT 0,
  vencidos INTEGER NOT NULL DEFAULT 0,
  encerrados INTEGER NOT NULL DEFAULT 0,
  migrado_v2_count INTEGER,
  atualizado_em TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 9. Row Level Security (RLS)
--    IMPORTANTE: Ativado em todas as tabelas.
--    Para o período inicial sem login (escopo sst_10gbm), use as políticas
--    abaixo OU prefira importar via SUPABASE_SERVICE_ROLE_KEY mantendo
--    políticas restritas a usuários autenticados quando ativar o login.
-- -----------------------------------------------------------------------------
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processo_historico ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processo_dossie_dgst ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscalizacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscalizacao_atos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.minutas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modelos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estatisticas_anuais ENABLE ROW LEVEL SECURITY;

-- Políticas de acesso institucional direto (remova/substitua por auth.uid() ao ativar login)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'workspaces',
    'processos',
    'processo_historico',
    'processo_dossie_dgst',
    'fiscalizacoes',
    'fiscalizacao_atos',
    'minutas',
    'modelos',
    'estatisticas_anuais'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "sst_workspace_all" ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY "sst_workspace_all" ON public.%I FOR ALL USING (scope = ''sst_10gbm'') WITH CHECK (scope = ''sst_10gbm'')',
      tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 10. Supabase Realtime (sincronização instantânea entre usuários/abas)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'processos',
    'fiscalizacoes',
    'minutas',
    'modelos',
    'estatisticas_anuais'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;
