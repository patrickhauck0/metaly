use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;

/// Identificador estável (provisório) — também é o service do keyring.
const IDENTIFIER: &str = "br.com.metaly.app";

/// Fechar a janela minimiza para a bandeja só com a opção ligada
/// (toggle nas configurações deste aparelho, padrão desligado).
static FECHAR_PARA_BANDEJA: AtomicBool = AtomicBool::new(false);

/// Serializa o acesso ao keyring (um comando por vez).
static TRAVA_KEYRING: Mutex<()> = Mutex::new(());

fn entrada_keyring(usuario_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(IDENTIFIER, usuario_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn token_get(usuario_id: String) -> Result<Option<String>, String> {
    let _trava = TRAVA_KEYRING.lock().map_err(|e| e.to_string())?;
    match entrada_keyring(&usuario_id)?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn token_set(usuario_id: String, token: String) -> Result<(), String> {
    let _trava = TRAVA_KEYRING.lock().map_err(|e| e.to_string())?;
    entrada_keyring(&usuario_id)?
        .set_password(&token)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn token_clear(usuario_id: String) -> Result<(), String> {
    let _trava = TRAVA_KEYRING.lock().map_err(|e| e.to_string())?;
    match entrada_keyring(&usuario_id)?.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn definir_fechar_para_bandeja(ligado: bool) {
    FECHAR_PARA_BANDEJA.store(ligado, Ordering::Relaxed);
}

/// Monta o menu da bandeja refletindo o estado vindo da UI: pendentes
/// de hoje (item informativo) e Pomodoro (pausar/retomar quando ativo).
fn montar_menu_bandeja(
    app: &tauri::AppHandle,
    pendentes_hoje: u32,
    foco: Option<&str>,
) -> tauri::Result<Menu<tauri::Wry>> {
    let abrir = MenuItem::with_id(app, "abrir", "Abrir", true, None::<&str>)?;
    let nova = MenuItem::with_id(app, "nova-tarefa", "Nova tarefa", true, None::<&str>)?;
    let rotulo_pendentes = if pendentes_hoje == 1 {
        "1 pendente hoje".to_string()
    } else {
        format!("{pendentes_hoje} pendentes hoje")
    };
    let pendentes = MenuItem::with_id(
        app,
        "pendentes",
        rotulo_pendentes,
        false,
        None::<&str>,
    )?;
    let sair = MenuItem::with_id(app, "sair", "Sair", true, None::<&str>)?;
    match foco {
        Some(estado) => {
            let rotulo = if estado == "pausada" {
                "Retomar foco"
            } else {
                "Pausar foco"
            };
            let pomodoro =
                MenuItem::with_id(app, "pomodoro", rotulo, true, None::<&str>)?;
            Menu::with_items(app, &[&abrir, &nova, &pendentes, &pomodoro, &sair])
        }
        None => Menu::with_items(app, &[&abrir, &nova, &pendentes, &sair]),
    }
}

/// A UI chama a cada mudança de pendentes/Pomodoro; menu e tooltip
/// acompanham sem a janela precisar estar visível.
#[tauri::command]
fn atualizar_bandeja(
    app: tauri::AppHandle,
    pendentes_hoje: u32,
    foco: Option<String>,
) -> Result<(), String> {
    let menu = montar_menu_bandeja(&app, pendentes_hoje, foco.as_deref())
        .map_err(|e| e.to_string())?;
    if let Some(bandeja) = app.tray_by_id("main-tray") {
        bandeja.set_menu(Some(menu)).map_err(|e| e.to_string())?;
        let tooltip = match foco.as_deref() {
            Some("pausada") => "Metaly — foco pausado".to_string(),
            Some(_) => "Metaly — foco em andamento".to_string(),
            None if pendentes_hoje > 0 => {
                format!("Metaly — {pendentes_hoje} pendente(s) hoje")
            }
            None => "Metaly".to_string(),
        };
        bandeja.set_tooltip(Some(tooltip)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn mostrar_janela(app: &tauri::AppHandle) {
    if let Some(janela) = app.get_webview_window("main") {
        let _ = janela.show();
        let _ = janela.unminimize();
        let _ = janela.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Single-instance primeiro: segunda abertura foca a janela viva
        // (e, com a feature deep-link, entrega a URL para esta instância).
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            mostrar_janela(app);
        }))
        // SQL sem migrations pré-registradas: o arquivo é por conta
        // (sqlite:conta-<userId>.db) e add_migrations é por nome exato;
        // o adaptador TS cria as tabelas com CREATE TABLE IF NOT EXISTS.
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        // Autostart registrado, desligado por padrão (nada habilita aqui).
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .invoke_handler(tauri::generate_handler![
            token_get,
            token_set,
            token_clear,
            definir_fechar_para_bandeja,
            atualizar_bandeja
        ])
        .setup(|app| {
            let menu = montar_menu_bandeja(app.handle(), 0, None)?;

            let mut bandeja = TrayIconBuilder::with_id("main-tray")
                .tooltip("Metaly")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, evento| match evento.id.as_ref() {
                    "abrir" => mostrar_janela(app),
                    "nova-tarefa" => {
                        mostrar_janela(app);
                        let _ = app.emit("nova-tarefa", ());
                    }
                    // Pausar/retomar sem abrir a janela: a UI decide pelo
                    // estado atual da sessão singleton.
                    "pomodoro" => {
                        let _ = app.emit("bandeja-pomodoro", ());
                    }
                    "sair" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|bandeja, evento| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = evento
                    {
                        mostrar_janela(bandeja.app_handle());
                    }
                });
            if let Some(icone) = app.default_window_icon().cloned() {
                bandeja = bandeja.icon(icone);
            }
            bandeja.build(app)?;
            Ok(())
        })
        .on_window_event(|janela, evento| {
            if let WindowEvent::CloseRequested { api, .. } = evento {
                if FECHAR_PARA_BANDEJA.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = janela.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("erro ao executar o Metaly");
}
