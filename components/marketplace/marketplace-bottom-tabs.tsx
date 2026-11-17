"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Home, Store, ShoppingCart, Package, Users, LayoutDashboard,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { dashboardHref, type DashboardSummary } from "@/lib/modules"
import { useCart } from "@/lib/cart-context"
import { badgeText, useBadges } from "@/components/navigation/use-badges"
import { getBuyerBadges } from "@/app/nav-badge-actions"

type Tab = { label: string; href: string; icon: LucideIcon; highlight?: boolean }

/**
 * Buyers: Stores · Cart · Market (centre) · Orders · Account.
 * Store-dashboard members who also shop (lib/member-shopping.ts): Dashboard in place of Stores.
 */
function buildTabs(dashboards: DashboardSummary[]): Tab[] {
  return [
    dashboards.length > 0
      ? { label: "Dashboard", href: dashboards.length === 1 ? dashboardHref(dashboards[0]) : "/dashboard", icon: LayoutDashboard }
      : { label: "Stores",   href: "/marketplace/stores",     icon: Store },
    { label: "Cart",     href: "/marketplace/cart",       icon: ShoppingCart },
    { label: "Market",   href: "/marketplace",            icon: Home, highlight: true },
    { label: "Orders",   href: "/marketplace/orders",     icon: Package },
    { label: "Account",  href: "/marketplace/account",    icon: Users },
  ]
}

export function MarketplaceBottomTabs({ dashboards = [] }: { dashboards?: DashboardSummary[] }) {
  const pathname = usePathname()
  const tabs = buildTabs(dashboards)
  const { itemCount } = useCart()
  // Number badges: orders to pick up, conversations with unread replies (scripts/32 §3e)
  const badges = useBadges("buyer", getBuyerBadges)
  const badgeOf = (href: string) => (href === "/marketplace/orders" ? badges.orders ?? 0 : href === "/marketplace/messages" ? badges.messages ?? 0 : 0)

  function isActive(href: string) {
    if (href === "/marketplace") return pathname === "/marketplace"
    return pathname === href || pathname.startsWith(href + "/")
  }

  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 border-t border-border bg-card shadow-[0_-2px_16px_rgba(0,0,0,0.07)] lg:hidden">
      <div className="mx-auto flex h-16 max-w-lg items-end justify-around px-2 pb-2 pt-1">
        {tabs.map((tab) => {
          const active = isActive(tab.href)
          const Icon = tab.icon
          return (
            <Link key={tab.label} href={tab.href}
              className={cn(
                "relative flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium transition-all active:scale-95",
                active ? "text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {active && <span className="absolute bottom-0 left-1/2 h-0.5 w-5 -translate-x-1/2 rounded-full bg-gold" />}
              {tab.highlight ? (
                <span className={cn(
                  "flex size-10 -mt-5 items-center justify-center rounded-2xl shadow-lg transition-all active:scale-95",
                  active ? "bg-primary" : "bg-primary/90 hover:bg-primary",
                )}>
                  <Icon className="size-5 text-primary-foreground" />
                </span>
              ) : (
                <span className="relative">
                  <Icon className="size-5" />
                  {tab.href === "/marketplace/cart" && itemCount > 0 && (
                    <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold text-on-gold">
                      {itemCount > 99 ? "99+" : itemCount}
                    </span>
                  )}
                  {badgeOf(tab.href) > 0 && (
                    <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white ring-2 ring-card"
                      aria-label={`${badgeOf(tab.href)} waiting`}>{badgeText(badgeOf(tab.href))}</span>
                  )}
                </span>
              )}
              <span className={cn(tab.highlight && "mt-1")}>{tab.label}</span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
