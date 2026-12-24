mod backup;
mod commands;
mod dates;
mod db;
mod error;
mod gedcom;
mod media;
mod models;
mod settings;
mod titlebar;
mod updates;

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .setup(|app| {
            use tauri::Manager;
            if let Some(w) = app.get_webview_window("main") {
                titlebar::tint(&w);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_settings,
            commands::recent_trees,
            commands::set_text_zoom,
            commands::app_info,
            commands::print_page,
            commands::set_home_person,
            commands::note_viewed,
            commands::check_for_updates,
            commands::skip_update,
            commands::set_check_updates,
            commands::default_tree_dir,
            commands::new_tree,
            commands::open_tree,
            commands::close_tree,
            commands::current_tree,
            commands::make_backup,
            commands::list_backups,
            commands::list_people,
            commands::get_person,
            commands::create_person,
            commands::update_person,
            commands::update_person_notes,
            commands::delete_person,
            commands::restore_person,
            commands::add_parent,
            commands::add_spouse,
            commands::add_child,
            commands::remove_child,
            commands::tree_graph,
            commands::get_family,
            commands::update_family_notes,
            commands::delete_family,
            commands::add_event,
            commands::update_event,
            commands::delete_event,
            commands::event_kinds,
            commands::preview_date,
            commands::add_photos,
            commands::list_media,
            commands::media_bytes,
            commands::update_media,
            commands::unlink_media,
            commands::restore_media,
            commands::set_profile_photo,
            commands::export_media,
            commands::add_link,
            commands::delete_link,
            commands::list_sources,
            commands::get_source,
            commands::create_source,
            commands::update_source,
            commands::delete_source,
            commands::add_citation,
            commands::update_citation,
            commands::delete_citation,
            commands::preview_gedcom,
            commands::import_gedcom,
            commands::export_gedcom,
            commands::control_import,
            commands::save_text_file,
            commands::last_import_report,
            commands::missing_photo_count,
            commands::find_missing_photos,
            commands::give_up_missing_photos,
            commands::resolve_missing_photo,
            commands::dismiss_missing_photo,
            commands::research_report,
            commands::research_items,
            commands::set_research_items,
            commands::dismiss_gap,
            commands::undismiss_gap,
            commands::update_research_notes,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
