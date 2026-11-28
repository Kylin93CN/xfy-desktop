const COMMANDS: &[&str] = &["sync_role_windows", "pick_local_path", "open_animation_directory", "toggle_desktop_icons", "get_mic_permission", "set_mic_permission", "exit_desktop"];
fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))).expect("desktop permissions");
}
