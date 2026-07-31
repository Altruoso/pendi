// On-device / local ("BYOK") mode: gated behind the `local-mode` Cargo feature
// so distribution builds compile out the embedded SurrealDB engine (~60MB/ABI).
// Enabled in dev via `--features local-mode`; kept in sync with the frontend
// flag PUBLIC_ENABLE_LOCAL_MODE.
#[cfg(feature = "local-mode")]
mod db;
// Native FloraSynth FFI is desktop-only — the vendored dylib ships only with the
// desktop bundles; mobile grows trees in the hosted web studio (wasm) instead.
#[cfg(desktop)]
mod tree;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `mut` so the desktop block below can prepend single-instance; it's the
    // first plugin so a second launch (the OS opening pendi://…) forwards the
    // deep link to the running instance instead of starting a new process.
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|_app, _argv, _cwd| {
            // The "deep-link" feature re-emits the URL via onOpenUrl.
        }));
    }

    let builder = builder
        // Discord OAuth: open the system browser (opener) and receive the
        // pendi://auth/callback#token=… return trip (deep-link).
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_http::init())
        // Push notifications (FCM/APNs token registration + receive/tap
        // events). All-platform init with an honest desktop stub; push
        // registration is mobile-only at the JS layer.
        .plugin(tauri_plugin_push_notifications::init());

    // Mobile-only plugins: QR scanning for device link, biometric unlock,
    // health data (HealthKit / Health Connect) for the energy model, and native
    // speech-to-text (SFSpeechRecognizer / SpeechRecognizer) for chat dictation.
    #[cfg(mobile)]
    let builder = builder
        .plugin(tauri_plugin_barcode_scanner::init())
        .plugin(tauri_plugin_biometric::init())
        .plugin(tauri_plugin_health::init())
        // In-app subscriptions (StoreKit 2 on iOS; Android stub until #99).
        .plugin(tauri_plugin_purchases::init())
        .plugin(tauri_plugin_stt::init())
        // Bidirectional share (sharehub): "Invite to Pendi" share-out + share-in
        // (Pendi as a share target -> /share). Replaces sharekit.
        .plugin(tauri_plugin_sharehub::init())
        // Real system-bar insets as CSS vars (--safe-area-inset-*): Android's WebView
        // leaves env(safe-area-inset-bottom)=0 for the nav bar even edge-to-edge, so
        // read WindowInsets natively and publish values the sheets + pill consume.
        .plugin(tauri_plugin_safe_area_insets_css::init());

    // Native system components: iOS UITabBar / macOS glass capsule + native
    // sheets on Apple, and the native Material bottom sheet on Android (sheets
    // only). Gated on target OS (macOS is desktop, so not `mobile`).
    #[cfg(any(target_os = "ios", target_os = "macos", target_os = "android"))]
    let builder = builder.plugin(tauri_plugin_system_components::init());

    // The Tree Studio's native engine (FloraSynth via FFI) is DESKTOP-ONLY: the
    // desktop webview can't run the studio's pthreads wasm engine, so it invokes
    // this instead — but the arch-specific dylib ships only with the desktop
    // bundles, and mobile (iOS/Android) grows trees in the hosted web studio
    // (wasm), so `tree_bake` is not registered there. `db_*` (the on-device
    // embedded SurrealDB transport, see src/db.rs) is gated behind the
    // `local-mode` feature — absent from distribution builds, present in dev.
    #[cfg(desktop)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        tree::tree_bake,
        #[cfg(feature = "local-mode")]
        db::db_open,
        #[cfg(feature = "local-mode")]
        db::db_use,
        #[cfg(feature = "local-mode")]
        db::db_query,
        #[cfg(feature = "local-mode")]
        db::db_close
    ]);
    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        #[cfg(feature = "local-mode")]
        db::db_open,
        #[cfg(feature = "local-mode")]
        db::db_use,
        #[cfg(feature = "local-mode")]
        db::db_query,
        #[cfg(feature = "local-mode")]
        db::db_close
    ]);

    builder
        .setup(|app| {
            // Dev: custom schemes only fire for installed apps unless registered
            // at runtime (Windows/Linux). macOS dev needs the bundled .app;
            // iOS/Android pick up the scheme from the generated manifests.
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                app.deep_link().register_all()?;
            }

            // Dev-only console/file logging. Never fatal: the file target lives in
            // app_log_dir, and stale state there (e.g. a `pendi.log` left by a build
            // from before productName became "Pendi" — the same file on the
            // simulator's case-insensitive host volume) makes it fail to open and
            // would otherwise abort launch through the `.expect` on `run()` below.
            if cfg!(debug_assertions) {
                if let Err(e) = app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                ) {
                    eprintln!("log plugin unavailable, continuing without it: {e}");
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
