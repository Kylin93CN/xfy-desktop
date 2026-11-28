const COMMANDS: &[&str] = &["sync_role_windows", "pick_local_path", "open_animation_directory", "get_mic_permission", "set_mic_permission", "exit_desktop",
    "open_pet_menu", "current_pet_menu", "close_pet_menu", "open_creator_profile", "open_voice_download", "open_project_release",
    "webview2_version", "install_webview2", "open_setup_resource"];
fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))).expect("desktop permissions");
}
