import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import RenderErrorBoundary from '../src/components/RenderErrorBoundary.js';

test('error boundary returns its children while the subtree is healthy', () => {
  const child = { type: 'screen' };
  const boundary = new RenderErrorBoundary({ children: child });

  assert.equal(boundary.render(), child);
});

test('render failure produces an accessible fallback with a real reload action', () => {
  const boundary = new RenderErrorBoundary({ region: 'màn hình xác thực' });
  boundary.state = RenderErrorBoundary.getDerivedStateFromError(new Error('render failure'));
  assert.deepEqual(boundary.state, { hasError: true });
  const fallback = boundary.render();
  const [heading, message, reloadButton] = fallback.props.children;

  assert.equal(fallback.type, 'section');
  assert.equal(fallback.props.role, 'alert');
  assert.equal(fallback.props['aria-label'], 'Lỗi hiển thị LearnLoop');
  assert.equal(heading.props.children, 'Không thể hiển thị khu vực này');
  assert.match(message.props.children, /Không thể tải màn hình xác thực/);
  assert.equal(typeof reloadButton.props.onClick, 'function');

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let reloadCount = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { reload: () => { reloadCount += 1; } } },
  });
  try {
    reloadButton.props.onClick();
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
  assert.equal(reloadCount, 1);
});

test('HTML keeps an accessible startup message before the module entry loads', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

  assert.match(html, /<div id="root">\s*<main[\s\S]*?role="status"[\s\S]*?aria-live="polite"/);
  assert.match(html, /Nếu thông báo này vẫn hiển thị, giao diện chưa thể khởi động/);
  assert.ok(html.indexOf('giao diện chưa thể khởi động') < html.indexOf('/src/main.jsx'));
});

test('error boundary logging omits the exception message and retains safe diagnostics', () => {
  const boundary = new RenderErrorBoundary({});
  const previousError = console.error;
  let logged;
  console.error = (...args) => { logged = args; };

  try {
    boundary.componentDidCatch(new TypeError('sensitive response text'), { componentStack: '\n in LoginPage' });
  } finally {
    console.error = previousError;
  }

  assert.equal(logged[0], '[LearnLoop] UI render failure');
  assert.deepEqual(logged[1], { errorName: 'TypeError', componentStack: '\n in LoginPage' });
  assert.equal(JSON.stringify(logged).includes('sensitive response text'), false);
});

test('opening another page clears the failure of the previous one', () => {
  const boundary = new RenderErrorBoundary({ resetKey: '/b' });
  boundary.state = { hasError: true };
  boundary.setState = (next) => { boundary.state = next; };
  boundary.componentDidUpdate({ resetKey: '/b' });
  assert.equal(boundary.state.hasError, true);
  boundary.componentDidUpdate({ resetKey: '/a' });
  assert.equal(boundary.state.hasError, false);
});
