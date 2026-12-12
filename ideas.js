// Kartu "Ide & penjurian" di tab Sosmed: dari mana ide tiap video datang, kandidat yang dipertimbangkan, nilainya,
// dan yang terpilih. Dibaca langsung dari berkas pipeline di server ini (read-only).
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const REPOS = process.env.REPOS_DIR || join(homedir(), "github-repos");
const WHATIF = join(REPOS, "whatif-automation");

const readJson = async (f) => JSON.parse(await readFile(f, "utf8"));

/** Riset Andai Kereta terbaru: ide mekanisme baru besok (slot2) dan naskah cerita besok (slot4), pola yang sedang
 *  menang, kandidat hook yang dinilai Opus, dan hasil pembangunan malam (set 3D, shot cerita baru) dari data/aset. */
async function whatif() {
  const dir = join(WHATIF, "data/ideas");
  const files = existsSync(dir) ? (await readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
  if (!files.length) return { date: null, insight: "", items: [], drafts: [], juri: null };
  const date = files.at(-1).slice(0, 10);
  const ideas = await readJson(join(dir, files.at(-1)));
  const researched = (await stat(join(dir, files.at(-1)))).mtimeMs;
  const runs = {};
  const db = new DatabaseSync(join(WHATIF, "data/whatif.db"), { readOnly: true });
  try {
    for (const r of db.prepare("SELECT id, slot, title, status, started_at FROM runs WHERE substr(started_at,1,10)=? ORDER BY started_at").all(date)) runs[r.slot] = r;
  } finally {
    db.close();
  }
  const items = [];
  // hasil pembangunan malam: data/aset/<hari>.json (set mekanisme), <hari>-cerita.json (shot baru cerita)
  const aset = async (f) => readJson(join(WHATIF, "data/aset", f)).catch(() => null);
  const built = { mekanisme: await aset(`${date}.json`), cerita: await aset(`${date}-cerita.json`) };
  for (const i of ideas.ideas || []) {
    // Produksi yang mulai sebelum riset ditulis tidak memakai ide ini (penulis memilih topik sendiri).
    const r = runs[i.slot];
    // (or whose title is the idea's: the ideas file is rewritten when the story idea is added, so its time can be later)
    const run = r && (Date.parse(r.started_at) >= researched || (i.yt_title && r.title?.trim() === i.yt_title.trim())) ? r : null;
    let hooks = [];
    // Naskah jadi dari riset 19:00 sudah membawa kandidat hook-nya; tanpa itu dibaca dari produksinya.
    const cerita = i.format === "cerita";
    if (!cerita && (run || i.script)) {
      const s = i.script || (await readJson(join(WHATIF, "runs", run.id, "script.draft.json")).catch(() => null));
      const scores = (s?.kandidat || []).map((c) => c.skor ?? null);
      const best = scores.length ? scores.indexOf(Math.max(...scores)) : -1;
      hooks = (s?.kandidat || []).map((c, k) => ({ text: c.ide, score: scores[k], chosen: k === best }));
    }
    const lines = cerita ? i.script?.lines || [] : [];
    items.push({
      format: cerita ? "cerita" : "mekanisme",
      slot: i.slot, mekanisme: i.mekanisme || "", ytTitle: i.yt_title || "", topic: i.topic || i.topik || "", angle: i.angle || "", nilai: i.skor ?? null, alasan: i.alasan || "",
      hook: cerita ? lines.slice(0, 3).map((x) => x.text).join(" ") : i.hook,
      kalimat: lines.length,
      tokoh: cerita ? Object.entries(i.script?.tokoh || {}).map(([n, t]) => (t.suara ? `${n} (${t.suara})` : n)) : [],
      shotBaru: (i.shot_baru || []).map((b) => ({ nama: b.nama, deskripsi: b.deskripsi })),
      build: (cerita ? built.cerita : i.baru ? built.mekanisme : null) && { status: (cerita ? built.cerita : built.mekanisme).status, alasan: (cerita ? built.cerita : built.mekanisme).alasan || "" },
      inspired: (i.inspired_by || []).map((v) => ({ title: v.title, views: v.views, why: v.why })),
      run: run ? { id: run.id, title: run.title, status: run.status } : null,
      unrelated: r && !run ? r.title : null,
      hooks,
    });
  }
  return { date, insight: ideas.insight || "", items, drafts: ideas.drafts || [], juri: ideas.juri || null };
}

/** Performa channel whatif 30 hari (YouTube Analytics yang ditarik n8n tiap 05:30 ke data/analytics): per video
 *  views, % ditonton, dan detik penonton mulai pergi (saat yang masih menonton < 60%, rumus yang sama dengan riset). */
export async function whatifPerformance() {
  const dir = join(WHATIF, "data/analytics");
  const data = await readJson(join(dir, "videos.json")).catch(() => null);
  if (!data) return { at: null, videos: [] };
  const videos = await Promise.all(
    (data.videos || []).map(async (v) => {
      const curve = (await readJson(join(dir, "retention", `${v.video}.json`)).catch(() => null))?.curve || [];
      // Panjang video diturunkan dari durasi tonton rata-rata dan persentasenya.
      const length = v.averageViewPercentage ? v.averageViewDuration / (v.averageViewPercentage / 100) : null;
      const drop = curve.find((p) => p.watch != null && p.watch < 0.6);
      return {
        id: v.video, title: v.title, uploaded: v.uploaded, slot: v.slot, mode: v.mode, seri: v.seri,
        views: v.views ?? 0, pct: v.averageViewPercentage ?? null, avg: v.averageViewDuration ?? null,
        length: length ? Math.round(length) : null, drop: drop && length ? Math.round(drop.t * length) : null,
        likes: v.likes ?? 0, shares: v.shares ?? 0, comments: v.comments ?? 0, subs: v.subscribersGained ?? 0,
      };
    }),
  );
  return { at: data.at || null, videos };
}

export const IDEAS = { whatif };
