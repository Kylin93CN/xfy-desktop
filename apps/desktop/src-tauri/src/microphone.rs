use std::{fs, path::PathBuf, sync::{atomic::{AtomicBool, Ordering}, Arc}};
use tauri::WebviewWindow;
use webview2_com::{CoTaskMemPWSTR, PermissionRequestedEventHandler, Microsoft::Web::WebView2::Win32::*};
use windows_core::Interface;

pub struct MicrophoneAccess {
    allowed: Arc<AtomicBool>,
    preference: PathBuf,
}

impl MicrophoneAccess {
    pub fn new(preference: PathBuf) -> Self {
        let access = Self {allowed: Arc::new(AtomicBool::new(false)), preference};
        access.allowed.store(access.saved() == Some(true), Ordering::Release);
        access
    }

    fn saved(&self) -> Option<bool> {
        match fs::read_to_string(&self.preference).ok()?.as_str() {
            "allowed" => Some(true),
            "declined" => Some(false),
            _ => None,
        }
    }

    fn remember(&self, allowed: bool) -> std::io::Result<()> {
        fs::write(&self.preference, if allowed { "allowed" } else { "declined" })?;
        self.allowed.store(allowed, Ordering::Release);
        Ok(())
    }
}

#[tauri::command]
pub fn get_mic_permission(window: WebviewWindow, access: tauri::State<MicrophoneAccess>) -> Result<Option<bool>, String> {
    if window.label() != "main" {
        return Err("请在小肥鱼控制台设置麦克风权限。".into());
    }
    Ok(access.saved())
}

#[tauri::command]
pub fn set_mic_permission(window: WebviewWindow, access: tauri::State<MicrophoneAccess>, allowed: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在小肥鱼控制台设置麦克风权限。".into());
    }
    access.remember(allowed).map_err(|_| "无法保存麦克风选择。".into())
}

pub fn install(window: &WebviewWindow, access: &MicrophoneAccess, port: u16) -> tauri::Result<()> {
    let allowed = access.allowed.clone();
    window.with_webview(move |webview| {
        let native = unsafe { webview.controller().CoreWebView2() };
        let Ok(native) = native else { return; };
        let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()); };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND_UNKNOWN_PERMISSION;
            unsafe { args.PermissionKind(&mut kind)?; }
            if kind != COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                return Ok(());
            }
            let mut raw = windows_core::PWSTR::null();
            unsafe { args.Uri(&mut raw)?; }
            let address = CoTaskMemPWSTR::from(raw).to_string();
            let origin_matches = tauri::Url::parse(&address).is_ok_and(|url| {
                url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port_or_known_default() == Some(port)
            });
            let state = if origin_matches && allowed.load(Ordering::Acquire) {
                COREWEBVIEW2_PERMISSION_STATE_ALLOW
            } else {
                COREWEBVIEW2_PERMISSION_STATE_DENY
            };
            unsafe {
                if let Ok(current) = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>() {
                    current.SetSavesInProfile(false)?;
                }
                args.SetState(state)
            }
        }));
        let mut token = 0;
        if let Err(error) = unsafe { native.add_PermissionRequested(&handler, &mut token) } {
            eprintln!("Unable to install the microphone permission handler: {error}");
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn consent_round_trips_across_application_instances() {
        let file = std::env::temp_dir().join(format!("xfy-mic-test-{}", std::process::id()));
        let access = MicrophoneAccess::new(file.clone());
        assert_eq!(access.saved(), None);
        access.remember(true).unwrap();
        let access = MicrophoneAccess::new(file.clone());
        assert_eq!(access.saved(), Some(true));
        assert!(access.allowed.load(Ordering::Acquire));
        access.remember(false).unwrap();
        let access = MicrophoneAccess::new(file.clone());
        assert_eq!(access.saved(), Some(false));
        assert!(!access.allowed.load(Ordering::Acquire));
        fs::remove_file(file).unwrap();
    }
}
