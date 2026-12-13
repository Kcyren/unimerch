"use client"

import { useRef, useState } from "react"
import { Check, Crop, ImagePlus } from "lucide-react"
import { PhotoCropper } from "@/components/ui/photo-cropper"
import { cn } from "@/lib/utils"
import type { VariantDraft } from "@/components/seller/variant-editor"
import { confirmAction } from "@/components/ui/confirm"
import type { Fn } from "@/lib/types"

type Photo = Pick<VariantDraft, "imageFile" | "imageUrl" | "preview">

function samePhoto(a: Photo, b: Photo) {
  return a.imageFile ? a.imageFile === b.imageFile : !b.imageFile && a.imageUrl === b.imageUrl
}

function groupPhotos(group: VariantDraft[], savedPhotos: string[], gallery: { file: File; preview: string }[] | undefined) {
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
  return { mixed, current, all }
}

export function VariantGroupPhoto({ label, group, onApply, confirmRemovals, gallery, savedPhotos, onUploadPhoto, onReplacePhoto, isTaken }: {
  label: string
  group: VariantDraft[]
  onApply: Fn<[photo: Photo]>
  confirmRemovals: boolean
  gallery?: { file: File; preview: string }[]
  savedPhotos: string[]
  onUploadPhoto?: Fn<[file: File], { file: File; preview: string } | null>
  /** Swap a not-yet-saved photo for its cropped copy everywhere it's used (Add Product) */
  onReplacePhoto?: Fn<[old: File, next: File], { file: File; preview: string } | null>
  /** Photos already used by another design / color: hidden here until removed there */
  isTaken?: Fn<[photo: Photo], boolean>
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [cropping, setCropping] = useState(false)
  const { mixed, current, all } = groupPhotos(group, savedPhotos, gallery)
  const candidates = all.filter((photo) => !!(current && samePhoto(current, photo)) || group.some((row) => samePhoto(row, photo)) || !isTaken?.(photo))
  async function apply(photo: Photo) {
    const replacing = group.some((row) => (!!row.imageFile || !!row.imageUrl) && !samePhoto(row, photo))
    if (replacing && confirmRemovals && !(await confirmAction(`Replace existing photos for ${label}? This applies to every matching variant when saved.`))) return
    onApply(photo)
  }
  const currentSrc = current ? current.preview ?? current.imageUrl ?? "" : ""
  // A cropped copy replaces the chosen photo for this design / color
  function applyCrop(file: File) {
    setCropping(false)
    const old = current?.imageFile
    const added = old && onReplacePhoto ? onReplacePhoto(old, file) : onUploadPhoto ? onUploadPhoto(file) : { file, preview: URL.createObjectURL(file) }
    if (added) onApply({ imageFile: added.file, imageUrl: null, preview: added.preview })
  }
  return (
    <div className="space-y-2.5 rounded-lg border border-border p-3">
      <p className="text-sm font-semibold">Photo for {label}</p>
      <p className="text-xs text-muted-foreground">Tap a photo to use it for every {label} size, or upload one. Optional.</p>
      {mixed && <p className="text-xs text-muted-foreground">Existing sizes have different photos or no photo. They stay unchanged until you choose a group photo.</p>}

      {/* What's chosen right now, big enough to check, with Adjust / Remove next to it */}
      {current ? (
        <div className="flex items-center gap-3 rounded-lg border-2 border-primary bg-primary/5 p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={currentSrc} alt={`Photo used for ${label}`} className="size-16 shrink-0 rounded-md object-cover" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-xs font-semibold text-primary"><Check className="size-3.5" />Using this photo for {label}</p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              <button type="button" onClick={() => setCropping(true)}
                className="inline-flex items-center gap-1 rounded-md border border-primary/40 bg-card px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary/10">
                <Crop className="size-3.5" />Adjust / crop
              </button>
              <button type="button" onClick={() => { void apply({ imageFile: null, imageUrl: null, preview: null }) }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/10">
                Remove photo
              </button>
            </div>
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">No photo chosen for {label} yet.</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {candidates.map((photo, index) => {
          const on = !!current && samePhoto(current, photo)
          return (
            <button key={index} type="button" aria-label={`${on ? "Chosen: " : "Use "}photo ${index + 1} for ${label}`}
              aria-pressed={on} onClick={() => { void apply(photo) }}
              className={cn("relative size-14 overflow-hidden rounded-lg transition",
                on ? "ring-[3px] ring-primary ring-offset-2 ring-offset-card" : "border border-border opacity-80 hover:opacity-100 hover:ring-2 hover:ring-primary/40")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.preview ?? photo.imageUrl ?? ""} alt="" className="h-full w-full object-cover" />
              {on && (
                <span className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow">
                  <Check className="size-3.5" />
                </span>
              )}
            </button>
          )
        })}
        <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => { void (async () => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (!file) return
          if (!file.type.startsWith("image/")) { setUploadError("Please select an image file."); return }
          if (file.size > 5 * 1024 * 1024) { setUploadError("Each image must be under 5 MB."); return }
          setUploadError(null)
          if (confirmRemovals && group.some((row) => !!row.imageFile || !!row.imageUrl) && !(await confirmAction(`Replace existing photos for ${label}? This applies to every matching variant when saved.`))) return
          const added = onUploadPhoto ? onUploadPhoto(file) : { file, preview: URL.createObjectURL(file) }
          if (added) onApply({ imageFile: added.file, imageUrl: null, preview: added.preview })
        })() }} />
        <button type="button" onClick={() => fileRef.current?.click()} aria-label={`Upload photo for ${label}`}
          className="flex size-14 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-primary/30 text-primary hover:border-primary/60 hover:bg-primary/5">
          <ImagePlus className="size-4" /><span className="text-[10px] font-medium">Upload</span>
        </button>
        {!current && group.some((row) => !!row.imageFile || !!row.imageUrl) && <button type="button" onClick={() => { void apply({ imageFile: null, imageUrl: null, preview: null }) }} className="text-xs text-destructive hover:underline">Remove group photos</button>}
      </div>
      {uploadError && <p role="alert" className="text-xs text-destructive">{uploadError}</p>}
      {cropping && currentSrc && (
        <PhotoCropper src={currentSrc} name={current?.imageFile?.name ?? label} onCancel={() => setCropping(false)} onDone={applyCrop} />
      )}
    </div>
  )
}
