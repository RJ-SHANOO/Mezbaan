# Cost review: VPS, R2, and data retention

P4-28. Unlike every other task in this phase, there is no code to run or
test here — this is an estimate, not a measurement, for the same reason
`docs/runbooks/load-test.md` opens with "no real production telemetry
exists yet": nothing in this repo has ever served real restaurant
traffic. Every number below is built from real, sourced pricing (dated
December 2026, cited at the bottom) applied to this repo's own already-
derived load figures (P4-22's owner-confirmed ~300 orders/day/restaurant)
and its own already-built schema — not invented, but not measured
either. Treat this as a documented starting point to revisit once real
usage exists, the same "keep it configurable, don't guess" spirit
section 6 already asks for everywhere else.

## Headline finding, before the detail

**Data retention, not compute, is the cost driver that actually matters
here — and it's currently unbounded.** VPS compute per restaurant is
small and gets smaller with scale; R2 is close to free. The one line
that grows every single day with no ceiling today is database storage —
specifically backups and WAL archive (P4-21's own already-documented
gap: "no retention/pruning policy exists yet... both volumes grow
without bound"). This review puts a real number on why that gap is
worth closing soon, not just noting that it exists.

## Method

1. Size a minimal production topology that satisfies section 5's "each
   process runs at least two instances" using real, current (Dec 2026)
   Hetzner Cloud pricing — the project's own stack (plain Docker Compose,
   self-hosted, no managed-platform line item in section 3) implies a
   self-managed VPS fleet, not a managed cloud database/PaaS.
2. Estimate per-restaurant data volume by walking the schema this repo
   actually built (`packages/db/src/schema/`) at the owner-confirmed
   ~300 orders/day figure, not a different assumption.
3. Apply real R2 pricing to the actual object-storage-producing features
   this repo has built (P2-44 product images, P4-06 expense
   attachments, P4-09 scheduled report exports).
4. Divide totals by restaurant count at two points on this project's own
   stated target range (section 1: "100-1,000 restaurants") to show how
   unit economics move with scale, rather than quoting one number that
   hides that.

## VPS

### A minimal topology for section 5's own redundancy requirement

| Node | Role | Hetzner plan | Monthly (EUR) |
|---|---|---|---|
| app-1, app-2 | One instance each of `api-pos`/`api-admin`/`api-public`/`api-reports`/`worker` per node — the two-node split alone satisfies "at least two instances" for every process type | CX33 (4 vCPU / 8 GB) × 2 | €16.98 |
| db-primary, db-replica | PostgreSQL + PgBouncer + Valkey — P4-19 already built the primary/replica/failover pattern this assumes | CX43 (8 vCPU / 16 GB) × 2 | €31.98 |
| analytics | Redpanda + ClickHouse — Prometheus/Grafana colocated here too rather than a 6th node, a deliberate lean choice at this scale | CX33 (4 vCPU / 8 GB) | €8.49 |
| **Total** | | | **≈ €57.45/mo** |

This is deliberately lean, not a recommendation to buy more than
section 5 actually asks for. It does **not** include S3-compatible
storage (R2, billed separately below) or block-storage volumes for
database growth (see "Data retention" — this is exactly where that cost
actually shows up, not here).

### Per-restaurant VPS cost by scale

| Restaurant count | Total VPS | Per restaurant / month |
|---|---|---|
| 100 (pilot, section 1's own floor) | €57.45 | **€0.57** |
| 1,000 (section 1's own target) | €57.45 (same topology — redundancy, not tenant count, sets the floor) | **€0.057** |

**The real takeaway**: per-restaurant VPS cost drops **10x** between the
pilot floor and the stated target, because the minimum viable topology
is set by section 5's redundancy rule, not by how many tenants share it.
Growing the restaurant count is the actual lever for improving margin
here — buying a bigger VPS fleet earlier than real load demands it is
not.

## R2 (Cloudflare object storage)

Real pricing: **$0.015/GB-month** storage, **$4.50/million** write-ish
(Class A) operations, **$0.36/million** read (Class B) operations, **$0
egress** — a genuine advantage over a traditional S3-compatible provider
for this project's "no CDN layer exists yet" state (P2-44's own gap).

Per-restaurant estimate, from what this repo's own features actually
produce:

| Source | Volume/restaurant/year | Notes |
|---|---|---|
| Product images (P2-44, resized to WebP) | ~5 MB, mostly one-time | ~50 products × ~100KB |
| Expense receipt attachments (P4-06) | ~70 MB/year | ~20/month × ~300KB, never resized (receipts are stored as-is on purpose) |
| Scheduled report exports (P4-09) | ~70 MB/year | A handful of PDF/CSV/Excel files/month |
| **Storage total** | **~150 MB/year** | At $0.015/GB-month: **~$0.002/month** — negligible |

Operations, not storage, are the real (still tiny) R2 cost line here:
public menu/website image reads (P4-01/P4-03) are the dominant read
volume. A generous estimate — 500 public page views/day × 10 images each
— is ~1.8M reads/year/restaurant, or **$0.66/restaurant/year** in Class
B charges at the real rate above. In practice this is likely an
overestimate: this project's own R2 setup is meant to sit behind
Cloudflare's own edge (section 3's own "R2 and Cloudflare" pairing,
P2-44's long-lived `Cache-Control` headers) — repeat reads for the same
popular menu image should mostly hit Cloudflare's cache, never R2's own
billing, once that CDN layer actually exists (documented gap, P2-44).

**Conclusion: R2 cost per restaurant is negligible at this project's
current feature set** — well under $1/restaurant/year either way. Not
worth further precision until a feature that genuinely moves a lot of
data (e.g. video, large bulk exports) exists.

## Data retention — the real cost driver

### Primary database growth (bounded-ish, but large)

Walking the schema at ~300 orders/day/restaurant (109,500 orders/year),
with documented, order-of-magnitude assumptions (~3 items/order, ~50% of
items carrying a modifier, inventory tracking on, full audit logging —
all real features this repo already built, not hypothetical):

| Table | Rows/year/restaurant (approx.) |
|---|---|
| `orders` | 109,500 |
| `order_items` | 328,500 |
| `order_item_modifiers` | ~492,750 |
| `invoices` | 109,500 |
| `payments` | ~120,450 |
| `order_status_history` | ~328,500 |
| `stock_ledger` (sale movements alone) | ~657,000 |
| `audit_logs` | ~547,500 |
| `outbox` | ~328,500 |
| **Total** | **~3.0 million rows/year/restaurant** |

At a documented, deliberately-rough "all-in" footprint (raw row bytes +
index overhead — several of these tables carry multiple indexes per
P1-33/P3-41) of roughly 300 bytes/row, that's **~900 MB/year/restaurant**
of new primary-database storage. At 1,000 restaurants: **~900 GB/year**
system-wide, climbing every year — almost all of it in tables rule 4
makes append-only by design (`invoices`, `payments`, `stock_ledger`,
`audit_logs`, `order_status_history`), so this line never shrinks on its
own. `audit_logs` is the one table with an agreed retention window
(7 years, P4-20, owner's own choice); `stock_ledger` is explicitly
configured with **no** retention at all — rule 4 forbids ever deleting a
stock ledger row, so this table grows forever by design, not by
oversight. At Hetzner block-storage pricing (**€0.0572/GB-month**,
real/current), 900 GB/year system-wide is **~€51.48/month** of
*additional* block storage needed every single year on top of whatever
the fleet already has — a real, recurring, growing line that has nothing
to do with restaurant count once it's already onboarded, only with how
long the platform has been running.

### Backups and WAL archive (genuinely unbounded today — the real risk)

P4-21 built real point-in-time recovery, and documented, explicitly, that
**no retention or pruning policy exists yet for either the WAL archive
or base backups** — both volumes "grow without bound today." This
review's own job is to put a number on why that matters:

A full base backup is roughly the size of the entire data directory at
the moment it's taken. Taken **daily** (a realistic real-world cadence,
though no schedule exists yet — also P4-21's own gap) and **never
pruned**, backup storage grows roughly as *(average DB size over the
year) × (365 daily copies)*. Using this review's own ~900 MB/year/
restaurant primary-growth figure (average mid-year size ≈ 450 MB in
year one, larger every year after), daily backups with zero pruning
would accumulate to roughly **160+ GB/restaurant in the first year
alone** — vastly larger than the primary database itself, growing
without bound, and at 1,000 restaurants that's on the order of
**160+ TB/year** of backup storage with no ceiling. At Hetzner's real
block/object pricing this is not a rounding error — it would become the
single largest line item in this entire review within one to two
operating years if left exactly as P4-21 left it.

**This is the one finding from this whole review worth acting on before
the others**: define a real backup/WAL retention policy (how many days
of WAL beyond the oldest base backup still needed, how many base
backups to keep) before running this in production for real, not after
the bill arrives. Section 6 has no agreed cadence to build one around
yet — this is exactly the kind of number this review recommends asking
the owner for, same as every other open decision in that section.

## Summary table (per restaurant, per month, at 1,000-restaurant scale)

| Line | Cost | Trend |
|---|---|---|
| VPS compute | ~€0.057 | Flat to falling as restaurant count grows |
| R2 storage + ops | <$0.01 | Flat, negligible |
| Primary DB storage growth | ~€0.0429 (€51.48/mo ÷ 1,000) | **Grows every year, forever**, by design (rule 4) |
| Backup/WAL storage (if left unbounded) | Currently unbounded — not a stable number | **Grows fastest of all, with no ceiling at all** |

Compute and object storage are both small and well-behaved. The entire
cost conversation this platform will actually have, a year or two from
now, is about database and backup retention — and that conversation
should happen on purpose, now, rather than when a bill makes it urgent.

## Open questions for the owner (same framing as section 6)

- **Backup/WAL retention policy** — how many days of WAL, how many base
  backups to keep. No agreed number exists; P4-21 left this explicitly
  open, and this review is the second task to reach the same gap.
- **A real base-backup schedule** — P4-21 built the mechanism but not an
  automated daily job; this review assumes daily for its own math, which
  is itself an assumption, not a decision anyone has made.
- **VPS provider/region** — this review used Hetzner (EU-based, among
  the cheapest reputable options) as a stand-in; the real choice may
  depend on where the launch market's actual latency/compliance needs
  point (P4-10's own Pakistan/PRA context might favor a different
  region than a generic EU estimate assumes).
- **A CDN layer in front of R2** — would materially reduce the (already
  small) R2 operations cost further; still a documented gap from P2-44.

## Sources (all accessed December 2026)

- [Hetzner Cloud Pricing 2026: CX23, CAX11 & CX33 Plans from $4.49/mo](https://comparedge.com/tools/hetzner/pricing)
- [Hetzner Cloud VPS Pricing Calculator (Dec 2026)](https://costgoat.com/pricing/hetzner)
- [Hetzner Cloud Review 2026: After the April and June 2026 Adjustments](https://agentdeals.dev/hetzner-pricing-2026) (Volumes block-storage pricing)
- [Cloudflare R2 Pricing in 2026: Storage, Operations, and Real Monthly Bills](https://upstash.com/kb/cloudflare-r2-pricing-in-2026-storage-operations-and-real-monthly-bills)
- [Cloudflare R2 Pricing (2026) — $0.015/GB Storage, Class A/B Ops, Free Egress](https://flarelog.dev/cloudflare-r2-pricing)
