import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BACKEND_DIR = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Single source of truth for which env files each server entrypoint reads.
 * LearnLoop consolidates local configuration into the repository-root `.env` file,
 * resolved relative to backend/ so loading never depends on process.cwd().
 * Variables already present in process.env always win over file entries.
 * Every file is OPTIONAL: CI/staging/production may inject variables directly.
 * Required VARIABLES are enforced by parseEnv(), which fails startup when any is missing.
 */
export const ENV_FILE_PROFILES = Object.freeze({
  development: Object.freeze([
    { path: '../.env', label: '.env (project root)' },
  ]),
  production: Object.freeze([
    { path: '../.env', label: '.env (project root)' },
  ]),
});

export function describeEnvFiles(profile, { baseDir = BACKEND_DIR, exists = existsSync } = {}) {
  const entries = ENV_FILE_PROFILES[profile] ?? ENV_FILE_PROFILES.development;
  const files = entries.map(({ path, label }) => {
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
 * Load the profile's existing env file into process.env. Skipped when Node already received
 * `--env-file*` flags, so configuration is never loaded twice.
 */
export function loadEnvFiles(
  profile,
  { baseDir, execArgv = process.execArgv, load = (file) => process.loadEnvFile(file) } = {},
) {
  if (execArgv.some((arg) => arg.startsWith('--env-file'))) return;
  for (const file of [...describeEnvFiles(profile, { baseDir }).present].reverse()) {
    load(file.absolutePath);
  }
}
