import type { Metadata } from "next"
import Link from "next/link"
import { LegalPage, type LegalSection } from "@/components/legal-page"

export const metadata: Metadata = {
  title: "Terms and Conditions · UniMerch",
  description: "The terms that govern buying and selling on UniMerch, the Sorsogon State University campus marketplace.",
}

const SECTIONS: LegalSection[] = [
  {
    title: "About UniMerch and these terms",
    points: [
      "UniMerch is the official online campus marketplace of Sorsogon State University (SorSU). It connects buyers with accredited student organizations, the University Supply Office and its campus branches (the “Sellers”) for university merchandise, uniforms and supplies.",
      "These Terms and Conditions (the “Terms”) are a binding agreement between you and the University regarding your use of UniMerch. By creating an account, signing in with Google, or using the platform in any way, you confirm that you have read, understood and agreed to these Terms and to our Privacy Policy.",
      "If the Terms change in a way that needs your agreement, we will ask you to accept the new version the next time you sign in. If you do not agree, you must stop using your account.",
    ],
  },
  {
    title: "Definitions",
    points: [
      "“Buyer” is anyone who browses or orders on UniMerch. “Seller” is an accredited organization, the Supply Office or a Supply Office Branch that lists and fulfils products.",
      "“Verified member” is a student, faculty member or staff member whose identity has been approved by the Verification Admin. “Guest” is any account that is not verified.",
      "“Restricted item” is a product limited to certain roles or programs (for example, official uniforms). “BAO” is the Business Affairs Office. “Pre-order” is an order for an item that is not yet in stock or that is made to order.",
    ],
  },
  {
    title: "Eligibility and your account",
    points: [
      "UniMerch is open to the SorSU community and to the public for regular items. You must give accurate information, including your real full name and a working contact number, so Sellers can confirm and hand over your orders.",
      "One account per person. Keep your password private. You are responsible for all activity and orders made through your account and must tell us promptly if you suspect unauthorized use.",
      "Accounts assigned to a management dashboard (Verification Admin, BAO, Supply Office, Supply Office Branches and Seller organizations) exist for managing and selling. Unless the account holder is also a verified member, they cannot place buyer orders.",
      "We may suspend, restrict or remove accounts that give false information, are duplicates, or break these Terms.",
    ],
  },
  {
    title: "Guest accounts and identity verification",
    points: [
      "You may browse and buy regular items as a guest. Verification is optional and can be completed now or later from the menu (Apply for verification) or at /verify. You can choose “Remind me tomorrow” on the verification reminder; we will remind you again the next day.",
      "To buy restricted items you must verify by submitting your details and a valid School ID (and a Certificate of Registration for students). The Verification Admin reviews each application and may approve it, ask for a better document, or decline it. A declined user remains a guest.",
      "A guest may also be asked to send a photo of an ID when an item or a pre-order needs it. IDs are used only to confirm identity and hand over the order, as explained in the Privacy Policy.",
      "Submitting a false, altered or someone else's ID is a serious violation and may result in a permanent ban and referral to University authorities.",
    ],
  },
  {
    title: "Products, prices and availability",
    points: [
      "Products are reviewed by BAO before they are published. Sellers are responsible for accurate names, descriptions, photos, prices, options and stock.",
      "A product may have options such as design, color or size. Each combination can have its own price, stock and item code. The price and availability shown after you choose your options are what apply to your order.",
      "Stock is limited and shown as a guide. A Seller may cancel an order if an item turns out to be unavailable, and any amount you paid for it will be returned through the Seller.",
      "A listing with a last selling date is hidden after that date ends. Existing orders remain in your order history.",
      "An interest check is not an order or payment. A signed-in buyer can express interest once per product and remove that interest while the listing is available.",
    ],
  },
  {
    title: "Ordering and payment",
    points: [
      "Each checkout covers items from one shop, so you pay one Seller one amount.",
      "Pay only through the methods shown at checkout for that product: walk-in (cash at the shop's counter) and/or online (such as GCash). For online payment, upload a clear receipt showing the exact amount and reference number. Orders are processed once the Seller confirms payment.",
      "UniMerch does not hold your money. Payments go directly to the Seller, who is responsible for confirming them. Keep your receipt until you have claimed your order.",
      "Bring a valid I.D. and your order number when you claim an order. Restricted items are released only after the Seller checks your I.D.",
    ],
  },
  {
    title: "Pre-orders, downpayments and pick-up",
    points: [
      "For a pre-order, the Seller chooses whether a 50% or a 100% downpayment is required. The required amount is shown at checkout and cannot be changed by the buyer.",
      "When a pre-order is ready, you choose a pick-up date within the shop's pick-up window of 3 to 7 days. Upload a photo of your I.D. if the shop asks for it; the Seller checks it before marking the pre-order For Pick Up.",
      "If the Seller is busy on some of those days, the Seller can mark them as unavailable. You can only pick dates the shop is available. If the whole window is unavailable, the Seller moves your pick-up to the next available day and you are not penalized.",
      "If an approved pre-order is not picked up by the end of your pick-up date, it may be discarded and the shop's no-show penalty is charged to your account. The penalty is ₱10 by default; each shop may set its own amount, which is shown before you confirm a pre-order.",
      "While a penalty with a shop is unpaid, you cannot place new pre-orders with that shop. Pay it at the shop's counter or online if the shop accepts it; the shop clears it once paid. No penalty applies when the delay is caused by the Seller.",
    ],
  },
  {
    title: "Cancellations, returns and refunds",
    points: [
      "You may ask to cancel an order before the Seller confirms your payment. After that, cancellation and refunds depend on the Seller and on whether the item is made to order.",
      "If you receive a defective or incorrect item, contact the Seller through Messages within a reasonable time and bring the item and your order number. Sellers should resolve valid problems by repair, replacement or refund.",
      "Pre-ordered and custom items are made for you, so their downpayments may not be refundable once production has started, except when the Seller cannot deliver.",
    ],
  },
  {
    title: "Seller responsibilities",
    points: [
      "Only accredited organizations and University offices set up by the Verification Admin can sell. Sellers must honour the prices, options, sizes and payment methods they list and must keep stock counts accurate.",
      "Products that use the official University logo or name carry a BAO royalty of 3% of the sale (unless BAO sets another rate), which is deducted from the Seller's earnings and is not added to the buyer's price. Sellers must submit accurate sales reports to BAO.",
      "Supply Office Branches fulfil orders for their own campus and request supplies from the main Supply Office. Branches are bound by these Terms in the same way as other Sellers.",
      "Sellers may use buyers' I.D. photos and personal details only to confirm and hand over their orders, and must not copy, share or keep them longer than needed.",
    ],
  },
  {
    title: "Messages and support",
    points: [
      "Use Messages to ask Sellers about products and orders. Conversations that are inactive for 14 days are closed automatically and reopen when someone writes again.",
      "Be respectful. Do not harass, threaten, spam, or share another person's personal information.",
      "For help with an order, payment, account or verification, use Chat Support in the Help Centre to talk to an admin inside UniMerch, or email support@unimerch.sorsu.edu.ph.",
    ],
  },
  {
    title: "Acceptable use",
    points: [
      "Do not place fake orders, upload false receipts or IDs, misuse restricted items, resell restricted items, or try to bypass verification.",
      "Do not interfere with the platform's security or operation, scrape or copy its data, or access accounts that are not yours.",
      "Reports are reviewed by the Verification Admin and BAO. Accounts or shops that break these Terms may be flagged, suspended or banned, and their products may be removed.",
    ],
  },
  {
    title: "Intellectual property",
    points: [
      "The SorSU name, seal and logos belong to the University and may be used on products only with BAO approval and subject to the royalty above.",
      "You keep ownership of the photos and content you upload, but you allow UniMerch to display them on the platform for the purposes of running the marketplace.",
    ],
  },
  {
    title: "Personal data",
    points: [
      <>We handle personal information in accordance with the Data Privacy Act of 2012 (Republic Act No. 10173). How we collect, use, store and protect your information, and your rights, are explained in our <Link href="/privacy" className="font-medium text-primary hover:underline">Privacy Policy</Link>.</>,
    ],
  },
  {
    title: "Disclaimers and limits of liability",
    points: [
      "UniMerch is provided “as is” and “as available”. We work to keep it accurate and running, but we do not guarantee that it will always be uninterrupted or error-free.",
      "Sellers, not the University platform, are responsible for their products, prices and fulfilment. To the extent allowed by law, the University is not liable for losses arising from transactions between Buyers and Sellers, or from events outside its reasonable control.",
      "Nothing in these Terms limits any right you have under Philippine law that cannot be limited.",
    ],
  },
  {
    title: "Suspension and termination",
    points: [
      "You may stop using UniMerch at any time. We may suspend or terminate access to accounts, shops or products that violate these Terms, put others at risk, or are required to be removed by University policy or law.",
      "Unpaid penalties and open orders remain payable or deliverable after an account is closed.",
    ],
  },
  {
    title: "Governing law, changes and contact",
    points: [
      "These Terms are governed by the laws of the Republic of the Philippines. Disputes that cannot be resolved with the Seller or the Verification Admin may be referred to the appropriate University office before any other action.",
      "We may update these Terms from time to time. The “Last updated” date above shows the current version; continued use after an update means you accept it.",
      "Questions about these Terms? Contact us at support@unimerch.sorsu.edu.ph or use Chat Support in the Help Centre.",
    ],
  },
]

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms and Conditions"
      intro="Please read these Terms carefully. They explain how UniMerch works, what you can expect from us, and what we expect from buyers and sellers."
      sections={SECTIONS}
      other={{ href: "/privacy", label: "Privacy Policy" }}
    />
  )
}
