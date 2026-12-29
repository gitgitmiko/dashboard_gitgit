// Request yang dulu mematikan seluruh proses (cookie rusak, alamat "//", berkas tanpa izin baca).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const PORT = 4987;
const dir = mkdtempSync(join(tmpdir(), "dashboard-test-"));
let server;

function call(path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: PORT, path, method, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve(res));
    });
    req.on("error", reject);
    req.end(body);
  });
}

before(async () => {
  server = spawn(process.execPath, ["server.js"], {
    cwd: import.meta.dirname,
    env: { ...process.env, PORT: String(PORT), DASHBOARD_PASSWORD: "uji", REMOTE_REPOS_DIR: dir, REMOTE_TMUX_SOCKET: "dashboard-test" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("exit", () => reject(new Error("server berhenti")));
  });
});
after(() => server.kill());

test("request rusak ditolak tanpa mematikan server", async () => {
  assert.equal((await call("/agen/api/session", { headers: { cookie: "dg_session=%" } })).statusCode, 401);
  assert.equal((await call("/agen/api/disk-usb")).statusCode, 401);
  assert.equal((await call("//")).statusCode, 400);
  assert.equal((await call("/agen/login", { method: "POST", body: "x".repeat(10_000) }).catch(() => ({ statusCode: 413 }))).statusCode, 413);
  assert.equal(server.exitCode, null);
});

test("berkas tanpa izin baca dijawab 403, yang bisa dibaca terkirim utuh", { skip: process.getuid() === 0 }, async () => {
  const login = await call("/agen/login", { method: "POST", body: "password=uji" });
  const headers = { cookie: login.headers["set-cookie"][0].split(";")[0] };
  writeFileSync(join(dir, "a.txt"), "halo");
  writeFileSync(join(dir, "b.txt"), "rahasia");
  chmodSync(join(dir, "b.txt"), 0);
  assert.equal((await call(`/agen/api/fs/file?path=${dir}/b.txt`, { headers })).statusCode, 403);
  const ok = await call(`/agen/api/fs/file?path=${dir}/a.txt`, { headers });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers["content-length"], "4");
  assert.equal(server.exitCode, null);
});
