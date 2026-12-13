"use client"

import { useState } from "react"
import { ChevronLeft, ChevronRight, Clock, MapPin, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { timeLabel } from "@/lib/busy-periods"
import type { PickupSession } from "@/lib/pickup-sessions"
import { cn } from "@/lib/utils"
import type { Fn } from "@/lib/types"

const utc = (d: string) => new Date(`${d}T00:00:00Z`)
const addDays = (d: string, n: number) => new Date(utc(d).getTime() + n * 86_400_000).toISOString().slice(0, 10)
const monday = (d: string) => addDays(d, -((utc(d).getUTCDay() + 6) % 7))
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => utc(d).toLocaleDateString(undefined, { ...o, timeZone: "UTC" })

/**
 * Pick-up session chooser: one week at a time (‹ ›), a Mon–Sun day row, then only the chosen
 * day's times. Short even when the shop has many sessions. Used when booking a session and in
 * Request reschedule.
 */
export function SessionPicker({ sessions, selectedId, onSelect, disabled }: {
  sessions: PickupSession[]
  /** The time already chosen (shown highlighted) */
  selectedId?: string
  onSelect: Fn<[id: string]>
  disabled?: boolean
}) {
  const selected = sessions.find((x) => x.id === selectedId)
  const [pickDay, setPickDay] = useState(selected?.day ?? "")
  const days = [...new Set(sessions.map((x) => x.day))].sort()
  if (days.length === 0) return null
  const hasSeats = (d: string) => sessions.some((x) => x.day === d && x.seats_left > 0)
  const current = pickDay && days.includes(pickDay) ? pickDay : days.find(hasSeats) ?? days[0]
  const times = sessions.filter((x) => x.day === current).sort((a, b) => a.starts.localeCompare(b.starts))
  const weeks = [...new Set(days.map(monday))]
  const week = monday(current)
  const wi = weeks.indexOf(week)
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  const goWeek = (to: string) => setPickDay(days.find((d) => monday(d) === to && hasSeats(d)) ?? days.find((d) => monday(d) === to) ?? current)
  const openDays = weekDays.filter(hasSeats).length

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <Button type="button" size="icon" variant="outline" className="size-8" disabled={wi <= 0} onClick={() => goWeek(weeks[wi - 1])} aria-label="Earlier week"><ChevronLeft className="size-4" /></Button>
        <p className="text-center text-xs">
          <span className="font-semibold">{fmt(week, { month: "short", day: "numeric" })} – {fmt(addDays(week, 6), { month: "short", day: "numeric" })}</span>
          <span className="block text-muted-foreground">{openDays} day{openDays === 1 ? "" : "s"} with seats this week{weeks.length > 1 ? ` · week ${wi + 1} of ${weeks.length}` : ""}</span>
        </p>
        <Button type="button" size="icon" variant="outline" className="size-8" disabled={wi >= weeks.length - 1} onClick={() => goWeek(weeks[wi + 1])} aria-label="Later week"><ChevronRight className="size-4" /></Button>
      </div>
      <div role="radiogroup" aria-label="Pick-up day" className="mt-2 grid grid-cols-7 gap-1">
        {weekDays.map((d) => {
          const has = days.includes(d), on = d === current, seats = hasSeats(d)
          const label = <><span className="font-semibold">{fmt(d, { weekday: "short" })}</span><span>{fmt(d, { day: "numeric" })}</span></>
          if (!has) return <span key={d} aria-hidden className="flex flex-col items-center rounded-lg px-1 py-1.5 text-xs text-muted-foreground/50">{label}</span>
          return (
            <button key={d} type="button" role="radio" aria-checked={on} aria-label={`${fmt(d, { weekday: "long", month: "long", day: "numeric" })}${seats ? "" : ", full"}`} onClick={() => setPickDay(d)}
              className={cn("flex flex-col items-center rounded-lg border px-1 py-1.5 text-xs transition",
                on ? "border-emerald-600 bg-emerald-600 text-white" : seats ? "border-emerald-300 bg-card hover:bg-emerald-50 dark:border-emerald-500/30 dark:hover:bg-emerald-500/10" : "border-border bg-muted/50 text-muted-foreground line-through")}>
              {label}
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-xs font-medium text-foreground">{fmt(current, { weekday: "long", month: "long", day: "numeric" })}</p>
      <ul className="mt-2 space-y-1.5" aria-label="Pick-up times">
        {times.map((x) => {
          const chosen = x.id === selectedId
          return (
            <li key={x.id}>
              <button type="button" disabled={!!disabled || x.seats_left === 0} onClick={() => onSelect(x.id)} aria-pressed={selectedId !== undefined ? chosen : undefined}
                className={cn("flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-left transition",
                  x.seats_left === 0 ? "cursor-not-allowed border-border bg-muted/50 opacity-60"
                    : chosen ? "border-emerald-600 bg-emerald-50 ring-2 ring-emerald-600 dark:bg-emerald-500/15"
                    : "border-emerald-300 bg-card hover:bg-emerald-50 dark:border-emerald-500/30 dark:hover:bg-emerald-500/10")}>
                <Clock className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{timeLabel(x.starts)} – {timeLabel(x.ends)}</span>
                  {x.location && <span className="flex items-center gap-1 truncate text-xs text-muted-foreground"><MapPin className="size-3 shrink-0" />{x.location}</span>}
                </span>
                <span className={cn("flex shrink-0 items-center gap-1 text-xs font-semibold", x.seats_left === 0 ? "text-destructive" : x.seats_left <= 10 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-400")}>
                  <Users className="size-3" />{x.seats_left === 0 ? "Full" : `${x.seats_left} left`}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
