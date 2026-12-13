"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Image from "@/components/ui/smart-image"
import { Camera, Eye, ImagePlus, Loader2, Store, Trash2, Upload } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { compressImage } from "@/lib/image-compress"
import { PhotoViewer } from "@/components/ui/photo-viewer"
import { confirmAction } from "@/components/ui/confirm"
import { must } from "@/lib/must"
import { firstFilled } from "@/lib/first-filled"

function LogoButton({ onTap, tappable, manage, logoUrl, label, menu, storeName, busy }: { onTap: () => void; tappable: boolean; manage: boolean; logoUrl: string | null; label: string; menu: { top: number; left: number } | null; storeName: string; busy: boolean }) {
  return (
    <button type="button" onClick={onTap} disabled={!tappable} aria-label={manage && !logoUrl ? undefined : label} aria-haspopup={manage && logoUrl ? "menu" : undefined} aria-expanded={manage && logoUrl ? !!menu : undefined}
      className="group relative flex size-full items-center justify-center disabled:cursor-default">
      {logoUrl ? <Image src={logoUrl} alt={`${storeName} logo`} fill className="object-cover" sizes="96px" />
        : manage ? <span className="flex flex-col items-center gap-0.5 text-[10px] font-semibold text-primary"><ImagePlus className="size-6" />Add logo</span>
        : <Store className="size-8 text-primary" />}
      {manage && logoUrl && !busy && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition group-hover:bg-black/35 group-hover:opacity-100 group-focus-visible:bg-black/35 group-focus-visible:opacity-100">
          <Camera className="size-5" />
        </span>
      )}
      {busy && <span className="absolute inset-0 flex items-center justify-center bg-black/40"><Loader2 className="size-6 animate-spin text-white" /></span>}
    </button>
  )
}

/**
 * The storefront logo. Buyers tap it to view it full size. Store staff (`manageStoreId` set) tap it
 * to add a logo when there's none, or to view, change or remove the current one. Saves right away.
 */
export function StoreLogo({ logoUrl, storeName, manageStoreId }: { logoUrl: string | null; storeName: string; manageStoreId?: string | null }) {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ top: number; left: number } | null>(null)
  const [viewing, setViewing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const manage = !!manageStoreId

  // Close the menu on an outside tap or Escape
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setMenu(null) }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null) }
    const onScroll = () => setMenu(null)
    document.addEventListener("pointerdown", onDown)
    document.addEventListener("keydown", onKey)
    window.addEventListener("scroll", onScroll, true)
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); window.removeEventListener("scroll", onScroll, true) }
  }, [menu])

  async function save(url: string | null) {
    const { error: err } = await createClient().from("seller_profiles").update({ logo_url: url }).eq("id", must(manageStoreId))
    if (err) { setError(`The logo couldn't be saved: ${err.message}`); return false }
    router.refresh()
    return true
  }

  async function upload(picked: File) {
    setError(null)
    if (!picked.type.startsWith("image/")) { setError("Please choose an image file."); return }
    if (picked.size > 5 * 1024 * 1024) { setError("Images must be under 5 MB."); return }
    setBusy(true)
    try {
      const file = await compressImage(picked, { maxSide: 512 })
      const ext = firstFilled(file.name.split(".").pop(), "png")
      const path = `${manageStoreId}/storefront-logo-${Date.now()}.${ext}`
      const supabase = createClient()
      const { error: upErr } = await supabase.storage.from("product-images").upload(path, file, { upsert: true })
      if (upErr) { setError(`The logo couldn't be uploaded: ${upErr.message}`); return }
      await save(supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setMenu(null)
    if (!(await confirmAction("Remove your shop logo? Buyers will see a plain shop icon instead."))) return
    setBusy(true)
    await save(null)
    setBusy(false)
  }

  function onTap() {
    setError(null)
    if (busy) return
    if (!manage) { if (logoUrl) setViewing(true); return }
    if (!logoUrl) fileRef.current?.click()
    else {
      const box = wrapRef.current?.getBoundingClientRect()
      setMenu((m) => (!!m || !box ? null : { top: box.bottom + 4, left: box.left }))
    }
  }

  const tappable = manage || !!logoUrl
  const label = manage ? (logoUrl ? "Logo options" : "Add a shop logo") : `View ${storeName} logo`
  const item = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"

  return (
    <div ref={wrapRef} className="absolute inset-0">
      <LogoButton onTap={onTap} tappable={tappable} manage={manage} logoUrl={logoUrl} label={label} menu={menu} storeName={storeName} busy={busy} />

      {manage && (
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Upload a shop logo"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f) }} />
      )}

      {menu && logoUrl && (
        <div role="menu" className="fixed z-40 w-44 overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-xl"
          style={{ top: menu.top, left: menu.left }}>
          <button type="button" role="menuitem" className={item} onClick={() => { setMenu(null); setViewing(true) }}><Eye className="size-4 text-muted-foreground" />View logo</button>
          <button type="button" role="menuitem" className={item} onClick={() => { setMenu(null); fileRef.current?.click() }}><Upload className="size-4 text-muted-foreground" />Change logo</button>
          <button type="button" role="menuitem" className={`${item} text-destructive`} onClick={() => { void remove() }}><Trash2 className="size-4" />Remove logo</button>
        </div>
      )}

      {error && (
        <p role="alert" className="fixed bottom-4 left-1/2 z-50 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg bg-destructive px-3 py-2 text-center text-sm text-white shadow-lg"
          onClick={() => setError(null)}>{error}</p>
      )}
      {viewing && logoUrl && <PhotoViewer photos={[{ src: logoUrl, alt: `${storeName} logo` }]} initialIndex={0} onClose={() => setViewing(false)} />}
    </div>
  )
}
