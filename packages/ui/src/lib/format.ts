const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** Chinese word-count label: “980 字”, “1.2 万字”. */
export function formatWordCount(count: number): string {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  if (safeCount >= 10_000) {
    const wan = safeCount / 10_000
    const digits = wan >= 100 ? String(Math.round(wan)) : String(Math.round(wan * 10) / 10)
    return `${digits} 万字`
  }
  return `${safeCount} 字`
}

/** Chinese relative time for `lastOpenedAt`, with a stable fallback for null. */
export function formatLastOpened(iso: string | null, now: number = Date.now()): string {
  if (!iso) return '从未打开'
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return '未知时间'

  const elapsed = Math.max(0, now - time)
  if (elapsed < MINUTE_MS) return '刚刚'
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} 分钟前`
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)} 小时前`

  const days = Math.floor(elapsed / DAY_MS)
  if (days === 1) return '昨天'
  if (days < 30) return `${days} 天前`

  const date = new Date(time)
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

function padTwo(value: number): string {
  return String(value).padStart(2, '0')
}

/** Absolute local timestamp (`YYYY-MM-DD HH:mm`) with a stable fallback. */
export function formatDateTime(iso: string): string {
  if (iso.trim().length === 0) return '未知时间'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '未知时间'
  return `${date.getFullYear()}-${padTwo(date.getMonth() + 1)}-${padTwo(date.getDate())} ${padTwo(
    date.getHours()
  )}:${padTwo(date.getMinutes())}`
}

/** CNY amount with two decimals and no thousands separators: `¥12.50`, `-¥3.00`. */
export function formatCurrency(amount: number): string {
  if (!Number.isFinite(amount)) return '¥0.00'
  const sign = amount < 0 ? '-' : ''
  return `${sign}¥${Math.abs(amount).toFixed(2)}`
}

export function formatEstimate(value: number, unknown = 0): string {
  if (unknown && !value) return '无法估价'
  const amount = value > 0 && value < 0.01 ? '低于 ¥0.01' : formatCurrency(value)
  return unknown ? amount + '（部分未定价）' : amount
}

/** Human-readable file size: B, KB (one decimal), or MB (one decimal). */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.floor(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
