// @ts-check
'use strict';

// MCP servers come from a user-level file only, so a cloned project cannot add commands.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { McpClient } = require('./mcp-client');

const CONFIG_PATH = path.join(os.homedir(), '.knitz', 'mcp.json');
const MAX_RESULT = 12000;

/**
 * @typedef {{command: string, args?: string[], env?: Record<string, string>}} McpServer
 * @typedef {{name?: string, command?: string, args?: any[], env?: Record<string, string>}} McpServerInput
 * @typedef {{cwd?: string, configPath?: string}} McpServerOptions
 */

/** @returns {Record<string, McpServer>} */
function loadServers(configPath = CONFIG_PATH) {
  let raw;
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, '')).mcpServers || {};
  } catch {
    throw new Error(`${configPath} is not valid JSON.`);
  }
}

/**
 * @template T
 * @param {string} name
 * @param {McpServerOptions | undefined} options
 * @param {(client: McpClient) => Promise<T>} work
 * @returns {Promise<T>}
 */
async function withServer(name, { cwd, configPath } = {}, work) {
  const servers = loadServers(configPath);
  if (!Object.prototype.hasOwnProperty.call(servers, name)) {
    throw new Error(`Unknown MCP server "${name}". Configured: ${Object.keys(servers).join(', ') || 'none'}.`);
  }
  const { command, args, env } = servers[name];
  const client = new McpClient({ command, args, env, cwd });
  try {
    await client.start();
    return await work(client);
  } finally {
    client.close();
  }
}

/**
 * @param {string} name
 * @param {McpServerOptions} [options]
 */
async function listServerTools(name, options) {
  const tools = await withServer(name, options, (client) => client.listTools());
  return tools.map((t) => ({ name: t.name, description: String(t.description || '').slice(0, 200), inputSchema: t.inputSchema }));
}

/**
 * @param {string} name
 * @param {string} tool
 * @param {object} [input]
 * @param {McpServerOptions} [options]
 */
async function callServerTool(name, tool, input, options) {
  const res = await withServer(name, options, (client) => client.callTool(tool, input));
  const text = (res.content || []).map((c) => (c.type === 'text' ? c.text : `[${c.type} content]`)).join('\n');
  return { status: res.isError ? 'failed' : 'ok', output: text.slice(0, MAX_RESULT), truncated: text.length > MAX_RESULT };
}

const PRESETS = [
  { id: 'filesystem', label: 'Project files', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'] },
  { id: 'memory', label: 'Memory', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
  { id: 'thinking', label: 'Sequential thinking', command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'] },
  { id: 'playwright', label: 'Browser (Playwright)', command: 'npx', args: ['-y', '@playwright/mcp@latest'] }
];

/**
 * @param {Record<string, McpServer>} servers
 * @param {string} configPath
 */
function writeServers(servers, configPath) {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify({ ...file, mcpServers: servers }, null, 2)}\n`, 'utf8');
}

/** @param {McpServerInput} [server] */
function saveServer({ name, command, args = [], env = {} } = {}, configPath = CONFIG_PATH) {
  const id = String(name || '').trim();
  const cmd = String(command || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(id)) throw new Error('Name: use letters, numbers, - or _ (up to 40).');
  if (!cmd) throw new Error('Command is required.');
  const servers = loadServers(configPath);
  if (Object.prototype.hasOwnProperty.call(servers, id)) throw new Error(`"${id}" already exists. Remove it first.`);
  servers[id] = { command: cmd, args: args.map(String) };
  if (Object.keys(env).length) servers[id].env = env;
  writeServers(servers, configPath);
}

function removeServer(name, configPath = CONFIG_PATH) {
  const servers = loadServers(configPath);
  delete servers[name];
  writeServers(servers, configPath);
}

// Env values are not sent to the UI, only the key names.
function getServer(name, configPath = CONFIG_PATH) {
  const servers = loadServers(configPath);
  if (!Object.prototype.hasOwnProperty.call(servers, name)) throw new Error('"' + name + '" no longer exists.');
  const { command, args = [], env = {} } = servers[name];
  return { name, command, args, envKeys: Object.keys(env) };
}

/**
 * Renames and/or edits a server. An env entry with an empty value keeps the saved value.
 * @param {string} original
 * @param {McpServerInput} [server]
 */
function updateServer(original, { name, command, args = [], env = {} } = {}, configPath = CONFIG_PATH) {
  const id = String(name || '').trim();
  const cmd = String(command || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(id)) throw new Error('Name: use letters, numbers, - or _ (up to 40).');
  if (!cmd) throw new Error('Command is required.');
  const servers = loadServers(configPath);
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  if (!has(servers, original)) throw new Error('"' + original + '" no longer exists.');
  if (id !== original && has(servers, id)) throw new Error('"' + id + '" already exists.');
  const old = servers[original];
  const oldEnv = old.env || {};
  const nextEnv = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === '' && has(oldEnv, k) ? oldEnv[k] : v]));
  const entry = { ...old, command: cmd, args: args.map(String) };
  delete entry.env;
  if (Object.keys(nextEnv).length) entry.env = nextEnv;
  writeServers(Object.fromEntries(Object.entries(servers).map(([k, v]) => (k === original ? [id, entry] : [k, v]))), configPath);
}

// env values stay in the main process; the UI only needs the launch line.
function describeServers(configPath = CONFIG_PATH) {
  return Object.entries(loadServers(configPath)).map(([name, s]) => ({ name, launch: [s.command, ...(s.args || [])].join(' ') }));
}

module.exports = { CONFIG_PATH, PRESETS, loadServers, saveServer, getServer, updateServer, removeServer, describeServers, listServerTools, callServerTool };
