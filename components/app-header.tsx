"use client"

import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { signOutToLogin } from "@/lib/saved-accounts"
import { Button } from "@/components/ui/button"
import { LogOut } from "lucide-react"
import { ProfileMenu } from "@/components/account/profile-menu"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { firstFilled } from "@/lib/first-filled"

export function AppHeader({
  fullName,
  email,
}: {
  fullName: string | null
  email: string
}) {
  const initials =
    firstFilled(fullName, email)
      .split(" ")
      .map((p) => p[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "U"

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-card/80 backdrop-blur">
      <div className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <Image
            src="/sorsu-seal.png"
            alt="Sorsogon State University seal"
            width={36}
            height={36}
            className="rounded-full ring-1 ring-border"
          />
          <span className="hidden font-serif text-base font-semibold sm:inline">
            <span className="text-primary">Uni</span>
            <span className="text-gold">Merch</span>
          </span>
        </Link>

        <div className="flex items-center gap-3">
          <NotificationBell />
          <Button variant="ghost" size="icon" onClick={() => { void signOutToLogin() }} aria-label="Sign out">
            <LogOut className="size-4" />
          </Button>
          <ProfileMenu name={fullName} email={email}
            items={[{ label: "My Account", href: "/account", icon: "profile" }]}>
            <span className="flex size-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
              {initials}
            </span>
            <span className="hidden text-left leading-tight sm:block">
              <span className="block text-sm font-medium">{firstFilled(fullName, "Member")}</span>
              <span className="block text-xs text-muted-foreground">{email}</span>
            </span>
          </ProfileMenu>
        </div>
      </div>
    </header>
  )
}
