/**
 * Zero-dependency MCP Stdio JSON-RPC 2.0 server core.
 * Compatible with @modelcontextprotocol/sdk StdioClientTransport and Antigravity.
 */

const SUPPORTED_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);

export function formatToolResult(value, isError = false) {
  if (
    value &&
    typeof value === 'object' &&
    Array.isArray(value.content) &&
    value.content.every((item) => item && typeof item.type === 'string')
  ) {
    return {
      content: value.content,
      ...(value.isError || isError ? { isError: true } : {}),
    };
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {}),
  };
}

export class McpStdioServer {
  /**
   * @param {{ name: string, version?: string }} info
   */
  constructor(info) {
    this.info = {
      name: String(info?.name || 'agy-mcp-server'),
      version: String(info?.version || '1.0.0'),
    };
    this.tools = new Map();
    this._buffer = Buffer.alloc(0);
    this._writeQueue = Promise.resolve();
    this._started = false;
  }

  /**
   * Register an MCP tool.
   * @param {{ name: string, description: string, inputSchema: object, handler: Function }} spec
   */
  registerTool(spec) {
    if (!spec?.name || !/^[A-Za-z0-9_-]{1,64}$/.test(spec.name)) {
      throw new Error(`Invalid MCP tool name: ${spec?.name}`);
    }
    this.tools.set(spec.name, {
      name: spec.name,
      description: String(spec.description || ''),
      inputSchema: spec.inputSchema || { type: 'object', properties: {} },
      handler: spec.handler,
    });
    return this;
  }

  _send(payload) {
    const line = JSON.stringify(payload) + '\n';
    this._writeQueue = this._writeQueue.then(
      () =>
        new Promise((resolve) => {
          if (process.stdout.write(line, 'utf8')) {
            resolve();
          } else {
            process.stdout.once('drain', resolve);
          }
        }),
    );
    return this._writeQueue;
  }

  _sendResult(id, result) {
    return this._send({ jsonrpc: '2.0', id, result });
  }

  _sendError(id, code, message, data) {
    const error = { code, message: String(message || 'Internal error') };
    if (data !== undefined) error.data = data;
    return this._send({ jsonrpc: '2.0', id, error });
  }

  async _handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined && msg.id !== null;
    const method = msg.method;

    // Notifications have no id; never reply to them.
    if (!hasId) {
      return;
    }

    const id = msg.id;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

    try {
      switch (method) {
        case 'initialize': {
          const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
          const protocolVersion = SUPPORTED_VERSIONS.has(requested) ? requested : '2024-11-05';
          await this._sendResult(id, {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: this.info,
          });
          return;
        }
        case 'ping': {
          await this._sendResult(id, {});
          return;
        }
        case 'tools/list': {
          const tools = Array.from(this.tools.values()).map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          }));
          await this._sendResult(id, { tools });
          return;
        }
        case 'tools/call': {
          const toolName = String(params.name || '');
          const tool = this.tools.get(toolName);
          if (!tool) {
            await this._sendError(id, -32602, `Tool not found: ${toolName}`);
            return;
          }
          const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
          try {
            const output = await tool.handler(args);
            await this._sendResult(id, formatToolResult(output, false));
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            await this._sendResult(id, formatToolResult({ error: message }, true));
          }
          return;
        }
        case 'resources/list': {
          await this._sendResult(id, { resources: [] });
          return;
        }
        case 'prompts/list': {
          await this._sendResult(id, { prompts: [] });
          return;
        }
        default: {
          await this._sendError(id, -32601, `Method not found: ${method}`);
        }
      }
    } catch (err) {
      await this._sendError(id, -32603, err instanceof Error ? err.message : String(err));
    }
  }

  _drainBuffer() {
    while (true) {
      const idx = this._buffer.indexOf(0x0a); // '\n'
      if (idx === -1) break;
      const line = this._buffer.toString('utf8', 0, idx).replace(/\r$/, '').trim();
      this._buffer = this._buffer.subarray(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        process.stderr.write(`[${this.info.name}] JSON parse error: ${err.message}\n`);
        continue;
      }
      void this._handleMessage(msg);
    }
  }

  start() {
    if (this._started) return;
    this._started = true;
    process.stdin.on('data', (chunk) => {
      try {
        this._buffer = Buffer.concat([this._buffer, chunk]);
        this._drainBuffer();
      } catch (err) {
        process.stderr.write(`[${this.info.name}] stdin error: ${err.message}\n`);
      }
    });
    process.stdin.on('error', (err) => {
      process.stderr.write(`[${this.info.name}] stdin stream error: ${err.message}\n`);
    });
    process.stdin.on('end', () => {
      void this._writeQueue.finally(() => process.exit(0));
    });
    process.stdin.resume();
  }
}
