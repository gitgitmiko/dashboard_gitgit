// node --test claude-usage.test.js
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { claudeUsage, costOf, groupOf } from "./claude-usage.js";

const now = Date.parse("2026-12-28T12:00:00Z");
const row = (id, cwd, out, at = "2026-12-28T11:00:00Z", model = "claude-opus-5-6") =>
  `${JSON.stringify({ type: "assistant", cwd, timestamp: at, message: { id, model, usage: { input_tokens: 0, output_tokens: out, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })}\n`;

test("biaya memakai tarif tiap jenis token", () => {
  const u = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 2e6, cache_creation: { ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 1e6 } };
  assert.equal(Number(costOf("claude-opus-5-6", u).toFixed(4)), 4 + 20 + 0.2 + 5 + 8);
  assert.equal(costOf("model-baru", u), null);
});

test("folder sesi dipetakan ke repo, Noi, atau sesi langsung", () => {
  const home = "/home/u";
  assert.equal(groupOf("/home/u/github-repos/valoid-mobile/app", home), "valoid-mobile");
  assert.equal(groupOf("/home/u/koordinator", home), "Noi");
  assert.equal(groupOf("/home/u", home), "Sesi langsung");
});

test("jawaban yang tercatat berulang dihitung sekali, termasuk lintas berkas; yang lama diabaikan", async () => {
  const dir = await mkdtemp(join(tmpdir(), "usage-"));
  await mkdir(join(dir, "p/s1/subagents"), { recursive: true });
  const a = "/home/u/github-repos/a";
  await writeFile(join(dir, "p/s1.jsonl"), row("m1", a, 100) + row("m1", a, 100) + "rusak{\n" + row("tua", a, 999, "2026-12-01T00:00:00Z") + row("m0", a, 5, "2026-12-28T11:00:00Z", "<synthetic>"));
  await writeFile(join(dir, "p/s2.jsonl"), row("m1", a, 100));
  await writeFile(join(dir, "p/s3.jsonl"), row("m2", "/home/u/koordinator", 300, "2026-12-25T00:00:00Z") + row("m2b", a, 0, "2026-12-25T00:00:00Z")); // pindah folder tetap milik Noi
  await writeFile(join(dir, "p/s1/subagents/agent-x.jsonl"), row("m3", a, 100));
  const read = () => claudeUsage({ dir, home: "/home/u", now });
  const first = await read();
  assert.deepEqual(first.groups.map((g) => [g.name, g.output, Math.round(g.share * 100)]), [["Noi", 300, 60], ["a", 200, 40]]);
  assert.equal(first.groups[0].today, 0);
  assert.equal(first.groups[1].today, first.groups[1].cost);
  await appendFile(join(dir, "p/s2.jsonl"), row("m4", a, 300)); // berkas yang bertambah dibaca ulang
  assert.equal((await read()).groups[0].name, "a");
});
