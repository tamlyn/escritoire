import { expect, it, vi } from 'vitest'
import { SessionDraft } from './session-draft'

it('keeps an unsent failed message separate from edits made while sending', async () => {
  const image = { mediaType: 'image/png', data: 'AA==' }
  const send = Promise.withResolvers<void>()
  const save = vi.fn(async (_text: string) => {})
  const draft = new SessionDraft('Original', { save, send: () => send.promise }, () => {})
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    draft.changeImages(() => [image])
    draft.send()
    draft.setText('Fresh text')
    send.reject(new Error('Disconnected'))
    await draft.flush()
    expect(save).toHaveBeenLastCalledWith('Fresh text')
    expect(draft.snapshot()).toMatchObject({ text: 'Fresh text', images: [], failed: [{ text: 'Original', images: [image] }] })
    draft.resolveFailed(0, true)
    expect(draft.snapshot().failed).toHaveLength(1)
    draft.setText('')
    draft.resolveFailed(0, true)
    await draft.flush()
    expect(save).toHaveBeenLastCalledWith('Original')
    expect(draft.snapshot()).toMatchObject({ text: 'Original', images: [image], failed: [] })
  } finally {
    log.mockRestore()
  }
})
