// Tab "Deploy": pantau deploy otomatis (scripts/auto-deploy.sh, timer dashboard-auto-deploy tiap 2 menit).
// Status tiap repo dari git lokal, riwayat deploy dari ~/.cache/auto-deploy.log (baris skrip bertag "[repo] ..."),
// dan tombol "Cek sekarang" yang menjalankan service-nya satu kali.
import { execFile } from "node:child_process";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const HOME = homedir();
const REPOS = join(HOME, "github-repos");
const UNIT = "dashboard-auto-deploy";
const PENDING = join(HOME, ".cache/auto-deploy");
const LOG = join(HOME, ".cache/auto-deploy.log");
const LIST = join(dirname(fileURLToPath(import.meta.url)), "scripts/auto-deploy.repos");

const run = (cmd, args, opts = {}) => execFileAsync(cmd, args, { timeout: 8000, maxBuffer: 8 << 20, ...opts }).then((r) => r.stdout);
const git = (repo, ...args) => run("git", ["-C", join(REPOS, repo), ...args]).then((s) => s.trim());

async function repoNames() {
  return (await readFile(LIST, "utf8")).split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

/** "https://github.com/a/b.git" atau "git@github.com:a/b" → "https://github.com/a/b" (untuk link commit/PR). */
function webUrl(remote) {
  const m = /github\.com[/:]([^/]+\/[^/]+?)(\.git)?$/.exec(remote);
  return m ? `https://github.com/${m[1]}` : null;
}

const SEP = "\x1f";
function parseLog(out) {
  return out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, subject, author, at] = l.split(SEP);
      return { sha, subject, author, at, pr: Number(/\(#(\d+)\)\s*$/.exec(subject)?.[1]) || null };
    });
}

async function repoStatus(name, pending) {
  try {
    const [branch, remote, head, dirty] = await Promise.all([
      git(name, "branch", "--show-current"),
      git(name, "remote", "get-url", "origin").catch(() => ""),
      git(name, "log", "-1", `--format=%H${SEP}%s${SEP}%an${SEP}%cI`),
      git(name, "status", "--porcelain", "--untracked-files=no"), // file untracked tidak menghalangi pull
    ]);
    // origin/<branch> sesuai fetch terakhir oleh timer, jadi tidak perlu fetch di sini.
    const counts = await git(name, "rev-list", "--left-right", "--count", `HEAD...origin/${branch}`).catch(() => "0\t0");
    const [ahead, behind] = counts.split(/\s+/).map(Number);
    return {
      name,
      branch,
      url: webUrl(remote),
      head: parseLog(head)[0],
      ahead,
      behind,
      dirty: dirty ? dirty.split("\n").length : 0,
      pending: pending.filter((p) => p.repo === name).map((p) => p.service),
    };
  } catch (err) {
    return { name, error: err.message.split("\n")[0] };
  }
}

// Restart yang tertunda: berkas ~/.cache/auto-deploy/<service>; pemetaan service → repo sama dengan auto-deploy.sh.
const SERVICE_REPO = {
  whatif: "whatif-automation",
  "intro-ekstro-api": "intro-ekstro",
  gitgit3d: "gitgit3d",
  webunime: "WEBUNIME",
  "cctv-notifier": "cctv-stack",
  "ptz-guard": "cctv-stack",
  "gitgitdev-site": "gitgitdev-site",
};

/** Satu jalan skrip per repo = satu kejadian; jalan yang tidak menghasilkan output (tidak ada commit baru) tidak tercatat. */
export function parseEvents(entries) {
  const groups = new Map();
  for (const e of entries) {
    const msg = typeof e.MESSAGE === "string" ? e.MESSAGE : "";
    if (!e._SYSTEMD_INVOCATION_ID || !msg) continue; // baris systemd "Starting/Finished"
    let m = /^\[([\w.-]+)\] (.*)$/.exec(msg);
    // Versi pertama skrip (hanya dashboard_gitgit) belum memberi tag repo.
    if (!m && /^(Deploy|Selesai|Lewati)/.test(msg)) m = [msg, "dashboard_gitgit", msg];
    if (!m) continue;
    const key = `${e._SYSTEMD_INVOCATION_ID}/${m[1]}`;
    if (!groups.has(key)) groups.set(key, { repo: m[1], at: Number(e.__REALTIME_TIMESTAMP) / 1000, lines: [] });
    groups.get(key).lines.push(m[2]);
  }
  const events = [];
  for (const g of groups.values()) {
    const text = g.lines.join("\n");
    const pull = /^(?:Pull|Deploy) ([0-9a-f]{7,40}) -> ([0-9a-f]{7,40})/m.exec(text);
    const status = /GAGAL/.test(text) ? "failed" : /^Lewati/m.test(text) ? "skipped" : pull ? "ok" : "info";
    events.push({
      ...g,
      status,
      from: pull?.[1] ?? null,
      to: pull?.[2] ?? null,
      restarts: [...text.matchAll(/^Restart (\S+)$/gm)].map((x) => x[1]),
      delayed: [...text.matchAll(/^Restart (\S+) ditunda/gm)].map((x) => x[1]),
      warnings: g.lines.filter((l) => l.startsWith("PERINGATAN")),
      count: 1,
    });
  }
  events.sort((a, b) => b.at - a.at);
  // Gagal/dilewati terulang tiap 2 menit sampai dibereskan: gabungkan yang berurutan untuk repo yang sama.
  const out = [];
  for (const e of events) {
    const prev = out.findLast((x) => x.repo === e.repo);
    if (prev && prev.status === e.status && e.status !== "ok" && prev.lines.join() === e.lines.join()) {
      prev.count++;
      prev.since = e.at;
    } else out.push(e);
  }
  return out;
}

/** Baris log skrip "<epoch µs>\t<id jalan>\t[repo] pesan", dalam bentuk entri journal yang dibaca parseEvents. */
async function readLog(days) {
  // Cukup ekor berkas: log hanya bertambah saat ada kejadian (commit baru, gagal, dilewati).
  const size = (await stat(LOG).catch(() => ({ size: 0 }))).size;
  const fh = size ? await open(LOG) : null;
  let text = "";
  if (fh) {
    const len = Math.min(size, 4 << 20);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    await fh.close();
    text = buf.toString("utf8");
  }
  const since = (Date.now() - days * 86400e3) * 1000;
  return text
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((p) => p.length >= 3 && Number(p[0]) >= since)
    .map(([us, run, ...msg]) => ({ __REALTIME_TIMESTAMP: us, _SYSTEMD_INVOCATION_ID: run, MESSAGE: msg.join("\t") }));
}

async function timerStatus() {
  const [t, s, list] = await Promise.all([
    run("systemctl", ["--user", "show", `${UNIT}.timer`, "-pActiveState"]),
    run("systemctl", ["--user", "show", `${UNIT}.service`, "-pActiveState", "-pResult"]),
    // Waktu jalan terakhir/berikutnya dalam mikrodetik epoch (systemctl show menampilkannya sebagai teks lokal).
    run("systemctl", ["--user", "list-timers", `${UNIT}.timer`, "-o", "json", "--no-pager"]).then((o) => JSON.parse(o)[0] ?? {}).catch(() => ({})),
  ]);
  const kv = (txt) => Object.fromEntries(txt.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const tt = kv(t);
  const ss = kv(s);
  const date = (us) => (us ? new Date(us / 1000).toISOString() : null);
  return {
    active: tt.ActiveState === "active",
    last: date(list.last),
    next: date(list.next),
    running: ss.ActiveState === "activating",
    result: ss.Result,
  };
}

export async function deployStatus(days = 14) {
  const pending = (await readdir(PENDING).catch(() => [])).map((service) => ({ service, repo: SERVICE_REPO[service] ?? "dashboard_gitgit" }));
  const [names, timer, entries] = await Promise.all([repoNames(), timerStatus(), readLog(days)]);
  const repos = await Promise.all(names.map((n) => repoStatus(n, pending)));
  const events = parseEvents(entries).slice(0, 200);
  // Daftar commit yang ikut ter-deploy (dari git lokal, sudah di-pull).
  await Promise.all(
    events
      .filter((e) => e.from && e.to)
      .map(async (e) => {
        e.commits = parseLog(await git(e.repo, "log", "--first-parent", "-50", `--format=%H${SEP}%s${SEP}%an${SEP}%cI`, `${e.from}..${e.to}`).catch(() => ""));
      }),
  );
  const log = entries
    .slice(-300)
    .map((e) => ({ at: Number(e.__REALTIME_TIMESTAMP) / 1000, msg: e.MESSAGE }));
  return { timer, repos, events, log, days };
}

/** Jalankan satu putaran sekarang (tanpa menunggu: kalau dashboard ikut ter-deploy, proses ini di-restart). */
export async function runDeploy() {
  await run("systemctl", ["--user", "start", "--no-block", `${UNIT}.service`]);
}
