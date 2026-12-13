"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ArrowDown, ArrowUp, Check, FolderPlus, Loader2, Pencil, Plus, Search, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ProductThumb } from "@/components/ui/product-thumb"
import { toast } from "@/components/ui/toaster"
import { unwrap, type ActionResult } from "@/lib/action-result"
import type { ModuleKey } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { confirmAction } from "@/components/ui/confirm"
import {
  addStoreCollectionItems, createStoreCollection, deleteStoreCollection, moveStoreCollection,
  removeStoreCollectionItem, renameStoreCollection, searchStoreProducts,
} from "@/app/store-collections-actions"
import type { Fn } from "@/lib/types"

export type CollectionProduct = { id: string; name: string; image: string | null; status: string }
export type ManagedCollection = { id: string; name: string; products: CollectionProduct[] }

const STATUS_LABEL: Record<string, string> = { approved: "Live", pending: "Pending", draft: "Draft", rejected: "Rejected", pulled: "Pulled" }

/**
 * "Store categories" on the dashboard's Storefront page: name your own categories, add products by
 * searching their name, rename or remove them. Buyers filter your storefront by these.
 */
export function StoreCollections({ module, collections, unavailable = false }: { module: ModuleKey; collections: ManagedCollection[]; unavailable?: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [newName, setNewName] = useState("")
  const [openId, setOpenId] = useState<string | null>(collections[0]?.id ?? null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const open = collections.find((c) => c.id === openId) ?? null

  function run<T>(action: () => Promise<ActionResult<T>>, done?: Fn<[data: T]>, success?: string) {
    start(async () => {
      try {
        const data = unwrap(await action())
        done?.(data)
        if (success) toast({ title: success })
        router.refresh()
      } catch (err) {
        toast({ title: err instanceof Error ? err.message : "Something went wrong.", variant: "error" })
      }
    })
  }

  return (
    <section aria-labelledby="store-categories" className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="store-categories" className="font-serif text-base font-semibold">Store categories</h2>
        <p className="text-xs text-muted-foreground">Group your products your way. Buyers see these as tabs on your storefront.</p>
      </div>
      {unavailable && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Store categories need scripts/46_store_collections.sql. Ask the admin to run it in Supabase.</p>}

      <form className="mt-3 flex gap-2" onSubmit={(e) => {
        e.preventDefault()
        if (!newName.trim()) return
        run(() => createStoreCollection(module, newName), (d) => { setNewName(""); setOpenId(d.id) }, "Category added")
      }}>
        <Input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} placeholder="New category, e.g. Uniforms, Lanyards, 2026 Merch" aria-label="New category name" className="h-9" />
        <Button type="submit" size="sm" className="h-9 gap-1.5" disabled={pending || !newName.trim()}><FolderPlus className="size-4" />Add</Button>
      </form>

      {collections.length > 0 && (
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-[14rem_1fr]">
          <ul className="min-w-0 space-y-1" aria-label="Your categories">
            {collections.map((c, i) => (
              <li key={c.id} className={cn("group flex items-center gap-1 rounded-lg border px-2 py-1.5", openId === c.id ? "border-primary bg-primary/5" : "border-border")}>
                {renaming?.id === c.id ? (
                  <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(e) => {
                    e.preventDefault()
                    run(() => renameStoreCollection(module, c.id, renaming.name), () => setRenaming(null), "Category renamed")
                  }}>
                    <Input autoFocus value={renaming.name} maxLength={40} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} aria-label="Category name" className="h-7 text-xs" />
                    <button type="submit" aria-label="Save name" className="rounded p-1 text-primary hover:bg-muted"><Check className="size-4" /></button>
                    <button type="button" aria-label="Cancel rename" onClick={() => setRenaming(null)} className="shrink-0 rounded p-2 sm:p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
                  </form>
                ) : (
                  <>
                    <button type="button" onClick={() => setOpenId(c.id)} className="min-w-0 flex-1 truncate text-left text-sm font-medium">
                      {c.name} <span className="text-xs font-normal text-muted-foreground">{c.products.length}</span>
                    </button>
                    <button type="button" aria-label={`Move ${c.name} up`} disabled={pending || i === 0} onClick={() => run(() => moveStoreCollection(module, c.id, -1))} className="shrink-0 rounded p-2 sm:p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
                    <button type="button" aria-label={`Move ${c.name} down`} disabled={pending || i === collections.length - 1} onClick={() => run(() => moveStoreCollection(module, c.id, 1))} className="shrink-0 rounded p-2 sm:p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"><ArrowDown className="size-3.5" /></button>
                    <button type="button" aria-label={`Rename ${c.name}`} onClick={() => setRenaming({ id: c.id, name: c.name })} className="shrink-0 rounded p-2 sm:p-1 text-muted-foreground hover:bg-muted"><Pencil className="size-3.5" /></button>
                    <button type="button" aria-label={`Delete ${c.name}`} disabled={pending} onClick={() => { void (async () => {
                      if (!(await confirmAction(`Delete the category "${c.name}"? Its products stay in your store.`))) return
                      run(() => deleteStoreCollection(module, c.id), () => setOpenId(null), "Category deleted")
                    })() }} className="shrink-0 rounded p-2 sm:p-1 text-muted-foreground hover:bg-muted hover:text-destructive"><Trash2 className="size-3.5" /></button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {open ? <CollectionDetail key={open.id} module={module} collection={open} pending={pending} run={run} /> : (
            <p className="self-center text-sm text-muted-foreground">Pick a category to see and add its products.</p>
          )}
        </div>
      )}
    </section>
  )
}

function CollectionDetail({ module, collection, pending, run }: {
  module: ModuleKey; collection: ManagedCollection; pending: boolean
  run: Fn<[action: () => Promise<ActionResult<unknown>>, done?: () => void, success?: string]>
}) {
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<(CollectionProduct & { category: string })[]>([])
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const inside = new Set(collection.products.map((p) => p.id))

  // Search the store's products as the seller types (all products when the box is empty)
  useEffect(() => {
    if (!adding) return
    let active = true
    const t = setTimeout(() => { void (async () => {
      setSearching(true)
      const res = await searchStoreProducts(module, query)
      if (!active) return
      setSearching(false)
      if (res.ok) setResults(res.data)
      else toast({ title: res.error, variant: "error" })
    })() }, 250)
    return () => { active = false; clearTimeout(t) }
  }, [adding, query, module])

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{collection.name} <span className="font-normal text-muted-foreground">· {collection.products.length} product{collection.products.length === 1 ? "" : "s"}</span></p>
        <Button type="button" size="sm" variant={adding ? "outline" : "default"} className="h-8 gap-1.5" onClick={() => { setAdding(!adding); setPicked(new Set()) }}>
          {adding ? <><X className="size-4" />Done adding</> : <><Plus className="size-4" />Add products</>}
        </Button>
      </div>

      {adding && (
        <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your products by name" aria-label="Search your products" className="h-9 bg-background pl-9" />
          </div>
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background">
            {searching && results.length === 0 && <li className="flex items-center gap-2 p-3 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin" />Searching…</li>}
            {!searching && results.length === 0 && <li className="p-3 text-xs text-muted-foreground">No products match.</li>}
            {results.map((p) => {
              const already = inside.has(p.id)
              return (
                <li key={p.id}>
                  <label className={cn("flex items-center gap-3 px-3 py-2 text-sm", already ? "opacity-60" : "cursor-pointer hover:bg-muted/40")}>
                    <input type="checkbox" className="size-4 accent-primary" disabled={already} checked={already || picked.has(p.id)}
                      onChange={() => setPicked((s) => { const n = new Set(s); if (!n.delete(p.id)) n.add(p.id); return n })} />
                    <ProductThumb src={p.image} alt="" size="xs" />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{already ? "Added" : STATUS_LABEL[p.status] ?? p.status}</span>
                  </label>
                </li>
              )
            })}
          </ul>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">Only live products show on your storefront.</p>
            <Button type="button" size="sm" className="h-8" disabled={pending || picked.size === 0}
              onClick={() => run(() => addStoreCollectionItems(module, collection.id, [...picked]), () => setPicked(new Set()), `Added to ${collection.name}`)}>
              Add {picked.size || ""} to {collection.name}
            </Button>
          </div>
        </div>
      )}

      {collection.products.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No products yet. Tap Add products and search by name.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {collection.products.map((p) => (
            <li key={p.id} className="flex items-center gap-2.5 rounded-lg border border-border p-2">
              <ProductThumb src={p.image} alt="" size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.name}</p>
                <p className="text-[11px] text-muted-foreground">{STATUS_LABEL[p.status] ?? p.status}</p>
              </div>
              <button type="button" disabled={pending} aria-label={`Remove ${p.name} from ${collection.name}`}
                onClick={() => run(() => removeStoreCollectionItem(module, collection.id, p.id), undefined, "Removed from category")}
                className="rounded-md px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50">Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
