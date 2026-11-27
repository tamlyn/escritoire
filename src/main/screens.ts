import type { ScreenSize, ScreenSnapshot } from '../shared/screen'
import type { SendEvent } from './api-server'
import { PtyScreen } from './screen'

/** A client that attaches to screens. */
export type Viewer = { readonly send: SendEvent }

/**
 * Every terminal's and process's screen, keyed by screen id, with the clients
 * attached to each. Output goes only to attached clients. A screen attached by
 * several clients keeps one size, so a phone attaching doesn't shrink the
 * desktop's, until one of them types or resizes. Terminals and the supervisor
 * decide what runs in a screen and when it goes; this decides who sees it.
 */
export class Screens {
  private readonly screens = new Map<string, PtyScreen>()
  /** The size each attached client wants, by screen id. Present while a screen starts, too. */
  private readonly viewers = new Map<string, Map<Viewer, ScreenSize>>()
  /** The size each attached screen was last given. */
  private readonly sizes = new Map<string, ScreenSize>()
  /** The client that last attached to, typed in or resized each screen. */
  private readonly owners = new Map<string, Viewer>()

  create(screenId: string, size: ScreenSize): PtyScreen {
    const screen = new PtyScreen(size, (data, seq) => {
      for (const viewer of this.viewers.get(screenId)?.keys() ?? []) viewer.send('screenOutput', { screenId, data, seq })
    })
    this.screens.set(screenId, screen)
    return screen
  }

  /**
   * Stops the screen's process and detaches every client from it. Given
   * `screen`, a newer screen that has since taken the id is left alone.
   */
  dispose(screenId: string, screen = this.screens.get(screenId)): void {
    screen?.dispose()
    if (this.screens.get(screenId) !== screen) return
    this.screens.delete(screenId)
    this.viewers.delete(screenId)
    this.sizes.delete(screenId)
    this.owners.delete(screenId)
  }

  /**
   * `open` finds or starts the screen, at the size it should take. The viewer
   * is attached first, so it hears output from a screen that's still starting.
   */
  async attach(viewer: Viewer, screenId: string, size: ScreenSize, open: (size: ScreenSize) => PtyScreen | Promise<PtyScreen>): Promise<ScreenSnapshot> {
    let viewers = this.viewers.get(screenId)
    if (!viewers) this.viewers.set(screenId, (viewers = new Map()))
    const shared = [...viewers.keys()].some((other) => other !== viewer)
    viewers.set(viewer, size)
    const given = (shared && this.sizes.get(screenId)) || size
    this.sizes.set(screenId, given)
    if (!shared) this.owners.set(screenId, viewer)
    try {
      const screen = await open(given)
      screen.resize(given)
      return await screen.snapshot()
    } catch (error) {
      this.detach(viewer, screenId)
      throw error
    }
  }

  detach(viewer: Viewer, screenId: string): void {
    const viewers = this.viewers.get(screenId)
    if (!viewers?.delete(viewer)) return
    if (this.owners.get(screenId) === viewer) this.owners.delete(screenId)
    const [remaining] = viewers
    if (remaining) {
      // Fits the screen back to a client still showing it, rather than one that's gone.
      const [other, size] = remaining
      if (!sameSize(size, this.sizes.get(screenId))) this.resize(other, screenId, size)
      return
    }
    this.viewers.delete(screenId)
    this.sizes.delete(screenId)
  }

  /** As the client disconnects. */
  release(viewer: Viewer): void {
    for (const [screenId, viewers] of this.viewers) if (viewers.has(viewer)) this.detach(viewer, screenId)
  }

  /**
   * Typing takes the screen to this client's size, as resizing does. Only a
   * client attached to the screen is showing it, so only it can type or resize.
   */
  write(viewer: Viewer, screenId: string, data: string): void {
    const size = this.viewers.get(screenId)?.get(viewer)
    if (!size) return
    this.owners.set(screenId, viewer)
    if (!sameSize(size, this.sizes.get(screenId))) this.resize(viewer, screenId, size)
    this.screens.get(screenId)?.input(data)
  }

  resize(viewer: Viewer, screenId: string, size: ScreenSize): void {
    const viewers = this.viewers.get(screenId)
    if (!viewers?.has(viewer)) return
    this.owners.set(screenId, viewer)
    viewers.set(viewer, size)
    this.sizes.set(screenId, size)
    this.screens.get(screenId)?.resize(size)
  }

  /**
   * The client the user is most likely at, for a request from a program in the
   * screen: the one that last typed in it. None if no client has it open.
   */
  userOf(screenId: string): Viewer | undefined {
    const [first] = this.viewers.get(screenId)?.keys() ?? []
    return this.owners.get(screenId) ?? first
  }
}

function sameSize(a: ScreenSize, b: ScreenSize | undefined): boolean {
  return a.cols === b?.cols && a.rows === b.rows
}
