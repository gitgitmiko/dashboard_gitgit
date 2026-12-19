// gpc-cli status (tab Konsol): Play Console, AdMob, AdSense, Search Console and Meta for Developers, read-only.
// gpc-cli drives one signed-in Chrome profile, so every read runs through one queue, one command at a time. Results
// are kept on disk per service; a read is started on demand, or by itself when the data is older than STALE.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME = homedir();
const GPC_DIR = process.env.GPC_CLI_DIR || join(HOME, "github-repos", "gpc-cli");
const CACHE = join(HOME, ".cache", "dashboard-gitgit", "gpc");
const STALE = 12 * 3600 * 1000;

export const SERVICES = ["play", "admob", "adsense", "search", "meta"];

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
};

const state = { running: null, step: null, queue: [] };

const file = (svc) => join(CACHE, `${svc}.json`);
async function cached(svc) {
  try {
    return JSON.parse(await readFile(file(svc), "utf8"));
  } catch {
    return null;
  }
}

async function worker() {
  if (state.running) return;
  while (state.queue.length) {
    const svc = state.queue.shift();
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
}

export function refresh(svc) {
  if (!SERVICES.includes(svc)) throw Object.assign(new Error("layanan tidak dikenal"), { status: 400 });
  if (state.running !== svc && !state.queue.includes(svc)) state.queue.push(svc);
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
  return { running: state.running, step: state.step, queue: [...state.queue] };
}
