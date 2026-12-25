import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { build, defineConfig, type Plugin } from 'vite';
import { config } from './config.ts';

/** Added to the built page only: the dev server needs inline scripts and a socket. */
function contentSecurityPolicy(): Plugin {
  const connect = ['https://login.microsoftonline.com', 'https://graph.microsoft.com'];
  if (config.uploadSessionHost) connect.push(`https://${config.uploadSessionHost}`);
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob:",
    "manifest-src 'self'",
    "worker-src 'self'",
    `connect-src ${connect.join(' ')}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  };
}

/** Builds src/sw.ts to dist/sw.js once the list of app files is known. */
function serviceWorker(): Plugin {
  let outDir = '';
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(resolved) {
      outDir = join(resolved.root, resolved.build.outDir);
    },
    async closeBundle() {
      const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
      const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => relative(outDir, join(entry.parentPath, entry.name)).split(sep).join('/'))
        .filter((file) => file !== 'sw.js')
        .sort();
      const version = createHash('sha256');
      for (const file of files) version.update(file).update(await readFile(join(outDir, file)));
      await build({
        configFile: false,
        publicDir: false,
        logLevel: 'warn',
        define: {
          __SHELL_FILES__: JSON.stringify(files.filter((file) => file !== 'index.html')),
          __SHELL_VERSION__: JSON.stringify(version.digest('hex').slice(0, 12)),
        },
        build: {
          outDir,
          emptyOutDir: false,
          rolldownOptions: {
            input: 'src/sw.ts',
            output: { format: 'iife', entryFileNames: 'sw.js' },
          },
        },
      });
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  // The dev server runs at the root, to match the localhost redirect URI.
  base: command === 'build' || isPreview ? config.basePath : '/',
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, modulePreload: { polyfill: false } },
  plugins: [contentSecurityPolicy(), serviceWorker()],
}));
