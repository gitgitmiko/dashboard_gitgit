// Tab "Neu" (dulu Noi; nama berkas dan API tetap noi): apa yang butuh keputusan pengguna sekarang. Izin worker tetap dijawab di aplikasi Claude;
// dari sini hanya ide.md yang ditulis, pilihan buatan Neu yang diteruskan, dan peringatan kalau izin terlalu lama menunggu.
import { execFile } from "node:child_process";
import { appendFile, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { automationStatus } from "./cron.js";
import { deployStatus } from "./deploy.js";
import { listRepos } from "./remote-claude.js";

const run = promisify(execFile);
const HERDR = process.env.HERDR_BIN || join(homedir(), ".local/bin/herdr");
const TASKS = process.env.NOI_TASKS || join(homedir(), "koordinator/tugas.md");
const IDEAS = process.env.NOI_IDEAS || join(homedir(), "koordinator/ide.md");
const HERMES = process.env.HERMES_BIN || join(homedir(), ".hermes/hermes-agent/.hermes/bin/hermes");
const ALERT_AFTER_MS = 5 * 60_000;
const SESSIONS = join(homedir(), ".claude/sessions");
// Deploy dicoba ulang tiap 2 menit dan diam kalau berhasil, jadi kegagalan yang lebih lama dari ini sudah pulih.
const STILL_FAILING_MS = 6 * 60_000;
const SECTIONS = { Berjalan: "running", "Menunggu pengguna": "waiting", Selesai: "done" };

/** tugas.md milik Neu: "## Bagian" berisi baris "- tugas" (boleh bersambung ke baris menjorok).
 *  Tugas yang menunggu pengguna boleh punya pilihan jawaban: baris menjorok "* pilihan". */
export function parseTasks(text) {
  const out = { running: [], waiting: [], done: [] };
  let list = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) list = out[SECTIONS[line.slice(3).trim()]] || null;
    else if (list && line.startsWith("- ")) list.push({ title: line.slice(2).trim(), options: [] });
    else if (list?.length && /^\s+\S/.test(line)) {
      const task = list.at(-1);
      const option = list === out.waiting && /^\s+\* (.*\S)/.exec(line)?.[1];
      if (option) task.options.push(option);
      else task.title += ` ${line.trim()}`;
    }
  }
  const titles = (tasks) => tasks.map((t) => t.title);
  return { running: titles(out.running), waiting: out.waiting, done: titles(out.done) };
}

/** Gabungkan agen Herdr dengan berkas sesi Claude (link aplikasi dan sejak kapan statusnya begitu). */
export function mergeAgents(agents, sessions) {
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  const rows = agents.filter((a) => a.name === "neu" || a.name?.startsWith("w-")).map((a) => {
    const s = byId.get(a.agent_session?.value);
    const id = s?.bridgeSessionId;
    return {
      name: a.name,
      repo: basename(a.cwd || ""),
      status: a.agent_status,
      pane: a.pane_id,
      link: /^session_\w+$/.test(id || "") ? `https://claude.ai/code/${id}` : null,
      since: s?.statusUpdatedAt || null,
      seq: a.state_change_seq ?? null,
    };
  });
  return { noi: rows.find((r) => r.name === "neu") || null, workers: rows.filter((r) => r.name !== "neu") };
}

/** Daftar "perlu Anda", yang butuh jawaban lebih dulu lalu yang gagal. */
export function buildInbox({ herdrError, noi, workers, tasks, automation, events, now = Date.now() }) {
  const items = [];
  if (herdrError) items.push({ kind: "herdr", title: "Herdr tidak menjawab", detail: herdrError });
  else if (!noi) items.push({ kind: "herdr", title: "Neu tidak menyala", detail: "Nyalakan lagi lewat Herdr di server." });
  if (noi?.status === "blocked") items.push({ kind: "izin", title: "Neu menunggu jawaban", detail: noi.screen, link: noi.link, at: noi.since });
  for (const w of workers) {
    if (w.status === "blocked") items.push({ kind: "izin", title: `Worker ${w.repo} menunggu izin`, detail: w.screen, link: w.link, at: w.since });
  }
  for (const t of tasks.waiting) items.push({ kind: "tugas", title: t.title, options: t.options, link: noi?.link });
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

const fail = (status, message) => Object.assign(new Error(message), { status });

export const parseIdeas = (text) => text.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2).trim());

/** Titip ide: satu ide satu baris. Neu mengerjakannya hanya kalau pengguna memintanya. */
export async function addIdea(text, { file = IDEAS, day = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" }) } = {}) {
  const idea = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!idea) throw fail(400, "Ide masih kosong");
  if (idea.length > 1000) throw fail(400, "Ide maksimal 1.000 karakter");
  await writeFile(file, "# Ide\n\n", { flag: "wx" }).catch((err) => { if (err.code !== "EEXIST") throw err; });
  await appendFile(file, `- ${day} ${idea}\n`);
}

