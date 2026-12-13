/** Security headers on every response. Data is encrypted in transit (HTTPS/TLS, enforced by HSTS)
 *  and at rest by Supabase (AES-256 on the database and storage). */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Nobody may embed UniMerch in a frame (clickjacking)
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
]

// Product photos, logos and banners live in the project's Supabase Storage
const storageHost = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname } catch { return "" }
})()

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Excel reports are made in the browser. The server never runs this package, so it is not bundled there
  serverExternalPackages: ["exceljs"],
  images: {
    // Only Storage photos are optimized (components/ui/smart-image.tsx leaves other hosts as they are)
    remotePatterns: storageHost ? [{ protocol: "https", hostname: storageHost, pathname: "/storage/v1/object/public/**" }] : [],
    // On IPv6-only networks (mobile data, some Wi-Fi) Supabase resolves to a NAT64 address (64:ff9b::…),
    // which Next.js counts as "private" and refuses, so every photo shows as broken. Development only,
    // and only for the Storage host above: production servers resolve Supabase normally.
    dangerouslyAllowLocalIP: process.env.NODE_ENV !== "production",
    // Every upload gets a new file name, so a resized copy never goes stale: keep it 31 days
    minimumCacheTTL: 2678400,
  },
  // allow accessing the dev server from other devices on the LAN (e.g. phone testing)
  allowedDevOrigins: ["192.168.56.1"],
  experimental: {
    // PWA: detect lost connections, retry navigations / Server Actions when back online (useOffline hook)
    useOffline: true,
  },
  // Old "Cashier" links (bookmarks, saved notifications) now live under the Supply Office branch
  async redirects() {
    return [
      // Pre-order Forms were removed: pre-orders are handled on Orders (Orders by product, Notify)
      { source: "/seller/preorders/:path*", destination: "/seller/orders", permanent: false },
      { source: "/supply-office/preorders/:path*", destination: "/supply-office/orders", permanent: false },
      { source: "/supply-branch/preorders/:path*", destination: "/supply-branch/orders", permanent: false },
      { source: "/cashier", destination: "/supply-branch", permanent: true },
      { source: "/cashier/:path*", destination: "/supply-branch/:path*", permanent: true },
      { source: "/admin/cashiers", destination: "/admin/branches", permanent: true },
    ]
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // The service worker must never be cached, or installed apps keep running an old version
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ]
  },
}

export default nextConfig
