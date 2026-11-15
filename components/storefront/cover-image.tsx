"use client"

import { useState } from "react"
import Image from "@/components/ui/smart-image"
import { PhotoViewer } from "@/components/ui/photo-viewer"

/** The storefront cover photo, placed where the shop chose; tap to see the whole photo. */
export function CoverImage({ src, position, storeName }: { src: string; position: string | null | undefined; storeName: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`View ${storeName} cover photo`} className="absolute inset-0 block cursor-zoom-in">
        <Image src={src} alt="" fill loading="eager" className="object-cover" style={{ objectPosition: position ?? "50% 50%" }} sizes="(max-width: 1280px) 100vw, 1280px" />
      </button>
      {open && <PhotoViewer photos={[{ src, alt: `${storeName} cover photo` }]} initialIndex={0} onClose={() => setOpen(false)} />}
    </>
  )
}
