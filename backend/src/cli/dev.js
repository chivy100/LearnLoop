import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describeEnvFiles } from '../config/env-files.js';

/**
 * `npm run dev`: start `node --watch` with --env-file flags for the env files that exist.
 * Passing only existing files avoids Node's "not found" warning (printed once by the watcher and
 * once by the server process), while --watch still restarts on changes to source AND env files.
 * A newly created env file is picked up after restarting `npm run dev`.
 */
const envFlags = describeEnvFiles('development').present.map((file) => `--env-file=${file.absolutePath}`);

const child = spawn(
  process.execPath,
  ['--watch', ...envFlags, 'src/server.js', ...process.argv.slice(2)],
  { cwd: fileURLToPath(new URL('../../', import.meta.url)), stdio: 'inherit' },
);

// The child owns shutdown. On Windows, Ctrl+C already reaches it through the shared console and
// child.kill() would terminate it without cleanup, so signals are only forwarded elsewhere.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (process.platform !== 'win32') child.kill(signal);
  });
}

child.on('error', (error) => {
  process.stderr.write(`[LearnLoop Backend] Could not start the dev server: ${error.message}\n`);
  process.exitCode = 1;
});
child.on('exit', (code) => process.exit(code ?? 0));
