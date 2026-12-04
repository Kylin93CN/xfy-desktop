use std::{
    env, fs, io::{Read, Write}, os::windows::process::CommandExt, path::PathBuf,
    process::{Command, Stdio}, ptr::null_mut, thread::{self, JoinHandle}, time::{Duration, SystemTime},
};
use windows_sys::{
    core::BOOL,
    Win32::{
        Foundation::{FreeLibrary, HWND, LPARAM, WPARAM},
        System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32},
        UI::{Controls::*, WindowsAndMessaging::{SendMessageW, IDCLOSE, IDYES, MB_DEFBUTTON2,
            MB_ICONERROR, MB_ICONINFORMATION, MB_OK, MB_YESNO}},
    },
};

#[derive(Clone, Copy)]
pub struct Phase(&'static str, &'static str);

impl Phase {
    pub const FILES: Self = Self("检查桌宠运行文件", "STARTUP_FILES");
    pub const DIRECTORY: Self = Self("准备本机运行目录", "STARTUP_DIRECTORY");
    pub const PORT: Self = Self("检查本机服务端口", "STARTUP_PORT");
    pub const SERVICE: Self = Self("初始化本机服务", "STARTUP_SERVICE");
    pub const PYTHON: Self = Self("启动 Python 后端", "STARTUP_PYTHON");
    pub const BACKEND_EXIT: Self = Self("等待 Python 后端就绪", "STARTUP_BACKEND_EXIT");
    pub const BACKEND_TIMEOUT: Self = Self("等待 Python 后端就绪", "STARTUP_BACKEND_TIMEOUT");
    pub const WEBVIEW_RUNTIME: Self = Self("检查 WebView2 运行环境", "STARTUP_WEBVIEW_RUNTIME");
    pub const WEBVIEW_WINDOW: Self = Self("创建 WebView2 控制台", "STARTUP_WEBVIEW_WINDOW");
    pub const WINDOW_SETUP: Self = Self("初始化桌宠窗口", "STARTUP_WINDOW_SETUP");
    pub const DESKTOP: Self = Self("初始化桌面运行环境", "STARTUP_DESKTOP");
}

pub fn record(phase: Phase, detail: &str) -> Option<PathBuf> {
    let timestamp = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs();
    let Phase(name, code) = phase;
    let report = format!(
        "version={}\nunix_time={timestamp}\ncode={code}\n启动阶段：{name}\n错误：{detail}\n",
        env!("CARGO_PKG_VERSION"),
    );
    let locations = [env::var_os("LOCALAPPDATA").map(PathBuf::from), Some(env::temp_dir())];
    for base in locations.into_iter().flatten() {
        let directory = base.join("XiaoFeiYu Desktop");
        let path = directory.join("startup-error.log");
        if fs::create_dir_all(directory).is_ok() && fs::write(&path, &report).is_ok() {
            return Some(path);
        }
    }
    None
}

type Upload = Result<String, &'static str>;

fn report(code: &str) -> serde_json::Value {
    serde_json::json!({
        "schema_version":1, "version":env!("CARGO_PKG_VERSION"), "error_codes":[code],
        "asr_available":false, "voice_engines":[], "running_engine":null, "voice_job":null,
        "voice_job_state":null, "checksum_warning":false, "dialogue_errors":0,
        "voice_import_errors":0, "voice_train_errors":0, "http_errors":0
    })
}

fn valid_receipt(receipt: &str) -> bool {
    receipt.len() == 36 && receipt.bytes().enumerate().all(|(index, byte)| {
        if [8, 13, 18, 23].contains(&index) { byte == b'-' }
        else { byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte) }
    })
}

fn upload(code: &str) -> Upload {
    let configuration: serde_json::Value = serde_json::from_str(
        include_str!("../../../../services/mvp/support_config.json")
    ).map_err(|_| "未能读取上报地址。")?;
    let url = configuration["diagnostics_url"].as_str().ok_or("缺少上报地址。")?;
    let client = reqwest::blocking::Client::builder().https_only(true)
        .redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(8))
        .build().map_err(|_| "未能初始化网络连接。")?;
    let response = client.post(url).json(&report(code)).send()
        .map_err(|_| "未能连接上报服务，请检查网络后重试。")?;
    match response.status().as_u16() {
        201 => {}
        429 => return Err("上报过于频繁，请稍后重试。"),
        _ => return Err("上报服务暂时无法接收，请稍后重试。"),
    }
    let mut body = Vec::new();
    response.take(4097).read_to_end(&mut body).map_err(|_| "未能确认上报结果。")?;
    if body.len() > 4096 { return Err("上报服务返回的数据异常。"); }
    let result: serde_json::Value = serde_json::from_slice(&body).map_err(|_| "未能读取上报回执。")?;
    result["id"].as_str().filter(|receipt| valid_receipt(receipt))
        .map(str::to_owned).ok_or("上报服务没有返回有效回执。")
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

unsafe extern "system" fn progress(hwnd: HWND, event: u32, _: WPARAM, _: LPARAM, data: isize) -> i32 {
    let pending = unsafe { &*(data as *const JoinHandle<Upload>) };
    if event == TDN_CREATED as u32 {
        unsafe {
            SendMessageW(hwnd, TDM_ENABLE_BUTTON as u32, IDCLOSE as usize, 0);
            SendMessageW(hwnd, TDM_SET_PROGRESS_BAR_MARQUEE as u32, 1, 0);
        }
    } else if event == TDN_TIMER as u32 && pending.is_finished() {
        unsafe {
            SendMessageW(hwnd, TDM_ENABLE_BUTTON as u32, IDCLOSE as usize, 1);
            SendMessageW(hwnd, TDM_CLICK_BUTTON as u32, IDCLOSE as usize, 0);
        }
    }
    0
}

