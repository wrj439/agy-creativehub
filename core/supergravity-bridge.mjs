import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ALLOWED_TOOLS = new Set([
  'supergravity_status',
  'supergravity_inspect_ui',
  'flow_generate_video',
  'flow_generate_image',
  'flowmusic_generate',
  'flow_download_latest',
  'whisk_generate_image',
  'whisk_animate',
  'gemini_deep_research',
  'notebooklm_status',
  'notebooklm_list',
  'notebooklm_create',
  'notebooklm_add_source',
  'notebooklm_query',
  'notebooklm_research_start',
  'notebooklm_studio_status',
  'notebooklm_download',
  'colab_disconnect_all',
]);

const SUBMIT_GATED_TOOLS = new Set([
  'flow_generate_video',
  'flow_generate_image',
  'flowmusic_generate',
  'whisk_generate_image',
  'whisk_animate',
  'gemini_deep_research',
]);

function resolveBin(name) {
  const localBin = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? `${name}.exe` : name);
  if (fs.existsSync(localBin)) return localBin;
  return name;
}

function tryParseJson(str) {
  const s = String(str || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function detectAuthRequired(text, parsed) {
  const hay = `${text || ''} ${parsed ? JSON.stringify(parsed) : ''}`;
  return /auth_required|onboarding_required|captcha_blocked/i.test(hay);
}

/**
 * Call a whitelisted Supergravity MCP tool over stdio JSON-RPC.
 * Enforces dry-run (submit=false) unless submit===true && confirm==='SUBMIT'.
 */
export async function callTool(name, args = {}, opts = {}) {
  const toolName = String(name || '').trim();
  if (!ALLOWED_TOOLS.has(toolName)) {
    throw new Error(`Tool not in whitelist: ${toolName || '(empty)'}`);
  }

  const safeArgs = Object.assign({}, args && typeof args === 'object' ? args : {});
  if (SUBMIT_GATED_TOOLS.has(toolName)) {
    const confirmed = opts.submit === true && opts.confirm === 'SUBMIT';
    safeArgs.submit = confirmed;
  } else if ('submit' in safeArgs) {
    safeArgs.submit = opts.submit === true && opts.confirm === 'SUBMIT';
  }

  const timeoutSec = Number(safeArgs.timeout_seconds);
  const timeoutMs = (Number.isFinite(timeoutSec) && timeoutSec > 0 ? timeoutSec + 60 : 600) * 1000;

  const bin = resolveBin('supergravity-mcp');
  return new Promise((resolve, reject) => {
    let settled = false;
    let buffer = '';
    let stderrBuf = '';
    let callSent = false;

    const child = spawn(bin, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const cleanup = () => {
      clearTimeout(timer);
      try {
        if (!child.killed) child.kill();
      } catch {
        // ignore kill errors
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };

    const timer = setTimeout(() => {
      fail(new Error(`Supergravity MCP timeout after ${Math.round(timeoutMs / 1000)}s (tool=${toolName})`));
    }, timeoutMs);

    const sendMsg = (obj) => {
      child.stdin.write(`${JSON.stringify(obj)}\n`);
    };

    child.on('error', (err) => {
      fail(new Error(`Failed to spawn ${bin}: ${err.message}`));
    });

    child.stderr.on('data', (chunk) => {
      if (stderrBuf.length < 16384) stderrBuf += chunk.toString('utf8');
    });

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1 && !callSent) {
          if (msg.error) {
            fail(new Error(`MCP initialize error: ${msg.error.message || JSON.stringify(msg.error)}`));
            return;
          }
          callSent = true;
          sendMsg({ jsonrpc: '2.0', method: 'notifications/initialized' });
          sendMsg({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: toolName, arguments: safeArgs },
          });
        } else if (msg.id === 2) {
          if (msg.error) {
            fail(new Error(msg.error.message || JSON.stringify(msg.error)));
            return;
          }
          const rpcResult = msg.result || {};
          const isError = Boolean(rpcResult.isError);
          const content = Array.isArray(rpcResult.content) ? rpcResult.content : [];
          const texts = content
            .filter((c) => c && typeof c.text === 'string')
            .map((c) => c.text);
          const parsedItems = texts.map(tryParseJson).filter((x) => x !== null);
          const parsed = parsedItems.length === 1 ? parsedItems[0] : (parsedItems.length > 1 ? parsedItems : null);
          const text = texts.join('\n');

          if (detectAuthRequired(text, parsed)) {
            finish({
              ok: false,
              isError: true,
              authRequired: true,
              hint: '请在终端手动运行 supergravity login',
              result: parsed ?? rpcResult,
              text,
            });
            return;
          }

          finish({
            ok: !isError,
            isError,
            result: parsed ?? rpcResult,
            text,
          });
          return;
        }
      }
    });

    child.on('exit', (code, signal) => {
      if (!settled) {
        fail(
          new Error(
            `supergravity-mcp exited early (code=${code}, signal=${signal})${stderrBuf ? `: ${stderrBuf.trim().slice(0, 600)}` : ''}`,
          ),
        );
      }
    });

    sendMsg({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'agy-art-studio', version: '1.3.0' },
      },
    });
  });
}

/**
 * Execute whitelisted CLI maintenance action ('doctor' only). Login must be run manually by user.
 */
export function cliAction(kind) {
  if (kind !== 'doctor') {
    return Promise.reject(new Error(`Unsupported CLI action: ${kind}. Login must be run manually in terminal.`));
  }
  const bin = resolveBin('supergravity');
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      ['doctor'],
      { timeout: 120000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err && !stdout && !stderr) {
          reject(new Error(`supergravity doctor failed: ${err.message}`));
          return;
        }
        resolve({
          ok: !err,
          exitCode: err ? (err.code ?? 1) : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
        });
      },
    );
  });
}
