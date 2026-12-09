// P4-26: a CI regression gate against CLAUDE.md section 9's agreed
// performance targets, run on every PR -- distinct from P4-22's
// order-flow.js/mass-reconnect-sync.js, which measure peak *capacity*
// (how many req/s before things degrade) rather than per-request latency
// regression on a fixed, small, deterministic load. This script trades
// P4-22's ramping-arrival-rate "rush" shape for a fixed iteration count
// so a CI run has a predictable, short duration.
//
// Section 9 names four targets. Only one of them is actually something
// k6 (an HTTP load generator) can measure:
//
//   - "Main POS API reads: p95 under 200ms at normal load" -- a real
//     server API target. Measured directly below as `pos_api_read_duration`
//     against `GET /orders`.
//   - "Adding an item to the cart: under 100ms" and "Finishing a sale
//     locally: under 500ms" -- these are explicitly LOCAL desktop
//     targets (the Tauri app's own in-process SQLite calls, section 5's
//     whole offline-first point), not network round trips. There is no
//     HTTP boundary for k6 to measure here at all -- faking a "pass"
//     against the online order-creation/item-add/close endpoints would
//     be measuring a genuinely different thing and claiming it satisfies
//     this target. Not done. A real regression gate for these needs a
//     Rust-side benchmark against `apps/desktop/src-tauri`'s own local
//     SQLite path (e.g. `cargo bench` or a timed integration test) --
//     that doesn't exist yet and is a real, separate gap, not something
//     this k6 script can close.
//   - "Desktop app startup: under 3 seconds" -- not a network call at
//     all; same gap as above, needs an app-launch-timing harness, not k6.
//
// A second, pragmatic threshold is added for the full online order
// lifecycle (create -> add item -> fire -> close -> invoice -> payment)
// as `order_write_chain_duration`, reusing P4-22's own already-established
// smoke-test bound (`http_req_duration p(95)<500` for this exact chain,
// see docs/runbooks/load-test.md) rather than inventing a new number --
// this is a real, useful regression guard for the *online* write path,
// explicitly NOT a stand-in for the "finishing a sale locally" target
// above, which stays a documented, un-closed gap.
import http from "k6/http";
import { check } from "k6";
import { Trend } from "k6/metrics";

const fixture = JSON.parse(open("./fixture.json"));
if (__ENV.API_BASE_URL) fixture.apiBaseUrl = __ENV.API_BASE_URL;

const posApiReadDuration = new Trend("pos_api_read_duration");
const orderWriteChainDuration = new Trend("order_write_chain_duration");

export const options = {
  scenarios: {
    critical_path: {
      executor: "shared-iterations",
      vus: Number(__ENV.PERF_VUS ?? 3),
      iterations: Number(__ENV.PERF_ITERATIONS ?? 30),
      maxDuration: "2m",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    // CLAUDE.md section 9: "Main POS API reads: p95 under 200ms at normal load".
    pos_api_read_duration: ["p(95)<200"],
    // P4-22's own established bound for this exact chain (docs/runbooks/load-test.md)
    // reused here as a continuous CI regression gate, not a stand-in for section 9's
    // "finishing a sale locally" target -- see the file header above.
    order_write_chain_duration: ["p(95)<500"],
  },
};

let jwt;

export function setup() {
  const res = http.post(`${fixture.apiBaseUrl}/auth/pin-login`, JSON.stringify({ userId: fixture.userId, pin: fixture.pin }), {
    headers: { "Content-Type": "application/json", "x-device-token": fixture.deviceToken },
  });
  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`setup: pin-login failed with status ${res.status}: ${res.body}`);
  }
  const body = JSON.parse(res.body);
  return { accessToken: body.accessToken };
}

export default function (data) {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${data.accessToken}` };
  const base = fixture.apiBaseUrl;

  // The one target that maps 1:1 onto section 9's own wording.
  const readRes = http.get(`${base}/orders?branchId=${fixture.branchId}`, { headers });
  posApiReadDuration.add(readRes.timings.duration);
  check(readRes, { "orders list ok": (r) => r.status === 200 });

  // The full online write chain, timed end to end as one unit.
  const chainStart = Date.now();

  const orderRes = http.post(`${base}/orders`, JSON.stringify({ branchId: fixture.branchId, orderType: "takeaway", currency: "PKR" }), { headers });
  check(orderRes, { "order created": (r) => r.status === 201 });
  if (orderRes.status !== 201) return;
  const order = JSON.parse(orderRes.body);

  const itemRes = http.post(`${base}/orders/${order.id}/items`, JSON.stringify({ productId: fixture.productId, quantity: 1 }), { headers });
  check(itemRes, { "item added": (r) => r.status === 201 });
  if (itemRes.status !== 201) return;
  const item = JSON.parse(itemRes.body);

  const fireRes = http.post(`${base}/orders/${order.id}/items/fire`, JSON.stringify({ itemIds: [item.id] }), { headers });
  check(fireRes, { "item fired": (r) => r.status === 201 });

  const closeRes = http.post(`${base}/orders/${order.id}/close`, "{}", { headers });
  check(closeRes, { "order closed": (r) => r.status === 201 });
  if (closeRes.status !== 201) return;

  const invoiceRes = http.post(`${base}/orders/${order.id}/invoice`, JSON.stringify({ deviceId: fixture.deviceId }), { headers });
  check(invoiceRes, { "invoice generated": (r) => r.status === 201 });
  if (invoiceRes.status !== 201) return;
  const invoice = JSON.parse(invoiceRes.body);

  const paymentRes = http.post(`${base}/invoices/${invoice.id}/payments`, JSON.stringify({ method: "cash", amountMinor: invoice.totalMinor }), { headers });
  check(paymentRes, { "payment recorded": (r) => r.status === 201 });

  orderWriteChainDuration.add(Date.now() - chainStart);
}
