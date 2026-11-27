import { useEffect, useState } from 'react'

type Props = { path: string; mimeType: string; base64: string }

/** An image, PDF, audio or video file, shown by the browser itself. */
export function MediaView({ path, mimeType, base64 }: Props) {
  const url = useBlobUrl(mimeType, base64)
  if (!url) return null
  if (mimeType === 'application/pdf') return <iframe src={url} title={path} className="size-full border-0" />
  return (
    <div className="flex size-full items-center justify-center overflow-auto p-4">
      {mimeType.startsWith('image/') ? (
        <img src={url} alt={path} className="max-h-full max-w-full object-contain" />
      ) : mimeType.startsWith('audio/') ? (
        <audio src={url} controls />
      ) : (
        <video src={url} controls className="max-h-full max-w-full" />
      )}
    </div>
  )
}

// A data URL would put megabytes into a DOM attribute; a blob URL is a short reference.
function useBlobUrl(mimeType: string, base64: string): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const created = URL.createObjectURL(base64Blob(mimeType, base64))
    setUrl(created)
    return () => URL.revokeObjectURL(created)
  }, [mimeType, base64])
  return url
}

export function base64Blob(mimeType: string, base64: string): Blob {
  return new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], { type: mimeType })
}
