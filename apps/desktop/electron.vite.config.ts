import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    // Workspace packages are TypeScript source; bundle them instead of requiring them
    // at runtime. `server` is wired into main in later tasks.
    plugins: [externalizeDepsPlugin({ exclude: ['@novel-studio/core', '@novel-studio/server'] })]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    root: resolve('src/renderer'),
    plugins: [react()]
  }
})
