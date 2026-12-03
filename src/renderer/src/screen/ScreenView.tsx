import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { type ITheme, Terminal } from '@xterm/xterm'
import { type RefObject, useEffect, useRef } from 'react'
import type { ScreenOutput, ScreenSize, ScreenSnapshot } from '../../../shared/screen'
import { subscribe } from '../api'
import { isCommandKey } from '../commands'
import { hasModifier, isMac } from '../shortcuts'
import { codeFontSize, codeLineHeight } from '../lib/code-font'

/**
 * Ctrl+Shift+C and Ctrl+Shift+V copy and paste, as in Linux terminals, since
 * plain Ctrl+C and Ctrl+V belong to the shell.
 */
function handleClipboardKey(terminal: Terminal, event: KeyboardEvent): boolean {
  if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return false
  if (event.code !== 'KeyC' && event.code !== 'KeyV') return false
  // Ctrl+Shift+V would otherwise also paste natively, into xterm's textarea.
  event.preventDefault()
  if (event.type !== 'keydown') return true
  if (event.code === 'KeyC') {
    const selection = terminal.getSelection()
    if (selection) void navigator.clipboard.writeText(selection).catch(console.error)
  } else {
    void navigator.clipboard.readText().then((text) => terminal.paste(text), console.error)
  }
  return true
}

export type ScreenConnection = {
  /** Sends `screenOutput` for this screen from now on, and returns what's on it so far. */
  attach: (size: ScreenSize) => Promise<ScreenSnapshot>
  detach: () => void
  write: (data: string) => void
  resize: (size: ScreenSize) => void
}

/**
 * Draws a pty that runs in main, which keeps the screen. Each mount starts
 * from main's snapshot, so unmounting (switching projects) loses nothing.
 * `connection` is read once per `screenId`.
 */
