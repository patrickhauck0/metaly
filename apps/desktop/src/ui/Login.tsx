import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ClienteAuth, Sessao } from '../adaptadores/auth';
import { TriangleAlert } from 'lucide-react';
import { Logo } from './Logo';

export function Login({
  auth,
  aoEntrar,
}: {
  auth: ClienteAuth;
  aoEntrar: (sessao: Sessao) => Promise<void>;
}) {
  const [modo, setModo] = useState<'entrar' | 'cadastrar'>('entrar');
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setErro(null);
    setEnviando(true);
    try {
      const sessao =
        modo === 'entrar'
          ? await auth.entrar(email.trim(), senha)
          : await auth.cadastrar(nome.trim(), email.trim(), senha);
      await aoEntrar(sessao);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Algo deu errado. Tente de novo.');
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  // App aberto pelo deep link de retorno do Google (estava fechado):
  // retoma a troca com o PKCE pendente, se houver.
  useEffect(() => {
    let cancelado = false;
    auth.retomarGooglePendente?.()
      .then((sessao) => {
        if (!cancelado && sessao) void aoEntrar(sessao);
      })
      .catch(() => undefined);
    return () => { cancelado = true; };
  }, [auth, aoEntrar]);

  const campo =
    'h-11 w-full rounded-medio border border-transparent bg-superficie-2 px-4 text-sm placeholder:text-texto-suave focus:border-destaque focus:bg-superficie focus:shadow-[0_0_0_3px_var(--anel-foco)] focus:outline-none';

  return (
    <main className="fundo-pontos flex min-h-screen items-center justify-center bg-fundo p-6">
      <section className="anim-surgir w-[400px] max-w-full rounded-[24px] bg-superficie p-9 shadow-lg"
        aria-labelledby="titulo-login">
        <div className="mb-6 flex items-center gap-3">
          <span className="text-destaque"><Logo tamanho={36} /></span>
          <div>
            <h1 id="titulo-login" className="text-xl font-semibold tracking-tight">Metaly</h1>
            <p className="text-sm text-texto-suave">
              {modo === 'entrar' ? 'Entre para continuar seus estudos.' : 'Crie sua conta gratuita.'}
            </p>
          </div>
        </div>

        <form onSubmit={enviar} className="space-y-4">
          {modo === 'cadastrar' && (
            <div>
              <label htmlFor="nome" className="mb-1 block text-sm font-medium">Nome</label>
              <input id="nome" className={campo} value={nome} required
                onChange={(e) => setNome(e.target.value)} autoComplete="name" />
            </div>
          )}
          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium">E-mail</label>
            <input id="email" type="email" className={campo} value={email} required
              onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </div>
          <div>
            <label htmlFor="senha" className="mb-1 block text-sm font-medium">Senha</label>
            <input id="senha" type="password" className={campo} value={senha} required
              minLength={8} onChange={(e) => setSenha(e.target.value)}
              autoComplete={modo === 'entrar' ? 'current-password' : 'new-password'} />
          </div>

          {erro && (
            <p role="alert" className="flex items-start gap-2 rounded-medio bg-perigo-suave px-3.5 py-2.5 text-sm text-perigo">
              <TriangleAlert size={16} strokeWidth={1.8} aria-hidden className="mt-0.5 shrink-0" />
              <span>{erro}</span>
            </p>
          )}

          <button type="submit" disabled={enviando}
            className="h-11 w-full rounded-pill bg-destaque px-4 font-semibold text-sobre-destaque shadow-sm hover:bg-destaque-hover hover:shadow-md active:scale-[0.98] disabled:opacity-60">
            {enviando ? 'Aguarde…' : modo === 'entrar' ? 'Entrar' : 'Criar conta'}
          </button>
        </form>

        <button type="button" disabled={enviando}
          onClick={() => {
            if (enviandoRef.current) return;
            enviandoRef.current = true;
            setErro(null);
            setEnviando(true);
            auth.entrarComGoogle()
              .then((sessao) => aoEntrar(sessao))
              .catch((e: unknown) => setErro(
                e instanceof Error ? e.message : 'Algo deu errado. Tente de novo.',
              ))
              .finally(() => { enviandoRef.current = false; setEnviando(false); });
          }}
          className="mt-3 h-11 w-full rounded-pill border border-borda-forte bg-superficie px-4 text-sm font-medium hover:bg-superficie-2 hover:shadow-sm active:scale-[0.98] disabled:opacity-60">
          Continuar com Google
        </button>
        <p className="mt-1 text-center text-xs text-texto-suave">
          Abre o navegador para você entrar e volta para o app.
        </p>

        <p className="mt-5 text-center text-sm text-texto-suave">
          {modo === 'entrar' ? 'Ainda não tem conta? ' : 'Já tem conta? '}
          <button type="button" className="font-medium text-destaque underline"
            onClick={() => { setModo(modo === 'entrar' ? 'cadastrar' : 'entrar'); setErro(null); }}>
            {modo === 'entrar' ? 'Criar conta' : 'Entrar'}
          </button>
        </p>
        <p className="mt-3 text-center text-xs text-texto-suave">
          Esqueceu a senha? A recuperação por e-mail ainda não está disponível.
        </p>
      </section>
    </main>
  );
}
