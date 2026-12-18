mod stream;
mod audio_cache;
mod android_update;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(android_update::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![stream::listen1_stream, stream::listen1_cached, android_update::android_update, android_update::android_playback])
        .setup(|app| {
            use tauri::Manager;
            app.manage(stream::AudioTransport::start(app.path().app_cache_dir()?.join("audio"))?);
            let window = &app.config().app.windows[0];
            tauri::WebviewWindowBuilder::from_config(app, window)?
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("cannot start 栖音");
}
