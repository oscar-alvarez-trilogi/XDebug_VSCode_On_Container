# XDebug DevContainer Setup

**By Òscar Álvarez**

A VS Code extension that configures XDebug for PHP Dev Container projects in one command — and can undo everything just as easily.

---

## Requirements

- A `.devcontainer/devcontainer.json` must already exist in your workspace.
- Your Dev Container image must have the XDebug PHP extension installed.

---

## Commands

Both commands are available from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).

### `XDebug: Add XDebug to DevContainer`

Applies all XDebug configuration to the current workspace. Safe to run multiple times — already-present items are skipped.

**What it does:**

1. Adds `XDEBUG_MODE=debug` to `containerEnv` in `.devcontainer/devcontainer.json`:
   ```jsonc
   "containerEnv": {
       "XDEBUG_MODE": "debug"
   }
   ```

2. Adds a bind-mount for `xdebug.ini` to the `mounts` array in `.devcontainer/devcontainer.json`:
   ```
   source=${localWorkspaceFolder}/.devcontainer/xdebug.ini,
   target=/usr/local/etc/php/conf.d/docker-php-ext-xdebug.ini,
   type=bind
   ```

3. Creates `.devcontainer/xdebug.ini`:
   ```ini
   zend_extension=xdebug

   [xdebug]
   xdebug.mode=debug
   xdebug.start_with_request=yes
   xdebug.client_host=host.docker.internal
   xdebug.client_port=9003
   xdebug.log_level=7
   xdebug.log=/tmp/xdebug.log
   ```

4. Creates (or updates) `.vscode/launch.json` with a `"Listen for Xdebug"` configuration prepended as the default:
   ```jsonc
   {
       "version": "0.2.0",
       "configurations": [
           {
               "name": "Listen for Xdebug",
               "type": "php",
               "request": "launch",
               "port": 9003,
               "pathMappings": {
                   "/local/www": "${workspaceFolder}"
               },
               "ignoreExceptions": ["Warning", "Notice"],
               "exclude": ["**/vendor/**", "**/plugins/**", "/local/lc/**"]
           }
       ]
   }
   ```

After setup, **rebuild your Dev Container** for the changes to take effect (`Ctrl+Shift+P` → `Dev Containers: Rebuild Container`).

---

### `XDebug: Revert XDebug DevContainer Changes`

Removes everything the setup command added. Shows a confirmation dialog before making any changes.

| What was added | Revert behaviour |
|---|---|
| `XDEBUG_MODE` was the only key in `containerEnv` | Removes the entire `containerEnv` block |
| `XDEBUG_MODE` was one of several env keys | Removes only that key, leaves the rest intact |
| xdebug.ini was the only mount | Removes the entire `mounts` block |
| xdebug.ini was one of several mounts | Removes only that entry, leaves the rest intact |
| `.devcontainer/xdebug.ini` | File is deleted |
| `launch.json` was created fresh by this extension | Deletes the entire file |
| `"Listen for Xdebug"` was added to an existing `launch.json` | Removes only that configuration entry |

After reverting, **rebuild your Dev Container** to apply the changes.

---

## Usage

1. Open a project that already has a `.devcontainer/devcontainer.json`.
2. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).
3. Run **XDebug: Add XDebug to DevContainer**.
4. Rebuild your Dev Container when prompted.
5. Open the **Run and Debug** panel (`Ctrl+Shift+D`) — "Listen for Xdebug" will be selected by default.
6. Press **F5** to start listening, then load a page in your browser to trigger a breakpoint.

To undo everything, run **XDebug: Revert XDebug DevContainer Changes** and rebuild the container.