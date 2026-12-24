// gpc-cli in the dashboard (tab Google & Meta): status of Play Console, AdMob, AdSense, Search Console and Meta for
// Developers, plus a closed list of actions (ACTIONS) whose parameters are checked against that status.
// gpc-cli drives one signed-in Chrome profile, so every read runs through one queue, one command at a time. Results
// are kept on disk per service; a read is started on demand, or by itself when the data is older than STALE.
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import net from "node:net";
import { join } from "node:path";

const HOME = homedir();
const GPC_DIR = process.env.GPC_CLI_DIR || join(HOME, "github-repos", "gpc-cli");
const CACHE = join(HOME, ".cache", "dashboard-gitgit", "gpc");
const STALE = 12 * 3600 * 1000;

export const SERVICES = ["play", "admob", "adsense", "search", "meta", "ai", "gcp"];

// One gpc-cli call: JSON on stdout. status/issues exit 2 when one app failed but still print every app.
function gpc(args, timeout = 180000) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(GPC_DIR, "gpc-cli.js"), ...args, "--json"], { cwd: GPC_DIR, timeout, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      const msg = String(stderr || "").trim().split("\n").pop()?.replace(/^gpc-cli: /, "") || "";
      if (err?.code === 3) return reject(Object.assign(new Error(msg || "sesi habis"), { expired: true }));
      if (/ProcessSingleton|profile.*in use|SingletonLock/i.test(String(stderr))) return reject(new Error("Chrome profile sedang dipakai perintah gpc-cli lain, coba lagi sebentar lagi"));
      try {
        return resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(msg || err?.message || "output gpc-cli bukan JSON"));
      }
    });
  });
}

// What a refresh of each service reads; `step(label, args)` runs one command.
const READ = {
  async play(step) {
    const apps = await step("status", ["status"]);
    const issues = await step("issues", ["issues", "--all"]);
    const setup = {};
    for (const a of apps) setup[a.pkg] = await step(`setup ${a.pkg}`, ["setup-status", a.pkg]).catch((e) => ({ error: e.message }));
    return apps.map((a) => ({ ...a, issues: issues.find((i) => i.pkg === a.pkg)?.issues || [], setup: setup[a.pkg] }));
  },
  async admob(step) {
    const apps = await step("admob list", ["admob", "list"]);
    for (const a of apps) if (a.pkg) a.unitList = (await step(`units ${a.pkg}`, ["admob", "units", a.pkg]).catch((e) => ({ error: e.message }))).units || [];
    return apps;
  },
  async adsense(step) {
    return step("adsense sites", ["adsense", "sites"]);
  },
  async search(step) {
    const sites = await step("search sites", ["search", "sites"]);
    for (const s of sites) s.sitemaps = await step(`sitemaps ${s.property}`, ["search", "sitemaps", s.property]).catch((e) => ({ error: e.message }));
    return sites;
  },
  async meta(step) {
    return step("meta apps", ["meta", "apps"]);
  },
  // Gemini / AI Studio keys through the Google Cloud APIs (gcloud login, no browser)
  async ai(step) {
    return {
      projects: await step("aistudio projects", ["aistudio", "projects"]),
      keys: await step("aistudio keys", ["aistudio", "keys"]),
      usage: await step("aistudio usage", ["aistudio", "usage", "--days", "30"]).catch((e) => ({ error: e.message })),
    };
  },
  // Google Cloud / Firebase projects (gcloud login); details only for Firebase projects
  async gcp(step) {
    const projects = await step("gcp projects", ["gcp", "projects"]);
    for (const p of projects) if (p.firebase) p.info = await step(`gcp info ${p.id}`, ["gcp", "info", "--project", p.id]).catch((e) => ({ error: e.message }));
    return projects;
  },
};