export function ScreenView({ screenId, connection, autoFocus = false, terminalRef: givenRef }: {
  screenId: string
  connection: ScreenConnection
  autoFocus?: boolean
  /** Set to the terminal while it exists. */
  terminalRef?: RefObject<Terminal | null>
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const ownRef = useRef<Terminal>(null)
  const terminalRef = givenRef ?? ownRef
  const connectionRef = useRef(connection)
  connectionRef.current = connection
  const autoFocusRef = useRef(autoFocus)
  autoFocusRef.current = autoFocus

  useEffect(() => {
    const container = containerRef.current!
    let stop: (() => void) | null = null
    // xterm opened in a hidden tab measures its cells as zero, and writing scrollback to it then
    // makes its viewport loop forever, so it waits until the tab is first shown.
    const firstShown = new IntersectionObserver((entries) => {
      if (!entries.at(-1)!.isIntersecting || container.clientHeight === 0) return
      firstShown.disconnect()
      stop = start(container)
    })
    firstShown.observe(container)
    return () => {
      firstShown.disconnect()
      stop?.()
    }
  }, [screenId])

  function start(container: HTMLDivElement): () => void {
    const connection = connectionRef.current
    const fontFamily = getComputedStyle(container).getPropertyValue('--font-mono')
    const terminal = new Terminal({
      fontFamily,
      fontSize: codeFontSize,
      lineHeight: lineHeightFor(container, fontFamily),
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      theme: themeFrom(container),
      // Hyperlinks a program prints with OSC 8.
      linkHandler: { activate: openLink, allowNonHttpProtocols: false },
    })
    // The app's shortcuts are Ctrl ones on Linux, and plain Ctrl+W, Ctrl+B and the
    // like are the shell's, so only Ctrl+Shift ones leave the terminal. ⌘ never reaches the shell.
    terminal.attachCustomKeyEventHandler((event) => {
      if (!isMac && handleClipboardKey(terminal, event)) return false
      return !(isCommandKey(event) && (isMac || event.shiftKey))
    })
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.loadAddon(new WebLinksAddon(openLink))
    // Matches the version of main's screen, which the snapshot was laid out with.
    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    terminal.open(container)
    // A hidden tab has no size to fit to; it fits when shown.
    const fit = () => {
      if (container.clientWidth > 0 && container.clientHeight > 0) fitAddon.fit()
    }
    fit()
    terminalRef.current = terminal
    if (autoFocusRef.current) terminal.focus()

    // Output can arrive before the snapshot; anything the snapshot includes is dropped.
    let snapshotSeq: number | null = null
    const early: ScreenOutput[] = []
    const unsubscribe = subscribe('screenOutput', (output) => {
      if (output.screenId !== screenId) return
      if (snapshotSeq === null) early.push(output)
      else if (output.seq > snapshotSeq) terminal.write(output.data)
    })
    let disposed = false
    void connection.attach({ cols: terminal.cols, rows: terminal.rows }).then((snapshot) => {
      if (disposed) return
      terminal.write(snapshot.data)
      snapshotSeq = snapshot.seq
      for (const output of early) if (output.seq > snapshot.seq) terminal.write(output.data)
    })

    // xterm's scrollbar only stays visible while hovered, unlike the native ones; styles.css shows it while there's scrollback.
    const updateScrollable = () => container.toggleAttribute('data-scrollable', terminal.buffer.active.baseY > 0)
    terminal.onWriteParsed(updateScrollable)
    terminal.onResize(updateScrollable)
    terminal.buffer.onBufferChange(updateScrollable)

    terminal.onData(connection.write)
    terminal.onResize(connection.resize)
    // xterm pauses rendering while hidden, and a resize then leaves its scrollbar at the old height,
    // overflowing the tab. Its own observer was created first, so it has resumed by the time this one fires.
    let shown = true
    const visibility = new IntersectionObserver((entries) => {
      shown = entries.at(-1)!.isIntersecting
      if (shown) fit()
    })
    visibility.observe(container)
    const resize = new ResizeObserver(() => {
      if (shown) fit()
    })
    resize.observe(container)

    const colorScheme = matchMedia('(prefers-color-scheme: dark)')
    const updateTheme = () => (terminal.options.theme = themeFrom(container))
    colorScheme.addEventListener('change', updateTheme)

    return () => {
      disposed = true
      visibility.disconnect()
      resize.disconnect()
      colorScheme.removeEventListener('change', updateTheme)
      unsubscribe()
      connection.detach()
      terminal.dispose()
      terminalRef.current = null
    }
  }

  useEffect(() => {
    if (autoFocus) terminalRef.current?.focus()
  }, [autoFocus])

  // Padded outside the container, which the fit addon measures. Clipped because xterm's
  // input textarea follows the cursor and keeps its place after a resize, so it can be left
  // below the terminal, making the whole tab scroll.
  return (
    <div className="h-full p-2">
      <div ref={containerRef} className="h-full overflow-clip" />
    </div>
  )
}

/** ⌘-click (Ctrl-click elsewhere), so a plain click can still select text. Main sends new windows to the default browser. */
function openLink(event: MouseEvent, url: string) {
  if (hasModifier(event)) window.open(url, '_blank')
}

/** xterm's line height is a multiple of the font's own, so it's derived from that to come out at `codeLineHeight`. */
function lineHeightFor(container: HTMLElement, fontFamily: string): number {
  const probe = document.createElement('span')
  probe.style.font = `${codeFontSize}px ${fontFamily}`
  probe.textContent = 'W'
  container.append(probe)
  const height = probe.getBoundingClientRect().height
  probe.remove()
  return codeLineHeight / height
}

/** xterm only understands hex and rgb colours, so the app's oklch tokens are converted. */
function themeFrom(element: HTMLElement): ITheme {
  const style = getComputedStyle(element)
  const token = (name: string) => toRgb(style.getPropertyValue(name))
  const scrollbarThumb = token('--scrollbar-thumb')
  return {
    scrollbarSliderBackground: scrollbarThumb,
    scrollbarSliderHoverBackground: scrollbarThumb,
    scrollbarSliderActiveBackground: scrollbarThumb,
    background: token('--background'),
    foreground: token('--foreground'),
    cursor: token('--foreground'),
    selectionBackground: toRgb(`color-mix(in oklch, ${style.getPropertyValue('--ring')} 45%, transparent)`),
  }
}

const canvas = document.createElement('canvas')
canvas.width = canvas.height = 1
const context = canvas.getContext('2d', { willReadFrequently: true })!

function toRgb(color: string): string {
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
  return `rgba(${r}, ${g}, ${b}, ${(a! / 255).toFixed(2)})`
}
