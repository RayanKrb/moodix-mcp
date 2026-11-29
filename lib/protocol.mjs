/**
 * The Model Context Protocol over stdio, without any dependency: one JSON-RPC 2.0 message a line on
 * stdin and stdout (https://modelcontextprotocol.io/specification). Logs go to stderr only, since
 * stdout belongs to the protocol.
 *
 * A tool is { name, title, description, inputSchema, annotations, handler(args, context) }. The handler
 * returns a string, or { content, structuredContent, isError }; what it throws comes back to the client
 * as a tool error (isError), never as a protocol error, so the model can read it and react.
 */
import { createInterface } from 'node:readline';

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export class McpServer {
  #tools = new Map();
  #running = new Map();
  #output;
  #log;

  constructor({ name, version, instructions = '', tools = [], input = process.stdin, output = process.stdout, log } = {}) {
    this.info = { name, version };
    this.instructions = instructions;
    this.input = input;
    this.#output = output;
    this.#log = log ?? (message => process.stderr.write(`[moodix-mcp] ${message}\n`));
    for (const tool of tools) this.#tools.set(tool.name, tool);
  }

  start() {
    const lines = createInterface({ input: this.input, crlfDelay: Infinity });
    lines.on('line', line => {
      if (!line.trim()) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        this.#send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        return;
      }
      // Each message on its own: a long tool call must not hold a ping or a cancellation behind it.
      for (const one of Array.isArray(message) ? message : [message])
        void this.#handle(one).catch(error => this.#log(`erreur interne : ${error.stack || error}`));
    });
    lines.on('close', () => {
      for (const controller of this.#running.values()) controller.abort();
      this.onClose?.();
    });
    return this;
  }

  notify(method, params) {
    this.#send({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
  }

  log(message) {
    this.#log(message);
  }

  #send(message) {
    this.#output.write(JSON.stringify(message) + '\n');
  }

  #reply(id, result) {
    this.#send({ jsonrpc: '2.0', id, result });
  }

  #fail(id, code, message) {
    this.#send({ jsonrpc: '2.0', id, error: { code, message } });
  }

  async #handle(message) {
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      // A response to a request of ours (none are sent) or something that is no message.
      if (message && message.id !== undefined && message.method === undefined) return;
      return this.#fail(message?.id ?? null, -32600, 'Invalid Request');
    }
    const { id, method, params = {} } = message;
    const isRequest = id !== undefined && id !== null;
    switch (method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        return this.#reply(id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false }, logging: {} },
          serverInfo: { ...this.info, title: 'Moodix' },
          ...(this.instructions ? { instructions: this.instructions } : {}),
        });
      }
      case 'notifications/initialized':
      case 'notifications/roots/list_changed':
        return;
      case 'notifications/cancelled': {
        this.#running.get(params.requestId)?.abort();
        return;
      }
      case 'ping':
        return this.#reply(id, {});
      case 'logging/setLevel':
        return this.#reply(id, {});
      case 'tools/list':
        return this.#reply(id, {
          tools: [...this.#tools.values()].map(({ name, title, description, inputSchema, annotations }) => ({
            name,
            ...(title ? { title } : {}),
            description,
            inputSchema,
            ...(annotations ? { annotations } : {}),
          })),
        });
      case 'tools/call':
        return this.#call(id, params);
      case 'resources/list':
        return this.#reply(id, { resources: [] });
      case 'prompts/list':
        return this.#reply(id, { prompts: [] });
      default:
        if (isRequest) return this.#fail(id, -32601, `Method not found: ${method}`);
    }
  }

  async #call(id, params) {
    const tool = this.#tools.get(params?.name);
    if (!tool) return this.#fail(id, -32602, `Outil inconnu : ${params?.name}`);
    const controller = new AbortController();
    this.#running.set(id, controller);
    const token = params?._meta?.progressToken;
    let step = 0;
    const context = {
      signal: controller.signal,
      // Progress the client asked for (a token): a number that only grows, as the protocol wants.
      progress: (fraction, message) => {
        if (token === undefined) return;
        step = Math.max(step + 1e-6, Number.isFinite(fraction) ? fraction * 100 : step);
        this.notify('notifications/progress', {
          progressToken: token,
          progress: Math.round(step * 1000) / 1000,
          total: 100,
          ...(message ? { message } : {}),
        });
      },
      log: message => this.#log(message),
    };
    try {
      const result = await tool.handler(params.arguments ?? {}, context);
      if (controller.signal.aborted) return;
      this.#reply(id, asResult(result));
    } catch (error) {
      if (controller.signal.aborted) return;
      this.#reply(id, { content: [{ type: 'text', text: String(error?.message || error) }], isError: true });
    } finally {
      this.#running.delete(id);
    }
  }
}

function asResult(result) {
  if (typeof result === 'string') return { content: [{ type: 'text', text: result }] };
  if (result && Array.isArray(result.content)) return result;
  return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
}