// ---------------------------------------------------------------- actions
// Every action the dashboard may run. `check(p, c)` validates the parameters against the cached status `c` and
// returns the gpc-cli arguments; anything not listed here cannot be run from the dashboard (create app, App content,
// releases stay in the terminal). `readOnly` actions change nothing, so they run without a dry run or confirmation.
const pick = (v, allowed, what) => {
  if (!allowed.includes(v)) throw Object.assign(new Error(`${what} tidak valid: ${v}`), { status: 400 });
  return v;
};
const inList = (v, list, what) => pick(String(v || ""), list.filter(Boolean), what);
function underProperty(url, c) {
  let u;
  try {
    u = new URL(String(url || ""));
  } catch {
    throw Object.assign(new Error("URL tidak valid"), { status: 400 });
  }
  if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error("URL harus http(s)"), { status: 400 });
  const host = u.hostname.replace(/^www\./, "");
  const ok = (c.search?.data || []).some((s) => (s.type === "domain" ? host === s.property || host.endsWith("." + s.property) : u.href.startsWith(s.property)));
  if (!ok) throw Object.assign(new Error(`${u.href} tidak berada di properti Search Console mana pun`), { status: 400 });
  return u.href;
}
const pkgs = (c) => (c.play?.data || []).map((a) => a.pkg);
const domains = (c) => (c.adsense?.data || []).map((s) => s.site);
const metaIds = (c) => (c.meta?.data || []).map((a) => a.id);
const geminiProjects = (c) => (c.ai?.data?.projects || []).filter((p) => p.gemini).map((p) => p.id);
// a key of that project: live (deleted = false) or deleted within the last 30 days (deleted = true)
function aiKey(p, c, deleted) {
  const k = (c.ai?.data?.keys || []).find((x) => x.uid === String(p.uid || "") && x.project === String(p.project || ""));
  if (!k || !!k.deleted !== deleted) throw Object.assign(new Error(`key ${p.uid} tidak ${deleted ? "ada di daftar terhapus" : "ditemukan"} di ${p.project} (muat ulang AI Studio)`), { status: 400 });
  return ["--project", k.project];
}
function keyName(v) {
  const n = String(v || "").trim();
  if (!n || n.length > 63 || /[\r\n]/.test(n)) throw Object.assign(new Error("nama key 1–63 karakter"), { status: 400 });
  return n;
}
function apiList(v) {
  const list = String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!list.length || list.some((x) => !/^[a-z0-9.-]+\.googleapis\.com$/.test(x))) throw Object.assign(new Error("daftar API tidak valid (contoh: generativelanguage.googleapis.com)"), { status: 400 });
  return list.join(",");
}
// Google Cloud: projects and Firebase apps must come from the last read; ids/packages follow Google's own rules
const gcpProjects = (c) => (c.gcp?.data || []).map((p) => p.id);
const firebaseProjects = (c) => (c.gcp?.data || []).filter((p) => p.firebase).map((p) => p.id);
function newProjectId(v, c) {
  const id = String(v || "");
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id)) throw bad("ID project 6–30 karakter: huruf kecil, angka, tanda -; diawali huruf");
  if (gcpProjects(c).includes(id)) throw bad(`project ${id} sudah ada`);
  return id;
}
function androidApp(p, c) {
  const proj = (c.gcp?.data || []).find((x) => x.id === String(p.project || ""));
  const app = (proj?.info?.apps || []).find((a) => a.platform === "android" && a.appId === String(p.app || ""));
  if (!app) throw bad(`app Android ${p.app} tidak ada di ${p.project} (muat ulang Google Cloud)`);
  return [app.appId, "--project", proj.id];
}
const gcpText = (v, what, max) => {
  const t = String(v ?? "").trim();
  if (!t || [...t].length > max || /[\r\n]/.test(t)) throw bad(`${what} 1–${max} karakter, satu baris`);
  return t;
};

