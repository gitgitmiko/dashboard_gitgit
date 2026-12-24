// Tab "Layanan": semua aplikasi yang jalan terus di server, baik container Docker maupun service systemd --user,
// dengan aksi restart/stop/start, log, dan rollback (container yang dibangun deploy otomatis, image bertag commit).
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const HOME = homedir();
const REPOS = join(HOME, "github-repos");
const UNITS = join(HOME, ".config/systemd/user");
const SELF = "dashboard-gitgit"; // service dashboard ini: tidak boleh di-stop dari sini

const run = (cmd, args, opts = {}) => execFileAsync(cmd, args, { timeout: 30000, maxBuffer: 16 << 20, ...opts });
const out = (cmd, args, opts) => run(cmd, args, opts).then((r) => r.stdout);
const repoOf = (dir) => (dir?.startsWith(`${REPOS}/`) ? dir.slice(REPOS.length + 1).split("/")[0] : null);

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/** Ukuran memori docker stats ("61.2MiB / 15.5GiB") → byte. */
function bytes(s) {
  const m = /^([\d.]+)\s*([KMGT]?i?B)/.exec(s || "");
  if (!m) return null;
  const mult = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4, kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[m[2]] ?? 1;
  return Math.round(Number(m[1]) * mult);
}

async function dockerApps() {
  const ids = (await out("docker", ["ps", "-aq"]).catch(() => "")).split("\n").filter(Boolean);
  if (!ids.length) return [];
  const [inspect, stats] = await Promise.all([
    out("docker", ["inspect", ...ids]).then(JSON.parse),
    out("docker", ["stats", "--no-stream", "--format", "{{json .}}"]).catch(() => ""),
  ]);
  const mem = Object.fromEntries(
    stats
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .map((s) => [s.Name, { mem: bytes(s.MemUsage), cpu: parseFloat(s.CPUPerc) || 0 }]),
  );
  const apps = [];
  for (const c of inspect) {
    const name = c.Name.replace(/^\//, "");
    const labels = c.Config.Labels || {};
    const dir = labels["com.docker.compose.project.working_dir"];
    const image = c.Config.Image;
    const [imgName, tag = "latest"] = image.split(/:(?=[^/]+$)/);
    // Bisa di-rollback kalau dibangun deploy otomatis: compose di repo kita dengan image bertag ${TAG} (= commit, lihat auto-deploy.sh).
    const files = labels["com.docker.compose.project.config_files"];
    const composeText = repoOf(dir) && files ? (await Promise.all(files.split(",").map((f) => readFile(f, "utf8").catch(() => "")))).join("\n") : "";
    // Dicek per image: container lain di compose yang sama (mis. mysql) tidak ikut dianggap buatan deploy otomatis.
    const managed = composeText.includes(`image: ${imgName}:\${TAG`);
    let versions = [];
    if (managed) {
      const ls = await out("docker", ["image", "ls", imgName, "--format", "{{.Tag}}\t{{.CreatedAt}}\t{{.ID}}"]);
      versions = ls
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split("\t"))
        .filter(([t]) => t !== "latest" && t !== "<none>")
        .map(([t, created, id]) => ({ tag: t, created: new Date(created.replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d).*$/, "$1T$2$3:$4")).toISOString(), id }));
    }
    const ports = Object.entries(c.NetworkSettings.Ports || {}).flatMap(([p, binds]) => (binds || []).map((b) => `${b.HostIp}:${b.HostPort}→${p}`));
    apps.push({
      kind: "docker",
      name,
      description: labels["com.docker.compose.project"] ? `compose ${labels["com.docker.compose.project"]}` : "",
      repo: repoOf(dir),
      state: c.State.Status, // running | exited | restarting | paused | created | dead
      health: c.State.Health?.Status ?? null,
      since: c.State.Status === "running" ? c.State.StartedAt : c.State.FinishedAt,
      restarts: c.RestartCount,
      autostart: c.HostConfig.RestartPolicy?.Name || "no",
      image,
      version: tag,
      ports,
      mem: mem[name]?.mem ?? null,
      cpu: mem[name]?.cpu ?? null,
      managed,
      versions,
      composeDir: managed ? dir : null,
      composeFiles: managed ? files : null,
      composeProject: managed ? labels["com.docker.compose.project"] : null,
    });
  }
  return apps;
}

