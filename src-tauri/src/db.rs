use tauri_plugin_sql::{Migration, MigrationKind};

/// Returns the ordered SQLite migrations loaded automatically by tauri-plugin-sql
/// on application startup when connecting to `sqlite:clinic.db`.
pub fn get_migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "initialize_clinic_schema",
        sql: include_str!("../migrations/001_init.sql"),
        kind: MigrationKind::Up,
    }]
}
