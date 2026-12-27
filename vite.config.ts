import { existsSync } from 'node:fs'
import { defineConfig } from 'vite'

const hasFont = existsSync(new URL('./public/fonts/MiSansVF.ttf', import.meta.url))

export default defineConfig({
  // Keep the optional font on the deployment host. A clean checkout uses installed fonts.
  plugins: [{
    name: 'optional-misans',
    enforce: 'pre',
    transform(code, id) {
      if (!hasFont && id.endsWith('/typography.css')) {
        return code.replace(/,\s*url\('\/fonts\/MiSansVF\.ttf'\) format\('truetype'\)/g, '')
      }
    },
    transformIndexHtml() {
      if (hasFont) return [{
        tag: 'link',
        attrs: { rel: 'preload', href: '/fonts/MiSansVF.ttf', as: 'font', type: 'font/ttf', crossorigin: true },
      }]
    },
  }],
  build: {
    rollupOptions: { output: { manualChunks: { motion: ['gsap'], pickers: ['react-aria-components'] } } },
  },
})
