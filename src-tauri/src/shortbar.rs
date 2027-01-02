use crate::{AppState, store};
use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow,
};

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Size {
    Small,
    #[default]
    Medium,
    Large,
    Compact,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Position {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Shortbar {
    size: Size,
    position: Option<Position>,
}

fn axis(start: i32, total: u32, size: u32, fraction: f64) -> i32 {
    start + (total.saturating_sub(size) as f64 * fraction.clamp(0., 1.)).round() as i32
}

fn relative(start: i32, total: u32, size: u32, position: i32) -> f64 {
    ((position - start) as f64 / total.saturating_sub(size).max(1) as f64).clamp(0., 1.)
}

#[cfg(target_os = "macos")]
pub fn configure(window: &WebviewWindow) -> tauri::Result<()> {
    use objc2_app_kit::{NSWindow, NSWindowAnimationBehavior};
    let native = window.ns_window()?.cast::<NSWindow>();
    unsafe { (*native).setAnimationBehavior(NSWindowAnimationBehavior::None) };
    Ok(())
}

#[cfg(target_os = "macos")]
fn notch_height() -> f64 {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSScreen};
    let Some(main) = MainThreadMarker::new() else {
        return 0.;
    };
    let point = NSEvent::mouseLocation();
    for screen in NSScreen::screens(main).iter() {
        let frame = screen.frame();
        if (frame.origin.x..frame.origin.x + frame.size.width).contains(&point.x)
            && (frame.origin.y..frame.origin.y + frame.size.height).contains(&point.y)
        {
            return screen.safeAreaInsets().top;
        }
    }
    0.
}

pub fn place(window: &WebviewWindow, bar: Shortbar) {
    let app = window.app_handle();
    let display = app
        .cursor_position()
        .ok()
        .and_then(|pt| app.monitor_from_point(pt.x, pt.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let (width, height) = match bar.size {
        Size::Small => (200., 78.),
        Size::Medium => (350., 84.),
        Size::Large => (446., 164.),
        Size::Compact => (328., 44.),
    };
    if let Some(monitor) = display {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let compact = bar.size == Size::Compact;
        #[cfg(target_os = "macos")]
        let top_inset = if compact { notch_height() } else { 0. };
        #[cfg(not(target_os = "macos"))]
        let top_inset = 0.;
        let at_notch = top_inset > 0.;
        let height = if at_notch { top_inset + 28. } else { height };
        let w = (width * scale).round() as u32;
        let h = (height * scale).round() as u32;
        #[cfg(target_os = "macos")]
        if let Ok(handle) = window.ns_window() {
            use objc2_app_kit::{NSFloatingWindowLevel, NSStatusWindowLevel, NSWindow};
            let native = handle.cast::<NSWindow>();
            unsafe {
                (*native).setLevel(if at_notch {
                    NSStatusWindowLevel
                } else {
                    NSFloatingWindowLevel
                })
            };
        }
        let x = if at_notch {
            axis(monitor.position().x, monitor.size().width, w, 0.5)
        } else {
            let fraction = if compact {
                0.5
            } else {
                bar.position.map_or(0.5, |p| p.x)
            };
            axis(area.position.x, area.size.width, w, fraction)
        };
        let y = if at_notch {
            monitor.position().y
        } else if compact {
            area.position.y
        } else if let Some(p) = bar.position {
            axis(area.position.y, area.size.height, h, p.y)
        } else {
            axis(
                area.position.y,
                area.size.height,
                h + (18. * scale).round() as u32,
                1.,
            )
        };
        let size = PhysicalSize::new(w, h);
        let origin = PhysicalPosition::new(x, y);
        let resize = window.outer_size().ok() != Some(size);
        if resize {
            let _ = window.set_size(size);
        }
        if resize || window.outer_position().ok() != Some(origin) {
            let _ = window.set_position(origin);
        }
    } else {
        let _ = window.set_size(LogicalSize::new(width, height));
    }
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn tv_show_meter(window: *mut std::ffi::c_void) -> bool;
    fn tv_hide_meter();
}

pub fn show(app: &AppHandle, bar: Shortbar) {
    if let Some(window) = app.get_webview_window("meter") {
        let _ = app.run_on_main_thread(move || {
            place(&window, bar);
            let _ = window.emit("shortbar", bar);
            #[cfg(target_os = "macos")]
            if bar.size == Size::Compact
                && window
                    .ns_window()
                    .is_ok_and(|w| unsafe { tv_show_meter(w) })
            {
                return;
            }
            let _ = window.show();
        });
    }
}

#[tauri::command]
pub fn drag_meter(
    window: WebviewWindow,
    state: tauri::State<AppState>,
) -> Result<(), &'static str> {
    if window.label() != "meter" || state.prefs.lock().unwrap().shortbar.size == Size::Compact {
        return Err("saveError");
    }
    state.dragging.store(true, Ordering::Release);
    window.start_dragging().map_err(|_| "saveError")
}

fn position(window: &WebviewWindow) -> Option<Position> {
    let monitor = window.current_monitor().ok()??;
    let area = monitor.work_area();
    let pt = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    Some(Position {
        x: relative(area.position.x, area.size.width, size.width, pt.x),
        y: relative(area.position.y, area.size.height, size.height, pt.y),
    })
}

pub fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window("meter") else {
        return;
    };
    let state = app.state::<AppState>();
    if state.dragging.swap(false, Ordering::AcqRel)
        && let Some(pos) = position(&window)
    {
        let mut prefs = state.prefs.lock().unwrap();
        let mut updated = prefs.clone();
        updated.shortbar.position = Some(pos);
        if store(&state.path, &updated).is_ok() {
            *prefs = updated;
            let _ = app.emit_to("main", "shortbar", prefs.shortbar);
        } else {
            let _ = app.emit_to("main", "storage-error", "saveError");
        }
    }
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(|| unsafe { tv_hide_meter() });
    let _ = window.hide();
}

// A non-key WebKit window can miss both enter and leave events.
#[tauri::command]
pub fn meter_hovered(window: WebviewWindow) -> bool {
    if window.label() != "meter" {
        return false;
    }
    let (Ok(point), Ok(origin), Ok(size)) = (
        window.app_handle().cursor_position(),
        window.inner_position(),
        window.inner_size(),
    ) else {
        return false;
    };
    let x = point.x - f64::from(origin.x);
    let y = point.y - f64::from(origin.y);
    (0.0..f64::from(size.width)).contains(&x) && (0.0..f64::from(size.height)).contains(&y)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn positions_clamp_on_different_displays() {
        assert_eq!(axis(-1440, 1440, 350, 0.5), -895);
        assert_eq!(axis(20, 400, 446, 1.), 20);
        assert_eq!(axis(0, 1000, 200, 1.3), 800);
        assert_eq!(relative(40, 900, 300, -90), 0.);
        assert_eq!(relative(0, 900, 300, 999), 1.);
        assert_eq!(
            axis(-2560, 2560, 700, relative(-2560, 2560, 700, -1000)),
            -1000
        );
        assert_eq!(Shortbar::default().size, Size::Medium);
    }
}
