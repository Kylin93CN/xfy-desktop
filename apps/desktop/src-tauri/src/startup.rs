use std::{env, fs, io::Write, path::PathBuf, time::SystemTime};
use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK};

pub fn record(phase: &str, detail: &str) -> Option<PathBuf> {
    let timestamp = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs();
    let report = format!(
        "version={}\nunix_time={timestamp}\n启动阶段：{phase}\n错误：{detail}\n",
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

pub fn abort(phase: &str, detail: &str) -> ! {
    let mut text = format!("小肥鱼启动失败\n\n启动阶段：{phase}\n原因：{detail}");
    if let Some(path) = record(phase, detail) {
        text.push_str(&format!("\n\n错误记录：{}", path.display()));
    }
    let _ = writeln!(std::io::stderr(), "{text}");
    crate::webview2_setup::message(&text, MB_OK | MB_ICONERROR);
    std::process::exit(1)
}
