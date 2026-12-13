"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { ManagementShell } from "@/components/management/management-shell"
import type { DashboardCtx } from "@/lib/modules"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Check, Loader2, Percent, Settings as SettingsIcon } from "lucide-react"
import { BaoPaymentOptionsCard } from "@/components/bao/payment-options-card"
import { confirmAction } from "@/components/ui/confirm"

export function BaoSettingsPage({ ctx }: { ctx: DashboardCtx }) {
  const [rateInput, setRateInput] = useState("")
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedRate, setSavedRate] = useState<number | null>(null)

  useEffect(() => {
    const supabase = createClient()
    let active = true
    async function loadRate() {
      try {
        const { data, error: loadError } = await supabase.from("bao_settings").select("global_royalty_percentage").eq("id", 1).maybeSingle()
        if (loadError) throw new Error(`Could not load the royalty rate: ${loadError.message}`)
        if (data?.global_royalty_percentage == null) throw new Error("The BAO royalty settings are missing. Ask an administrator to restore them.")
        if (active) {
          setRateInput(String(data.global_royalty_percentage))
          setSavedRate(Number(data.global_royalty_percentage))
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not load the royalty rate.")
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadRate()
    return () => { active = false }
  }, [])

  async function handleSave() {
    setError(null)
    setSaved(false)
    const input = rateInput.trim()
    const royaltyRate = Number(input)
    if (!/^\d+(?:\.\d{1,2})?$/.test(input) || !Number.isFinite(royaltyRate) || royaltyRate < 0 || royaltyRate > 100) {
      setError("Enter a royalty rate from 0 to 100 with at most two decimal places.")
      return
    }
    if (royaltyRate !== savedRate && !(await confirmAction(
      `Change the royalty rate to ${royaltyRate}%?

Eligible organization logo products and new orders will use ${royaltyRate}%. Existing orders keep their recorded rate. Supply Office, branch and collaboration sales are excluded.`,
    ))) return
    setSaving(true)
    try {
      const { data, error: saveError } = await createClient().from("bao_settings")
        .update({ global_royalty_percentage: royaltyRate, updated_at: new Date().toISOString() })
        .eq("id", 1).select("global_royalty_percentage").maybeSingle()
      if (saveError) throw new Error(`Could not save the royalty rate: ${saveError.message}`)
      if (!data) throw new Error("The royalty rate was not updated. Check your permissions and BAO settings.")
      setSavedRate(Number(data.global_royalty_percentage))
      setRateInput(String(data.global_royalty_percentage))
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the royalty rate.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Platform Settings" description="Manage the shared royalty rate and BAO payment options." />
      <div className="mt-6 max-w-xl space-y-5">
        <Card className="border-primary/10">
          <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 font-serif text-base"><Percent className="size-4 text-gold" />Royalty rate</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-1.5">
              <Label>Logo-item royalty rate (%)</Label>
              <Input type="number" min="0" max="100" step="0.01" value={rateInput} disabled={loading || saving} onChange={(e) => { setRateInput(e.target.value); setSaved(false) }} />
              <p className="text-xs text-muted-foreground">The rate applies to eligible organization logo sales. Existing orders keep their recorded rate.</p>
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button onClick={() => { void handleSave() }} disabled={loading || saving || savedRate === null} className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
              {loading || saving ? <Loader2 className="size-4 animate-spin" /> : saved ? <Check className="size-4" /> : <SettingsIcon className="size-4" />}
              {saved ? "Saved" : "Save rate"}
            </Button>
            <p className="text-xs text-muted-foreground">Low-stock threshold and automatic approval controls are not available because they are not yet connected to the system.</p>
          </CardContent>
        </Card>
        <BaoPaymentOptionsCard />
      </div>
    </ManagementShell>
  )
}

