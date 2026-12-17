export type DiffLineKind = 'same' | 'added' | 'removed'

export interface DiffLine {
  kind: DiffLineKind
  text: string
  oldLineNo: number | null
  newLineNo: number | null
}

interface RawOp {
  kind: DiffLineKind
  text: string
}

function splitLines(text: string): string[] {
  if (text.length === 0) return []
  return text.replace(/\r\n?/g, '\n').split('\n')
}

function myersMiddle(a: readonly string[], b: readonly string[]): RawOp[] {
  const n = a.length
  const m = b.length
  if (n === 0) return b.map((text) => ({ kind: 'added', text }))
  if (m === 0) return a.map((text) => ({ kind: 'removed', text }))

  const max = n + m
  const v = new Map<number, number>()
  v.set(1, 0)
  const trace: Array<Map<number, number>> = []

  outer: for (let d = 0; d <= max; d += 1) {
    trace.push(new Map(v))
    for (let k = -d; k <= d; k += 2) {
      const down = v.get(k + 1) ?? Number.NEGATIVE_INFINITY
      const right = v.get(k - 1) ?? Number.NEGATIVE_INFINITY
      let x: number
      if (k === -d || (k !== d && right < down)) {
        x = down === Number.NEGATIVE_INFINITY ? 0 : down
      } else {
        x = right + 1
      }
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v.set(k, x)
      if (x >= n && y >= m) {
        break outer
      }
    }
  }

  const reversed: RawOp[] = []
  let x = n
  let y = m
  for (let d = trace.length - 1; d > 0; d -= 1) {
    const previous = trace[d]!
    const k = x - y
    const down = previous.get(k + 1) ?? Number.NEGATIVE_INFINITY
    const right = previous.get(k - 1) ?? Number.NEGATIVE_INFINITY
    let prevK: number
    if (k === -d || (k !== d && right < down)) {
      prevK = k + 1
    } else {
      prevK = k - 1
    }
    const prevX = previous.get(prevK) ?? 0
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      reversed.push({ kind: 'same', text: a[x - 1]! })
      x -= 1
      y -= 1
    }
    if (x === prevX) {
      reversed.push({ kind: 'added', text: b[y - 1]! })
      y -= 1
    } else {
      reversed.push({ kind: 'removed', text: a[x - 1]! })
      x -= 1
    }
  }
  while (x > 0 && y > 0) {
    reversed.push({ kind: 'same', text: a[x - 1]! })
    x -= 1
    y -= 1
  }
  while (x > 0) {
    reversed.push({ kind: 'removed', text: a[x - 1]! })
    x -= 1
  }
  while (y > 0) {
    reversed.push({ kind: 'added', text: b[y - 1]! })
    y -= 1
  }
  return reversed.reverse()
}

/**
 * Line-level diff between two texts using common prefix/suffix trimming plus
 * Myers' shortest edit script. `removed` lines come from `oldText`, `added`
 * lines from `newText`; replacements render as removed then added.
 */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const oldLines = splitLines(oldText)
  const newLines = splitLines(newText)

  let prefix = 0
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const ops: RawOp[] = [
    ...oldLines.slice(0, prefix).map((text): RawOp => ({ kind: 'same', text })),
    ...myersMiddle(
      oldLines.slice(prefix, oldLines.length - suffix),
      newLines.slice(prefix, newLines.length - suffix)
    ),
    ...oldLines
      .slice(oldLines.length - suffix)
      .map((text): RawOp => ({ kind: 'same', text }))
  ]

  let oldLineNo = 1
  let newLineNo = 1
  return ops.map((op) => {
    if (op.kind === 'same') {
      const line: DiffLine = {
        kind: 'same',
        text: op.text,
        oldLineNo,
        newLineNo
      }
      oldLineNo += 1
      newLineNo += 1
      return line
    }
    if (op.kind === 'removed') {
      const line: DiffLine = {
        kind: 'removed',
        text: op.text,
        oldLineNo,
        newLineNo: null
      }
      oldLineNo += 1
      return line
    }
    const line: DiffLine = {
      kind: 'added',
      text: op.text,
      oldLineNo: null,
      newLineNo
    }
    newLineNo += 1
    return line
  })
}
