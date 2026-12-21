// node --test deploy.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { parseEvents } from "./deploy.js";

const line = (inv, t, MESSAGE) => ({ _SYSTEMD_INVOCATION_ID: inv, __REALTIME_TIMESTAMP: String(t * 1000), MESSAGE });

test("deploy, gagal berulang, dan baris systemd", () => {
  const ev = parseEvents([
    { __REALTIME_TIMESTAMP: "1000", MESSAGE: "Starting dashboard-auto-deploy.service" },
    line("a", 1, "[WEBUNIME] Pull abc1234 -> def5678: Fix player (#7)"),
    line("a", 2, "[WEBUNIME] Restart webunime"),
    line("a", 3, "[whatif-automation] Restart whatif ditunda: sedang bekerja"),
    line("b", 10, "[scraper-data-gitgit] error: Your local changes would be overwritten"),
    line("b", 11, "[scraper-data-gitgit] GAGAL (lihat pesan di atas); dicoba lagi di putaran berikutnya"),
    line("c", 20, "[scraper-data-gitgit] error: Your local changes would be overwritten"),
    line("c", 21, "[scraper-data-gitgit] GAGAL (lihat pesan di atas); dicoba lagi di putaran berikutnya"),
    line("d", 30, "Deploy 2a01860 -> 0fc10ba"), // format skrip versi pertama
  ]);
  const by = (r) => ev.filter((e) => e.repo === r);
  assert.equal(ev.length, 4);
  assert.deepEqual(by("WEBUNIME")[0], { ...by("WEBUNIME")[0], status: "ok", from: "abc1234", to: "def5678", restarts: ["webunime"] });
  assert.deepEqual(by("whatif-automation")[0].delayed, ["whatif"]);
  assert.equal(by("scraper-data-gitgit").length, 1);
  assert.equal(by("scraper-data-gitgit")[0].count, 2);
  assert.equal(by("scraper-data-gitgit")[0].status, "failed");
  assert.equal(by("dashboard_gitgit")[0].to, "0fc10ba");
  assert.equal(ev[0].repo, "dashboard_gitgit"); // terbaru dulu
});
