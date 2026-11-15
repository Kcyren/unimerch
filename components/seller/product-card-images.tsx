"use client"

import { useState } from "react"
import { ChevronLeft, ChevronRight, Package } from "lucide-react"
import Image from "@/components/ui/smart-image"

export function ProductCardImages({ name, images }: { name: string; images: string[] }) {
  const [index, setIndex] = useState(0)
  const current = Math.min(index, images.length - 1)

  return (
    <div className="absolute inset-0">
      {images.length > 0 ? (
        <Image src={images[current]} alt={`${name}, image ${current + 1} of ${images.length}`} fill
          className="object-cover" sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 240px" />
      ) : (
        <div className="flex h-full items-center justify-center"><Package className="size-10 text-muted-foreground/30" /></div>
      )}
      {images.length > 1 && (
        <>
          <button type="button" aria-label={`Previous image of ${name}`}
            onClick={() => setIndex((current - 1 + images.length) % images.length)}
            className="absolute left-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <ChevronLeft className="size-5" />
          </button>
          <button type="button" aria-label={`Next image of ${name}`}
            onClick={() => setIndex((current + 1) % images.length)}
            className="absolute right-2 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <ChevronRight className="size-5" />
          </button>
        </>
      )}
    </div>
  )
}
