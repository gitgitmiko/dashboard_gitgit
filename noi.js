// Tab "Noi": apa yang butuh keputusan pengguna sekarang. Hanya membaca; izin worker tetap dijawab di aplikasi Claude.
import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { automationStatus } from "./cron.js";
import { deployStatus } from "./deploy.js";
import { listRepos } from "./remote-claude.js";

const run = promisify(execFile);
const HERDR = process.env.HERDR_BIN || join(homedir(), ".local/bin/herdr");
const TASKS = process.env.NOI_TASKS || join(homedir(), "koordinator/tugas.md");
const SESSIONS = join(homedir(), ".claude/sessions");
// Deploy dicoba ulang tiap 2 menit dan diam kalau berhasil, jadi kegagalan yang lebih lama dari ini sudah pulih.
const STILL_FAILING_MS = 6 * 60_000;
const SECTIONS = { Berjalan: "running", "Menunggu pengguna": "waiting", Selesai: "done" };

/** tugas.md milik Noi: "## Bagian" berisi baris "- tugas" (boleh bersambung ke baris menjorok). */
export function parseTasks(text) {
  const out = { running: [], waiting: [], done: [] };
  let list = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) list = out[SECTIONS[line.slice(3).trim()]] || null;
    else if (list && line.startsWith("- ")) list.push(line.slice(2).trim());
    else if (list?.length && /^\s+\S/.test(line)) list[list.length - 1] += ` ${line.trim()}`;
  }
  return out;
}

/** Gabungkan agen Herdr dengan berkas sesi Claude (link aplikasi dan sejak kapan statusnya begitu). */
export function mergeAgents(agents, sessions) {
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  const rows = agents.filter((a) => a.name === "noi" || a.name?.startsWith("w-")).map((a) => {
    const s = byId.get(a.agent_session?.value);
    const id = s?.bridgeSessionId;
    return {
      name: a.name,
      repo: basename(a.cwd || ""),
      status: a.agent_status,
      pane: a.pane_id,
      link: /^session_\w+$/.test(id || "") ? `https://claude.ai/code/${id}` : null,
      since: s?.statusUpdatedAt || null,
    };
  });
  return { noi: rows.find((r) => r.name === "noi") || null, workers: rows.filter((r) => r.name !== "noi") };
}

/** Daftar "perlu Anda", yang butuh jawaban lebih dulu lalu yang gagal. */
export function buildInbox({ herdrError, noi, workers, tasks, automation, events, now = Date.now() }) {
  const items = [];
  if (herdrError) items.push({ kind: "herdr", title: "Herdr tidak menjawab", detail: herdrError });
  else if (!noi) items.push({ kind: "herdr", title: "Noi tidak menyala", detail: "Nyalakan lagi lewat Herdr di server." });
  if (noi?.status === "blocked") items.push({ kind: "izin", title: "Noi menunggu jawaban", detail: noi.screen, link: noi.link, at: noi.since });
  for (const w of workers) {
    if (w.status === "blocked") items.push({ kind: "izin", title: `Worker ${w.repo} menunggu izin`, detail: w.screen, link: w.link, at: w.since });
  }
  for (const t of tasks.waiting) items.push({ kind: "tugas", title: t, link: noi?.link });
  for (const r of automation.timeline) {
    if (r.status === "missed" || r.status === "failed")
      items.push({ kind: "otomasi", tab: "cron", title: `${r.what} ${r.status === "missed" ? "tidak jalan" : "gagal"}`, detail: `${r.channel} · ${r.at} · ${r.detail}` });
  }
  for (const r of automation.periodic) {
    if (r.status === "failed") items.push({ kind: "otomasi", tab: "cron", title: `${r.name} gagal`, detail: `${r.channel} · ${r.detail}`, at: r.last });
  }
  const latest = new Map();
  for (const e of events) if (!latest.has(e.repo) || latest.get(e.repo).at < e.at) latest.set(e.repo, e);
  for (const e of latest.values()) {
    if (e.status === "failed" && now - e.at < STILL_FAILING_MS) items.push({ kind: "deploy", tab: "deploy", title: `Deploy ${e.repo} gagal`, detail: e.lines.slice(-3).join("\n"), at: e.at });
  }
  return items;
}

async function herdr(...args) {
  const { stdout } = await run(HERDR, args, { timeout: 5000 });
  return stdout;
}

/** Baris terakhir layar agen, supaya pertanyaan izinnya terbaca tanpa membuka terminal. */
async function screen(pane) {
  const text = await herdr("pane", "read", pane, "--source", "visible").catch(() => "");
  return text.split("\n").filter((l) => /[^\s─]/.test(l)).slice(-16).join("\n");
}

async function readSessions() {
  const files = (await readdir(SESSIONS).catch(() => [])).filter((f) => f.endsWith(".json"));
  const all = await Promise.all(files.map((f) => readFile(join(SESSIONS, f), "utf8").then(JSON.parse).catch(() => null)));
  return all.filter(Boolean);
}

async function agentStatus() {
  try {
    const list = JSON.parse(await herdr("agent", "list")).result.agents;
    const agents = mergeAgents(list, await readSessions());
    const blocked = [agents.noi, ...agents.workers].filter((a) => a?.status === "blocked");
    await Promise.all(blocked.map(async (a) => { a.screen = await screen(a.pane); }));
    return agents;
  } catch (err) {
    return { noi: null, workers: [], herdrError: (err.stderr || err.message).trim().split("\n").pop() };
  }
}

/** Repo dengan perubahan yang belum di-commit atau commit yang belum di-push. */
async function unsavedRepos(reposDir) {
  const rows = await Promise.all((await listRepos(reposDir)).map(async (r) => {
    // Tanpa kunci opsional supaya tidak mengganggu perintah git yang sedang dijalankan worker.
    const git = (...args) => run("git", ["--no-optional-locks", "-C", r.path, ...args], { timeout: 15000, maxBuffer: 1 << 24 }).then((o) => o.stdout.split("\n").filter(Boolean));
    const [files, ahead] = await Promise.all([
      git("status", "--porcelain").catch(() => []),
      git("rev-list", "--count", "@{u}..HEAD").then(([n]) => Number(n)).catch(() => 0), // tanpa upstream
    ]);
    return { name: r.name, branch: r.branch, dirty: files.length, ahead };
  }));
  return rows.filter((r) => r.dirty || r.ahead).sort((a, b) => b.dirty - a.dirty || b.ahead - a.ahead);
}

export async function noiStatus({ reposDir }) {
  const [agents, tasks, automation, deploy, repos] = await Promise.all([
    agentStatus(),
    readFile(TASKS, "utf8").catch(() => "").then(parseTasks),
    automationStatus(),
    deployStatus(3),
    unsavedRepos(reposDir),
  ]);
  return { ...agents, tasks, repos, inbox: buildInbox({ ...agents, tasks, automation, events: deploy.events }) };
}
