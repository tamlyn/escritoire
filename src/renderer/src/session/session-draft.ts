import type { ImageAttachment, UserInput } from '../../../shared/agent'

export type AttachmentState = { images: ImageAttachment[]; errors: string[]; attaching: number }
type DraftState = UserInput & AttachmentState & { failed: UserInput[] }
type Persistence = {
  save: (text: string) => Promise<void>
  send: (input: UserInput) => Promise<void>
}

export class SessionDraft {
  private state: DraftState
  private dirty = false
  private revision = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly pendingSends = new Set<Promise<void>>()
  private readonly listeners = new Set<() => void>()

  constructor(initialText: string, private readonly persistence: Persistence, private readonly retain: (needed: boolean) => void) {
    this.state = { text: initialText, images: [], attaching: 0, errors: [], failed: [] }
  }

  snapshot = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    this.updateRetention()
    if (this.dirty) this.scheduleSave()
    return () => {
      this.listeners.delete(listener)
      this.updateRetention()
    }
  }

  readSavedText(text: string) {
    if (!this.listeners.size && !this.dirty && !this.pendingSends.size) this.state = { ...this.state, text }
  }

  private updateRetention() {
    const { images, attaching, failed } = this.state
    this.retain(Boolean(this.listeners.size || this.dirty || images.length || this.pendingSends.size || attaching || failed.length))
  }

  private update(change: Partial<DraftState>) {
    this.state = { ...this.state, ...change }
    this.updateRetention()
    for (const listener of this.listeners) listener()
  }

  setText(text: string) {
    this.revision++
    this.dirty = true
    this.update({ text })
    this.scheduleSave()
  }

  changeImages(change: (images: ImageAttachment[]) => ImageAttachment[]) {
    this.update({ images: change(this.state.images) })
  }

  attach(prepare: PrepareImages) {
    return attachImages(prepare, (change) => this.update(change(this.state)))
  }

  private scheduleSave() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush().catch(console.error), 500)
  }

  flush = async () => {
    clearTimeout(this.timer)
    while (this.pendingSends.size) await Promise.all(this.pendingSends)
    if (!this.dirty) return
    const revision = this.revision
    await this.persistence.save(this.state.text)
    if (revision === this.revision) {
      this.dirty = false
      this.updateRetention()
    }
  }

  send() {
    const { text, images, attaching } = this.state
    if (attaching || (!text.trim() && !images.length)) return
    clearTimeout(this.timer)
    const revision = ++this.revision
    this.dirty = false
    const pending = this.persistence.send({ text: text.trim(), images }).catch((error: unknown) => {
      console.error(error)
      if (this.revision === revision && !this.state.images.length && !this.state.attaching) {
        this.setText(text)
        this.update({ images })
      } else {
        this.update({ failed: [...this.state.failed, { text, images }] })
      }
    }).finally(() => {
      this.pendingSends.delete(pending)
      this.updateRetention()
    })
    this.pendingSends.add(pending)
    this.update({ text: '', images: [], errors: [] })
  }

  resolveFailed(index: number, restore: boolean) {
    const input = this.state.failed[index]
    if (!input || (restore && (this.state.text || this.state.images.length || this.state.attaching))) return
    if (restore) {
      this.setText(input.text)
      this.update({ images: input.images })
    }
    this.update({ failed: this.state.failed.filter((_, i) => i !== index) })
  }
}

type PrepareImages = () => Promise<{ images: ImageAttachment[]; errors: string[] }>

/** Adds the prepared images, counting preparations in progress so a send can wait for them. */
export async function attachImages(
  prepare: PrepareImages,
  update: (change: (state: AttachmentState) => Partial<AttachmentState>) => void,
) {
  update((state) => ({ attaching: state.attaching + 1 }))
  try {
    const { images, errors } = await prepare()
    update((state) => ({ images: [...state.images, ...images], errors }))
  } finally {
    update((state) => ({ attaching: state.attaching - 1 }))
  }
}
