import { EditorView } from '@codemirror/view'
import { hasModifier } from '../shortcuts'

const urlPattern = /\bhttps?:\/\/[^\s<>"'`]+/g

/** The web address in `text` that covers `offset`, if any. */
export function urlAt(text: string, offset: number): string | null {
  for (const match of text.matchAll(urlPattern)) {
    const url = trimUrl(match[0])
    if (offset >= match.index && offset <= match.index + url.length) return url
  }
  return null
}

/**
 * Drops punctuation that ends the sentence or wraps the address rather than
 * belonging to it, keeping a closing bracket the address opened, as in
 * Wikipedia's `Foo_(bar)`.
 */
function trimUrl(url: string): string {
  for (;;) {
    const last = url.at(-1)!
    const pair = closers[last]
    if (/[.,;:!?*_~]/.test(last) || (pair && count(url, pair) < count(url, last))) url = url.slice(0, -1)
    else return url
  }
}

const closers: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

function count(text: string, char: string): number {
  return text.split(char).length - 1
}

/** ⌘-click (Ctrl-click elsewhere) on a web address opens it in the browser. */
export function openLinksOnClick() {
  return EditorView.domEventHandlers({
    mousedown: (event, view) => {
      if (!hasModifier(event) || event.button !== 0) return false
      const pos = view.posAtCoords(event, false)
      const line = view.state.doc.lineAt(pos)
      const url = urlAt(line.text, pos - line.from)
      if (!url) return false
      // Main sends new windows to the default browser.
      window.open(url, '_blank')
      event.preventDefault()
      return true
    },
  })
}
