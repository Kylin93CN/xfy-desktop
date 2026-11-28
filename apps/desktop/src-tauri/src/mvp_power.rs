//! Session events run independently of the webview being suspended.
use std::sync::{Mutex,mpsc};
use tauri::Manager;

#[derive(Default)]
pub struct PowerState { locked:bool, suspended:bool }
impl PowerState {
    fn paused(&self)->bool {self.locked||self.suspended}
    fn event(&mut self,message:u32,value:usize)->bool {
        match (message,value) {
            (0x2b1,7)=>self.locked=true,
            (0x2b1,8)=>self.locked=false,
            (0x218,4)=>self.suspended=true,
            (0x218,7|18)=>self.suspended=false,
            _=>{},
        }
        self.paused()
    }
}
pub struct SessionPower {state:Mutex<PowerState>,sender:mpsc::Sender<bool>,log:std::path::PathBuf}
fn log(app:&tauri::AppHandle,text:&str) {let _=std::fs::write(&app.state::<SessionPower>().log,text);}

const LOCK_SCRIPT:&str=r#"(()=>{globalThis.__petSessionPaused=true;document.documentElement.dataset.sessionPaused='true';document.querySelectorAll('audio,video').forEach(v=>v.pause());window.dispatchEvent(new Event('pet-session-lock'));})()"#;
const UNLOCK_SCRIPT:&str=r#"(()=>{globalThis.__petSessionPaused=false;delete document.documentElement.dataset.sessionPaused;window.dispatchEvent(new Event('pet-session-unlock'));document.querySelectorAll('video[autoplay]').forEach(v=>{if(v.muted)v.play().catch(()=>{});});})()"#;

#[cfg(windows)]
fn webviews(app:&tauri::AppHandle,paused:bool,retry:bool) {
    use windows_core::Interface;
    use webview2_com::{ExecuteScriptCompletedHandler,TrySuspendCompletedHandler,Microsoft::Web::WebView2::Win32::ICoreWebView2_3};
    for (_,window) in app.webview_windows() {
        let app=app.clone();
        let _=window.with_webview(move|platform| {if self::paused(&app)!=paused{return;}let errors=app.clone();let run=||->windows_core::Result<()> {unsafe {
            let controller=platform.controller();
            let webview=controller.CoreWebView2()?;
            let extended=webview.cast::<ICoreWebView2_3>().ok();
            if paused {
                let controller=controller.clone();
                webview.ExecuteScript(&windows_core::HSTRING::from(LOCK_SCRIPT),&ExecuteScriptCompletedHandler::create(Box::new(move|_,_| {
                    if !self::paused(&app){return Ok(());}
                    controller.SetIsVisible(false)?;
                    if let Some(extended)=extended {extended.TrySuspend(&TrySuspendCompletedHandler::create(Box::new(move|error,success|{
                        if error.is_err()||!success {
                            log(&app,"WebView declined suspend; media paused, but renderer suspension is unconfirmed.");
                            if retry {let app=app.clone();std::thread::spawn(move||{std::thread::sleep(std::time::Duration::from_millis(300));if self::paused(&app){webviews(&app,true,false);}});}
                        }
                        Ok(())
                    })))?;}else{log(&app,"WebView suspension unavailable; media paused. Update WebView2 Runtime.");}
                    Ok(())
                })))?;
            }else{
                if let Some(extended)=extended {extended.Resume()?;}controller.SetIsVisible(true)?;
                webview.ExecuteScript(&windows_core::HSTRING::from(UNLOCK_SCRIPT),&ExecuteScriptCompletedHandler::create(Box::new(|_,_|Ok(()))))?;
            }
            Ok(())
        }};if run().is_err(){log(&errors,"WebView suspend/resume failed; check WebView2 Runtime.");}});
    }
}

#[cfg(windows)]
fn change(app:&tauri::AppHandle,message:u32,value:usize) {
    let manager=app.state::<SessionPower>();
    let Ok(mut state)=manager.state.lock() else{return;};
    let old=state.paused();let paused=state.event(message,value);drop(state);
    if old==paused{return;}
    if paused {crate::pet_menu::dismiss(app,None);}
    let _=manager.sender.send(paused);
    webviews(app,paused,true);
}

