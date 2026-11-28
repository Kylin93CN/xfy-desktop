use std::sync::{atomic::{AtomicU64, Ordering}, Mutex};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow};

pub const LABEL: &str = "pet-context";

#[derive(Default)]
struct MenuState {
    current: Mutex<Option<serde_json::Value>>,
    sequence: AtomicU64,
}

pub fn install(app: &tauri::AppHandle, port: u16) -> tauri::Result<()> {
    app.manage(MenuState::default());
    let url = format!("http://127.0.0.1:{port}/?pet-menu=1").parse().expect("valid loopback URL");
    crate::app_webview(app, LABEL, WebviewUrl::External(url), port)
        .title("桌宠快捷菜单").transparent(true).decorations(false).shadow(false)
        .focused(false).visible(false).always_on_top(true).skip_taskbar(true).resizable(false).build()?;
    Ok(())
}

#[tauri::command]
pub async fn open_pet_menu(window: WebviewWindow, x: f64, y: f64, name: String,
                          continuous: bool, appearance: Option<serde_json::Value>) -> Result<(), String> {
    let role = window.label().strip_prefix("role-").filter(|id| crate::valid_role(id)).ok_or("角色窗口无效")?;
    if !x.is_finite() || !y.is_finite() || name.is_empty() || name.chars().count() > 80 {
        return Err("快捷菜单参数无效".into());
    }
    let app = window.app_handle();
    if crate::mvp_power::paused(app) { return Ok(()); }
    let position = window.inner_position().map_err(|e| e.to_string())?;
    let factor = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let physical_x = position.x + (x * factor).clamp(0.0, size.width as f64).round() as i32;
    let physical_y = position.y + (y * factor).clamp(0.0, size.height as f64).round() as i32;
    let monitor = window.monitor_from_point(physical_x as f64, physical_y as f64).map_err(|e| e.to_string())?
        .or(window.current_monitor().map_err(|e| e.to_string())?).ok_or("找不到鼠标所在显示器")?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let mut right = area.position.x + area.size.width as i32;
    let mut upper = area.position.y;
    let mut bottom = area.position.y + area.size.height as i32;
    let preferred_width = (620.0 * scale).round() as i32;
    let preferred_height = (480.0 * scale).round() as i32;
    if right - physical_x < preferred_width {
        // Keep the cursor anchor when another display continues the work area to the right.
        for adjacent in window.available_monitors().unwrap_or_default() {
            let next = adjacent.work_area();
            let shared_top = upper.max(next.position.y);
            let shared_bottom = bottom.min(next.position.y + next.size.height as i32);
            if next.position.x == right && adjacent.scale_factor() == scale
                && (shared_top..shared_bottom).contains(&physical_y)
                && shared_bottom - shared_top >= preferred_height
            {
                right += next.size.width as i32;
                upper = shared_top;
                bottom = shared_bottom;
                break;
            }
        }
    }
    let width = preferred_width.min(right - area.position.x);
    let height = preferred_height.min(bottom - upper);
    let left = physical_x.clamp(area.position.x, right - width);
    let top = physical_y.clamp(upper, bottom - height);
    let menu = app.get_webview_window(LABEL).ok_or("快捷菜单窗口不可用")?;
    menu.set_position(PhysicalPosition::new(left, top)).map_err(|e| e.to_string())?;
    menu.set_size(PhysicalSize::new(width as u32, height as u32)).map_err(|e| e.to_string())?;
    let state = app.state::<MenuState>();
    let generation = state.sequence.fetch_add(1, Ordering::Relaxed) + 1;
    let request = serde_json::json!({"generation":generation, "roleId":role, "name":name,
        "continuous":continuous, "localVoice":cfg!(target_pointer_width="64"), "appearance":appearance,
        "x":(physical_x-left) as f64/scale, "y":(physical_y-top) as f64/scale});
    *state.current.lock().map_err(|_| "快捷菜单状态不可用")? = Some(request.clone());
    app.emit_to(LABEL, "pet-context-open", request).map_err(|e| e.to_string())?;
    menu.show().map_err(|e| e.to_string())?;
    menu.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn current_pet_menu(window: WebviewWindow) -> Option<serde_json::Value> {
    if window.label() != LABEL { return None; }
    window.state::<MenuState>().current.lock().ok()?.clone()
}

pub fn dismiss(app: &tauri::AppHandle, generation: Option<u64>) {
    let Some(state) = app.try_state::<MenuState>() else { return; };
    let Ok(mut current) = state.current.lock() else { return; };
    if generation.is_some() && current.as_ref().and_then(|value| value["generation"].as_u64()) != generation { return; }
    if current.take().is_none() { return; }
    drop(current);
    if let Some(menu) = app.get_webview_window(LABEL) { let _ = menu.hide(); }
    let _ = app.emit_to(LABEL, "pet-context-close", ());
}

#[tauri::command]
pub fn close_pet_menu(window: WebviewWindow, generation: u64) {
    if window.label() == LABEL { dismiss(window.app_handle(), Some(generation)); }
}
