import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type PluginOption } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { themeInitScript } from '@cqu-moe/theme'

export default defineConfig(async () => {
  const plugins: PluginOption[] = [
    react(),
    tailwindcss(),
    {
      name: 'theme-init',
      transformIndexHtml: () => [
        { tag: 'script', children: themeInitScript, injectTo: 'head-prepend' },
      ],
    },
    {
      name: 'start-session-read',
      apply: 'build',
      transformIndexHtml(_, { bundle }) {
        // Also imported by main. Executing this small module early overlaps
        // network latency with downloading React and the design system.
        const startup = Object.values(bundle ?? {}).find(chunk =>
          chunk.type === 'chunk' && chunk.name === 'startup')
        if (!startup) return
        return [{
          tag: 'script',
          attrs: { type: 'module', async: true, crossorigin: true, src: '/' + startup.fileName },
          injectTo: 'head',
        }]
      },
    },
  ]

  if (process.env.ANALYZE === 'true') {
    const { visualizer } = await import('rollup-plugin-visualizer')
    plugins.push(visualizer({ open: true, filename: 'dist/stats.html' }))
  }

  return {
    plugins,
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    base: '/',
    build: {
      sourcemap: false,
      outDir: 'dist',
      assetsDir: 'assets',
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'startup', test: /\/src\/startup\.ts$/ },
              { name: 'react', test: /\/node_modules\/(react|react-dom|scheduler)\// },
            ],
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api/': {
          target: 'http://127.0.0.1:8787',
          changeOrigin: true,
        },
      },
    },
  }
})
