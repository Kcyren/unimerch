"use client"

import { createContext, useContext, useState, type ReactNode } from "react"
import Image from "@/components/ui/smart-image"
import { Package } from "lucide-react"
import { PhotoViewer } from "@/components/ui/photo-viewer"
import type { Variant } from "@/lib/variants"
import { baoPhotoOptions } from "@/lib/bao-variant-selection"
import type { Fn } from "@/lib/types"

type PhotoChoice = { url: string | null; note: string | null }
type ReviewPhotoContext = {
  selected: Record<string, string>
  setSelected: Fn<[selected: Record<string, string>]>
  setPhoto: Fn<[choice: PhotoChoice]>
}
const PhotoContext = createContext<ReviewPhotoContext | null>(null)

export function useReviewPhoto() {
  return useContext(PhotoContext)
}

export function ProductReviewPhotos({ name, images, variants, badge, children }: { name: string; images: string[]; variants: Variant[]; badge: string; children: ReactNode }) {
  const [choice, setChoice] = useState<PhotoChoice>({ url: images[0] ?? null, note: null })
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const photos = images.map((src, index) => ({ src, alt: `${name} photo ${index + 1}` }))

  function setPhoto(next: PhotoChoice) {
    setChoice((previous) => ({ url: next.url ?? previous.url, note: next.note }))
  }

  function selectGalleryPhoto(url: string) {
    const options = baoPhotoOptions(variants, url, badge === "Pre-Order", badge === "Sold Out")
    setSelected(options)
    setChoice({ url, note: Object.keys(options).length ? "Photo matched to the selected options. Choose a size if needed." : "Gallery photo; no available design or color could be selected." })
  }

  return <PhotoContext.Provider value={{ selected, setSelected, setPhoto }}>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
      <div className="w-full max-w-[400px] space-y-3">
        <button type="button" disabled={!choice.url} aria-label={`View larger photo of ${name}`}
          onClick={() => setViewerIndex(photos.findIndex((photo) => photo.src === choice.url))}
          className="flex w-full items-center justify-center overflow-hidden rounded-2xl disabled:cursor-default">
          {choice.url ? <Image src={choice.url} alt={name} width={400} height={400} className="block h-auto w-full" sizes="(max-width: 400px) 100vw, 400px" /> : <span className="flex aspect-square w-full items-center justify-center bg-muted"><Package className="size-16 text-muted-foreground/30" /></span>}
        </button>
        {choice.note && <p className="text-xs text-muted-foreground" aria-live="polite">{choice.note}</p>}
        {photos.length > 1 && <div className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((photo) => <button key={photo.src} type="button" aria-label={`Show ${photo.alt}`} aria-current={choice.url === photo.src}
            onClick={() => selectGalleryPhoto(photo.src)}
            className="relative size-14 shrink-0 overflow-hidden rounded-lg border-2 border-transparent bg-muted aria-[current=true]:border-primary">
            <Image src={photo.src} alt="" fill className="object-cover" sizes="56px" />
          </button>)}
        </div>}
        {viewerIndex !== null && viewerIndex >= 0 && <PhotoViewer photos={photos} initialIndex={viewerIndex} onClose={() => setViewerIndex(null)} />}
      </div>
      {children}
    </div>
  </PhotoContext.Provider>
}
