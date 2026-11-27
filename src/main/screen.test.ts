import { expect, test } from 'vitest'
import { PtyScreen } from './screen'

// Overwriting a character's first cell shows how many cells it took.
async function afterOverwriting(text: string): Promise<string> {
  const screen = new PtyScreen({ cols: 10, rows: 2 }, () => {})
  screen.write(`${text}\rb`)
  const { data } = await screen.snapshot()
  screen.dispose()
  return data.replace(/\x1b\[(\d*)C/g, (_, n) => ' '.repeat(Number(n) || 1)).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trimEnd()
}

// Shells count these widths when placing the cursor, so the screen must agree.
test('lays out emoji and CJK two cells wide', async () => {
  expect(await afterOverwriting('\u{1F44D}\u{1F44D}')).toBe('b \u{1F44D}')
  expect(await afterOverwriting('\u{1F600}\u{1F600}')).toBe('b \u{1F600}')
  expect(await afterOverwriting('中文')).toBe('b 文')
})

test('keeps combining marks in the cell of their base', async () => {
  expect(await afterOverwriting('éé')).toBe('bé')
})
