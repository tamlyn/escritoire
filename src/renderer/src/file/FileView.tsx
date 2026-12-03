import type { EditorView } from '@codemirror/view'
import { useMemo, useRef, useState } from 'react'
import type { ProcessInfo } from '../../../shared/process'
import { isSqlFile } from '../../../shared/sql'
import { api } from '../api'
import { useFileContent } from '../files'
import { useProcesses } from '../processes'
import { useProject } from '../project-context'
import { Centred } from '../Centred'
import { Editor, type EditorPosition, type EditorProps } from './FileEditor'
import { Button } from '@/components/ui/button'
import { FilePreview, previewFormat } from './FilePreview'
import { MediaView } from './MediaView'
import { SqlFile } from './sql/SqlFile'

type Props = Pick<EditorProps, 'onPositionChanged' | 'blame' | 'onBlameChange' | 'onOpenCommit'> & {
  path: string
  position: Partial<EditorPosition>
  /** Without it, a task file can't start its tasks from here, as there'd be nowhere to show them. */
  onProcessStarted?: (process: ProcessInfo) => void
  /** Opens a file linked from a preview. */
  onOpenFile: (path: string) => void
}

/** A project file in its editor, wherever it is shown. */
export function FileView({ path, position, onProcessStarted, onOpenFile, ...editorProps }: Props) {
  const project = useProject()
  const content = useFileContent(project.id, path)
  const processes = useProcesses(project.id)
  const runningTasks = useMemo(
    () => processes.filter((p) => p.status === 'running' && p.task?.file === path).map((p) => p.task!.name),
    [processes, path],
  )

  async function runTask(name: string) {
    onProcessStarted?.(await api.startProcess(project.id, { task: { file: path, name } }))
  }

  if (!content) return null
  switch (content.kind) {
    case 'missing':
      return <Centred>{path} doesn't exist.</Centred>
    case 'binary':
      return <Centred>{path} is a binary file.</Centred>
    case 'media':
      return <MediaView path={path} mimeType={content.mimeType} base64={content.base64} />
    case 'notUtf8':
      return <Centred>{path} isn't UTF-8 text, so it can't be edited here.</Centred>
    case 'tooLarge':
      return <Centred>{path} is too large to open ({(content.size / 1024 / 1024).toFixed(1)} MB).</Centred>
    case 'text':
      return (
        <TextFile key={path}
          {...editorProps}
          projectId={project.id}
          path={path}
          content={content}
          initialPosition={position}
          onRunTask={onProcessStarted && ((name) => void runTask(name))}
          runningTasks={runningTasks}
          onOpenFile={onOpenFile}
        />
      )
  }
}

function TextFile({ onOpenFile, ...props }: EditorProps & { onOpenFile: (path: string) => void }) {
  const format = previewFormat(props.path)
  const viewRef = useRef<EditorView | null>(null)
  /** The previewed text, while the preview is shown. */
  const [preview, setPreview] = useState<string | null>(null)

  if (isSqlFile(props.path)) {
    return <SqlFile path={props.path} renderEditor={(sql) => <Editor {...props} {...sql} />} />
  }
  if (!format) return <Editor {...props} />

  const showPreview = () => setPreview(viewRef.current?.state.sliceDoc() ?? props.content.text)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 justify-end gap-1 border-b px-2 py-1">
        <Button type="button" variant={preview === null ? 'secondary' : 'ghost'} size="xs" aria-pressed={preview === null} onClick={() => setPreview(null)}>Source</Button>
        <Button type="button" variant={preview === null ? 'ghost' : 'secondary'} size="xs" aria-pressed={preview !== null} onClick={showPreview}>Preview</Button>
      </div>
      <div hidden={preview !== null} className="min-h-0 flex-1">
        {/* Followed only while previewing, since it copies the whole document. */}
        <Editor {...props} viewRef={viewRef} onTextChanged={preview === null ? undefined : setPreview} onReveal={() => setPreview(null)} />
      </div>
      {preview !== null && <FilePreview path={props.path} format={format} text={preview} onOpenFile={onOpenFile} />}
    </div>
  )
}
