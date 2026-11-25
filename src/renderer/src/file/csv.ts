/** Reads comma-separated records, including quoted commas, newlines and doubled quotes. */
export function parseCsv(text: string, maxRows: number, maxColumns: number) {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let fieldStart = true
  let truncated = false

  function finishField() {
    if (row.length < maxColumns) row.push(field)
    else truncated = true
    field = ''
    fieldStart = true
  }

  const start = text.startsWith('\uFEFF') ? 1 : 0
  for (let i = start; i < text.length; i++) {
    const char = text[i]!
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (char === '"') quoted = false
      else field += char
    } else if (char === ',') {
      finishField()
    } else if (char === '\n' || char === '\r') {
      finishField()
      rows.push(row)
      row = []
      if (char === '\r' && text[i + 1] === '\n') i++
      if (rows.length === maxRows) return { rows, truncated: truncated || i + 1 < text.length }
    } else {
      if (char === '"' && fieldStart) quoted = true
      else field += char
      fieldStart = false
    }
  }
  if (row.length || !fieldStart) {
    finishField()
    rows.push(row)
  }
  return { rows, truncated }
}
