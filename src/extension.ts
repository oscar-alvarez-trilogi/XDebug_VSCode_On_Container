import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import * as jsoncParser from "jsonc-parser";

const XDEBUG_INI_CONTENT = `zend_extension=xdebug

[xdebug]
xdebug.mode=debug
xdebug.start_with_request=yes
xdebug.client_host=host.docker.internal
xdebug.client_port=9003
xdebug.log_level=7
xdebug.log=/tmp/xdebug.log
`;

const XDEBUG_MOUNT =
  "source=${localWorkspaceFolder}/.devcontainer/xdebug.ini,target=/usr/local/etc/php/conf.d/docker-php-ext-xdebug.ini,type=bind";

const LAUNCH_JSON_FRESH = `{
\t// Use IntelliSense to learn about possible attributes.
\t// Hover to view descriptions of existing attributes.
\t// For more information, visit: https://go.microsoft.com/fwlink/?linkid=830387
\t"version": "0.2.0",
\t"configurations": [
\t\t{
\t\t\t"name": "Listen for Xdebug",
\t\t\t"type": "php",
\t\t\t"request": "launch",
\t\t\t"port": 9003,
\t\t\t"pathMappings": {
\t\t\t\t"/local/www": "\${workspaceFolder}"
\t\t\t},
\t\t\t"ignoreExceptions": [
\t\t\t\t"Warning",
\t\t\t\t"Notice"
\t\t\t],
\t\t\t"exclude": [
\t\t\t\t"**/vendor/**",
\t\t\t\t"**/plugins/**",
\t\t\t\t"/local/lc/**"
\t\t\t]
\t\t}
\t]
}
`;

const XDEBUG_LAUNCH_ENTRY_JSON = `{
\t\t\t"name": "Listen for Xdebug",
\t\t\t"type": "php",
\t\t\t"request": "launch",
\t\t\t"port": 9003,
\t\t\t"pathMappings": {
\t\t\t\t"/local/www": "\${workspaceFolder}"
\t\t\t},
\t\t\t"ignoreExceptions": [
\t\t\t\t"Warning",
\t\t\t\t"Notice"
\t\t\t],
\t\t\t"exclude": [
\t\t\t\t"**/vendor/**",
\t\t\t\t"**/plugins/**",
\t\t\t\t"/local/lc/**"
\t\t\t]
\t\t}`;

// ─────────────────────────────────────────────────────────────────────────────
// Workspace resolution helper
// ─────────────────────────────────────────────────────────────────────────────

async function resolveWorkspaceRoot(): Promise<string | undefined> {
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders || workspaceFolders.length === 0) {
    vscode.window.showErrorMessage("No workspace folder open. Please open a project first.");
    return undefined;
  }
  if (workspaceFolders.length === 1) {
    return workspaceFolders[0].uri.fsPath;
  }
  const picked = await vscode.window.showQuickPick(
    workspaceFolders.map((f) => ({ label: f.name, path: f.uri.fsPath })),
    { placeHolder: "Select the workspace folder" }
  );
  return picked?.path;
}

// ─────────────────────────────────────────────────────────────────────────────
// Activate
// ─────────────────────────────────────────────────────────────────────────────

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand("xdebug-devcontainer.setup", cmdSetup),
    vscode.commands.registerCommand("xdebug-devcontainer.revert", cmdRevert)
  );
}

export function deactivate() {}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Setup
// ─────────────────────────────────────────────────────────────────────────────

