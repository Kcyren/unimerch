"use client"

import { useState, useTransition } from "react"
import { Heart, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { toggleFollowSeller } from "@/app/seller/[sellerId]/actions"
import { unwrap } from "@/lib/action-result"
import { toast } from "@/components/ui/toaster"

export function SellerFollowButton({ sellerId, initiallyFollowing }: { sellerId: string; initiallyFollowing: boolean }) {
  const [following, setFollowing] = useState(initiallyFollowing)
  const [pending, startTransition] = useTransition()

  function handleClick() {
    if (following && !window.confirm("Unfollow this seller?")) return
    setFollowing((f) => !f)
    startTransition(async () => {
      try {
        unwrap(await toggleFollowSeller(sellerId))
      } catch (error) {
        setFollowing((f) => !f)
        toast({ variant: "error", title: "Could not update follow status", description: error instanceof Error ? error.message : "Please try again." })
      }
    })
  }

  return (
    <button
      onClick={handleClick}
      disabled={pending}
      className={cn(
        "flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-sm font-semibold transition-colors",
        following
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-foreground hover:border-primary/40 hover:bg-primary/5",
      )}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Heart className={cn("size-3.5", following && "fill-current")} />}
      {following ? "Following" : "Follow Seller"}
    </button>
  )
}
