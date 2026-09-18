#![cfg(target_os = "ios")]

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

tauri::ios_plugin_binding!(init_plugin_auth_session);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("auth-session")
        .setup(|_app, api| {
            api.register_ios_plugin(init_plugin_auth_session)?;
            Ok(())
        })
        .build()
}