// Threads: ids are numeric, texts at most 500 characters (gpc-cli checks the rest: URLs, carousel size, times)
const bad = (m) => Object.assign(new Error(m), { status: 400 });
const tid = (v) => (/^\d{5,30}$/.test(String(v || "")) ? String(v) : (() => { throw bad("ID Threads tidak valid"); })());
function ttext(v, required = true) {
  const t = String(v ?? "").trim();
  if ((required && !t) || [...t].length > 500) throw bad("Teks Threads 1–500 karakter");
  return t;
}
function threadsPostArgs(p) {
  const a = ["--text", ttext(p.text)];
  const images = String(p.image || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (images.some((u) => !/^https:\/\/\S+$/.test(u))) throw bad("URL gambar harus https");
  if (images.length) a.push("--image", images.join(","));
  if (p.link) a.push("--link", String(p.link));
  if (String(p.firstReply || "").trim()) a.push("--first-reply", ttext(p.firstReply));
  const topic = String(p.topic || "").trim().replace(/^#/, "");
  if (topic) {
    if (topic.length > 50 || /[.&]/.test(topic)) throw bad('Topik 1–50 karakter, tanpa "." dan "&"');
    a.push("--topic", topic);
  }
  a.push("--reply-control", pick(p.replyControl || "everyone", ["everyone", "accounts_you_follow", "mentioned_only"], "siapa yang bisa membalas"));
  return a;
}

// API key values never reach the audit log or the activity list: classic "AIza…" keys and the newer "AQ.…" format
export const redact = (s) => String(s).replace(/\b(AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_.-]{20,})/g, (m) => m.slice(0, 4) + "…");

export const ACTIONS = {
  "play.publish": { svc: "play", label: (p) => `Publish perubahan ${p.pkg}`, check: (p, c) => ["publish", inList(p.pkg, pkgs(c), "package")] },
  "play.send-review": { svc: "play", label: (p) => `Kirim review ${p.pkg}`, check: (p, c) => ["send-review", inList(p.pkg, pkgs(c), "package")] },
  "play.managed": {
    svc: "play",
    label: (p) => `Managed publishing ${p.value} · ${p.pkg}`,
    check: (p, c) => ["managed", pick(p.value, ["on", "off"], "nilai"), inList(p.pkg, pkgs(c), "package")],
  },
  // shortcut: default meta tag, how gitgitdev.my.id proves ownership; pass params.method for a site that uses code or ads.txt
  "adsense.check": {
    svc: "adsense",
    readOnly: true,
    label: (p) => `Cek kepemilikan ${p.domain}`,
    check: (p, c) => ["adsense", "check", inList(p.domain, domains(c), "situs"), "--method", pick(p.method || "meta", ["code", "meta", "ads-txt"], "metode")],
  },
  "adsense.verify": {
    svc: "adsense",
    label: (p) => `Verifikasi ${p.domain}`,
    check: (p, c) => ["adsense", "verify", inList(p.domain, domains(c), "situs"), "--method", pick(p.method || "meta", ["code", "meta", "ads-txt"], "metode")],
  },
  "adsense.request-review": { svc: "adsense", label: (p) => `Minta peninjauan ${p.domain}`, check: (p, c) => ["adsense", "request-review", inList(p.domain, domains(c), "situs")] },
  "adsense.auto-optimize": {
    svc: "adsense",
    label: (p) => `Auto optimize ${p.value} · ${p.domain}`,
    check: (p, c) => ["adsense", "auto-optimize", inList(p.domain, domains(c), "situs"), pick(p.value, ["on", "off"], "nilai")],
  },
  "search.inspect": { svc: "search", readOnly: true, label: (p) => `Inspeksi ${p.url}`, check: (p, c) => ["search", "inspect", underProperty(p.url, c)] },
  // Google refuses Request indexing from headless Chrome: a visible browser on a virtual display
  "search.request-index": { svc: "search", xvfb: true, label: (p) => `Request indexing ${p.url}`, check: (p, c) => ["search", "request-index", underProperty(p.url, c), "--headed"] },
  "search.sitemap-add": { svc: "search", label: (p) => `Kirim sitemap ${p.url}`, check: (p, c) => ["search", "sitemap-add", underProperty(p.url, c)] },
  "meta.live": {
    svc: "meta",
    label: (p) => `App ${p.id} ${p.value === "on" ? "Live" : "Development"}`,
    check: (p, c) => ["meta", "live", inList(p.id, metaIds(c), "App ID"), pick(p.value, ["on", "off"], "nilai")],
  },
  "ai.create": {
    svc: "ai",
    label: (p) => `Buat API key "${p.name}" di ${p.project}`,
    check: (p, c) => ["aistudio", "create", "--project", inList(p.project, geminiProjects(c), "project (Gemini API harus aktif)"), "--name", keyName(p.name)],
  },
  "ai.delete": { svc: "ai", label: (p) => `Hapus API key ${p.uid}`, check: (p, c) => ["aistudio", "delete", String(p.uid), ...aiKey(p, c, false)] },
  "ai.restore": { svc: "ai", label: (p) => `Pulihkan API key ${p.uid}`, check: (p, c) => ["aistudio", "restore", String(p.uid), ...aiKey(p, c, true)] },
  "ai.restrict": {
    svc: "ai",
    label: (p) => `Batasi API key ${p.uid}: ${p.services}`,
    check: (p, c) => ["aistudio", "restrict", String(p.uid), ...aiKey(p, c, false), "--services", apiList(p.services)],
  },
  "ai.key-string": { svc: "ai", readOnly: true, label: (p) => `Tampilkan API key ${p.uid}`, check: (p, c) => ["aistudio", "key-string", String(p.uid), ...aiKey(p, c, false)] },
  "threads.post": { svc: null, label: (p) => `Threads: posting "${String(p.text || "").slice(0, 40)}…"`, check: (p) => ["threads", "post", ...threadsPostArgs(p)] },
  "threads.schedule": {
    svc: null,
    label: (p) => `Threads: jadwalkan ${p.at} "${String(p.text || "").slice(0, 30)}…"`,
    check: (p) => {
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(p.at || ""))) throw bad('Waktu harus "YYYY-MM-DD HH:MM" (WIB)');
      return ["threads", "schedule", "--at", String(p.at), ...threadsPostArgs(p)];
    },
  },
  "threads.cancel": { svc: null, label: (p) => `Threads: batalkan jadwal ${p.id}`, check: (p) => ["threads", "cancel", /^[0-9a-f]{8}$/.test(String(p.id)) ? String(p.id) : (() => { throw bad("ID jadwal tidak valid"); })()] },
  "threads.reply": { svc: null, label: (p) => `Threads: balas ${p.id}`, check: (p) => ["threads", "reply", tid(p.id), "--text", ttext(p.text)] },
  "threads.hide": { svc: null, label: (p) => `Threads: ${p.unhide ? "tampilkan" : "sembunyikan"} balasan ${p.id}`, check: (p) => ["threads", "hide", tid(p.id), ...(p.unhide ? ["--unhide"] : [])] },
  "threads.delete": { svc: null, label: (p) => `Threads: hapus posting ${p.id}`, check: (p) => ["threads", "delete", tid(p.id)] },
  "threads.refresh": { svc: null, label: () => "Threads: perpanjang token", check: () => ["threads", "refresh"] },
  "gcp.create": {
    svc: "gcp",
    label: (p) => `Google Cloud: buat project ${p.project}${p.firebase === "yes" ? " + Firebase" : ""}`,
    check: (p, c) => {
      const name = gcpText(p.name, "Nama project", 30);
      if (name.length < 4) throw bad("Nama project 4–30 karakter");
      return ["gcp", "create", "--project", newProjectId(p.project, c), "--name", name, ...(p.firebase === "yes" ? ["--firebase"] : [])];
    },
  },
  "gcp.add-android": {
    svc: "gcp",
    label: (p) => `Firebase: daftarkan app Android ${p.package} di ${p.project}`,
    check: (p, c) => {
      const pkg = String(p.package || "");
      if (!/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(pkg)) throw bad("package tidak valid (contoh: com.gitgit.app)");
      return ["gcp", "add-android", "--project", inList(p.project, firebaseProjects(c), "project Firebase"), "--package", pkg, "--name", gcpText(p.name || pkg, "Nama app", 60)];
    },
  },
  "gcp.add-sha": {
    svc: "gcp",
    label: (p) => `Firebase: tambah sidik jari ke ${p.app}`,
    check: (p, c) => {
      const h = String(p.hash || "").trim().replace(/:/g, "").toLowerCase();
      if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(h)) throw bad("sidik jari harus SHA-1 (40 hex) atau SHA-256 (64 hex)");
      return ["gcp", "add-sha", ...androidApp(p, c), "--key-hash", h];
    },
  },
  "gcp.fcm": {
    svc: null,
    label: (p) => `FCM: push ke topic ${p.topic} di ${p.project}`,
    check: (p, c) => {
      const topic = String(p.topic || "").trim();
      if (!/^[a-zA-Z0-9-_.~%]{1,200}$/.test(topic)) throw bad("topic: huruf, angka, -_.~%");
      // the WEBUNIME app builds "konten baru" notifications itself from a data-only message (respects its on/off setting)
      const kind = topic.match(/^konten-baru-(film|series|anime)$/)?.[1];
      const data = kind ? ["--data", JSON.stringify({ type: "new_content", kind, count: "1" })] : [];
      return ["gcp", "fcm", "--project", inList(p.project, firebaseProjects(c), "project Firebase"), "--topic", topic, "--title", gcpText(p.title, "Judul", 100), "--text", gcpText(p.text, "Isi", 500), ...data];
    },
  },
  "gcp.users": { svc: "gcp", readOnly: true, label: (p) => `Pengguna Auth ${p.project}`, check: (p, c) => ["gcp", "users", "--project", inList(p.project, firebaseProjects(c), "project Firebase"), "--limit", "100"] },
  "gcp.firestore": {
    svc: "gcp",
    readOnly: true,
    label: (p) => `Firestore ${p.project}${p.path ? " · " + p.path : ""}`,
    check: (p, c) => {
      const path = String(p.path || "").trim().replace(/^\/+|\/+$/g, "");
      if (path && (!/^[\w.@-]+(\/[\w.@-]+)*$/.test(path) || /(^|\/)\.+(\/|$)/.test(path))) throw bad("path: koleksi atau koleksi/dokumen, mis. users atau users/abc");
      return ["gcp", "firestore", "--project", inList(p.project, firebaseProjects(c), "project Firebase"), ...(path ? ["--path", path] : []), "--limit", "30"];
    },
  },
  "gcp.logs": {
    svc: "gcp",
    readOnly: true,
    label: (p) => `Log ${p.project} (${p.severity || "WARNING"}+, ${p.hours || 24} jam)`,
    check: (p, c) => ["gcp", "logs", "--project", inList(p.project, gcpProjects(c), "project"), "--hours", pick(String(p.hours || "24"), ["24", "168", "720"], "rentang"), "--severity", pick(String(p.severity || "WARNING"), ["INFO", "WARNING", "ERROR"], "level"), "--limit", "50"],
  },
  // Sign in again: Chrome on a virtual display, shown in the dashboard through noVNC (see startLogin)
  "login.google": { svc: null, login: "google", label: () => "Login ulang Google (Play Console, AdMob, AdSense, Search Console)", check: () => ["login"] },
  "login.facebook": { svc: null, login: "facebook", label: () => "Login ulang Facebook (Meta for Developers)", check: () => ["login", "facebook"] },
  // Graph API, no browser: queued anyway so two posts never overlap
  "fb.reels": { svc: null, label: () => "Posting 1 Reel Andai Kereta sekarang", check: () => ["fb", "reels", "--page", process.env.FB_REELS_PAGE || "Andai Kereta", "--max", "1"] },
};

