import { Change, type DiffConfig, diff } from '@codemirror/merge'

/**
 * Compares lines first, as git does, then words within the lines that changed.
 *
 * `@codemirror/merge` diffs characters, which in rewritten prose matches stray letters on every line,
 * and its chunks join changes on neighbouring lines, so a few edited paragraphs became one chunk
 * with no unchanged lines and highlights scattered through it.
 */
export const lineDiffConfig: DiffConfig = { override: lineDiff }

export function lineDiff(a: string, b: string): readonly Change[] {
  const lines = diffTokens(splitLines(a), splitLines(b), { timeout: 1000 })
  if (!lines) return diff(a, b, { scanLimit: 500 })
  const changes: Change[] = []
  for (const line of lines) {
    if (line.fromA === line.toA || line.fromB === line.toB) {
      changes.push(line)
      continue
    }
    const sliceA = a.slice(line.fromA, line.toA)
    const sliceB = b.slice(line.fromB, line.toB)
    const words = diffTokens(splitWords(sliceA), splitWords(sliceB), { scanLimit: 500 }) ?? [
      new Change(0, sliceA.length, 0, sliceB.length),
    ]
    for (const word of words)
      changes.push(new Change(word.fromA + line.fromA, word.toA + line.fromA, word.fromB + line.fromB, word.toB + line.fromB))
  }
  return changes
}

function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

function splitWords(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\n|[^\S\n]+|[^\p{L}\p{N}_\s]/gu) ?? []
}

/**
 * Diffs token sequences with the merge package's own algorithm by giving each distinct token one
 * UTF-16 code unit, returning character offsets in the joined tokens, or `null` if there are too many
 * distinct tokens to encode.
 */
function diffTokens(a: string[], b: string[], config: DiffConfig): Change[] | null {
  const codes = new Map<string, string>()
  const encode = (tokens: string[]) => {
    let encoded = ''
    for (const token of tokens) {
      let code = codes.get(token)
      if (code === undefined) {
        // Skips the surrogate range, which the algorithm won't split.
        const unit = codes.size < 0xd800 ? codes.size : codes.size + 0x800
        if (unit > 0xffff) return null
        code = String.fromCharCode(unit)
        codes.set(token, code)
      }
      encoded += code
    }
    return encoded
  }
  const encodedA = encode(a)
  const encodedB = encode(b)
  if (encodedA === null || encodedB === null) return null
  const offsetsA = offsets(a)
  const offsetsB = offsets(b)
  return diff(encodedA, encodedB, config).map(
    (change) =>
      new Change(offsetsA[change.fromA]!, offsetsA[change.toA]!, offsetsB[change.fromB]!, offsetsB[change.toB]!),
  )
}

/** Each token's start, plus the end of the last. */
function offsets(tokens: string[]): number[] {
  const result = [0]
  let offset = 0
  for (const token of tokens) result.push((offset += token.length))
  return result
}
