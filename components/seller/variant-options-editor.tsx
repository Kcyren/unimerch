"use client"

import { useRef, useState } from "react"
import { Check, ChevronDown, ImagePlus, Plus, Sparkles, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { VariantEditor, emptyDraft, validateDrafts, type VariantDraft } from "@/components/seller/variant-editor"
import { VariantGroupPhoto } from "@/components/seller/variant-group-photo"
import { VariantIncompleteSummary } from "@/components/seller/variant-incomplete-summary"
import { VALUE_PRESETS, activeOptions, availabilityFor, cartesian, deriveOptions, formatValue, inheritGroupPhotos, optionId, photoGroupKey, preferredOptions, sortValues, suggestSku, syncVariants, type Availability, type ProductOption } from "@/lib/variant-options"
import { confirmAction } from "@/components/ui/confirm"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"

const PRESETS = ["Design", "Color", "Size"]
const PAGE_SIZE = 6

type PriceMode = "same" | "size" | "design" | "each"

function applyPricing(rows: VariantDraft[], mode: PriceMode, all: string, bySize: Record<string, string>, byDesign: Record<string, string>): VariantDraft[] {
  if (mode === "each") return rows
  return rows.map((r) => {
    const size = Object.entries(r.options ?? {}).find(([k]) => k.trim().toLowerCase() === "size")?.[1]
    const design = Object.entries(r.options ?? {}).find(([k]) => k.trim().toLowerCase() === "design")?.[1]
    const price = mode === "same" ? all : mode === "size" ? (size ? bySize[size] ?? r.price : r.price) : (design ? byDesign[design] ?? r.price : r.price)
    return { ...r, price }
  })
}

const sizeNameOf = (opts: ProductOption[]) => opts.find((o) => o.name.trim().toLowerCase() === "size")?.name
function groupKey(r: VariantDraft, sizeName?: string) {
  if (!sizeName) return r.key
  return JSON.stringify(Object.entries(r.options ?? {}).filter(([k]) => k !== sizeName))
}
function shareWithinGroups(rows: VariantDraft[], sizeName?: string): VariantDraft[] {
  if (!sizeName) return rows
  const sku = new Map<string, string>()
  for (const r of rows) {
    const g = groupKey(r, sizeName)
    if (r.sku.trim() && !sku.has(g)) sku.set(g, r.sku)
  }
  return rows.map((r) => {
    const g = groupKey(r, sizeName)
    return { ...r, sku: r.sku.trim() ? r.sku : sku.get(g) ?? r.sku, }
  })
}

export function variantSummary(rows: VariantDraft[]) {
  const prices = rows.map((r) => Number.parseFloat(r.price)).filter((price) => Number.isFinite(price) && price > 0)
  const stock = rows.reduce((n, r) => n + (Number.parseInt(r.stock, 10) || 0), 0)
  const fmt = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const price = prices.length === 0 ? "—" : Math.min(...prices) === Math.max(...prices) ? fmt(prices[0]) : `${fmt(Math.min(...prices))} – ${fmt(Math.max(...prices))}`
  return { price, stock }
}

/**
 * Option attributes (Design, Color, Size...) with values; every combination becomes a variant row with its own
 * price, stock, SKU and image. Older size-only variants keep the simple editor.
 */
export function VariantOptionsEditor({ rows, onChange, lockStock: lockFromMain = false, preOrder = false, confirmRemovals = true, presets = PRESETS, gallery, savedPhotos = [], onUploadPhoto, onReplacePhoto }: {
  rows: VariantDraft[]; onChange: (rows: VariantDraft[]) => void; lockStock?: boolean; preOrder?: boolean; confirmRemovals?: boolean; presets?: string[]
  /** The product's photos: when given, each variant picks one of them instead of uploading its own */
  gallery?: { file: File; preview: string }[]
  savedPhotos?: string[]
  /** Adds a newly uploaded photo to the gallery; null when it can't (gallery full) */
  onUploadPhoto?: (file: File) => { file: File; preview: string } | null
  /** Cropping swaps a new photo in place (see VariantGroupPhoto) */
  onReplacePhoto?: (old: File, next: File) => { file: File; preview: string } | null
}) {
  // No stock to type: branches (it comes from the Main Supply Office) and pre-orders (it is added
  // when the batch arrives)
  const lockStock = lockFromMain || preOrder
  const legacy = rows.some((r) => !r.options || Object.keys(r.options).length === 0)
  const [initial] = useState(() => deriveOptions(rows))
  const [options, setOptions] = useState<ProductOption[]>(initial.options)
  const [availability, setAvailability] = useState<Availability>(initial.availability)
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})
  const [page, setPage] = useState(0)
  const [overviewPage, setOverviewPage] = useState(0)
  const [initialKeys] = useState(() => new Set(rows.map((row) => row.key)))
  const [switchError, setSwitchError] = useState<string | null>(null)
  const [selectedDesign, setSelectedDesign] = useState("")
  const [selectedColor, setSelectedColor] = useState("")
  const [selectedPhotoGroup, setSelectedPhotoGroup] = useState("")
  const [designQuery, setDesignQuery] = useState("")
  const [newSize, setNewSize] = useState("")
  const [bulkStock, setBulkStock] = useState("")
  const [bulkSizes, setBulkSizes] = useState<Set<string>>(new Set())
  const [bulkError, setBulkError] = useState<string | null>(null)
  const [groupingError, setGroupingError] = useState<string | null>(() =>
    activeOptions(initial.options)[0]?.id !== activeOptions(preferredOptions(initial.options))[0]?.id
      ? "These saved combinations cannot be grouped by design without changing their availability. They remain grouped as before."
      : null,
  )
  const [mode, setMode] = useState<PriceMode>(() => {
    const prices = new Set(rows.map((r) => r.price))
    return rows.length === 0 || prices.size <= 1 ? "same" : "each"
  })
  const [allPrice, setAllPrice] = useState(() => rows[0]?.price ?? "")
  const [sizePrices, setSizePrices] = useState<Record<string, string>>({})
  const [designPrices, setDesignPrices] = useState<Record<string, string>>({})
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({})
  // Finished option sets and items fold into a one-line summary; tap it to edit again
  const [foldedOptions, setFoldedOptions] = useState<Set<string>>(() => new Set(initial.options.map((o) => o.id)))
  const [foldedItems, setFoldedItems] = useState<Set<string>>(() => new Set())
  const toggleIn = (set: Set<string>, id: string, fold: (s: Set<string>) => void) => { const n = new Set(set); if (!n.delete(id)) n.add(id); fold(n) }

  if (legacy) return <><VariantEditor rows={rows} onChange={onChange} lockStock={lockFromMain} confirmRemovals={confirmRemovals} savedPhotos={savedPhotos} /><VariantIncompleteSummary rows={rows} lockStock={lockStock} preOrder={preOrder} confirmRemovals={confirmRemovals} /></>

  const make = (label: string, combo: Record<string, string>) => ({ ...emptyDraft(label), options: combo })

  function apply(next: ProductOption[], av: Availability = availability) {
    let ordered = preferredOptions(next)
    const oldPrimary = activeOptions(options).at(0)
    const newPrimary = activeOptions(ordered).at(0)
    let nextAvailability = av
    const oldActive = activeOptions(options)
    const nextActive = activeOptions(ordered)
    const dimensionsUnchanged = oldActive.length === 3 && nextActive.length === 3
      && ["design", "color", "size"].every((name) => oldActive.some((o) => o.name.trim().toLowerCase() === name) && nextActive.some((o) => o.name.trim().toLowerCase() === name))
    if (dimensionsUnchanged && av === availability) {
      const combos = rows.map((r) => r.options ?? {}).filter((combo) =>
        nextActive.every((o) => o.values.some((v) => v.value === combo[o.name.trim()])))
      const exact = availabilityFor(ordered, combos)
      if (exact) nextAvailability = exact
    }
    if (oldPrimary && newPrimary && oldPrimary.id !== newPrimary.id) {
      const oldFirst = [...next].sort((a, b) => Number(b.id === oldPrimary.id) - Number(a.id === oldPrimary.id))
      const combos = oldFirst.some((o) => o.id === oldPrimary.id && o.values.length)
        ? cartesian(oldFirst, av)
        : rows.map((r) => Object.fromEntries(activeOptions(ordered).map((o) => [o.name.trim(), r.options?.[o.name.trim()] ?? ""])))
      const rebased = availabilityFor(ordered, combos)
      if (!rebased) {
        if (!oldFirst.some((o) => o.id === oldPrimary.id && o.values.length)) {
          setGroupingError("These combinations cannot be regrouped safely. Adjust their availability before removing this option.")
          return
        }
        ordered = oldFirst
        setGroupingError("Some combinations cannot be grouped by design without changing their availability. They remain grouped as before.")
      } else {
        nextAvailability = rebased
        setGroupingError(null)
      }
    } else setGroupingError(null)
    const synced = shareWithinGroups(applyPricing(inheritGroupPhotos(syncVariants(ordered, nextAvailability, rows, make), rows), mode, allPrice, sizePrices, designPrices), sizeNameOf(ordered))
    const oldNames = new Set(activeOptions(options).map((o) => o.name.trim()))
    const addedDimension = activeOptions(ordered).some((o) => !oldNames.has(o.name.trim()))
    if (addedDimension && rows.some((r) => !synced.some((nextRow) => nextRow.key === r.key))) {
      setGroupingError("Add one value for the new option first so existing variant prices, stock and photos can be preserved. You can add more values afterward.")
      return
    }
    setOptions(ordered)
    setAvailability(nextAvailability)
    onChange(synced)
  }

  const addOption = (name = "") => apply([...options, { id: optionId(), name, values: [] }])

  // One Design per uploaded photo, each linked to its photo; Color / Size can then be added per design if wanted
  function designsFromPhotos() {
    if (!gallery?.length) return
    if (rows.length) {
      setGroupingError("Add one Design value first to preserve existing variant prices, stock and photos. Then add the other designs.")
      return
    }
    const design: ProductOption = { id: optionId(), name: "Design", values: gallery.map((_, i) => ({ id: optionId(), value: `Design ${i + 1}` })) }
    const next = [design, ...options.filter((o) => o.name.trim().toLowerCase() !== "design")]
    setOptions(next)
    const synced = shareWithinGroups(applyPricing(syncVariants(next, availability, rows, make), mode, allPrice, sizePrices, designPrices), sizeNameOf(next))
    // Each photo goes to its design's first color only; other colors stay photo-less
    const given = new Set<string>()
    onChange(synced.map((r) => {
      const d = r.options?.Design ?? ""
      const place = Number.parseInt(d.replace(/\D/g, ""), 10) - 1
      const g = place >= 0 ? gallery.at(place) : undefined
      if (!g || r.imageFile || r.imageUrl) return r
      const own = groupKey(r, sizeNameOf(next))
      if (given.has(d) && !given.has(`${d}|${own}`)) return r
      given.add(d); given.add(`${d}|${own}`)
      return { ...r, imageFile: g.file, imageUrl: null, preview: g.preview }
    }))
  }
  const rename = (id: string, name: string) => setOptions(options.map((o) => (o.id === id ? { ...o, name: formatValue("", name) } : o)))
  const commitRename = () => apply(options.map((o) => ({ ...o, name: o.name.trim(), values: sortValues(o.name, o.values) })))

  function toggleAvailable(primaryValueId: string, o: ProductOption, valueId: string) {
    const current = lookUp(availability, primaryValueId)?.[o.id] ?? o.values.map((v) => v.id)
    const list = current.includes(valueId) ? current.filter((x) => x !== valueId) : [...current, valueId]
    apply(options, { ...availability, [primaryValueId]: { ...availability[primaryValueId], [o.id]: list } })
  }

  function addValues(id: string) {
    const typed = (draftValues[id] ?? "").split(",").map((s) => s.trim()).filter(Boolean)
    if (typed.length === 0) return
    pushValues(id, typed)
    setDraftValues({ ...draftValues, [id]: "" })
  }

  function pushValues(id: string, typed: string[], onlyFor?: string) {
    let added: string[] = []
    const next = options.map((o) => {
      if (o.id !== id) return o
      const clean = typed.map((t) => formatValue(o.name, t).trim()).filter(Boolean)
      const have = new Set(o.values.map((v) => v.value.toLowerCase()))
      const fresh = clean.filter((t, i) => !have.has(t.toLowerCase()) && clean.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i)
        .map((value) => ({ id: optionId(), value }))
      const known = onlyFor ? o.values.filter((v) => clean.some((t) => t.toLowerCase() === v.value.toLowerCase())).map((v) => v.id) : []
      added = [...known, ...fresh.map((v) => v.id)]
      return { ...o, values: sortValues(o.name, [...o.values, ...fresh]) }
    })
    if (!onlyFor && activeOptions(options).length === 3 && ["design", "color", "size"].every((name) =>
      activeOptions(options).some((o) => o.name.trim().toLowerCase() === name))) {
      apply(next, availability)
      return
    }
    // New values of a non-first option are available for every item that already has a chosen list
    const oldIds = (options.find((o) => o.id === id)?.values ?? []).map((v) => v.id)
    const first = activeOptions(options).at(0)
    const av: Availability = { ...availability }
    for (const pv of first?.values ?? []) {
      const per = av[pv.id] ?? {}
      if (onlyFor) av[pv.id] = { ...per, [id]: [...new Set([...(per[id] ?? oldIds), ...(pv.id === onlyFor ? added : [])])] }
      else if (lookUp(per, id)) av[pv.id] = { ...per, [id]: [...per[id], ...added] }
    }
    apply(next, av)
  }

  const removeValue = async (id: string, valueId: string) => {
    if (!confirmRemovals || await confirmAction("Remove this option value and its associated variants?")) apply(options.map((o) => (o.id === id ? { ...o, values: o.values.filter((v) => v.id !== valueId) } : o)))
  }
  const removeOption = async (id: string) => {
    if (!confirmRemovals || await confirmAction("Remove this option and its associated variant settings?")) apply(options.filter((o) => o.id !== id))
  }
  const [primary, ...others] = activeOptions(options)
  const designOption = activeOptions(options).find((o) => o.name.trim().toLowerCase() === "design")
  const colorOption = activeOptions(options).find((o) => o.name.trim().toLowerCase() === "color")
  const sizeOption = activeOptions(options).find((o) => o.name.trim().toLowerCase() === "size")
  const focused = activeOptions(options).length === 3 && !!designOption && !!colorOption && !!sizeOption
  const design = designOption?.values.find((v) => v.id === selectedDesign) ?? designOption?.values[0]
  const color = colorOption?.values.find((v) => v.id === selectedColor) ?? colorOption?.values[0]
  // Design (+ Color) without sizes: pick a design, then edit its colors row by row, each with its own photo
  const designOnly = !focused && !!designOption && !sizeOption && designOption.values.length > 0
  const focusedRows = focused && design && color
    ? rows.filter((r) => r.options?.[designOption.name.trim()] === design.value && r.options[colorOption.name.trim()] === color.value)
    : designOnly && design
      ? rows.filter((r) => r.options?.[designOption.name.trim()] === design.value)
      : rows
  const designChoices = designOption && designQuery.trim()
    ? designOption.values.filter((v) => v.id === design?.id || v.value.toLowerCase().includes(designQuery.trim().toLowerCase()))
    : designOption?.values ?? []
  // A photo belongs to one design / color: once picked there, the other pickers hide it until it's removed
  const ownerOf = (r: VariantDraft) => photoGroupKey(r.options) ?? r.key
  const takenElsewhere = (file: File | null, url: string | null, owner: string) =>
    rows.some((o) => ownerOf(o) !== owner && (file ? o.imageFile === file : !o.imageFile && !!url && o.imageUrl === url))
  const mixedSizePrices = mode === "size" && sizeOption
    ? sizeOption.values.filter((value) => new Set(rows.filter((r) => r.options?.[sizeOption.name.trim()] === value.value).map((r) => r.price)).size > 1).map((value) => value.value)
    : []
  const mixedDesignPrices = mode === "design" && designOption
    ? designOption.values.filter((value) => new Set(rows.filter((r) => r.options?.[designOption.name.trim()] === value.value).map((r) => r.price)).size > 1).map((value) => value.value)
    : []
  const selectedBulkRows = focusedRows.filter((r) => bulkSizes.has(r.key))
  // Filled in below once the photo groups are known
  let tableRows = focusedRows
  function switchGroup(next: () => void) {
    const added = focusedRows.filter((row) => !initialKeys.has(row.key))
    if (added.length) {
      const problem = validateDrafts(added, { lockStock, preOrder })
      if (problem) { setSwitchError(problem); return }
    }
    if (bulkStock.trim()) {
      setSwitchError("Apply or clear the bulk stock amount before changing design or color.")
      return
    }
    next()
    setPage(0); setBulkSizes(new Set()); setBulkError(null); setSwitchError(null)
  }
  function addForItem(pvId: string, o: ProductOption) {
    const k = `${pvId}:${o.id}`
    const typed = (draftValues[k] ?? "").split(",").map((s) => s.trim()).filter(Boolean)
    if (typed.length === 0) return
    pushValues(o.id, typed, pvId)
    setDraftValues({ ...draftValues, [k]: "" })
  }
  async function setFocusedSize(value: string, enabled: boolean) {
    if (!designOption || !colorOption || !sizeOption || !design || !color) return
    const clean = formatValue(sizeOption.name, value).trim()
    if (!clean) return
    const existing = sizeOption.values.find((v) => v.value.toLowerCase() === clean.toLowerCase())
    const size = existing?.value ?? clean
    const next = existing ? options : options.map((o) => o.id === sizeOption.id
      ? { ...o, values: sortValues(o.name, [...o.values, { id: optionId(), value: size }]) } : o)
    const combo = { [designOption.name.trim()]: design.value, [colorOption.name.trim()]: color.value, [sizeOption.name.trim()]: size }
    const matches = (r: VariantDraft) => Object.entries(combo).every(([name, v]) => r.options?.[name] === v)
    if (!enabled && confirmRemovals && !(await confirmAction(`Remove ${size} for ${design.value} / ${color.value}? Its variant will be removed when saved.`))) return
    const combos = rows.filter((r) => !matches(r)).map((r) => r.options ?? {})
    if (enabled) combos.push(combo)
    const av = availabilityFor(next, combos)
    if (!av) { setGroupingError("Could not update this combination without changing other variants."); return }
    setGroupingError(null)
    setOptions(next)
    setAvailability(av)
    onChange(shareWithinGroups(applyPricing(inheritGroupPhotos(syncVariants(next, av, rows, make), rows), mode, allPrice, sizePrices, designPrices), sizeNameOf(next)))
  }
  function changePricing(nextMode: PriceMode, all = allPrice, bySize = sizePrices, byDesign = designPrices) {
    setMode(nextMode); setAllPrice(all); setSizePrices(bySize); setDesignPrices(byDesign)
    onChange(applyPricing(rows, nextMode, all, bySize, byDesign))
  }
  function selectPricing(nextMode: PriceMode) {
    const option = nextMode === "size" ? sizeOption : nextMode === "design" ? designOption : undefined
    if (!option) { changePricing(nextMode); return }
    const inferred: Record<string, string> = {}
    for (const value of option.values) {
      const prices = new Set(rows.filter((r) => r.options?.[option.name.trim()] === value.value).map((r) => r.price))
      if (prices.size === 1) inferred[value.value] = [...prices][0]
    }
    if (nextMode === "size") changePricing(nextMode, allPrice, inferred)
    else changePricing(nextMode, allPrice, sizePrices, inferred)
  }
  const sizeName = sizeNameOf(options)
  const photoGroups = new Map<string, { label: string; rows: VariantDraft[] }>()
  for (const row of rows) {
    const key = photoGroupKey(row.options)
    if (!key) continue
    const label = [designOption, colorOption].map((o) => o && row.options?.[o.name.trim()]).filter(Boolean).join(" / ")
    const group = photoGroups.get(key) ?? { label, rows: [] }
    group.rows.push(row)
    photoGroups.set(key, group)
  }
  const selectedGroupKey = photoGroups.has(selectedPhotoGroup) ? selectedPhotoGroup : photoGroups.keys().next().value
  const selectedGroup = selectedGroupKey ? photoGroups.get(selectedGroupKey) : undefined
  // Several colors (or designs) without the design picker: the table shows the chosen one only, so
  // its photo and its sizes are on screen together instead of every color mixed in one list
  if (!focused && !designOnly && selectedGroup && photoGroups.size > 1) tableRows = focusedRows.filter((r) => photoGroupKey(r.options) === selectedGroupKey)
  const pageCount = Math.max(1, Math.ceil(tableRows.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const visibleRows = tableRows.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)
  const hasUngroupedPhotos = rows.some((row) => !photoGroupKey(row.options))
  const overviewGroups = [...photoGroups.values()]
  const overviewPages = Math.max(1, Math.ceil(overviewGroups.length / PAGE_SIZE))
  const safeOverviewPage = Math.min(overviewPage, overviewPages - 1)
  const groupPhoto = (label: string, group: VariantDraft[]) => <VariantGroupPhoto key={label} label={label} group={group} gallery={gallery} savedPhotos={savedPhotos} confirmRemovals={confirmRemovals} onUploadPhoto={onUploadPhoto} onReplacePhoto={onReplacePhoto}
    isTaken={(photo) => !!group[0] && takenElsewhere(photo.imageFile ?? null, photo.imageUrl ?? null, ownerOf(group[0]))}
    onApply={(photo) => {
      const keys = new Set(group.map((r) => r.key))
      onChange(rows.map((r) => keys.has(r.key) ? { ...r, ...photo } : r))
    }} />
  const withoutSize = (r: VariantDraft) => Object.fromEntries(Object.entries(r.options ?? {}).filter(([k]) => k !== sizeName))
  const update = (key: string, patch: Partial<VariantDraft>) => {
    const target = rows.find((r) => r.key === key)
    const skuGroup = target && "sku" in patch ? groupKey(target, sizeName) : null
      onChange(rows.map((r) => (
      r.key === key || (skuGroup !== null && groupKey(r, sizeName) === skuGroup)
        ? { ...r, ...patch } : r)))
  }
  const suggestAll = () => onChange(shareWithinGroups(rows.map((r) => (r.sku.trim() ? r : { ...r, sku: suggestSku(withoutSize(r)) })), sizeName))
  const firstSku = new Map<string, string>()
  for (const r of rows) {
    if (!firstSku.has(groupKey(r, sizeName))) firstSku.set(groupKey(r, sizeName), r.key)
  }
  // Design, Color, ... then Size last, each in its own column
  const columns = activeOptions(options).map((o) => o.name).sort((a, b) => Number(a === sizeName) - Number(b === sizeName))
  // With a design picked above, its column is redundant (unless it's the only option)
  const tableColumns = designOnly && columns.length > 1 ? columns.filter((c) => c !== designOption.name) : columns
  const photoControls = (r: VariantDraft) => (
    <div className="flex flex-wrap items-center gap-1">
      <input ref={(el) => { fileRefs.current[r.key] = el }} type="file" accept="image/*" className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ""
          if (!f) return
          const added = onUploadPhoto ? onUploadPhoto(f) : { file: f, preview: URL.createObjectURL(f) }
          if (added) update(r.key, { imageFile: added.file, imageUrl: null, preview: added.preview })
        }} />
      {(gallery || savedPhotos.length > 0) ? (
        <>
          {savedPhotos.map((url, i) => takenElsewhere(null, url, ownerOf(r)) ? null : (
            <button key={url} type="button" aria-label={`Use saved photo ${i + 1} for ${r.size}`} aria-pressed={r.imageUrl === url && !r.imageFile}
              onClick={() => { void (async () => {
                if (r.imageUrl === url && !r.imageFile && confirmRemovals && !(await confirmAction("Remove this photo from the variant? It will stay in the product gallery."))) return
                update(r.key, r.imageUrl === url && !r.imageFile ? { imageFile: null, imageUrl: null, preview: null } : { imageFile: null, imageUrl: url, preview: url })
              })() }} className={cn("size-8 shrink-0 overflow-hidden rounded-md border-2", r.imageUrl === url && !r.imageFile ? "border-primary" : "border-border hover:border-primary/60")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          {(gallery ?? []).map((g, i) => takenElsewhere(g.file, null, ownerOf(r)) ? null : (
            <button key={g.preview} type="button" aria-label={`Use photo ${i + 1} for ${r.size}`} aria-pressed={r.imageFile === g.file}
              onClick={() => { void (async () => {
                if (r.imageFile === g.file && confirmRemovals && !(await confirmAction("Remove this photo from the variant? It will stay in the product gallery."))) return
                update(r.key, r.imageFile === g.file ? { imageFile: null, imageUrl: null, preview: null } : { imageFile: g.file, imageUrl: null, preview: g.preview })
              })() }} className={cn("size-8 shrink-0 overflow-hidden rounded-md border-2", r.imageFile === g.file ? "border-primary" : "border-border hover:border-primary/60")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.preview} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          <button type="button" onClick={() => fileRefs.current[r.key]?.click()} aria-label={`Upload a photo for ${r.size}`}
            className="flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-background hover:border-primary/50"><ImagePlus className="size-4 text-muted-foreground/60" /></button>
          {!gallery && (!!r.imageFile || !!(r.imageUrl && !savedPhotos.includes(r.imageUrl))) && (
            <>
              {r.preview && <span className="size-8 overflow-hidden rounded-md border border-primary">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={r.preview} alt="Current variant photo" className="h-full w-full object-cover" />
              </span>}
              <button type="button" onClick={() => { void (async () => { if (!confirmRemovals || await confirmAction("Remove this variant photo?")) update(r.key, { imageFile: null, imageUrl: null, preview: null }) })() }}
                aria-label={`Remove photo for ${r.size}`} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive"><X className="size-4" /></button>
            </>
          )}
        </>
      ) : (
        <button type="button" onClick={() => fileRefs.current[r.key]?.click()} aria-label={`Image for ${r.size}`}
          className="flex size-9 items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-background hover:border-primary/50">
          {r.preview
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={r.preview} alt="" className="h-full w-full object-cover" />
            : <ImagePlus className="size-4 text-muted-foreground/60" />}
        </button>
      )}
      {!gallery && (!!r.imageFile || !!r.imageUrl) && (
        <button type="button" onClick={() => { void (async () => { if (!confirmRemovals || await confirmAction("Remove this variant photo?")) update(r.key, { imageFile: null, imageUrl: null, preview: null }) })() }}
          aria-label={`Remove photo for ${r.size}`} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive"><X className="size-4" /></button>
      )}
    </div>
  )

  const { price, stock } = variantSummary(rows)
  const sizePagination = pageCount > 1 && <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground" aria-label="Size pages">
    <span>Sizes {safePage * PAGE_SIZE + 1}–{Math.min(focusedRows.length, (safePage + 1) * PAGE_SIZE)} of {focusedRows.length} · Page {safePage + 1} of {pageCount}</span>
    <div className="flex gap-1">
      <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button>
      <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Next</Button>
    </div>
  </div>
  const unused = presets.filter((p) => !options.some((o) => o.name.trim().toLowerCase() === p.toLowerCase()))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {options.map((o) => foldedOptions.has(o.id) && o.name.trim() && o.values.length > 0 ? (
          <div key={o.id} className="flex items-center gap-1 rounded-xl border border-border bg-muted/20 pr-1.5">
            <button type="button" aria-expanded={false} onClick={() => toggleIn(foldedOptions, o.id, setFoldedOptions)} className="flex min-w-0 flex-1 items-center gap-2 p-2.5 text-left text-xs">
              <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
              <span className="font-semibold">{o.name.trim()}</span>
              <span className="shrink-0 text-muted-foreground">({o.values.length})</span>
              <span className="truncate text-muted-foreground">{o.values.map((v) => v.value).join(", ")}</span>
            </button>
            <button type="button" onClick={() => { void removeOption(o.id) }} aria-label={`Remove ${o.name}`} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive"><X className="size-4" /></button>
          </div>
        ) : (
          <div key={o.id} className="rounded-xl border border-border bg-muted/20 p-2.5">
            <div className="flex items-center gap-2">
              <Input value={o.name} readOnly={focused} onChange={(e) => rename(o.id, e.target.value)} onBlur={commitRename} placeholder="Option name, e.g. Color" aria-label="Option name" className="h-8 text-xs font-medium" />
              <button type="button" onClick={() => { void removeOption(o.id) }} aria-label={`Remove ${o.name || "option"}`} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive">
                <X className="size-4" />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {o.values.map((v) => (
                <Badge key={v.id} variant="secondary" className="gap-1 pr-1">
                  {v.value}
                  <button type="button" onClick={() => { void removeValue(o.id, v.id) }} aria-label={`Remove ${v.value}`} className="rounded-full p-0.5 hover:bg-background"><X className="size-3" /></button>
                </Badge>
              ))}
              <Input value={draftValues[o.id] ?? ""} onChange={(e) => setDraftValues({ ...draftValues, [o.id]: formatValue(o.name, e.target.value) })}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addValues(o.id) } }} onBlur={() => addValues(o.id)}
                placeholder="Add value, press Enter" aria-label={`Add ${o.name || "option"} value`} className="h-7 w-40 text-xs" />
            </div>
            {lookUp(VALUE_PRESETS, o.name.trim().toLowerCase()) && (
              <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                Quick add:
                {VALUE_PRESETS[o.name.trim().toLowerCase()].filter((p) => !o.values.some((v) => v.value.toLowerCase() === p.toLowerCase())).map((p) => (
                  <button key={p} type="button" onClick={() => pushValues(o.id, [p])} className="rounded-full border border-border px-2 py-0.5 hover:bg-muted">+ {p}</button>
                ))}
                <button type="button" onClick={() => pushValues(o.id, VALUE_PRESETS[o.name.trim().toLowerCase()])} className="rounded-full px-2 py-0.5 font-medium text-primary hover:underline">Add all</button>
              </div>
            )}
            {o.name.trim() && o.values.length > 0 && (
              <button type="button" onClick={() => toggleIn(foldedOptions, o.id, setFoldedOptions)} className="mt-2 inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground hover:bg-primary/85"><Check className="size-3" />Done</button>
            )}
          </div>
        ))}
        <div className="flex flex-wrap gap-1.5">
          {gallery && gallery.length > 1 && !options.some((o) => o.name.trim().toLowerCase() === "design") && (
            <Button type="button" size="sm" onClick={designsFromPhotos} className="h-7 gap-1 text-xs"><Sparkles className="size-3" />Make {gallery.length} designs from my {gallery.length} photos</Button>
          )}
          {unused.map((p) => (
            <Button key={p} type="button" variant="outline" size="sm" onClick={() => addOption(p)} className="h-7 gap-1 text-xs"><Plus className="size-3" />{p}</Button>
          ))}
          <Button type="button" variant="ghost" size="sm" onClick={() => addOption()} className="h-7 gap-1 text-xs"><Plus className="size-3" />Custom option</Button>
        </div>
      </div>

      {!focused && others.length > 0 && (
        <div className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-xl border border-border p-2.5">
          <p className="text-xs font-semibold">Available options for each {primary.name.trim().toLowerCase()}</p>
          <p className="text-[11px] text-muted-foreground">Choose the options available for each {primary.name.trim().toLowerCase()}. Highlighted values are available; tap a value to change it.</p>
          {primary.values.map((pv) => (
            <div key={pv.id} className="rounded-lg bg-muted/30 p-2">
              <button type="button" aria-expanded={!foldedItems.has(pv.id)} onClick={() => toggleIn(foldedItems, pv.id, setFoldedItems)} className="flex w-full items-center gap-1.5 text-left text-xs font-semibold">
                <ChevronDown className={foldedItems.has(pv.id) ? "size-4 shrink-0 -rotate-90 text-muted-foreground" : "size-4 shrink-0 text-muted-foreground"} />
                {(() => {
                  const photo = rows.find((r) => r.options?.[primary.name.trim()] === pv.value && (!!r.preview || !!r.imageUrl))
                  // eslint-disable-next-line @next/next/no-img-element
                  return photo && <img src={firstFilled(photo.preview, photo.imageUrl, "")} alt="" className="size-8 rounded-md object-cover" />
                })()}
                {pv.value}
                {foldedItems.has(pv.id) && (
                  <span className="truncate font-normal text-muted-foreground">
                    {others.map((o) => `${(lookUp(availability, pv.id)?.[o.id] ?? o.values.map((v) => v.id)).length} ${o.name.trim().toLowerCase()}`).join(" · ")}
                  </span>
                )}
              </button>
              {!foldedItems.has(pv.id) && others.map((o) => (
                <div key={o.id} className="mb-1 mt-1 flex flex-wrap items-center gap-1 last:mb-0">
                  <span className="w-14 shrink-0 text-[11px] text-muted-foreground">{o.name.trim()}</span>
                  {o.values.map((v) => {
                    const on = lookUp(availability, pv.id)?.[o.id] ? availability[pv.id][o.id].includes(v.id) : true
                    return (
                      <button key={v.id} type="button" aria-pressed={on} onClick={() => { void (async () => {
                        if (!on || !confirmRemovals || await confirmAction(`Make "${v.value}" unavailable for "${pv.value}"? Its associated variants will be removed when saved.`)) toggleAvailable(pv.id, o, v.id)
                      })() }}
                        className={on ? "rounded-full border border-primary bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary" : "rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground line-through"}>
                        {v.value}
                      </button>
                    )
                  })}
                  <Input value={draftValues[`${pv.id}:${o.id}`] ?? ""} onChange={(e) => setDraftValues({ ...draftValues, [`${pv.id}:${o.id}`]: formatValue(o.name, e.target.value) })}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addForItem(pv.id, o) } }} onBlur={() => addForItem(pv.id, o)}
                    placeholder={`+ ${o.name.trim().toLowerCase()}`} aria-label={`Add ${o.name.trim()} for ${pv.value}`} className="h-6 w-24 text-[11px]" />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {groupingError && <p role="alert" className="text-xs text-destructive">{groupingError}</p>}

      {(rows.length > 0 || focused) && (
        <div className="flex flex-col gap-2">
          {rows.length > 0 && <div className="flex flex-col gap-2 rounded-xl border border-border p-2.5">
            <p className="text-xs font-medium">Pricing</p>
            <div role="radiogroup" aria-label="Pricing" className="flex flex-wrap gap-1.5">
              {([["same", "Same price for all"], ...(designOption ? [["design", "Price per design"]] : []), ...(sizeOption ? [["size", "Price per size"]] : []), ["each", "Price per combination"]] as [PriceMode, string][]).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => selectPricing(v)}
                  className={mode === v ? "rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-medium text-primary" : "rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-muted"}>{l}</button>
              ))}
            </div>
            {mode === "same" && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">Every variant costs ₱</span>
                <Input type="number" min="0" step="0.01" value={allPrice} onChange={(e) => changePricing("same", e.target.value)} aria-label="Price for all variants" className="h-8 w-28 text-xs" />
              </div>
            )}
            {mode === "size" && sizeOption && !focused && (
              <div className="flex flex-wrap gap-2">
                {sizeOption.values.map((v) => (
                  <label key={v.id} className="flex items-center gap-1.5 text-xs">
                    <span className="w-10 font-medium">{v.value}</span>
                    <span className="text-muted-foreground">₱</span>
                    <Input type="number" min="0" step="0.01" value={sizePrices[v.value] ?? ""} onChange={(e) => changePricing("size", allPrice, { ...sizePrices, [v.value]: e.target.value })} aria-label={`Price for size ${v.value}`} className="h-8 w-24 text-xs" />
                  </label>
                ))}
              </div>
            )}
            {mode === "size" && focused && <p className="text-[11px] text-muted-foreground">Edit a price below to apply it to that size across all designs and colors.</p>}
            {mixedSizePrices.length > 0 && <p role="status" className="text-xs text-destructive">Existing prices differ for {mixedSizePrices.join(", ")}. Enter a price for each of those sizes to make it the same across designs and colors; existing prices are kept until you do.</p>}
            {mode === "design" && designOption && <>
              <p className="text-[11px] text-muted-foreground">One price per design applies to all of its colors and sizes. Existing prices stay unchanged until you enter a price.</p>
              <div className="flex flex-wrap gap-2">
                {designOption.values.map((v) => (
                  <label key={v.id} className="flex items-center gap-1.5 text-xs">
                    <span>{v.value} ₱</span>
                    <Input type="number" min="0" step="0.01" value={designPrices[v.value] ?? ""} onChange={(e) => changePricing("design", allPrice, sizePrices, { ...designPrices, [v.value]: e.target.value })} aria-label={`Price for design ${v.value}`} placeholder={mixedDesignPrices.includes(v.value) ? "Different prices" : "Enter price"} className="h-8 w-28 text-xs" />
                  </label>
                ))}
              </div>
              {mixedDesignPrices.length > 0 && <p role="status" className="text-xs text-destructive">Existing prices differ for {mixedDesignPrices.join(", ")}. Enter a price to make them the same for that design.</p>}
            </>}
            {mode === "each" && <p className="text-[11px] text-muted-foreground">Enter a price on each variant row below.</p>}
          </div>}
          {!focused && <div className="rounded-lg bg-muted/30 p-2 text-[11px] leading-relaxed text-muted-foreground">
            <p><span className="font-medium text-foreground">How this works:</span> every row below is one thing a buyer can order, e.g. Seal / Black / L.</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li><span className="font-medium text-foreground">Price</span>: what the buyer pays. <span className="font-medium text-foreground">Stock</span>: how many you have of that exact row.</li>
              <li><span className="font-medium text-foreground">Photo</span>: {photoGroups.size ? "choose one for each design and/or color below" : "choose or upload one for each variant"}. Optional.</li>
              <li><span className="font-medium text-foreground">SKU</span>: your own item code. Optional{sizeName ? "; sizes of the same design share one" : ""}.</li>
            </ul>
          </div>}
          {focused && design && color && (
            <section className="space-y-3 rounded-xl border border-border p-3" aria-label="Sizes, stock and photos">
              <div>
                <p className="text-sm font-semibold">Sizes, stock and photos</p>
                <p className="text-xs text-muted-foreground">Choose a design and color, then select its available sizes and enter their details below.</p>
              </div>
              <details className="rounded-lg bg-muted/40 p-2.5 text-xs leading-relaxed text-muted-foreground">
                <summary className="cursor-pointer font-semibold text-foreground">How to enter sizes, stock and photos</summary>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  <li>Choose a design and color. Tap a size to select it; tap it again to remove it from this combination. A design or color is saved only when it has at least one selected size.</li>
                  <li>{lockStock ? lockFromMain ? "Stock comes from the Main Supply Office." : "Pre-orders have no stock yet: it is added when the batch arrives (Orders → Pre-order stock arrived)." : "Enter stock for each size, or select sizes in the bulk stock section and apply one quantity to them. Bulk selection does not change which sizes are available. Use 0 for sold out."}</li>
                  <li>Enter the selling price using the pricing choice above. SKU is an optional item code shared by this design and color.</li>
                  <li>Choose or upload a photo for the selected design and color. It applies to all its sizes; repeat for other designs and colors. Photos are optional.</li>
                </ol>
              </details>
              <details className="rounded-lg border border-border p-2.5">
                <summary className="cursor-pointer text-xs font-semibold">View all designs, colors, sizes and photos</summary>
                <p className="mt-1 text-[11px] text-muted-foreground">Preview only. This includes changes in this editor; save the product to keep them.</p>
                {overviewGroups.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">No sizes selected yet.</p> : <>
                  <ul className="mt-2 space-y-2">
                    {overviewGroups.slice(safeOverviewPage * PAGE_SIZE, (safeOverviewPage + 1) * PAGE_SIZE).map((group) => {
                      const photo = group.rows[0]
                      const mixed = group.rows.some((row) => row.imageFile !== photo.imageFile || (!row.imageFile && row.imageUrl !== photo.imageUrl))
                      return <li key={photoGroupKey(photo.options)} className="flex gap-2 rounded-lg bg-muted/30 p-2">
                        {photo.preview && !mixed
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={photo.preview} alt="" className="size-10 shrink-0 rounded object-cover" />
                          : <span className="flex size-10 shrink-0 items-center justify-center rounded bg-muted text-[10px] text-muted-foreground">{mixed ? "Mixed" : "No photo"}</span>}
                        <div className="min-w-0 text-xs">
                          <p className="font-semibold">{group.label}</p>
                          <p className="text-muted-foreground">Sizes: {group.rows.map((row) => row.options?.[sizeOption.name.trim()] ?? row.size).join(", ")}</p>
                          <p className="text-muted-foreground">{mixed ? "Different photos" : photo.imageFile || photo.imageUrl ? "Photo assigned" : "No photo assigned"}</p>
                          {group.rows.some((row) => !Number.isFinite(Number.parseFloat(row.price)) || Number.parseFloat(row.price) < 0.01) && <p className="text-destructive">Price needed: {group.rows.filter((row) => !Number.isFinite(Number.parseFloat(row.price)) || Number.parseFloat(row.price) < 0.01).map((row) => row.options?.[sizeOption.name.trim()] ?? row.size).join(", ")}</p>}
                        </div>
                      </li>
                    })}
                  </ul>
                  {overviewPages > 1 && <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                    <span>Groups {safeOverviewPage * PAGE_SIZE + 1}–{Math.min(overviewGroups.length, (safeOverviewPage + 1) * PAGE_SIZE)} of {overviewGroups.length} · Page {safeOverviewPage + 1} of {overviewPages}</span>
                    <div className="flex gap-1"><Button type="button" variant="outline" size="sm" disabled={safeOverviewPage === 0} onClick={() => setOverviewPage(safeOverviewPage - 1)}>Previous</Button><Button type="button" variant="outline" size="sm" disabled={safeOverviewPage === overviewPages - 1} onClick={() => setOverviewPage(safeOverviewPage + 1)}>Next</Button></div>
                  </div>}
                </>}
              </details>
              <p className="rounded-lg bg-muted/40 p-2 text-xs text-muted-foreground">Changes stay in this editor when you switch groups, but are not saved yet. {confirmRemovals ? "Select Save sizes below to save them." : "Save or submit the product to keep them."}</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-medium">Design
                  <select value={design.id} onChange={(e) => { const value = e.target.value; switchGroup(() => setSelectedDesign(value)) }} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm">
                    {designOption.values.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
                  </select>
                </label>
                <label className="text-xs font-medium">Color
                  <select value={color.id} onChange={(e) => { const value = e.target.value; switchGroup(() => setSelectedColor(value)) }} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm">
                    {colorOption.values.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
                  </select>
                </label>
              </div>
              {switchError && <p role="alert" className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">{switchError}</p>}
              <div>
                <p className="mb-1 text-xs font-medium">Available sizes <span className="font-normal text-muted-foreground">(selected sizes have a check)</span></p>
                <div className="flex flex-wrap gap-1.5" aria-label={`Sizes for ${design.value}, ${color.value}`}>
                  {sizeOption.values.map((v) => {
                    const enabled = focusedRows.some((r) => r.options?.[sizeOption.name.trim()] === v.value)
                    return <button key={v.id} type="button" aria-pressed={enabled} onClick={() => { void setFocusedSize(v.value, !enabled) }}
                      className={enabled ? "rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-medium text-primary" : "rounded-full border border-border px-3 py-1 text-xs text-muted-foreground"}>
                      {enabled ? "✓ " : ""}{v.value}
                    </button>
                  })}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Input value={newSize} onChange={(e) => setNewSize(formatValue(sizeOption.name, e.target.value))}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (newSize.trim()) { void setFocusedSize(newSize, true); setNewSize("") } } }}
                  placeholder="Add a size" aria-label={`Add a size for ${design.value}, ${color.value}`} className="h-8 max-w-40 text-xs" />
                <button type="button" disabled={!newSize.trim()} onClick={() => { void setFocusedSize(newSize, true); setNewSize("") }}
                  className="rounded-lg border border-border px-3 py-2 text-xs font-semibold disabled:opacity-50">Add size</button>
              </div>
              {!focusedRows.length && <p className="text-xs text-muted-foreground">No sizes selected for this design and color. Select a size above to add its details.</p>}
              {!lockStock && focusedRows.length > 0 && (
                <div className="space-y-2 rounded-lg bg-muted/30 p-2.5">
                  <p className="text-xs font-semibold">Bulk stock for {design.value} / {color.value}</p>
                  <div className="flex flex-wrap items-end gap-2">
                  <label className="text-xs text-muted-foreground">Stock per selected size
                    <Input type="number" min="0" step="1" value={bulkStock} onChange={(e) => { setBulkStock(e.target.value); setBulkError(null) }} className="mt-1 h-8 w-28 text-xs" />
                  </label>
                  <button type="button" onClick={() => {
                    if (!/^\d+$/.test(bulkStock) || !Number.isSafeInteger(Number(bulkStock))) { setBulkError("Enter a whole number of items."); return }
                    if (!selectedBulkRows.length) { setBulkError("Select at least one size for bulk stock."); return }
                    const keys = new Set(selectedBulkRows.map((r) => r.key))
                    onChange(rows.map((r) => keys.has(r.key) ? { ...r, stock: bulkStock } : r))
                    setBulkStock(""); setBulkError(null)
                  }} className="h-8 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">Apply to these sizes</button>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Select sizes for this stock update (separate from available sizes):</p>
                    <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Sizes for bulk stock">
                      {focusedRows.map((r) => <button key={r.key} type="button" aria-pressed={bulkSizes.has(r.key)} onClick={() => {
                        const next = new Set(bulkSizes)
                        if (!next.delete(r.key)) next.add(r.key)
                        setBulkSizes(next); setBulkError(null)
                      }} className={bulkSizes.has(r.key) ? "rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-medium text-primary" : "rounded-full border border-border px-3 py-1 text-xs text-muted-foreground"}>
                        {bulkSizes.has(r.key) ? "✓ " : "+ "}{r.options?.[sizeOption.name.trim()]}
                      </button>)}
                      <button type="button" onClick={() => { setBulkSizes(new Set(focusedRows.map((r) => r.key))); setBulkError(null) }} className="px-2 text-xs font-medium text-primary hover:underline">Select all</button>
                      <button type="button" onClick={() => { setBulkSizes(new Set()); setBulkError(null) }} className="px-2 text-xs text-muted-foreground hover:underline">Clear</button>
                    </div>
                  </div>
                  {bulkError && <p role="alert" className="text-xs text-destructive">{bulkError}</p>}
                </div>
              )}
              {focusedRows.length > 0 && <>
                {groupPhoto(`${design.value} / ${color.value}`, focusedRows)}
                <p className="text-xs text-muted-foreground">
                  {lockStock ? lockFromMain ? "Stock comes from the Main Supply Office." : "Pre-orders have no stock yet: it is added when the batch arrives (Orders → Pre-order stock arrived)." : "Enter stock for each size; 0 means sold out."}
                </p>
                <label className="block text-xs text-muted-foreground">SKU for this design and color (optional)
                  <Input value={focusedRows[0].sku} onChange={(e) => update(focusedRows[0].key, { sku: e.target.value })} placeholder={suggestSku(withoutSize(focusedRows[0]))} aria-label={`SKU for ${design.value} / ${color.value}`} className="mt-1 h-8 max-w-48 text-xs" />
                </label>
                {new Set(focusedRows.map((r) => r.sku)).size > 1 && <p className="text-xs text-muted-foreground">Existing sizes have different SKUs. Editing this field applies the new SKU to all these sizes.</p>}
                <div className="divide-y divide-border rounded-lg border border-border">
                  {visibleRows.map((r) => {
                    const size = r.options?.[sizeOption.name.trim()] ?? ""
                    return <div key={r.key} className="flex flex-wrap items-end gap-x-3 gap-y-2 p-2">
                      <span className="w-10 self-center text-sm font-semibold">{size}</span>
                      <label className="text-xs text-muted-foreground">Stock
                        {lockStock ? <span className="mt-1 flex h-8 items-center text-xs">{lockFromMain ? `From Main: ${r.id ? r.stock || 0 : "pending"}` : "None yet"}</span>
                          : <Input type="number" min="0" step="1" value={r.stock} onChange={(e) => update(r.key, { stock: e.target.value })} aria-label={`Stock for ${r.size}`} className="mt-1 h-8 w-20 text-xs" />}
                      </label>
                      <label className="text-xs text-muted-foreground">Price (₱)
                        <Input type="number" min="0" step="0.01" value={r.price} onChange={(e) => mode === "size" ? changePricing("size", allPrice, { ...sizePrices, [size]: e.target.value }) : update(r.key, { price: e.target.value })} aria-label={`Price for ${r.size}`} disabled={mode === "same" || mode === "design"} className="mt-1 h-8 w-24 text-xs" />
                      </label>
                    </div>
                  })}
                </div>
                {sizePagination}
              </>}
            </section>
          )}
          {designOnly && design && <section className="space-y-2" aria-label="Choose a design">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-xs font-medium">Choose design
                <select value={design.id} onChange={(e) => { setSelectedDesign(e.target.value); setPage(0) }} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm">
                  {designChoices.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
                </select>
              </label>
              {designOption.values.length > 8 && (
                <Input value={designQuery} onChange={(e) => setDesignQuery(e.target.value)} placeholder="Search designs" aria-label="Search designs" className="h-9 w-40 text-xs" />
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {colorOption ? <>Showing the colors of <span className="font-semibold text-foreground">{design.value}</span>. Pick a photo for each color; a photo used by one design or color is hidden from the others until you remove it.</>
                : <>Pick a photo for <span className="font-semibold text-foreground">{design.value}</span>. A photo used by one design is hidden from the others until you remove it.</>}
            </p>
          </section>}
          {!focused && !designOnly && selectedGroup && <section className="space-y-2" aria-label="Photos by design and color">
            {photoGroups.size > 1 && <div>
              <p className="text-xs font-medium">Set up one at a time <span className="font-normal text-muted-foreground">· tap a {colorOption ? "color" : "group"} to see its photo, sizes, prices and stock</span></p>
              <div className="mt-1.5 flex flex-wrap gap-1.5" role="tablist" aria-label="Choose design or color">
                {[...photoGroups].map(([key, group]) => {
                  const on = key === selectedGroupKey
                  const ready = group.rows.every((r) => r.price !== "" && (lockStock || r.stock !== ""))
                  return (
                    <button key={key} type="button" role="tab" aria-selected={on} onClick={() => { setSelectedPhotoGroup(key); setPage(0) }}
                      className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:border-primary/50")}>
                      {group.label}
                      <span className={cn("rounded-full px-1.5 text-[10px]", on ? "bg-primary-foreground/20" : ready ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300")}>
                        {ready ? "✓" : `${group.rows.length} size${group.rows.length === 1 ? "" : "s"}`}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>}
            {groupPhoto(selectedGroup.label, selectedGroup.rows)}
          </section>}
          {!focused && <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[560px] text-xs">
              <thead className="bg-muted/40 text-left text-muted-foreground">
                <tr>
                  {tableColumns.map((c) => <th key={c} className="p-2 font-medium">{c}</th>)}
                  <th className="p-2 font-medium">Price (₱) *</th>
                  <th className="p-2 font-medium">Stock{lockStock ? "" : " *"}</th>
                  <th className="p-2 font-medium">SKU</th>
                  {(designOnly || !selectedGroup || hasUngroupedPhotos) && <th className="p-2 font-medium">Photo</th>}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={r.key} className="border-t border-border">
                    {tableColumns.map((c) => <td key={c} className="p-2 font-medium">{r.options?.[c] ?? "—"}</td>)}
                    <td className="p-2"><Input type="number" min="0" step="0.01" value={r.price} onChange={(e) => update(r.key, { price: e.target.value })} aria-label={`Price for ${r.size}`} disabled={mode !== "each"} className="h-8 w-24 text-xs" /></td>
                    <td className="p-2">
                      {lockStock
                        ? <span className="text-muted-foreground" title={lockFromMain ? "Stock comes from the Main Supply Office" : "Pre-order: stock is added when the batch arrives"}>{lockFromMain ? (r.id ? r.stock || 0 : "from Main") : "none yet"}</span>
                        : <Input type="number" min="0" step="1" value={r.stock} onChange={(e) => update(r.key, { stock: e.target.value })} aria-label={`Stock for ${r.size}`} className="h-8 w-20 text-xs" />}
                    </td>
                    <td className="p-2"><Input value={r.sku} onChange={(e) => update(r.key, { sku: e.target.value })} placeholder={suggestSku(withoutSize(r))} aria-label={`SKU for ${r.size}`} className={cn("h-8 w-32 text-xs", firstSku.get(groupKey(r, sizeName)) !== r.key && "opacity-60")} readOnly={firstSku.get(groupKey(r, sizeName)) !== r.key} /></td>
                    {(designOnly || !selectedGroup || hasUngroupedPhotos) && <td className="p-2">{designOnly || !photoGroupKey(r.options) ? photoControls(r) : null}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
          {!focused && pageCount > 1 && (
            <nav aria-label="Variant pages" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground">
              <span>{tableRows === focusedRows ? "Variants" : `${selectedGroup?.label ?? ""} sizes`} <span className="font-semibold text-foreground">{safePage * PAGE_SIZE + 1}–{Math.min(tableRows.length, (safePage + 1) * PAGE_SIZE)}</span> of {tableRows.length} · page {safePage + 1} of {pageCount}</span>
              <div className="flex gap-1.5">
                <Button type="button" variant="outline" size="sm" className="h-8 px-3 text-xs" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button>
                <Button type="button" size="sm" className="h-8 px-3 text-xs" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Next</Button>
              </div>
            </nav>
          )}
          {!focused && !lockStock && tableRows.length > 1 && <SameForAll label={`Same stock for all ${tableRows.length}`} onApply={(v) => {
            const keys = new Set(tableRows.map((r) => r.key))
            onChange(rows.map((r) => keys.has(r.key) ? { ...r, stock: v } : r))
          }} />}
          {rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={suggestAll} className="h-7 gap-1 text-xs"><Sparkles className="size-3" />Suggest SKUs</Button>
            <p className="text-[11px] text-muted-foreground">{cartesian(options, availability).length} variants · {stock} in stock · {price}</p>
          </div>}
        </div>
      )}
      <VariantIncompleteSummary rows={rows} lockStock={lockStock} preOrder={preOrder} confirmRemovals={confirmRemovals} />
    </div>
  )
}

/** One number applied to every row at once (e.g. 20 sizes with the same stock), instead of typing it 20 times */
function SameForAll({ label, onApply }: { label: string; onApply: (value: string) => void }) {
  const [value, setValue] = useState("")
  const ok = /^[0-9]+$/.test(value)
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}:</span>
      <Input type="number" min="0" step="1" value={value} onChange={(e) => setValue(e.target.value)} aria-label={label} placeholder="e.g. 10" className="h-8 w-24 text-xs" />
      <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={!ok} onClick={() => { onApply(value); setValue("") }}>Apply</Button>
    </div>
  )
}
