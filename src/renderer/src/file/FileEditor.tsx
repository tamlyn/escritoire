import { acceptCompletion } from '@codemirror/autocomplete'
import { deleteLine, indentWithTab } from '@codemirror/commands'
import { Annotation, Compartment, EditorState, type Extension, Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { baseName } from '../../../shared/files'
import { isTaskFile } from '../../../shared/process'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { CopyPathItems } from '../CopyPathItems'
import { RevealInTreeItem } from '../file-actions'
import { useMenuActions } from '../menu-actions'
import { api, subscribe } from '../api'
import { openEditor } from './open-editors'
import { runCommandKey } from '../commands'
import { blameGutter } from './blame'
import { changeMarkers, revertChangeAt } from './change-markers'
import { changeFromDisk, editorTheme, loadLanguage } from './editor'
import { FileDocument } from './file-document'
import { findPanel } from './find-panel'
import { openLinksOnClick } from './links'
import { followReveals } from './reveal'
import { runGutter, setRunningTasks } from './run-gutter'

// The position lives in the project layout, which is rewritten on every save.
const positionSaveDelayMs = 1500

// Marks transactions that apply a change made on disk, which mustn't be saved back.
const fromDisk = Annotation.define<boolean>()

/** Where the user is in a file, as document positions. */
export type EditorPosition = {
  /** The start of the top line. */
  scrollPos: number
  cursor: number
}

export type EditorProps = {
  projectId: string
  path: string
  /** A new object whenever the file is read, even if its text is unchanged. */
  content: { text: string }
  initialPosition: Partial<EditorPosition>
  onPositionChanged: (position: EditorPosition) => void
  /** Without it, a task file offers no way to run its tasks. */
  onRunTask?: (name: string) => void
  runningTasks: string[]
  blame: boolean
  onBlameChange: (on: boolean) => void
  onOpenCommit: (commit: { hash: string; shortHash: string }) => void
  onTextChanged?: (text: string) => void
  onReveal?: () => void
  /** Added when the editor is created; later changes are ignored. */
  extensions?: Extension
  /** Set to the editor's view while it exists. */
  viewRef?: RefObject<EditorView | null>
}

/**
 * Edits autosave shortly after typing stops, on blur and on close; there's no
 * manual save. Changes made on disk apply in place unless an edit is waiting
 * to be saved or is being saved, in which case the edit wins.
 */
export function Editor({
  projectId,
  path,
  content,
  initialPosition,
  onPositionChanged,
  onRunTask,
  runningTasks,
  blame,
  onBlameChange,
  onOpenCommit,
  onTextChanged,
  onReveal,
  extensions = [],
  viewRef: externalViewRef,
}: EditorProps) {
  const parentRef = useRef<HTMLDivElement>(null)
  const ownViewRef = useRef<EditorView>(null)
  const viewRef = externalViewRef ?? ownViewRef
  const documentRef = useRef<FileDocument>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const onPositionChangedRef = useRef(onPositionChanged)
  onPositionChangedRef.current = onPositionChanged
  const onRunTaskRef = useRef(onRunTask)
  onRunTaskRef.current = onRunTask
  const onOpenCommitRef = useRef(onOpenCommit)
  onOpenCommitRef.current = onOpenCommit
  const onTextChangedRef = useRef(onTextChanged)
  onTextChangedRef.current = onTextChanged
  const onRevealRef = useRef(onReveal)
  onRevealRef.current = onReveal
  const blameCompartment = useRef(new Compartment()).current

  useEffect(() => {
    let positionTimer: ReturnType<typeof setTimeout> | undefined
    // Read as it changes, since once the editor unmounts it has no scroll position to read.
    let position: EditorPosition | undefined
    const reportPosition = () => {
      clearTimeout(positionTimer)
      positionTimer = undefined
      if (position) onPositionChangedRef.current(position)
      position = undefined
    }
    const positionChanged = (view: EditorView) => {
      position = { scrollPos: view.lineBlockAtHeight(view.scrollDOM.scrollTop).from, cursor: view.state.selection.main.head }
      clearTimeout(positionTimer)
      positionTimer = setTimeout(reportPosition, positionSaveDelayMs)
    }

    // Assigned once the editor exists; the document can't change before then.
    let shown: EditorView | undefined
    const file = new FileDocument(content.text, {
      path,
      port: {
        write: (text, expected) => api.writeFile(projectId, path, text, expected),
        read: async () => {
          const latest = await api.readFile(projectId, path)
          return latest.kind === 'text' ? latest.text : null
        },
      },
      apply: (text) => {
        if (!shown || shown.state.sliceDoc() === text) return
        shown.dispatch({ changes: changeFromDisk(shown.state, text), annotations: fromDisk.of(true) })
      },
      onError: setSaveError,
    })
    documentRef.current = file
    const closeEditor = openEditor(projectId, path, () => file.flush())

    const language = new Compartment()
    const state = EditorState.create({
      doc: content.text,
      extensions: [
        // CodeMirror splits on any line ending and joins with \n unless told
        // otherwise, which would rewrite every line of a CRLF file on save.
        content.text.includes('\r\n') ? EditorState.lineSeparator.of('\r\n') : [],
        // Configured by the effect below.
        blameCompartment.of([]),
        onRunTask && isTaskFile(baseName(path)) ? runGutter(baseName(path), (name) => onRunTaskRef.current?.(name)) : [],
        basicSetup,
        EditorView.lineWrapping,
        Prec.high(keymap.of([
          {
            ...indentWithTab,
            run: (view) => acceptCompletion(view) || indentWithTab.run!(view),
          },
          // As in JetBrains IDEs. macOS only: Ctrl+Backspace elsewhere deletes a word.
          { mac: 'Cmd-Backspace', run: deleteLine },
        ])),
        openLinksOnClick(),
        findPanel(),
        // The app's shortcuts before the editor's keymap, which on Linux folds code on Ctrl+Shift+[.
        Prec.highest(EditorView.domEventHandlers({ keydown: runCommandKey })),
        // After basicSetup, so its gutter sits between the line numbers and the text.
        changeMarkers({
          load: () => api.getGitHeadText(projectId, path),
          onGitChanged: (listener) =>
            subscribe('gitChanged', (event) => {
              if (event.projectId === projectId) listener()
            }),
        }),
        language.of([]),
        editorTheme(),
        extensions,
        EditorView.updateListener.of((update) => {
          if (update.selectionSet) positionChanged(update.view)
          if (!update.docChanged) return
          onTextChangedRef.current?.(update.state.sliceDoc())
          if (update.transactions.every((tr) => tr.annotation(fromDisk))) return
          // sliceDoc rather than doc.toString, which always joins lines with \n.
          file.edited(update.state.sliceDoc())
        }),
        EditorView.domEventHandlers({
          blur: () => { void file.save() },
          scroll: (_event, view) => positionChanged(view),
        }),
      ],
    })
    // The file may have shrunk since the position was saved.
    const clamp = (pos: number) => Math.min(pos, state.doc.length)
    const { scrollPos, cursor } = initialPosition
    const view = new EditorView({
      parent: parentRef.current!,
      state: cursor === undefined ? state : state.update({ selection: { anchor: clamp(cursor) } }).state,
      scrollTo: scrollPos === undefined ? undefined : EditorView.scrollIntoView(clamp(scrollPos), { y: 'start' }),
    })
    shown = view
    viewRef.current = view
    loadLanguage(view, language, baseName(path))
    const stopFollowing = followReveals(view, projectId, path, () => onRevealRef.current?.())

    return () => {
      stopFollowing()
      closeEditor()
      reportPosition()
      void file.save()
      view.destroy()
      viewRef.current = null
    }
  }, [projectId, path])

  useEffect(() => { documentRef.current?.diskChanged(content.text) }, [content])

  function blameExtension() {
    return blameGutter({
      load: (text) => api.getGitBlame(projectId, path, text),
      onGitChanged: (listener) =>
        subscribe('gitChanged', (event) => {
          if (event.projectId === projectId) listener()
        }),
      onOpenCommit: (commit) => onOpenCommitRef.current(commit),
    })
  }

  useEffect(() => {
    viewRef.current?.dispatch({ effects: blameCompartment.reconfigure(blame ? blameExtension() : []) })
  }, [blame, projectId, path])

  const menu = useMenuActions()
  // The line right-clicked, if a change is marked on it, whether in the text or the gutter.
  const [changedLine, setChangedLine] = useState<number | null>(null)

  function revertChange(line: number) {
    const view = viewRef.current
    const change = view && revertChangeAt(view.state, line)
    if (change) view.dispatch({ changes: change, userEvent: 'revert' })
  }
  const runningKey = runningTasks.join('\0')
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setRunningTasks.of(new Set(runningTasks)) })
  }, [runningKey])

  return (
    <div className="flex h-full flex-col">
      {saveError && (
        <div role="alert" className="bg-destructive/10 text-destructive shrink-0 px-3 py-1.5 text-sm">
          Couldn't save: {saveError}
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={parentRef}
            className="min-h-0 flex-1"
            onContextMenu={(event) => {
              const view = viewRef.current
              if (!view) return
              const block = view.lineBlockAtHeight(event.clientY - view.documentTop)
              const line = view.state.doc.lineAt(block.from).number
              setChangedLine(revertChangeAt(view.state, line) ? line : null)
            }}
          />
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={menu.onCloseAutoFocus}>
          {changedLine !== null && (
            <>
              <ContextMenuItem onSelect={() => revertChange(changedLine)}>Revert change</ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuCheckboxItem checked={blame} onCheckedChange={onBlameChange}>
            Git blame
          </ContextMenuCheckboxItem>
          <ContextMenuSeparator />
          <RevealInTreeItem path={path} menu={menu} />
          <CopyPathItems path={path} />
        </ContextMenuContent>
      </ContextMenu>
    </div>
  )
}
