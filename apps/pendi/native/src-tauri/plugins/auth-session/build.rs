fn main() {
    tauri_plugin::Builder::new(&["authenticate"])
        .ios_path("ios")
        .build();
}
