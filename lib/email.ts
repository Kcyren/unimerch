/**
 * App emails through Resend (https://resend.com). Off until RESEND_API_KEY and EMAIL_FROM are set in
 * the server environment; until then it quietly does nothing, so nothing else depends on it.
 * Server-only (it uses a secret key). Never throws: a missed email must not undo an action.
 *
 * Password-reset and sign-up emails are sent by Supabase itself; point Supabase's SMTP settings at
 * Resend so those reach any inbox too (see docs/OPERATIONS.md).
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c)

export async function sendEmail({ to, subject, text, href }: { to: string; subject: string; text: string; href?: string | null }) {
  const key = process.env.RESEND_API_KEY
  const from = process.env.EMAIL_FROM // e.g. "UniMerch <noreply@your-domain>"
  if (!key || !from || !to) return false
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? ""
  const link = href && site ? new URL(href, site).toString() : null
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px;color:#1f1f1f">
  <p style="font-size:13px;color:#7a1f2b;font-weight:700;letter-spacing:.04em;margin:0 0 12px">UNIMERCH · SORSU</p>
  <h1 style="font-size:20px;margin:0 0 12px">${esc(subject)}</h1>
  <p style="font-size:15px;line-height:1.5;margin:0 0 20px">${esc(text)}</p>
  ${link ? `<a href="${esc(link)}" style="display:inline-block;background:#7a1f2b;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600">Open UniMerch</a>` : ""}
  <p style="font-size:12px;color:#777;margin-top:28px">You're receiving this because of your UniMerch account.</p>
</div>`
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject, text: link ? `${text}\n\n${link}` : text, html }),
    })
    if (!res.ok) console.error("sendEmail:", res.status, await res.text().catch(() => ""))
    return res.ok
  } catch (err) {
    console.error("sendEmail:", err)
    return false
  }
}
