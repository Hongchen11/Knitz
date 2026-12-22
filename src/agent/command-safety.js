// @ts-check
'use strict';

/**
 * Guard rails for the agent's run_command tool.
 *
 * - assessCommandRisk(): flags commands that deserve a second look before the user approves them.
 *   It is a speed bump for the human reviewer, not a sandbox: a determined model can always phrase
 *   a harmful command so no pattern matches, which is why every command still needs approval.
 * - buildSafeCommandEnv(): strips credentials from the environment the command inherits, so an
 *   approved "npm test" cannot read a cloud token through `env` / `Get-ChildItem Env:`.
 * - CommandAuditLog: append-only JSONL record of every command the user approved or rejected.
 */

const fs = require('fs');
const path = require('path');

const LONG_COMMAND_CHARS = 400;

// Each rule: [id, regex, human-readable reason]. Matched case-insensitively against the raw command.
/** @type {Array<[string, RegExp, string]>} [id, pattern, reason shown to the user] */
const HIGH_RISK_RULES = [
  ['pipeline-delete', /\|\s*(remove-item|ri|rm|del|erase|rmdir|rd)\b/i, 'Deletes piped files'],
  ['dotnet-delete', /\[(system\.)?io\.(file|directory)\]::delete/i, 'Deletes files through .NET'],
  ['script-delete', /\b(rmSync|rmdirSync|unlinkSync|rmtree)\b/i, 'Deletes files from a script'],
  ['encoded-command', /\b(powershell|pwsh)(\.exe)?\b[^\n]*\s-(e|ec|en|enc|encodedcommand)\b/i, 'Runs a hidden, encoded command'],
  ['clear-content', /\b(clear-content|clc)\b/i, 'Erases file contents'],
  ['recursive-delete', /\brm\s+(-[a-z]*r[a-z]*f?|-[a-z]*f[a-z]*r|--recursive)\b/i, 'Deletes files recursively'],
  ['recursive-delete', /\brm\b[^|;&\n]*\s(-[a-z]*r[a-z]*|--recursive)\b/i, 'Deletes files recursively'],
  // PowerShell lets -Recurse be shortened to -r, -rec, ... and has several aliases for Remove-Item
  ['recursive-delete', /\b(remove-item|ri|rm|del|erase|rmdir|rd)\b[^|;&\n]*\s-r(e(c(u(r(s(e)?)?)?)?)?)?\b/i, 'Deletes files recursively'],
  ['recursive-delete', /\bfind\b[^|;&\n]*\s(-delete\b|-exec\s+rm\b)/i, 'Deletes every file it finds'],
  ['recursive-delete', /\b(rimraf|del-cli|trash)\s+\S/i, 'Deletes files recursively'],
  ['recursive-delete', /\b(rd|rmdir)\s+\/s\b/i, 'Deletes folders recursively'],
  ['recursive-delete', /\bdel\s+(\/[a-z]\s+)*\/s\b/i, 'Deletes files recursively'],
  ['disk', /\bformat(\.com)?\s+[a-z]:(?!\w)|\b(diskpart|mkfs(\.\w+)?|fdisk|wipefs)\b/i, 'Formats or partitions a disk'],
  ['disk', /\bdd\b[^\n]*\bof=/i, 'Writes raw data to a device or file'],
  ['disk', /\b(format-volume|clear-disk|initialize-disk|remove-partition)\b/i, 'Formats or wipes a disk'],
  ['disk', /\b(vssadmin\s+delete|wbadmin\s+delete|cipher\s+\/w)\b/i, 'Deletes backups or wipes free space'],
  ['system-config', /\bbcdedit\b/i, 'Changes how Windows starts'],
  ['remote-exec', /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n]*\|\s*(sh|bash|zsh|pwsh|powershell|iex|invoke-expression|python3?|node)\b/i, 'Downloads a script and runs it immediately'],
  ['remote-exec', /\b(iex|invoke-expression)\b/i, 'Runs dynamically built PowerShell code'],
  ['obfuscated', /\s-(e|ec|enc|encodedcommand)\s+[a-z0-9+/=]{16,}/i, 'Runs an encoded (hidden) PowerShell command'],
  ['obfuscated', /\bbase64\s+(-d|--decode)\b[^\n]*\|\s*(sh|bash)\b/i, 'Decodes and runs hidden code'],
  ['privilege', /(^|[\s;&|(])sudo\s/i, 'Runs with administrator privileges'],
  ['privilege', /\b(start-process\b[^\n]*-verb\s+runas|runas\s+\/user)\b/i, 'Runs with administrator privileges'],
  ['system-config', /\b(reg(\.exe)?\s+(add|delete|import)|set-itemproperty\s+[^\n]*hk(lm|cu):|new-itemproperty\s+[^\n]*hk(lm|cu):)/i, 'Changes the Windows registry'],
  ['system-config', /\bset-executionpolicy\b/i, 'Changes the PowerShell script policy'],
  ['system-config', /\b(add-mppreference|set-mppreference)\b/i, 'Changes Microsoft Defender settings'],
  ['system-config', /\b(netsh\s+(advfirewall|firewall)|ufw\s+(disable|allow)|iptables)\b/i, 'Changes firewall settings'],
  ['persistence', /\b(schtasks\s+\/create|register-scheduledtask|crontab\s+(-e|-r|\S+)|launchctl\s+load)\b/i, 'Schedules a task to run later'],
  ['power', /\b(shutdown|restart-computer|stop-computer|reboot|halt|poweroff)\b/i, 'Shuts down or restarts the computer'],
  ['process-kill', /\b(taskkill\s+[^\n]*\/im|killall|pkill|stop-process\s+[^\n]*-name)\b/i, 'Stops programs by name'],
  ['permissions', /\bchmod\s+(-r\s+)?[0-7]*7{2}\b/i, 'Makes files writable by everyone'],
  ['permissions', /\b(icacls|takeown|chown\s+-r)\b/i, 'Changes file ownership or permissions'],
  ['git-history', /\bgit\s+(push\s+[^\n]*(--force|-f\b)|reset\s+--hard|clean\s+-[a-z]*f)/i, 'Rewrites or discards git history or files'],
  ['git-history', /\bgit\s+(checkout\s+(--\s+)?\.(\s|$)|checkout\s+--\s|restore\s|branch\s+[^\n]*-D\b|stash\s+(drop|clear)\b|filter-branch\b|update-ref\s+-d\b)/, 'Throws away uncommitted work or branches'],
  ['credentials', /(\.ssh[\\/]|id_rsa|id_ed25519|\.aws[\\/]credentials|\.npmrc|\.git-credentials|\.netrc|login data|cookies\.sqlite|key4\.db|\bcmdkey\b|security\s+find-generic-password)/i, 'Touches saved passwords, keys or browser data'],
  ['exfiltration', /\b(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm)\b[^\n]*(\s-(d|f|t|-data|-upload-file|-form)\b|-infile\b|-method\s+(post|put))/i, 'Uploads data to the internet']
];

