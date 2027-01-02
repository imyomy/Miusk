import { defineConfig, type Plugin } from 'vite'
import { devtools } from '@tanstack/devtools-vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import Icons from 'unplugin-icons/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { miuskPwaPlugin } from './vite-pwa-plugin.ts'
import { THEME_INIT_SCRIPT } from './src/lib/theme-init.ts'

function themeInitPlugin(): Plugin {
  const marker = '<!-- miusk-theme-init -->'
  return {
    name: 'miusk-theme-init',
    transformIndexHtml(html) {
      if (!html.includes(marker)) {
        throw new Error('index.html is missing the miusk-theme-init marker')
      }
      return html.replace(marker, () => `<script>${THEME_INIT_SCRIPT}</script>`)
    },
  }
}

const config = defineConfig({
  define: {
    'import.meta.env.VITE_VERCEL_ANALYTICS': JSON.stringify(
      process.env.VERCEL === '1' ? '1' : '',
    ),
  },
  resolve: { tsconfigPaths: true },
  plugins: [
    devtools(),
    themeInitPlugin(),
    tailwindcss(),
    Icons({ compiler: 'jsx', jsx: 'react' }),
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routeTreeFileFooter: [],
    }),
    viteReact(),
    miuskPwaPlugin(),
  ],
})

export default config
