fn filter(kind:&str)->Result<Option<&'static str>,String>{
    match kind {
        "root"=>Ok(None),
        "zip"=>Ok(Some("Voice bundle (*.zip)\0*.zip\0\0")),
        "gpt"=>Ok(Some("GPT model (*.ckpt)\0*.ckpt\0\0")),
        "sovits"=>Ok(Some("SoVITS model (*.pth)\0*.pth\0\0")),
        "reference"=>Ok(Some("Reference audio (*.wav;*.mp3;*.flac)\0*.wav;*.mp3;*.flac\0\0")),
        _=>Err("文件类型无效".into()),
    }
}

fn local_windows_path(value:&str)->bool {
    let local=value.strip_prefix(r"\\?\").unwrap_or(value).as_bytes();
    local.len()>=3 && local[0].is_ascii_alphabetic() && local[1]==b':' && matches!(local[2],b'\\'|b'/')
}

fn animation_directory(root:&std::path::Path,value:&str)->Result<std::path::PathBuf,String>{
    if !local_windows_path(value){return Err("动画目录必须是本机文件夹".into());}
    let directory=std::path::Path::new(value).canonicalize().map_err(|_|"动画目录不存在")?;
    if !directory.is_dir(){return Err("动画目录不存在".into());}
    let allowed=["data/animations", "data/dsh-pet/videos", "resources/dsh-pet/videos"];
    if allowed.iter().filter_map(|path|root.join(path).canonicalize().ok()).any(|base|directory.starts_with(base)) {
        Ok(directory)
    }else{Err("只允许打开本项目的动画目录".into())}
}

#[tauri::command]
pub async fn open_animation_directory(app:tauri::AppHandle,window:tauri::WebviewWindow,role_id:String,clip_id:Option<String>,select_file:Option<bool>)->Result<(),String>{
    use tauri::Manager;
    if window.label()!="main" || !crate::valid_role(&role_id) || clip_id.as_ref().map(|id|id.len()>800).unwrap_or(false) {
        return Err("动画目录请求无效".into());
    }
    let service=app.state::<crate::NativeService>();let root=service.root.clone();let pid=service.api_pid;
    let base=format!("http://127.0.0.1:{}",service.port);
    tauri::async_runtime::spawn_blocking(move||->Result<(),String>{
        let client=reqwest::blocking::Client::builder().no_proxy().timeout(std::time::Duration::from_secs(5)).build().map_err(|_|"本机连接未能建立")?;
        let health:serde_json::Value=client.get(format!("{base}/health")).send().and_then(|r|r.error_for_status()).and_then(|r|r.json()).map_err(|_|"桌宠服务未连接")?;
        if health["service"]!="xfy-desktop" || health["pid"].as_u64()!=Some(pid as u64){return Err("桌宠服务身份不一致".into());}
        let response=client.get(format!("{base}/v1/session")).header("X-Pet-Client","desktop").send().and_then(|r|r.error_for_status()).map_err(|_|"桌宠会话未连接")?;
        let cookie=response.headers().get(reqwest::header::SET_COOKIE).and_then(|v|v.to_str().ok()).and_then(|v|v.split(';').next()).ok_or("桌宠会话无效")?;
        let select=select_file.unwrap_or(false);
        if select && clip_id.as_deref().unwrap_or("").is_empty(){return Err("请先选择动画".into());}
        let mut query=vec![("role_id",role_id)];if let Some(id)=clip_id{query.push(("clip_id",id));}
        let response=client.get(format!("{base}/v1/animations/directory")).header(reqwest::header::COOKIE,cookie).query(&query).send().map_err(|_|"动画目录查询失败")?;
        let valid=response.status().is_success();let body:serde_json::Value=response.json().map_err(|_|"动画目录查询失败")?;
        if !valid{return Err(body["message"].as_str().unwrap_or("动画目录查询失败").to_owned());}
        let directory=animation_directory(&root,body["directory"].as_str().ok_or("动画目录响应无效")?)?;
        #[cfg(windows)] unsafe {
            if select {
                let file=animation_file(&directory,body["filename"].as_str().ok_or("动画文件响应无效")?)?;
                return reveal_file(&file);
            }
            use windows_sys::Win32::UI::{Shell::ShellExecuteW,WindowsAndMessaging::SW_SHOWNORMAL};
            let operation:Vec<u16>="open\0".encode_utf16().collect();
            let display=directory.to_string_lossy();
            let path:Vec<u16>=display.strip_prefix(r"\\?\").unwrap_or(&display).encode_utf16().chain(Some(0)).collect();
            if ShellExecuteW(std::ptr::null_mut(),operation.as_ptr(),path.as_ptr(),std::ptr::null(),std::ptr::null(),SW_SHOWNORMAL) as isize<=32 {
                return Err("文件夹未能打开，请重试".into());
            }
            Ok(())
        }
        #[cfg(not(windows))] {let _=directory;Err("打开动画目录仅支持 Windows".into())}
    }).await.map_err(|_|"动画目录未能打开".to_string())?
}

#[cfg(windows)]
fn animation_file(directory:&std::path::Path,name:&str)->Result<std::path::PathBuf,String>{
    let relative=std::path::Path::new(name);
    if name.contains(':') || relative.file_name()!=Some(std::ffi::OsStr::new(name)) || !matches!(relative.extension().and_then(|e|e.to_str()).map(str::to_ascii_lowercase).as_deref(),Some("webm"|"mp4")) {
        return Err("动画文件名无效".into());
    }
    let file=directory.join(relative).canonicalize().map_err(|_|"动画文件不存在")?;
    if file.parent()!=Some(directory) || !file.is_file(){return Err("动画文件不在目标目录".into());}
    Ok(file)
}

#[cfg(windows)]
fn reveal_file(file:&std::path::Path)->Result<(),String>{
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::{Foundation::RPC_E_CHANGED_MODE,System::Com::{CoInitializeEx,CoUninitialize,COINIT_APARTMENTTHREADED},UI::Shell::{ILCreateFromPathW,ILFree,SHOpenFolderAndSelectItems}};
    let wide:Vec<_>=file.as_os_str().encode_wide().chain(Some(0)).collect();
    let prefix:Vec<_>=r"\\?\".encode_utf16().collect();
    let path=wide.strip_prefix(prefix.as_slice()).unwrap_or(&wide);
    unsafe {
        let hr=CoInitializeEx(std::ptr::null(),COINIT_APARTMENTTHREADED as u32);
        if hr<0 && hr!=RPC_E_CHANGED_MODE{return Err("资源管理器连接失败".into());}
        let item=ILCreateFromPathW(path.as_ptr());
        let selected=!item.is_null() && SHOpenFolderAndSelectItems(item,0,std::ptr::null(),0)>=0;
        if !item.is_null(){ILFree(item);}
        if hr>=0{CoUninitialize();}
        if selected{Ok(())}else{Err("未能在资源管理器中选中动画文件".into())}
    }
}

#[tauri::command]
pub async fn pick_local_path(app:tauri::AppHandle,kind:String)->Result<Option<String>,String>{
    let filter=filter(&kind)?;
    #[cfg(windows)] {
        use tauri::Manager;
        let owner=app.get_webview_window("main").ok_or("控制台未打开")?.hwnd().map_err(|e|e.to_string())?.0 as usize;
        let voice_zip=kind=="zip";
        tauri::async_runtime::spawn_blocking(move||pick(owner,filter,voice_zip)).await.map_err(|_|"文件选择窗口未能完成".to_string())?
    }
    #[cfg(not(windows))] {let _=(app,filter);Err("文件选择仅支持 Windows".into())}
}

