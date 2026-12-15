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
import ddev_list_projects from "./ddev_list_projects.js";
import ddev_logs from "./ddev_logs.js";
import ddev_mailpit from "./ddev_mailpit.js";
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
  ddev_list_projects,
  ddev_logs,
  ddev_mailpit,
  ddev_project_status,
  ddev_restart_project,
  ddev_snapshot_create,
  ddev_snapshot_list,
  ddev_snapshot_restore,
  ddev_start_project,
  ddev_stop_project,
  ddev_xdebug,
];