const AUDIT = join(CACHE, "actions.log");
const jobs = new Map(); // id -> job, newest last; keeps the last 30
let seq = 0;
const state = { running: null, step: null, job: null, queue: [] }; // queue: { read: svc } | { job: id }
const onDone = []; // hooks after a real action, e.g. drop the Reels cache

export function afterAction(fn) {
  onDone.push(fn);
}

export async function runAction({ action, params = {}, dry = false, user = "" }) {
  const def = ACTIONS[action];
  if (!def) throw Object.assign(new Error("aksi tidak dikenal"), { status: 400 });
  const c = {};
  for (const svc of SERVICES) c[svc] = await cached(svc);
  const args = def.check(params, c);
  const job = { id: String(++seq), action, label: def.label(params), dry: !!dry && !def.readOnly && !def.login, readOnly: !!def.readOnly, status: "queued", lines: [], at: new Date().toISOString(), user };
  jobs.set(job.id, job);
  while (jobs.size > 30) jobs.delete(jobs.keys().next().value);
  job.args = job.dry ? [...args, "--dry-run"] : args;
  state.queue.push({ job: job.id });
  worker();
  return publicJob(job);
}

function execJob(job, def) {
  return new Promise((resolve) => {
    const node = [process.execPath, join(GPC_DIR, "gpc-cli.js"), ...job.args];
    const [cmd, ...argv] = def.xvfb && !process.env.DISPLAY ? ["xvfb-run", "-a", ...node] : node;
    const env = { ...process.env, PATH: `${join(HOME, "game-toolchain", "bin")}:${process.env.PATH}` };
    if (job.vnc) env.DISPLAY = job.vnc.display;
    const p = spawn(cmd, argv, { cwd: GPC_DIR, env });
    job.child = p;
    const timer = setTimeout(() => (job.vnc ? finishLogin(job.id) : p.kill("SIGTERM")), (job.vnc ? 20 : 15) * 60000);
    let rest = "";
    const add = (chunk) => {
      const parts = (rest + chunk).split("\n");
      rest = parts.pop();
      for (const l of parts) if (l.trim()) job.lines.push(l.replace(/\x1b\[[0-9;]*m/g, ""));
      if (job.lines.length > 500) job.lines.splice(0, job.lines.length - 500);
    };
    p.stdout.on("data", add);
    p.stderr.on("data", add);
    p.on("error", (e) => job.lines.push(e.message));
    p.on("close", (code) => {
      clearTimeout(timer);
      if (rest.trim()) job.lines.push(rest);
      resolve(code);
    });
  });
}

async function runJob(job) {
  const def = ACTIONS[job.action];
  state.job = job.id;
  job.status = "running";
  job.startedAt = new Date().toISOString();
  const display = def.login ? await startDisplay(job) : null;
  let code = display ? await execJob(job, def) : def.login ? 1 : await execJob(job, def);
  if (display) display.stop();
  if (def.login && code === 0 && job.lines.some((l) => /Not signed in/i.test(l))) code = 1;
  if (def.login) job.vnc = null;
  job.exit = code;
  job.status = code === 0 ? "done" : "failed";
  if (code === 3) job.lines.push("Sesi habis: login ulang (./run.sh login atau ./run.sh login facebook)");
  job.finishedAt = new Date().toISOString();
  state.job = null;
  if (!job.dry && !job.readOnly) {
    await mkdir(CACHE, { recursive: true });
    await appendFile(AUDIT, JSON.stringify({ at: job.finishedAt, user: job.user, action: job.action, label: job.label, args: job.args, exit: code, tail: job.lines.slice(-5).map(redact) }) + "\n");
    if (code === 0) {
      for (const fn of onDone) await Promise.resolve(fn(job)).catch(() => {});
      // show the result: the service of the action, or every service of the account that just signed in
      const reread = def.login === "google" ? ["play", "admob", "adsense", "search"] : def.login === "facebook" ? ["meta"] : def.svc ? [def.svc] : [];
      for (const svc of reread) if (!state.queue.some((q) => q.read === svc)) state.queue.push({ read: svc });
    }
  }
}

const publicJob = (j) => ({ id: j.id, action: j.action, label: j.label, dry: j.dry, readOnly: j.readOnly, status: j.status, at: j.at, startedAt: j.startedAt, finishedAt: j.finishedAt, exit: j.exit, user: j.user, lines: j.lines, vnc: j.vnc ? { password: j.vnc.password } : null });

// ---------------------------------------------------------------- login display
// Xvfb + x11vnc (localhost only, random password) for one login; the dashboard proxies the VNC port to noVNC over
// its own authenticated WebSocket (vncPort), so nothing new is reachable from the network.
const DISPLAY_NO = Number(process.env.GPC_LOGIN_DISPLAY || 91);
let currentVnc = null;

export function vncPort() {
  return currentVnc?.port || null;
}

function waitPort(port, ms) {
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const tryOnce = () => {
      const sock = net.connect(port, "127.0.0.1", () => (sock.destroy(), resolve(true)));
      sock.on("error", () => (Date.now() > end ? resolve(false) : setTimeout(tryOnce, 300)));
    };
    tryOnce();
  });
}

