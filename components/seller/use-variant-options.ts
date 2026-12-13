"use client"

import { useState } from "react"
import { emptyDraft, validateDrafts, type VariantDraft } from "@/components/seller/variant-editor"
import { confirmAction } from "@/components/ui/confirm"
import { lookUp } from "@/lib/look-up"
import {
  addOptionValues, applyPricing, buildRows, findOption, groupKey, mixedPrices, photoGroupsOf, pickFocus, planOptions, planSize, rowsInFocus, sharedPrices,
  shareWithinGroups, sizeNameOf, splitTyped, valueFor, withoutSize, type PriceMode, type Pricing,
} from "@/lib/variant-editing"
import { activeOptions, deriveOptions, formatValue, optionId, photoGroupKey, preferredOptions, sortValues, suggestSku, type Availability, type ProductOption } from "@/lib/variant-options"
import type { Fn } from "@/lib/types"

const PRESETS = ["Design", "Color", "Size"]
export const PAGE_SIZE = 6

export type GalleryPhoto = { file: File; preview: string }
export type VariantOptionsProps = {
  rows: VariantDraft[]; onChange: Fn<[rows: VariantDraft[]]>; lockStock?: boolean; preOrder?: boolean; confirmRemovals?: boolean; presets?: string[]
  /** The product's photos: when given, each variant picks one of them instead of uploading its own */
  gallery?: GalleryPhoto[]
  savedPhotos?: string[]
  /** Adds a newly uploaded photo to the gallery; null when it can't (gallery full) */
  onUploadPhoto?: Fn<[file: File], GalleryPhoto | null>
  /** Cropping swaps a new photo in place (see VariantGroupPhoto) */
  onReplacePhoto?: Fn<[old: File, next: File], GalleryPhoto | null>
}

const make = (label: string, combo: Record<string, string>) => ({ ...emptyDraft(label), options: combo })

