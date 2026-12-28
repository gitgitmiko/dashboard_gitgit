// Pemakaian token Claude Code per repo, dari transkrip di ~/.claude/projects (tab Neu, hanya baca).
import { createReadStream } from "node:fs";
import { glob, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const DAYS = 7;
// USD per 1 juta token (daftar harga API, Des 2026): input, output, baca cache. Tulis cache = 1,25x input (5 menit) atau 2x (1 jam).
// Dipakai sebagai bobot supaya jenis token bisa dibandingkan; paket Pro tidak ditagih sebesar ini.
const PRICES = [
  [/^claude-fable-5-2/, [8, 40, 0.2]],
  [/^claude-opus-5-[56]/, [4, 20, 0.2]],
  [/^claude-sonnet-5-[56]/, [2, 10, 0.1]],
  [/^claude-haiku-5-5/, [0.1, 0.5, 0.01]], // shortcut: tarif prompt di atas 100 ribu token tidak dibedakan, Haiku hanya sebagian kecil
];

export function costOf(model, u) {
  const price = PRICES.find(([re]) => re.test(model))?.[1];
  if (!price) return null;
  const [input, output, read] = price;
  const hour = u.cache_creation?.ephemeral_1h_input_tokens || 0;
  const short = (u.cache_creation_input_tokens || 0) - hour;
  return ((u.input_tokens || 0) * input + (u.output_tokens || 0) * output + (u.cache_read_input_tokens || 0) * read + short * input * 1.25 + hour * input * 2) / 1e6;
}

export function groupOf(cwd, home = homedir()) {
  const repos = `${home}/github-repos/`;
  if (cwd.startsWith(repos)) return cwd.slice(repos.length).split("/")[0];
  return cwd.startsWith(`${home}/koordinator`) ? "Neu" : "Sesi langsung";
}

async function readTranscript(file) {
  const rows = [];
  let cwd = "";
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (!line.includes('"usage"')) continue;
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      continue; // baris terakhir bisa sedang ditulis
    }
    const u = d.type === "assistant" && d.message?.usage;
    if (!u || d.message.model === "<synthetic>") continue;
    cwd ||= d.cwd || ""; // sesi dihitung untuk folder tempat ia dimulai
    rows.push({ id: d.message.id, at: Date.parse(d.timestamp), model: d.message.model, output: u.output_tokens || 0, cost: costOf(d.message.model, u) });
  }
  return { cwd, rows };
}

const cache = new Map(); // berkas -> { key, data }; hanya berkas yang berubah yang dibaca ulang
const dayOf = (t) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10); // WIB

export async function claudeUsage({ dir = join(homedir(), ".claude/projects"), home = homedir(), now = Date.now() } = {}) {
  const since = now - DAYS * 86400_000;
  const seen = new Set(); // satu jawaban tercatat beberapa baris, dan sesi yang disambung menyalin baris lama
  const groups = new Map();
  const unknown = new Set();
  for await (const name of glob("**/*.jsonl", { cwd: dir })) {
    const file = join(dir, name);
    const s = await stat(file).catch(() => null);
    if (!s || s.mtimeMs < since) {
      cache.delete(file);
      continue;
    }
    const key = `${s.size}:${s.mtimeMs}`;
    if (cache.get(file)?.key !== key) cache.set(file, { key, data: await readTranscript(file) });
    const { cwd, rows } = cache.get(file).data;
    for (const r of rows) {
      if (r.at < since || seen.has(r.id)) continue;
      seen.add(r.id);
      if (r.cost === null) unknown.add(r.model);
      const g = groups.get(groupOf(cwd, home)) || { name: groupOf(cwd, home), cost: 0, today: 0, output: 0, answers: 0 };
      g.cost += r.cost || 0;
      if (dayOf(r.at) === dayOf(now)) g.today += r.cost || 0;
      g.output += r.output;
      g.answers += 1;
      groups.set(g.name, g);
    }
  }
  const list = [...groups.values()].sort((a, b) => b.cost - a.cost);
  const total = list.reduce((n, g) => n + g.cost, 0);
  const today = list.reduce((n, g) => n + g.today, 0);
  return { days: DAYS, total, today, unknown: [...unknown], groups: list.map((g) => ({ ...g, share: total ? g.cost / total : 0 })) };
}
