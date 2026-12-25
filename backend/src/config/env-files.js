import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BACKEND_DIR = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Single source of truth for which env files each server entrypoint reads.
 * Order matters: a LATER file overrides an earlier one, and variables already present in the
 * process environment override every file (same semantics as repeated `--env-file` flags).
 * Every file is OPTIONAL: configuration may come from the shell or platform instead.
 * Required VARIABLES are enforced by parseEnv(), which fails startup when any is missing.
 */
export const ENV_FILE_PROFILES = Object.freeze({
  development: Object.freeze([
    { path: '.env', label: 'backend/.env' },
    { path: '../.env', label: '.env (project root)' },
  ]),
  production: Object.freeze([
    { path: '.env.production', label: 'backend/.env.production' },
    { path: '.env', label: 'backend/.env' },
  ]),
});

export function describeEnvFiles(profile, { baseDir = BACKEND_DIR, exists = existsSync } = {}) {
  const files = ENV_FILE_PROFILES[profile].map(({ path, label }) => {
    const absolutePath = fileURLToPath(new URL(path, pathToDirUrl(baseDir)));
    return { label, absolutePath, present: exists(absolutePath) };
  });
  return Object.freeze({
    present: files.filter((file) => file.present),
    missing: files.filter((file) => !file.present),
  });
}

function pathToDirUrl(dir) {
  return pathToFileURL(/[\\/]$/.test(dir) ? dir : `${dir}/`);
}

/**
 * Load the profile's existing env files into process.env. Skipped when Node already received
 * `--env-file*` flags, so configuration is never loaded twice. A file that exists but cannot be
 * read throws instead of being ignored.
 */
export function loadEnvFiles(
  profile,
  { baseDir, execArgv = process.execArgv, load = (file) => process.loadEnvFile(file) } = {},
) {
  if (execArgv.some((arg) => arg.startsWith('--env-file'))) return;
  // process.loadEnvFile never overrides an existing variable, so load highest precedence first.
  for (const file of [...describeEnvFiles(profile, { baseDir }).present].reverse()) {
    load(file.absolutePath);
  }
}
