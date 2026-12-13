import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    // Workspace packages are TypeScript source; bundle them instead of requiring them
    // at runtime. `better-sqlite3` is a transitive native module of the server, so it
    // must stay external (electron-vite's dependency scan only sees this app's direct
    // dependencies) and is resolved from node_modules with the Electron ABI.
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@novel-studio/core', '@novel-studio/server'],
        include: ['better-sqlite3']
      })
    ]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    root: resolve('src/renderer'),
    plugins: [react()]
  }
})
