/** Expected tools/list per access level (sorted). */
export const READ_TOOLS = [
  "ddev_composer_command",
  "ddev_db_describe_table",
  "ddev_db_list_databases",
  "ddev_db_list_tables",
  "ddev_db_query",
  "ddev_describe_services",
  "ddev_export_db",
  "ddev_list_projects",
  "ddev_logs",
  "ddev_mailpit",
  "ddev_project_status",
  "ddev_snapshot_list",
  "ddev_xdebug",
];

export const WRITE_TOOLS = [
  "ddev_composer_command",
  "ddev_db_describe_table",
  "ddev_db_list_databases",
  "ddev_db_list_tables",
  "ddev_db_query",
  "ddev_describe_services",
  "ddev_exec_command",
  "ddev_exec_service",
  "ddev_export_db",
  "ddev_list_projects",
  "ddev_logs",
  "ddev_mailpit",
  "ddev_project_status",
  "ddev_restart_project",
  "ddev_snapshot_create",
  "ddev_snapshot_list",
  "ddev_start_project",
  "ddev_stop_project",
  "ddev_xdebug",
];

export const DESTRUCTIVE_TOOLS = [
  "ddev_composer_command",
  "ddev_db_describe_table",
  "ddev_db_list_databases",
  "ddev_db_list_tables",
  "ddev_db_query",
  "ddev_describe_services",
  "ddev_exec_command",
  "ddev_exec_service",
  "ddev_export_db",
  "ddev_import_db",
  "ddev_list_projects",
  "ddev_logs",
  "ddev_mailpit",
  "ddev_project_status",
  "ddev_restart_project",
  "ddev_snapshot_create",
  "ddev_snapshot_list",
  "ddev_snapshot_restore",
  "ddev_start_project",
  "ddev_stop_project",
  "ddev_xdebug",
];

/** Laravel tools offered in read mode in a Laravel project (sorted, without Horizon/Telescope). */
export const LARAVEL_READ_TOOLS = [
  "ddev_laravel_about",
  "ddev_laravel_config",
  "ddev_laravel_failed_jobs",
  "ddev_laravel_log",
  "ddev_laravel_migrations_status",
  "ddev_laravel_models",
  "ddev_laravel_routes",
  "ddev_laravel_schedule",
];

/** Laravel tools added from write mode on (sorted). */
export const LARAVEL_WRITE_TOOLS = [
  "ddev_laravel_artisan",
  "ddev_laravel_cache_clear",
  "ddev_laravel_migrate",
  "ddev_laravel_pint",
  "ddev_laravel_queue_retry",
  "ddev_laravel_test",
  "ddev_laravel_tinker",
];

/** Node tools offered in read mode in a project with a Node frontend (sorted). */
export const NODE_READ_TOOLS = [
  "ddev_node_dev_log",
  "ddev_node_dev_server",
  "ddev_node_info",
  "ddev_node_lint",
  "ddev_node_outdated",
  "ddev_node_routes",
  "ddev_node_scripts",
  "ddev_node_typecheck",
];

/** Node tools added from write mode on (sorted). */
export const NODE_WRITE_TOOLS = ["ddev_node_add", "ddev_node_build", "ddev_node_install", "ddev_node_run_script"];
