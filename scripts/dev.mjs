// Root `npm run dev`: start the Backend and the Frontend dev servers together. Ctrl+C stops both.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = (path) => fileURLToPath(new URL(path, import.meta.url));
const servers = [
  { cwd: dir('../backend/'), args: ['src/cli/dev.js'] },
  { cwd: dir('../frontend/'), args: ['node_modules/vite/bin/vite.js', '--configLoader', 'runner', '--mode', 'backend'] },
];

const children = servers.map(({ cwd, args }) => spawn(process.execPath, args, { cwd, stdio: 'inherit' }));
let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null) child.kill();
};
for (const child of children) {
  child.on('exit', (code) => stop(code ?? 0));
  child.on('error', (error) => {
    console.error(`Could not start a dev server: ${error.message}`);
    stop(1);
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));
