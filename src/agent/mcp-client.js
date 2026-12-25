// @ts-check
'use strict';

// Minimal MCP client over stdio (newline-delimited JSON-RPC 2.0).
const { spawn } = require('child_process');

const PROTOCOL_VERSION = '2025-06-18';
const MAX_BUFFER = 8 * 1024 * 1024;

// npx and friends are .cmd files on Windows and need cmd.exe. Refuse characters cmd would interpret.
function buildSpawn(command, args, platform = process.platform) {
  if (platform !== 'win32' || /\.exe$/i.test(command)) return { file: command, args, options: {} };
  const parts = [command, ...args].map(String);
  if (parts.some((p) => /[&|<>^%!"\r\n]/.test(p))) {
    throw new Error('MCP command or argument contains characters that are not allowed on Windows.');
  }
  const line = parts.map((p) => (/[\s()]/.test(p) ? `"${p}"` : p)).join(' ');
  return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } };
}

class McpClient {
  /**
   * @param {{command: string, args?: string[], env?: Record<string, string>, cwd?: string, timeoutMs?: number}} config
   */
  constructor({ command, args = [], env = {}, cwd, timeoutMs = 60000 }) {
    this.config = { command, args, env, cwd };
    this.timeoutMs = timeoutMs;
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = '';
  }

  async start() {
    const { command, args, env, cwd } = this.config;
    const s = buildSpawn(command, args);
    const child = spawn(s.file, s.args, { cwd, env: { ...process.env, ...env }, windowsHide: true, ...s.options });
    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => this._onData(chunk));
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', (err) => this._fail(err));
    child.on('exit', (code) => this._fail(new Error(`MCP server exited (code ${code}).`)));

    await this._request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'knitz', version: '2.0.0' }
    });
    this._send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  async listTools() {
    const tools = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const res = await this._request('tools/list', cursor ? { cursor } : {});
      tools.push(...(res.tools || []));
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  callTool(name, args = {}) {
    return this._request('tools/call', { name, arguments: args });
  }

  close() {
    const child = this.child;
    this._fail(new Error('MCP client closed.'));
    if (!child) return;
    child.stdin.end();
    if (process.platform === 'win32' && child.pid && child.exitCode === null) {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }).on('error', () => {});
    } else {
      child.kill();
    }
  }

  _send(message) {
    if (!this.child) throw new Error('MCP server is not running.');
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  _request(method, params) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP ${method} timed out.`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this._send({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  _onData(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > MAX_BUFFER) {
      this._fail(new Error('MCP server sent too much data.'));
      this.close();
      return;
    }
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop();
    for (const line of lines) {
      let msg;
      try { msg = JSON.parse(line); } catch (_) { continue; }
      if (!msg || typeof msg !== 'object') continue;
      if (msg.method) {
        // Server-initiated requests (sampling, roots, etc.) are not supported.
        if (msg.id !== undefined && this.child) {
          this._send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Not supported' } });
        }
        continue;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) continue;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(new Error(msg.error.message || 'MCP error'));
      else entry.resolve(msg.result || {});
    }
  }

  _fail(err) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }
}

module.exports = { McpClient, buildSpawn };
