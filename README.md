# DDEV MCP Server

> **Fork notice:** This is a fork of [AkibaAT/ddev-mcp](https://github.com/AkibaAT/ddev-mcp) (MIT, © AkibaAT),
> forked at upstream commit `82b5650`. It is maintained independently and is **not affiliated with the
> upstream author or with the DDEV project**.
>
> A personal continuation of the project, adapted to my own needs.

## Overview

This project provides a [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server that enables Large 
Language Models (LLMs) and AI assistants to interact with [DDEV](https://ddev.com/) local development environments.

Features include:

- 🗄️ **Query databases directly** - Execute SQL queries, inspect schemas, and analyze data in your DDEV MySQL/PostgreSQL databases
- 🚀 **Manage DDEV projects** - Start, stop, restart projects and check their status
- 🔧 **Execute development commands** - Run Composer, access logs, control Xdebug, and execute shell commands in containers
- 🛡️ **Maintain security** - Whitelist-based protection ensures only safe operations are allowed by default

**Use Cases:**
- **Database Development**: "Show me all users with pending orders" → LLM queries your local database directly
- **Debugging**: "Check the error logs for the last hour" → LLM retrieves and analyzes DDEV service logs
- **Project Management**: "Start my e-commerce project and check if the database is ready" → LLM manages your DDEV environment
- **Schema Analysis**: "What's the relationship between users and orders tables?" → LLM inspects your actual database structure
- **Development Workflow**: "Run the latest migrations and show me the updated schema" → LLM executes commands and verifies results

## Features

### Tools

The lowest access level each tool needs is shown in brackets (see [Access levels](#access-levels)).

#### Project Management
- `ddev_list_projects` - List all DDEV projects with status [read]
- `ddev_project_status` - Get current status and configuration of a DDEV project [read]
- `ddev_describe_services` - List the project's services with status, image, ports and URLs [read]
- `ddev_start_project` - Start a DDEV project [write]
- `ddev_stop_project` - Stop a DDEV project; data is kept [write]
- `ddev_restart_project` - Restart a DDEV project [write]

#### Database
- `ddev_db_query` - Execute SQL queries (PostgreSQL, MySQL, MariaDB) [read; writes need write, `DROP TABLE`/`TRUNCATE` need destructive]
- `ddev_db_list_tables` - List all tables (PostgreSQL `\dt`, MySQL `SHOW TABLES`) [read]
- `ddev_db_describe_table` - Get a table's structure (PostgreSQL `\d`, MySQL `DESCRIBE`) [read]
- `ddev_db_list_databases` - List all databases [read]
- `ddev_snapshot_list` - List database snapshots [read]
- `ddev_snapshot_create` - Create a database snapshot [write]
- `ddev_snapshot_restore` - Restore a snapshot (by name or the latest) [destructive]
- `ddev_export_db` - Export the database to `.tarballs/` in the project; never overwrites a file [read]
- `ddev_import_db` - Import a dump file from the project folder [destructive]

#### Commands and Logs
- `ddev_logs` - Recent container logs of a service (`web`, `db`, …) with `tail` and optional timestamps [read]
- `ddev_exec_command` - Execute a command in the web container (`bash -c`) [write]
- `ddev_exec_service` - Execute a command in another service container such as `db` or `redis` (`sh -c`) [write]

#### Development Tools
- `ddev_composer_command` - Run Composer commands [read for `show`, `outdated`, `why`, …; write otherwise]
- `ddev_xdebug` - Xdebug `status` [read], `on`/`off`/`toggle` [write]
- `ddev_mailpit` - Read mails caught by Mailpit: `list`, `latest`, `get` with subject, text and extracted links [read]; `delete_all` [write]

#### Laravel

These tools only appear when the workspace project is a Laravel app: an `artisan` file and `laravel/framework`
in `composer.json` (in the project root, or in `composer_root` if `.ddev/config.yaml` sets it). The workspace
project is the single project, else the DDEV project in the client's roots, else the one around the server's
directory. If none of these exists (e.g. Claude Desktop without `--single-project`), they appear when any DDEV
project is a Laravel app. The list is updated while the server runs (`tools/list_changed`), and every call checks
that its target project is a Laravel app. Artisan runs in the web container (`ddev exec`).

- `ddev_laravel_about` - App overview (`artisan about`) [read]
- `ddev_laravel_routes` - Routes as JSON, filtered by path, method or name [read]
- `ddev_laravel_migrations_status` - Which migrations ran (batch) and which are pending [read]
- `ddev_laravel_models` - Model classes in `app/Models`, or attributes and relations of one model (`model:show`) [read]
- `ddev_laravel_schedule` - Scheduled tasks with their next run [read]
- `ddev_laravel_config` - Config values (`config('key')`) with passwords, keys, tokens and URL credentials masked [read]
- `ddev_laravel_log` - Recent entries of `storage/logs/*.log`, identical exceptions grouped with count and stack trace [read]
- `ddev_laravel_failed_jobs` - Failed queue jobs [read]
- `ddev_laravel_horizon` - Horizon and supervisor status; only with `laravel/horizon` installed [read]
- `ddev_laravel_telescope` - Newest Telescope entries, optionally by type; only with `laravel/telescope` installed [read]
- `ddev_laravel_artisan` - Any artisan command, full command name required [write; `migrate:fresh/rollback/refresh/reset`, `db:wipe`, `queue:flush/clear` and `schema:dump --prune` need destructive, `--pretend` runs stay write]
- `ddev_laravel_migrate` - `migrate` [write]; `rollback`, `fresh`, `refresh`, `reset` [destructive]
- `ddev_laravel_cache_clear` - `optimize:clear` [write]
- `ddev_laravel_queue_retry` - Retry failed jobs by ID or all [write]
- `ddev_laravel_test` - `artisan test` with filter or test suite [write]
- `ddev_laravel_pint` - Format code with Pint, or only check it (`test`) [write]
- `ddev_laravel_tinker` - Run PHP code in the booted app and get the value of the last expression, with a time limit (default 30 s) [write]

#### Node frontends (Next.js, Nuxt, React, Vite)

These tools only appear when the workspace project has a Node app: a `package.json` with `next`, `nuxt`, `react` or
`vite`, in the project root or up to two folders below (e.g. `frontend/`, `apps/web/`). That includes Laravel apps that
use Vite for their assets. The workspace project is found as for the Laravel tools. The app in the project root is the
default, else the only one found; with several apps, pass `app_dir`. The package manager (npm, pnpm, yarn, bun) comes
from the `packageManager` field or the lockfile. Everything runs in the web container (`ddev exec`).

- `ddev_node_info` - Framework and version, package manager, Next router or Nuxt modules, main packages, all apps found [read]
- `ddev_node_scripts` - Scripts in `package.json` [read]
- `ddev_node_routes` - File-based routes of Next.js (`app/`, `pages/`) and Nuxt (`pages/`, `server/`) with files and HTTP methods [read]
- `ddev_node_outdated` - Direct dependencies with a newer version [read]
- `ddev_node_lint` - ESLint findings with file, line and rule; never fixes [read]
- `ddev_node_typecheck` - TypeScript errors with file and line (`tsc`, or `vue-tsc` for Vue and Nuxt), following project references [read]
- `ddev_node_dev_server` - Dev server `status` and a preview of `configure` [read]; `start`, `stop`, `restart` and writing the config [write]
- `ddev_node_dev_log` - Recent output of the dev server [read]
- `ddev_node_run_script` - Run a script that ends by itself, with a time limit (default 600 s) [write]
- `ddev_node_install` - Install the packages, optionally exactly as in the lockfile (`frozen`) [write]
- `ddev_node_add` - Add packages from the npm registry [write]
- `ddev_node_build` - Production build [write]

**Dev server:** if `.ddev/config.yaml` (or a `config.*.yaml`) runs it as a daemon (`web_extra_daemons`),
`ddev_node_dev_server` starts and stops that daemon. Otherwise it starts a background process in the container, which
ends with the next stop or restart of the project; `restart` keeps its script and port. Script and port of a daemon come
from the DDEV config and cannot be overridden in a call. If the dev script runs several commands (`concurrently`, `&`),
it is started unchanged, so it must set host and port itself. A DDEV URL needs an entry in `web_extra_exposed_ports`:
`action: "configure"` shows a config with daemon and port, and with `write: true` writes it to
`.ddev/config.node-dev.yaml` (never into your own files; restart the project afterwards). The project's main URL is only
suggested with `webserver_type: generic`, because otherwise the container's web server claims it too. The app itself
must accept the DDEV host name (Vite: `server.allowedHosts`, Next.js: `allowedDevOrigins`).

**🔒 Security Features:** 
- **No host shell**: `ddev` is started with an argument array (no shell on the host), and database clients run via `ddev exec --raw`, so tool arguments are never interpreted as shell code. Project and database names are validated.
- **Access levels**: read (default), write (`--allow-write`) and destructive (`--allow-destructive`). Tools above the active level are not offered.
- **Database-enforced read-only**: in read mode every query runs in a read-only database session, so writes the query filter misses are still rejected by the database.
- **Safety snapshots**: `ddev_snapshot_restore`, `ddev_import_db` and destructive Laravel commands (`migrate:fresh`, `db:wipe`, …) create a database snapshot first (`mcp-before-<action>-<time>`) unless `skip_snapshot` is set; if that snapshot fails, nothing is changed.
- **DDEV hooks**: calls that only read run with `--skip-hooks`, so hooks from `.ddev/config.yaml` (including `exec-host` hooks on your machine) do not run for them. Calls that change something run the hooks like a manual `ddev` call.
- **Tool annotations**: every tool declares `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint` for the active level.
- **Catastrophic Operation Blocking**: DROP DATABASE, SHUTDOWN, file operations always blocked
- **Configuration Protection**: Blocks SET, FLUSH, GRANT, and other config changes

### Resources
- `ddev://current` - Current project context and server configuration
- `ddev://config` - Current project DDEV configuration
- `ddev://project/{name}/config` - DDEV configuration of a project by name (in single project mode only that project)
- `ui://ddev/status.html`, `ui://ddev/event.html`, `ui://ddev/table.html` - MCP Apps views (see below)

### UI in Claude Desktop

Clients that support [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) (Claude Desktop chat) show a small
card next to some results, so you can see at a glance that ddev-mcp was used and what it returned. Every card has
the "via ddev-mcp" mark in its header and follows the host's light or dark theme.

| View | Tools |
|---|---|
| Status card: projects with status dot, services, clickable URLs, **Refresh** | `ddev_project_status`, `ddev_list_projects` |
| Event card: started/stopped/restarted, time, duration, result, URL | `ddev_start_project`, `ddev_stop_project`, `ddev_restart_project` |
| Filterable table: text search, method/status/level filters, collapsible stack traces | `ddev_laravel_routes`, `ddev_laravel_migrations_status`, `ddev_laravel_log`, `ddev_laravel_failed_jobs`, `ddev_describe_services`, `ddev_snapshot_list` |

- The text result is unchanged. Clients without MCP Apps (Claude Code CLI, Cursor, …) see exactly what they saw
  before. The card's data travels in the result's `_meta`, which is meant for the card; whether a client also
  passes `_meta` to the model is up to the client.
- A view may only call read tools itself (Refresh). Start, stop and every other write stays with the model and the
  access level you configured. URLs open through the host, only `http(s)` links are clickable.
- Each view is one self-contained HTML file (CSS, JS and SVG inline, no external requests), built by
  `npm run build` into `dist/ui/`. Data from DDEV and Laravel is inserted as text only, never as HTML.
- Whether Claude Desktop's Code tab or Claude Code show MCP Apps is not verified; the reference is the Desktop chat.

## Security Features

### Access levels

The server runs at one of three access levels. Each level includes the ones before it.

| Level         | Flag                  | Allows                                                                                  |
|---------------|-----------------------|-----------------------------------------------------------------------------------------|
| `read`        | (default)             | Status, lists, logs, read-only SQL, read-only Composer commands (`show`, `outdated`, `why`, `audit`, `validate`, …), snapshot list, database export, Xdebug status, reading Mailpit, linting and type-checking |
| `write`       | `--allow-write`       | SQL writes (`INSERT`, `UPDATE`, `DELETE`, `ALTER`, …), commands in containers, all Composer commands, start/stop/restart, creating snapshots, switching Xdebug, deleting Mailpit mails |
| `destructive` | `--allow-destructive` | Additionally `DROP TABLE`, `TRUNCATE`, restoring snapshots and importing databases     |

Tools that need a higher level than the active one do not appear in `tools/list` and cannot be called.
Tools whose effect depends on their arguments (`ddev_db_query`, `ddev_composer_command`, `ddev_laravel_artisan`,
`ddev_laravel_migrate`, `ddev_node_dev_server`) check every call.

**Laravel tools:**

- The Laravel read tools that use artisan (`about`, `routes`, `migrations_status`, `models` with a model name,
  `schedule`, `config`, `failed_jobs`, `horizon`, `telescope`) boot the app, so its service providers run, also in
  read mode. `ddev_laravel_log` and `ddev_laravel_models` without a model name only read files.
- `ddev_laravel_tinker`, `ddev_laravel_artisan` and the other Laravel write tools need `--allow-write`.
- Commands that wipe or reset data need `--allow-destructive` and create a safety snapshot first. The snapshot
  covers DDEV's database only: if the app uses another database driver (e.g. SQLite), the command stops unless
  `skip_snapshot` is set.
- `ddev_laravel_artisan` only runs exact command names (artisan would otherwise accept abbreviations like
  `db:wi`) and refuses `tinker` and commands that never end (`serve`, `queue:work`, …).
- `ddev_laravel_config`, `ddev_laravel_failed_jobs`, `ddev_laravel_telescope` and `ddev_laravel_log` mask
  recognisable secrets (values under keys like `password`, `token`, `key`, `secret`; URL credentials, bearer tokens,
  `token=…` pairs, Slack webhooks, bcrypt and argon2 hashes) at every level. This is best effort: free text such as SQL or mail bodies may
  still contain sensitive data.
- `ddev_laravel_tinker` and `ddev_laravel_test` run any code at write level. That code can also drop tables or
  reset the database (for example tests with `RefreshDatabase`); no safety snapshot is taken for it.
- The Laravel tool list follows the workspace project. Clients that ignore `tools/list_changed` keep the list from
  their first request. If the workspace project is not a Laravel app, the Laravel tools are not offered, also not
  for other projects by `project_name`.

**Node tools:**

- `ddev_node_info`, `ddev_node_scripts` and `ddev_node_routes` only read files on the host.
- `ddev_node_lint`, `ddev_node_typecheck` and `ddev_node_outdated` run the project's own tools in the container, also in
  read mode. ESLint executes the project's config and plugins. They never run `package.json` scripts, never pass
  `--fix`, and the type check keeps its build info outside the project.
- `ddev_node_add` only takes registry names with an optional version, no URLs, Git, file or archive (`.tgz`) references. Installing runs
  the packages' install scripts in the container, unless the package manager blocks them.
- Commands have a time limit inside the container, so a script that hangs does not keep running.
- A stopped project is not started as a side effect; the tools that need the container say so instead.

The lowest level of every tool is listed under [Tools](#tools).

### Read-only SQL

In read mode every query runs in a read-only database session (PostgreSQL:
`default_transaction_read_only=on`, MySQL/MariaDB: `SET SESSION TRANSACTION READ ONLY`). The database rejects any
write, including writes the query filter cannot see, such as an `UPDATE` inside a CTE or a function with side
effects called from a `SELECT`.

The query filter stays in place as an additional check with readable error messages. Allowed in read mode:

- `SELECT`, `WITH ... SELECT`, `SHOW`, `DESCRIBE` / `DESC`, `EXPLAIN`
- PostgreSQL meta-commands (`\dt`, `\d`, `\l`, etc.)
- System catalog queries (`INFORMATION_SCHEMA`, `pg_catalog`)

### 🚫 Always Blocked (at every level)
- `DROP DATABASE` / `DROP SCHEMA` - Catastrophic deletions
- `SHUTDOWN`, `KILL` - System control
- File system access (`LOAD_FILE`, `INTO OUTFILE`)
- Shell commands (`\!`, `COPY ... FROM PROGRAM`)
- Other system-level operations

### Enabling write or destructive access

```bash
# Enable write access
ddev-mcp --allow-write

# Enable write access with single project mode
ddev-mcp --allow-write --single-project my-project

# Enable destructive access (includes write access)
ddev-mcp --allow-destructive --single-project my-project
```

**⚠️ Warning**: Only enable write or destructive access when necessary and ensure you trust the LLM application accessing the server.

## Multi-Database Support

The MCP server automatically detects the database type from your DDEV configuration and uses the appropriate commands:

### PostgreSQL Projects
- Commands: `psql`, `\dt`, `\d table_name`, `\l`
- Detected from: `ddev describe` (`database.type: postgres` in `.ddev/config.yaml`)

### MySQL/MariaDB Projects  
- Commands: `mysql`, `SHOW TABLES`, `DESCRIBE table_name`, `SHOW DATABASES`
- Detected from: `ddev describe` (`database.type: mysql` or `mariadb` in `.ddev/config.yaml`)

### Automatic Detection
- Uses `ddev describe` to determine the database type
- Falls back to MySQL if the type cannot be determined
- Database type is shown in command output for clarity

## Installation & Deployment

This fork has no npm package yet. Install it with the install script (Linux, macOS) or build it from source.

### Install script (Linux, macOS)

Clone the repository anywhere and run the script for your system. Read it first if you like; it does not use
`sudo` and only writes to your home directory.

```bash
# Linux
git clone https://github.com/Paul-H18/ddev-mcp.git && ./ddev-mcp/install/install-linux.sh

# macOS
git clone https://github.com/Paul-H18/ddev-mcp.git && ./ddev-mcp/install/install-macos.sh
```

The script:

1. checks the requirements (Node.js 20+, npm, git, ddev) and stops before changing anything if one is missing,
2. clones the repository again into a fixed directory and builds it there (`npm ci --ignore-scripts`, `npm run build`):
   - Linux: `${XDG_DATA_HOME:-~/.local/share}/ddev-mcp`
   - macOS: `~/Library/Application Support/ddev-mcp`
3. writes the command `~/.local/bin/ddev-mcp` (a small wrapper that starts the server with the absolute path of
   `node`),
4. if `~/.local/bin` is not in your `PATH`, asks to add it to `~/.zshrc` or `~/.bashrc` (`~/.bash_profile` on
   macOS) in a block marked `# >>> ddev-mcp >>>`, after making a backup,
5. asks whether to register the server in Claude Code (`claude mcp add -s user ddev …`) and with which access
   level (read, write, destructive; asked per client unless `--access` is given),
6. if Claude Desktop's config folder exists (macOS: `~/Library/Application Support/Claude`, Linux:
   `${XDG_CONFIG_HOME:-~/.config}/Claude`), asks whether to add it to `claude_desktop_config.json` (backup first; the entry
   gets an `env.PATH` with the directories of `node`, `ddev` and `docker`, because Claude Desktop starts servers
   with a minimal `PATH`).

Existing registrations are never changed. Running the script again is safe: it updates the installation and
skips what is already there.

**Trust:** the scripts build and run code from the chosen tag, branch or commit of this repository. Dependencies
are installed without their install scripts (`npm ci --ignore-scripts`), and the resolved commit is printed
before building. Tags are not signature-checked yet.

**Which version is installed:** the newest `vX.Y.Z` tag; without tags the branch `main`, then `dev`. The choice is
remembered for updates.

| Option | Meaning |
|---|---|
| `--dev` | install branch `dev` |
| `--ref <ref>` | install a tag, branch or commit |
| `--auto` | back to the default (newest tag, `main`, `dev`) |
| `-y`, `--yes` | answer yes to every question: adds the PATH block, registers in Claude Code (Claude Desktop additionally needs `--desktop`) |
| `--access read\|write\|destructive` | access level for the registration (default `read`) |
| `--no-register` | do not register in Claude Code or Claude Desktop |
| `--desktop` | register in Claude Desktop |
| `--no-path` | never change shell startup files |
| `-h`, `--help` | show all options |

### Update

```bash
# Linux (with XDG_DATA_HOME set: "$XDG_DATA_HOME/ddev-mcp/install/update-linux.sh")
~/.local/share/ddev-mcp/install/update-linux.sh

# macOS
~/"Library/Application Support/ddev-mcp/install/update-macos.sh"
```

The update script fetches the newest state of the remembered version (or the one given with `--dev`, `--ref`,
`--auto`), rebuilds and shows the version before and after. It does not touch registrations or shell startup
files.

### Uninstall

```bash
rm -rf ~/.local/share/ddev-mcp            # or "$XDG_DATA_HOME/ddev-mcp"; macOS: rm -rf ~/"Library/Application Support/ddev-mcp"
rm ~/.local/bin/ddev-mcp
claude mcp remove -s user ddev            # if registered in Claude Code
```

Then remove the `# >>> ddev-mcp >>>` block from your shell startup file and, if present, the `ddev` entry from
`claude_desktop_config.json`.

### Build from Source

```bash
# Clone the repository
git clone https://github.com/Paul-H18/ddev-mcp.git
cd ddev-mcp

# Install dependencies and build
npm install
npm run build

# Install globally (optional)
npm install -g .
```

## MCP Client Configuration

The install script can do this for you. To register by hand:

```bash
# Claude Code, for all projects (add --allow-write or --allow-destructive as needed)
claude mcp add -s user ddev -- ~/.local/bin/ddev-mcp
```

### Basic Configuration

#### Global Installation
```json
{
  "mcpServers": {
    "ddev": {
      "command": "ddev-mcp"
    }
  }
}
```

#### Local Installation
```json
{
  "mcpServers": {
    "ddev": {
      "command": "node",
      "args": ["/absolute/path/to/ddev-mcp/dist/index.js"]
    }
  }
}
```

### Advanced Configuration with Single Project Mode

**⚠️ Important:** When you configure single project mode, the MCP server becomes **limited to that single project only**. All tools will automatically target the configured project, project selection parameters (`project_name`) will be hidden from the interface, and the `ddev_list_projects` command will be disabled for security reasons (to prevent information disclosure about other projects on the system).

#### Single Project Mode (Recommended for dedicated development)
```json
{
  "mcpServers": {
    "ddev": {
      "command": "ddev-mcp",
      "args": ["--single-project", "project-id"]
    }
  }
}
```


**Use Case:** Perfect when working on a single project and you want a clean, dedicated interface without repetitive 
project parameters.

#### Enable Write Operations (Use with Caution)
```json
{
  "mcpServers": {
    "ddev-write": {
      "command": "ddev-mcp",
      "args": ["--allow-write", "--single-project", "development-site"]
    }
  }
}
```

#### Multi-Project Mode (Flexible for multiple projects)
```json
{
  "mcpServers": {
    "ddev": {
      "command": "ddev-mcp"
    }
  }
}
```

**Use Case:** When working with multiple DDEV projects, you can specify `project_name` or `project_path` for each command. 
All tools will show project selection parameters.

#### Multiple Dedicated Servers (Different projects and security levels)
```json
{
  "mcpServers": {
    "ddev-production": {
      "command": "ddev-mcp",
      "args": ["--single-project", "main-site"]
    },
    "ddev-development": {
      "command": "ddev-mcp",
      "args": ["--allow-write", "--single-project", "dev-site"]
    }
  }
}
```

**Use Case:** Separate MCP servers for different projects with different security levels (e.g., read-only for production, 
write-enabled for development).

### Configuration Summary

| Mode                 | Configuration                                   | Project Parameters | `ddev_list_projects`    | Use Case                                        |
|----------------------|-------------------------------------------------|--------------------|-------------------------|-------------------------------------------------|
| **Single Project**   | `--single-project name`                         | Hidden (automatic) | **Disabled** (security) | Dedicated development on one project            |
| **Multi-Project**    | No default args                                 | Visible (required) | **Available**           | Working across multiple projects                |
| **Multiple Servers** | Multiple servers with different single projects | Hidden per server  | **Disabled** per server | Different projects with different access levels |

### Configuration File Locations

Configuration file locations depend on your MCP client:

- **Claude Code**: use `claude mcp add` (see above); `-s user` stores it for all projects.
- **Claude Desktop (macOS)**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Claude Desktop (Linux, unofficial builds)**: `${XDG_CONFIG_HOME:-~/.config}/Claude/claude_desktop_config.json`
- **Other clients**: check your client's documentation.

Claude Desktop starts servers with a minimal `PATH`. Use absolute paths and pass a `PATH` that contains `node`,
`ddev` and `docker`, for example:

```json
{
  "mcpServers": {
    "ddev": {
      "command": "/Users/you/.local/bin/ddev-mcp",
      "args": ["--allow-write"],
      "env": { "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" }
    }
  }
}
```

## Project Context Features

**🎯 Intelligent Project Context**
When you configure single project mode, the MCP server provides rich contextual information to LLMs through the 
`ddev://current` resource.

### Current Project Information

The `ddev://current` resource provides real-time:
- **Project Details**: Name, status, database type, URL
- **Server Configuration**: Security mode, default settings  
- **Dynamic Status**: Current project state (updated when accessed)

**Example Response:**
```json
{
  "project": {
    "name": "project-id",
    "status": "running", 
    "dbType": "postgres",
    "url": "https://project-id.ddev.site",
    "description": "DDEV project 'project-id' (running) using postgres database"
  },
  "serverConfig": {
    "defaultProjectName": "project-id",
    "accessLevel": "read"
  }
}
```

## Usage Examples

### Project Targeting Options

The MCP server supports different project targeting modes depending on your configuration:

#### Single Project Mode (Single Project Configured)
```json5
// Clean interface - no project parameters needed or visible
{
  "name": "ddev_db_query",
  "arguments": {
    "query": "SELECT COUNT(*) FROM games;"
  }
}
```
**All commands automatically target the configured single project.**

#### Multi-Project Mode (No Single Project Restriction)
```json5
// Use Project Name
{
  "name": "ddev_db_query",
  "arguments": {
    "project_name": "project-id",
    "query": "SELECT COUNT(*) FROM users;"
  }
}
```

```json5
// Start a specific project
{
  "name": "ddev_start_project", 
  "arguments": {
    "project_name": "my-site"
  }
}
```
**Project parameters are visible and required for targeting specific projects.**

### Laravel

```json5
// Routes of the API
{ "name": "ddev_laravel_routes", "arguments": { "path": "api", "method": "POST" } }
```

```json5
// Needs --allow-write; returns "=> 42"
{ "name": "ddev_laravel_tinker", "arguments": { "code": "User::where('active', true)->count()" } }
```

### Node

```json5
// Type errors with file and line
{ "name": "ddev_node_typecheck", "arguments": {} }
```

```json5
// Needs --allow-write; waits until the server listens and returns its URL
{ "name": "ddev_node_dev_server", "arguments": { "action": "start" } }
```

```json5
// Needs --allow-write; one entry per argument
{ "name": "ddev_node_run_script", "arguments": { "script": "test", "args": ["--run", "src/cart.test.ts"] } }
```

### Project Resolution (Multi-Project Mode Only)

When no single project restriction is configured, the server resolves projects in this order:

1. **Explicit `project_name`** - Uses the specified DDEV project name
2. **Client workspace roots** - If the MCP client reports roots (e.g. the folder open in Claude Code) and exactly one
   of them is inside a DDEV project, that project is used. With several DDEV projects in the roots, pass `project_name`.
3. **Current directory** - Fallback: the directory the server was started in

**Note:** In single project mode, all commands automatically use the configured project, and `project_name` is not
part of the tool schemas.

## Testing & Debugging

### Test with MCP Inspector
```bash
# Global installation
npx @modelcontextprotocol/inspector ddev-mcp

# Local installation
npx @modelcontextprotocol/inspector node dist/index.js

# Development mode
npx @modelcontextprotocol/inspector node --loader ts-node/esm index.ts
```

### Verify Installation
```bash
# Check if globally installed
which ddev-mcp

# Test DDEV integration
ddev list --json-output
```

## Requirements

- Node.js 20+ and npm
- git (for the install script)
- DDEV installed and accessible via PATH
- DDEV projects configured

## Development

### Building and Running

```bash
npm run dev         # Run with ts-node
npm run build       # Build the UI views (dist/ui/*.html) and TypeScript
npm run build:ui    # Build only the UI views
npm run start       # Run built version
```

### Code Quality

```bash
npm run lint        # Run ESLint
npm run lint:fix    # Fix auto-fixable ESLint issues
npm run lint:check  # Run ESLint with strict checking (CI)
```

### Testing

```bash
npm test                  # Unit tests (fast, no DDEV needed; also run in CI)
npm run test:watch        # Unit tests in watch mode
npm run test:integration  # Integration tests against real DDEV projects (slow, run locally)
npm run typecheck         # TypeScript type check of the server and the UI views, without emitting

shellcheck -x install/*.sh tests/install/*.sh   # lint the install scripts (also run in CI)
bash tests/install/smoke.sh  # install + update in a throwaway HOME (Linux, committed state only)
```

The integration tests use five DDEV projects (MySQL 8.0, PostgreSQL 17, Laravel with MariaDB and Telescope, Next.js
with npm, Nuxt with pnpm). The first run creates them in `.integration-projects/` (gitignored), which needs network
access and takes a few minutes. Later runs reset and reuse them; afterwards they are stopped, not deleted. With
`DDEV_MCP_IT_FRESH=1`, and always in CI, they are created anew and deleted at the end. To remove them by hand, run
`ddev delete -Oy <name>` for the `ddev-mcp-it-*` projects and delete the folder.

## License

MIT, see [LICENSE](LICENSE). Original work © AkibaAT; changes in this fork © Paul-H18.
