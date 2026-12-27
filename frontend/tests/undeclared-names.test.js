import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { parseAst } from 'rollup/parseAst';

const src = new URL('../src/', import.meta.url);
const BROWSER = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'IntersectionObserver', 'ResizeObserver', 'HTMLElement', '__LEARNLOOP_MOCK_API__', 'requestAnimationFrame', 'cancelAnimationFrame', 'undefined', 'arguments']);

function namesIn(pattern, found) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') found.add(pattern.name);
  else if (pattern.type === 'ObjectPattern') pattern.properties.forEach((property) => namesIn(property.value ?? property.argument, found));
  else if (pattern.type === 'ArrayPattern') pattern.elements.forEach((element) => namesIn(element, found));
  else if (pattern.type === 'AssignmentPattern') namesIn(pattern.left, found);
  else if (pattern.type === 'RestElement') namesIn(pattern.argument, found);
}

function declaredIn(statements, found = new Set()) {
  for (const statement of statements) {
    const node = statement?.declaration ?? statement;
    if (node?.type === 'VariableDeclaration') node.declarations.forEach((declaration) => namesIn(declaration.id, found));
    else if (/^(?:Function|Class)Declaration$/u.test(node?.type)) namesIn(node.id, found);
    else if (node?.type === 'ImportDeclaration') node.specifiers.forEach((specifier) => found.add(specifier.local.name));
  }
  return found;
}

export function undeclaredNames(code) {
  const missing = new Set();
  const visit = (node, scopes) => {
    if (Array.isArray(node)) { node.forEach((child) => visit(child, scopes)); return; }
    if (!node || typeof node.type !== 'string') return;
    let inner = scopes;
    if (/Function/u.test(node.type)) {
      const own = new Set();
      node.params.forEach((parameter) => namesIn(parameter, own));
      namesIn(node.id, own);
      inner = [...scopes, own];
    } else if (node.type === 'Program' || node.type === 'BlockStatement') inner = [...scopes, declaredIn(node.body)];
    else if (node.type === 'SwitchStatement') inner = [...scopes, declaredIn(node.cases.flatMap((entry) => entry.consequent))];
    else if (/^For/u.test(node.type)) inner = [...scopes, declaredIn([node.init, node.left])];
    else if (node.type === 'CatchClause') { const own = new Set(); namesIn(node.param, own); inner = [...scopes, own]; }
    else if (node.type === 'Identifier') {
      if (!scopes.some((scope) => scope.has(node.name)) && !BROWSER.has(node.name) && !(node.name in globalThis)) missing.add(node.name);
      return;
    }
    if (/^(?:Import|ExportAll)/u.test(node.type) && node.type !== 'ImportExpression') return;
    for (const [key, child] of Object.entries(node)) {
      if (!child || typeof child !== 'object') continue;
      if ((key === 'property' || key === 'key') && !node.computed) continue;
      if (node.type === 'ExportSpecifier' || ['LabeledStatement', 'BreakStatement', 'ContinueStatement', 'MetaProperty'].includes(node.type) && key !== 'body') continue;
      visit(child, inner);
    }
  };
  visit(parseAst(code), []);
  return [...missing];
}

test('the check sees a name that belongs to another function', () => {
  assert.deepEqual(undeclaredNames('const a = () => { const org = 1; return org; }; const b = ({ c: [d], ...e }) => { for (const f of d) { g(f, e, org); } };'), ['g', 'org']);
});

// A leftover name builds without a warning and only fails when somebody opens that page.
test('no file uses a name that is not declared or imported', () => {
  const wrong = [];
  for (const name of fs.readdirSync(src, { recursive: true }).map((file) => file.replaceAll('\\', '/')).filter((file) => /\.jsx?$/u.test(file))) {
    const { code } = transformSync(fs.readFileSync(new URL(name, src), 'utf8'), { loader: 'jsx', jsx: 'automatic', charset: 'utf8' });
    wrong.push(...undeclaredNames(code).map((missing) => `${name}: ${missing}`));
  }
  assert.deepEqual(wrong, []);
});
