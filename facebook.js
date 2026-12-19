// Facebook Page Reels "Andai Kereta" (tab Sosmed → Facebook), read-only. The posting itself is gpc-cli
// (`fb reels`, run by crontab); this module asks gpc-cli for the stats and the queue as JSON, so nothing about the
// Graph API, the token or the queue rules is duplicated here.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const HOME = homedir();
const GPC_DIR = process.env.GPC_CLI_DIR || join(HOME, "github-repos", "gpc-cli");
const PAGE = process.env.FB_REELS_PAGE || "Andai Kereta";
const LOG = join(HOME, ".config", "gpc-cli", "fb-reels.log");
const TTL = 5 * 60 * 1000; // stats cost one Graph API call per Reel: reuse them for a few minutes

let cache = null;

// after a Reel was posted from the dashboard
export function clearReelsCache() {
  cache = null;
}

async function gpc(args) {
  const { stdout } = await run(process.execPath, [join(GPC_DIR, "gpc-cli.js"), "fb", ...args, "--page", PAGE, "--json"], { cwd: GPC_DIR, timeout: 120000, maxBuffer: 8 << 20 });
  return JSON.parse(stdout || "[]");
}

// "47 11,17,20 * * * ... run.sh fb reels ..." -> ["11:47", "17:47", "20:47"]
async function schedule() {
  const { stdout } = await run("crontab", ["-l"], { timeout: 5000 }).catch(() => ({ stdout: "" }));
  const line = stdout.split("\n").find((l) => !l.trim().startsWith("#") && /run\.sh fb reels/.test(l));
  if (!line) return [];
  const [min, hours] = line.trim().split(/\s+/);
  if (!/^\d+$/.test(min)) return [];
  return hours.split(",").filter((h) => /^\d+$/.test(h)).map((h) => `${h.padStart(2, "0")}:${min.padStart(2, "0")}`).sort();
}

async function logTail(lines = 200) {
  const text = await readFile(LOG, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).slice(-lines);
}

const wibDate = (d) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
const wibTime = (d) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta" });

export async function facebookReels({ refresh = false } = {}) {
  if (!cache || refresh || Date.now() - cache.at > TTL) {
    const [reels, queue] = await Promise.all([gpc(["stats"]), gpc(["reels", "--dry-run", "--max", "999"])]);
    cache = { at: Date.now(), reels, queue };
  }
  const { reels, queue } = cache;
  const [times, log] = await Promise.all([schedule(), logTail()]);
  const now = new Date(), today = wibDate(now), nowHm = wibTime(now);
  // A slot's Reel is today's post made within 30 minutes after the slot (cron start + download + upload);
  // posts made by hand at other times only show in the history.
  const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
  const todays = reels.filter((r) => wibDate(r.at) === today);
  const slots = times.map((time) => ({
    time,
    past: time <= nowHm,
    reel: todays.find((r) => { const d = mins(wibTime(r.at)) - mins(time); return d >= 0 && d <= 30; }) || null,
  }));
  const next = slots.find((s) => !s.past);
  // A past slot without a Reel only counts as missed once cron has run at all (an empty log = not set up yet).
  const cronRan = log.some((l) => l.startsWith("== "));
  return {
    page: PAGE,
    cronRan,
    updated: new Date(cache.at).toISOString(),
    totals: {
      posted: reels.length,
      queued: queue.length,
      plays: reels.reduce((n, r) => n + (r.plays || 0), 0),
      reactions: reels.reduce((n, r) => n + (r.reactions || 0) + (r.comments || 0) + (r.shares || 0), 0),
    },
    next: next ? { time: next.time, reel: queue[0] || null } : null,
    slots,
    reels,
    queue,
    log,
  };
}
