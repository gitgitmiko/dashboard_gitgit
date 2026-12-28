// node --test noi.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { buildInbox, mergeAgents, parseTasks } from "./noi.js";

test("tugas.md dibaca per bagian, termasuk baris sambungan", () => {
  const t = parseTasks("# Tugas\n\n## Berjalan\n- a\n  lanjutan a\n\n## Menunggu pengguna\n\n## Selesai\n- b\n- c\n");
  assert.deepEqual(t, { running: ["a lanjutan a"], waiting: [], done: ["b", "c"] });
});

test("agen digabung dengan sesi Claude; Noi dipisah dari worker", () => {
  const agents = mergeAgents(
    [
      { name: "noi", agent_status: "idle", cwd: "/r/koordinator", pane_id: "w1:p1", agent_session: { value: "s1" } },
      { name: "w-valoid-mobile", agent_status: "blocked", cwd: "/r/valoid-mobile", pane_id: "w2:p1", agent_session: { value: "s2" } },
      { agent_status: "working", cwd: "/r/lain", pane_id: "w3:p1" },
    ],
    [{ sessionId: "s2", bridgeSessionId: "session_abc", statusUpdatedAt: 1000 }, { sessionId: "s1", bridgeSessionId: "javascript:alert(1)" }],
  );
  assert.deepEqual(agents.noi, { name: "noi", repo: "koordinator", status: "idle", pane: "w1:p1", link: null, since: null });
  assert.deepEqual(agents.workers, [{ name: "w-valoid-mobile", repo: "valoid-mobile", status: "blocked", pane: "w2:p1", link: "https://claude.ai/code/session_abc", since: 1000 }]);
});

const empty = { noi: { status: "idle" }, workers: [], tasks: { waiting: [] }, automation: { timeline: [], periodic: [] }, events: [] };

test("inbox kosong kalau tidak ada yang perlu diputuskan", () => {
  assert.deepEqual(buildInbox(empty), []);
});

test("yang butuh jawaban muncul sebelum kegagalan", () => {
  const items = buildInbox({
    ...empty,
    noi: { status: "blocked", link: "https://claude.ai/code/session_x" },
    workers: [{ repo: "a", status: "blocked" }, { repo: "b", status: "working" }],
    tasks: { waiting: ["push valoid?"] },
    automation: { timeline: [{ what: "Produksi", channel: "WhatIf", at: "06:00", status: "missed", detail: "x" }, { what: "ok", status: "ok" }], periodic: [{ name: "Backup", channel: "Server", status: "failed", detail: "y" }] },
    events: [],
  });
  assert.deepEqual(items.map((i) => [i.kind, i.title]), [
    ["izin", "Noi menunggu jawaban"], ["izin", "Worker a menunggu izin"], ["tugas", "push valoid?"],
    ["otomasi", "Produksi tidak jalan"], ["otomasi", "Backup gagal"],
  ]);
});

test("deploy gagal hanya muncul selama masih gagal: dicoba ulang tiap 2 menit, jadi catatan lama berarti sudah pulih", () => {
  const min = 60_000;
  const now = 100 * min;
  const ev = (repo, status, at) => ({ repo, status, at, lines: ["error: x", "GAGAL"] });
  const items = buildInbox({ ...empty, now, events: [ev("a", "failed", 97 * min), ev("a", "ok", 99 * min), ev("b", "ok", 1), ev("b", "failed", 98 * min), ev("c", "failed", 60 * min)] });
  assert.deepEqual(items.map((i) => i.title), ["Deploy b gagal"]);
});

test("Noi yang mati dan Herdr yang tidak menjawab diberitahukan", () => {
  assert.equal(buildInbox({ ...empty, noi: null })[0].title, "Noi tidak menyala");
  assert.equal(buildInbox({ ...empty, noi: null, herdrError: "putus" })[0].title, "Herdr tidak menjawab");
});
