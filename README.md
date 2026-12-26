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
