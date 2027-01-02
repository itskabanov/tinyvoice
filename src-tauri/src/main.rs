#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
#[cfg(target_os = "macos")]
mod fn_key;
mod import;
mod keyboard;
mod models;
mod output;
#[cfg(all(windows, feature = "portable"))]
mod portable;
mod recorder;
mod releases;
mod shortbar;
mod statistics;
mod storage;
mod tray;
mod updates;

use recorder::Action;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::{
        LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Sender},
    },
    time::Instant,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const PORTABLE: bool = cfg!(all(windows, feature = "portable"));
const SHORTCUTS: [&str; 4] = [
    "Alt+Space",
    "Control+Shift+Space",
    "Alt+Shift+D",
    "Control+Alt+V",
];
static LOCALES: LazyLock<serde_json::Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../src/locales.json")).unwrap());

#[derive(Serialize, Deserialize, Clone)]
struct Preferences {
    lang: String,
    #[serde(default, skip_serializing)]
    english: bool,
    #[serde(default, rename = "interfaceLanguage")]
    interface_language: Option<String>,
    device: String,
    shortcut: String,
    #[serde(default, rename = "pushToTalk")]
    push_to_talk: bool,
    #[serde(default, rename = "followKeyboard")]
    follow_keyboard: bool,
    #[serde(default = "default_typing_speed", rename = "typingSpeed")]
    typing_speed: u16,
    #[serde(default)]
    shortbar: shortbar::Shortbar,
    paste: bool,
    updates: bool,
    #[serde(default = "enabled", rename = "appUpdates")]
    app_updates: bool,
    #[serde(default = "enabled", rename = "showInMenuBar")]
    show_in_menu_bar: bool,
}

fn enabled() -> bool {
    true
}

fn default_typing_speed() -> u16 {
    40
}

fn language_code(tag: &str) -> String {
    let tag = tag.trim().to_ascii_lowercase().replace('_', "-");
    let mut parts = tag.split(['-', '.', '@']);
    let base = parts.next().unwrap_or_default();
    let variants: Vec<_> = parts.collect();
    let has = |value| variants.contains(&value);
    match base {
        "zh" if has("yue") => "yue",
        "zh" if !has("hans") && (has("hant") || has("tw") || has("hk") || has("mo")) => "zh-Hant",
        "zh" => "zh-Hans",
        "uz" if has("cyrl") || has("cyrillic") => "uz-Cyrl",
        "uz" => "uz-Latn",
        "ckb" => "ku-Sorani",
        "ku" if has("arab") || has("sorani") || has("iq") || has("ir") => "ku-Sorani",
        "ku" | "kmr" => "ku-Kurmanji",
        "iw" => "he",
        "nb" | "nn" => "no",
        "in" => "id",
        _ => base,
    }
    .to_string()
}

fn system_language() -> String {
    language_code(&sys_locale::get_locale().unwrap_or_default())
}

fn ui_language(prefs: &Preferences) -> String {
    prefs
        .interface_language
        .clone()
        .or_else(|| {
            sys_locale::get_locales()
                .map(|tag| language_code(&tag))
                .find(|tag| LOCALES.get(tag).is_some())
        })
        .filter(|lang| LOCALES.get(lang).is_some())
        .unwrap_or_else(|| "en".into())
}

impl Default for Preferences {
    fn default() -> Self {
        let lang = system_language();
        Self {
            lang: if matches!(lang.as_str(), "ru" | "uk") {
                lang
            } else {
                "en".into()
            },
            english: false,
            interface_language: None,
            device: String::new(),
            shortcut: SHORTCUTS[if cfg!(target_os = "macos") { 0 } else { 1 }].into(),
            push_to_talk: false,
            follow_keyboard: false,
            typing_speed: default_typing_speed(),
            shortbar: shortbar::Shortbar::default(),
            updates: true,
            app_updates: true,
            show_in_menu_bar: true,
            paste: std::env::var_os("WAYLAND_DISPLAY").is_none(),
        }
    }
}

