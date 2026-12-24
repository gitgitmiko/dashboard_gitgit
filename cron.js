// Tab "Otomasi": bagian server untuk linimasa hari ini. Job crontab (jadwal + status dari
// log-nya), riset harian whatif, dan job berkala (cron yang jalan sering + timer systemd).
// Jadwal upload/posting tiap channel diambil frontend dari endpoint Sosmed yang sudah ada. Semua read-only.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const HOME = homedir();
const REPOS = join(HOME, "github-repos");
const WHATIF_IDEAS = process.env.WHATIF_IDEAS_DIR || join(REPOS, "whatif-automation/data/ideas");
const MAX_TIMELINE = 8; // job yang jalan lebih sering dari ini per hari masuk "job berkala", bukan linimasa

// Job crontab yang dikenal: channel dan namanya. Log dibaca dari ">> berkas" di baris crontab-nya, kecuali disebut di sini.
const KNOWN = [
  { re: /konten-arsip\.py/, channel: "Arsip", what: "Salin konten ke files.gitgitmiko.my.id" },
  { re: /caption_sosmed\.py/, channel: "Andai Kereta", what: "Tulis judul & deskripsi untuk Facebook dan TikTok" },
  { re: /threads run-due/, channel: "Threads", what: "Posting terjadwal" },
  { re: /threads refresh/, channel: "Threads", what: "Perpanjang token" },
  { re: /run_scrape\.sh/, log: () => join(REPOS, `scraper-data-gitgit/data/logs/scrape-${wibDay()}.log`), channel: "Scraper", what: "Scrape data" },
  { re: /run-catalog-watch\.sh/, log: () => join(HOME, "cron/scraper/scraper.log"), channel: "WEBUNIME", what: "Pantau katalog" },
];

