"use client"

import { CAMPUS_LABELS } from "@/lib/roles"
import { IDENTITY_CAMPUSES, STORE_CAMPUSES, collegesFor, programsFor } from "@/lib/campus-catalog"
import { cn } from "@/lib/utils"
import type { Campus } from "@/lib/roles"
import type { College, Program } from "@/lib/campus-catalog"
import type { Fn } from "@/lib/types"

export type CampusCollegeProgram = { campus: string; college: string; program: string }

const selectClass =
  "mt-1.5 h-8 max-md:h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm dark:bg-input/30 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"

function CampusAndCollegeFields({ wantsProgram, idPrefix, disabled, value, onChange, campuses, collegeOptional, colleges, programRequired, programs }: { wantsProgram: boolean; idPrefix: string; disabled: boolean; value: CampusCollegeProgram; onChange: Fn<[v: CampusCollegeProgram]>; campuses: Campus[]; collegeOptional: boolean; colleges: College[]; programRequired: boolean; programs: Program[] }) {
  return (
    <div className={cn("grid gap-4", wantsProgram ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
      <div>
        <label htmlFor={`${idPrefix}-campus`} className="text-sm font-medium">Campus</label>
        <select id={`${idPrefix}-campus`} className={selectClass} disabled={disabled} value={value.campus}
          onChange={(e) => onChange({ campus: e.target.value, college: "", program: "" })}>
          <option value="">Select campus</option>
          {campuses.map((c) => <option key={c} value={c}>{CAMPUS_LABELS[c]}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-college`} className="text-sm font-medium">
          College / department{collegeOptional && <span className="font-normal text-muted-foreground"> (optional)</span>}
        </label>
        <select id={`${idPrefix}-college`} className={selectClass} disabled={disabled || !value.campus} value={value.college}
          onChange={(e) => onChange({ ...value, college: e.target.value, program: "" })}>
          <option value="">{!value.campus ? "Choose a campus first" : collegeOptional ? "Whole campus" : "Select college"}</option>
          {colleges.map((c) => <option key={c.code} value={c.code}>{c.abbr} — {c.name}</option>)}
        </select>
      </div>
      {wantsProgram && (
        <div>
          <label htmlFor={`${idPrefix}-program`} className="text-sm font-medium">
            Course / program{!programRequired && <span className="font-normal text-muted-foreground"> (optional)</span>}
          </label>
          <select id={`${idPrefix}-program`} className={selectClass} disabled={disabled || !value.college} value={value.program}
            onChange={(e) => onChange({ ...value, program: e.target.value })}>
            <option value="">{!value.college ? "Choose a college first" : programRequired ? "Select course / program" : "None"}</option>
            {programs.map((p) => <option key={p.code} value={p.code}>{p.abbr} — {p.name}</option>)}
          </select>
          {!disabled && !value.college && (
            <p className="mt-1 text-[11px] text-muted-foreground">{value.campus ? "Pick your college first, then your program." : "Pick your campus and college first."}</p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Campus → College → Course/program dropdowns from the official catalog (lib/campus-catalog.ts).
 *  • mode "identity" (people): Baribag Extension listed under Main; the program is required for students.
 *  • mode "store" (sellers / branches): Baribag is part of Main; no program; college optional.
 * Choosing a campus clears a college from another campus, and so on down the chain.
 */
export function CampusCollegeProgramFields({
  value, onChange, mode = "identity", affiliation = "student", disabled = false, idPrefix = "ccp", collegeOptional = false,
}: {
  value: CampusCollegeProgram
  onChange: Fn<[v: CampusCollegeProgram]>
  mode?: "identity" | "store"
  affiliation?: string
  disabled?: boolean
  idPrefix?: string
  /** Stores: "Whole campus / no college" allowed */
  collegeOptional?: boolean
}) {
  const campuses = mode === "store" ? STORE_CAMPUSES : IDENTITY_CAMPUSES
  const colleges = collegesFor(value.campus, { forStores: mode === "store" })
  const programs = programsFor(value.college)
  const wantsProgram = mode === "identity" && affiliation !== "external"
  const programRequired = wantsProgram && affiliation === "student"

  return (
    <CampusAndCollegeFields wantsProgram={wantsProgram} idPrefix={idPrefix} disabled={disabled} value={value} onChange={onChange} campuses={campuses} collegeOptional={collegeOptional} colleges={colleges} programRequired={programRequired} programs={programs} />
  )
}
