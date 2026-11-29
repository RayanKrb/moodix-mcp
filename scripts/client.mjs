/**
 * A small MCP client over stdio, for the tests and the smoke script: it starts the server, sends one
 * JSON-RPC request at a time and waits for its answer.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export async function connect({ env = {}, onProgress } = {}) {
  const child = spawn(process.execPath, [join(here, '..', 'server.mjs')], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const waiting = new Map(),
    logs = [];
  let next = 1;
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    if (message.method === 'notifications/progress') return onProgress?.(message.params);
    const done = waiting.get(message.id);
    if (done) {
      waiting.delete(message.id);
      done(message);
    }
  });
  child.stderr.on('data', chunk => logs.push(String(chunk)));
  const request = (method, params, { progress = false } = {}) =>
    new Promise(resolve => {
      const id = next++;
      waiting.set(id, resolve);
      const withToken = progress ? { ...params, _meta: { progressToken: `p${id}` } } : params;
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(withToken ? { params: withToken } : {}) }) + '\n');
    });
  const init = await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'moodix-mcp-test', version: '1' },
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  return {
    init: init.result,
    request,
    /** A tool call: its result ({ content, isError }). */
    call: async (name, args = {}, options) => (await request('tools/call', { name, arguments: args }, options)).result,
    text: result => (result?.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('\n'),
    logs,
    close: () =>
      new Promise(resolve => {
        child.once('exit', resolve);
        child.stdin.end();
        setTimeout(() => child.kill(), 3000).unref();
      }),
  };
}
