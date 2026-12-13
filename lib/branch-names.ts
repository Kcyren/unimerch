import { CAMPUS_LABELS, type Campus } from "@/lib/roles"
import { collegeLabel } from "@/lib/campus-catalog"
import { lookUp } from "@/lib/look-up"

/** What a Supply Office branch serves. Centralized branches still belong to a campus location. */
export type CashierScope = "campus" | "department" | "centralized"

export const CASHIER_SCOPE_LABELS: Record<CashierScope, string> = {
  campus: "Whole campus branch",
  department: "One department",
  centralized: "Centralized (university-wide)",
}

/** Short campus name, e.g. "Bulan Campus" → used in branch names. */
function campusShort(campus: string | null | undefined) {
  return lookUp(CAMPUS_LABELS, campus) ?? "Unknown campus"
}

export function cashierBranchName(campus: Campus, scope: CashierScope, department?: string | null) {
  const where = campusShort(campus)
  // e.g. "Sorsogon State University – Bulan Campus" (the menu already says "Supply Office Branch")
  if (scope === "department") return `Sorsogon State University – ${where} (${collegeLabel(department, { short: true }) ?? department})`
  if (scope === "centralized") return `Sorsogon State University – ${where} (Centralized)`
  return `Sorsogon State University – ${where}`
}
