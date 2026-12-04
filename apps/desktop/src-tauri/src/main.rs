#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{io::Write,path::PathBuf,process::{Child,Command,Stdio},sync::{Arc,Mutex},time::{Duration,Instant}};
use tauri::{Manager,WebviewUrl,WebviewWindowBuilder};
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(windows)] use std::os::windows::process::CommandExt;
mod service_job;
mod mvp_files;
mod microphone;
mod pet_menu;

mod mvp_power;
mod mvp_scale;
#[cfg(windows)] mod webview2_setup;
#[cfg(windows)] mod startup;

static EXITING: AtomicBool = AtomicBool::new(false);

fn app_webview<'a, M: Manager<tauri::Wry>>(
    manager: &'a M, label: &str, url: WebviewUrl, port: u16,
) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    // WebView2 windows using the same profile must share their environment options.
    WebviewWindowBuilder::new(manager, label, url)
        .on_navigation(move |url| url.scheme()=="http" && url.host_str()==Some("127.0.0.1") && url.port_or_known_default()==Some(port))
        .additional_browser_args("--autoplay-policy=no-user-gesture-required")
}

struct NativeService {
    child:Arc<Mutex<Option<Child>>>,
    job:service_job::ServiceJob,
    root:PathBuf,
    api_pid:u32,
    port:u16,
}

pub fn service_request(port:u16,pid:u32,path:&str,body:serde_json::Value)->Result<(),Box<dyn std::error::Error>>{
    let client=reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(3)).build()?;
    let base=format!("http://127.0.0.1:{port}");
    let health:serde_json::Value=client.get(format!("{base}/health")).send()?.error_for_status()?.json()?;
    if health["service"]!="xfy-desktop"||health["pid"].as_u64()!=Some(pid as u64){return Err("Backend ownership mismatch".into());}
    let response=client.get(format!("{base}/v1/session")).header("X-Pet-Client","desktop").send()?.error_for_status()?;
    let cookie=response.headers().get(reqwest::header::SET_COOKIE).ok_or("Session cookie missing")?.to_str()?.split(';').next().ok_or("Session cookie invalid")?;
    client.post(format!("{base}/v1/{path}")).header(reqwest::header::COOKIE,cookie).json(&body).send()?.error_for_status()?;
    Ok(())
}

