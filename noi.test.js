// node --test noi.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addIdea, answerTask, buildInbox, dueAlerts, inputEmpty, mergeAgents, parseIdeas, parseTasks, removeIdea } from "./noi.js";

test("tugas.md dibaca per bagian, termasuk baris sambungan", () => {
  const t = parseTasks("# Tugas\n\n## Berjalan\n- a\n  lanjutan a\n\n## Menunggu pengguna\n\n## Selesai\n- b\n- c\n");
  assert.deepEqual(t, { running: ["a lanjutan a"], waiting: [], done: ["b", "c"] });
});

test("pilihan jawaban hanya dibaca dari tugas yang menunggu pengguna", () => {
  const t = parseTasks("## Berjalan\n- a\n  * rinci\n## Menunggu pengguna\n- 2026-12-28 x: commit?\n  53 berkas\n  * Commit saja\n  * Jangan dulu\n- tanpa pilihan\n");
  assert.deepEqual(t.running, ["a * rinci"]);
  assert.deepEqual(t.waiting, [{ title: "2026-12-28 x: commit? 53 berkas", options: ["Commit saja", "Jangan dulu"] }, { title: "tanpa pilihan", options: [] }]);
});

test("kotak ketik: saran redup dianggap kosong, ketikan pengguna tidak", () => {
  const box = (s) => `hasil\r\n────\r\n❯\u00a0${s}\r\n────\r\n  auto mode on`;
  assert.equal(inputEmpty(box("")), true);
  assert.equal(inputEmpty(box("\x1b[0m\x1b[2mYa commit\x1b[0m")), true);
  assert.equal(inputEmpty(box("\x1b[0mya, commit")), false);
  assert.equal(inputEmpty(box("\r\n  baris kedua")), false);
  assert.equal(inputEmpty("❯ 1. Yes\r\n  2. No"), false);
  assert.equal(inputEmpty(""), false);
});

test("hanya pilihan yang ditulis Noi yang boleh dikirim", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "tugas-")), "tugas.md");
  await writeFile(file, "## Menunggu pengguna\n- commit?\n  * Ya\n");
  await assert.rejects(answerTask("commit?", "hapus semua", { file }), { status: 404 });
  await assert.rejects(answerTask("lain", "Ya", { file }), { status: 404 });
  await assert.rejects(answerTask(undefined, undefined, { file }), { status: 404 });
});

test("agen digabung dengan sesi Claude; Noi dipisah dari worker", () => {
  const agents = mergeAgents(
    [
      { name: "noi", agent_status: "idle", cwd: "/r/koordinator", pane_id: "w1:p1", state_change_seq: 7, agent_session: { value: "s1" } },
      { name: "w-valoid-mobile", agent_status: "blocked", cwd: "/r/valoid-mobile", pane_id: "w2:p1", agent_session: { value: "s2" } },
      { agent_status: "working", cwd: "/r/lain", pane_id: "w3:p1" },
    ],
    [{ sessionId: "s2", bridgeSessionId: "session_abc", statusUpdatedAt: 1000 }, { sessionId: "s1", bridgeSessionId: "javascript:alert(1)" }],
  );
  assert.deepEqual(agents.noi, { name: "noi", repo: "koordinator", status: "idle", pane: "w1:p1", link: null, since: null, seq: 7 });
  assert.deepEqual(agents.workers, [{ name: "w-valoid-mobile", repo: "valoid-mobile", status: "blocked", pane: "w2:p1", link: "https://claude.ai/code/session_abc", since: 1000, seq: null }]);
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
    tasks: { waiting: [{ title: "push valoid?", options: ["Ya"] }] },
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

const min = 60_000;
test("peringatan dikirim sekali setelah 5 menit, dan lagi untuk izin berikutnya", () => {
  const seen = new Map();
  const a = (seq, status = "blocked") => [{ name: "w-a", status, seq }];
  assert.deepEqual(dueAlerts(seen, a(1), 0), []);
  assert.deepEqual(dueAlerts(seen, a(1), 4 * min), []);
  assert.equal(dueAlerts(seen, a(1), 5 * min).length, 1);
  assert.deepEqual(dueAlerts(seen, a(1), 60 * min), []);
  assert.deepEqual(dueAlerts(seen, a(2), 61 * min), []); // izin baru, hitungan mulai lagi
  assert.equal(dueAlerts(seen, a(2), 66 * min).length, 1);
});

test("izin yang dijawab sebelum 5 menit tidak dikirim", () => {
  const seen = new Map();
  dueAlerts(seen, [{ name: "w-a", status: "blocked", seq: 1 }], 0);
  assert.deepEqual(dueAlerts(seen, [{ name: "w-a", status: "working", seq: 2 }], 6 * min), []);
  assert.equal(seen.size, 0);
});

test("ide disimpan satu baris, bisa dihapus tepat satu, dan masukan kosong ditolak", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "ide-")), "ide.md");
  await addIdea("  tombol\n## Selesai\n- palsu ", { file, day: "2026-12-28" });
  await addIdea("kedua", { file, day: "2026-12-28" });
  await addIdea("kedua", { file, day: "2026-12-28" });
  const ideas = parseIdeas(await readFile(file, "utf8"));
  assert.deepEqual(ideas, ["2026-12-28 tombol ## Selesai - palsu", "2026-12-28 kedua", "2026-12-28 kedua"]);
  await removeIdea(ideas[1], { file });
  assert.equal(parseIdeas(await readFile(file, "utf8")).length, 2);
  await assert.rejects(addIdea(" \n ", { file }), { status: 400 });
  await assert.rejects(addIdea("x".repeat(1001), { file }), { status: 400 });
  await assert.rejects(removeIdea("tidak ada", { file }), { status: 404 });
});

test("catatan yang ditulis Noi di antara ide tidak hilang saat ide dihapus", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "ide-")), "ide.md");
  await writeFile(file, "# Ide\n\ncatatan\n- a\n- b\n");
  await removeIdea("a", { file });
  assert.equal(await readFile(file, "utf8"), "# Ide\n\ncatatan\n- b\n");
});
