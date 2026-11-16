"use client"

import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Home, LayoutGrid, PackageSearch, MessageCircle, Bell, Moon, Settings, HelpCircle, LifeBuoy, X, ChevronRight, Users, LogOut, Building2, Lightbulb,
} from "lucide-react"
import { ThemeSwitch } from "@/components/theme-select"
import { InstallAppMenuItem } from "@/components/pwa/install-app"
import { cn } from "@/lib/utils"
import { badgeText, useBadges } from "@/components/navigation/use-badges"
import { getBuyerBadges } from "@/app/nav-badge-actions"
import { signOutToLogin } from "@/lib/saved-accounts"
import { MODULES, dashboardHref, type DashboardSummary } from "@/lib/modules"
import type { VerificationState } from "@/components/verify/verification-nav"

type NavItem = { href: string; label: string; icon: React.ElementType }

const USER_NAV: NavItem[] = [
  { href: "/marketplace",            label: "Marketplace",  icon: Home },
  { href: "/marketplace/categories", label: "Categories",   icon: LayoutGrid },
  { href: "/marketplace/interest-checks", label: "Interest Checks", icon: Lightbulb },
  { href: "/marketplace/orders",     label: "My Orders",    icon: PackageSearch },
  { href: "/marketplace/messages",   label: "Messages",     icon: MessageCircle },
  { href: "/marketplace/notifications", label: "Notifications", icon: Bell },
  { href: "/marketplace/support",    label: "Chat Support", icon: LifeBuoy },
  { href: "/marketplace/account",    label: "My Account",   icon: Users },
  // Account & Security and Verification live under Settings
  { href: "/marketplace/settings",   label: "Settings",     icon: Settings },
  { href: "/marketplace/help",       label: "Help Centre",  icon: HelpCircle },
]

export function BurgerDrawer({
  open,
  onClose,
  dashboards = [],
  verification = "verified",
}: {
  open: boolean
  onClose: () => void
  dashboards?: DashboardSummary[]
  verification?: VerificationState
}) {
  const pathname = usePathname()
  // Number badges: orders to pick up, conversations with unread replies (scripts/32 §3e)
  const badges = useBadges("buyer", getBuyerBadges)
  const badgeOf = (href: string) => (href === "/marketplace/orders" ? badges.orders ?? 0 : href === "/marketplace/messages" ? badges.messages ?? 0 : 0)
  const nav = USER_NAV

  return (
    <>
      <div onClick={onClose}
        className={cn("fixed inset-0 z-50 bg-black/50 backdrop-blur-sm transition-opacity duration-300",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0")}
        aria-hidden />

      <div className={cn("fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-primary shadow-2xl transition-transform duration-300 ease-in-out",
          open ? "translate-x-0" : "-translate-x-full")}
        role="dialog" aria-modal aria-label="Navigation menu">

        <div className="flex items-center justify-between border-b border-primary-foreground/10 px-5 py-4">
          <Link href="/marketplace" onClick={onClose} className="flex items-center gap-2.5">
            <Image src="/sorsu-seal.png" alt="SorSU seal" width={36} height={36}
              className="rounded-full ring-1 ring-gold/60" />
            <div className="leading-tight">
              <p className="font-serif text-sm font-semibold text-primary-foreground">
                Uni<span className="text-amber-300">Merch</span>
              </p>
              <p className="text-[10px] text-primary-foreground/60">Sorsogon State University</p>
            </div>
          </Link>
          <button onClick={onClose}
            className="rounded-lg p-1.5 text-primary-foreground/60 transition-colors hover:bg-primary-foreground/10"
            aria-label="Close menu">
            <X className="size-5" />
          </button>
        </div>
        <div className="h-0.5 bg-gradient-to-r from-gold/80 via-gold/40 to-transparent" />

        <nav className="flex-1 overflow-y-auto py-3">
          {nav.map(({ href, label, icon: Icon }) => {
            const active = pathname === href
            return (
              <Link key={href + label} href={href} onClick={onClose}
                className={cn("group flex items-center gap-3 px-5 py-3 text-sm transition-colors",
                  active ? "bg-primary-foreground/10 text-amber-300" : "text-primary-foreground/80 hover:bg-primary-foreground/8 hover:text-primary-foreground")}>
                <Icon className={cn("size-5 shrink-0", active ? "text-gold" : "text-gold/60 group-hover:text-gold/80")} />
                <span className="flex-1 font-medium">{label}</span>
                {badgeOf(href) > 0 && (
                  <span className="min-w-5 rounded-full bg-gold px-1.5 text-center text-[11px] font-bold leading-5 text-primary">{badgeText(badgeOf(href))}</span>
                )}
                <ChevronRight className="size-4 opacity-30 group-hover:opacity-60" />
              </Link>
            )
          })}
          <div className="flex items-center gap-3 px-5 py-3 text-sm text-primary-foreground/80">
            <Moon className="size-5 shrink-0 text-gold/60" />
            <span className="flex-1 font-medium">Dark mode</span>
            <ThemeSwitch />
          </div>
          <InstallAppMenuItem onDone={onClose} />
          {dashboards.length > 0 && (
            <>
              <p className="px-5 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-widest text-primary-foreground/70">My dashboards</p>
              {dashboards.map((d) => (
                <a key={d.id} href={dashboardHref(d)} onClick={onClose}
                  className="group flex items-center gap-3 px-5 py-3 text-sm text-primary-foreground/80 hover:bg-primary-foreground/8 hover:text-primary-foreground">
                  <Building2 className="size-5 shrink-0 text-gold/60 group-hover:text-gold/80" />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate font-medium">{d.name}</span>
                    <span className="block text-[11px] text-primary-foreground/70">{MODULES[d.module].name}{d.isMain ? " · Main Admin" : ""}</span>
                  </span>
                  <ChevronRight className="size-4 opacity-30 group-hover:opacity-60" />
                </a>
              ))}
            </>
          )}
        </nav>

        <div className="border-t border-primary-foreground/10 px-5 py-4 flex items-center justify-between">
          <p className="text-xs text-primary-foreground/70">UniMerch v1.0 · Bulan Campus</p>
          <button onClick={signOutToLogin}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-primary-foreground/60 transition-colors hover:bg-primary-foreground/10 hover:text-primary-foreground">
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      </div>
    </>
  )
}