/** The set with this id added, or removed when it was there */
export function toggled(set: Set<string>, id: string) {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

function firstPricing(rows: VariantDraft[]): Pricing {
  const prices = new Set(rows.map((r) => r.price))
  return { mode: prices.size <= 1 ? "same" : "each", all: rows.at(0)?.price ?? "", bySize: {}, byDesign: {} }
}

function firstGroupingError(options: ProductOption[]) {
  return activeOptions(options).at(0)?.id !== activeOptions(preferredOptions(options)).at(0)?.id
    ? "These saved combinations cannot be grouped by design without changing their availability. They remain grouped as before."
    : null
}

/** The options (Design, Color, Size…), their values and the pricing: every change rebuilds the variant rows */
function useOptionSets({ rows, onChange, gallery, confirmRemovals = true }: VariantOptionsProps) {
  const [initial] = useState(() => deriveOptions(rows))
  const [options, setOptions] = useState<ProductOption[]>(initial.options)
  const [availability, setAvailability] = useState<Availability>(initial.availability)
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})
  const [groupingError, setGroupingError] = useState<string | null>(() => firstGroupingError(initial.options))
  const [pricing, setPricing] = useState<Pricing>(() => firstPricing(rows))
  // Finished option sets fold into a one-line summary; tap it to edit again
  const [foldedOptions, setFoldedOptions] = useState<Set<string>>(() => new Set(initial.options.map((o) => o.id)))
  const current = { options, availability, rows, pricing }
  const allowed = async (question: string) => !confirmRemovals || await confirmAction(question)

  function apply(next: ProductOption[], av: Availability = availability) {
    const { error, change } = planOptions(current, next, av, make)
    setGroupingError(error)
    if (!change) return
    setOptions(change.options)
    setAvailability(change.availability)
    onChange(change.rows)
  }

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
    // Each photo goes to its design's first color only; other colors stay photo-less
    const photoOf = new Map(design.values.map((v, i) => [v.value, gallery[i]]))
    const firstColor = new Map<string, string>()
    onChange(buildRows({ ...current, options: next }, make).map((r) => {
      const name = valueFor(r, design) ?? ""
      const photo = photoOf.get(name)
      if (!photo || r.imageFile || r.imageUrl) return r
      const own = groupKey(r, sizeNameOf(next))
      if (!firstColor.has(name)) firstColor.set(name, own)
      return firstColor.get(name) === own ? { ...r, imageFile: photo.file, imageUrl: null, preview: photo.preview } : r
    }))
  }

  function pushValues(id: string, typed: string[], onlyFor?: string) {
    const next = addOptionValues({ options, availability }, id, typed, onlyFor)
    apply(next.options, next.availability)
  }

  /** Adds what was typed in a value box; `onlyFor`: the box of one item */
  function addTyped(id: string, onlyFor?: string) {
    const box = onlyFor ? `${onlyFor}:${id}` : id
    const typed = splitTyped(draftValues[box])
    if (typed.length === 0) return
    pushValues(id, typed, onlyFor)
    setDraftValues({ ...draftValues, [box]: "" })
  }

  function toggleAvailable(itemId: string, o: ProductOption, valueId: string) {
    const per = lookUp(availability, itemId)
    const now = per?.[o.id] ?? o.values.map((v) => v.id)
    const list = now.includes(valueId) ? now.filter((x) => x !== valueId) : [...now, valueId]
    apply(options, { ...availability, [itemId]: { ...per, [o.id]: list } })
  }

  async function removeValue(id: string, valueId: string) {
    if (await allowed("Remove this option value and its associated variants?")) apply(options.map((o) => (o.id === id ? { ...o, values: o.values.filter((v) => v.id !== valueId) } : o)))
  }
  async function removeOption(id: string) {
    if (await allowed("Remove this option and its associated variant settings?")) apply(options.filter((o) => o.id !== id))
  }

  function changePricing(patch: Partial<Pricing>) {
    const next = { ...pricing, ...patch }
    setPricing(next)
    onChange(applyPricing(rows, next))
  }
  function selectPricing(mode: PriceMode) {
    const option = mode === "size" || mode === "design" ? findOption(activeOptions(options), mode) : undefined
    if (!option) changePricing({ mode })
    else changePricing(mode === "size" ? { mode, bySize: sharedPrices(rows, option) } : { mode, byDesign: sharedPrices(rows, option) })
  }

  /** Turns one size of the chosen design and color on or off */
  async function setFocusedSize(focus: NonNullable<ReturnType<typeof pickFocus>["focus"]>, value: string, enabled: boolean) {
    const clean = formatValue(focus.sizeOption.name, value).trim()
    if (!clean) return
    const size = focus.sizeOption.values.find((v) => v.value.toLowerCase() === clean.toLowerCase())?.value ?? clean
    if (!enabled && !(await allowed(`Remove ${size} for ${focus.design.value} / ${focus.color.value}? Its variant will be removed when saved.`))) return
    const next = planSize(current, focus, size, enabled)
    if (!next) { setGroupingError("Could not update this combination without changing other variants."); return }
    setGroupingError(null)
    setOptions(next.options)
    setAvailability(next.availability)
    onChange(buildRows({ ...current, ...next }, make))
  }

  return {
    options, availability, draftValues, setDraftValues, groupingError, pricing, foldedOptions, allowed,
    toggleFolded: (id: string) => setFoldedOptions(toggled(foldedOptions, id)),
    addOption: (name = "") => apply([...options, { id: optionId(), name, values: [] }]),
    rename: (id: string, name: string) => setOptions(options.map((o) => (o.id === id ? { ...o, name: formatValue("", name) } : o))),
    commitRename: () => apply(options.map((o) => ({ ...o, name: o.name.trim(), values: sortValues(o.name, o.values) }))),
    designsFromPhotos, pushValues, addTyped, toggleAvailable, removeValue, removeOption, changePricing, selectPricing, setFocusedSize,
  }
}

