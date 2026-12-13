"use client"

import { useState } from "react"
import { PhotoViewer } from "@/components/ui/photo-viewer"
import { cn } from "@/lib/utils"
import { maybe } from "@/lib/maybe"

/** A review's photos as small thumbnails; a tap opens them full size. */
export function ReviewPhotos({ urls, alt, className }: { urls: string[]; alt: string; className?: string }) {
  const [open, setOpen] = useState<number | null>(null)
  if (!maybe(urls)?.length) return null
  return (
    <>
      <ul className={cn("flex flex-wrap gap-2", className)} aria-label="Review photos">
        {urls.map((u, i) => (
          <li key={u}>
            <button type="button" onClick={() => setOpen(i)} aria-label={`View photo ${i + 1} of ${urls.length}`}
              className="block size-16 overflow-hidden rounded-lg border border-border bg-muted focus-visible:outline-2 focus-visible:outline-primary">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null && <PhotoViewer photos={urls.map((src, i) => ({ src, alt: `${alt} · photo ${i + 1}` }))} initialIndex={open} onClose={() => setOpen(null)} />}
    </>
  )
}
