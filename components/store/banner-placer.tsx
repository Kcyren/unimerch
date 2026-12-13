"use client"

import { useRef, useState } from "react"
import { Move } from "lucide-react"
import { cn } from "@/lib/utils"

import { clampPercent as clamp, parsePosition, toPosition } from "@/lib/image-position"
import { lookUp } from "@/lib/look-up"
import type { Fn } from "@/lib/types"

export { parsePosition }

/**
 * One banner frame (same shape buyers see) where the seller drags the photo to choose which part
 * shows. Arrow keys nudge it too. The photo always fills the frame, so it can only move along the
 * side where it's bigger than the frame.
 */
export function BannerPlacer({ src, position, onChange, aspectClass, label, title, subtitle, plain = false }: {
  src: string
  position: string
  onChange: Fn<[position: string]>
  aspectClass: string
  label: string
  title: string
  subtitle: string
  /** No title text or dark fade: for photos shown without text (the storefront cover) */
  plain?: boolean
}) {
  const frame = useRef<HTMLDivElement>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const drag = useRef<{ x: number; y: number; px: number; py: number; id: number } | null>(null)
  const [x, y] = parsePosition(position)

  /** How many pixels the photo sticks out past the frame on each side */
  function overflow() {
    const box = frame.current?.getBoundingClientRect()
    if (!box || !natural) return { ox: 0, oy: 0 }
    const scale = Math.max(box.width / natural.w, box.height / natural.h)
    return { ox: natural.w * scale - box.width, oy: natural.h * scale - box.height }
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const { ox, oy } = overflow()
    // Dragging the photo right shows more of its left side, so the position goes down
    const nx = ox > 0 ? clamp(d.px - ((e.clientX - d.x) / ox) * 100) : 50
    const ny = oy > 0 ? clamp(d.py - ((e.clientY - d.y) / oy) * 100) : 50
    onChange(toPosition(nx, ny))
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 10 : 2
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
    const m = lookUp(moves, e.key)
    if (!m) return
    e.preventDefault()
    onChange(toPosition(clamp(x + m[0]), clamp(y + m[1])))
  }

  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div
        ref={frame}
        tabIndex={0}
        role="slider"
        aria-label={`${label}: drag the photo to choose what buyers see`}
        aria-valuenow={Math.round(x)}
        aria-valuetext={`Photo placed ${Math.round(x)}% across, ${Math.round(y)}% down`}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, px: x, py: y, id: e.pointerId }
        }}
        onPointerMove={onPointerMove}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
        className={cn("group relative flex cursor-grab touch-none select-none flex-col justify-end overflow-hidden rounded-xl bg-primary p-4 outline-none focus-visible:ring-2 focus-visible:ring-primary/50 active:cursor-grabbing", aspectClass)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" draggable={false} onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          className="pointer-events-none absolute inset-0 size-full object-cover" style={{ objectPosition: position }} />
        {!plain && (
          <>
            <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-black/25 to-transparent" />
            <div className="pointer-events-none relative">
              <p className="line-clamp-2 font-serif text-base font-bold text-white sm:text-lg">{title || "Banner title"}</p>
              {subtitle && <p className="line-clamp-1 text-xs text-white/85">{subtitle}</p>}
            </div>
          </>
        )}
        <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[11px] font-medium text-white opacity-90 group-active:opacity-0">
          <Move className="size-3" />Drag to move
        </span>
      </div>
    </div>
  )
}