#[cfg(windows)]
fn pick(owner:usize,filter:Option<&str>,voice_zip:bool)->Result<Option<String>,String>{
    use windows_sys::Win32::{System::Com::{CoInitializeEx,CoUninitialize,CoTaskMemFree,COINIT_APARTMENTTHREADED},UI::{Controls::Dialogs::{OPENFILENAMEW,GetOpenFileNameW,CommDlgExtendedError,OFN_EXPLORER,OFN_FILEMUSTEXIST,OFN_NOCHANGEDIR,OFN_PATHMUSTEXIST},Shell::{BROWSEINFOW,SHBrowseForFolderW,SHGetPathFromIDListEx,SHGetKnownFolderPath,FOLDERID_Downloads,BIF_NEWDIALOGSTYLE,BIF_RETURNONLYFSDIRS}}};
    let mut path=vec![0u16;32768];
    unsafe {
        if let Some(filter)=filter {
            let filter:Vec<u16>=filter.encode_utf16().collect();
            let mut dialog:OPENFILENAMEW=std::mem::zeroed();
            dialog.lStructSize=std::mem::size_of_val(&dialog) as u32;
            dialog.hwndOwner=owner as _;dialog.lpstrFilter=filter.as_ptr();dialog.lpstrFile=path.as_mut_ptr();dialog.nMaxFile=path.len() as u32;
            dialog.Flags=OFN_EXPLORER|OFN_FILEMUSTEXIST|OFN_PATHMUSTEXIST|OFN_NOCHANGEDIR;
            let mut downloads=std::ptr::null_mut();
            let title:Vec<u16>="选择下载好的语音包 ZIP\0".encode_utf16().collect();
            if voice_zip {
                dialog.lpstrTitle=title.as_ptr();
                if SHGetKnownFolderPath(&FOLDERID_Downloads,0,std::ptr::null_mut(),&mut downloads)>=0 {
                    dialog.lpstrInitialDir=downloads;
                }
            }
            let selected=GetOpenFileNameW(&mut dialog)!=0;
            let error=if selected {0} else {CommDlgExtendedError()};
            if !downloads.is_null(){CoTaskMemFree(downloads as _);}
            if !selected{return if error==0 {Ok(None)} else {Err("文件选择窗口未能打开".into())};}
        }else{
            if CoInitializeEx(std::ptr::null(),COINIT_APARTMENTTHREADED as u32)<0{return Err("目录选择窗口未能初始化".into());}
            let mut display=[0u16;260];
            let title:Vec<u16>="选择 GPT-SoVITS 项目目录\0".encode_utf16().collect();
            let mut dialog:BROWSEINFOW=std::mem::zeroed();
            dialog.hwndOwner=owner as _;dialog.pszDisplayName=display.as_mut_ptr();dialog.lpszTitle=title.as_ptr();dialog.ulFlags=BIF_NEWDIALOGSTYLE|BIF_RETURNONLYFSDIRS;
            let item=SHBrowseForFolderW(&dialog);
            if item.is_null(){CoUninitialize();return Ok(None);}
            let found=SHGetPathFromIDListEx(item,path.as_mut_ptr(),path.len() as u32,0);
            CoTaskMemFree(item as _);CoUninitialize();
            if found==0{return Err("请选择本机文件夹".into());}
        }
    }
    let length=path.iter().position(|value|*value==0).unwrap_or(path.len());
    Ok(Some(String::from_utf16_lossy(&path[..length])))
}

