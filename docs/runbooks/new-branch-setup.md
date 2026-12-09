# New branch setup runbook

P4-25. The order below is the real dependency chain — each step needs
the one(s) before it to already exist (a device can't pair without a
branch; an order can't be priced without a published price list). All
endpoints are real, already-built `api-admin` routes unless noted
otherwise; this runbook doesn't invent anything new.

## 1. Create the restaurant and/or branch

- **Brand-new restaurant** (its first branch): `POST /onboarding/signup`
  (P1-15) — creates the restaurant, its first branch, the default roles,
  and the owner user in one step, with commission settings locked at
  registration (rule 7).
- **Another branch on an existing restaurant**: `POST /branches`
  (P1-17's own reference-pattern CRUD).

## 2. Staff

1. Invite users via the user-invitation flow (`user-invitation.controller.ts`,
   P1-11/P1-17) — assigns a role (Owner/Branch Manager/Cashier/Kitchen
   Staff) and, for a Branch Manager/Cashier-level role, a branch.
2. Set a manager PIN for whoever needs to approve sensitive actions
   (discounts over the limit, voids after firing, refunds) — P1-13/P2-22.
   This is required before the branch can run a shift that ever needs an
   above-limit discount or a post-fire void approved *offline* — the PIN
   hash syncs down signed (P1-27/P1-27b) specifically so this still works
   without internet.

## 3. Catalog and pricing

1. Categories and products: `POST /categories`, `POST /products`
   (P2-01), with variants/modifier groups (P2-02) and combos (P2-03) as
   needed.
2. A price list: `POST /price-lists` then `POST /price-lists/:id/publish`
   (P2-04). **Nothing is sellable until a price list is published** —
   `PriceResolutionService.resolvePrice` returns `null` for an unpriced
   item, and the server never guesses a price (rule 3).
3. Tax rules and settings: `tax-rules.controller.ts`/
   `tax-settings.controller.ts` (P2-05) — inclusive/exclusive pricing and
   any stacking tax components this branch's jurisdiction needs. If the
   launch market needs real tax-authority integration, check P4-10's own
   documented gap first — no real `TaxAuthorityClient` exists for any
   provincial authority yet, submissions dead-letter by design until one
   does.
4. Service charge, if this restaurant uses one:
   `service-charge-settings.controller.ts` (P2-05).
5. Receipt template: `PUT /receipt-settings` (P2-33) — logo, header/
   footer text, tax-breakdown toggle.

## 4. Floor plan

`POST /floors` then the per-floor table records (`dining-tables.controller.ts`,
P2-07) if this branch does dine-in — table status, seat counts, and a QR
token per table (deliberately plaintext, it's public by design) for
QR ordering (P4-01) if that's enabled.

## 5. Devices (POS terminals, kitchen displays)

Per physical terminal:

1. `POST /devices` (admin creates the device record — `settings.manage`
   permission) — `devices-admin.controller.ts`.
2. `POST /devices/:id/pairing-code` — generates a one-time code with an
   expiry.
3. On the terminal itself: `POST /devices/pair` with that code (no auth
   needed — the code itself is the proof of authorization). The terminal
   gets back a device token, stored locally; from then on it
   authenticates every call with it.
4. If this device will ever be the actor behind an *offline* sale before
   desktop had its own login flow, confirm `defaultActorUserId` is set
   (`PUT /devices/:id/default-actor`, P2-45's exit-gate hardening) — in
   practice, desktop now has real PIN-based login (P4-02), so this
   matters less than it used to, but still needs a value for the
   genuinely-no-login-yet offline edge case.

## 6. Printers

On each terminal, via the in-app `PrinterSetupScreen`
(`apps/desktop/src/shared/PrinterSetupScreen.tsx`, P2-35) — no API calls
needed, this is a local, staff-usable screen:

1. Pick a network printer by IP or a USB device from the picker (no
   typing a vendor/product ID).
2. **Test Print** and **Open Drawer** to confirm the physical connection
   before relying on it for real service.
3. If a print fails, the screen surfaces the P2-32 retry/dead-letter
   state — a repeatedly-failing print points at the printer itself, not
   the software (see `incidents.md`).

## 7. Multi-terminal branches: the hub (optional)

Only relevant if this branch has more than one terminal and wants them
to share order/table/kitchen-ticket state while offline (P2-38/39).
**There is no dedicated UI for this yet** (a documented gap since
P2-36/37) — it's driven by calling Tauri commands directly:

1. On the terminal that will act as the hub: `start_hub` (`hub_commands.rs`).
2. On every other terminal: `discover_hubs` (automatic LAN discovery,
   scoped by `restaurantId` so a neighboring restaurant's hub on the same
   physical network is never found) or `check_hub_reachable` with a
   manual IP as the fallback (same trust model as a printer's own IP
   entry).
3. `get_hub_status` confirms it's actually running before depending on
   it for a real service.

If this step is skipped, every terminal still bills and syncs
independently through the normal server path — a hub is purely an
offline-resilience optimization for multi-terminal branches, never a
requirement for selling (rule 14).

## 8. First shift

1. Business day: a fresh branch starts open by default — nothing to call
   (`business-days.controller.ts` only has a `close` action and a
   `status` read; "open" is the absence of a close record).
2. Open a till: `POST /shifts` (P2-27) with the opening float.
3. Sell something small end to end — one order, one payment — and
   confirm the invoice, kitchen ticket (if applicable), and stock
   deduction (if this branch tracks inventory) all look right before
   calling the branch live.

## Known gaps carried from earlier tasks

- No frontend screen for hub start/discovery (step 7) — Tauri commands
  only, documented since P2-36/37.
- No real tax-authority submission for any Pakistani provincial
  authority yet (step 3.3) — dead-letters by design (P4-10).
- Catalog setup (categories/products/price lists) has no guided wizard —
  each endpoint is called individually; building one is a product
  decision nobody has made yet, not something to add silently here.
