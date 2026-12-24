// Request yang dulu mematikan seluruh proses (cookie rusak, alamat "//", berkas tanpa izin baca) dan batas login Studio.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const PORT = 4987;
const STUDIO = "studio.gitgitdev.my.id";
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
    env: { ...process.env, PORT: String(PORT), DASHBOARD_PASSWORD: "uji", STUDIO_PASSWORD: "password-uji-panjang", REMOTE_REPOS_DIR: dir, REMOTE_TMUX_SOCKET: "dashboard-test" },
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
  assert.equal((await call("/app/api/tiktok", { headers: { host: STUDIO, cookie: "studio_session=%" } })).statusCode, 401);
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

test("login Studio terkunci setelah 5 kali salah, per IP", async () => {
  const login = (ip, password) => call("/app/login", { method: "POST", headers: { host: STUDIO, "cf-connecting-ip": ip }, body: `password=${password}` }).then((r) => r.statusCode);
  for (let i = 0; i < 5; i++) assert.equal(await login("1.1.1.1", "salah"), 401);
  assert.equal(await login("1.1.1.1", "password-uji-panjang"), 429);
  assert.equal(await login("2.2.2.2", "password-uji-panjang"), 200);
});