fn lifecycle(app:&tauri::AppHandle,phase:&str){
    if let Some(service)=app.try_state::<NativeService>(){let _=std::fs::write(service.root.join(".runtime/desktop-lifecycle.log"),phase);}
}
fn stop_service(app:&tauri::AppHandle){
    lifecycle(app,"stopping backend");
    if let Some(service)=app.try_state::<NativeService>(){
        let owned=service.child.lock().ok().and_then(|mut guard|guard.take());
        if let Some(mut child)=owned{
                let _=service_request(service.port,service.api_pid,"shutdown",serde_json::json!({}));
                lifecycle(app,"shutdown requested");
                if let Some(stdin)=child.stdin.as_mut(){let _=writeln!(stdin,"stop");}
                let deadline=Instant::now()+Duration::from_secs(35);
                while Instant::now()<deadline{
                    if child.try_wait().ok().flatten().is_some(){
                        lifecycle(app,"backend exited");
                        if service.job.active().unwrap_or(0)>0{let _=service.job.terminate();}
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                let _=service.job.terminate();let _=child.wait();
        }
    }
}

fn valid_role(id:&str)->bool{
    id=="default" || (id.len()==32&&id.bytes().all(|c|c.is_ascii_hexdigit()&&!c.is_ascii_uppercase()))
}

#[tauri::command]
// WebView2 creation must run outside synchronous Windows command dispatch.
async fn sync_role_windows(app:tauri::AppHandle,roles:Vec<serde_json::Value>,hidden:bool)->Result<(),String>{
    if roles.len()>8 || roles.iter().any(|r|!r["id"].as_str().map(valid_role).unwrap_or(false)||r["name"].as_str().map(|v|v.chars().count()>80).unwrap_or(true)){
        return Err("角色窗口配置无效".into());
    }
    for role in &roles{mvp_scale::animation_scale(role)?;}
    if mvp_power::paused(&app){return Ok(());}
    let labels:Vec<String>=roles.iter().map(|r|format!("role-{}",r["id"].as_str().unwrap())).collect();
    for (label,window) in app.webview_windows(){
        if label.starts_with("role-")&&!labels.contains(&label){
            if label == "role-default" {
                if window.is_visible().map_err(|e|e.to_string())? {
                    window.hide().map_err(|e|e.to_string())?;
                }
            } else {window.destroy().map_err(|e|e.to_string())?;}
        }
    }
    let service=app.state::<NativeService>();
    let positions=std::fs::read(service.root.join(".runtime/window-positions.json")).ok().and_then(|b|serde_json::from_slice::<serde_json::Value>(&b).ok()).unwrap_or(serde_json::json!({}));
    for (index,role) in roles.iter().enumerate(){
        let label=&labels[index];let name=role["name"].as_str().unwrap();
        let (logical_width,logical_height)=mvp_scale::window_size(mvp_scale::animation_scale(role)?);
        if let Some(window)=app.get_webview_window(label){
            window.set_title(name).map_err(|e|e.to_string())?;
            let factor=window.scale_factor().map_err(|e|e.to_string())?;
            let new_size=tauri::LogicalSize::new(logical_width,logical_height).to_physical::<u32>(factor);
            let old_size=window.inner_size().map_err(|e|e.to_string())?;
            if old_size!=new_size{
                let position=window.outer_position().map_err(|e|e.to_string())?;
                let monitor=window.current_monitor().map_err(|e|e.to_string())?;
                let (mut x,mut y)=mvp_scale::bottom_center((position.x,position.y),(old_size.width,old_size.height),(new_size.width,new_size.height));
                window.set_size(tauri::LogicalSize::new(logical_width,logical_height)).map_err(|e|e.to_string())?;
                if let Some(monitor)=monitor{
                    let area=monitor.work_area();
                    x=x.clamp(area.position.x,area.position.x+(area.size.width as i32-new_size.width as i32).max(0));
                    y=y.clamp(area.position.y,area.position.y+(area.size.height as i32-new_size.height as i32).max(0));
                }
                window.set_position(tauri::PhysicalPosition::new(x,y)).map_err(|e|e.to_string())?;
            }
            let visible=window.is_visible().map_err(|e|e.to_string())?;
            if hidden && visible {
                window.hide().map_err(|e|e.to_string())?;
            } else if !hidden && !visible {
                window.show().map_err(|e|e.to_string())?;
            }
            continue;
        }
        let url=format!("http://127.0.0.1:{}/?role={}",service.port,role["id"].as_str().unwrap()).parse().map_err(|_|"角色地址无效")?;
        let window=app_webview(&app,label,WebviewUrl::External(url),service.port).title(name)
            .inner_size(logical_width,logical_height).transparent(true).decorations(false).shadow(false)
            .always_on_top(true).skip_taskbar(true).resizable(false).focused(false).visible(!hidden).build().map_err(|e|e.to_string())?;
        if let Some(monitor)=window.current_monitor().map_err(|e|e.to_string())?{
            let area=monitor.work_area();let scale=monitor.scale_factor();
            let width=(logical_width*scale) as i32;let height=(logical_height*scale) as i32;
            let right=area.position.x+(area.size.width as i32-width).max(0);
            let bottom=area.position.y+(area.size.height as i32-height).max(0);
            let saved=&positions[label];
            let x=saved["x"].as_i64().unwrap_or((area.position.x+40+index as i32*130) as i64) as i32;
            let y=saved["y"].as_i64().unwrap_or(bottom as i64) as i32;
            window.set_position(tauri::PhysicalPosition::new(x.clamp(area.position.x,right),y.clamp(area.position.y,bottom))).map_err(|e|e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn exit_desktop(app:tauri::AppHandle)->Result<(),String>{
    app.get_webview_window("main").ok_or("控制台窗口不存在")?.close().map_err(|error|error.to_string())
}

#[tauri::command]
fn open_creator_profile(url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "抖音主页地址无效")?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("www.douyin.com") || !parsed.path().starts_with("/user/")
        || !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() {
        return Err("抖音主页地址无效".into());
    }
    open_in_browser(&parsed)
}

#[tauri::command]
fn open_voice_download(url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "夸克网盘链接无效")?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("pan.quark.cn")
        || !parsed.path().starts_with("/s/") || parsed.path().len() <= 3
        || !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() {
        return Err("夸克网盘链接无效".into());
    }
    open_in_browser(&parsed)
}

#[tauri::command]
fn open_project_release(url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "发布地址无效")?;
    let path = parsed.path().to_ascii_lowercase();
    let allowed = match parsed.host_str() {
        Some("images.520ai.tech") => path.starts_with("/xfy-desktop/"),
        Some("github.com") => path == "/kylin93cn/xfy-desktop" || path == "/kylin93cn/xfy-desktop/releases"
            || path.starts_with("/kylin93cn/xfy-desktop/releases/"),
        _ => false,
    };
    if !allowed || parsed.scheme() != "https" || !parsed.username().is_empty()
        || parsed.password().is_some() || parsed.port().is_some() {
        return Err("发布地址无效".into());
    }
    open_in_browser(&parsed)
}

#[tauri::command]
fn open_setup_resource(resource: &str) -> Result<(), String> {
    let target = match resource {
        "animations" => "https://codeload.github.com/MerZlin/dsh-pet-indesktop/zip/34d810b1eadd98d00e7cb9b3b51428a45b5bf03e",
        "windows-voice" => "ms-settings:speech",
        _ => return Err("未知的安装资源。".into()),
    };
    let url = tauri::Url::parse(target).map_err(|_| "安装资源地址无效。")?;
    open_in_browser(&url)
}

fn open_in_browser(parsed: &tauri::Url) -> Result<(), String> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let action: Vec<u16> = "open\0".encode_utf16().collect();
    let address: Vec<u16> = parsed.as_str().encode_utf16().chain([0]).collect();
    let result = unsafe {ShellExecuteW(std::ptr::null_mut(), action.as_ptr(), address.as_ptr(),
                  std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL)};
    if result as isize <= 32 { return Err("无法打开链接，请检查 Windows 默认浏览器设置".into()); }
    Ok(())
}

fn desktop_root() -> Result<PathBuf, Box<dyn std::error::Error>> {
    let executable = std::env::current_exe()?;
    executable.ancestors().find(|path| path.join("services/mvp/main.py").is_file()
        && path.join("apps/desktop/dist/index.html").is_file()).map(std::path::Path::to_path_buf)
        .ok_or_else(|| "找不到桌宠运行文件。请完整解压 Release 包，或先构建开发项目。".into())
}

fn setup_desktop(app: &mut tauri::App, phase: &mut startup::Phase) -> Result<(), Box<dyn std::error::Error>> {
    let root=desktop_root()?;
    *phase = startup::Phase::DIRECTORY;
    std::fs::create_dir_all(root.join(".runtime"))?;
    *phase = startup::Phase::SERVICE;
    let job=service_job::ServiceJob::new()?;
    let client=reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(1)).build()?;
    *phase = startup::Phase::PORT;
    let port=std::env::var("PORT").unwrap_or_else(|_|"17431".into()).parse::<u16>().map_err(|_| "PORT 必须为 1 到 65535")?;
    if port==0{return Err("PORT 必须为 1 到 65535".into());}
    let base=format!("http://127.0.0.1:{port}");
    let health_url=format!("{base}/health");
    let child={
        if std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST,port)).is_ok(){
            return Err(format!("{port} 端口已被占用，请先关闭已有实例").into());
        }
        *phase = startup::Phase::PYTHON;
        let python=std::env::var_os("PET_PYTHON").map(PathBuf::from).filter(|p|p.is_file())
            .or_else(||["runtime/python.exe", ".venv/Scripts/python.exe", ".venv/python.exe"]
                .into_iter().map(|path|root.join(path)).find(|p|p.is_file())).ok_or("找不到 Python 运行环境。便携版请重新完整解压 ZIP。")?;
        let log=std::fs::OpenOptions::new().create(true).append(true).open(root.join(".runtime/backend.log"))?;
        let mut command=Command::new(python);
        command.args(["-B","-m","services.mvp.main"]).current_dir(&root).env("PYTHONUTF8","1").env("PORT",port.to_string())
            .stdin(Stdio::piped()).stdout(Stdio::from(log.try_clone()?)).stderr(Stdio::from(log));
        #[cfg(windows)] command.creation_flags(0x08000000|0x00000004);
        let mut process=command.spawn()?;
        if let Err(error)=job.attach_and_resume(&process){let _=process.kill();return Err(error.into());}
        *phase = startup::Phase::BACKEND_TIMEOUT;
        let mut ready=false;
        for _ in 0..100{
            if let Some(status) = process.try_wait()? {
                *phase = startup::Phase::BACKEND_EXIT;
                return Err(format!("Python 后端提前退出（{status}）。请查看 .runtime/backend.log。").into());
            }
            if client.get(&health_url).send().map(|r|r.status().is_success()).unwrap_or(false){ready=true;break;}
            std::thread::sleep(Duration::from_millis(150));
        }
        if !ready{let _=job.terminate();return Err("后端启动失败，请查看 .runtime/backend.log".into());}
        process
    };
    *phase = startup::Phase::SERVICE;
    let api_health:serde_json::Value=client.get(&health_url).send()?.error_for_status()?.json()?;
    let api_pid=api_health["pid"].as_u64().filter(|pid|*pid<=u32::MAX as u64).ok_or("Backend PID missing")? as u32;
    // Windows venv launchers may delegate to another Python process in this same private job.
    if api_health["service"]!="xfy-desktop"||!job.contains(api_pid)?{let _=job.terminate();return Err("Backend ownership mismatch".into());}
    app.manage(NativeService{child:Arc::new(Mutex::new(Some(child))),job,root:root.clone(),api_pid,port});
    app.manage(microphone::MicrophoneAccess::new(root.join(".runtime/microphone-choice")));
    *phase = startup::Phase::WEBVIEW_WINDOW;
    let console=app_webview(app,"main",WebviewUrl::External(format!("{base}/").parse()?),port)
        .title("小肥鱼 · 桌面伙伴")
        .inner_size(1300.0,900.0).min_inner_size(900.0,650.0).build()?;
    *phase = startup::Phase::WINDOW_SETUP;
    microphone::install(&console,&app.state::<microphone::MicrophoneAccess>(),port)?;
    pet_menu::install(app.handle(),port)?;
    mvp_power::install(app.handle(),root.join(".runtime/session-state.json"))?;
    std::fs::write(root.join(".runtime/desktop.json"),serde_json::json!({"pid":std::process::id(),"port":port,"backend_pid":api_pid,"console_window":console.hwnd()?.0 as isize}).to_string())?;
    Ok(())
}

