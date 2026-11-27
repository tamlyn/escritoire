import { useEffect, useMemo, useState } from 'react'
import { MessageResponse } from '@/components/ai-elements/message'
import { parentPath } from '../../../shared/files'
import { FileLinksProvider, fileLinkProps } from '../session/FileLinks'
import { parseCsv } from './csv'

type Format = 'markdown' | 'svg' | 'csv'

export function previewFormat(path: string): Format | undefined {
  const extension = /\.([^.\/]+)$/.exec(path)?.[1]?.toLowerCase()
  if (extension === 'md' || extension === 'markdown') return 'markdown'
  if (extension === 'svg' || extension === 'csv') return extension
}

export function FilePreview({ path, format, text, onOpenFile }: {
  path: string
  format: Format
  text: string
  onOpenFile: (path: string) => void
}) {
  switch (format) {
    case 'markdown':
      return (
        <div className="min-h-0 flex-1 overflow-auto px-5 py-4 text-sm select-text">
          <FileLinksProvider directory={parentPath(path)} onOpenFile={onOpenFile}>
            <MessageResponse mode="static" {...fileLinkProps}>{text}</MessageResponse>
          </FileLinksProvider>
        </div>
      )
    case 'svg':
      return <SvgPreview path={path} text={text} />
    case 'csv':
      return <CsvPreview path={path} text={text} />
  }
}

function SvgPreview({ path, text }: { path: string; text: string }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const blob = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
    setUrl(blob)
    return () => URL.revokeObjectURL(blob)
  }, [text])
  // Render as an image, where the browser disables SVG scripts and external resources.
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
      {url && <img src={url} alt={path} className="max-h-full max-w-full object-contain" />}
    </div>
  )
}

const maxRows = 1000
const maxColumns = 100

function CsvPreview({ path, text }: { path: string; text: string }) {
  const { rows, truncated } = useMemo(() => parseCsv(text, maxRows, maxColumns), [text])
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 select-text">
      <table aria-label={path} className="border-collapse text-sm">
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="even:bg-muted/50">
              {row.map((field, column) => (
                <td key={column} className="border px-2 py-1 align-top whitespace-pre-wrap">{field}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {truncated && <p className="text-muted-foreground pt-2 text-xs">Preview shows up to {maxRows} rows and {maxColumns} columns.</p>}
    </div>
  )
}
