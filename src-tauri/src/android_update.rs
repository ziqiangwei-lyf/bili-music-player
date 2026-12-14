#[cfg(target_os = "android")]
struct AndroidUpdater(tauri::plugin::PluginHandle<tauri::Wry>);

pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("qiyin-update")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = _api.register_android_plugin("com.robin.bilimusic.sync", "UpdaterPlugin")?;
                _app.manage(AndroidUpdater(handle));
            }
            Ok(())
        }).build()
}

#[tauri::command]
pub async fn android_update(app: tauri::AppHandle, action: String, url: Option<String>, digest: Option<String>) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        app.state::<AndroidUpdater>().0.run_mobile_plugin("update", serde_json::json!({ "action": action, "url": url.unwrap_or_default(), "digest": digest.unwrap_or_default() })).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    { let _ = (app, action, url, digest); Err("此功能仅支持安卓".into()) }
}