/** Service systemd --user yang jalan terus (bukan oneshot job/timer), dari berkas unit di ~/.config/systemd/user. */
async function systemdApps() {
  const files = (await readdir(UNITS).catch(() => [])).filter((f) => f.endsWith(".service"));
  const units = [];
  for (const f of files) {
    const text = await readFile(join(UNITS, f), "utf8");
    const get = (k) => new RegExp(`^${k}=(.*)$`, "m").exec(text)?.[1]?.trim();
    if ((get("Type") || "simple") === "oneshot") continue;
    units.push({ name: f.replace(/\.service$/, ""), description: get("Description") || "", dir: get("WorkingDirectory")?.replace("%h", HOME) });
  }
  if (!units.length) return [];
  const props = ["Id", "ActiveState", "SubState", "UnitFileState", "ActiveEnterTimestamp", "InactiveEnterTimestamp", "MemoryCurrent", "NRestarts"];
  const show = await out("systemctl", ["--user", "show", "--timestamp=unix", ...props.map((p) => `-p${p}`), ...units.map((u) => `${u.name}.service`)]);
  const info = {};
  for (const block of show.split("\n\n")) {
    const kv = Object.fromEntries(block.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    if (kv.Id) info[kv.Id.replace(/\.service$/, "")] = kv;
  }
  const ts = (v) => (v && v.startsWith("@") ? new Date(Number(v.slice(1)) * 1000).toISOString() : null);
  return Promise.all(
    units.map(async (u) => {
      const kv = info[u.name] || {};
      const repo = repoOf(u.dir);
      const sha = repo ? await out("git", ["-C", join(REPOS, repo), "rev-parse", "--short", "HEAD"]).catch(() => "") : "";
      const active = kv.ActiveState === "active";
      const mem = Number(kv.MemoryCurrent);
      return {
        kind: "systemd",
        name: u.name,
        description: u.description,
        repo,
        state: active ? "running" : kv.ActiveState === "failed" ? "failed" : "stopped",
        health: null,
        since: active ? ts(kv.ActiveEnterTimestamp) : ts(kv.InactiveEnterTimestamp),
        restarts: Number(kv.NRestarts) || 0,
        autostart: kv.UnitFileState || "",
        image: null,
        version: sha.trim() || null,
        ports: [],
        mem: active && Number.isFinite(mem) && mem < 2 ** 63 ? mem : null,
        cpu: null,
        managed: false,
        versions: [],
      };
    }),
  );
}

export async function servicesStatus() {
  const [docker, systemd] = await Promise.all([dockerApps(), systemdApps()]);
  const names = new Set(docker.map((d) => d.name));
  // Unit systemd yang aplikasinya sudah pindah ke container (nama sama, unit mati): jadi catatan cadangan di baris Docker.
  for (const s of systemd) {
    if (names.has(s.name) && s.state !== "running") {
      const d = docker.find((x) => x.name === s.name);
      d.fallback = `${s.name}.service (${s.autostart}, ${s.state === "stopped" ? "mati" : s.state})`;
      d.description ||= s.description;
      d.repo ||= s.repo;
    }
  }
  // Unit yang mati dan autostart-nya dimatikan = aplikasi yang sudah dihentikan, tidak ditampilkan.
  const apps = [...docker, ...systemd.filter((s) => s.state === "running" || (!names.has(s.name) && !(s.state === "stopped" && s.autostart === "disabled")))].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
  );
  return { apps };
}

async function find(kind, name) {
  const { apps } = await servicesStatus();
  const app = apps.find((a) => a.kind === kind && a.name === name);
  if (!app) throw httpError(404, "Layanan tidak ditemukan");
  return app;
}

export async function serviceAction({ kind, name, action, tag }) {
  const app = await find(kind, name);
  if (!["restart", "stop", "start", "rollback"].includes(action)) throw httpError(400, "Aksi tidak dikenal");
  if (kind === "systemd") {
    if (action === "rollback") throw httpError(400, "Rollback hanya untuk container");
    if (name === SELF && action === "stop") throw httpError(400, "Dashboard tidak bisa mematikan dirinya sendiri");
    // Restart dashboard sendiri: jangan tunggu, proses ini ikut berhenti.
    await run("systemctl", ["--user", action, ...(name === SELF ? ["--no-block"] : []), `${name}.service`]);
    return { message: `${name}: ${action} selesai` };
  }
  if (action !== "rollback") {
    await run("docker", [action, name], { timeout: 120000 });
    return { message: `${name}: ${action} selesai` };
  }
  if (!app.managed) throw httpError(400, "Container ini tidak dibangun deploy otomatis, tidak bisa di-rollback dari sini");
  if (!app.versions.some((v) => v.tag === tag)) throw httpError(400, "Versi tidak ditemukan");
  const files = app.composeFiles.split(",").flatMap((f) => ["-f", f]);
  await run("docker", ["compose", "-p", app.composeProject, ...files, "--progress", "quiet", "up", "-d", "--no-build"], {
    cwd: app.composeDir,
    env: { ...process.env, TAG: tag },
    timeout: 180000,
  });
  return { message: `${name} sekarang memakai versi ${tag}` };
}

export async function serviceLogs(kind, name, lines = 300) {
  await find(kind, name);
  const n = String(Math.max(50, Math.min(2000, Number(lines) || 300)));
  if (kind === "docker") {
    const r = await run("docker", ["logs", "--tail", n, "--timestamps", name]);
    // stdout dan stderr container digabung lalu diurutkan menurut stempel waktu.
    const all = `${r.stdout}\n${r.stderr}`.split("\n").filter(Boolean).sort();
    return { lines: all.slice(-Number(n)) };
  }
  const text = await out("journalctl", ["--user", "-u", `${name}.service`, "-n", n, "--no-pager", "-o", "short-iso"]);
  return { lines: text.split("\n").filter(Boolean) };
}
