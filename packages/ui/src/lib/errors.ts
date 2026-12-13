/** Extracts a Chinese-friendly message from an unknown thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error
  }
  return '未知错误，请稍后再试。'
}