export async function removeIdea(idea, { file = IDEAS } = {}) {
  const lines = (await readFile(file, "utf8").catch(() => "")).split("\n");
  const i = lines.findIndex((l) => l.startsWith("- ") && l.slice(2).trim() === idea);
  if (i < 0) throw fail(404, "Ide sudah tidak ada");
  lines.splice(i, 1);
  await writeFile(`${file}.baru`, lines.join("\n"));
  await rename(`${file}.baru`, file);
}

/** Kotak ketik Claude kosong? Teks redup di dalamnya hanya saran, bukan ketikan pengguna. */
export function inputEmpty(ansi) {
  const lines = ansi.split(/\r?\n/);
  const start = lines.findLastIndex((l) => l.replace(/\x1b\[[\d;]*m/g, "").startsWith("❯"));
  if (start < 0) return false;
  const length = lines.slice(start).findIndex((l) => l.replace(/\x1b\[[\d;]*m/g, "").startsWith("─"));
  if (length < 0) return false;
  const typed = lines.slice(start, start + length).join("").replace(/\x1b\[2m.*?\x1b\[(?:0|22)?m/g, "").replace(/\x1b\[[\d;]*m/g, "");
  return !typed.slice(1).trim();
}

let answering = false;

/** Teruskan pilihan yang ditulis Neu sendiri di tugas.md sebagai pesan pengguna. Teks bebas ditolak. */
export async function answerTask(task, option, { file = TASKS, agent = "neu" } = {}) {
  const { waiting } = parseTasks(await readFile(file, "utf8").catch(() => ""));
  if (!waiting.some((t) => t.title === task && t.options.includes(option))) throw fail(404, "Pilihan ini sudah tidak berlaku");
  if (answering) throw fail(409, "Jawaban lain sedang dikirim");
  answering = true;
  try {
    const { agent_status: status, pane_id: pane } = JSON.parse(await herdr("agent", "get", agent)).result.agent;
    if (status !== "idle" && status !== "done") throw fail(409, "Neu sedang sibuk. Coba lagi setelah selesai.");
    // Pesan ditempel di kotak yang sama dengan ketikan pengguna, jadi jangan menimpa kalimat yang belum dikirim.
    if (!inputEmpty(await herdr("pane", "read", pane, "--source", "visible", "--ansi"))) throw fail(409, "Ada ketikan yang belum dikirim di layar Neu. Kirim atau hapus dulu.");
    const text = `Jawabanku lewat tombol di dashboard untuk "${task}": ${option}`;
    await run(HERDR, ["agent", "prompt", agent, text, "--wait", "--until", "working", "--timeout", "10000"], { timeout: 15_000 }).catch(() => {
      throw fail(502, "Belum pasti terkirim. Cek percakapan Neu di Claude sebelum mencoba lagi.");
    });
  } finally {
    answering = false;
  }
}

/** Agen yang sudah menunggu izin 5 menit dan belum diberitahukan. `seq` membedakan izin lama dan izin baru. */
export function dueAlerts(seen, agents, now = Date.now()) {
  const blocked = agents.filter((a) => a?.status === "blocked");
  for (const name of seen.keys()) if (!blocked.some((a) => a.name === name)) seen.delete(name);
  return blocked.filter((a) => {
    const s = seen.get(a.name);
    if (!s || s.seq !== a.seq) {
      seen.set(a.name, { seq: a.seq, at: now, sent: false });
      return false;
    }
    if (s.sent || now - s.at < ALERT_AFTER_MS) return false;
    s.sent = true;
    return true;
  });
}

/** Kirim pesan (Telegram atau WhatsApp lewat Hermes) kalau izin terlalu lama menunggu. Mati selama NOI_ALERT_TARGET tidak diisi. */
export function startAlerts(target = process.env.NOI_ALERT_TARGET) {
  if (!target) return;
  const seen = new Map();
  setInterval(async () => {
    const { noi, workers } = await agentStatus();
    for (const a of dueAlerts(seen, [noi, ...workers])) {
      // Isi perintahnya sengaja tidak dikirim; dibaca di aplikasi Claude.
      const who = a.name === "neu" ? "Neu" : `Worker ${a.repo}`;
      const text = `⏳ ${who} menunggu izin Anda lebih dari 5 menit.${a.link ? `\nJawab: ${a.link}` : ""}`;
      await run(HERMES, ["send", "-q", "-t", target, text], { timeout: 60_000 }).catch((err) => {
        seen.get(a.name).sent = false; // dicoba lagi menit berikutnya
        console.error("Peringatan Neu gagal dikirim:", (err.stderr || err.message).trim().slice(0, 300));
      });
    }
  }, 60_000).unref();
}

export async function noiStatus({ reposDir }) {
  const [agents, tasks, ideas, automation, deploy, repos] = await Promise.all([
    agentStatus(),
    readFile(TASKS, "utf8").catch(() => "").then(parseTasks),
    readFile(IDEAS, "utf8").catch(() => "").then(parseIdeas),
    automationStatus(),
    deployStatus(3),
    unsavedRepos(reposDir),
  ]);
  return { ...agents, tasks, ideas, repos, inbox: buildInbox({ ...agents, tasks, automation, events: deploy.events }) };
}
