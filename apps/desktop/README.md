# Metaly — desktop Windows (Tauri v2 + React)

Casca Windows do Metaly, app de estudos local-first. A API de produção mantém o nome interno legado `focusmind-api`; o produto é Metaly. UI em React/Vite/Tailwind,
motor de sync em `src/sync/` (fatia 3.1), adaptadores em
`src/adaptadores/` (SQLite por conta, cofre de token via keyring, auth).

## Pré-requisitos no Windows

1. **Microsoft C++ Build Tools** (Visual Studio Build Tools) com a
   workload "Desenvolvimento para desktop com C++" — linker MSVC.
2. **WebView2 Runtime** (já vem no Windows 10/11 atualizado; senão,
   instalar o Evergreen Bootstrapper da Microsoft).
3. **Rust via rustup, toolchain MSVC** (`x86_64-pc-windows-msvc`),
   versão **≥ 1.94**. Conferir com `rustc --version`.
4. **Node.js LTS** + npm. Na raiz do monorepo: `npm install`.

## Comandos

Na raiz do monorepo (ou nesta pasta, após o install da raiz):

```powershell
npm run dev --workspace @estudos/desktop      # só a UI no navegador (fallback dev)
npm run tauri --workspace @estudos/desktop -- dev    # app Tauri completo
npm run tauri --workspace @estudos/desktop -- build  # instalador NSIS
```

O instalador sai em `src-tauri\target\release\bundle\nsis\`.
Na primeira compilação o Cargo baixa as crates e gera o `Cargo.lock` —
**guardar esse lock** (commitar junto do projeto): é ele que fixa as
versões exatas das crates; sem ele, builds futuros podem puxar
versões diferentes. Requer rustc ≥ 1.94 (declarado no `Cargo.toml`).

## Notas desta fatia (3.2)

- Identifier: `br.com.metaly.app`. **Praticamente irreversível**
  depois de instalado/distribuído: é a identidade do app no Windows,
  o service do keyring e a chave de dados locais — trocar depois
  orfana token guardado e loja local. Decidir o nome final ANTES de
  distribuir; depois disso, não trocar.
- Deep link `metaly://` (retorno do login Google) só funciona no
  **app instalado** (o instalador registra o scheme no Windows); em
  `tauri dev` o retorno do Google não chega ao app.
- Loja local: um SQLite por conta (`sqlite:conta-<userId>.db`); tabelas
  criadas pelo adaptador TS (nome dinâmico impede migrations
  pré-registradas no Rust).
- Token de sessão no keyring do sistema (comandos `token_*`), nunca em
  arquivo. Fora do Tauri, fallback memória/localStorage só para dev.
- Bandeja com Abrir/Nova tarefa/pendentes/Pomodoro/Sair; fechar
  minimiza para a bandeja só com a opção ligada (padrão desligado).
  Autostart registrado e desligado. Single-instance foca a janela viva
  e repassa deep links.
- Excluir tarefa: delete sincronizado é irreversível, então a exclusão
  é atrasada 5s com toast "Desfazer" antes de entrar no motor.
- Tema/preset são preferência local de UI nesta fatia (fora do sync).
- Ícones ainda são placeholder do protótipo.
- Nada de Rust foi compilado no ambiente de desenvolvimento (Linux);
  validar compilação, bandeja, keyring, deep link e NSIS no Windows.

## Notas da fatia 3.4 (Pomodoro, notificações, bandeja, Google, conta)

- **Pomodoro**: painel de foco 360px (topbar, Detalhes "Iniciar foco",
  Ctrl+Shift+P), miniestado na sidebar. Estado é o singleton
  `sessao-foco` sincronizado, por instantes absolutos: fechar/reabrir
  não perde nem ganha tempo e fase expirada com o app fechado é
  reconciliada ao abrir. Fim de foco registra a Sessão de estudo
  determinística (sem duplicar), pergunta discreto se quer concluir a
  tarefa (nunca conclui sozinho) e a correção manual ajusta a mesma
  sessão. Resumo de horas por dia/matéria nas Configurações.
- **Notificações locais**: agendador no app (timers + reconciliação ao
  criar/editar/excluir/concluir/sincronizar e ao retomar), porque o
  plugin não agenda futuro de forma portável. Lembrete 15 min antes
  (padrão fixo: não há campo nas configurações sincronizadas), atraso
  15 min depois do horário e fim de foco/pausa, com ids estáveis.
  Permissão é pedida no primeiro uso relevante; recusa não bloqueia.
  **Limite**: com o app fechado (fora da bandeja) nada dispara; ao
  reabrir, vencidos há até 30 min disparam uma vez. Na bandeja o
  processo segue vivo e os timers valem.
- **Bandeja/atalhos/autostart**: menu da bandeja mostra pendentes de
  hoje e pausar/retomar o Pomodoro (comando Rust `atualizar_bandeja`).
  Atalho global de nova tarefa rápida configurável nas Configurações
  (padrão Ctrl+Shift+N; conflito é reportado em pt-BR). Autostart e
  fechar-para-bandeja são opt-in desligados, toggles nas
  Configurações (preferência só deste aparelho).
- **Google desktop**: PKCE S256 no app, navegador do sistema na página
  proxy do Worker (`/auth/google-desktop`), retorno por deep link
  `metaly://auth/callback` (single-instance repassa para a janela
  viva) e troca do código de uso único no endpoint do plugin electron.
  Exige o redeploy do Worker descrito no README da API.
- **WebSocket**: ticket de uso único (≤60s) via `POST /ws/ticket` a
  cada (re)conexão; token de sessão nunca vai em query string.
- **Conta**: exportar dados (JSON com data no nome) e excluir conta
  com confirmação forte + senha atual nas Configurações, limpando
  token do cofre e loja local após o sucesso.
- **Só o Windows real valida**: bandeja (menu/tooltip), atalho global
  e conflito com outros programas, notificação do sistema, deep link
  com o app na bandeja/fechado, keyring, autostart, fechar-para-bandeja
  e o instalador NSIS. Nada de Rust foi compilado no ambiente de
  desenvolvimento (Linux, sem cargo).
