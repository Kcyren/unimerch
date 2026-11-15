import { type Instrumentation } from "next"

/** Every server error (pages, server actions, API routes) goes to Sentry when SENTRY_DSN is set (lib/error-report.ts). */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (!process.env.SENTRY_DSN) return
  const { reportError } = await import("@/lib/error-report")
  const e = err instanceof Error ? err : new Error(String(err))
  await reportError({
    message: e.message,
    type: e.name,
    stack: e.stack,
    where: "server",
    url: request.path,
    method: request.method,
    digest: typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : undefined,
    tags: { route: context.routePath, kind: context.routeType },
  })
}
