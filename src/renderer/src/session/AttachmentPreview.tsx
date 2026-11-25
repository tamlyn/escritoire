import { XIcon } from 'lucide-react'
import type { ImageAttachment } from '../../../shared/agent'
import { imageUrl } from './images'

export function AttachmentPreview({ images, errors, onRemove }: {
  images: ImageAttachment[]
  errors: string[]
  onRemove: (index: number) => void
}) {
  return (
    <>
      {errors.map((error, index) => <p key={index} role="alert" className="text-destructive pt-1 text-xs">{error}</p>)}
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1.5">
          {images.map((image, index) => (
            <div key={index} className="group/image relative">
              <img src={imageUrl(image)} alt={`Attached image ${index + 1}`} className="h-16 max-w-32 rounded-md border object-cover" />
              <button
                type="button"
                title="Remove image"
                aria-label={`Remove image ${index + 1}`}
                onClick={() => onRemove(index)}
                className="bg-background absolute -top-1.5 -right-1.5 rounded-full border p-0.5 opacity-0 hover:opacity-100 focus-visible:opacity-100 group-hover/image:opacity-100 pointer-coarse:opacity-100 compact:opacity-100"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
