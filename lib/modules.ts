import {
  BadgePercent,
  LayoutDashboard, ShieldCheck, Users, AlertOctagon, Store, ClipboardList, Building2,
  CheckSquare, BarChart2, FileText, Settings, Boxes, ShoppingCart, Package,
  Tag, CreditCard, MessageCircle, MessagesSquare, Megaphone, Wallet, Globe, UserCog, Flag, Coins, ReceiptText, HandCoins, ClipboardCheck, Warehouse, Truck, QrCode, RotateCcw, Star, Trash2, Ruler, type LucideIcon,
} from "lucide-react"

/**
 * Dashboards are management MODULES, not users. Users are assigned to a dashboard as its
 * Main Admin (full control, manages members) or as a member limited to the pages ticked
 * by the Main Admin. Each page below has a permission key; `null` = dashboard home (any member).
 */
export type ModuleKey = "verification" | "bao" | "supply_office" | "cashier" | "seller"

/** `short`: one-word label for the mobile bottom tabs (defaults to `label`). */
/** `group`: a small heading in the desktop sidebar where the group changes (pages are listed most important first) */
export type ModulePage = { group?: string; perm: string | null; label: string; short?: string; href: string; icon: LucideIcon }

export type ModuleDef = {
  key: ModuleKey
  name: string
  basePath: string
  pages: ModulePage[]
}