struct AppState {
    prefs: Mutex<Preferences>,
    path: PathBuf,
    tx: Sender<Action>,
    first_window: AtomicBool,
    first: bool,
    bound: AtomicBool,
    editing: AtomicBool,
    downloading: AtomicBool,
    dragging: AtomicBool,
    warmed: AtomicBool,
    releases: Mutex<releases::Releases>,
}

#[derive(Serialize)]
struct Snapshot {
    prefs: Preferences,
    locale: String,
    installed: Vec<String>,
    shortcuts: [&'static str; 4],
    bound: bool,
    platform: &'static str,
    keyboard: bool,
    wayland: bool,
    first: bool,
    system: String,
    version: String,
    release: Option<String>,
    startup: bool,
    portable: bool,
}

#[tauri::command]
fn snapshot(app: AppHandle, state: State<AppState>) -> Snapshot {
    let prefs = state.prefs.lock().unwrap().clone();
    let (release, startup) = {
        let releases = state.releases.lock().unwrap();
        (releases.version(), releases.starting())
    };
    Snapshot {
        locale: ui_language(&prefs),
        prefs,
        installed: models::installed(&app),
        shortcuts: SHORTCUTS,
        bound: state.bound.load(Ordering::Acquire),
        platform: std::env::consts::OS,
        keyboard: keyboard::supported(),
        first: state.first,
        system: system_language(),
        version: app.package_info().version.to_string(),
        release,
        startup,
        portable: PORTABLE,
        wayland: cfg!(target_os = "linux") && std::env::var_os("WAYLAND_DISPLAY").is_some(),
    }
}

#[tauri::command]
fn ready(window: tauri::WebviewWindow, state: State<AppState>) {
    if window.label() == "meter" {
        let bar = state.prefs.lock().unwrap().shortbar;
        shortbar::place(&window, bar);
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = window.set_size(tauri::LogicalSize::new(600., 490.));
    if window.label() == "main" && state.first_window.swap(false, Ordering::AcqRel) {
        show(window.app_handle(), "dictate");
    }
}

#[tauri::command]
async fn prepare(state: State<'_, AppState>) -> Result<(), &'static str> {
    let (tx, rx) = mpsc::channel();
    state
        .tx
        .send(Action::Prepare(tx))
        .map_err(|_| "modelError")?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(Err("modelError")))
        .await
        .map_err(|_| "modelError")?
}

#[tauri::command]
fn devices() -> Vec<String> {
    audio::devices()
}

#[tauri::command]
fn toggle(state: State<AppState>, cancel: bool) {
    let _ = state.tx.send(if cancel {
        Action::Cancel
    } else {
        Action::Toggle
    });
}

#[tauri::command]
fn hold(state: State<AppState>, pressed: bool) {
    let _ = state.tx.send(if pressed {
        Action::Hold
    } else {
        Action::Release
    });
}

#[tauri::command]
fn editing(state: State<AppState>, active: bool) {
    state.editing.store(active, Ordering::Release);
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Binding {
    Global(Shortcut),
    #[cfg(target_os = "macos")]
    Fn,
}

impl Binding {
    fn register(self, app: &AppHandle) -> Result<(), &'static str> {
        match self {
            Self::Global(key) => app
                .global_shortcut()
                .register(key)
                .map_err(|_| "shortcutError"),
            #[cfg(target_os = "macos")]
            Self::Fn => fn_key::bind(app),
        }
    }

    fn unregister(self, app: &AppHandle) {
        match self {
            Self::Global(key) => {
                let _ = app.global_shortcut().unregister(key);
            }
            #[cfg(target_os = "macos")]
            Self::Fn => fn_key::unbind(),
        }
    }
}

fn shortcut(value: &str) -> Result<Binding, &'static str> {
    #[cfg(target_os = "macos")]
    if value == "Fn" {
        return Ok(Binding::Fn);
    }
    let invalid = "shortcutError";
    if value.len() > 64 {
        return Err(invalid);
    }
    let parsed = value.parse::<Shortcut>().map_err(|_| invalid)?;
    let paste = if cfg!(target_os = "macos") {
        Modifiers::SUPER
    } else {
        Modifiers::CONTROL
    };
    if parsed.key == Code::Escape
        || (parsed.mods == paste && parsed.key == Code::KeyV)
        || value.split('+').count() != parsed.mods.bits().count_ones() as usize + 1
    {
        return Err(invalid);
    }
    Ok(Binding::Global(parsed))
}

#[tauri::command]
fn check_fn_shortcut() -> Result<(), &'static str> {
    #[cfg(target_os = "macos")]
    return fn_key::check();
    #[cfg(not(target_os = "macos"))]
    Err("shortcutError")
}

