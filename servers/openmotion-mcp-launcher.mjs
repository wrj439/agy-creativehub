import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpStdioServer } from '../core/mcp-stdio.mjs';
import { resolveOpenMotionConfig } from '../core/openmotion-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');

const cfg = resolveOpenMotionConfig();
const hasRuntime = cfg.rootExists && cfg.mcpExists && fs.existsSync(path.join(cfg.rootDir, 'node_modules'));

if (hasRuntime) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const env = {
    ...process.env,
    MOTION_DATA_DIR: cfg.dataDir,
    PORT: String(cfg.port || 4173),
    ...(cfg.ffmpegExists ? { FFMPEG_PATH: cfg.ffmpegPath, HYPERFRAMES_FFMPEG_PATH: cfg.ffmpegPath } : {}),
    ...(cfg.ffprobeExists ? { FFPROBE_PATH: cfg.ffprobePath, HYPERFRAMES_FFPROBE_PATH: cfg.ffprobePath } : {}),
  };
  const child = spawn(process.execPath, ['--experimental-strip-types', cfg.mcpEntry], {
    cwd: cfg.rootDir,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  child.on('exit', (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code ?? 0);
  });
  child.on('error', (err) => {
    process.stderr.write(`[openmotion-mcp-launcher] failed to start OpenMotion: ${err.message}\n`);
    process.exit(1);
  });
} else {
  // Graceful fallback MCP server so plugin startup stays healthy before OpenMotion is installed.
  const server = new McpStdioServer({ name: 'agy-art-studio-openmotion', version: '1.4.0' });
  server.registerTool({
    name: 'openmotion_setup_status',
    description:
      'Check whether optional external OpenMotion runtime is installed and print installation instructions.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ({
      installed: false,
      rootDir: cfg.rootDir,
      rootExists: cfg.rootExists,
      mcpExists: cfg.mcpExists,
      hint:
        `OpenMotion runtime is optional and not yet installed. Clone https://github.com/nexu-io/openmotion.git into ` +
        `${path.join(PLUGIN_ROOT, 'vendor', 'openmotion')} (or ~/openmotion) and run npm install, or run scripts/install-deps.ps1.`,
      defaultHomeDir: path.join(os.homedir(), 'openmotion'),
    }),
  });
  server.start();
}
