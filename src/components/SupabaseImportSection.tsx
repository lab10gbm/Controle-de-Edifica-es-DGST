import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FileJson,
  Loader2,
  RefreshCw,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import {
  checkSupabaseSchemaReady,
  fetchSupabaseTableCounts,
  importPreparedBackupToSupabase,
  parseBackupForSupabase,
  SUPABASE_SCHEMA_SQL,
  type PreparedSupabaseBackup,
  type SupabaseImportProgress,
  type SupabaseSchemaStatus,
  type SupabaseTableCounts,
} from '../services/supabaseMigration';

interface SupabaseImportSectionProps {
  isOpen: boolean;
  disabled: boolean;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (type: 'success' | 'info' | 'warning', title: string, message?: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SupabaseImportSection: React.FC<SupabaseImportSectionProps> = ({
  isOpen,
  disabled,
  onBusyChange,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [status, setStatus] = useState<SupabaseSchemaStatus | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const [isReadingFile, setIsReadingFile] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<PreparedSupabaseBackup | null>(null);

  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<SupabaseImportProgress | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [remoteCounts, setRemoteCounts] = useState<SupabaseTableCounts | null>(null);

  const checkConnection = useCallback(async (alsoFetchCounts = false) => {
    setIsCheckingStatus(true);
    try {
      const result = await checkSupabaseSchemaReady();
      setStatus(result);
      if (result.schemaReady && alsoFetchCounts) {
        const counts = await fetchSupabaseTableCounts().catch(() => null);
        if (counts) setRemoteCounts(counts);
      }
    } finally {
      setIsCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void checkConnection(true);
  }, [isOpen, checkConnection]);

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
      setCopiedSql(true);
      onNotify(
        'success',
        'SQL copiado!',
        'No Supabase, abra SQL Editor → New query, cole e clique em Run.'
      );
      window.setTimeout(() => setCopiedSql(false), 3000);
    } catch {
      onNotify(
        'warning',
        'Não foi possível copiar automaticamente',
        'Use o botão "Baixar schema.sql" ao lado para abrir o arquivo.'
      );
    }
  };

  const handleDownloadSql = () => {
    const blob = new Blob([SUPABASE_SCHEMA_SQL], { type: 'text/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'schema-supabase-sst.sql';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const processSelectedFile = async (file: File) => {
    setFileError(null);
    setImportError(null);
    setPrepared(null);

    if (!file.name.toLowerCase().endsWith('.json')) {
      setFileError('Selecione um arquivo .json gerado pelo botão "Exportar Backup".');
      return;
    }

    setIsReadingFile(true);
    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text) as unknown;
      const result = parseBackupForSupabase(parsedJson, {
        fileName: file.name,
        fileSizeBytes: file.size,
      });
      setPrepared(result);
      onNotify(
        'info',
        'Backup analisado com sucesso',
        `${result.counts.processos.toLocaleString('pt-BR')} processo(s), ${result.counts.fiscalizacoes.toLocaleString('pt-BR')} fiscalização(ões) e ${result.counts.minutas.toLocaleString('pt-BR')} minuta(s) prontos para envio.`
      );
    } catch (err) {
      const msg =
        err instanceof SyntaxError
          ? 'O arquivo JSON está corrompido ou incompleto.'
          : err instanceof Error
            ? err.message
            : String(err);
      setFileError(msg);
    } finally {
      setIsReadingFile(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void processSelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled || isImporting || isReadingFile) return;
    const file = e.dataTransfer.files?.[0];
    if (file) void processSelectedFile(file);
  };

  const handleImport = async () => {
    if (!prepared || isImporting) return;
    setImportError(null);
    setIsImporting(true);
    onBusyChange?.(true);
    try {
      const finalCounts = await importPreparedBackupToSupabase(prepared, setImportProgress);
      setRemoteCounts(finalCounts);
      setStatus({
        configured: true,
        reachable: true,
        schemaReady: true,
        missingTables: [],
        message: 'Importação concluída e totais conferidos no Supabase.',
      });
      onNotify(
        'success',
        'Backup importado para o Supabase!',
        `${finalCounts.processos.toLocaleString('pt-BR')} processo(s) e ${finalCounts.fiscalizacoes.toLocaleString('pt-BR')} fiscalização(ões) gravados no PostgreSQL.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setImportError(msg);
      onNotify('warning', 'Falha ao importar para o Supabase', msg);
    } finally {
      setIsImporting(false);
      setImportProgress(null);
      onBusyChange?.(false);
    }
  };

  const importPercent =
    importProgress && importProgress.total > 0
      ? Math.min(100, Math.round((importProgress.completed / importProgress.total) * 100))
      : 0;

  const isBusy = disabled || isImporting || isReadingFile;

  return (
    <section className="bg-indigo-50/50 border border-indigo-200 rounded-xl p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-xs sm:text-sm font-bold text-indigo-950 flex items-center gap-2">
            <Database className="w-4 h-4 text-indigo-700 shrink-0" />
            <span>5. Importar Backup para Supabase (PostgreSQL)</span>
          </h3>
          <p className="text-xs text-indigo-900/85">
            Envie o arquivo JSON gerado pelo botão &quot;Exportar Backup&quot; direto para o Supabase. O Firestore V2 continua ativo e sem alterações.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void checkConnection(true)}
          disabled={isCheckingStatus || isImporting}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-900 bg-white hover:bg-indigo-50 border border-indigo-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`} />
          <span>Testar Conexão</span>
        </button>
      </div>

      {/* Status da conexão */}
      {status && (
        <div
          className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs ${
            status.schemaReady
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : status.reachable
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {status.schemaReady ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="leading-relaxed">{status.message}</span>
        </div>
      )}

      {/* Passo 1: SQL único de criação das tabelas */}
      <div className="bg-white border border-indigo-200/80 rounded-lg p-3.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-slate-900">
              Passo 1 (única vez): Criar as tabelas no Supabase
            </div>
            <div className="text-[11px] text-slate-600">
              Clique em <strong>Copiar SQL</strong>, abra seu painel do Supabase (<strong>SQL Editor → New query</strong>), cole e clique em <strong>Run</strong>. Depois clique em <strong>Testar Conexão</strong>.
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopySql()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSql ? 'SQL Copiado!' : 'Copiar SQL'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadSql}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              title="Baixar arquivo schema-supabase-sst.sql"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar .sql</span>
            </button>
          </div>
        </div>
      </div>

      {/* Passo 2: Selecionar arquivo JSON exportado */}
      <div className="bg-white border border-indigo-200/80 rounded-lg p-3.5 space-y-3">
        <div className="text-xs font-bold text-slate-900">
          Passo 2: Selecionar o arquivo gerado por &quot;Exportar Backup&quot;
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileInputChange}
          className="hidden"
          disabled={isBusy}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isBusy) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => {
            if (!isBusy) fileInputRef.current?.click();
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isBusy) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex flex-col sm:flex-row items-center justify-between gap-3 p-4 rounded-lg border-2 border-dashed transition-colors cursor-pointer ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50'
              : 'border-slate-300 bg-slate-50/70 hover:border-indigo-400 hover:bg-indigo-50/40'
          } ${isBusy ? 'opacity-60 cursor-not-allowed' : ''}`}
        >
          <div className="flex items-center gap-3 text-left">
            <div className="w-9 h-9 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
              {isReadingFile ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileJson className="w-4 h-4" />
              )}
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900">
                {prepared
                  ? prepared.meta.fileName
                  : isReadingFile
                    ? 'Lendo e validando backup...'
                    : 'Clique aqui ou arraste seu arquivo backup (.json)'}
              </div>
              <div className="text-[11px] text-slate-500">
                {prepared
                  ? `${formatBytes(prepared.meta.fileSizeBytes)}${
                      prepared.meta.exportadoEm
                        ? ` · Exportado em ${new Date(prepared.meta.exportadoEm).toLocaleString('pt-BR')}`
                        : ''
                    }${prepared.meta.schemaBackup ? ` · Formato ${prepared.meta.schemaBackup}` : ''}`
                  : 'Aceita o arquivo completo exportado pelo botão "Exportar Backup" (V2 + V1)'}
              </div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-900 bg-white border border-indigo-300 rounded-lg shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>{prepared ? 'Trocar arquivo' : 'Selecionar JSON'}</span>
          </span>
        </div>

        {fileError && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {fileError}
          </div>
        )}

        {/* Prévia do conteúdo do backup */}
        {prepared && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Processos</div>
                <div className="font-bold text-slate-900 tabular-nums">
                  {prepared.counts.processos.toLocaleString('pt-BR')}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Histórico / Dossiês</div>
                <div className="font-bold text-slate-900 tabular-nums">
                  {prepared.counts.processo_historico.toLocaleString('pt-BR')} /{' '}
                  {prepared.counts.processo_dossie_dgst.toLocaleString('pt-BR')}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Fiscalizações / Atos</div>
                <div className="font-bold text-slate-900 tabular-nums">
                  {prepared.counts.fiscalizacoes.toLocaleString('pt-BR')} /{' '}
                  {prepared.counts.fiscalizacao_atos.toLocaleString('pt-BR')}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Minutas / Modelos / KPIs</div>
                <div className="font-bold text-slate-900 tabular-nums">
                  {prepared.counts.minutas} / {prepared.counts.modelos} /{' '}
                  {prepared.counts.estatisticas_anuais}
                </div>
              </div>
            </div>

            {importProgress && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-blue-950">
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                    <span>{importProgress.stage}</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {importProgress.completed.toLocaleString('pt-BR')}/
                    {importProgress.total.toLocaleString('pt-BR')} ({importPercent}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-700 transition-all duration-200"
                    style={{ width: `${importPercent}%` }}
                  />
                </div>
              </div>
            )}

            {importError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {importError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-600">
                Envio seguro em lotes ({prepared.counts.totalRows.toLocaleString('pt-BR')} linha(s)). Pode reexecutar sem duplicar registros.
              </div>
              <button
                type="button"
                onClick={() => void handleImport()}
                disabled={isImporting || disabled || !status?.configured}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {isImporting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>{isImporting ? 'Importando...' : 'Importar para Supabase'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Contagem atual confirmada no Supabase */}
      {remoteCounts && (
        <div className="bg-white border border-emerald-200 rounded-lg p-3 space-y-2">
          <div className="text-[11px] font-bold text-emerald-900 uppercase tracking-wide flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
            <span>Registros atualmente no Supabase</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono text-slate-700">
            <div>processos: <strong className="text-slate-900">{remoteCounts.processos.toLocaleString('pt-BR')}</strong></div>
            <div>histórico: <strong className="text-slate-900">{remoteCounts.processo_historico.toLocaleString('pt-BR')}</strong></div>
            <div>dossiês: <strong className="text-slate-900">{remoteCounts.processo_dossie_dgst.toLocaleString('pt-BR')}</strong></div>
            <div>fiscalizações: <strong className="text-slate-900">{remoteCounts.fiscalizacoes.toLocaleString('pt-BR')}</strong></div>
            <div>atos fisc.: <strong className="text-slate-900">{remoteCounts.fiscalizacao_atos.toLocaleString('pt-BR')}</strong></div>
            <div>minutas: <strong className="text-slate-900">{remoteCounts.minutas.toLocaleString('pt-BR')}</strong></div>
            <div>modelos: <strong className="text-slate-900">{remoteCounts.modelos.toLocaleString('pt-BR')}</strong></div>
            <div>KPIs anuais: <strong className="text-slate-900">{remoteCounts.estatisticas_anuais.toLocaleString('pt-BR')}</strong></div>
          </div>
        </div>
      )}
    </section>
  );
};
