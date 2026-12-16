import type { ToolDefinition } from "../mcp-helpers.js";
import ddev_composer_command from "./ddev_composer_command.js";
import ddev_db_describe_table from "./ddev_db_describe_table.js";
import ddev_db_list_databases from "./ddev_db_list_databases.js";
import ddev_db_list_tables from "./ddev_db_list_tables.js";
import ddev_db_query from "./ddev_db_query.js";
import ddev_describe_services from "./ddev_describe_services.js";
import ddev_exec_command from "./ddev_exec_command.js";
import ddev_exec_service from "./ddev_exec_service.js";
import ddev_export_db from "./ddev_export_db.js";
import ddev_import_db from "./ddev_import_db.js";
import ddev_laravel_about from "./ddev_laravel_about.js";
import ddev_laravel_artisan from "./ddev_laravel_artisan.js";
import ddev_laravel_cache_clear from "./ddev_laravel_cache_clear.js";
import ddev_laravel_config from "./ddev_laravel_config.js";
import ddev_laravel_failed_jobs from "./ddev_laravel_failed_jobs.js";
import ddev_laravel_horizon from "./ddev_laravel_horizon.js";
import ddev_laravel_log from "./ddev_laravel_log.js";
import ddev_laravel_migrate from "./ddev_laravel_migrate.js";
import ddev_laravel_migrations_status from "./ddev_laravel_migrations_status.js";
import ddev_laravel_models from "./ddev_laravel_models.js";
import ddev_laravel_pint from "./ddev_laravel_pint.js";
import ddev_laravel_queue_retry from "./ddev_laravel_queue_retry.js";
import ddev_laravel_routes from "./ddev_laravel_routes.js";
import ddev_laravel_schedule from "./ddev_laravel_schedule.js";
import ddev_laravel_telescope from "./ddev_laravel_telescope.js";
import ddev_laravel_test from "./ddev_laravel_test.js";
import ddev_laravel_tinker from "./ddev_laravel_tinker.js";
import ddev_list_projects from "./ddev_list_projects.js";
import ddev_logs from "./ddev_logs.js";
import ddev_mailpit from "./ddev_mailpit.js";
import ddev_node_add from "./ddev_node_add.js";
import ddev_node_build from "./ddev_node_build.js";
import ddev_node_dev_log from "./ddev_node_dev_log.js";
import ddev_node_dev_server from "./ddev_node_dev_server.js";
import ddev_node_info from "./ddev_node_info.js";
import ddev_node_install from "./ddev_node_install.js";
import ddev_node_lint from "./ddev_node_lint.js";
import ddev_node_outdated from "./ddev_node_outdated.js";
import ddev_node_routes from "./ddev_node_routes.js";
import ddev_node_run_script from "./ddev_node_run_script.js";
import ddev_node_scripts from "./ddev_node_scripts.js";
import ddev_node_typecheck from "./ddev_node_typecheck.js";
import ddev_project_status from "./ddev_project_status.js";
import ddev_restart_project from "./ddev_restart_project.js";
import ddev_snapshot_create from "./ddev_snapshot_create.js";
import ddev_snapshot_list from "./ddev_snapshot_list.js";
import ddev_snapshot_restore from "./ddev_snapshot_restore.js";
import ddev_start_project from "./ddev_start_project.js";
import ddev_stop_project from "./ddev_stop_project.js";
import ddev_xdebug from "./ddev_xdebug.js";

export const tools: ToolDefinition[] = [
  ddev_composer_command,
  ddev_db_describe_table,
  ddev_db_list_databases,
  ddev_db_list_tables,
  ddev_db_query,
  ddev_describe_services,
  ddev_exec_command,
  ddev_exec_service,
  ddev_export_db,
  ddev_import_db,
  ddev_laravel_about,
  ddev_laravel_artisan,
  ddev_laravel_cache_clear,
  ddev_laravel_config,
  ddev_laravel_failed_jobs,
  ddev_laravel_horizon,
  ddev_laravel_log,
  ddev_laravel_migrate,
  ddev_laravel_migrations_status,
  ddev_laravel_models,
  ddev_laravel_pint,
  ddev_laravel_queue_retry,
  ddev_laravel_routes,
  ddev_laravel_schedule,
  ddev_laravel_telescope,
  ddev_laravel_test,
  ddev_laravel_tinker,
  ddev_list_projects,
  ddev_logs,
  ddev_mailpit,
  ddev_node_add,
  ddev_node_build,
  ddev_node_dev_log,
  ddev_node_dev_server,
  ddev_node_info,
  ddev_node_install,
  ddev_node_lint,
  ddev_node_outdated,
  ddev_node_routes,
  ddev_node_run_script,
  ddev_node_scripts,
  ddev_node_typecheck,
  ddev_project_status,
  ddev_restart_project,
  ddev_snapshot_create,
  ddev_snapshot_list,
  ddev_snapshot_restore,
  ddev_start_project,
  ddev_stop_project,
  ddev_xdebug,
];
