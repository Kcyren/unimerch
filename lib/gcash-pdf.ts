"use client"

/**
 * Opens a GCash Transaction History PDF in the browser and reads it (lib/gcash-statement.ts).
 * The password is only used here, on the seller's device: it is never saved or sent anywhere.
 * pdf.js is loaded only when a file is opened; its worker is public/pdfjs/pdf.worker.min.mjs
 * (copied from pdfjs-dist 4.10.38 — copy it again when pdfjs-dist is updated).
 */
import { parseStatementItems, type PdfTextItem, type Statement } from "@/lib/gcash-statement"

export class GcashPdfError extends Error {
  readonly kind: "password" | "wrong_password" | "unreadable"
  constructor(message: string, kind: GcashPdfError["kind"]) {
    super(message)
    this.kind = kind
  }
}

export async function readGcashPdf(file: File, password: string): Promise<Statement> {
  // Only a real PDF: checked by its name/type and by its first bytes ("%PDF"), so a renamed photo or document is refused
  const data = new Uint8Array(await file.arrayBuffer())
  const looksPdf = (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) && data.length > 4
    && data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46
  if (!looksPdf) throw new GcashPdfError("This isn’t a PDF. Upload the GCash Transaction History PDF from your e-mail (not a screenshot or photo).", "unreadable")
  if (data.length > 20 * 1024 * 1024) throw new GcashPdfError("This file is too big for a GCash history. Choose a shorter date range in GCash.", "unreadable")
  const pdfjs = await import("pdfjs-dist")
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"
  let doc
  try {
    doc = await pdfjs.getDocument({ data, password, isEvalSupported: false }).promise
  } catch (e) {
    const name = (e as { name?: string; code?: number } | null)?.name
    const code = (e as { code?: number } | null)?.code
    if (name === "PasswordException") {
      // code 1 = a password is needed, 2 = the password is wrong
      throw code === 1
        ? new GcashPdfError("This file needs its password.", "password")
        : new GcashPdfError("That password didn’t open the file. It is your last name and the last 4 digits of your GCash number, e.g. delacruz1234.", "wrong_password")
    }
    throw new GcashPdfError("This file couldn’t be opened. Upload the PDF GCash sent to your e-mail.", "unreadable")
  }
  const items: PdfTextItem[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent()
    for (const it of content.items) {
      if (!("str" in it) || !it.str.trim()) continue
      items.push({ str: it.str, x: it.transform[4], right: it.transform[4] + it.width, y: it.transform[5], page: p })
    }
  }
  await doc.destroy()
  return parseStatementItems(items)
}