/**
 * @param {string} command
 * @returns {{ level: 'normal' | 'high', reasons: string[], ruleIds: string[] }}
 */
function assessCommandRisk(command) {
  const text = String(command || '');
  const reasons = [];
  const ruleIds = [];
  for (const [id, re, reason] of HIGH_RISK_RULES) {
    if (re.test(text) && !reasons.includes(reason)) {
      reasons.push(reason);
      ruleIds.push(id);
    }
  }
  const notes = [];
  if (text.length > LONG_COMMAND_CHARS) notes.push(`Long command (${text.length} characters): read all of it`);
  if (/\r|\n/.test(text.trim())) notes.push('Runs several lines: read every line');
  return {
    level: reasons.length > 0 ? 'high' : 'normal',
    reasons: [...reasons, ...notes],
    ruleIds
  };
}

const SECRET_NAME_RE = /(TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL|COOKIE)/i;
const SECRET_PREFIXES = ['AWS_', 'AZURE_', 'ARM_CLIENT', 'GOOGLE_APPLICATION_CREDENTIALS', 'GCLOUD_', 'OPENAI_', 'ANTHROPIC_', 'GEMINI_', 'HF_', 'HUGGING', 'DOCKER_', 'NPM_CONFIG__AUTH', 'GH_', 'GITHUB_', 'GITLAB_', 'SLACK_', 'STRIPE_', 'TWILIO_', 'SENTRY_'];
// Variables that look secret-ish by name but are needed for ordinary tools to work.
const ALWAYS_KEEP = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'SSH_AUTH_SOCK']);