/** The rows on screen: one design and color, one photo group, or everything, a few at a time */
function useVisibleRows(rows: VariantDraft[], options: ProductOption[]) {
  const [page, setPage] = useState(0)
  const [selectedDesign, setSelectedDesign] = useState("")
  const [selectedColor, setSelectedColor] = useState("")
  const [selectedPhotoGroup, setSelectedPhotoGroup] = useState("")
  const picked = pickFocus(options, selectedDesign, selectedColor)
  const focusedRows = rowsInFocus(rows, picked)
  const photoGroups = photoGroupsOf(rows, [picked.designOption, picked.colorOption])
  const selectedGroupKey = photoGroups.has(selectedPhotoGroup) ? selectedPhotoGroup : photoGroups.keys().next().value
  const selectedGroup = selectedGroupKey ? photoGroups.get(selectedGroupKey) : undefined
  // Several colors (or designs) without the design picker: the table shows the chosen one only, so
  // its photo and its sizes are on screen together instead of every color mixed in one list
  const oneGroup = !picked.focus && !picked.designOnly && !!selectedGroup && photoGroups.size > 1
  const tableRows = oneGroup ? focusedRows.filter((r) => photoGroupKey(r.options) === selectedGroupKey) : focusedRows
  const pageCount = Math.max(1, Math.ceil(tableRows.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  return {
    ...picked, focusedRows, photoGroups, selectedGroupKey, selectedGroup, oneGroup, tableRows, pageCount, safePage, setPage,
    visibleRows: tableRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    setSelectedDesign, setSelectedColor, setSelectedPhotoGroup,
  }
}

/** Everything the variant editor shows and does, shared by its parts */
export function useVariantOptions(props: VariantOptionsProps) {
  const { rows, onChange, lockStock: lockFromMain = false, preOrder = false, confirmRemovals = true, presets = PRESETS, gallery, savedPhotos = [], onUploadPhoto, onReplacePhoto } = props
  // No stock to type: branches (it comes from the Main Supply Office) and pre-orders (it is added
  // when the batch arrives)
  const lockStock = lockFromMain || preOrder
  const sets = useOptionSets(props)
  const view = useVisibleRows(rows, sets.options)
  const [initialKeys] = useState(() => new Set(rows.map((row) => row.key)))
  const sizeName = sizeNameOf(sets.options)

  // A photo belongs to one design / color: once picked there, the other pickers hide it until it's removed
  const ownerOf = (r: VariantDraft) => photoGroupKey(r.options) ?? r.key
  function takenElsewhere({ imageFile, imageUrl }: { imageFile?: File | null; imageUrl?: string | null }, owner: string) {
    const uses = (o: VariantDraft) => (imageFile ? o.imageFile === imageFile : !o.imageFile && !!imageUrl && o.imageUrl === imageUrl)
    return rows.some((o) => ownerOf(o) !== owner && uses(o))
  }

  /** Changes some rows the same way */
  function updateAll(group: VariantDraft[], patch: Partial<VariantDraft>) {
    const keys = new Set(group.map((r) => r.key))
    onChange(rows.map((r) => (keys.has(r.key) ? { ...r, ...patch } : r)))
  }
  /** Changes one row; its SKU is shared with the other sizes of the same design */
  function update(row: VariantDraft, patch: Partial<VariantDraft>) {
    const own = groupKey(row, sizeName)
    updateAll("sku" in patch ? rows.filter((r) => groupKey(r, sizeName) === own) : [row], patch)
  }

  /** What is missing in the new rows on screen, before another design or color is opened */
  function newRowsProblem() {
    const added = view.focusedRows.filter((row) => !initialKeys.has(row.key))
    return added.length ? validateDrafts(added, { lockStock, preOrder }) : null
  }

  const { mode } = sets.pricing
  return {
    ...sets, ...view, rows, lockFromMain, lockStock, preOrder, confirmRemovals, presets, gallery, savedPhotos, onUploadPhoto, onReplacePhoto, sizeName,
    ownerOf, takenElsewhere, updateAll, update, newRowsProblem,
    skuHint: (r: VariantDraft) => suggestSku(withoutSize(r, sizeName)),
    suggestAll: () => onChange(shareWithinGroups(rows.map((r) => (r.sku.trim() ? r : { ...r, sku: suggestSku(withoutSize(r, sizeName)) })), sizeName)),
    mixedSizePrices: mode === "size" && view.sizeOption ? mixedPrices(rows, view.sizeOption) : [],
    mixedDesignPrices: mode === "design" && view.designOption ? mixedPrices(rows, view.designOption) : [],
  }
}

export type VariantOptionsState = ReturnType<typeof useVariantOptions>
