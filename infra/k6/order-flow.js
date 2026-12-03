// P4-22: the "lunch and dinner peak" order-flow load test. Runs the real
// POS order lifecycle end to end against a real running api-pos —
// create order, add an item, fire to kitchen, close, generate invoice,
// record payment — exactly the request shape a real till produces.
//
// Target rate is derived from the owner's own ~300 orders/day/restaurant
// figure; see docs/runbooks/load-test.md for the full derivation. This
// script defaults to a small SMOKE-TEST scale (safe to run on a single
// developer machine) rather than the real 1000-restaurant peak figure —
// override TARGET_RPS/PEAK_MINUTES to approach the real target on a
// properly provisioned, multi-instance staging environment.
import http from "k6/http";
import { check, sleep } from "k6";

const fixture = JSON.parse(open("./fixture.json"));
// __ENV.API_BASE_URL overrides the fixture file's own baked-in value --
// needed when running via `docker run grafana/k6`, where "localhost"
// inside the container is the container itself, not the host machine
// api-pos actually listens on (use http://host.docker.internal:<port>).
if (__ENV.API_BASE_URL) fixture.apiBaseUrl = __ENV.API_BASE_URL;

const TARGET_RPS = Number(__ENV.TARGET_RPS ?? 2);
const PEAK_MINUTES = Number(__ENV.PEAK_MINUTES ?? 1);

export const options = {
  scenarios: {
    // Ramp up to the peak rate, hold it (the actual "rush"), ramp back
    // down -- the same shape a real lunch or dinner service has, just
    // compressed in time for a short smoke-test run.
    lunch_or_dinner_peak: {
      executor: "ramping-arrival-rate",
      startRate: 0,
      timeUnit: "1s",
      preAllocatedVUs: Math.max(10, TARGET_RPS * 5),
      maxVUs: Math.max(20, TARGET_RPS * 10),
      stages: [
        { target: TARGET_RPS, duration: "15s" },
        { target: TARGET_RPS, duration: `${PEAK_MINUTES}m` },
        { target: 0, duration: "15s" },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"], // section 9's own "POS API reads: p95 under 200ms" is for reads; a full write chain gets a looser bar.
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

  sleep(0.1);
}
