import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';

// The app is imported after the language is known; preload it so that step costs no extra round trip.
const preloadApp = () => ({
  name: 'learnloop-preload-app',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      if (!bundle) return undefined;
      const app = Object.values(bundle).find((item) => item.type === 'chunk' && item.facadeModuleId?.endsWith('/src/bootstrap.jsx'));
      if (!app) return undefined;
      const files = new Set();
      const add = (name) => {
        if (files.has(name) || html.includes(name)) return;
        files.add(name);
        bundle[name]?.imports?.forEach(add);
      };
      add(app.fileName);
      return [...files].map((name) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${name}` }, injectTo: 'head' }));
    },
  },
});

export default defineConfig(({ command, mode }) => {
  const rootDir = fileURLToPath(new URL('.', import.meta.url));
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const env = loadEnv(mode, repoRoot, 'LEARNLOOP_');
  const proxyTarget = process.env.LEARNLOOP_API_PROXY_TARGET || env.LEARNLOOP_API_PROXY_TARGET || 'http://127.0.0.1:3000';
  return {
    root: rootDir,
    envDir: repoRoot,
    appType: 'spa',
    plugins: [preloadApp()],
    // Merge the many tiny icon and component chunks so a page needs fewer requests.
    build: { rollupOptions: { output: { experimentalMinChunkSize: 6 * 1024 } } },
    esbuild: { jsx: 'automatic' },
    define: {
      __LEARNLOOP_MOCK_API__: JSON.stringify(command === 'serve' && mode === 'mock'),
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      host: '127.0.0.1',
      strictPort: true,
      fs: {
        strict: true,
        allow: [rootDir],
      },
      proxy:
        command === 'serve' && mode !== 'mock'
          ? {
              '/api': {
                target: proxyTarget,
                changeOrigin: false,
              },
            }
          : undefined,
    },
  };
});
