import { ehTauri } from './ambiente';
import type {
  AdaptadorNotificacao,
  NotificacaoLocal,
} from '../notificacoes/agendador';

/**
 * Adaptadores do sistema operacional (Tauri): notificação, autostart,
 * atalho global, bandeja, opener e deep link. Fora do Tauri (dev no
 * navegador) tudo vira no-op seguro — a UI nunca chama plugin direto.
 */

/** Id numérico estável p/ o plugin de notificação (hash do id textual). */
function idNumerico(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (Math.imul(hash, 31) + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function criarAdaptadorNotificacao(): AdaptadorNotificacao {
  return {
    async permissaoConcedida() {
      if (!ehTauri()) {
        return typeof Notification !== 'undefined'
          && Notification.permission === 'granted';
      }
      const { isPermissionGranted } = await import(
        '@tauri-apps/plugin-notification'
      );
      return isPermissionGranted();
    },
    async pedirPermissao() {
      if (!ehTauri()) {
        if (typeof Notification === 'undefined') return false;
        return (await Notification.requestPermission()) === 'granted';
      }
      const { isPermissionGranted, requestPermission } = await import(
        '@tauri-apps/plugin-notification'
      );
      if (await isPermissionGranted()) return true;
      return (await requestPermission()) === 'granted';
    },
    async notificar(notificacao: NotificacaoLocal) {
      if (!ehTauri()) {
        if (typeof Notification !== 'undefined'
          && Notification.permission === 'granted') {
          new Notification(notificacao.titulo, { body: notificacao.corpo });
        }
        return;
      }
      const { isPermissionGranted, sendNotification } = await import(
        '@tauri-apps/plugin-notification'
      );
      if (!(await isPermissionGranted())) return;
      sendNotification({
        id: idNumerico(notificacao.id),
        title: notificacao.titulo,
        body: notificacao.corpo,
      });
    },
  };
}

export interface AdaptadorSistema {
  autostartAtivo(): Promise<boolean>;
  definirAutostart(ligado: boolean): Promise<void>;
  definirFecharParaBandeja(ligado: boolean): Promise<void>;
  /** Registra o atalho global; lança em pt-BR se houver conflito. */
  registrarAtalhoGlobal(atalho: string, aoAcionar: () => void): Promise<void>;
  desregistrarAtalhoGlobal(atalho: string): Promise<void>;
  atualizarBandeja(estado: {
    pendentesHoje: number;
    foco: 'rodando' | 'pausada' | null;
  }): Promise<void>;
  abrirUrlExterna(url: string): Promise<void>;
  /** Escuta deep links metaly://; devolve a função de cancelar. */
  ouvirDeepLink(aoReceber: (urls: string[]) => void): Promise<() => void>;
  deepLinkInicial(): Promise<string[]>;
  mostrarJanela(): Promise<void>;
  /** Evento da bandeja "nova tarefa"; devolve cancelar. Opcional p/ fakes. */
  ouvirNovaTarefa?(aoReceber: () => void): Promise<() => void>;
  /** Evento da bandeja pausar/retomar Pomodoro; devolve cancelar. */
  ouvirBandejaPomodoro?(aoReceber: () => void): Promise<() => void>;
}

async function ouvirEventoTauri(
  nome: string, aoReceber: () => void,
): Promise<() => void> {
  if (!ehTauri()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen(nome, () => aoReceber());
}

export function criarAdaptadorSistema(): AdaptadorSistema {
  return {
    async autostartAtivo() {
      if (!ehTauri()) return false;
      const { isEnabled } = await import('@tauri-apps/plugin-autostart');
      return isEnabled();
    },
    async definirAutostart(ligado) {
      if (!ehTauri()) return;
      const { enable, disable } = await import('@tauri-apps/plugin-autostart');
      if (ligado) await enable();
      else await disable();
    },
    async definirFecharParaBandeja(ligado) {
      if (!ehTauri()) return;
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('definir_fechar_para_bandeja', { ligado });
    },
    async registrarAtalhoGlobal(atalho, aoAcionar) {
      if (!ehTauri()) return;
      const { register, isRegistered, unregister } = await import(
        '@tauri-apps/plugin-global-shortcut'
      );
      // Sem duplicar: se já é nosso, desregistra antes de registrar.
      if (await isRegistered(atalho)) await unregister(atalho);
      try {
        await register(atalho, (evento) => {
          if (evento.state === 'Pressed') aoAcionar();
        });
      } catch {
        throw new Error(
          `Não foi possível registrar o atalho ${atalho}: ele pode estar em uso por outro programa.`,
        );
      }
    },
    async desregistrarAtalhoGlobal(atalho) {
      if (!ehTauri()) return;
      const { unregister, isRegistered } = await import(
        '@tauri-apps/plugin-global-shortcut'
      );
      if (await isRegistered(atalho)) await unregister(atalho);
    },
    async atualizarBandeja(estado) {
      if (!ehTauri()) return;
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('atualizar_bandeja', {
        pendentesHoje: estado.pendentesHoje,
        foco: estado.foco,
      });
    },
    async abrirUrlExterna(url) {
      // Trade-off da capability opener (https://** e http://** em
      // src-tauri/capabilities/default.json): os links das tarefas são
      // arbitrários (qualquer site do usuário, inclusive http sem TLS) e
      // a página proxy do Google mora no domínio da API, então não dá
      // para fechar uma allowlist de domínios sem quebrar links
      // legítimos. Os dois lados permitem só http/https, alinhados:
      // aqui o adaptador recusa o resto, e a capability nem deixa o
      // plugin abrir file:/protocolos do sistema.
      let protocolo: string;
      try {
        protocolo = new URL(url).protocol;
      } catch {
        throw new Error('Link inválido.');
      }
      if (protocolo !== 'https:' && protocolo !== 'http:') {
        throw new Error('Só links http/https podem ser abertos.');
      }
      if (!ehTauri()) {
        window.open(url, '_blank', 'noopener');
        return;
      }
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
    },
    async ouvirDeepLink(aoReceber) {
      if (!ehTauri()) return () => undefined;
      const { onOpenUrl } = await import('@tauri-apps/plugin-deep-link');
      return onOpenUrl(aoReceber);
    },
    async deepLinkInicial() {
      if (!ehTauri()) return [];
      const { getCurrent } = await import('@tauri-apps/plugin-deep-link');
      return (await getCurrent()) ?? [];
    },
    ouvirNovaTarefa: (aoReceber) => ouvirEventoTauri('nova-tarefa', aoReceber),
    ouvirBandejaPomodoro: (aoReceber) =>
      ouvirEventoTauri('bandeja-pomodoro', aoReceber),
    async mostrarJanela() {
      if (!ehTauri()) return;
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const janela = getCurrentWindow();
      await janela.show();
      await janela.unminimize();
      await janela.setFocus();
    },
  };
}
