/** Terminals and process output are both screens: a pty's output drawn by xterm. */
export type ScreenSize = { cols: number; rows: number }

/**
 * The screen and scrollback as escape sequences, to write into a fresh xterm.
 * `seq` is the last output chunk included; later `screenOutput` events carry
 * higher numbers.
 */
export type ScreenSnapshot = { data: string; seq: number }

export type ScreenOutput = { screenId: string; data: string; seq: number }

/**
 * The private escape sequence `OSC <number> ; <token> ; <request> ST` that the
 * `escritoire` command prints to ask the IDE for something. Whatever a terminal
 * prints reaches its screen, so the request carries the token that only
 * programs started by that terminal's shell have in their environment.
 *
 * - `<token>;open;<absolute path>`
 * - `<token>;run;<absolute directory>;<command>`, the directory with `%` and
 *   `;` written as `%25` and `%3B`.
 */
export const terminalRequestOsc = 5379

export type TerminalRequest = { type: 'open'; path: string } | { type: 'run'; cwd: string; command: string }

/** `null` for anything that isn't a well-formed request carrying `token`. */
export function parseTerminalRequest(data: string, token: string): TerminalRequest | null {
  const prefix = `${token};`
  if (!data.startsWith(prefix)) return null
  const rest = data.slice(prefix.length)
  if (rest.startsWith('open;')) {
    const path = rest.slice('open;'.length)
    return path.startsWith('/') ? { type: 'open', path } : null
  }
  if (rest.startsWith('run;')) {
    const body = rest.slice('run;'.length)
    const split = body.indexOf(';')
    if (split === -1) return null
    const cwd = body.slice(0, split).replace(/%3B|%25/g, (escape) => (escape === '%3B' ? ';' : '%'))
    const command = body.slice(split + 1)
    return cwd.startsWith('/') && command ? { type: 'run', cwd, command } : null
  }
  return null
}