/**
 * Copy of the environment without credentials. The command still sees PATH, HOME, locale, proxy
 * settings etc., so builds and tests run normally.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ env: Record<string, string>, removed: string[] }}
 */
function buildSafeCommandEnv(env = process.env) {
  /** @type {Record<string, string>} */
  const out = {};
  const removed = [];
  for (const [key, value] of Object.entries(env || {})) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    const isSecret = !ALWAYS_KEEP.has(upper) && (
      SECRET_NAME_RE.test(upper) ||
      SECRET_PREFIXES.some((p) => upper.startsWith(p)) ||
      upper.startsWith('ELECTRON_') ||
      upper === 'NODE_OPTIONS'
    );
    if (isSecret) {
      removed.push(key);
    } else {
      out[key] = value;
    }
  }
  return { env: out, removed };
}

class CommandAuditLog {
  constructor(filePath, { maxBytes = 2 * 1024 * 1024 } = {}) {
    this.filePath = filePath;
    this.maxBytes = maxBytes;
  }

  record(entry) {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      try {
        if (fs.statSync(this.filePath).size > this.maxBytes) {
          fs.renameSync(this.filePath, `${this.filePath}.1`);
        }
      } catch (_) {}
      const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
      fs.appendFileSync(this.filePath, `${line}\n`, 'utf8');
    } catch (err) {
      console.warn('Could not write command audit log:', err.message);
    }
  }
}

const PERMISSION_MODES = ['supervised', 'allow_some', 'turbo'];

/**
 * @param {any} value
 * @param {boolean} [legacyAutoApply]
 * @returns {'supervised' | 'allow_some' | 'turbo'}
 */
function normalizePermissionMode(value, legacyAutoApply) {
  if (value === 'supervised' || value === 'allow_some' || value === 'turbo') return value;
  return legacyAutoApply ? 'allow_some' : 'supervised';
}

// Commands that 'allow_some' (Auto-edit) mode may run without asking: strictly read-only,
// non-code-executing inspection confined to the project folder.
// - File readers (cat, type, Get-Content) are intentionally excluded: the agent already has a
//   jailed read_file tool and must ask before reading files through the shell.
// - Script/test runners (npm test, npm run *, npx, tsc, node --test) are intentionally excluded
//   because in Auto-edit mode the agent can modify package.json, tests, or source files first.
const SAFE_COMMAND_ALLOWLIST = [
  /^git\s+(status|diff|log|show|rev-parse)(\s|$)/i,
  /^node\s+--check(\s|$)/i,
  /^(ls|dir|pwd|Get-ChildItem|Select-String|Get-Location)(\s|$)/i
];

// Any chaining, piping, redirection, substitution or multi-line input disables the allowlist.
const SHELL_CHAINING_RE = /[;&|<>\r\n\x60]|\$\(|@\(/;

// Arguments that can escape the workspace folder, expand environment variables, or access OS/PowerShell drives.
const SHELL_ENV_EXPANSION_RE = /\$|%[^%\s]+%/;
const PARENT_TRAVERSAL_RE = /(?:^|[\\/:])\.\.(?:[\\/]|$)/;
const DRIVE_OR_SCHEME_RE = /^[A-Za-z][A-Za-z0-9_+-]*:/;

// Git flags that can execute helpers, write files, or read outside the current repository.
const UNSAFE_GIT_FLAGS = new Set([
  '--no-index',
  '--ext-diff',
  '--textconv',
  '--output',
  '--git-dir',
  '--work-tree',
  '--exec-path',
  '--config-env',
  '--paginate',
  '--pager',
  '--upload-pack',
  '--receive-pack',
  '-c',
  '-C'
]);

/**
 * Split a single-line shell command into tokens while respecting single and double quotes.
 * Returns `null` if quotes are unbalanced.
 * @param {string} command
 * @returns {string[] | null}
 */
function splitShellArgs(command) {
  /** @type {string[]} */
  const tokens = [];
  let cur = '';
  let quote = '';
  let hasToken = false;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) {
        quote = '';
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur);
        cur = '';
        hasToken = false;
      }
      continue;
    }
    cur += ch;
    hasToken = true;
  }
  if (quote) return null;
  if (hasToken) tokens.push(cur);
  return tokens;
}

