// Threads @gitgitmiko (tab Sosmed → Threads): account, posts with insights, scheduled queue, AI drafts and images.
// Posting itself is gpc-cli threads (official Threads API); actions go through gpc.js ACTIONS like the other tools.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import { claudeJson } from "./lib/claude.js";

const run = promisify(execFile);
const HOME = homedir();
const GPC_DIR = process.env.GPC_CLI_DIR || join(HOME, "github-repos", "gpc-cli");
const SITE_DIR = process.env.GITGITDEV_SITE_DIR || join(HOME, "github-repos", "gitgitdev-site");
// public static files: n8n's nginx serves media/public at https://media.gitgitmiko.my.id/media/
const MEDIA_DIR = process.env.THREADS_MEDIA_DIR || join(HOME, "github-repos", "n8n", "media", "public", "threads");
const MEDIA_URL = process.env.THREADS_MEDIA_URL || "https://media.gitgitmiko.my.id/media/threads";
const TOKEN = join(HOME, ".config", "gpc-cli", "threads.json");
// product -> app repository, for "build in public" drafts from the commit history
const REPOS = {
  valoid: join(HOME, "github-repos", "valoid-mobile"),
  "dumpling-witch": join(HOME, "github-repos", "slime-breaker"),
  "fill-and-sign": join(HOME, "github-repos", "gitgit-fillandsign"),
};
const TTL = 2 * 60 * 1000;

let cache = null;
export function clearThreadsCache() {
  cache = null;
}

async function gpc(args, timeout = 120000) {
  const { stdout } = await run(process.execPath, [join(GPC_DIR, "gpc-cli.js"), "threads", ...args, "--json"], { cwd: GPC_DIR, timeout, maxBuffer: 16 << 20 });
  return JSON.parse(stdout || "null");
}

// ---------------------------------------------------------------- overview
export async function threadsOverview({ refresh = false } = {}) {
  if (!existsSync(TOKEN)) return { connected: false, queue: await gpc(["queue"]).catch(() => []) };
  if (!cache || refresh || Date.now() - cache.at > TTL) {
    const [me, posts, queue] = await Promise.all([
      gpc(["me"]).catch((e) => ({ error: e.stderr?.trim().split("\n").pop() || e.message })),
      gpc(["posts", "--limit", "25"]).catch((e) => ({ error: e.stderr?.trim().split("\n").pop() || e.message })),
      gpc(["queue"]).catch(() => []),
    ]);
    cache = { at: Date.now(), me, posts, queue };
  }
  return { connected: true, updated: new Date(cache.at).toISOString(), ...cache, at: undefined };
}

export async function threadsReplies(id) {
  if (!/^\d+$/.test(String(id))) throw Object.assign(new Error("ID posting tidak valid"), { status: 400 });
  return gpc(["replies", String(id)]);
}

// ---------------------------------------------------------------- connect (OAuth)
const states = new Map(); // state -> expiry; one-time, 15 minutes
export async function threadsConnectUrl() {
  const state = randomBytes(16).toString("hex");
  states.set(state, Date.now() + 15 * 60000);
  for (const [s, exp] of states) if (exp < Date.now()) states.delete(s);
  return (await gpc(["auth-url", "--state", state])).url;
}

