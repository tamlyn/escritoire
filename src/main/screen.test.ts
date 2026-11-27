import { expect, test } from 'vitest'
import type { TerminalRequest } from '../shared/screen'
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

async function requestsFrom(token: string | null, ...messages: string[]): Promise<TerminalRequest[]> {
  const screen = new PtyScreen({ cols: 10, rows: 2 }, () => {})
  screen.requestToken = token
  const requests: TerminalRequest[] = []
  screen.onRequest = (request) => requests.push(request)
  screen.write(messages.map((message) => `\x1b]5379;${message}\x1b\\`).join(''))
  await screen.snapshot()
  screen.dispose()
  return requests
}

test('obeys requests that carry the screen\'s token', async () => {
  expect(await requestsFrom('tok', 'tok;open;/a/./b.txt', 'tok;run;/w%3Bd%25;npm run dev; ls')).toEqual([
    { type: 'open', path: '/a/b.txt' },
    { type: 'run', cwd: '/w;d%', command: 'npm run dev; ls' },
  ])
})

test('ignores requests with the wrong token, no token, or a malformed body', async () => {
  expect(await requestsFrom('tok', 'bad;open;/a', 'open;/a', 'tok;run;/w;', 'tok;open;relative', 'tok;run;rel;ls', 'tok;other;x')).toEqual([])
  expect(await requestsFrom(null, ';open;/a', 'null;open;/a')).toEqual([])
})
