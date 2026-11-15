"use client"

import { useRef, useState } from "react"
import { ImagePlus } from "lucide-react"
import { cn } from "@/lib/utils"
import type { VariantDraft } from "@/components/seller/variant-editor"

type Photo = Pick<VariantDraft, "imageFile" | "imageUrl" | "preview">

function samePhoto(a: Photo, b: Photo) {
  return a.imageFile ? a.imageFile === b.imageFile : !b.imageFile && a.imageUrl === b.imageUrl
}

export function VariantGroupPhoto({ label, group, onApply, confirmRemovals, gallery, savedPhotos, onUploadPhoto, isTaken }: {
  label: string
  group: VariantDraft[]
  onApply: (photo: Photo) => void
  confirmRemovals: boolean
  gallery?: { file: File; preview: string }[]
  savedPhotos: string[]
  onUploadPhoto?: (file: File) => { file: File; preview: string } | null
  /** Photos already used by another design / color: hidden here until removed there */
  isTaken?: (photo: Photo) => boolean
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const first = group[0]
  const mixed = group.some((row) => !samePhoto(row, first))
  const current = !mixed && (first.imageFile || first.imageUrl) ? first : null
  const all: Photo[] = [
    ...savedPhotos.map((url) => ({ imageFile: null, imageUrl: url, preview: url })),
    ...(gallery ?? []).map((photo) => ({ imageFile: photo.file, imageUrl: null, preview: photo.preview })),
  ]
  for (const row of group) {
    if ((row.imageFile || row.imageUrl) && !all.some((photo) => samePhoto(photo, row))) all.push(row)
  }
  const candidates = all.filter((photo) => (current && samePhoto(current, photo)) || group.some((row) => samePhoto(row, photo)) || !isTaken?.(photo))
  function apply(photo: Photo) {
    const replacing = group.some((row) => (row.imageFile || row.imageUrl) && !samePhoto(row, photo))
    if (replacing && confirmRemovals && !window.confirm(`Replace existing photos for ${label}? This applies to every matching variant when saved.`)) return
    onApply(photo)
  }
  return (
    <div className="space-y-2 rounded-lg border border-border p-2.5">
      <p className="text-xs font-semibold">Photo for {label}</p>
      <p className="text-xs text-muted-foreground">Choose or upload one photo for all matching sizes. Photos are optional.</p>
      {mixed && <p className="text-xs text-muted-foreground">Existing sizes have different photos or no photo. They stay unchanged until you choose a group photo.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {candidates.map((photo, index) => (
          <button key={index} type="button" aria-label={`Use photo ${index + 1} for ${label}`}
            aria-pressed={!!current && samePhoto(current, photo)} onClick={() => apply(photo)}
            className={cn("size-10 overflow-hidden rounded-md border-2", current && samePhoto(current, photo) ? "border-primary" : "border-border hover:border-primary/60")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.preview ?? photo.imageUrl ?? ""} alt="" className="h-full w-full object-cover" />
          </button>
        ))}
        <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (!file) return
          if (!file.type.startsWith("image/")) { setUploadError("Please select an image file."); return }
          if (file.size > 5 * 1024 * 1024) { setUploadError("Each image must be under 5 MB."); return }
          setUploadError(null)
          if (confirmRemovals && group.some((row) => row.imageFile || row.imageUrl) && !window.confirm(`Replace existing photos for ${label}? This applies to every matching variant when saved.`)) return
          const added = onUploadPhoto ? onUploadPhoto(file) : { file, preview: URL.createObjectURL(file) }
          if (added) onApply({ imageFile: added.file, imageUrl: null, preview: added.preview })
        }} />
        <button type="button" onClick={() => fileRef.current?.click()} aria-label={`Upload photo for ${label}`} className="flex size-10 items-center justify-center rounded-md border border-dashed border-border hover:border-primary/50"><ImagePlus className="size-4" /></button>
        {group.some((row) => row.imageFile || row.imageUrl) && <button type="button" onClick={() => apply({ imageFile: null, imageUrl: null, preview: null })} className="text-xs text-destructive hover:underline">Remove group photo</button>}
      </div>
      {uploadError && <p role="alert" className="text-xs text-destructive">{uploadError}</p>}
    </div>
  )
}