#[cfg(windows)]
#[link(name="wtsapi32")]
extern "system" {fn WTSRegisterSessionNotification(hwnd:isize,flags:u32)->i32;fn WTSUnRegisterSessionNotification(hwnd:isize)->i32;}
#[cfg(windows)]
#[link(name="user32")]
extern "system" {
    fn OpenInputDesktop(flags:u32,inherit:i32,access:u32)->isize;
    fn GetUserObjectInformationW(handle:isize,index:i32,info:*mut u16,size:u32,needed:*mut u32)->i32;
    fn CloseDesktop(handle:isize)->i32;
}
#[cfg(windows)]
fn initially_locked()->bool {unsafe {
    let desktop=OpenInputDesktop(0,0,1);
    if desktop==0{return true;}
    let mut name=[0u16;64];let mut needed=0;
    let read=GetUserObjectInformationW(desktop,2,name.as_mut_ptr(),128,&mut needed)!=0;
    CloseDesktop(desktop);
    read&&String::from_utf16_lossy(&name[..name.iter().position(|c|*c==0).unwrap_or(name.len())]).eq_ignore_ascii_case("Winlogon")
}}
#[cfg(windows)]
#[link(name="comctl32")]
extern "system" {
    fn SetWindowSubclass(hwnd:isize,callback:Option<unsafe extern "system" fn(isize,u32,usize,isize,usize,usize)->isize>,id:usize,data:usize)->i32;
    fn DefSubclassProc(hwnd:isize,message:u32,wparam:usize,lparam:isize)->isize;
    fn RemoveWindowSubclass(hwnd:isize,callback:Option<unsafe extern "system" fn(isize,u32,usize,isize,usize,usize)->isize>,id:usize)->i32;
}
#[cfg(windows)]
unsafe extern "system" fn message(hwnd:isize,msg:u32,wparam:usize,lparam:isize,_id:usize,data:usize)->isize {
    let app=&*(data as *const tauri::AppHandle);
    if msg==0x2b1||msg==0x218 {change(app,msg,wparam);}
    if msg==0x82 {WTSUnRegisterSessionNotification(hwnd);RemoveWindowSubclass(hwnd,Some(message),0x584650);drop(Box::from_raw(data as *mut tauri::AppHandle));}
    DefSubclassProc(hwnd,msg,wparam,lparam)
}

pub fn paused(app:&tauri::AppHandle)->bool {
    app.try_state::<SessionPower>().and_then(|m|m.state.lock().ok().map(|s|s.paused())).unwrap_or(false)
}

pub fn install(app:&tauri::AppHandle,record:std::path::PathBuf)->Result<(),Box<dyn std::error::Error>> {
    let (sender,receiver)=mpsc::channel();
    app.manage(SessionPower{state:Mutex::new(PowerState::default()),sender,log:record.with_file_name("session-power-error.log")});
    let service=app.state::<crate::NativeService>();
    let child=service.child.clone();
    let api_pid=service.api_pid;
    let port=service.port;
    std::thread::spawn(move||{
        while let Ok(value)=receiver.recv(){
            let pid=child.lock().ok().and_then(|guard|guard.as_ref().map(|_|api_pid));
            if let Some(pid)=pid{let _=crate::service_request(port,pid,"session-power",serde_json::json!({"locked":value}));}
        }
    });
    #[cfg(windows)] unsafe {
        let pet=app.get_webview_window("main").ok_or("main window missing")?;
        let hwnd=pet.hwnd()?.0 as isize;
        let pointer=Box::into_raw(Box::new(app.clone()));
        if SetWindowSubclass(hwnd,Some(message),0x584650, pointer as usize)==0 {drop(Box::from_raw(pointer));return Err("Session window hook failed".into());}
        if WTSRegisterSessionNotification(hwnd,0)==0 {return Err("Session notification registration failed".into());}
        if initially_locked(){change(app,0x2b1,7);return Ok(());}
    }
    let _=app.state::<SessionPower>().sender.send(false);
    Ok(())
}

#[cfg(test)] mod tests {
    use super::*;
    #[test] fn resume_does_not_unlock_a_locked_session() {
        let mut state=PowerState::default();
        assert!(state.event(0x2b1,7));assert!(state.event(0x218,4));
        assert!(state.event(0x218,18));assert!(!state.event(0x2b1,8));
        assert!(state.event(0x218,4));assert!(state.event(0x2b1,8));assert!(!state.event(0x218,7));
    }
}
