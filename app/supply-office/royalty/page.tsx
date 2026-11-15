import { redirect } from "next/navigation"

// The Supply Office no longer pays royalty. Sales go to BAO through Sales Reports → Send to BAO.
export default function Page() {
  redirect("/supply-office/reports")
}
