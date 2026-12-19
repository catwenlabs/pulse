import { useEffect, useState } from 'react'

interface ImageLightboxProps {
  src: string
  alt: string
  onClose: () => void
}

// ImageLightbox shows a clicked chapter illustration at full viewport size
// with one-click zoom toggle and Escape / backdrop dismissal.
export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  const [zoomed, setZoomed] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt || '查看插图'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="关闭插图"
        className="fixed top-4 right-4 z-50 rounded-full bg-black/60 px-3 py-1.5 text-sm text-white hover:bg-black/80"
        onClick={onClose}
      >
        ×
      </button>
      <div
        className={`max-h-[92vh] max-w-[94vw] ${zoomed ? 'overflow-auto' : 'flex items-center justify-center overflow-hidden'}`}
        onClick={(event) => event.stopPropagation()}
      >
        <img
          src={src}
          alt={alt}
          onClick={() => setZoomed((current) => !current)}
          className={zoomed
            ? 'max-w-none cursor-zoom-out rounded-md'
            : 'max-h-[90vh] max-w-[92vw] cursor-zoom-in rounded-md object-contain'}
        />
      </div>
    </div>
  )
}