#[cfg(test)]mod tests{
    #[test]fn picker_accepts_only_known_file_types(){
        assert!(super::filter("root").unwrap().is_none());
        assert!(super::filter("gpt").unwrap().unwrap().ends_with("\0\0"));
        assert!(super::filter("sovits").unwrap().unwrap().contains("*.pth"));
        assert!(super::filter("reference").unwrap().unwrap().contains("*.wav"));
        assert!(super::filter("other").is_err());
    }
    #[test]fn directory_inputs_reject_urls_unc_and_device_paths(){
        for invalid in ["https://example.com/animations",r"\\server\share",r"\\?\UNC\server\share",r"\\.\C:\animations","data/animations"] {
            assert!(!super::local_windows_path(invalid));
        }
        assert!(super::local_windows_path(r"F:\workspace\xfy-desktop\data\mvp\animations"));
        assert!(super::local_windows_path(r"\\?\F:\workspace\xfy-desktop\data\mvp\animations"));
    }
    #[test]fn directory_boundary_includes_children_but_rejects_outside(){
        let temporary=std::env::temp_dir().canonicalize().unwrap();
        let root=temporary.join(format!("xfy-desktop-directory-test-{}",std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let allowed=root.join("data/animations");let child=allowed.join("中文 (copy)");let outside=root.join("outside");let sibling=root.join("data/animations-other");
        let bundled=root.join("resources/dsh-pet/videos/idle");
        std::fs::create_dir_all(&child).unwrap();std::fs::create_dir_all(&outside).unwrap();std::fs::create_dir_all(&sibling).unwrap();
        std::fs::create_dir_all(&bundled).unwrap();
        assert_eq!(super::animation_directory(&root,&child.to_string_lossy()).unwrap(),child.canonicalize().unwrap());
        assert_eq!(super::animation_directory(&root,&bundled.to_string_lossy()).unwrap(),bundled.canonicalize().unwrap());
        assert!(super::animation_directory(&root,&outside.to_string_lossy()).is_err());
        assert!(super::animation_directory(&root,&sibling.to_string_lossy()).is_err());
        assert!(super::animation_directory(&root,&allowed.join("../outside").to_string_lossy()).is_err());
        let folder=child.canonicalize().unwrap();
        let video=folder.join("动画 (1),测试.webm");std::fs::write(&video,b"test").unwrap();
        assert_eq!(super::animation_file(&folder,"动画 (1),测试.webm").unwrap(),video);
        for name in ["../clip.webm","missing.mp4","movie.webm:track.mp4","other.exe",""] {
            assert!(super::animation_file(&folder,name).is_err());
        }
        let resolved=root.canonicalize().unwrap();
        assert!(resolved.starts_with(temporary));assert!(resolved.file_name().unwrap().to_string_lossy().starts_with("xfy-desktop-directory-test-"));
        std::fs::remove_dir_all(resolved).unwrap();
    }
}
