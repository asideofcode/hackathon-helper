import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('mcp-excalidraw-server/package.json'));

// Spawned scripts run under Electron's binary in Node mode so we don't depend on a system Node.
const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };

async function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Canvas server did not start at ${url}`);
}

export async function startCanvas({ port }) {
  const localUrl = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [path.join(pkgDir, 'dist/server.js')], {
    env: { ...nodeEnv, HOST: '0.0.0.0', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => process.stdout.write(`[canvas] ${d}`));
  proc.stderr.on('data', (d) => process.stderr.write(`[canvas] ${d}`));
  await waitForHttp(localUrl);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(pkgDir, 'dist/index.js')],
    env: { ...nodeEnv, EXPRESS_SERVER_URL: localUrl, EXCALIDRAW_NO_AUTOSTART: '1' },
    stderr: 'pipe',
  });
  const mcp = new Client({ name: 'hackathon-helper', version: '0.1.0' });
  await mcp.connect(transport);
  const { tools } = await mcp.listTools();

  return {
    mcp,
    tools,
    async stop() {
      await mcp.close().catch(() => {});
      proc.kill();
    },
  };
}
