// P4-22: the "mass reconnect" scenario — many offline terminals coming
// back online within a short window after an internet outage, all
// hitting /sync/operations near-simultaneously with their own pending
// offline operation log. See docs/runbooks/load-test.md for the real
// target terminal count this is derived from; the fixture seeds a
// smaller, safe-to-run-locally stand-in (SYNC_TERMINAL_COUNT in
// seed-fixture.mjs).
import http from "k6/http";
import { check } from "k6";

const fixture = JSON.parse(open("./fixture.json"));
// See order-flow.js's own comment -- same override for the same reason.
if (__ENV.API_BASE_URL) fixture.apiBaseUrl = __ENV.API_BASE_URL;

// Each simulated terminal sends this many pending operations in its one
// reconnect batch -- a terminal that's been offline a while has a real
// backlog, not just one row.
const OPERATIONS_PER_TERMINAL = Number(__ENV.OPERATIONS_PER_TERMINAL ?? 5);

export const options = {
  scenarios: {
    mass_reconnect: {
      executor: "per-vu-iterations",
      vus: fixture.syncDeviceTokens.length,
      iterations: 1,
      // All VUs start together, not staggered -- that's the entire point
      // of this scenario: simulating every offline terminal regaining
      // connectivity within the same short window, not a smooth ramp.
      maxDuration: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
  },
};

// k6's `k6/crypto` module has no randomUUID -- build a UUIDv4-shaped
// string from its hex digest helpers instead, good enough since these
// never need to be globally unique outside this one test run.
function makeUuid(seed) {
  const hex = seed.toString(16).padStart(32, "0").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export default function () {
  const deviceToken = fixture.syncDeviceTokens[__VU - 1];
  const headers = { "Content-Type": "application/json", "x-device-token": deviceToken };

  const operations = [];
  const base = __VU * 1_000_000 + Date.now();
  for (let i = 0; i < OPERATIONS_PER_TERMINAL; i++) {
    const id = makeUuid(base + i);
    operations.push({
      id,
      idempotencyKey: id,
      operationType: "load_test.noop",
      payload: JSON.stringify({ vu: __VU, seq: i }),
      createdAt: new Date().toISOString(),
    });
  }

  const res = http.post(`${fixture.apiBaseUrl}/sync/operations`, JSON.stringify({ operations }), { headers });
  check(res, { "sync batch accepted": (r) => r.status === 201 });
}
