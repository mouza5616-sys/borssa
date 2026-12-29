# بورصة للمفروشات — Borssa

Arabic RTL furniture storefront, live at https://borssa-elmafroshat.vercel.app
(Vercel auto-deploys from this repository's `main` branch).

## Orders dashboard (`admin.html`)

Internal page for tracking WhatsApp orders: add orders manually (customer,
phone, governorate, items, total, payment method), move each order through
جديد ← تم التأكيد ← تم الشحن ← تم التسليم (or ملغي), search/filter by
status, phone, or day, see daily totals, and export/import JSON or export CSV.

- Open it directly at `/admin.html` — it is intentionally **not linked from
  the storefront** and carries `noindex`. Do not share its link publicly.
- First visit on a device asks you to choose a PIN; later visits ask for it.
  **The PIN is client-side only, not real security** — anyone with access to
  the device/browser can bypass it. It only stops casual browsing.
- Orders are stored in that browser's `localStorage` only. They do not sync
  between devices and are lost if browser data is cleared, so export JSON
  regularly as a backup.

## Prices, coupons and CSP

- Prices and coupon codes live in browser code (`js/products.js`), so a
  customer can tamper with the WhatsApp order text. **The shop must verify
  items, prices, discount and total before confirming any order** (the
  checkout page says the same to the customer). A server that recalculates
  totals is the only complete fix.
- The Content-Security-Policy (Vercel headers in `vercel.json`, mirrored in
  page meta tags) allows no `'unsafe-inline'`: scripts and styles are
  external files, clicks use delegated `data-action` handlers, and former
  inline styles are utility classes at the end of `css/style.css` /
  `css/admin.css`. Keep it that way when editing — no inline `onclick`,
  `onerror` or `style=` attributes.
