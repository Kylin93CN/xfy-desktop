use std::{os::windows::process::CommandExt, path::PathBuf, process::Command, sync::Mutex};
use webview2_com::{take_pwstr, Microsoft::Web::WebView2::Win32::GetAvailableCoreWebView2BrowserVersionString};
use windows_core::{PCWSTR, PWSTR};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONINFORMATION, MB_OK, MB_YESNO,
};

fn available_version() -> Option<String> {
    let mut version = PWSTR::null();
    unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version) }.ok()?;
    let version = take_pwstr(version);
    (!version.is_empty()).then_some(version)
}

pub(crate) fn message(text: &str, options: u32) -> i32 {
    let title: Vec<u16> = "小肥鱼桌面伙伴\0".encode_utf16().collect();
    let text: Vec<u16> = text.encode_utf16().chain([0]).collect();
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), options) }
}

fn install() -> bool {
    let Some(windows) = std::env::var_os("SystemRoot") else { return false };
    Command::new(PathBuf::from(windows).join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .args(["-NoProfile", "-NonInteractive", "-Command", include_str!("webview2_install.ps1")])
        .creation_flags(0x08000000)
        .status()
        .is_ok_and(|status| status.success())
}

#[tauri::command]
pub fn webview2_version() -> Option<String> {
    available_version()
}

#[tauri::command]
pub async fn install_webview2() -> Result<String, String> {
    static INSTALLING: Mutex<()> = Mutex::new(());
    tauri::async_runtime::spawn_blocking(|| {
        let _installation = INSTALLING.try_lock().map_err(|_| "WebView2 正在安装。".to_string())?;
        if let Some(version) = available_version() { return Ok(version); }
        install();
        available_version().ok_or_else(|| "WebView2 下载或安装未完成。请检查网络，再重新尝试。".to_string())
    }).await.map_err(|_| "无法启动 WebView2 安装。".to_string())?
}

pub enum StartupCheck {
    Ready,
    Cancelled,
    Failed(&'static str),
}

pub fn check_or_install(check_only: bool) -> StartupCheck {
    if let Some(version) = available_version() {
        if check_only {
            message(&format!("Microsoft Edge WebView2 Runtime 可用，版本 {version}。"), MB_OK | MB_ICONINFORMATION);
        }
        return StartupCheck::Ready;
    }
    if message("小肥鱼需要 Microsoft Edge WebView2 Runtime。\n\n现在从微软下载并安装吗？需要联网。",
               MB_YESNO | MB_ICONINFORMATION | MB_DEFBUTTON2) != IDYES {
        return StartupCheck::Cancelled;
    }
    let installed = install();
    if let Some(version) = available_version() {
        if check_only {
            message(&format!("Microsoft Edge WebView2 Runtime 已就绪，版本 {version}。"), MB_OK | MB_ICONINFORMATION);
        }
        return StartupCheck::Ready;
    }
    let detail = if installed { "安装已结束，但系统尚未找到运行环境。请重启电脑后再试。" }
                 else { "下载或安装未完成。请检查网络，或在微软官网手动安装后再启动。" };
    StartupCheck::Failed(detail)
}
