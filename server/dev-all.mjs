import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const bridge = spawn(process.execPath, [path.join(__dirname, 'serial-bridge.mjs')], {
  cwd: rootDir,
  stdio: 'inherit'
});

const vite = spawn('npm.cmd', ['run', 'dev'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: true
});

function shutdown() {
  bridge.kill();
  vite.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
