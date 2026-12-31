import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isTimeoutError: boolean;
  isPermissionError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isTimeoutError: false,
      isPermissionError: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const msg = error?.message || String(error);
    const lower = msg.toLowerCase();
    const isTimeout =
      lower.includes('statement timeout') ||
      lower.includes('canceling statement') ||
      lower.includes('timed out');
    const isPermission =
      lower.includes('missing or insufficient permissions') ||
      lower.includes('permission-denied') ||
      lower.includes('row-level security');
    return {
      hasError: true,
      errorMessage: msg,
      isTimeoutError: isTimeout,
      isPermissionError: isPermission,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('ErrorBoundary capturou erro:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
          <div className="px-6 py-4 bg-rose-700 text-white flex items-center gap-3">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <div>
              <h2 className="text-base font-bold">
                {this.state.isTimeoutError
                  ? 'Tempo Esgotado ao Consultar o Supabase'
                  : this.state.isPermissionError
                    ? 'Erro de Permissão no Supabase'
                    : 'Erro na Comunicação com o Supabase'}
              </h2>
              <p className="text-xs text-rose-100">
                CBMERJ · SST - 10º GBM (Angra dos Reis)
              </p>
            </div>
          </div>

          <div className="p-6 space-y-4 text-sm text-slate-700">
            {this.state.isTimeoutError ? (
              <p>
                A consulta ao banco PostgreSQL (Supabase) demorou mais que o limite permitido no
                momento. Clique em recarregar para tentar novamente.
              </p>
            ) : this.state.isPermissionError ? (
              <p>
                As políticas de segurança (RLS) do Supabase bloquearam esta operação. Verifique as
                regras de acesso configuradas no projeto.
              </p>
            ) : (
              <p>
                Ocorreu uma falha inesperada ao sincronizar os dados com o Supabase (PostgreSQL).
              </p>
            )}

            <details open className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600">
              <summary className="font-semibold cursor-pointer text-slate-700">
                Detalhes técnicos do diagnóstico
              </summary>
              <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-[11px]">
                {this.state.errorMessage}
              </pre>
            </details>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Recarregar Plataforma</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
