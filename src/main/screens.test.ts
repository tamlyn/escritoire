import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Events } from '../shared/api'
import type { ProcessInfo } from '../shared/process'
import type { ScreenSize } from '../shared/screen'
import type { PtyScreen } from './screen'
import { Screens, type Viewer } from './screens'

type Received = { name: keyof Events; payload: unknown }[]

const desktopSize: ScreenSize = { cols: 120, rows: 40 }
const phoneSize: ScreenSize = { cols: 40, rows: 20 }

let screens: Screens
let screen: PtyScreen
let calls: string[]

beforeEach(() => {
  screens = new Screens()
  screen = screens.create('t1', desktopSize)
  calls = []
  vi.spyOn(screen, 'resize').mockImplementation((size) => void calls.push(`resize ${size.cols}`))
  vi.spyOn(screen, 'input').mockImplementation((data) => void calls.push(`write ${data}`))
})

afterEach(() => screens.dispose('t1'))

function viewer(): Viewer & { received: Received } {
  const received: Received = []
  return { received, send: (name, payload) => received.push({ name, payload }) }
}

const attach = (client: Viewer, size: ScreenSize) => screens.attach(client, 't1', size, () => screen)

describe('Screens', () => {
  it("keeps the desktop's size when a phone attaches, until the phone types", async () => {
    const desktop = viewer()
    const phone = viewer()
    await attach(desktop, desktopSize)
    await attach(phone, phoneSize)

    screens.write(phone, 't1', 'ls')
    screens.write(phone, 't1', '\r')
    screens.write(desktop, 't1', 'pwd')

    expect(calls).toEqual(['resize 120', 'resize 120', 'resize 40', 'write ls', 'write \r', 'resize 120', 'write pwd'])
  })

  it('sends output only to attached clients', async () => {
    const desktop = viewer()
    const phone = viewer()
    await attach(desktop, desktopSize)
    await attach(phone, phoneSize)

    screens.detach(desktop, 't1')
    screen.write('x')
    screens.release(phone)
    screen.write('y')

    expect(desktop.received).toEqual([])
    expect(phone.received).toEqual([{ name: 'screenOutput', payload: { screenId: 't1', data: 'x', seq: 1 } }])
  })

  it('fits a shared screen back to the client still showing it', async () => {
    const desktop = viewer()
    const phone = viewer()
    await attach(desktop, desktopSize)
    await attach(phone, phoneSize)
    screens.write(phone, 't1', 'ls')

    screens.release(phone)

    expect(calls.slice(-2)).toEqual(['write ls', 'resize 120'])
  })

  it('ignores input from a client not attached to the screen', async () => {
    const desktop = viewer()
    const phone = viewer()
    await attach(desktop, desktopSize)

    screens.write(phone, 't1', 'ls')
    screens.resize(phone, 't1', phoneSize)

    expect(calls).toEqual(['resize 120'])
  })

  it('detaches every client when the screen goes, so one attaching later takes its own size', async () => {
    const desktop = viewer()
    const phone = viewer()
    await attach(desktop, desktopSize)
    screens.dispose('t1')

    const next = screens.create('t1', phoneSize)
    const resize = vi.spyOn(next, 'resize')
    await screens.attach(phone, 't1', phoneSize, () => next)
    next.write('x')

    expect(resize).toHaveBeenCalledWith(phoneSize)
    expect(desktop.received).toEqual([])
    expect(phone.received).toHaveLength(1)
  })

  it('leaves a newer screen with the id when disposing an older one', async () => {
    const phone = viewer()
    const next = screens.create('t1', phoneSize)
    await screens.attach(phone, 't1', phoneSize, () => next)
    const disposeNext = vi.spyOn(next, 'dispose')

    screens.dispose('t1', screen)
    next.write('x')

    expect(disposeNext).not.toHaveBeenCalled()
    expect(phone.received).toHaveLength(1)
  })

  it('forgets a client whose screen failed to open', async () => {
    const desktop = viewer()
    await expect(screens.attach(desktop, 'missing', desktopSize, () => { throw new Error('No process') })).rejects.toThrow()

    expect(screens.userOf('missing')).toBeUndefined()
  })

  it('names the client that last typed as the one the user is at, else one showing the screen', async () => {
    const desktop = viewer()
    const phone = viewer()
    await attach(desktop, desktopSize)
    await attach(phone, phoneSize)
    screens.write(phone, 't1', 'escritoire f.txt\r')
    expect(screens.userOf('t1')).toBe(phone)

    screens.release(phone)
    expect(screens.userOf('t1')).toBe(desktop)

    screens.detach(desktop, 't1')
    expect(screens.userOf('t1')).toBeUndefined()
  })

  it('names the desktop when it typed last, though the phone attached later', async () => {
    const desktop = viewer()
    const phone = viewer()
    await attach(desktop, desktopSize)
    await attach(phone, phoneSize)
    screens.write(desktop, 't1', 'escritoire run npm run dev\r')
    const process = { id: 'x', projectId: 'a', command: 'npm run dev' } as ProcessInfo

    screens.userOf('t1')?.send('openProcess', process)

    expect(desktop.received).toEqual([{ name: 'openProcess', payload: process }])
    expect(phone.received).toEqual([])
  })
})
