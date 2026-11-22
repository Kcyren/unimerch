import { HomeBanners } from "@/components/marketplace/home-banners"
import { CategoryGrid } from "@/components/marketplace/category-grid"
import { ProductGrid } from "@/components/marketplace/product-grid"
import { HomeInterestChecks } from "@/components/marketplace/home-interest-checks"
import { HomeBestSellers, HomeBuyAgain, HomeHotDeals, HomeNewArrivals } from "@/components/marketplace/home-product-strip"
import { HelpTour } from "@/components/help/help-tour"

/** The marketplace is the same for every user; management happens inside dashboards. */
export default function MarketplacePage() {
  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6">
      {/* The page's main heading, for screen readers (the banners and sections are the visual start) */}
      <h1 className="sr-only">UniMerch marketplace</h1>
      <HomeBanners />
      <HomeBuyAgain />
      <HomeHotDeals />
      <HomeNewArrivals />
      <CategoryGrid />
      <HomeBestSellers />
      <HomeInterestChecks />
      <ProductGrid title="Campus Marketplace" />
      <p className="text-center text-xs text-muted-foreground">New to UniMerch? <HelpTour role="buyer" /></p>
    </div>
  )
}
