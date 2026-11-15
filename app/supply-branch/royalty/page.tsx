import { redirect } from "next/navigation"

// Branches do not remit royalty; historical Supply Office balances remain available to the Main office.
export default function Page() {
  redirect("/supply-branch")
}
