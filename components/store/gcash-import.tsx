"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { bankTransfer, buyerPayments, type Statement } from "@/lib/gcash-statement"
import { peso, showDateTime } from "@/lib/gcash-receipt"
import { importNotes, type CheckItem, type Note, type OrderInfo, type UnclaimedRow } from "@/lib/gcash-import-notes"
import { AlertTriangle, CheckCircle2, Clock, FileText, HelpCircle, Info, Loader2, Lock, ShieldAlert, Upload, Wallet } from "lucide-react"
import { cn } from "@/lib/utils"
import { noop } from "@/lib/noop"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"
import type { StatementRow } from "@/lib/gcash-statement"
import type { Nullable } from "@/lib/types"

type Account = { id: string; number: string; account_name: string | null; position: number }
type Paid = { kind: string; orderId: string; code: string; buyer: string; amount: number; plan: string }
type Check = CheckItem
type Unclaimed = UnclaimedRow
/** halfCount / balanceCount come from scripts/102; before it they are worked out from the list */
type Result = { paidCount: number; halfCount?: number; balanceCount?: number; checkCount: number; unclaimedCount: number; paid: Paid[]; check: Check[]; unclaimed: Unclaimed[] }

const CHUNK = 5000

function ImportForm({ accountId, setAccountId, setStatement, accounts, file, setFile, setError, account, password, setPassword, reading, read }: { accountId: string; setAccountId: Dispatch<SetStateAction<string>>; setStatement: Dispatch<SetStateAction<Nullable<Statement>>>; accounts: Account[]; file: File | null; setFile: Dispatch<SetStateAction<File | null>>; setError: Dispatch<SetStateAction<string | null>>; account: Account | null; password: string; setPassword: Dispatch<SetStateAction<string>>; reading: boolean; read: () => Promise<void> }) {
  return (
    <div className="space-y-3">
      <label className="block font-medium">GCash account
        <select value={accountId} onChange={(e) => { setAccountId(e.target.value); setStatement(null) }}
          className="mt-1 block h-10 w-full rounded-md border border-input bg-background px-2 text-sm">
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.number}{a.account_name ? ` · ${a.account_name}` : ""}</option>)}
        </select>
      </label>
      <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border bg-card px-3 py-3 hover:bg-muted">
        <FileText className="size-4 text-primary" />
        <span className="min-w-0 truncate">{file ? file.name : "Choose the GCash Transaction History PDF"}</span>
        <input type="file" accept="application/pdf,.pdf" className="sr-only" aria-label="GCash Transaction History PDF"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null
            setStatement(null)
            if (f && f.type !== "application/pdf" && !/\.pdf$/i.test(f.name)) {
              setFile(null); setError("Choose a PDF file: the GCash Transaction History from your e-mail, not a screenshot or photo."); e.target.value = ""; return
            }
            setFile(f); setError(null)
          }} />
      </label>
      <label className="block font-medium">PDF password
        <div className="relative mt-1">
          <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="password" autoComplete="off" className="pl-9" aria-describedby="gcash-pdf-password-help"
            placeholder={`last name + ${account ? account.number.slice(-4) : "last 4 digits"}, e.g. delacruz${account ? account.number.slice(-4) : "1234"}`}
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
      </label>
      <div id="gcash-pdf-password-help" className="-mt-1 rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100">
        <p className="flex items-start gap-1.5"><Info className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>The password is set by GCash: your <strong>last name</strong> (as registered in GCash) + the <strong>last 4 digits of your GCash number</strong>{account ? <> (<span className="font-mono font-semibold">{account.number.slice(-4)}</span> for {account.number})</> : null}. Use small letters, with no spaces, dots or dashes.</span>
        </p>
        <p className="mt-1 pl-5">Example: Dela Cruz → <span className="font-mono">delacruz{account ? account.number.slice(-4) : "4567"}</span>. The password is only used on this device to open the file. It is never saved or sent.</p>
      </div>
      {/* The main step of this window: a full, solid button; says what's still missing until it can run */}
      <Button type="button" size="lg" className="h-11 w-full gap-2 text-base font-semibold shadow-sm" disabled={!file || !password.trim() || !account || reading} onClick={() => { void read() }}>
        {reading ? <Loader2 className="size-5 animate-spin" /> : <Upload className="size-5" />}{reading ? "Opening the file…" : "Open and read the file"}
      </Button>
      {!reading && (!file || !password.trim() || !account) && (
        <p className="text-center text-xs text-muted-foreground">
          {!account ? "Choose the GCash account first." : !file ? "Choose the GCash Transaction History PDF first." : "Type the PDF password to open it."}
        </p>
      )}
    </div>
  )
}

