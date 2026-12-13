/**
 * Vite's `?raw` suffix inlines a file's contents as a string at build time.
 * Declared locally because the server tsconfig only loads Node typings.
 */
declare module '*.sql?raw' {
  const sql: string
  export default sql
}