async function startDisplay(job) {
  const display = `:${DISPLAY_NO}`, port = 5900 + DISPLAY_NO, password = randomBytes(6).toString("hex");
  const xvfb = spawn("Xvfb", [display, "-screen", "0", "1280x900x24", "-nolisten", "tcp"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 800));
  const vnc = spawn("x11vnc", ["-display", display, "-localhost", "-rfbport", String(port), "-passwd", password, "-forever", "-shared", "-quiet"], { stdio: "ignore" });
  const stop = () => {
    for (const p of [vnc, xvfb]) p.kill("SIGTERM");
    if (currentVnc?.port === port) currentVnc = null;
  };
  if (!(await waitPort(port, 8000))) {
    stop();
    job.lines.push("Layar virtual (Xvfb/x11vnc) tidak bisa dijalankan");
    return null;
  }
  job.vnc = { display, port, password };
  currentVnc = { port };
  job.lines.push("Browser login siap: masuk di jendela di atas, lalu tekan Selesai.");
  return { stop };
}

/** "Selesai": close the login Chrome window (gpc-cli login then checks the session headless and exits). */
export function finishLogin(id) {
  const j = jobs.get(String(id));
  if (!j || !j.vnc || !j.child) throw Object.assign(new Error("tidak ada login yang sedang berjalan"), { status: 409 });
  // gpc-cli login spawns Chrome directly: its main process is a child of the node process
  execFile("pgrep", ["-P", String(j.child.pid)], (err, out) => {
    for (const pid of String(out || "").split(/\s+/).filter(Boolean)) {
      try {
        process.kill(Number(pid), "SIGTERM");
      } catch {
        /* already gone */
      }
    }
  });
  return publicJob(j);
}