fn main(){
    #[cfg(windows)]
    {
        let check_only = std::env::args_os().any(|argument| argument == "--check-webview2");
        match webview2_setup::check_or_install(check_only) {
            webview2_setup::StartupCheck::Ready => {}
            webview2_setup::StartupCheck::Cancelled => std::process::exit(0),
            webview2_setup::StartupCheck::Failed(detail) => startup::abort(startup::Phase::WEBVIEW_RUNTIME, detail),
        }
        if check_only { return; }
    }
    let desktop = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            sync_role_windows, mvp_files::pick_local_path, mvp_files::open_animation_directory,
            microphone::get_mic_permission, microphone::set_mic_permission, exit_desktop, open_creator_profile,
            pet_menu::open_pet_menu, pet_menu::current_pet_menu, pet_menu::close_pet_menu, open_voice_download, open_project_release,
            webview2_setup::webview2_version, webview2_setup::install_webview2, open_setup_resource
        ])
        .setup(|app| {
            let mut phase = startup::Phase::FILES;
            if let Err(error) = setup_desktop(app, &mut phase) {
                if let Some(service) = app.try_state::<NativeService>() {
                    let _ = service.job.terminate();
                }
                startup::abort(phase, &error.to_string());
            }
            Ok(())
        })
        .on_window_event(|window,event|{
            match event{
                tauri::WindowEvent::Focused(false) if window.label()==pet_menu::LABEL=>pet_menu::dismiss(window.app_handle(),None),
                tauri::WindowEvent::CloseRequested{api,..}=>{
                    api.prevent_close();
                    if window.label()=="main"{
                        if EXITING.swap(true,Ordering::AcqRel){return;}
                        let handle=window.app_handle().clone();
                        for window in handle.webview_windows().values(){let _=window.hide();}
                        std::thread::spawn(move||{
                            stop_service(&handle);
                            lifecycle(&handle,"closing desktop runtime");
                            let root=&handle.state::<NativeService>().root;
                            let _=std::fs::remove_file(root.join(".runtime/desktop.json"));
                            handle.cleanup_before_exit();
                            std::process::exit(0);
                        });
                    }else{
                        let _=window.hide();
                    }
                },
                tauri::WindowEvent::Moved(position) if window.label().starts_with("role-")=>{
                    let path=window.app_handle().state::<NativeService>().root.join(".runtime/window-positions.json");
                    let mut values=std::fs::read(&path).ok().and_then(|v|serde_json::from_slice::<serde_json::Value>(&v).ok()).unwrap_or(serde_json::json!({}));
                    values[window.label()]=serde_json::json!({"x":position.x,"y":position.y});
                    let _=std::fs::write(path,values.to_string());
                },
                _=>{}
            }
        })
        .build(tauri::generate_context!())
        .unwrap_or_else(|error| startup::abort(startup::Phase::DESKTOP, &error.to_string()));
    desktop.run(|app,event|{if matches!(event,tauri::RunEvent::ExitRequested{..}){lifecycle(app,"desktop exit requested event");}if matches!(event,tauri::RunEvent::Exit){lifecycle(app,"desktop exit event");stop_service(app);}});
}
