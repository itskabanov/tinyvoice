use crate::{
    AppState, Preferences, audio,
    models::{self, EngineModels, Transcript},
    output,
};
use serde::Serialize;
use std::{
    sync::{atomic::Ordering, mpsc::Receiver},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use tinyasr::Session;

pub enum Action {
    Prepare(std::sync::mpsc::Sender<Result<(), &'static str>>),
    Unload(std::sync::mpsc::Sender<Result<(), &'static str>>),
    File(std::path::PathBuf),
    Down(Instant),
    Up(Instant),
    #[cfg(target_os = "macos")]
    FnStart,
    #[cfg(target_os = "macos")]
    FnCancel,
    Toggle,
    Hold,
    Release,
    Cancel,
}

#[derive(Serialize, Clone, Default)]
pub struct Status {
    holding: bool,
    phase: &'static str,
    text: String,
    seconds: u64,
    level: f32,
    message: &'static str,
    lang: String,
}

fn send(app: &AppHandle, status: Status) {
    let _ = app.emit("recording", status);
}

fn resolve_language(prefs: &Preferences, installed: &[String], layout: Option<&str>) -> String {
    if !prefs.follow_keyboard {
        return prefs.lang.clone();
    }
    layout
        .map(crate::language_code)
        .filter(|code| installed.iter().any(|lang| lang == code))
        .unwrap_or_else(|| prefs.lang.clone())
}

fn prepare(
    app: &AppHandle,
    lang: &str,
    cache: &mut Option<(String, EngineModels)>,
) -> Result<(), &'static str> {
    let pack = models::active(app, models::pack(lang).ok_or("modelError")?);
    let key = format!("{}{}", pack.hash, models::active_vad(app).hash);
    if cache.as_ref().is_none_or(|(file, _)| *file != key) {
        *cache = Some((key, pack.load(app)?));
    }
    app.state::<AppState>()
        .warmed
        .store(true, Ordering::Release);
    Ok(())
}

pub fn run(app: AppHandle, commands: Receiver<Action>) {
    let state = app.state::<AppState>();
    let mut cache: Option<(String, EngineModels)> = None;
    let mut next = None;
    while let Some(action) = next.take().or_else(|| commands.recv().ok()) {
        let trigger = match action {
            Action::Prepare(reply) => {
                let lang = state.prefs.lock().unwrap().lang.clone();
                let _ = reply.send(prepare(&app, &lang, &mut cache));
                continue;
            }
            Action::Unload(reply) => {
                cache = None;
                state.warmed.store(false, Ordering::Release);
                let _ = reply.send(Ok(()));
                continue;
            }
            Action::File(path) => Trigger::File(path),
            Action::Down(t) => Trigger::Shortcut(t),
            #[cfg(target_os = "macos")]
            Action::FnStart => Trigger::Shortcut(Instant::now()),
            Action::Toggle => Trigger::Toggle,
            Action::Hold => Trigger::Hold,
            _ => continue,
        };
        if state.releases.lock().unwrap().starting() {
            continue;
        }
        let preferences = state.prefs.lock().unwrap().clone();
        if crate::PORTABLE && models::installed(&app).is_empty() {
            crate::show(&app, "dictate");
            continue;
        }
        let target = if preferences.paste
            && matches!(trigger, Trigger::Shortcut(_))
            && !app
                .get_webview_window("main")
                .is_some_and(|w| w.is_focused().unwrap_or(false))
        {
            output::capture_target()
        } else {
            None
        };

        let from_mic = !matches!(trigger, Trigger::File(_));
        let escape = app.global_shortcut().register("Escape").is_ok();
        let lang = if from_mic && preferences.follow_keyboard && crate::keyboard::supported() {
            let layout = crate::keyboard::language_tag(&app);
            resolve_language(&preferences, &models::installed(&app), layout.as_deref())
        } else {
            preferences.lang.clone()
        };
        send(
            &app,
            Status {
                phase: "starting",
                holding: trigger.holding(&preferences),
                lang: lang.clone(),
                ..Default::default()
            },
        );
        crate::shortbar::show(&app, preferences.shortbar);
        let result = record(&app, &preferences, &lang, &commands, trigger, &mut cache);
        if escape {
            let _ = app.global_shortcut().unregister("Escape");
        }
        let mut done = Status {
            phase: "idle",
            lang,
            ..Default::default()
        };
        match result {
            Err(error) => done.message = error,
            Ok(None) => {}
            Ok(Some((text, duration))) => {
                done.seconds = duration.as_secs().max(1);
                done.text = text;
                done.message = match app.state::<output::Clipboard>().write(&done.text) {
                    Err(e) => e,
                    Ok(()) if output::paste(target, &done.text).is_some() => "",
                    Ok(()) => "copied",
                };
                if from_mic
                    && app
                        .state::<crate::statistics::Statistics>()
                        .record(&done.text, duration)
                        .is_err()
                {
                    let _ = app.emit_to("main", "storage-error", "saveError");
                }
            }
        }

        let delay = match done.message {
            "" if done.text.is_empty() => 180,
            "" => 540,
            "copied" => 1520,
            _ => 2600,
        };
        send(&app, done);
        if delay > 0 {
            let end = Instant::now() + Duration::from_millis(delay);
            while let Ok(action) =
                commands.recv_timeout(end.saturating_duration_since(Instant::now()))
            {
                if !matches!(action, Action::Up(_) | Action::Release) {
                    next = Some(action);
                    break;
                }
            }
        }
        crate::shortbar::hide(&app);
    }
}

enum Trigger {
    File(std::path::PathBuf),
    Shortcut(Instant),
    Toggle,
    Hold,
}

impl Trigger {
    fn holding(&self, prefs: &Preferences) -> bool {
        matches!(self, Self::Hold)
            || matches!(self, Self::Shortcut(_)) && (prefs.push_to_talk || prefs.shortcut == "Fn")
    }

    fn cancelled(&self, action: &Action) -> bool {
        match action {
            Action::Cancel => true,
            #[cfg(target_os = "macos")]
            Action::FnCancel => matches!(self, Self::Shortcut(_)),
            _ => false,
        }
    }

    fn stop(&mut self, action: Action, push_to_talk: bool) -> bool {
        match action {
            Action::Up(end) => {
                let Trigger::Shortcut(start) = self else {
                    return false;
                };
                if push_to_talk
                    || end.saturating_duration_since(*start) >= Duration::from_millis(350)
                {
                    return true;
                }
                *self = Self::Toggle;
                false
            }
            Action::Down(_) => matches!(self, Self::Toggle),
            #[cfg(target_os = "macos")]
            Action::FnStart | Action::FnCancel => false,
            Action::Release => matches!(self, Self::Hold),
            Action::Toggle | Action::Cancel => true,
            Action::Prepare(_) | Action::Hold | Action::Unload(_) | Action::File(_) => false,
        }
    }
}

fn preview(transcript: &Transcript) -> String {
    let text = &transcript.text;
    let at = text.char_indices().rev().nth(280).map_or(0, |(i, _)| i);
    format!("{} {}", &text[at..], transcript.partial)
        .trim()
        .into()
}

fn record(
    app: &AppHandle,
    prefs: &Preferences,
    lang: &str,
    commands: &Receiver<Action>,
    mut trigger: Trigger,
    cache: &mut Option<(String, EngineModels)>,
) -> Result<Option<(String, Duration)>, &'static str> {
    if let Trigger::File(path) = trigger {
        prepare(app, lang, cache)?;
        let mut session = Session::new(
            &cache.as_ref().unwrap().1.recognizer,
            lang,
            Default::default(),
        )
        .map_err(|_| "modelError")?;
        let mut transcript = Transcript::default();
        transcript.begin(&mut session);
        let mut count = 0u64;
        let mut last = None;
        let complete = crate::import::decode(&path, |samples| {
            while let Ok(action) = commands.try_recv() {
                match action {
                    Action::Cancel | Action::Toggle => return false,
                    Action::Prepare(reply) | Action::Unload(reply) => {
                        let _ = reply.send(Err("saveError"));
                    }
                    _ => {}
                }
            }
            count += samples.len() as u64;
            transcript.apply(session.push(samples));
            if last.is_none_or(|old: Instant| old.elapsed() >= Duration::from_millis(75)) {
                last = Some(Instant::now());
                send(
                    app,
                    Status {
                        phase: "transcribing",
                        seconds: count / 16000,
                        text: preview(&transcript),
                        lang: lang.into(),
                        ..Default::default()
                    },
                );
            }
            true
        })?;
        if !complete {
            return Ok(None);
        }
        transcript.end(&mut session);
        if transcript.text.trim().is_empty() {
            return Err("noSpeech");
        }
        return Ok(Some((
            transcript.text,
            Duration::from_secs(count.div_ceil(16000)),
        )));
    }
    let holding = trigger.holding(prefs);
    let capture = audio::start(&prefs.device)?;
    let start = Instant::now();
    send(
        app,
        Status {
            holding,
            phase: "listening",
            lang: lang.into(),
            ..Default::default()
        },
    );
    prepare(app, lang, cache)?;
    let mut session = Session::new(
        &cache.as_ref().unwrap().1.recognizer,
        lang,
        Default::default(),
    )
    .map_err(|_| "modelError")?;
    let mut transcript = Transcript::default();
    transcript.begin(&mut session);
    let mut last = start;
    let mut meter = audio::VoiceMeter::new(&cache.as_ref().unwrap().1.detector);
    let mut heartbeat = Instant::now();
    let mut frames = 0u64;
    'listening: loop {
        while let Ok(action) = commands.try_recv() {
            if let Action::Unload(reply) = action {
                let _ = reply.send(Err("saveError"));
                continue;
            }
            if let Action::Prepare(reply) = action {
                let _ = reply.send(Ok(()));
                continue;
            }
            if trigger.cancelled(&action) {
                return Ok(None);
            }
            if trigger.stop(action, prefs.push_to_talk || prefs.shortcut == "Fn") {
                break 'listening;
            }
        }
        if capture.failed.load(Ordering::Acquire) || heartbeat.elapsed() > Duration::from_secs(5) {
            return Err("micError");
        }
        if let Ok(samples) = capture.input.recv_timeout(Duration::from_millis(20)) {
            heartbeat = Instant::now();
            frames += samples.len() as u64;
            meter.push(&samples);
            transcript.apply(session.push(&samples));
        }
        if last.elapsed() > Duration::from_millis(50) {
            last = Instant::now();
            send(
                app,
                Status {
                    holding,
                    phase: "listening",
                    text: preview(&transcript),
                    seconds: start.elapsed().as_secs(),
                    level: meter.take(),
                    lang: lang.into(),
                    ..Default::default()
                },
            );
        }
    }
    drop(capture.stream);
    send(
        app,
        Status {
            holding,
            phase: "transcribing",
            text: preview(&transcript),
            seconds: start.elapsed().as_secs().max(1),
            lang: lang.into(),
            ..Default::default()
        },
    );
    for samples in capture.input.try_iter() {
        frames += samples.len() as u64;
        transcript.apply(session.push(&samples));
    }
    transcript.end(&mut session);
    if transcript.text.trim().is_empty() {
        return Err("noSpeech");
    }
    let duration = Duration::from_secs_f64(frames as f64 / f64::from(tinyasr::SAMPLE_RATE));
    Ok(Some((transcript.text, duration)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tap_toggles_and_hold_releases() {
        let now = Instant::now();
        let mut key = Trigger::Shortcut(now);
        assert!(!key.stop(Action::Down(now), false));
        assert!(!key.stop(Action::Up(now + Duration::from_millis(90)), false));
        assert!(key.stop(Action::Down(now + Duration::from_secs(3)), false));
        assert!(Trigger::Shortcut(now).stop(Action::Up(now + Duration::from_millis(350)), false));
        assert!(!Trigger::Toggle.stop(Action::Up(now), false));
    }

    #[test]
    fn push_to_talk_ends_even_on_a_quick_tap() {
        let now = Instant::now();
        for ms in [0, 50, 349, 350, 3000] {
            let mut key = Trigger::Shortcut(now);
            assert!(!key.stop(Action::Down(now), true));
            assert!(!key.stop(Action::Release, true));
            assert!(key.stop(Action::Up(now + Duration::from_millis(ms)), true));
        }
    }

    #[test]
    fn button_releases_only_end_button_holds() {
        assert!(!Trigger::Toggle.stop(Action::Release, true));
        assert!(!Trigger::Hold.stop(Action::Up(Instant::now()), true));
        assert!(Trigger::Hold.stop(Action::Release, true));
        assert!(Trigger::Hold.stop(Action::Cancel, true));
        assert!(Trigger::Shortcut(Instant::now()).stop(Action::Toggle, true));
    }

    #[test]
    fn preview_includes_partial_speech_before_recognition_finishes() {
        let transcript = Transcript {
            text: "Привет".into(),
            partial: "как дела".into(),
        };
        assert_eq!(preview(&transcript), "Привет как дела");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn fn_combinations_do_not_cancel_a_recording_started_from_the_window() {
        for mut trigger in [Trigger::Toggle, Trigger::Hold] {
            assert!(!trigger.stop(Action::FnStart, true));
            assert!(!trigger.cancelled(&Action::FnCancel));
            assert!(!trigger.stop(Action::Up(Instant::now()), true));
        }
        assert!(Trigger::Shortcut(Instant::now()).cancelled(&Action::FnCancel));
    }

    #[test]
    fn keyboard_layout_picks_installed_language_or_falls_back() {
        let installed = vec!["en".to_string(), "ar".to_string()];
        let manual = Preferences {
            lang: "en".into(),
            ..Default::default()
        };
        assert_eq!(resolve_language(&manual, &installed, Some("ar-SA")), "en");
        let automatic = Preferences {
            lang: "en".into(),
            follow_keyboard: true,
            ..Default::default()
        };
        assert_eq!(
            resolve_language(&automatic, &installed, Some("ar-SA")),
            "ar"
        );
        assert_eq!(
            resolve_language(&automatic, &installed, Some("fr-FR")),
            "en"
        );
        assert_eq!(resolve_language(&automatic, &installed, None), "en");
        assert_eq!(
            resolve_language(
                &Preferences {
                    lang: "ar".into(),
                    follow_keyboard: true,
                    ..Default::default()
                },
                &installed,
                Some("en-GB")
            ),
            "en"
        );
    }
}