function ReadyToCheck({ statement, result, credits, creditTotal, ignored, importing, runImport }: { statement: Nullable<Statement>; result: Result | null; credits: StatementRow[]; creditTotal: number; ignored: number; importing: boolean; runImport: () => Promise<void> }) {
  return (
    statement && !result && (
      <div className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-3 dark:border-emerald-500/40 dark:bg-emerald-500/10">
        <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="size-4 text-emerald-700" />File read completely; every balance adds up</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {statement.from} to {statement.to} · {statement.rows.length} transactions · <span className="font-medium text-foreground">{credits.length} payment{credits.length === 1 ? "" : "s"} from buyers ({peso(creditTotal)})</span>{ignored > 0 ? ` · ${ignored} other transaction${ignored === 1 ? "" : "s"} ignored (money sent out, remittances…)` : ""}
        </p>
        {statement.corrections.length > 0 && (
          <ul className="mt-2 space-y-0.5 rounded-lg bg-amber-50 p-2 text-[11px] text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            {statement.corrections.map((c) => <li key={c}>Note: {c}</li>)}
          </ul>
        )}
        <Button type="button" className="mt-3 w-full gap-2" disabled={importing || credits.length === 0} onClick={() => { void runImport() }}>
          {importing ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
          {importing ? "Checking every payment…" : `Check ${credits.length} payment${credits.length === 1 ? "" : "s"} against your orders`}
        </Button>
      </div>
    )
  )
}

function summarizeImport({ accounts, accountId, statement, result, orderInfo }: { accounts: Account[] | null; accountId: string; statement: Nullable<Statement>; result: Result | null; orderInfo: Map<string, OrderInfo> }) {
  const account = accounts?.find((a) => a.id === accountId) ?? null
  // Only money buyers sent to this GCash number; everything else in the file is ignored
  const credits = statement && account ? buyerPayments(statement, account.number) : []
  const ignored = statement ? statement.rows.length - credits.length : 0
  const creditTotal = credits.reduce((s, r) => s + (r.credit ?? 0), 0)
  // What to be careful of, for each order that wasn't marked paid and each payment with no order
  const notes = result && account
    ? importNotes(result.check, result.unclaimed, orderInfo, { to: statement?.to ?? null, number: account.number })
    : { forItem: new Map<string, Note[]>(), forUnclaimed: new Map<string, string>() }
  return { account, credits, ignored, creditTotal, notes }
}

const plural = (n: number) => (n === 1 ? "" : "s")

function ImportSummary({ result, notes, afterFile, until }: { result: Result; notes: { forItem: Map<string, Note[]> }; afterFile: number | null; until?: string | null }) {
  const half = result.halfCount ?? result.paid.filter((p) => p.plan === "50% down payment").length
  const balance = result.balanceCount ?? result.paid.filter((p) => p.plan === "balance").length
  const full = Math.max(0, result.paidCount - half - balance)
  const careful = result.check.filter((c) => notes.forItem.get(`${c.kind}-${c.orderId}`)?.some((n) => n.level === "warn")).length
  const line = (ok: boolean, text: React.ReactNode) => (
    <li className="flex items-start gap-2">{ok ? <CheckCircle2 className="mt-px size-4 shrink-0 text-emerald-600" /> : <AlertTriangle className="mt-px size-4 shrink-0 text-amber-600" />}<span>{text}</span></li>
  )
  return (
    <div role="status" className={cn("rounded-xl border p-3", result.checkCount ? "border-amber-300 bg-amber-50/70 dark:border-amber-500/40 dark:bg-amber-500/10" : "border-emerald-300 bg-emerald-50/70 dark:border-emerald-500/40 dark:bg-emerald-500/10")}>
      <p className="font-semibold">Check done: {result.paidCount} marked paid{result.checkCount ? `, ${result.checkCount} to check` : ""}</p>
      <ul className="mt-2 space-y-1 text-xs">
        {full > 0 && line(true, <><strong>{full}</strong> paid in full: ready to prepare.</>)}
        {half > 0 && line(true, <><strong>{half}</strong> down payment{plural(half)} (50%): now <strong>partially paid</strong>. The buyer still owes the rest.</>)}
        {balance > 0 && line(true, <><strong>{balance}</strong> balance payment{plural(balance)} approved.</>)}
        {result.paidCount === 0 && line(false, <>No order was marked paid from this file.</>)}
        {result.checkCount > 0 && line(false, <><strong>{result.checkCount}</strong> didn&apos;t match and stay unpaid{careful ? <>; <strong className="text-destructive">{careful} look suspicious</strong></> : ""}. See <em>Needs checking</em> before you give any items.</>)}
        {result.unclaimedCount > 0 && line(false, <><strong>{result.unclaimedCount}</strong> payment{plural(result.unclaimedCount)} in the file {result.unclaimedCount === 1 ? "has" : "have"} no order. See <em>No order</em>.</>)}
        {afterFile != null && afterFile > 0 && <li className="flex items-start gap-2 text-muted-foreground"><Clock className="mt-px size-4 shrink-0" /><span><strong>{afterFile}</strong> GCash order{afterFile === 1 ? " was" : "s were"} placed after {until}, so {afterFile === 1 ? "it isn't" : "they aren't"} in this file. Import the next history to check {afterFile === 1 ? "it" : "them"}.</span></li>}
      </ul>
      {/* scripts/102 sends it after every import (it also returns halfCount) */}
      {result.halfCount != null && <p className="mt-2 text-[11px] text-muted-foreground">Your store&apos;s staff also get a notification with this summary.</p>}
    </div>
  )
}

function ImportCoverage({ result, credits, statement, account, accounts }: { result: Result; credits: StatementRow[]; statement: Nullable<Statement>; account: Account | null; accounts: Account[] | null }) {
  const fromFile = result.paidCount + result.unclaimedCount + result.check.filter((c) => c.ref && credits.some((r) => r.ref === c.ref)).length
  const already = Math.max(0, credits.length - fromFile)
  return (
    <ul className="space-y-1 rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
      <li>This file has payments from <span className="font-medium text-foreground">{statement?.from}</span> to <span className="font-medium text-foreground">{statement?.to}</span>. A payment made after that is not in this file. Download a new history from GCash to check it.</li>
      <li>Money sent to {account?.number} in this file: <span className="font-medium text-foreground">{credits.length}</span>.{already > 0 && <> Already checked before: <span className="font-medium text-foreground">{already}</span> (skipped this time).</>}</li>
      {(accounts?.length ?? 0) > 1 && <li>This only checks orders paid to <span className="font-medium text-foreground">{account?.number}</span>. If the buyer paid to your other GCash number, upload that number&apos;s history.</li>}
    </ul>
  )
}

function ImportResults({ result, notes, afterFile, statement, credits, account, accounts, tab, setTab, reset }: { result: Result | null; notes: { forItem: Map<string, Note[]>; forUnclaimed: Map<string, string> }; afterFile: number | null; statement: Nullable<Statement>; credits: StatementRow[]; account: Account | null; accounts: Account[] | null; tab: "paid" | "check" | "unclaimed"; setTab: Dispatch<SetStateAction<"paid" | "check" | "unclaimed">>; reset: () => void }) {
  return (
    result && (
      <div className="space-y-3">
        {/* The answer first: what was done, and what needs the store */}
        <ImportSummary result={result} notes={notes} afterFile={afterFile} until={statement?.to} />
        {/* What this import could and couldn't see, so "0 / 0 / 0" is never a mystery */}
        <ImportCoverage result={result} credits={credits} statement={statement} account={account} accounts={accounts} />
        <div role="tablist" aria-label="Import results" className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-muted/40 p-1">
          {([["paid", "Paid automatically", result.paidCount], ["check", "Needs checking", result.checkCount], ["unclaimed", "No order", result.unclaimedCount]] as const).map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={cn("rounded-lg px-2 py-2 text-xs font-medium", tab === k ? "bg-card shadow-sm" : "text-muted-foreground hover:bg-card/60")}>
              {l} <span className={cn("ml-1 rounded-full px-1.5 tabular-nums", k === "check" && n ? "bg-amber-500 text-white" : "bg-muted")}>{n}</span>
            </button>
          ))}
        </div>

        {tab === "paid" && (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {result.paid.length === 0 && <li className="p-3 text-xs text-muted-foreground">No payment matched exactly.</li>}
            {result.paid.map((p) => (
              <li key={`${p.kind}-${p.orderId}`} className="flex items-center justify-between gap-2 p-3">
                <span className="min-w-0"><span className="font-semibold">#{p.code}</span> · {p.buyer}<span className="block text-xs text-muted-foreground">{p.plan}</span></span>
                <span className="flex items-center gap-1 font-semibold tabular-nums text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="size-4" />{peso(p.amount)}</span>
              </li>
            ))}
            {result.paidCount > result.paid.length && <li className="p-3 text-xs text-muted-foreground">…and {result.paidCount - result.paid.length} more.</li>}
          </ul>
        )}
        {tab === "check" && (
          <ul className="divide-y divide-border rounded-xl border border-amber-300 dark:border-amber-500/40">
            {result.check.length === 0 && <li className="p-3 text-xs text-muted-foreground">Nothing to check.</li>}
            {result.check.map((c) => {
              const extra = notes.forItem.get(`${c.kind}-${c.orderId}`) ?? []
              const careful = extra.some((n) => n.level === "warn")
              return (
                <li key={`${c.kind}-${c.orderId}`} className="p-3">
                  <p className="flex flex-wrap items-baseline justify-between gap-2">
                    <span>
                      <span className="font-semibold">#{c.code}</span> · {c.buyer}{c.kind === "payment" ? " · balance payment" : ""}
                      {careful && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive"><ShieldAlert className="size-3" />Be careful</span>}
                    </span>
                    <span className="text-xs text-muted-foreground">{c.ref ? `Ref ${c.ref}` : "no reference"}{c.amount != null ? ` · ${peso(c.amount)}` : ""}</span>
                  </p>
                  <ul className="mt-1 space-y-0.5 text-xs text-amber-900 dark:text-amber-200">
                    {c.reasons.map((r) => <li key={r} className="flex items-start gap-1.5"><AlertTriangle className="mt-px size-3.5 shrink-0" />{r}</li>)}
                  </ul>
                  {extra.length > 0 && (
                    <ul className="mt-1.5 space-y-1 text-xs">
                      {extra.map((n) => (
                        <li key={n.text} className={cn("flex items-start gap-1.5 rounded-md p-1.5", n.level === "warn" ? "bg-destructive/5 text-destructive" : "bg-muted/60 text-muted-foreground")}>
                          {n.level === "warn" ? <ShieldAlert className="mt-px size-3.5 shrink-0" /> : <Info className="mt-px size-3.5 shrink-0" />}{n.text}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
            {result.check.length > 0 && <li className="p-3 text-xs text-muted-foreground">These stay unpaid. Open the order (search its number on the Orders page), look at the receipt and your GCash, then mark it yourself.</li>}
          </ul>
        )}
        {tab === "unclaimed" && (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {result.unclaimed.length === 0 && <li className="p-3 text-xs text-muted-foreground">All money received belongs to an order.</li>}
            {result.unclaimed.map((u) => (
              <li key={u.ref} className="flex items-center justify-between gap-2 p-3">
                <span className="min-w-0 text-xs"><span className="font-mono">Ref {u.ref}</span> · {showDateTime(u.at)}<span className="block truncate text-muted-foreground">{u.description}</span>
                  {notes.forUnclaimed.get(u.ref) && <span className="mt-0.5 flex items-start gap-1 text-muted-foreground"><Info className="mt-px size-3 shrink-0" />{notes.forUnclaimed.get(u.ref)}</span>}</span>
                <span className="font-semibold tabular-nums">{peso(Number(u.amount))}</span>
              </li>
            ))}
            {result.unclaimed.length > 0 && <li className="p-3 text-xs text-muted-foreground">Money you received that no order claims (for example a buyer who didn’t upload the receipt, or money not for the shop).</li>}
          </ul>
        )}
        <Button type="button" variant="outline" className="w-full" onClick={reset}>Import another file</Button>
      </div>
    )
  )
}

/**
 * Orders → "Import GCash history". The seller uploads the Transaction History PDF that GCash e-mails
 * (password: last name + last 4 digits of the GCash number). It is opened and read on this device;
 * only the money RECEIVED (credit rows: reference, date and time, amount, sender) is sent to UniMerch.
 * Payments that match exactly are marked paid; the rest are listed with the reason (scripts/96).
 */
export function GcashImport({ storeId, onDone }: { storeId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [accountId, setAccountId] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [password, setPassword] = useState("")
  const [reading, setReading] = useState(false)
  const [statement, setStatement] = useState<Nullable<Statement>>(null)
  const [error, setError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [tab, setTab] = useState<"paid" | "check" | "unclaimed">("check")
  /** Wrong passwords so far. The file is opened on this device only, so there is no lockout: after a
   *  few tries the seller just gets more help. */
  const [wrongTries, setWrongTries] = useState(0)
  /** What each unpaid order's receipt said, for the notes on what to be careful of */
  const [orderInfo, setOrderInfo] = useState<Map<string, OrderInfo>>(new Map())
  /** GCash orders placed after the file's last day: they can only be checked with the next file */
  const [afterFile, setAfterFile] = useState<number | null>(null)

  useEffect(() => {
    if (!open || accounts) return
    createClient().from("store_gcash_accounts").select("id, number, account_name, position").eq("store_id", storeId).order("position")
      .then(({ data, error: err }) => {
        if (err) { setAccounts([]); setError("GCash import isn’t set up yet: run scripts/96_gcash_auto_match.sql in Supabase."); return }
        setAccounts(data)
        if (data.length) setAccountId(data[0].id)
      })
  }, [open, accounts, storeId])

  const { account, credits, ignored, creditTotal, notes } = summarizeImport({ accounts, accountId, statement, result, orderInfo })

  function reset() {
    setFile(null); setPassword(""); setStatement(null); setError(null); setResult(null); setOrderInfo(new Map()); setAfterFile(null)
  }

  /** After the check: what the unpaid orders' receipts said, and how many orders came after the file */
  async function loadDetails(r: Result, to: string | null) {
    const supabase = createClient()
    const ids = [...new Set(r.check.map((c) => c.orderId))].slice(0, 500)
    if (ids.length) {
      const { data } = await supabase.from("orders").select("id, total, payment_plan, receipt_paid_at, receipt_amount, receipt_to_number").in("id", ids)
      setOrderInfo(new Map(((data ?? []) as OrderInfo[]).map((o) => [o.id, o])))
    }
    if (to) {
      const { count } = await supabase.from("orders").select("id", { count: "exact", head: true })
        .eq("seller_id", storeId).eq("payment_method", "gcash").eq("status", "pending")
        .gte("created_at", new Date(Date.parse(`${to}T00:00:00+08:00`) + 86_400_000).toISOString())
      setAfterFile(count ?? 0)
    }
  }

  async function read() {
    if (!file || !account) return
    setReading(true); setError(null); setStatement(null)
    try {
      const { readGcashPdf } = await import("@/lib/gcash-pdf")
      const st = await readGcashPdf(file, password.trim())
      // Money is only matched from a file that was read completely and correctly
      if (st.problems.length) { setError("This file couldn’t be read exactly, so nothing was imported: " + st.problems.join(" ")); return }
      // The file must be this account's own history
      const transfers = st.rows.filter((r) => !!r.fromNumber || !!r.toNumber)
      if (transfers.length && !transfers.some((r) => r.fromNumber === account.number || r.toNumber === account.number)) {
        setError(`This history isn’t for GCash ${account.number}. Choose the account it belongs to, or upload that account’s file.`); return
      }
      setStatement(st)
      setWrongTries(0)
    } catch (e) {
      if ((e as { kind?: string } | null)?.kind === "wrong_password" || (e as { kind?: string } | null)?.kind === "password") setWrongTries((n) => n + 1)
      setError(e instanceof Error ? e.message : "This file couldn’t be opened.")
    } finally {
      setReading(false)
      setPassword("") // never kept
    }
  }

  async function runImport() {
    if (!statement || !account) return
    setImporting(true); setError(null)
    // Bank / e-wallet and remittance payments carry who sent them (scripts/101; ignored before it)
    const rows = credits.map((r) => {
      const bank = bankTransfer(r.description)
      return { ref: r.ref, at: r.at, amount: r.credit, from: r.fromNumber, to: r.toNumber, description: r.description, bank: bank?.bank ?? null, last4: bank?.last4 ?? null, invno: bank?.invno ?? null }
    })
    const total: Result = { paidCount: 0, checkCount: 0, unclaimedCount: 0, paid: [], check: [], unclaimed: [] }
    let partsSaved = 0
    try {
      for (let i = 0; i < Math.max(rows.length, 1); i += CHUNK) {
        // A big file goes in parts; "not in this history" is only decided with the last part (scripts/100)
        const last = i + CHUNK >= rows.length
        const args = { p_account: account.id, p_from: statement.from, p_to: statement.to, p_rows: rows.slice(i, i + CHUNK) }
        let { data, error: err } = await createClient().rpc("import_gcash_statement", { ...args, p_final: last })
        // Before scripts/100 the database has no p_final: import the old way
        if (err && /p_final|function .*import_gcash_statement|schema cache/i.test(err.message)) ({ data, error: err } = await createClient().rpc("import_gcash_statement", args))
        if (err) throw new Error(err.message)
        partsSaved++
        const r = data as Result
        total.paidCount += r.paidCount; total.checkCount += r.checkCount; total.unclaimedCount += r.unclaimedCount
        if (r.halfCount != null) total.halfCount = (total.halfCount ?? 0) + r.halfCount
        if (r.balanceCount != null) total.balanceCount = (total.balanceCount ?? 0) + r.balanceCount
        total.paid.push(...r.paid); total.check.push(...r.check); total.unclaimed.push(...r.unclaimed)
      }
      setResult(total)
      setTab(total.checkCount ? "check" : total.paidCount ? "paid" : "unclaimed")
      onDone()
      void loadDetails(total, statement.to).catch(noop) // only adds notes: the result is already shown
    } catch (e) {
      const why = e instanceof Error ? e.message : "The import failed."
      setError(partsSaved > 0
        ? `${why} Part of the file was already saved; import the same file again to finish (saved payments are skipped).`
        : `${why} Nothing was changed; try again.`)
    } finally {
      setImporting(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex w-full flex-col items-start gap-2 rounded-2xl border-2 border-blue-300 bg-blue-50 p-4 text-left shadow-sm transition hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-primary dark:border-blue-500/40 dark:bg-blue-500/10 dark:hover:bg-blue-500/20 sm:flex-row sm:items-center sm:gap-3 sm:p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-12 bg-blue-600 text-white"><Wallet className="size-5 sm:size-6" aria-hidden /></span>
        <span className="min-w-0">
          <span className="block text-sm font-bold leading-tight text-foreground sm:text-base">Import GCash history</span>
          <span className="hidden text-xs text-muted-foreground sm:block">Upload your GCash history PDF: payments that match exactly are marked paid</span>
        </span>
      </button>

      <Dialog open={open} onClose={() => { setOpen(false); reset() }} title="Import GCash history" size="lg"
        description="Upload the Transaction History PDF that GCash e-mails you. Payments that match exactly are marked paid; the others are listed with the reason.">
        <div className="space-y-4 text-sm">
          {!result && (<>
            <p className="flex items-start gap-2 rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <Clock className="mt-px size-4 shrink-0" aria-hidden />
              <span>GCash&apos;s history only goes up to <strong>yesterday</strong>. Payments made today can be checked tomorrow, so import the history each morning.</span>
            </p>
            <details className="rounded-xl border border-border bg-muted/30 p-3">
              <summary className="flex cursor-pointer items-center gap-2 font-semibold"><HelpCircle className="size-4 text-primary" />How it works, and how to get the file</summary>
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-muted-foreground">
                <li><strong className="text-foreground">Why:</strong> instead of checking hundreds of receipts one by one, UniMerch compares every GCash order with your own GCash history. Only payments that match <em>exactly</em> are marked paid.</li>
                <li><strong className="text-foreground">Get the file:</strong> in the GCash app, open your transaction history and request a copy for the dates you need (for example, this month). GCash sends it to your e-mail as a PDF.</li>
                <li><strong className="text-foreground">Password:</strong> the PDF is locked. Its password is your <strong>last name and the last 4 digits of your GCash number</strong>, all small letters, no spaces (e.g. <span className="font-mono">delacruz1234</span>). It is used only on this device to open the file and is never saved or sent.</li>
                <li><strong className="text-foreground">What is read:</strong> only money that came <em>into</em> this GCash number: from another GCash, from a bank or e-wallet (BDO, BPI, MariBank, Maya…), or a remittance. Money you sent out, GSave and payments are ignored.</li>
                <li><strong className="text-foreground">Paid from GCash:</strong> marked paid when the reference no. is the same as on the buyer&apos;s receipt and the amount is exactly what is due (full price, exactly 50%, or the balance).</li>
                <li><strong className="text-foreground">Paid from a bank or e-wallet:</strong> GCash gives it a new reference no., so it is marked paid when the amount, the bank, the last 4 digits of the account and the time (within 2 minutes) all match one payment.</li>
                <li><strong className="text-foreground">Remittances</strong> (Western Union, Wise, Palawan…): GCash doesn&apos;t say who sent them, so you check these yourself. We show which payment it probably is.</li>
                <li>Anything that doesn&apos;t match exactly is left for you to check, with the reason.</li>
                <li>Importing the same file again is safe: payments already counted are skipped.</li>
              </ol>
            </details>
          </>)}

          {accounts === null ? <div className="flex justify-center py-4"><Loader2 className="size-5 animate-spin text-primary" /></div>
          : accounts.length === 0 && !error ? (
            <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">Add your GCash account first: Storefront → Edit → Payments.</p>
          ) : !result && (
            <ImportForm accountId={accountId} setAccountId={setAccountId} setStatement={setStatement} accounts={accounts} file={file} setFile={setFile} setError={setError} account={account} password={password} setPassword={setPassword} reading={reading} read={read} />
          )}

          {error && <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/5 p-3 text-xs text-destructive"><AlertTriangle className="mt-px size-4 shrink-0" />{error}</p>}

          {wrongTries >= 3 && !statement && !result && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100">
              <p className="flex items-center gap-2 font-semibold"><HelpCircle className="size-4" />Can’t remember the password?</p>
              <p className="mt-1">GCash sets it, not UniMerch, and you can try as many times as you need: nothing is changed and nothing is locked. It is usually:</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5">
                <li>your <strong>last name as registered in GCash</strong>, in small letters, without spaces, dots or dashes;</li>
                <li>then the <strong>last 4 digits</strong> of the GCash number the file is for{account ? <> (<span className="font-mono">{account.number.slice(-4)}</span> for {account.number})</> : null}.</li>
              </ul>
              <p className="mt-1.5">Examples: Dela Cruz, 0917 123 4567 → <span className="font-mono">delacruz4567</span> · Santos-Reyes → <span className="font-mono">santosreyes4567</span></p>
              <p className="mt-1.5">Still not opening? Open the GCash e-mail again (the password rule is written there), or request a new copy of the history in the GCash app. Meanwhile you can still mark payments by hand on the Orders page.</p>
            </div>
          )}

          <ReadyToCheck statement={statement} result={result} credits={credits} creditTotal={creditTotal} ignored={ignored} importing={importing} runImport={runImport} />

          <ImportResults result={result} notes={notes} afterFile={afterFile} statement={statement} credits={credits} account={account} accounts={accounts} tab={tab} setTab={setTab} reset={reset} />
        </div>
      </Dialog>
    </>
  )
}
