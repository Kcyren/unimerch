"use client"

import { useEffect, useRef, useState } from "react"
import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { CalendarClock, ChevronLeft, ChevronRight, Expand, Pause, Play, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { PhotoViewer } from "@/components/ui/photo-viewer"

export type HomeBanner = {
  id: string; title: string; subtitle: string | null; image_url: string | null; href: string; store: string | null
  /** CSS object-position chosen by the seller (scripts/51), e.g. "50% 30%" */
  image_position?: string | null
  ends_at?: string | null
}

/** Banner frame shape. Sellers preview and place their photo in exactly these shapes. */
export const BANNER_ASPECT_PHONE = "aspect-[2/1]"
export const BANNER_ASPECT_WIDE = "aspect-[3/1]"

const INTERVAL_MS = 5000
const SWIPE_PX = 50
const GRADIENTS = ["from-primary to-[#591825]", "from-[#5a0000] to-primary", "from-primary to-[#3d0000]", "from-[#4a1000] to-[#591825]"]

/** Shown when no store has a banner running */
const WELCOME: HomeBanner = {
  id: "welcome", title: "Welcome to UniMerch", subtitle: "Official campus merch, org shops and university supplies, all in one place.",
  image_url: null, href: "/marketplace/search", store: null,
}

/**
 * Homepage carousel of store banners (scripts/26 → store_banners, live between their start and
 * end dates). Moves to the next banner every few seconds and loops back to the first. Buyers can
 * swipe (or use the arrows) to go back and forth, and tap a banner to see its details.
 */
export function BannerCarousel({ banners }: { banners: HomeBanner[] }) {
  const slides = banners.length ? banners : [WELCOME]
  const [current, setCurrent] = useState(0)
  const [userPaused, setUserPaused] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [drag, setDrag] = useState<number | null>(null)
  const [details, setDetails] = useState<HomeBanner | null>(null)
  const start = useRef<{ x: number; y: number; id: number } | null>(null)

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
    const sync = () => setReducedMotion(mq.matches)
    const t = setTimeout(sync, 0)
    mq.addEventListener("change", sync)
    return () => { clearTimeout(t); mq.removeEventListener("change", sync) }
  }, [])

  // Keeps going (and loops) unless paused, a mouse is resting on it, it's being swiped, or details are open
  const playing = slides.length > 1 && !userPaused && !hovered && drag === null && !details
  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => setCurrent((c) => (c + 1) % slides.length), INTERVAL_MS)
    return () => clearTimeout(t)
  }, [current, playing, slides.length])

  const goTo = (i: number) => setCurrent((i + slides.length) % slides.length)
  const index = current % slides.length

  function onPointerDown(e: React.PointerEvent) {
    if (e.pointerType === "mouse" && e.button !== 0) return
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
  }
  function onPointerMove(e: React.PointerEvent) {
    const s = start.current
    if (!s || s.id !== e.pointerId) return
    const dx = e.clientX - s.x
    // Only horizontal moves swipe; vertical ones scroll the page as usual
    if (drag === null && Math.abs(dx) < 8) return
    if (drag === null && Math.abs(e.clientY - s.y) > Math.abs(dx)) { start.current = null; return }
    setDrag(slides.length > 1 ? dx : dx / 4)
  }
  function onPointerUp(e: React.PointerEvent) {
    const s = start.current
    start.current = null
    if (!s || s.id !== e.pointerId) { setDrag(null); return }
    const dx = e.clientX - s.x
    setDrag(null)
    if (slides.length > 1 && Math.abs(dx) > SWIPE_PX) { goTo(index + (dx < 0 ? 1 : -1)); return }
    // A tap (not on a button or link) opens the banner's details
    if (Math.abs(dx) < 8 && !(e.target as HTMLElement).closest("a,button")) setDetails(slides[index])
  }

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Promotions"
      className="relative touch-pan-y select-none overflow-hidden rounded-2xl"
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setHovered(true) }}
      onPointerLeave={() => { setHovered(false); if (start.current) { start.current = null; setDrag(null) } }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { start.current = null; setDrag(null) }}
    >
      <div
        className={cn("flex", drag === null && !reducedMotion && "transition-transform duration-500 ease-in-out")}
        style={{ transform: `translateX(calc(-${index * 100}% + ${drag ?? 0}px))` }}
        aria-live={playing ? "off" : "polite"}
      >
        {slides.map((b, i) => (
          <div
            key={b.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${slides.length}: ${b.title}`}
            aria-hidden={i !== index}
            className={cn("relative flex min-h-40 min-w-full cursor-pointer flex-col justify-end bg-linear-to-br p-4 sm:p-8", BANNER_ASPECT_PHONE, "sm:aspect-[3/1]", GRADIENTS[i % GRADIENTS.length])}
          >
            {b.image_url ? (
              <>
                <Image src={b.image_url} alt="" fill loading={i === 0 ? "eager" : "lazy"} draggable={false}
                  className="pointer-events-none object-cover" style={{ objectPosition: b.image_position ?? "50% 50%" }} sizes="(max-width: 1280px) 100vw, 1280px" />
                <div className="absolute inset-0 bg-linear-to-t from-black/75 via-black/30 to-transparent" />
              </>
            ) : (
              <>
                <div className="absolute right-6 top-1/2 size-32 -translate-y-1/2 rounded-full bg-gold/10 sm:size-48" />
                <div className="absolute right-12 top-1/2 size-20 -translate-y-1/2 rounded-full bg-gold/8 sm:size-32" />
              </>
            )}
            <div className="relative max-w-xl">
              {b.store && (
                <span className="mb-1.5 inline-flex w-fit items-center rounded-full border border-gold/40 bg-black/25 px-2.5 py-0.5 text-xs font-semibold text-gold backdrop-blur-sm">
                  {b.store}
                </span>
              )}
              <h2 className="line-clamp-2 text-balance font-serif text-lg font-bold text-white sm:text-2xl">{b.title}</h2>
              {b.subtitle && <p className="mt-0.5 line-clamp-1 text-sm text-white/85 sm:line-clamp-2">{b.subtitle}</p>}
              <Link href={b.href} tabIndex={i === index ? 0 : -1} draggable={false}
                className="mt-3 inline-block w-fit rounded-full bg-gold px-4 py-1.5 text-sm font-semibold text-[#4a0d18] shadow transition-transform hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:mt-4 sm:px-5 sm:py-2">
                {b.store ? "Shop now" : "Start browsing"}
              </Link>
            </div>
          </div>
        ))}
      </div>

      {slides.length > 1 && (
        <>
          <button type="button" onClick={() => goTo(index - 1)} aria-label="Previous banner"
            className="absolute left-2 top-1/2 hidden -translate-y-1/2 rounded-full bg-black/35 p-2 text-white backdrop-blur-sm transition-colors hover:bg-black/55 sm:block">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" onClick={() => goTo(index + 1)} aria-label="Next banner"
            className="absolute right-2 top-1/2 hidden -translate-y-1/2 rounded-full bg-black/35 p-2 text-white backdrop-blur-sm transition-colors hover:bg-black/55 sm:block">
            <ChevronRight className="size-4" />
          </button>
          <div className="absolute bottom-3 right-3 flex items-center gap-2">
            <div className="flex gap-1.5">
              {slides.map((b, i) => (
                <button key={b.id} type="button" onClick={() => goTo(i)} aria-label={`Show banner ${i + 1}`} aria-current={i === index}
                  className={cn("h-1.5 rounded-full transition-all", i === index ? "w-5 bg-gold" : "w-1.5 bg-white/50 hover:bg-white/80")} />
              ))}
            </div>
            <button type="button" onClick={() => setUserPaused((p) => !p)} aria-label={userPaused ? "Play banners" : "Pause banners"}
              className="rounded-full bg-black/35 p-1.5 text-white backdrop-blur-sm hover:bg-black/55">
              {userPaused ? <Play className="size-3" /> : <Pause className="size-3" />}
            </button>
          </div>
        </>
      )}

      {details && <BannerDetails banner={details} onClose={() => setDetails(null)} />}
    </section>
  )
}

/** Opened by tapping a banner: the whole photo, the full text, and where it leads */
function BannerDetails({ banner, onClose }: { banner: HomeBanner; onClose: () => void }) {
  const [viewing, setViewing] = useState(false)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose }, [onClose])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current() }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      <div role="dialog" aria-modal="true" aria-label={banner.title}
        className="w-full max-w-lg overflow-hidden rounded-t-2xl bg-card text-foreground shadow-xl sm:rounded-2xl">
        {banner.image_url && (
          <button type="button" onClick={() => setViewing(true)} aria-label="View the full banner photo"
            className="group relative block aspect-[2/1] w-full bg-muted">
            <Image src={banner.image_url} alt="" fill className="object-contain" sizes="512px" />
            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-xs font-medium text-white">
              <Expand className="size-3" />View photo
            </span>
          </button>
        )}
        <div className="space-y-2 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {banner.store && <p className="text-xs font-semibold uppercase tracking-wide text-primary">{banner.store}</p>}
              <h3 className="font-serif text-xl font-bold">{banner.title}</h3>
            </div>
            <button type="button" onClick={onClose} className="rounded-lg p-1 text-muted-foreground hover:bg-muted" aria-label="Close"><X className="size-5" /></button>
          </div>
          {banner.subtitle && <p className="text-sm text-muted-foreground">{banner.subtitle}</p>}
          {banner.ends_at && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <CalendarClock className="size-3.5" />Until {new Date(banner.ends_at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
            </p>
          )}
          <Link href={banner.href} className="mt-2 flex h-10 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            {banner.store ? "Shop now" : "Start browsing"}
          </Link>
        </div>
      </div>
      {viewing && banner.image_url && <PhotoViewer photos={[{ src: banner.image_url, alt: banner.title }]} initialIndex={0} onClose={() => setViewing(false)} />}
    </div>
  )
}
