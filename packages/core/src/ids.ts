/** New UUID v4 identifier. `crypto` is a Node.js 20+ global. */
export function newId(): string {
  return crypto.randomUUID()
}
