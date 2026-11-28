use std::sync::{Mutex, OnceLock, atomic::{AtomicBool, Ordering}};
use tauri::Emitter;

static TOGGLE: Mutex<()> = Mutex::new(());
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();

pub fn install_shortcut(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use windows_sys::Win32::{System::LibraryLoader::GetModuleHandleW, UI::WindowsAndMessaging::{SetWindowsHookExW, WH_KEYBOARD_LL}};
    let _ = APP.set(app.clone());
    let hook = unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(shortcut), GetModuleHandleW(std::ptr::null()), 0) };
    if hook.is_null() {
        eprintln!("Unable to register Win+Alt+D: {}", std::io::Error::last_os_error());
    }
    Ok(())
}

unsafe extern "system" fn shortcut(code: i32, message: usize, data: isize) -> isize {
    use windows_sys::Win32::UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT},
        WindowsAndMessaging::{CallNextHookEx, KBDLLHOOKSTRUCT, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP},
    };
    static CAPTURED: AtomicBool = AtomicBool::new(false);
    if code >= 0 && (*(data as *const KBDLLHOOKSTRUCT)).vkCode == 0x44 {
        match message as u32 {
            WM_KEYUP | WM_SYSKEYUP if CAPTURED.swap(false, Ordering::Relaxed) => return 1,
            WM_KEYDOWN | WM_SYSKEYDOWN => {
                if CAPTURED.load(Ordering::Relaxed) { return 1; }
                let pressed = |key: u16| GetAsyncKeyState(i32::from(key)) < 0;
                if (pressed(VK_LWIN) || pressed(VK_RWIN)) && pressed(VK_MENU) && !pressed(VK_CONTROL) && !pressed(VK_SHIFT) {
                    if let Some(app) = APP.get().filter(|app| !crate::mvp_power::paused(app)) {
                        let app = app.clone();
                        if std::thread::Builder::new().spawn(move || {
                            if let Err(error) = toggle(&app) {
                                let _ = app.emit_to("main", "desktop-icons-error", error);
                            }
                        }).is_ok() {
                            CAPTURED.store(true, Ordering::Relaxed);
                            return 1;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, message, data)
}

#[tauri::command]
pub async fn toggle_desktop_icons(app: tauri::AppHandle) -> Result<(), String> {
    toggle(&app)
}

pub fn toggle(app: &tauri::AppHandle) -> Result<(), String> {
    let _operation = TOGGLE.lock().map_err(|_| "桌面图标状态不可用。")?;
    if crate::mvp_power::paused(app) {
        return Err("请先解锁 Windows 再切换桌面图标。".into());
    }
    #[cfg(windows)]
    { windows::toggle() }
    #[cfg(not(windows))]
    { Err("桌面图标切换仅支持 Windows。".into()) }
}

#[cfg(windows)]
mod windows {
    use std::ptr::null_mut;
    use windows_sys::{w, Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{
            FindWindowExW, GetShellWindow, GetWindowLongW, GetWindowThreadProcessId, SendMessageTimeoutW,
            GWL_STYLE, SMTO_ABORTIFHUNG, WM_COMMAND, WS_VISIBLE,
        },
    }};

    fn child(parent: HWND, class: *const u16) -> HWND {
        unsafe { FindWindowExW(parent, null_mut(), class, std::ptr::null()) }
    }

    fn desktop_view() -> Option<(HWND, HWND)> {
        let shell = unsafe { GetShellWindow() };
        if shell.is_null() { return None; }
        let icons = |window| {
            let view = child(window, w!("SHELLDLL_DefView"));
            if view.is_null() { return None; }
            let list = child(view, w!("SysListView32"));
            (!list.is_null()).then_some((view, list))
        };
        if let Some(view) = icons(shell) { return Some(view); }

        let mut explorer = 0;
        unsafe { GetWindowThreadProcessId(shell, &mut explorer) };
        if explorer == 0 { return None; }
        let mut worker = null_mut();
        loop {
            worker = unsafe { FindWindowExW(null_mut(), worker, w!("WorkerW"), std::ptr::null()) };
            if worker.is_null() { return None; }
            let mut owner = 0;
            unsafe { GetWindowThreadProcessId(worker, &mut owner) };
            if owner == explorer {
                if let Some(view) = icons(worker) { return Some(view); }
            }
        }
    }

    fn visible(list: HWND) -> bool {
        unsafe { GetWindowLongW(list, GWL_STYLE) as u32 & WS_VISIBLE != 0 }
    }

    pub fn toggle() -> Result<(), String> {
        let (view, list) = desktop_view().ok_or("找不到 Windows 桌面，请确认资源管理器正在运行。")?;
        let was_visible = visible(list);
        // Explorer's View → Show desktop icons command also updates its menu check mark.
        let result = unsafe { SendMessageTimeoutW(view, WM_COMMAND, 0x7402, 0, SMTO_ABORTIFHUNG, 1000, null_mut()) };
        if result == 0 || !desktop_view().is_some_and(|(_, icons)| visible(icons) != was_visible) {
            return Err("Windows 资源管理器未完成桌面图标切换。".into());
        }
        Ok(())
    }

    #[cfg(test)]
    #[test]
    #[ignore = "Requires the interactive Windows desktop and briefly toggles its icons"]
    fn explorer_icons_toggle_and_restore() {
        let (_, icons) = desktop_view().expect("Explorer desktop");
        let before = visible(icons);
        let transition = toggle();
        let after = visible(desktop_view().unwrap().1);
        if before != after { toggle().expect("restore desktop icons"); }
        transition.expect("toggle desktop icons");
        assert_ne!(before, after);
        assert_eq!(before, visible(desktop_view().unwrap().1));
    }
}
