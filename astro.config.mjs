// astro.config.mjs
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import node from '@astrojs/node';
import tailwind from '@astrojs/tailwind';
import mermaid from 'astro-mermaid';

export default defineConfig({
  site: 'https://hutba.org',
    security: {
    allowedDomains: [
      { hostname: 'hutba.org', protocol: 'https' }
    ]
  },
  integrations: [
    // Диаграммы Mermaid: ```mermaid в .md-уроках обрабатывает сама интеграция,
    // а в теории уроков (raw Markdown → marked) — src/utils/mermaid.ts.
    // autoTheme переключает тему диаграмм по data-theme на <html>.
    mermaid({
      autoTheme: true,
      enableLog: false,
      mermaidConfig: {
        startOnLoad: false,
        securityLevel: 'strict',
        // 18px вместо дефолтных 16px — как основной текст теории.
        themeVariables: { fontSize: '18px' },
        // Натуральный размер вместо width="100%": иначе браузер ужимает всю
        // схему под ширину колонки и текст становится нечитаемым.
        flowchart: { useMaxWidth: false },
      },
    }),
    // Base.astro уже подключает tailwind.css со всеми тремя слоями.
    tailwind({ applyBaseStyles: false }),
    // mdx(),
    react(),
  ],
  server: {
    host: '0.0.0.0',
    port: 4321
  },
  vite: {
    plugins: [{
      name: 'hutba:dev-json',
      apply: 'serve',
      // Use Vite's lightweight SSR path for the large library data files.
      config: () => ({ json: { stringify: true, namedExports: false } }),
    }],
    server: {
      fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/.data/**', '**/admin.json'] },
    },
    // Сборка и локальный сервер не должны перезаписывать кэш друг друга:
    // иначе страницы запрашивают устаревшие зависимости и получают 504.
    cacheDir: process.argv.includes('build')
      ? 'node_modules/.vite-build'
      : 'node_modules/.vite-dev',
    resolve: {
      alias: {
        '@': new URL('./src', import.meta.url).pathname,
      },
    },
  },
  output: 'static',
  adapter: node({ mode: 'standalone' }),
});
