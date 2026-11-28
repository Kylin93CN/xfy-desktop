use std::sync::{atomic::{AtomicBool, Ordering}, Arc};
use tauri::WebviewWindow;
use webview2_com::{CoTaskMemPWSTR, PermissionRequestedEventHandler, Microsoft::Web::WebView2::Win32::*};
use windows_core::Interface;

#[derive(Default)]
pub struct MicrophoneAccess(Arc<AtomicBool>);

#[tauri::command]
pub fn set_mic_permission(window: WebviewWindow, access: tauri::State<MicrophoneAccess>, allowed: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在小肥鱼控制台设置麦克风权限。".into());
    }
    access.0.store(allowed, Ordering::Release);
    Ok(())
}

pub fn install(window: &WebviewWindow, access: &MicrophoneAccess, port: u16) -> tauri::Result<()> {
    let allowed = access.0.clone();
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
