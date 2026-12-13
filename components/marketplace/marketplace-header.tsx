"use client"

import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useState } from "react"
import { Search, ShoppingCart, Menu, LayoutDashboard, BadgeCheck } from "lucide-react"
import { BurgerDrawer } from "./burger-drawer"
import { ProfileMenu } from "@/components/account/profile-menu"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { MessagesLink } from "@/components/messages/messages-link"
import { ThemeToggle } from "@/components/theme-select"
import { AFFILIATION_LABELS } from "@/lib/roles"
import { dashboardHref, type DashboardSummary } from "@/lib/modules"
import { useCart } from "@/lib/cart-context"
import { cn } from "@/lib/utils"
import { useBadges } from "@/components/navigation/use-badges"
import { getBuyerBadges } from "@/app/nav-badge-actions"
import { HistoryButtons } from "@/components/navigation/history-nav"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"

function HeaderActions({ isGuest, itemCount, hasDashboards, dashHref, fullName, email, avatarUrl, initials, isVerified, affiliation }: { isGuest: boolean; itemCount: number; hasDashboards: boolean; dashHref: string; fullName: string | null | undefined; email: string | null | undefined; avatarUrl: string | null | undefined; initials: string; isVerified: boolean; affiliation: string | null | undefined }) {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">

      {/* Dark mode — on phones it lives in the menu drawer */}
      <ThemeToggle tone="dark" className="hidden sm:block" />

      {/* Notifications */}
      {isGuest ? null : <NotificationBell tone="dark" />}

      {/* Messages */}
      {isGuest ? null : <MessagesLink />}

      {/* Cart — for buyers on phones/tablets it lives in the bottom tabs instead */}
      <Link href="/marketplace/cart" className="relative hidden rounded-lg p-2 text-primary-foreground/80 transition-colors hover:bg-primary-foreground/10 active:scale-95 lg:block" aria-label={itemCount > 0 ? `Cart, ${itemCount > 99 ? "99+" : itemCount} items` : "Cart"}>
        <ShoppingCart className="size-5" />
        {itemCount > 0 && (
          <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-gold text-[10px] font-bold text-on-gold">
            {itemCount > 99 ? "99+" : itemCount}
          </span>
        )}
      </Link>

      {/* Dashboard shortcut — only for users assigned to a management dashboard */}
      {hasDashboards && (
        <Link href={dashHref} className="hidden rounded-lg p-2 text-primary-foreground/80 transition-colors hover:bg-primary-foreground/10 active:scale-95 sm:block" aria-label="My Dashboard">
          <LayoutDashboard className="size-5" />
        </Link>
      )}

      {/* Avatar */}
      {isGuest ? (
        <Link href="/auth/login" className="ml-1 rounded-lg bg-amber-300 px-3 py-1.5 text-xs font-bold text-primary transition-colors hover:bg-amber-200">
          Log in
        </Link>
      ) : <ProfileMenu name={fullName} email={email} avatarUrl={avatarUrl} initials={initials} buttonClassName="ml-1"
        subtitle={isVerified ? `Verified ${lookUp(AFFILIATION_LABELS, affiliation) ?? "member"}` : "Guest · not verified"}
        items={[
          { label: "My Profile", href: "/marketplace/account", icon: "profile" },
          { label: "Chat Support", href: "/marketplace/support", icon: "support" },
          { label: "Settings", href: "/marketplace/settings", icon: "settings" },
        ]}>
        <span
          className="relative flex size-8 items-center justify-center rounded-full bg-gold text-on-gold text-xs font-bold"
          title={isVerified ? `Verified ${lookUp(AFFILIATION_LABELS, affiliation) ?? ""}`.trim() : "Guest — not verified"}
        >
          {avatarUrl ? <Image src={avatarUrl} alt="" fill sizes="32px" className="rounded-full object-cover" /> : initials}
          {isVerified && (
            <BadgeCheck className="absolute -bottom-1 -right-1 size-4 rounded-full bg-primary fill-emerald-500 text-primary" aria-label="Verified" />
          )}
        </span>
      </ProfileMenu>}
    </div>
  )
}

export function MarketplaceHeader({
  dashboards = [],
  fullName,
  email,
  avatarUrl,
  isVerified = false,
  affiliation,
}: {
  dashboards?: DashboardSummary[]
  fullName?: string | null
  email?: string | null
  avatarUrl?: string | null
  isVerified?: boolean
  affiliation?: string | null
}) {
  const pathname = usePathname()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [query, setQuery] = useState("")
  const { itemCount } = useCart()
  // Unread replies live in the menu on phones: a dot on the menu button
  const badges = useBadges("buyer", getBuyerBadges)
  const unread = (badges.messages ?? 0) > 0

  const isGuest = !email
  const hasDashboards = dashboards.length > 0
  const dashHref = dashboards.length === 1 ? dashboardHref(dashboards[0]) : "/dashboard"
  const initials = firstFilled(fullName, "U").split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()

  return (
    <>
      <header className="sticky top-0 z-40 bg-primary shadow-md">
        <div className="flex h-14 w-full items-center gap-2 px-3 sm:h-16 sm:px-6">
          {/* Hamburger — mobile */}
          <button
            onClick={() => setDrawerOpen(true)}
            className="relative shrink-0 rounded-lg p-1.5 text-primary-foreground/80 transition-colors hover:bg-primary-foreground/10 active:scale-95 lg:hidden"
            aria-label={unread ? "Open menu — unread messages" : "Open menu"}
          >
            <Menu className="size-5" />
            {unread && <span className="absolute right-1 top-1 size-2 rounded-full bg-gold ring-2 ring-primary" aria-hidden />}
          </button>

          {/* Logo (on phones only on the home page, so the search box keeps its room) */}
          <Link href="/marketplace" className={cn("shrink-0 items-center gap-2", pathname === "/marketplace" ? "flex" : "hidden sm:flex")}>
            <Image src="/sorsu-seal.png" alt="SorSU seal" width={32} height={32}
              className="rounded-full ring-1 ring-primary-foreground/30" />
            <span className="hidden font-serif text-sm font-semibold text-primary-foreground sm:inline lg:text-base">
              Uni<span className="text-amber-300">Merch</span>
            </span>
          </Link>

          {/* Back / Forward through the pages visited in this tab */}
          <HistoryButtons fallbackHref="/marketplace" tone="dark" />

          {/* Search bar — products and stores */}
          <div className="flex min-w-0 flex-1 justify-center"><form action="/marketplace/search" role="search" className="relative w-full min-w-0 max-w-xl">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              name="q"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search campus goods, orgs, merch…"
              aria-label="Search products and stores"
              className="h-9 w-full rounded-full border border-transparent bg-background pl-9 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-gold focus:outline-none focus:ring-2 focus:ring-gold/30"
            />
          </form></div>

          {/* Right icons */}
          <HeaderActions isGuest={isGuest} itemCount={itemCount} hasDashboards={hasDashboards} dashHref={dashHref} fullName={fullName} email={email} avatarUrl={avatarUrl} initials={initials} isVerified={isVerified} affiliation={affiliation} />
        </div>
        <div className="h-0.5 w-full bg-gold/70" />
      </header>

      <BurgerDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} dashboards={dashboards} />
    </>
  )
}