fn task_dialog(heading: &str, content: &str, action: Option<&str>, pending: Option<&JoinHandle<Upload>>) -> Option<bool> {
    const ACTION: i32 = 200;
    let library = unsafe { LoadLibraryExW(wide("comctl32.dll").as_ptr(), null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32) };
    if library.is_null() { return None; }
    let symbol = unsafe { GetProcAddress(library, c"TaskDialogIndirect".as_ptr().cast()) };
    let result = symbol.and_then(|symbol| {
        type TaskDialog = unsafe extern "system" fn(*const TASKDIALOGCONFIG, *mut i32, *mut i32, *mut BOOL) -> i32;
        let showing: TaskDialog = unsafe { std::mem::transmute(symbol) };
        let title = wide("小肥鱼桌面伙伴");
        let heading = wide(heading);
        let content = wide(content);
        let label = action.map(wide);
        let button = TASKDIALOG_BUTTON { nButtonID: ACTION, pszButtonText: label.as_ref().map_or(std::ptr::null(), |label| label.as_ptr()) };
        let mut config = TASKDIALOGCONFIG {
            cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
            dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_SIZE_TO_CONTENT,
            dwCommonButtons: TDCBF_CLOSE_BUTTON,
            pszWindowTitle: title.as_ptr(),
            pszMainInstruction: heading.as_ptr(),
            pszContent: content.as_ptr(),
            nDefaultButton: IDCLOSE,
            ..TASKDIALOGCONFIG::default()
        };
        if label.is_some() { config.cButtons = 1; config.pButtons = &button; }
        if let Some(pending) = pending {
            config.dwFlags = TDF_CALLBACK_TIMER | TDF_SHOW_MARQUEE_PROGRESS_BAR;
            config.pfCallback = Some(progress);
            config.lpCallbackData = pending as *const JoinHandle<Upload> as isize;
        }
        let mut selected = 0;
        let status = unsafe { showing(&config, &mut selected, null_mut(), null_mut()) };
        (status >= 0).then_some(selected == ACTION)
    });
    unsafe { FreeLibrary(library); }
    result
}

fn copy_receipt(receipt: &str) -> std::io::Result<()> {
    let root = env::var_os("SystemRoot").ok_or_else(|| std::io::Error::other("Windows directory unavailable"))?;
    let mut child = Command::new(PathBuf::from(root).join("System32/clip.exe"))
        .creation_flags(0x08000000).stdin(Stdio::piped()).spawn()?;
    child.stdin.take().ok_or_else(|| std::io::Error::other("Clipboard input unavailable"))?
        .write_all(receipt.as_bytes())?;
    if child.wait()?.success() { Ok(()) } else { Err(std::io::Error::other("Clipboard unavailable")) }
}

pub fn abort(phase: Phase, detail: &str) -> ! {
    let Phase(name, code) = phase;
    let text = format!("启动阶段：{name}\n原因：{detail}\n错误编号：{code}");
    record(phase, detail);
    let _ = writeln!(std::io::stderr(), "{text}");
    use crate::webview2_setup::message;
    let disclosure = format!("{text}\n\n点击上报会发送客户端版本和错误编号。");
    let mut approved = task_dialog("小肥鱼启动失败", &disclosure, Some("上报错误"), None)
        .unwrap_or_else(|| message(&format!("{disclosure}\n\n是否上报此错误？"),
            MB_YESNO | MB_ICONERROR | MB_DEFBUTTON2) == IDYES);
    while approved {
        let pending = thread::spawn(move || upload(code));
        task_dialog("正在上报错误", "正在等待服务器返回回执。", None, Some(&pending));
        match pending.join().unwrap_or(Err("上报未完成，请稍后重试。")) {
            Ok(receipt) => {
                let content = format!("回执编号：{receipt}\n\n可以把编号发给维护人员。");
                match task_dialog("错误已上报", &content, Some("复制回执"), None) {
                    Some(true) => {
                        let confirmation = if copy_receipt(&receipt).is_ok() { "回执已复制。" } else { "复制失败。在此弹窗中按 Ctrl+C 可复制回执。" };
                        message(&format!("{confirmation}\n\n{receipt}"), MB_OK | MB_ICONINFORMATION);
                    }
                    None => { message(&format!("{content}\n\n按 Ctrl+C 可复制。"), MB_OK | MB_ICONINFORMATION); }
                    Some(false) => {}
                }
                break;
            }
            Err(error) => {
                approved = task_dialog("上报失败", error, Some("重试上报"), None)
                    .unwrap_or_else(|| message(&format!("{error}\n\n是否重试？"),
                        MB_YESNO | MB_ICONERROR | MB_DEFBUTTON2) == IDYES);
            }
        }
    }
    std::process::exit(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_report_contains_only_allowed_diagnostic_values() {
        let data = report(Phase::PORT.1);
        assert_eq!(data["error_codes"], serde_json::json!(["STARTUP_PORT"]));
        assert_eq!(data["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(data.as_object().unwrap().len(), 13);
        assert!(valid_receipt("4cae3e11-c4ac-469f-8d4c-122e26bdbc79"));
        assert!(!valid_receipt("------------------------------------"));
    }
}
