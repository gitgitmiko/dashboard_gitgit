// Facebook Page Reels "Andai Kereta" (tab Sosmed → Facebook), read-only. The posting itself is gpc-cli
// (`fb reels`, by hand with "Posting sekarang"; the cron stopped 2026-12-24); this module asks gpc-cli for the stats and the queue as JSON, so nothing about the
// Graph API, the token or the queue rules is duplicated here.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { claudeJson } from "./lib/claude.js";

const run = promisify(execFile);
const HOME = homedir();
const GPC_DIR = process.env.GPC_CLI_DIR || join(HOME, "github-repos", "gpc-cli");
const PAGE = process.env.FB_REELS_PAGE || "Andai Kereta";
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

// ---------------------------------------------------------------- groups: shared BY HAND
// Meta has no API for posting to groups and automated group posts are spam to Facebook, so the dashboard only keeps the
// group list and the share log (gpc-cli fb groups) and writes captions; the owner copies, opens the group and posts.
const gpcErr = (e) => Object.assign(new Error(e.stderr?.trim().split("\n").pop()?.replace(/^gpc-cli: /, "") || e.message), { status: 400 });

export async function fbGroups() {
  const [groups, reels] = await Promise.all([gpc(["groups", "list"]), facebookReels().then((r) => r.reels).catch(() => [])]);
  return { groups, reels: reels.map((r) => ({ fb_video: r.fb_video, title: r.title, url: r.url, plays: r.plays, at: r.at })) };
}

export async function fbGroupsChange(b) {
  const action = String(b.action || "");
  const args =
    action === "add"
      ? ["groups", "add", "--name", String(b.name || ""), "--url", String(b.url || ""), "--rules", String(b.rules || ""), "--every", String(Number(b.every) || 7)]
      : action === "remove"
        ? ["groups", "remove", String(b.group || "")]
        : action === "shared"
          ? ["groups", "shared", "--group", String(b.group || ""), "--reel", String(b.reel || "")]
          : null;
  if (!args) throw Object.assign(new Error("aksi grup tidak dikenal"), { status: 400 });
  return gpc(args).catch((e) => Promise.reject(gpcErr(e)));
}

export async function fbGroupCaption({ reel, group }) {
  if (!/^\d+$/.test(String(reel || ""))) throw Object.assign(new Error("pilih Reel"), { status: 400 });
  const info = await gpc(["reel-info", String(reel)]).catch((e) => Promise.reject(gpcErr(e)));
  const g = group ? (await gpc(["groups", "list"])).find((x) => x.id === group) : null;
  const prompt = `Tulis 3 variasi caption untuk membagikan sebuah video Reel ke grup Facebook komunitas kereta api Indonesia. Pemilik halaman "Andai Kereta" akan memposting sendiri secara manual.

Aturan:
- Bahasa Indonesia santai dan sopan, seperti anggota grup yang berbagi hal menarik, BUKAN iklan. Jangan minta like/follow/subscribe.
- Buka dengan pertanyaan atau fakta yang memancing diskusi, lalu 1–2 kalimat isi, lalu ajakan diskusi yang mudah dijawab.
- Maksimal 350 karakter, boleh baris baru, maksimal 1 emoji. Tanpa hashtag.
- Hanya pakai fakta dari deskripsi video; jangan menambah angka atau klaim lain. Jangan menyebut AI.
- Akhiri dengan baris terpisah berisi link video persis: ${info.url}
- Tiap variasi sudut berbeda: (1) pertanyaan diskusi, (2) fakta menarik, (3) ringan/santai.
${g?.rules ? `- Patuhi aturan grup ini: ${g.rules}` : ""}
Balas HANYA JSON: {"captions": [{"angle": "...", "text": "..."}]}

Judul video: ${info.title}
Deskripsi video: ${info.description}`;
  const out = await claudeJson(prompt, GPC_DIR, 150_000);
  const captions = (out.captions || []).map((c) => ({ angle: String(c.angle || "").slice(0, 40), text: String(c.text || "").trim() })).filter((c) => c.text);
  if (!captions.length) throw new Error("Caption kosong dari Claude");
  // the link must be there even if the model dropped it
  for (const c of captions) if (!c.text.includes(info.url)) c.text += `\n${info.url}`;
  return { reel: info, captions };
}

export async function facebookReels({ refresh = false } = {}) {
  if (!cache || refresh || Date.now() - cache.at > TTL) {
    const [reels, queue] = await Promise.all([gpc(["stats"]), gpc(["reels", "--dry-run", "--max", "999"])]);
    cache = { at: Date.now(), reels, queue };
  }
  const { reels, queue } = cache;
  return {
    page: PAGE,
    updated: new Date(cache.at).toISOString(),
    totals: {
      posted: reels.length,
      queued: queue.length,
      plays: reels.reduce((n, r) => n + (r.plays || 0), 0),
      reactions: reels.reduce((n, r) => n + (r.reactions || 0) + (r.comments || 0) + (r.shares || 0), 0),
    },
    reels,
    queue,
  };
}