#[tauri::command]
async fn open_author() -> Result<(), ()> {
    tauri::async_runtime::spawn_blocking(|| open::that("https://github.com/itskabanov"))
        .await
        .map_err(|_| ())?
        .map_err(|_| ())
}

#[tauri::command]
fn copy(text: String, clipboard: State<output::Clipboard>) -> Result<(), &'static str> {
    clipboard.write(&text)
}

#[tauri::command]
async fn install(app: AppHandle, lang: String) -> Result<Vec<String>, &'static str> {
    let state = app.state::<AppState>();
    if state.downloading.swap(true, Ordering::AcqRel) {
        return Err("networkError");
    }
    let worker = app.clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || models::download(&worker, &lang)).await;
    state.downloading.store(false, Ordering::Release);
    result.map_err(|_| "networkError")??;
    Ok(models::installed(&app))
}

#[tauri::command]
fn save(
    app: AppHandle,
    state: State<AppState>,
    prefs: Preferences,
) -> Result<Snapshot, &'static str> {
    let key = shortcut(&prefs.shortcut)?;
    let mut current = state.prefs.lock().unwrap();
    if prefs
        .interface_language
        .as_ref()
        .is_some_and(|lang| LOCALES.get(lang).is_none())
        || !models::installed(&app).contains(&prefs.lang)
        || prefs.device.len() > 1024
        || !(10..=150).contains(&prefs.typing_speed)
    {
        return Err("saveError");
    }
    let was_bound = state.bound.load(Ordering::Acquire);
    let previous = shortcut(&current.shortcut).ok();
    let change = previous != Some(key) || (!was_bound && state.editing.load(Ordering::Acquire));
    if change {
        key.register(&app)?;
    }
    let visibility_changed =
        cfg!(target_os = "macos") && current.show_in_menu_bar != prefs.show_in_menu_bar;
    let persist = || {
        if visibility_changed {
            tray::set_visible(&app, prefs.show_in_menu_bar)?;
        }
        if store(&state.path, &prefs).is_err() {
            if visibility_changed {
                let _ = tray::set_visible(&app, current.show_in_menu_bar);
            }
            return Err("saveError");
        }
        Ok(())
    };
    if let Err(error) = persist() {
        if change {
            key.unregister(&app);
        }
        return Err(error);
    }
    if change {
        if was_bound && let Some(previous) = previous {
            previous.unregister(&app);
        }
        state.bound.store(true, Ordering::Release);
    }
    if prefs.shortbar != current.shortbar {
        let _ = app.emit_to("meter", "shortbar", prefs.shortbar);
    }
    let language_change = current.interface_language != prefs.interface_language;
    if current.app_updates && !prefs.app_updates {
        state.releases.lock().unwrap().cancel();
    }
    *current = prefs;
    drop(current);
    let result = snapshot(app.clone(), state);
    if language_change {
        let _ = app.emit("locale", &result.locale);
    }
    Ok(result)
}

fn store(path: &std::path::Path, prefs: &Preferences) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, serde_json::to_vec(prefs)?)?;
    fs::rename(tmp, path)
}

fn show(app: &AppHandle, tab: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("navigate", tab);
    }
}

