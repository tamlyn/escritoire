import { changedOnDiskMessage } from '../../../shared/files'

/** Where a document's text is saved and read back from. */
export type FilePort = {
  /** Refused if the file's text is no longer `expected`. */
  write(text: string, expected: string): Promise<unknown>
  /** `null` if the file is no longer text. */
  read(): Promise<string | null>
}

export type FileDocumentOptions = {
  /** Names the file in errors. */
  path: string
  port: FilePort
  /** Shows text changed on disk in the editor, which mustn't report it back as an edit. */
  apply: (text: string) => void
  /** The reason the last save failed, or `null` once one succeeds. */
  onError: (message: string | null) => void
  saveDelayMs?: number
}

/**
 * An open file's text as the editor and the disk know it. Edits save shortly
 * after they stop, or at once when asked. A change on disk applies in place
 * unless an edit is waiting to be saved or is being saved, in which case the
 * edit wins, and the next save is refused if the disk no longer has the text
 * the edit started from.
 */
export class FileDocument {
  /** The disk's text as last read or saved: what the editor's edits start from. */
  private baseline: string
  private unsaved: string | null = null
  private writing = 0
  private pending: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly saveDelayMs: number

  constructor(text: string, private readonly options: FileDocumentOptions) {
    this.baseline = text
    this.saveDelayMs = options.saveDelayMs ?? 500
  }

  /** The user changed the text. */
  edited(text: string): void {
    this.unsaved = text
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), this.saveDelayMs)
  }

  /** The file was read, as after something else changed it. */
  diskChanged(text: string): void {
    // The save reads the file back once it's written.
    if (this.writing > 0) return
    if (this.unsaved !== null) {
      if (text !== this.baseline) this.options.onError(changedOnDiskMessage)
      return
    }
    this.baseline = text
    this.options.apply(text)
  }

  /** Saves any edit now, after the saves already under way. */
  save(): Promise<void> {
    clearTimeout(this.timer)
    this.pending = this.pending.then(async () => {
      const text = this.unsaved
      if (text === null) return
      this.unsaved = null
      this.writing++
      let latest: string | null = null
      try {
        await this.options.port.write(text, this.baseline)
        this.baseline = text
        this.options.onError(null)
        latest = await this.options.port.read()
      } catch (error) {
        this.unsaved ??= text
        this.options.onError(error instanceof Error ? error.message : String(error))
      } finally {
        this.writing--
      }
      if (latest !== null) this.diskChanged(latest)
    })
    return this.pending
  }

  /** Saves, failing if an edit couldn't be. */
  async flush(): Promise<void> {
    await this.save()
    if (this.unsaved !== null) throw new Error(`Couldn't save ${this.options.path}`)
  }
}