/**
 * Check whether an argument could reference a path outside the current workspace or expand env vars.
 * @param {string} arg
 * @param {{ allowGitRevPath?: boolean }} [opts]
 * @returns {boolean}
 */
function isUnsafeWorkspaceArg(arg, { allowGitRevPath = false } = {}) {
  const s = String(arg || '');
  if (!s) return false;
  if (SHELL_ENV_EXPANSION_RE.test(s)) return true;
  if (s.startsWith('~') || s.startsWith('/') || s.startsWith('\\')) return true;
  if (PARENT_TRAVERSAL_RE.test(s)) return true;

  // Check values inside --flag=value arguments as well
  const eqIdx = s.startsWith('-') ? s.indexOf('=') : -1;
  if (eqIdx > 0) {
    const val = s.slice(eqIdx + 1);
    if (val && isUnsafeWorkspaceArg(val, { allowGitRevPath })) return true;
    return false;
  }

  if (allowGitRevPath && s.includes(':') && !/^[A-Za-z]:[\\/]/.test(s) && !/^[A-Za-z]:$/.test(s)) {
    const colonIdx = s.indexOf(':');
    const revPath = s.slice(colonIdx + 1);
    if (revPath && isUnsafeWorkspaceArg(revPath, { allowGitRevPath: false })) return true;
    return false;
  }

  if (DRIVE_OR_SCHEME_RE.test(s)) return true;
  return false;
}

/**
 * Validate arguments of an allowlisted read-only command to keep it strictly inside the workspace
 * and free of code-execution flags.
 * @param {string} command
 * @returns {boolean}
 */
function areAllowlistArgsSafe(command) {
  const tokens = splitShellArgs(command);
  if (!tokens || tokens.length === 0) return false;
  const cmd = tokens[0].toLowerCase();
  const args = tokens.slice(1);

  if (cmd === 'pwd' || cmd === 'get-location') {
    return args.length === 0;
  }

  if (cmd === 'node') {
    if (args.length < 2 || args[0] !== '--check') return false;
    for (const arg of args.slice(1)) {
      if (arg.startsWith('-')) return false;
      if (isUnsafeWorkspaceArg(arg)) return false;
    }
    return true;
  }

  if (cmd === 'git') {
    for (const arg of args.slice(1)) {
      const flagName = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
      if (UNSAFE_GIT_FLAGS.has(flagName) || UNSAFE_GIT_FLAGS.has(flagName.toLowerCase())) {
        return false;
      }
      if (isUnsafeWorkspaceArg(arg, { allowGitRevPath: true })) return false;
    }
    return true;
  }

  // ls, dir, Get-ChildItem, Select-String
  for (const arg of args) {
    if (isUnsafeWorkspaceArg(arg)) return false;
  }
  return true;
}

/**
 * Decide whether a command may run without asking the user.
 * High-risk commands ALWAYS need explicit approval, in every mode.
 * @param {string} mode
 * @param {string} command
 * @param {{ level: string }} risk
 * @returns {{ auto: boolean, reason: string }}
 */
function decideCommandPolicy(mode, command, risk) {
  if (risk && risk.level === 'high') return { auto: false, reason: 'High-risk commands always need approval' };
  const text = String(command || '').trim();
  if (!text) return { auto: false, reason: 'Empty command' };
  if (mode === 'turbo') return { auto: true, reason: 'Turbo mode' };
  if (mode === 'allow_some') {
    if (SHELL_CHAINING_RE.test(text)) return { auto: false, reason: 'Chained or multi-line command needs approval' };
    if (SAFE_COMMAND_ALLOWLIST.some((re) => re.test(text))) {
      if (!areAllowlistArgsSafe(text)) {
        return { auto: false, reason: 'Command arguments must stay inside the project folder' };
      }
      return { auto: true, reason: 'Allow some: read-only workspace inspection' };
    }
    return { auto: false, reason: 'Not on the allow-some list' };
  }
  return { auto: false, reason: 'Supervised mode' };
}

module.exports = {
  decideCommandPolicy,
  normalizePermissionMode,
  PERMISSION_MODES,
  assessCommandRisk,
  buildSafeCommandEnv,
  CommandAuditLog,
  HIGH_RISK_RULES
};
