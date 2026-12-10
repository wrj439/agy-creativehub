import fs from 'node:fs';
import { spawn } from 'node:child_process';

const DEFAULT_PYTHON_CANDIDATES = [
  process.env.AGY_PYTHON,
  'C:\\Python314\\python.exe',
  'python',
].filter(Boolean);

/**
 * Resolve the global Python executable (prefer C:\Python314\python.exe over broken venv DLLs).
 */
export function resolvePythonExe() {
  for (const candidate of DEFAULT_PYTHON_CANDIDATES) {
    if (candidate.includes('\\') || candidate.includes('/')) {
      if (fs.existsSync(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  return 'python';
}

/**
 * Execute a Python worker script passing JSON via stdin and reading JSON from stdout.
 * @param {string} scriptPath
 * @param {object} payload
 * @param {{ timeoutMs?: number, pythonExe?: string }} [options]
 */
export function runPythonJson(scriptPath, payload, options = {}) {
  const pythonExe = options.pythonExe || resolvePythonExe();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 60000;

  return new Promise((resolve, reject) => {
    const child = spawn(pythonExe, ['-X', 'utf8', scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {}
      reject(new Error(`Python worker timed out after ${timeoutMs}ms: ${scriptPath}`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const trimmed = stdout.trim();
      let parsed = null;
      if (trimmed) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          const lastLine = trimmed.split(/\r?\n/).pop();
          try {
            parsed = JSON.parse(lastLine);
          } catch {}
        }
      }
      if (code !== 0) {
        const msg = parsed?.error || stderr.trim() || trimmed || `Python exited with code ${code}`;
        const err = new Error(msg);
        err.code = code;
        err.details = parsed;
        reject(err);
        return;
      }
      if (!parsed) {
        reject(new Error(`Invalid JSON from Python worker: ${trimmed.slice(0, 300)}`));
        return;
      }
      if (parsed.ok === false) {
        const err = new Error(parsed.error || 'Python worker reported failure');
        err.details = parsed;
        reject(err);
        return;
      }
      resolve(parsed);
    });

    try {
      child.stdin.end(JSON.stringify(payload ?? {}), 'utf8');
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    }
  });
}