fn open_on_launch(first: bool, bound: bool, mac: bool, show_in_menu_bar: bool) -> bool {
    first || !bound || !mac || !show_in_menu_bar
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        app.set_dock_visibility(false);
        if let Some(meter) = app.get_webview_window("meter") {
            shortbar::configure(&meter)?;
        }
    }
    #[cfg(all(windows, feature = "portable"))]
    let dir = portable::setup(app)?;
    #[cfg(not(all(windows, feature = "portable")))]
    let dir = app.path().app_config_dir()?;
    fs::create_dir_all(&dir)?;
    let path = dir.join("settings.json");
    let saved = fs::read(&path)
        .ok()
        .and_then(|s| serde_json::from_slice::<Preferences>(&s).ok());
    let first = saved.is_none();
    let mut prefs = saved.unwrap_or_default();
    if !(10..=150).contains(&prefs.typing_speed) {
        prefs.typing_speed = default_typing_speed();
    }
    if prefs.english {
        prefs.interface_language = Some("en".into());
        prefs.english = false;
    }
    if shortcut(&prefs.shortcut).is_err() {
        prefs.shortcut = Preferences::default().shortcut;
    }
    let installed = models::installed(app.handle());
    if !installed.contains(&prefs.lang) {
        prefs.lang = installed
            .first()
            .cloned()
            .unwrap_or_else(|| Preferences::default().lang);
        if installed.is_empty() {
            prefs.follow_keyboard = false;
        }
    }
    if !keyboard::supported() {
        prefs.follow_keyboard = false;
    }
    if first {
        store(&path, &prefs)?;
    }
    let bound = shortcut(&prefs.shortcut)?.register(app.handle()).is_ok();
    let open = open_on_launch(
        first,
        bound,
        cfg!(target_os = "macos"),
        prefs.show_in_menu_bar,
    );
    let (tx, rx) = mpsc::channel();
    let releases = releases::Releases::new(prefs.app_updates, &path);
    app.manage(AppState {
        prefs: Mutex::new(prefs),
        path,
        tx,
        first,
        first_window: AtomicBool::new(open),
        bound: AtomicBool::new(bound),
        editing: AtomicBool::new(false),
        downloading: AtomicBool::new(false),
        dragging: AtomicBool::new(false),
        warmed: AtomicBool::new(false),
        releases: Mutex::new(releases),
    });
    app.manage(output::Clipboard::default());
    app.manage(statistics::Statistics::new(&dir));
    tray::setup(app)?;
    let handle = app.handle().clone();
    std::thread::Builder::new()
        .name("dictation".into())
        .stack_size(8 * 1024 * 1024)
        .spawn(move || recorder::run(handle, rx))?;
    let handle = app.handle().clone();
    std::thread::Builder::new()
        .name("update-scheduler".into())
        .stack_size(8 * 1024 * 1024)
        .spawn(move || updates::run(handle))?;

    Ok(())
}