/** Tanggal "YYYY-MM-DD" dan menit sejak tengah malam, menurut WIB. */
function wib(d = new Date()) {
  const [day, time] = d.toLocaleString("sv-SE", { timeZone: "Asia/Jakarta" }).split(" ");
  const [h, m] = time.split(":").map(Number);
  return { day, minutes: h * 60 + m, dow: new Date(`${day}T12:00:00Z`).getUTCDay() };
}
const wibDay = () => wib().day;
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function parseField(field, min, max) {
  const out = new Set();
  for (const part of field.split(",")) {
    const [range, stepStr] = part.split("/");
    const step = Number(stepStr || 1);
    const [lo, hi] = range.split("-");
    const a = lo === "*" ? min : Number(lo);
    const b = hi !== undefined ? Number(hi) : lo === "*" || stepStr ? max : a;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

/** Jam-jam "HH:MM" sebuah ekspresi cron pada hari ini (WIB; server dan crontab berjalan di Asia/Jakarta). */
export function todayTimes(expr, now = wib()) {
  const f = expr.trim().split(/\s+/);
  if (f.length < 5) return [];
  const [, mo, dm] = now.day.split("-").map(Number);
  const dows = new Set([...parseField(f[4], 0, 7)].map((d) => d % 7));
  const dayOk = (f[2] === "*" || parseField(f[2], 1, 31).has(dm)) && parseField(f[3], 1, 12).has(mo) && (f[4] === "*" || dows.has(now.dow));
  if (!dayOk) return [];
  const out = [];
  for (const h of [...parseField(f[1], 0, 23)].sort((a, b) => a - b)) for (const m of [...parseField(f[0], 0, 59)].sort((a, b) => a - b)) out.push(hhmm(h * 60 + m));
  return out;
}

/** Jadwal cron dalam bahasa manusia, untuk pola yang dipakai di server ini; selain itu ekspresinya apa adanya. */
export function humanCron(expr) {
  const [mi, ho, dm, mo, dw] = expr.trim().split(/\s+/);
  const every = /^\*\/(\d+)$/.exec(mi);
  if (every && ho === "*") return `tiap ${every[1]} menit`;
  if (/^\d+$/.test(mi) && ho === "*") return `tiap jam, menit ${mi.padStart(2, "0")}`;
  if (/^\d+$/.test(mi) && /^[\d,]+$/.test(ho) && dm === "*" && mo === "*") {
    const times = ho.split(",").map((h) => hhmm(Number(h) * 60 + Number(mi)));
    const days = { "*": "", 1: "Senin ", 2: "Selasa ", 3: "Rabu ", 4: "Kamis ", 5: "Jumat ", 6: "Sabtu ", 0: "Minggu ", 7: "Minggu " }[dw];
    if (days !== undefined) return `${days}${times.length > 1 ? `${times.length}x: ` : ""}${times.join(", ")}`;
  }
  return expr;
}

export function parseCrontab(text) {
  const jobs = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const m = t.match(/^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/);
    if (!m) continue;
    const hash = m[2].indexOf("#");
    const command = (hash >= 0 ? m[2].slice(0, hash) : m[2]).trim();
    const note = hash >= 0 ? m[2].slice(hash + 1).trim() : "";
    const k = KNOWN.find((x) => x.re.test(command));
    const log = k?.log?.() ?? />>\s*(\S+)/.exec(command)?.[1] ?? null;
    const program = command.split(/\s+/).find((w) => !/^\w+=/.test(w)) || command; // lewati "PATH=..." di depan
    jobs.push({ schedule: m[1], command, log, channel: k?.channel || "Cron", what: k?.what || note || basename(program) });
  }
  return jobs;
}

async function lastLog(file) {
  try {
    const st = await stat(file);
    const lines = (await readFile(file, "latin1")).split("\n").filter((l) => l.trim());
    return { last: st.mtime.toISOString(), line: (lines[lines.length - 1] || "").trim().slice(0, 240) };
  } catch {
    return { last: null, line: "" };
  }
}

// Job yang sudah lewat jam jalannya tapi tidak meninggalkan jejak di log: cron tidak jalan / skrip mati sebelum menulis.
const GRACE_MIN = 5;

async function cronTimeline(jobs, now) {
  const rows = [];
  for (const j of jobs) {
    const times = todayTimes(j.schedule, now);
    if (!times.length || times.length > MAX_TIMELINE) continue;
    const { last } = j.log ? await lastLog(j.log) : { last: null };
    for (const at of times) {
      const due = toMin(at);
      let status = "waiting";
      let detail = humanCron(j.schedule);
      if (!j.log && now.minutes >= due + GRACE_MIN) [status, detail] = ["unknown", "Job ini tidak menulis log"];
      else if (now.minutes >= due + GRACE_MIN) {
        // Cukup lihat apakah log-nya ditulis sesudah jam jalan hari ini.
        const wrote = last && wib(new Date(last)).day === now.day && wib(new Date(last)).minutes >= due;
        status = wrote ? "ok" : "missed";
        detail = status === "missed" ? "Tidak ada jejak di log" : "Log diperbarui";
      }
      rows.push({ at, channel: j.channel, kind: "Produksi", what: j.what, status, detail, source: "cron" });
    }
  }
  return rows;
}

async function periodicJobs(jobs, now) {
  const out = [];
  for (const j of jobs) {
    const n = todayTimes(j.schedule, now).length;
    if (n && n <= MAX_TIMELINE) continue;
    const { last, line } = j.log ? await lastLog(j.log) : { last: null, line: "" };
    const status = !last ? "unknown" : /\b(gagal|error|failed|traceback)\b/i.test(line) ? "failed" : "ok";
    out.push({ name: j.what, channel: j.channel, schedule: humanCron(j.schedule), source: "cron", last, status, detail: line });
  }
  const { stdout } = await execFileAsync("systemctl", ["--user", "list-timers", "--all", "-o", "json"]).catch(() => ({ stdout: "[]" }));
  for (const t of JSON.parse(stdout || "[]")) {
    if (/launchpadlib/.test(t.unit)) continue; // timer bawaan Ubuntu, bukan otomasi kita
    const { stdout: show } = await execFileAsync("systemctl", ["--user", "show", t.activates, "-p", "Result", "-p", "Description"]).catch(() => ({ stdout: "" }));
    const p = Object.fromEntries(show.trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
    const { stdout: when } = await execFileAsync("systemctl", ["--user", "show", t.unit, "-p", "TimersCalendar", "-p", "TimersMonotonic"]).catch(() => ({ stdout: "" }));
    out.push({
      name: p.Description || t.activates,
      channel: /^cctv/.test(t.unit) ? "CCTV" : "Server",
      schedule: humanTimer(when) || t.unit,
      source: "systemd",
      last: t.last ? new Date(t.last / 1000).toISOString() : null,
      next: t.next ? new Date(t.next / 1000).toISOString() : null,
      status: !t.last ? "unknown" : p.Result === "success" ? "ok" : "failed",
      detail: p.Result && p.Result !== "success" ? `Hasil terakhir: ${p.Result}` : "",
    });
  }
  return out;
}

/** Jadwal timer systemd dalam bahasa manusia: "harian 04:00", "tiap 1min"; selain pola itu kosong. */
export function humanTimer(show) {
  const cal = /OnCalendar=\*-\*-\* (\d{2}:\d{2}):00/.exec(show);
  if (cal) return `harian ${cal[1]}`;
  const every = /OnUnitActiveUSec=(\S+)/.exec(show);
  return every ? `tiap ${every[1]}` : "";
}

export async function automationStatus() {
  const now = wib();
  const { stdout } = await execFileAsync("crontab", ["-l"], { maxBuffer: 1 << 20 });
  const jobs = parseCrontab(stdout);
  const timeline = await cronTimeline(jobs, now);
  // Riset whatif jalan di scheduler service whatif mulai 19:00 (diulang sampai tengah malam kalau gagal) dan menulis
  // data/ideas/<besok>.json berisi 1 mekanisme baru + spec untuk pembangun aset 22:00.
  const tomorrow = new Date(Date.parse(`${now.day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const ideas = existsSync(join(WHATIF_IDEAS, `${tomorrow}.json`));
  timeline.push({ at: "19:00", channel: "Andai Kereta", kind: "Riset", what: "Pilih mekanisme baru untuk besok", source: "whatif",
    status: ideas ? "ok" : now.minutes < 19 * 60 ? "waiting" : "running",
    detail: ideas ? `Ide & spec mekanisme ${tomorrow} siap (animasinya dibangun 22:00)` : now.minutes < 19 * 60 ? "Opus memilih mekanisme baru dari performa channel" : "Sedang riset (diulang sampai 23:59 kalau gagal)" });
  return { day: now.day, minutes: now.minutes, timeline, periodic: await periodicJobs(jobs, now) };
}
