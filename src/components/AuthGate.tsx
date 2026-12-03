import React, { useState } from 'react';
import {
  ShieldCheck,
  LogIn,
  Cloud,
  Lock,
  CalendarRange,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  KeyRound,
  UserCheck,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import {
  BravoAuthError,
  firebaseConfig,
  signInWithBravoRg,
  signInWithEmail,
  signInWithGoogle,
} from '../firebase';

interface AuthGateProps {
  onError?: (message: string) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onError }) => {
  const [rg, setRg] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isBravoLoading, setIsBravoLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unauthorizedHost, setUnauthorizedHost] = useState<string | null>(null);
  const [copiedHost, setCopiedHost] = useState(false);

  const isBusy = isBravoLoading || isGoogleLoading;
  const firebaseAuthSettingsUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

  const handleCopyHost = async () => {
    if (!unauthorizedHost) return;
    try {
      await navigator.clipboard.writeText(unauthorizedHost);
      setCopiedHost(true);
      window.setTimeout(() => setCopiedHost(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleBravoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    const cleanIdentifier = rg.trim();
    const isEmailLogin = cleanIdentifier.includes('@');

    if (!cleanIdentifier || !password) {
      const msg = isEmailLogin
        ? 'Informe seu e-mail autorizado e senha.'
        : 'Informe seu RG ou e-mail autorizado e senha.';
      setErrorMsg(msg);
      onError?.(msg);
      return;
    }

    setIsBravoLoading(true);
    setErrorMsg(null);
    setUnauthorizedHost(null);
    try {
      if (isEmailLogin) {
        await signInWithEmail(cleanIdentifier, password);
      } else {
        await signInWithBravoRg(cleanIdentifier, password);
      }
    } catch (err: any) {
      const code = err?.code || '';
      let msg = isEmailLogin
        ? 'Não foi possível concluir o login com e-mail e senha.'
        : 'Não foi possível concluir o login por RG.';
      if (err instanceof BravoAuthError) {
        msg = err.message;
      } else if (code === 'auth/invalid-custom-token') {
        msg = 'Token de sessão inválido retornado pelo servidor. Verifique a configuração do Firebase Admin.';
      } else if (code === 'auth/operation-not-allowed') {
        msg =
          'O login por E-mail/Senha ainda não está ativado no Firebase Authentication. Ative o provedor "E-mail/senha" no Firebase Console ou clique em "Entrar com Conta Google".';
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        msg =
          'E-mail ou senha incorretos, ou conta ainda não cadastrada em E-mail/Senha no Firebase Console. Você também pode entrar clicando em "Entrar com Conta Google".';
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

  const handleGoogleLogin = async () => {
    if (isBusy) return;
    setIsGoogleLoading(true);
    setErrorMsg(null);
    setUnauthorizedHost(null);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      const code = err?.code || '';
      const currentHost =
        typeof window !== 'undefined' ? window.location.hostname : 'seu domínio';
      let msg = 'Não foi possível concluir o login com o Google.';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        msg = 'A janela de login do Google foi fechada antes da conclusão. Clique novamente para entrar.';
      } else if (code === 'auth/popup-blocked') {
        msg = 'O navegador bloqueou a janela pop-up de login. Permita pop-ups para este site e tente novamente.';
      } else if (code === 'auth/unauthorized-domain') {
        setUnauthorizedHost(currentHost);
        msg = `Domínio "${currentHost}" ainda não autorizado no Firebase Authentication (projeto ${firebaseConfig.projectId}).`;
      } else if (err?.message) {
        msg = err.message;
      }
      setErrorMsg(msg);
      onError?.(msg);
    } finally {
      setIsGoogleLoading(false);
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
              Acesso ao Banco em Nuvem (DGST / Bravo)
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Entre com seu <strong>RG e senha</strong> cadastrados no sistema Bravo (módulo{' '}
              <em>controle-edificacoes-dgst</em>), com um <strong>e-mail autorizado e senha</strong> ou utilize sua conta Google.
            </p>
          </div>

          <form onSubmit={handleBravoSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="auth-rg"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                RG Funcional ou E-mail
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-rg"
                  type="text"
                  autoComplete="username"
                  value={rg}
                  onChange={(e) => setRg(e.target.value)}
                  disabled={isBusy}
                  placeholder="Ex: 54444 ou usuario@gmail.com"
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
                  disabled={isBusy}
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
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold text-white bg-red-700 hover:bg-red-800 active:bg-red-900 disabled:opacity-60 rounded-xl shadow-sm transition-colors cursor-pointer"
            >
              {isBravoLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {rg.trim().includes('@') ? 'Validando e-mail...' : 'Validando RG no Bravo...'}
                  </span>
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
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="font-medium leading-relaxed">{errorMsg}</span>
              </div>

              {unauthorizedHost && (
                <div className="pl-6 space-y-2 text-[11px] text-rose-900">
                  <p>
                    1. Copie o domínio abaixo e adicione em{' '}
                    <strong>Authentication → Settings → Authorized domains</strong>:
                  </p>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 px-2 py-1 rounded bg-white border border-rose-200 font-mono text-[11px] text-slate-800 truncate">
                      {unauthorizedHost}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyHost()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white hover:bg-rose-100 border border-rose-300 text-rose-800 font-semibold cursor-pointer shrink-0"
                    >
                      {copiedHost ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>
                  </div>
                  <a
                    href={firebaseAuthSettingsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-semibold text-rose-800 underline hover:text-rose-950"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Abrir Configurações de Auth no Firebase Console</span>
                  </a>
                </div>
              )}
            </div>
          )}

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink-0 mx-3 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
              ou acesso alternativo
            </span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={isBusy}
            className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 active:bg-slate-100 border border-slate-300 disabled:opacity-60 rounded-xl shadow-2xs transition-colors cursor-pointer"
          >
            {isGoogleLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-slate-600" />
                <span>Conectando ao Google...</span>
              </>
            ) : (
              <>
                <LogIn className="w-4 h-4 text-slate-600" />
                <span>Entrar com Conta Google</span>
              </>
            )}
          </button>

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
                  Somente RGs habilitados no módulo DGST ou contas Google verificadas acessam seus registros.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
