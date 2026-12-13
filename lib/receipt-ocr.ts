"use client"

/**
 * Reads a GCash receipt screenshot in the buyer's browser (OCR with tesseract.js) and returns its
 * fields (lib/gcash-receipt.ts). The image is read on the device; only the fields are sent with
 * the order. tesseract.js and its English data (about 3 MB) load the first time a receipt is read.
 */
import { parseReceiptText, type ReceiptFields } from "@/lib/gcash-receipt"
import type { Fn, With } from "@/lib/types"

type Worker = { recognize: Fn<[image: Blob], Promise<{ data: { text: string } }>>; terminate: () => Promise<unknown> }
let workerPromise: Promise<Worker> | null = null

async function getWorker(): Promise<Worker> {
  workerPromise ??= (async () => {
    const { createWorker } = await import("tesseract.js")
    return (await createWorker("eng")) as unknown as Worker
  })().catch((e) => { workerPromise = null; throw e })
  return await workerPromise
}

/** Larger text reads better: small screenshots (e.g. sent through Messenger) are scaled up */
async function prepare(file: Blob): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file)
    if (bmp.width >= 900) return file
    const scale = 900 / bmp.width
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    const ctx = canvas.getContext("2d")
    if (!ctx) return file
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((res) => canvas.toBlob((b) => res(b ?? file), "image/png"))
  } catch {
    return file
  }
}

export async function scanReceipt(file: Blob): Promise<With<ReceiptFields, { text: string }>> {
  const worker = await getWorker()
  const { data } = await worker.recognize(await prepare(file))
  return { ...parseReceiptText(data.text), text: data.text }
}