async function cmdSetup() {
  const workspaceRoot = await resolveWorkspaceRoot();
  if (!workspaceRoot) { return; }

  const devcontainerDir      = path.join(workspaceRoot, ".devcontainer");
  const devcontainerJsonPath = path.join(devcontainerDir, "devcontainer.json");
  const xdebugIniPath        = path.join(devcontainerDir, "xdebug.ini");
  const vscodeDir            = path.join(workspaceRoot, ".vscode");
  const launchJsonPath       = path.join(vscodeDir, "launch.json");

  if (!fs.existsSync(devcontainerJsonPath)) {
    vscode.window.showErrorMessage(
      `No devcontainer.json found at ${devcontainerJsonPath}. Please initialise a Dev Container first.`
    );
    return;
  }

  let rawContent: string;
  try {
    rawContent = fs.readFileSync(devcontainerJsonPath, "utf8");
  } catch (e) {
    vscode.window.showErrorMessage(`Failed to read devcontainer.json: ${e}`);
    return;
  }

  const errors: jsoncParser.ParseError[] = [];
  const parsed = jsoncParser.parse(rawContent, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    vscode.window.showErrorMessage("devcontainer.json has syntax errors and could not be parsed.");
    return;
  }

  const changes: string[] = [];
  let updatedContent = rawContent;

  // ── 1. containerEnv ──────────────────────────────────────────────────────
  const hasContainerEnv      = parsed.containerEnv !== undefined && parsed.containerEnv !== null;
  const alreadyHasXdebugMode = hasContainerEnv && parsed.containerEnv.XDEBUG_MODE !== undefined;

  if (!alreadyHasXdebugMode) {
    if (hasContainerEnv) {
      updatedContent = injectIntoExistingObject(updatedContent, "containerEnv", '"XDEBUG_MODE": "debug"');
    } else {
      updatedContent = insertBeforeLastBrace(updatedContent, `"containerEnv": {\n\t\t"XDEBUG_MODE": "debug"\n\t}`);
    }
    changes.push("containerEnv.XDEBUG_MODE");
  }

  // ── 2. mounts ────────────────────────────────────────────────────────────
  const existingMounts: string[] = parsed.mounts ?? [];
  const alreadyHasMount = existingMounts.some((m: string) => m.includes("xdebug.ini"));

  if (!alreadyHasMount) {
    if (existingMounts.length > 0) {
      updatedContent = appendToArray(updatedContent, "mounts", "\"" + XDEBUG_MOUNT + "\"");
    } else {
      updatedContent = insertBeforeLastBrace(updatedContent, "\"mounts\": [\n\t\t\"" + XDEBUG_MOUNT + "\"\n\t]");
    }
    changes.push("mounts (xdebug.ini bind)");
  }

  if (changes.length > 0) {
    try {
      fs.writeFileSync(devcontainerJsonPath, updatedContent, "utf8");
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to write devcontainer.json: ${e}`);
      return;
    }
  }

  // ── 3. xdebug.ini ────────────────────────────────────────────────────────
  if (!fs.existsSync(xdebugIniPath)) {
    try {
      fs.writeFileSync(xdebugIniPath, XDEBUG_INI_CONTENT, "utf8");
      changes.push("xdebug.ini created");
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to create xdebug.ini: ${e}`);
      return;
    }
  }

  // ── 4. .vscode/launch.json ───────────────────────────────────────────────
  if (!fs.existsSync(launchJsonPath)) {
    try {
      if (!fs.existsSync(vscodeDir)) { fs.mkdirSync(vscodeDir, { recursive: true }); }
      fs.writeFileSync(launchJsonPath, LAUNCH_JSON_FRESH, "utf8");
      changes.push("launch.json created");
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to create launch.json: ${e}`);
      return;
    }
  } else {
    let launchRaw: string;
    try {
      launchRaw = fs.readFileSync(launchJsonPath, "utf8");
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to read launch.json: ${e}`);
      return;
    }

    const launchErrors: jsoncParser.ParseError[] = [];
    const launchParsed = jsoncParser.parse(launchRaw, launchErrors, { allowTrailingComma: true });
    if (launchErrors.length > 0) {
      vscode.window.showErrorMessage("launch.json has syntax errors. Please fix them first.");
      return;
    }

    const configs: Array<{ name?: string; type?: string }> = launchParsed.configurations ?? [];
    const alreadyHasXdebug = configs.some(
      (c) => c.type === "php" && c.name === "Listen for Xdebug"
    );

    if (!alreadyHasXdebug) {
      let updatedLaunch: string;
      if (configs.length > 0) {
        updatedLaunch = prependToArray(launchRaw, "configurations", XDEBUG_LAUNCH_ENTRY_JSON);
      } else if (launchParsed.configurations !== undefined) {
        updatedLaunch = appendToArray(launchRaw, "configurations", XDEBUG_LAUNCH_ENTRY_JSON);
      } else {
        updatedLaunch = insertBeforeLastBrace(launchRaw, `"configurations": [\n\t\t${XDEBUG_LAUNCH_ENTRY_JSON}\n\t]`);
      }

      try {
        fs.writeFileSync(launchJsonPath, updatedLaunch, "utf8");
        changes.push('launch.json: "Listen for Xdebug" added as default configuration');
      } catch (e) {
        vscode.window.showErrorMessage(`Failed to write launch.json: ${e}`);
        return;
      }
    }
  }

  // ── Final notification ───────────────────────────────────────────────────
  if (changes.length === 0) {
    vscode.window.showInformationMessage(
      "XDebug DevContainer: everything was already configured — nothing to do!"
    );
  } else {
    const action = await vscode.window.showInformationMessage(
      `XDebug DevContainer setup complete! Changes: ${changes.join(", ")}. Rebuild the container to apply.`,
      "Open devcontainer.json",
      "Open launch.json",
      "Open xdebug.ini"
    );
    if (action === "Open devcontainer.json") {
      vscode.window.showTextDocument(await vscode.workspace.openTextDocument(devcontainerJsonPath));
    } else if (action === "Open launch.json") {
      vscode.window.showTextDocument(await vscode.workspace.openTextDocument(launchJsonPath));
    } else if (action === "Open xdebug.ini") {
      vscode.window.showTextDocument(await vscode.workspace.openTextDocument(xdebugIniPath));
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Command: Revert
// ─────────────────────────────────────────────────────────────────────────────

async function cmdRevert() {
  const workspaceRoot = await resolveWorkspaceRoot();
  if (!workspaceRoot) { return; }

  const devcontainerDir      = path.join(workspaceRoot, ".devcontainer");
  const devcontainerJsonPath = path.join(devcontainerDir, "devcontainer.json");
  const xdebugIniPath        = path.join(devcontainerDir, "xdebug.ini");
  const vscodeDir            = path.join(workspaceRoot, ".vscode");
  const launchJsonPath       = path.join(vscodeDir, "launch.json");

  // Confirm before doing anything destructive
  const confirm = await vscode.window.showWarningMessage(
    "This will remove all XDebug DevContainer changes: XDEBUG_MODE from containerEnv, the xdebug.ini mount, the xdebug.ini file, and the \"Listen for Xdebug\" launch configuration. Continue?",
    { modal: true },
    "Revert"
  );
  if (confirm !== "Revert") { return; }

  const reverted: string[] = [];
  const skipped:  string[] = [];

  // ── 1. devcontainer.json ─────────────────────────────────────────────────
  if (!fs.existsSync(devcontainerJsonPath)) {
    skipped.push("devcontainer.json (not found)");
  } else {
    let rawContent: string;
    try {
      rawContent = fs.readFileSync(devcontainerJsonPath, "utf8");
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to read devcontainer.json: ${e}`);
      return;
    }

    const errors: jsoncParser.ParseError[] = [];
    const parsed = jsoncParser.parse(rawContent, errors, { allowTrailingComma: true });
    if (errors.length > 0) {
      vscode.window.showErrorMessage("devcontainer.json has syntax errors and could not be parsed.");
      return;
    }

    let updatedContent = rawContent;
    let devcontainerChanged = false;

    // Remove XDEBUG_MODE from containerEnv
    const hasXdebugMode =
      parsed.containerEnv !== undefined &&
      parsed.containerEnv !== null &&
      parsed.containerEnv.XDEBUG_MODE !== undefined;

    if (hasXdebugMode) {
      const otherEnvKeys = Object.keys(parsed.containerEnv).filter((k: string) => k !== "XDEBUG_MODE");
      if (otherEnvKeys.length === 0) {
        // Remove the entire containerEnv block
        updatedContent = removeTopLevelKey(updatedContent, "containerEnv");
      } else {
        // Remove just the XDEBUG_MODE entry
        updatedContent = removeKeyFromObject(updatedContent, "containerEnv", "XDEBUG_MODE");
      }
      devcontainerChanged = true;
      reverted.push("containerEnv.XDEBUG_MODE");
    } else {
      skipped.push("containerEnv.XDEBUG_MODE (not present)");
    }

    // Remove xdebug.ini mount
    const existingMounts: string[] = parsed.mounts ?? [];
    const mountIndex = existingMounts.findIndex((m: string) => m.includes("xdebug.ini"));
    if (mountIndex !== -1) {
      if (existingMounts.length === 1) {
        // Remove the entire mounts block
        updatedContent = removeTopLevelKey(updatedContent, "mounts");
      } else {
        // Remove just the xdebug.ini entry from the array
        updatedContent = removeArrayEntry(updatedContent, "mounts", "xdebug.ini");
      }
      devcontainerChanged = true;
      reverted.push("mounts (xdebug.ini bind)");
    } else {
      skipped.push("mounts xdebug.ini (not present)");
    }

    if (devcontainerChanged) {
      try {
        fs.writeFileSync(devcontainerJsonPath, updatedContent, "utf8");
      } catch (e) {
        vscode.window.showErrorMessage(`Failed to write devcontainer.json: ${e}`);
        return;
      }
    }
  }

  // ── 2. xdebug.ini ────────────────────────────────────────────────────────
  if (fs.existsSync(xdebugIniPath)) {
    try {
      fs.unlinkSync(xdebugIniPath);
      reverted.push("xdebug.ini deleted");
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to delete xdebug.ini: ${e}`);
      return;
    }
  } else {
    skipped.push("xdebug.ini (not found)");
  }

  // ── 3. launch.json ───────────────────────────────────────────────────────
  if (!fs.existsSync(launchJsonPath)) {
    skipped.push("launch.json (not found)");
  } else {
    let launchRaw: string;
    try {
      launchRaw = fs.readFileSync(launchJsonPath, "utf8");
    } catch (e) {
      vscode.window.showErrorMessage(`Failed to read launch.json: ${e}`);
      return;
    }

    const launchErrors: jsoncParser.ParseError[] = [];
    const launchParsed = jsoncParser.parse(launchRaw, launchErrors, { allowTrailingComma: true });
    if (launchErrors.length > 0) {
      vscode.window.showErrorMessage("launch.json has syntax errors. Please fix them first.");
      return;
    }

    const configs: Array<{ name?: string; type?: string }> = launchParsed.configurations ?? [];
    const hasXdebugEntry = configs.some(
      (c) => c.type === "php" && c.name === "Listen for Xdebug"
    );

    if (hasXdebugEntry) {
      if (configs.length === 1) {
        // We created the whole file — delete it (or leave an empty shell)
        // Check if it only has version + configurations — if so, delete the file entirely
        const topKeys = Object.keys(launchParsed);
        const onlyOurKeys =
          topKeys.length <= 2 &&
          topKeys.every((k) => k === "version" || k === "configurations");

        if (onlyOurKeys) {
          try {
            fs.unlinkSync(launchJsonPath);
            reverted.push("launch.json deleted (was created by this extension)");
          } catch (e) {
            vscode.window.showErrorMessage(`Failed to delete launch.json: ${e}`);
            return;
          }
        } else {
          // Other top-level keys exist — just remove the configurations array entry
          const updated = removeTopLevelKey(launchRaw, "configurations");
          try {
            fs.writeFileSync(launchJsonPath, updated, "utf8");
            reverted.push('launch.json: "configurations" block removed');
          } catch (e) {
            vscode.window.showErrorMessage(`Failed to write launch.json: ${e}`);
            return;
          }
        }
      } else {
        // Other configs exist — remove only our entry
        const updated = removeArrayEntry(launchRaw, "configurations", "Listen for Xdebug");
        try {
          fs.writeFileSync(launchJsonPath, updated, "utf8");
          reverted.push('launch.json: "Listen for Xdebug" entry removed');
        } catch (e) {
          vscode.window.showErrorMessage(`Failed to write launch.json: ${e}`);
          return;
        }
      }
    } else {
      skipped.push('"Listen for Xdebug" in launch.json (not present)');
    }
  }

  // ── Final notification ───────────────────────────────────────────────────
  const revertedMsg = reverted.length > 0 ? `Reverted: ${reverted.join(", ")}.` : "Nothing to revert.";
  const skippedMsg  = skipped.length  > 0 ? ` Skipped: ${skipped.join(", ")}.` : "";
  vscode.window.showInformationMessage(`XDebug DevContainer revert complete. ${revertedMsg}${skippedMsg}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Text-based helpers (preserve comments & formatting)
// ─────────────────────────────────────────────────────────────────────────────

function insertBeforeLastBrace(content: string, keyValue: string): string {
  const lastBrace = content.lastIndexOf("}");
  if (lastBrace === -1) { return content; }
  const before = content.slice(0, lastBrace).trimEnd();
  const needsComma = !before.endsWith(",") && !before.endsWith("{");
  return before + (needsComma ? "," : "") + `\n\t${keyValue}\n` + content.slice(lastBrace);
}

function injectIntoExistingObject(content: string, key: string, keyValue: string): string {
  const match = new RegExp(`"${key}"\\s*:\\s*\\{`).exec(content);
  if (!match) { return content; }
  const insertPos = match.index + match[0].length;
  const before = content.slice(0, insertPos);
  const after  = content.slice(insertPos);
  const nextNonWs = after.match(/^\s*(\S)/);
  const needsComma = nextNonWs && nextNonWs[1] !== "}";
  return before + (needsComma ? `,\n\t\t${keyValue}` : `\n\t\t${keyValue}`) + after;
}

function appendToArray(content: string, key: string, value: string): string {
  const match = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(content);
  if (!match) { return content; }
  let depth = 0, i = match.index + match[0].length - 1;
  for (; i < content.length; i++) {
    if (content[i] === "[") { depth++; }
    else if (content[i] === "]") { if (--depth === 0) { break; } }
  }
  if (depth !== 0) { return content; }
  const before = content.slice(0, i).trimEnd();
  const after  = content.slice(i);
  const needsComma = !before.endsWith("[") && !before.endsWith(",");
  return `${before}${needsComma ? "," : ""}\n\t\t${value}\n\t${after}`;
}

function prependToArray(content: string, key: string, value: string): string {
  const match = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(content);
  if (!match) { return content; }
  const insertPos = match.index + match[0].length;
  const before = content.slice(0, insertPos);
  const after  = content.slice(insertPos);
  const nextNonWs = after.match(/^\s*(\S)/);
  const hasContent = nextNonWs && nextNonWs[1] !== "]";
  return `${before}\n\t\t${value}${hasContent ? "," : ""}\n${after}`;
}

/**
 * Removes an entire top-level key (and its value) from a JSONC object,
 * including any trailing/leading comma so the result stays valid.
 */
function removeTopLevelKey(content: string, key: string): string {
  // Match the key plus its value (object, array, or string), with optional
  // leading whitespace and an optional trailing comma.
  // Strategy: find key position, then scan to find the end of its value.
  const keyPattern = new RegExp(`(,?\\s*\n?\\s*)"${key}"\\s*:\\s*`);
  const match = keyPattern.exec(content);
  if (!match) { return content; }

  const valueStart = match.index + match[0].length;
  const valueEnd   = findValueEnd(content, valueStart);
  if (valueEnd === -1) { return content; }

  // Remove from the start of the match to end of value, plus a trailing comma if present
  let end = valueEnd;
  // Eat a trailing comma + optional whitespace on the same line
  const trailingComma = content.slice(end).match(/^,?[ \t]*/);
  if (trailingComma) { end += trailingComma[0].length; }

  // If no leading comma was captured, check for a preceding comma to remove
  const removed = content.slice(0, match.index) + content.slice(end);
  // Clean up any double blank lines left behind
  return removed.replace(/\n{3,}/g, "\n\n");
}

/**
 * Removes a specific key from inside a named object property, e.g.
 * removes "XDEBUG_MODE" from inside "containerEnv".
 */
function removeKeyFromObject(content: string, objectKey: string, entryKey: string): string {
  // Find the object
  const objMatch = new RegExp(`"${objectKey}"\\s*:\\s*\\{`).exec(content);
  if (!objMatch) { return content; }

  const objBodyStart = objMatch.index + objMatch[0].length;

  // Find the key inside the object
  const entryPattern = new RegExp(`(,?\\s*\n?\\t*)"${entryKey}"\\s*:[^,}\n]*`);
  const slice = content.slice(objBodyStart);
  const entryMatch = entryPattern.exec(slice);
  if (!entryMatch) { return content; }

  const absStart = objBodyStart + entryMatch.index;
  const absEnd   = absStart + entryMatch[0].length;

  // Trim trailing comma if the leading comma wasn't captured
  let end = absEnd;
  const trailingComma = content.slice(end).match(/^,?[ \t]*/);
  if (trailingComma) { end += trailingComma[0].length; }

  return content.slice(0, absStart) + content.slice(end);
}

/**
 * Removes the first array entry inside a named array that contains `needle`.
 * Handles both object entries and plain string entries.
 */
function removeArrayEntry(content: string, arrayKey: string, needle: string): string {
  const arrayMatch = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`).exec(content);
  if (!arrayMatch) { return content; }

  const arrayBodyStart = arrayMatch.index + arrayMatch[0].length;

  // Find the needle inside the array slice
  const slice = content.slice(arrayBodyStart);
  const needleIdx = slice.indexOf(needle);
  if (needleIdx === -1) { return content; }

  // Walk back to find the start of the entry (opening `{` or `"`)
  let entryStart = needleIdx;
  while (entryStart > 0 && slice[entryStart] !== "{" && slice[entryStart] !== '"') {
    entryStart--;
  }

  // Walk forward to find the end of the entry (closing `}` or `"`)
  const entryChar = slice[entryStart];
  let entryEnd: number;
  if (entryChar === "{") {
    let depth = 0, j = entryStart;
    for (; j < slice.length; j++) {
      if (slice[j] === "{") { depth++; }
      else if (slice[j] === "}") { if (--depth === 0) { j++; break; } }
    }
    entryEnd = j;
  } else {
    // String entry
    entryEnd = slice.indexOf('"', entryStart + 1) + 1;
  }

  // Include surrounding comma + whitespace
  // Check for a leading comma/whitespace
  let leadStart = entryStart;
  while (leadStart > 0 && /[\s,]/.test(slice[leadStart - 1])) { leadStart--; }

  // Check for a trailing comma/whitespace on same line
  let trailEnd = entryEnd;
  const trailingMatch = slice.slice(trailEnd).match(/^[ \t]*,?[ \t]*\n?/);
  if (trailingMatch) { trailEnd += trailingMatch[0].length; }

  const absStart = arrayBodyStart + leadStart;
  const absEnd   = arrayBodyStart + trailEnd;

  return content.slice(0, absStart) + content.slice(absEnd);
}

/**
 * Given a position right after a `:` in JSON, finds where the value ends.
 * Handles objects `{}`, arrays `[]`, and strings `""`.
 */
function findValueEnd(content: string, start: number): number {
  let i = start;
  // Skip whitespace
  while (i < content.length && /\s/.test(content[i])) { i++; }
  if (i >= content.length) { return -1; }

  const ch = content[i];
  if (ch === "{" || ch === "[") {
    const open = ch, close = ch === "{" ? "}" : "]";
    let depth = 0;
    for (; i < content.length; i++) {
      if (content[i] === open)  { depth++; }
      if (content[i] === close) { if (--depth === 0) { return i + 1; } }
    }
    return -1;
  }

  if (ch === '"') {
    i++; // skip opening quote
    for (; i < content.length; i++) {
      if (content[i] === "\\" ) { i++; continue; } // escaped char
      if (content[i] === '"')  { return i + 1; }
    }
    return -1;
  }

  // number / boolean / null — read until comma, newline, or closing brace
  const end = content.slice(i).search(/[,\n}\]]/);
  return end === -1 ? content.length : i + end;
}
