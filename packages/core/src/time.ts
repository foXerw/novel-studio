/** Current time as an ISO 8601 UTC string, e.g. `2026-12-13T00:00:00.000Z`. */
export function nowIso(): string {
  return new Date().toISOString()
}