export function getJob(id) {
  const j = jobs.get(String(id));
  if (!j) throw Object.assign(new Error("job tidak ditemukan (dashboard di-restart?)"), { status: 404 });
  return publicJob(j);
}

const file = (svc) => join(CACHE, `${svc}.json`);
async function cached(svc) {
  try {
    return JSON.parse(await readFile(file(svc), "utf8"));
  } catch {
    return null;
  }
}

async function readService(svc) {
  state.running = svc;
  const started = Date.now();
  const prev = await cached(svc);
  let entry;
  try {
    const data = await READ[svc]((label, args) => ((state.step = label), gpc(args)));
    entry = { at: new Date().toISOString(), ms: Date.now() - started, data, error: null, expired: false };
  } catch (e) {
    // keep the last good data next to the error
    entry = { ...(prev || { data: null }), errorAt: new Date().toISOString(), error: e.message, expired: !!e.expired };
  }
  await mkdir(CACHE, { recursive: true });
  await writeFile(file(svc), JSON.stringify(entry));
  state.running = state.step = null;
}

let busy = false;
async function worker() {
  if (busy) return;
  busy = true;
  try {
    while (state.queue.length) {
      const q = state.queue.shift();
      if (q.read) await readService(q.read);
      else if (jobs.has(q.job)) await runJob(jobs.get(q.job));
    }
  } finally {
    busy = false;
  }
}

