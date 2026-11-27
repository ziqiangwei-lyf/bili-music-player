import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    proxy: {
      '/__bili/video': {
        target: 'https://search.bilibili.com',
        changeOrigin: true,
        rewrite: path => path.slice('/__bili'.length),
      },
    },
  },
})