fn main() {
    let mut context = tauri::generate_context!();
    if PORTABLE {
        // Keep the portable WebView profile next to the executable.
        for window in &mut context.config_mut().app.windows {
            window.create = false;
        }
        context.config_mut().identifier.push_str(".portable");
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show(app, "dictate")
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, hotkey, event| {
                    let Some(state) = app.try_state::<AppState>() else {
                        return;
                    };
                    if state.editing.load(Ordering::Acquire) && hotkey.key != Code::Escape {
                        if event.state() == ShortcutState::Pressed {
                            let _ = app.emit_to("main", "current-shortcut", ());
                        }
                        return;
                    }
                    let action = match (hotkey.key, event.state()) {
                        (Code::Escape, ShortcutState::Pressed) => Action::Cancel,
                        (Code::Escape, _) => return,
                        (_, ShortcutState::Pressed) => Action::Down(Instant::now()),
                        (_, ShortcutState::Released) => Action::Up(Instant::now()),
                    };
                    let _ = state.tx.send(action);
                })
                .build(),
        )
        .setup(setup)
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Focused(false) | tauri::WindowEvent::CloseRequested { .. }
                )
                && let Some(state) = window.try_state::<AppState>()
            {
                state.editing.store(false, Ordering::Release);
                let _ = state.tx.send(Action::Release);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            ready,
            releases::startup,
            releases::skip_update,
            releases::restart_to_update,
            prepare,
            snapshot,
            save,
            toggle,
            editing,
            check_fn_shortcut,
            hold,
            install,
            devices,
            audio::microphone,
            shortbar::meter_hovered,
            shortbar::drag_meter,
            import::transcribe,
            tray::refresh_tray,
            tray::check_for_updates,
            tray::quit,
            statistics::statistics,
            statistics::clear_statistics,
            storage::storage,
            storage::remove_pack,
            storage::clear_cache,
            open_author,
            copy,
            output::access
        ])
        .build(context)
        .expect("Could not start TinyVoice")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested {
                code: None | Some(0),
                ref api,
                ..
            } = event
            {
                releases::on_quit(app, api);
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show(app, "dictate");
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcuts_support_single_keys_and_custom_chords() {
        for key in [
            "F8",
            "F13",
            "B",
            "7",
            "Numpad1",
            "Control+Alt+Super+M",
            "Alt+Shift+D",
            "Shift+Period",
        ] {
            assert!(shortcut(key).is_ok(), "{key}");
        }
        for key in [
            "",
            "Escape",
            "Alt+Esc",
            "Control",
            "Control+Control+A",
            "A+B",
            "Unknown",
        ] {
            assert!(shortcut(key).is_err(), "{key}");
        }
        assert!(
            shortcut(if cfg!(target_os = "macos") {
                "Super+V"
            } else {
                "Control+V"
            })
            .is_err()
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn fn_is_a_standalone_shortcut() {
        assert_eq!(shortcut("Fn"), Ok(Binding::Fn));
        assert!(shortcut("Shift+Fn").is_err());
    }

    #[test]
    fn matches_script_and_region_preferences() {
        for (tag, expected) in [
            ("zh_TW", "zh-Hant"),
            ("zh-Hans-HK", "zh-Hans"),
            ("zh-Hant", "zh-Hant"),
            ("ckb-IQ", "ku-Sorani"),
            ("ku-Latn", "ku-Kurmanji"),
            ("uz-Cyrl-UZ", "uz-Cyrl"),
            ("uz", "uz-Latn"),
            ("nb-NO", "no"),
            ("iw-IL", "he"),
        ] {
            assert_eq!(language_code(tag), expected);
            let prefs = Preferences {
                interface_language: Some(expected.into()),
                ..Default::default()
            };
            assert_eq!(ui_language(&prefs), expected);
        }
    }

    #[test]
    fn a_hidden_menu_or_unavailable_shortcut_always_opens_a_window() {
        assert!(!open_on_launch(false, true, true, true));
        assert!(open_on_launch(false, true, true, false));
        assert!(open_on_launch(false, false, true, true));
        assert!(open_on_launch(true, true, true, true));
        assert!(open_on_launch(false, true, false, true));
    }

    #[test]
    fn upgrades_saved_settings_without_changing_model_preferences() {
        let old = r#"{"lang":"ru","english":false,"device":"USB","shortcut":"Alt+Space","paste":false,"updates":false}"#;
        let mut prefs: Preferences = serde_json::from_str(old).unwrap();
        assert!(prefs.app_updates);
        assert!(prefs.show_in_menu_bar);
        assert!(!prefs.follow_keyboard);
        prefs.show_in_menu_bar = false;
        prefs.follow_keyboard = true;
        assert!(!prefs.push_to_talk);
        assert_eq!(prefs.typing_speed, 40);
        prefs.typing_speed = 65;
        prefs.push_to_talk = true;
        prefs.shortcut = "F8".into();
        assert!(!prefs.updates);
        assert_eq!(prefs.device, "USB");
        prefs.app_updates = false;
        prefs.updates = true;
        let saved: Preferences =
            serde_json::from_slice(&serde_json::to_vec(&prefs).unwrap()).unwrap();
        assert!(!saved.app_updates);
        assert!(!saved.show_in_menu_bar);
        assert!(saved.follow_keyboard);
        assert!(saved.push_to_talk);
        assert_eq!(saved.typing_speed, 65);
        assert_eq!(saved.shortcut, "F8");
        assert!(saved.updates);
    }
}
