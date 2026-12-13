import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    name: 'novel-studio/ignores',
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/coverage/**',
      '**/.worktrees/**',
      '**/.superpowers/**',
      '**/*.d.ts',
      'prototype/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    name: 'novel-studio/language-options',
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser
      }
    }
  }
)