export async function threadsCallback(code, state) {
  const exp = states.get(String(state || ""));
  states.delete(String(state || ""));
  if (!exp || exp < Date.now()) throw Object.assign(new Error("Link login Threads kedaluwarsa atau bukan dari dashboard ini; tekan Hubungkan lagi"), { status: 400 });
  if (!/^[\w.#-]{10,1000}$/.test(String(code || ""))) throw Object.assign(new Error("Kode dari Threads tidak valid"), { status: 400 });
  const r = await gpc(["auth", "--code", String(code)]);
  clearThreadsCache();
  return r;
}

// ---------------------------------------------------------------- products (facts for drafts) and images
async function loadProducts() {
  const dir = join(SITE_DIR, "products");
  const out = [];
  for (const slug of await readdir(dir).catch(() => [])) {
    const f = join(dir, slug, "product.json");
    if (!existsSync(f)) continue;
    const p = JSON.parse(await readFile(f, "utf8"));
    if (p.hidden) continue;
    out.push({
      slug,
      name: p.name,
      tagline: p.tagline,
      kind: p.kind,
      description: p.description || [],
      features: p.features || [],
      url: p.play_url || p.web_url || (p.subdomain ? `https://${p.subdomain}.gitgitdev.my.id/` : `https://gitgitdev.my.id/${slug}/`),
      // the site's guides about this product, so drafts can stay factual and link a guide
      articles: [],
    });
  }
  for (const f of await readdir(join(SITE_DIR, "articles")).catch(() => [])) {
    const text = await readFile(join(SITE_DIR, "articles", f), "utf8");
    const meta = Object.fromEntries([...text.matchAll(/<!--\s*([a-z_]+):\s*(.*?)\s*-->/g)].map((m) => [m[1], m[2]]));
    const p = out.find((x) => x.slug === meta.product);
    if (p) p.articles.push({ title: meta.title, url: `https://gitgitdev.my.id/artikel/${basename(f, ".html")}/` });
  }
  return out;
}

// Product images as public JPEGs (Threads only takes JPEG/PNG by URL): icon, feature graphic and screenshots, converted
// once from the site's WebP/PNG files with Pillow and refreshed when the source changes.
async function productImages(slug) {
  const src = join(SITE_DIR, "products", slug, "assets");
  const files = [];
  for (const name of ["feature.webp", "icon.png"]) if (existsSync(join(src, name))) files.push(join(src, name));
  for (const name of (await readdir(join(src, "screenshots")).catch(() => [])).sort()) files.push(join(src, "screenshots", name));
  const outDir = join(MEDIA_DIR, slug);
  await mkdir(outDir, { recursive: true });
  const images = [];
  for (const f of files) {
    const name = basename(f, extname(f)) + ".jpg";
    const out = join(outDir, f.includes("/screenshots/") ? `shot-${name}` : name);
    if (!existsSync(out) || statSync(out).mtimeMs < statSync(f).mtimeMs) {
      await run("python3", ["-I", "-c", "import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGB'); im.save(sys.argv[2],'JPEG',quality=88)", f, out]);
    }
    images.push({ name: basename(out), url: `${MEDIA_URL}/${slug}/${basename(out)}` });
  }
  return images;
}

export async function threadsProducts() {
  const products = await loadProducts();
  for (const p of products) p.images = await productImages(p.slug).catch(() => []);
  return products.map(({ description, features, ...p }) => ({ ...p, features: features.map((f) => f[0]) }));
}

/** An uploaded JPEG/PNG (base64), stored under the public media folder; returns its URL. */
export async function threadsUpload({ name, data }) {
  const buf = Buffer.from(String(data || ""), "base64");
  if (!buf.length || buf.length > 8 << 20) throw Object.assign(new Error("Gambar kosong atau lebih dari 8 MB"), { status: 400 });
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8, png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!jpeg && !png) throw Object.assign(new Error("Threads hanya menerima JPEG atau PNG"), { status: 400 });
  const file = createHash("sha256").update(buf).digest("hex").slice(0, 16) + (jpeg ? ".jpg" : ".png");
  await mkdir(join(MEDIA_DIR, "uploads"), { recursive: true });
  await writeFile(join(MEDIA_DIR, "uploads", file), buf);
  return { name: String(name || file).slice(0, 80), url: `${MEDIA_URL}/uploads/${file}` };
}

// ---------------------------------------------------------------- AI drafts
// latest commits of the product's app (date + subject), without pure tooling/version chores
async function recentCommits(slug) {
  const repo = REPOS[slug];
  if (!repo || !existsSync(join(repo, ".git"))) return [];
  const { stdout } = await run("git", ["-C", repo, "log", "-40", "--date=short", "--format=%ad %s"], { timeout: 10000 });
  return stdout.split("\n").filter((l) => l && !/^\S+ (chore|ci|build|docs)(\(|:)/i.test(l)).slice(0, 30);
}

const TOPIC_RULE = `- "topic": satu topic tag Threads (1–50 karakter, tanpa titik dan tanpa "&") yang paling cocok supaya posting masuk feed komunitas yang tepat, misalnya "Valorant", "Game Indie", "Android Developer", "Kereta Api". Pilih topik yang memang ramai dibahas orang Indonesia.`;

export async function threadsDraft({ brief, product, mode }) {
  const build = mode === "build";
  const b = String(brief || "").trim() || (build ? "Ceritakan perkembangan terbaru aplikasinya." : "");
  if (!b || b.length > 1500) throw Object.assign(new Error("Tulis brief 1–1500 karakter"), { status: 400 });
  const p = product ? (await loadProducts()).find((x) => x.slug === product) : null;
  if (product && !p) throw Object.assign(new Error("Produk tidak dikenal"), { status: 400 });
  const facts = p
    ? `Produk: ${p.name} (${p.kind === "game" ? "game" : p.kind === "tool" ? "alat web" : "aplikasi"} Android/web buatan GitgitDev, studio indie Indonesia)
Tagline: ${p.tagline}
Deskripsi:\n${p.description.map((d) => "- " + d).join("\n")}
Fitur:\n${p.features.map((f) => `- ${f[0]}: ${f[1]}`).join("\n")}
Link download/buka: ${p.url}
${p.articles.length ? "Artikel panduan di situs:\n" + p.articles.map((a) => `- ${a.title}: ${a.url}`).join("\n") : ""}`
    : "Tidak ada produk tertentu: posting untuk akun @gitgitmiko (developer indie Indonesia, GitgitDev).";
  if (build && !p) throw Object.assign(new Error("Mode build in public butuh produk"), { status: 400 });
  const commits = build ? await recentCommits(p.slug) : [];
  if (build && !commits.length) throw Object.assign(new Error(`Riwayat commit ${p.name} tidak ditemukan`), { status: 400 });
  const prompt = build
    ? `Kamu membantu @gitgitmiko, developer indie Indonesia yang membuat ${p.name} sendirian, menulis posting Threads gaya "build in public": cerita jujur di balik layar pembuatan aplikasinya. Tulis 3 variasi dari riwayat perubahan di bawah.

Aturan:
- Sudut pandang orang pertama ("aku"), santai, jujur, seperti developer yang bercerita ke sesama, BUKAN iklan.
- Baris pertama HOOK (maksimal 90 karakter): masalah/bug yang dihadapi, keputusan sulit, angka, atau momen lucu.
- Lalu cerita singkat: apa masalahnya, apa yang dicoba, apa yang dipelajari. Terjemahkan istilah teknis ke bahasa yang dipahami pemain biasa.
- Akhiri dengan pertanyaan yang mengajak pembaca berbagi pendapat atau pengalaman.
- Maksimal 450 karakter, boleh baris baru, maksimal 2 emoji, tanpa hashtag.
- Hanya cerita yang benar-benar ada di riwayat perubahan dan fakta produk; jangan mengarang angka, jumlah pengguna, atau pendapatan. Jangan menyebut versi atau kode versi. Jangan menyebut AI.
- "firstReply": balasan pertama singkat berisi link ${p.name} untuk yang penasaran (maksimal 200 karakter).
${TOPIC_RULE}
- Tiap variasi mengambil cerita atau sudut yang berbeda.
Balas HANYA JSON: {"variants": [{"angle": "...", "text": "...", "firstReply": "...", "topic": "..."}]}

${facts}

Riwayat perubahan ${p.name} (tanggal, ringkasan, terbaru di atas):
${commits.join("\n")}

Arahan tambahan dari pemilik akun:
${b}`
    : `Kamu copywriter media sosial untuk akun Threads @gitgitmiko (developer indie Indonesia). Tulis 3 variasi posting Threads dari brief di bawah.

Aturan:
- Bahasa Indonesia santai seperti orang ngobrol di Threads, sapa pembaca dengan "kamu"/"kalian". Tidak terdengar seperti iklan.
- Baris pertama adalah HOOK (maksimal 90 karakter): pertanyaan, pengakuan, situasi yang relatable, atau fakta mengejutkan, supaya orang berhenti scroll.
- Lalu 1–3 kalimat isi yang memberi nilai atau cerita singkat.
- Akhiri dengan ajakan berkomentar yang mudah dijawab (pertanyaan terbuka, pilihan A/B, "ceritain dong…"), supaya orang membalas.
- Total maksimal 450 karakter per posting. Boleh baris baru dan maksimal 2 emoji. Tanpa hashtag berderet (boleh 0–1 topik).
- JANGAN mengarang fitur, angka, harga, rating, atau klaim yang tidak ada di fakta produk. Jangan menyebut model AI.
- Jangan taruh link di posting utama; link download masuk ke "firstReply" (balasan pertama), singkat, maksimal 200 karakter.
- Tiap variasi memakai sudut berbeda (misalnya: masalah → solusi, cerita pengalaman, pertanyaan polling).
${TOPIC_RULE}
Balas HANYA JSON: {"variants": [{"angle": "nama sudut singkat", "text": "...", "firstReply": "...", "topic": "..."}]}

${facts}

Brief dari pemilik akun:
${b}`;
  const out = await claudeJson(prompt, SITE_DIR, 180_000);
  const variants = (out.variants || [])
    .map((v) => ({
      angle: String(v.angle || "").slice(0, 60),
      text: String(v.text || "").trim(),
      firstReply: String(v.firstReply || "").trim(),
      topic: String(v.topic || "").replace(/^#/, "").replace(/[.&]/g, "").trim().slice(0, 50),
    }))
    .filter((v) => v.text);
  if (!variants.length) throw new Error("Draf kosong dari Claude");
  return { variants, product: p ? { slug: p.slug, name: p.name, url: p.url } : null };
}
