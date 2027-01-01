const esbuild = require('esbuild');

const common = { bundle: true, sourcemap: true, logLevel: 'info' };

Promise.all([
  esbuild.build({ ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', platform: 'node', format: 'cjs', external: ['vscode'] }),
  esbuild.build({ ...common, entryPoints: ['src/webview/components/main.ts'], outfile: 'dist/webview.js', platform: 'browser', format: 'iife' }),
  esbuild.build({ ...common, entryPoints: ['src/webview/styles/main.css'], outfile: 'dist/webview.css' }),
]).catch(() => process.exit(1));
