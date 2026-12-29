// Reports which Vietnamese source messages still lack an English translation.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import { parseAst } from 'rollup/parseAst';
import { EN } from '../src/i18n/messages.en.js';

const root = fileURLToPath(new URL('../src', import.meta.url));
const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/iu;
const SKIPPED = /mock-adapter\.js$|(messages|content)\.en\.js$|content\.vi\.js$/u;
// Shown in both languages on purpose.
const BILINGUAL = 'Language / Ngôn ngữ';

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));

export function vietnameseMessages(file) {
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'jsx', jsx: 'automatic', charset: 'utf8' });
  const found = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    const value = node.type === 'Literal' ? node.value : node.type === 'TemplateElement' ? node.value.cooked : null;
    if (typeof value === 'string' && VIETNAMESE.test(value)) found.add(value.trim());
    Object.values(node).forEach(visit);
  };
  visit(parseAst(code));
  return [...found];
}

/** First arguments of every t() call, including messages written without diacritics. */
export function translationKeys(file) {
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'jsx', jsx: 'automatic', charset: 'utf8' });
  const found = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.type === 'CallExpression' && node.callee.name === 't' && node.arguments[0]?.type === 'Literal') found.add(node.arguments[0].value);
    Object.values(node).forEach(visit);
  };
  visit(parseAst(code));
  return [...found];
}

export const sourceFiles = () => walk(root).filter((file) => /\.jsx?$/u.test(file) && !SKIPPED.test(file));

export function coverage() {
  const wrapped = new Set([BILINGUAL, ...Object.keys(EN).map((key) => key.trim())]);
  const all = new Set(sourceFiles().flatMap((file) => [...translationKeys(file), ...vietnameseMessages(file).filter((message) => !wrapped.has(message))]));
  const missing = [...all].filter((message) => !EN[message]);
  return { total: all.size, translated: all.size - missing.length, missing };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = coverage();
  console.log(`English coverage: ${result.translated}/${result.total} messages`);
  if (process.argv.includes('--list')) console.log(result.missing.join('\n'));
}
