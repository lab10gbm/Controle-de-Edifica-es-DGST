import React, { useState } from 'react';
import {
  ShieldCheck,
  LogIn,
  Cloud,
  Lock,
  CalendarRange,
  AlertCircle,
  KeyRound,
  UserCheck,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { BravoAuthError, signInWithBravoRg } from '../firebase';

interface AuthGateProps {
  onError?: (message: string) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onError }) => {
  const [rg, setRg] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isBravoLoading, setIsBravoLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleBravoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBravoLoading) return;

    const cleanRg = rg.trim();
    if (!cleanRg || !password) {
      const msg = 'Informe seu RG funcional do Bravo e sua senha.';
      setErrorMsg(msg);
      onError?.(msg);
      return;
    }

    setIsBravoLoading(true);
    setErrorMsg(null);
    try {
      await signInWithBravoRg(cleanRg, password);
    } catch (err: any) {
      const code = err?.code || '';
      let msg = 'Não foi possível concluir o login por RG no Bravo.';
      if (err instanceof BravoAuthError) {
        msg = err.message;
      } else if (code === 'auth/invalid-custom-token') {
        msg = 'Token de sessão inválido retornado pelo servidor. Verifique a configuração do Firebase Admin.';
      } else if (code === 'auth/too-many-requests') {
        msg = 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
      } else if (err?.message) {
        msg = err.message;
      }
      setErrorMsg(msg);
      onError?.(msg);
    } finally {
      setIsBravoLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
        <div className="bg-slate-900 text-white px-6 py-5 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-red-700 flex items-center justify-center shadow-md shrink-0">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-red-300">
                CBMERJ · 10º GBM Angra dos Reis
              </span>
              <h1 className="text-lg font-bold leading-tight">
                Controle de Edificações e Notificações SST
              </h1>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-5">
          <div className="space-y-1.5">
            <h2 className="text-sm font-bold text-slate-900">
              Acesso via RG Funcional do Bravo
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Entre com seu <strong>RG e senha</strong> cadastrados no sistema Bravo (módulo{' '}
              <em>controle-edificacoes-dgst</em>).
            </p>
          </div>

          <form onSubmit={handleBravoSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="auth-rg"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                RG Funcional (Bravo)
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-rg"
                  type="text"
                  autoComplete="username"
                  value={rg}
                  onChange={(e) => setRg(e.target.value)}
                  disabled={isBravoLoading}
                  placeholder="Ex: 54444"
                  className="w-full pl-9 pr-3 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-700 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Senha
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isBravoLoading}
                  placeholder="Digite sua senha pessoal"
                  className="w-full pl-9 pr-10 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-700 disabled:bg-slate-50"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  tabIndex={-1}
                  aria-label={showPassword ? 'Ocultar senha' : 'Exibir senha'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isBravoLoading}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold text-white bg-red-700 hover:bg-red-800 active:bg-red-900 disabled:opacity-60 rounded-xl shadow-sm transition-colors cursor-pointer"
            >
              {isBravoLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Validando RG no Bravo...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Entrar</span>
                </>
              )}
            </button>
          </form>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="font-medium leading-relaxed">{errorMsg}</span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2 text-xs pt-1">
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <Cloud className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-800">Sincronização em Nuvem + Cache Local</p>
                <p className="text-slate-500">
                  Dados armazenados no navegador e sincronizados no Firestore sem perda de histórico.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <CalendarRange className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-800">Separação por Ano de Exercício</p>
                <p className="text-slate-500">
                  O histórico de 2026 permanece preservado enquanto você trabalha nos novos exercícios.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
              <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-800">Acesso Controlado pelo Bravo</p>
                <p className="text-slate-500">
                  Somente RGs habilitados no módulo DGST acessam o sistema quando a autenticação estiver ativa.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
