#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_http::init());

    // Mobile-only plugins: QR scanning for device link, biometric unlock,
    // health data (HealthKit / Health Connect) for the energy model.
    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_barcode_scanner::init())
        .plugin(tauri_plugin_biometric::init())
        .plugin(tauri_plugin_health::init());

    // Apple-only: native system components (iOS UITabBar / macOS glass capsule,
    // native sheets). macOS is desktop, so this is gated on the target OS, not `mobile`.
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_system_components::init());

    builder
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