export const MODULES: Record<ModuleKey, ModuleDef> = {
  verification: {
    key: "verification",
    name: "Verification Admin",
    basePath: "/admin",
    pages: [
      { perm: null,            label: "Dashboard",           href: "/admin",            icon: LayoutDashboard },
      { group: "To do", perm: "queue",         label: "Verification Queue",  short: "Queue", href: "/admin/queue",      icon: ShieldCheck },
      { group: "To do", perm: "reports",       label: "Reported Accounts",   short: "Reports", href: "/admin/reports",    icon: Flag },
      { group: "To do", perm: "reports",       label: "Reported Reviews",    short: "Reviews", href: "/admin/review-reports", icon: Star },
      { group: "To do", perm: null,            label: "Support Chat",        short: "Support", href: "/admin/support",    icon: MessageCircle },
      { group: "Accounts", perm: "users",         label: "User Management",     short: "Users", href: "/admin/users",      icon: Users },
      { group: "Accounts", perm: "duplicates",    label: "Duplicate Detection", short: "Duplicates", href: "/admin/duplicates", icon: AlertOctagon },
      { group: "Stores", perm: "organizations", label: "Seller Management",   short: "Sellers", href: "/admin/sellers",    icon: Store },
      { group: "Stores", perm: "cashiers",      label: "Supply Office Branches", short: "Branches", href: "/admin/branches",   icon: Wallet },
      { group: "Setup & logs", perm: "dashboards",    label: "Dashboard Admins",    short: "Admins", href: "/admin/dashboards", icon: Building2 },
      { group: "Setup & logs", perm: "logs",          label: "Activity Logs",       short: "Logs", href: "/admin/logs",       icon: ClipboardList },
    ],
  },
  bao: {
    key: "bao",
    name: "Business Affairs Office",
    basePath: "/bao",
    pages: [
      { perm: null,          label: "Dashboard",          href: "/bao",             icon: LayoutDashboard },
      { group: "To do", perm: "approvals",   label: "Product Approvals", short: "Approvals",  href: "/bao/approvals",   icon: CheckSquare },
      { group: "Marketplace", perm: "marketplace", label: "Product Monitor", short: "Monitor",    href: "/bao/marketplace", icon: Globe },
      { group: "Marketplace", perm: "marketplace", label: "Marketplace",        href: "/bao/browse",      icon: Store },
      { group: "Marketplace", perm: "sellers",     label: "Seller Monitoring", short: "Sellers",  href: "/bao/sellers",     icon: Store },
      { group: "Marketplace", perm: "sellers",     label: "Store Scorecard", short: "Scorecard", href: "/bao/scorecard", icon: BarChart2 },
      { group: "Money & reports", perm: "royalty",     label: "Royalty Remittances", short: "Remittances", href: "/bao/remittances", icon: HandCoins },
      { group: "Money & reports", perm: "royalty",     label: "Royalty Earnings", short: "Royalty",   href: "/bao/royalty",     icon: Coins },
      { group: "Money & reports", perm: "reports",     label: "Sales Reports", short: "Reports",      href: "/bao/reports",     icon: FileText },
      { group: "Money & reports", perm: "analytics",   label: "BI Analytics", short: "Analytics",       href: "/bao/analytics",   icon: BarChart2 },
      { group: "Setup & logs", perm: "logs",        label: "Operational Logs", short: "Logs",   href: "/bao/logs",        icon: ClipboardList },
      { group: "Setup & logs", perm: "settings",    label: "Royalty Settings", short: "Settings",   href: "/bao/settings",    icon: Settings },
    ],
  },
  supply_office: {
    key: "supply_office",
    name: "Supply Office",
    basePath: "/supply-office",
    pages: [
      { perm: null,         label: "Dashboard",        href: "/supply-office",            icon: LayoutDashboard },
      { group: "Daily", perm: "orders",     label: "Orders",           href: "/supply-office/orders",     icon: ShoppingCart },
      { group: "Daily", perm: "orders",     label: "Pick-ups", href: "/supply-office/pickups", icon: QrCode },
      { group: "Daily", perm: "orders",     label: "Refunds", href: "/supply-office/refunds", icon: RotateCcw },
      { group: "Daily", perm: "orders",     label: "Size Requests", short: "Sizes", href: "/supply-office/size-requests", icon: Ruler },
      { group: "Daily", perm: "messages",   label: "Buyer Messages", short: "Messages",   href: "/supply-office/messages",   icon: MessageCircle },
      { group: "Products & stock", perm: "products",   label: "Products",         href: "/supply-office/products",   icon: Package },
      { group: "Products & stock", perm: "inventory",  label: "Inventory",        href: "/supply-office/inventory",  icon: Boxes },
      { group: "Products & stock", perm: "inventory",  label: "Branch & Collab Inventory", short: "Branches", href: "/supply-office/branch-inventory", icon: Warehouse },
      { group: "Products & stock", perm: "inventory",  label: "Disposal Monitoring", short: "Disposal", href: "/supply-office/disposal", icon: Trash2 },
      { group: "Products & stock", perm: "supply",     label: "Supply Requests", short: "Supply",   href: "/supply-office/special-orders", icon: Truck },
      { group: "Products & stock", perm: "restricted", label: "Restricted Items", short: "Restricted", href: "/supply-office/restricted", icon: ShieldCheck },
      { group: "Shop", perm: "products",   label: "Sales & Discounts", short: "Sales", href: "/supply-office/sales", icon: BadgePercent },
      { group: "Shop", perm: "products",   label: "Reviews", href: "/supply-office/reviews", icon: Star },
      { group: "Shop", perm: "storefront", label: "Storefront",       href: "/supply-office/shop",       icon: Store },
      { group: "Shop", perm: "storefront", label: "Banners",          href: "/supply-office/banners",    icon: Megaphone },
      { group: "Reports", perm: "reports",    label: "Sales Reports", short: "Reports",    href: "/supply-office/reports",    icon: FileText },
    ],
  },
  cashier: {
    key: "cashier",
    name: "Supply Office Branch",
    basePath: "/supply-branch",
    pages: [
      { perm: null,         label: "Dashboard",           href: "/supply-branch",            icon: LayoutDashboard },
      { group: "Daily", perm: "orders",     label: "Orders",              href: "/supply-branch/orders",     icon: ShoppingCart },
      { group: "Daily", perm: "orders",     label: "Pick-ups", href: "/supply-branch/pickups", icon: QrCode },
      { group: "Daily", perm: "orders",     label: "Refunds", href: "/supply-branch/refunds", icon: RotateCcw },
      { group: "Daily", perm: "orders",     label: "Size Requests", short: "Sizes", href: "/supply-branch/size-requests", icon: Ruler },
      { group: "Daily", perm: "messages",   label: "Buyer Messages", short: "Messages",      href: "/supply-branch/messages",   icon: MessageCircle },
      { group: "Products & stock", perm: "products",   label: "Products",            href: "/supply-branch/products",   icon: Package },
      { group: "Products & stock", perm: "inventory",  label: "Inventory",           href: "/supply-branch/inventory",  icon: Boxes },
      { group: "Products & stock", perm: "supply",     label: "Supply Requests", short: "Supply", href: "/supply-branch/supply-requests", icon: Truck },
      { group: "Products & stock", perm: "restricted", label: "Restricted Items", short: "Restricted",    href: "/supply-branch/restricted", icon: ShieldCheck },
      { group: "Shop", perm: "products",   label: "Sales & Discounts", short: "Sales", href: "/supply-branch/sales", icon: BadgePercent },
      { group: "Shop", perm: "products",   label: "Reviews", href: "/supply-branch/reviews", icon: Star },
      { group: "Shop", perm: "storefront", label: "Storefront",          href: "/supply-branch/shop",       icon: Store },
      { group: "Shop", perm: "storefront", label: "Banners",             href: "/supply-branch/banners",    icon: Megaphone },
      { group: "Money & reports", perm: "payments",   label: "Transaction History", short: "History", href: "/supply-branch/payments",   icon: CreditCard },
      { group: "Money & reports", perm: "reports",    label: "Sales Reports", short: "Reports",       href: "/supply-branch/reports",    icon: FileText },
    ],
  },
  seller: {
    key: "seller",
    name: "Seller Dashboard",
    basePath: "/seller",
    pages: [
      { perm: null,         label: "Dashboard",   href: "/seller",           icon: LayoutDashboard },
      { group: "Daily", perm: "orders",     label: "Orders",      href: "/seller/orders",    icon: ReceiptText },
      { group: "Daily", perm: "orders",     label: "Pick-ups", href: "/seller/pickups", icon: QrCode },
      { group: "Daily", perm: "orders",     label: "Refunds", href: "/seller/refunds", icon: RotateCcw },
      { group: "Daily", perm: "orders",     label: "Size Requests", short: "Sizes", href: "/seller/size-requests", icon: Ruler },
      { group: "Daily", perm: "messages",   label: "Buyer Messages", short: "Messages", href: "/seller/messages", icon: MessageCircle },
      { group: "Products & stock", perm: "products",   label: "Products",    href: "/seller/products",  icon: Tag },
      { group: "Products & stock", perm: "inventory",  label: "Inventory",   href: "/seller/inventory", icon: Boxes },
      { group: "Shop", perm: "products",   label: "Sales & Discounts", short: "Sales", href: "/seller/sales", icon: BadgePercent },
      { group: "Shop", perm: "products",   label: "Reviews", href: "/seller/reviews", icon: Star },
      { group: "Shop", perm: "storefront", label: "Storefront",  href: "/seller/shop",      icon: Store },
      { group: "Shop", perm: "storefront", label: "Banners",     href: "/seller/banners",   icon: Megaphone },
      { group: "Money & reports", perm: "payments",   label: "Payments",    href: "/seller/payments",  icon: CreditCard },
      { group: "Money & reports", perm: "reports",    label: "Sales Reports", short: "Reports", href: "/seller/reports", icon: FileText },
      { group: "Money & reports", perm: "analytics",  label: "Analytics",   href: "/seller/analytics", icon: BarChart2 },
      { group: "Money & reports", perm: "reports",    label: "Royalty",     href: "/seller/royalty",   icon: HandCoins },
      { group: "More", perm: "supply",     label: "Supply Requests", short: "Supply", href: "/seller/supply-requests", icon: Truck },
      { group: "More", perm: "messages",   label: "BAO Messages", short: "BAO Chat", href: "/seller/chat",      icon: MessagesSquare },
    ],
  },
}

