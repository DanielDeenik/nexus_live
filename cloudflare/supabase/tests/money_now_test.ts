// Fresh money: a fetch the user starts carries the user's own headers, and an on-open refresh
// only fetches when the last sync is old enough.
import { assertEquals } from "jsr:@std/assert@1";
import { psuHeaders } from "../functions/_shared/enableBanking.ts";
import { refreshDue } from "../functions/accounts/index.ts";

const req = (headers: Record<string, string>) => new Request("https://example.test/functions/v1/nexus/accounts", { method: "POST", headers });

Deno.test("psu headers: the user's address and browser, the first forwarded address only", () => {
  assertEquals(psuHeaders(req({ "x-forwarded-for": "203.0.113.7, 10.0.0.1", "user-agent": "Mozilla/5.0 Safari" })),
    { "Psu-Ip-Address": "203.0.113.7", "Psu-User-Agent": "Mozilla/5.0 Safari" });
  assertEquals(psuHeaders(req({ "x-real-ip": "198.51.100.2", "user-agent": "NexusApp/1" })),
    { "Psu-Ip-Address": "198.51.100.2", "Psu-User-Agent": "NexusApp/1" });
});

Deno.test("psu headers: both or none, so a bank that needs both never gets one", () => {
  assertEquals(psuHeaders(req({ "user-agent": "Mozilla/5.0" })), undefined);
  assertEquals(psuHeaders(req({ "x-forwarded-for": "203.0.113.7" })), undefined);
  assertEquals(psuHeaders(req({})), undefined);
});

Deno.test("refresh on open: never synced or old enough fetches, a recent sync does not", () => {
  const now = new Date("2026-12-02T09:00:00Z");
  assertEquals(refreshDue(null, 15, now), true);
  assertEquals(refreshDue("2026-12-02T08:44:59Z", 15, now), true);
  assertEquals(refreshDue("2026-12-02T08:45:00Z", 15, now), true);
  assertEquals(refreshDue("2026-12-02T08:50:00Z", 15, now), false);
});