export function refresh(svc) {
  if (!SERVICES.includes(svc)) throw Object.assign(new Error("layanan tidak dikenal"), { status: 400 });
  if (state.running !== svc && !state.queue.some((q) => q.read === svc)) state.queue.push({ read: svc });
  worker();
  return status();
}

export async function overview() {
  const out = {};
  for (const svc of SERVICES) {
    const c = await cached(svc);
    // stale data reloads by itself; a failed read waits 15 minutes; an expired session waits for a new login
    const age = c ? Date.now() - Date.parse((c.error ? c.errorAt : c.at) || 0) : Infinity;
    if (age > (c?.error ? 15 * 60000 : STALE) && !c?.expired) refresh(svc);
    out[svc] = c;
  }
  return { services: out, ...status() };
}

function status() {
  const runningJob = state.job ? jobs.get(state.job) : null;
  return {
    running: state.running,
    step: state.step,
    queue: state.queue.filter((q) => q.read).map((q) => q.read),
    job: runningJob ? { id: runningJob.id, label: runningJob.label } : null,
    jobsQueued: state.queue.filter((q) => q.job).length,
    jobs: [...jobs.values()].reverse().slice(0, 10).map(({ lines, child, vnc, args, ...j }) => ({ ...j, last: redact(lines[lines.length - 1] || "") })),
  };
}