export const MEMBERS_PAGE = { label: "Members", icon: UserCog }

/** Pages a Main Admin can grant to members (everything except the home page). */
export function grantablePages(module: ModuleKey) {
  // Pages sharing a permission become one checkbox ("Buyer Messages / BAO Messages")
  const byPerm = new Map<string, ModulePage & { perm: string }>()
  for (const p of MODULES[module].pages) {
    if (p.perm === null) continue
    const seen = byPerm.get(p.perm)
    byPerm.set(p.perm, seen ? { ...seen, label: `${seen.label} / ${p.label}` } : { ...p, perm: p.perm })
  }
  return [...byPerm.values()]
}

export function membersHref(module: ModuleKey) {
  return `${MODULES[module].basePath}/members`
}

/** Serializable dashboard context handed from server pages to the (client) ManagementShell. */
export type DashboardSummary = {
  id: string
  module: ModuleKey
  name: string
  storeId: string | null
  isMain: boolean
}

export type DashboardCtx = {
  userId: string
  email: string
  fullName: string | null
  module: ModuleKey
  dashboardId: string
  dashboardName: string
  storeId: string | null
  /** null means an existing seller has not yet been classified. */
  royaltyOrganization?: boolean | null
  isMain: boolean
  permissions: string[]
  dashboards: DashboardSummary[]
  /** Verified student / faculty / staff on store dashboards: may also shop (lib/member-shopping.ts) */
  canShop?: boolean
  /** A store member who could shop once their identity is verified */
  verifyToShop?: boolean
}

export function canUse(ctx: Pick<DashboardCtx, "isMain" | "permissions">, perm: string | null) {
  return ctx.isMain || perm === null || ctx.permissions.includes(perm)
}

/** Store accounts (Seller, Supply Office and its branches) change their login email instantly. */
export const INSTANT_EMAIL_MODULES: ModuleKey[] = ["seller", "supply_office", "cashier"]

/** Modules with many dashboards (one per organization / cashier branch). */
export const MULTI_INSTANCE: ModuleKey[] = ["seller", "cashier"]

/** Which dashboard opens first when a person manages more than one. */
export const DASHBOARD_PRIORITY: ModuleKey[] = ["verification", "bao", "supply_office", "cashier", "seller"]

/** The person's first dashboard by DASHBOARD_PRIORITY (undefined for plain buyers). */
export function primaryDashboard<T extends { module: ModuleKey }>(memberships: T[]): T | undefined {
  return [...memberships].sort((a, b) => DASHBOARD_PRIORITY.indexOf(a.module) - DASHBOARD_PRIORITY.indexOf(b.module))[0]
}

export function dashboardHref(d: DashboardSummary) {
  return MULTI_INSTANCE.includes(d.module) ? `/dashboards/switch?id=${d.id}` : MODULES[d.module].basePath
}
