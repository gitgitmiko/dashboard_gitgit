// Putus sambung disk USB hari ini (kartu Penyimpanan di Ringkasan), dibaca dari log kernel. Hanya baca.
// Disk dikenali lewat UUID filesystem; nama sdX hanya dipakai untuk menghubungkan baris log yang berdekatan.
// shortcut: hanya ext4, dan disk di luar /etc/fstab hilang dari daftar selama putus; perluas bila ada disk USB seperti itu.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const CACHE_MS = 30_000;
const PATTERN = String.raw`USB disconnect|\(sd[a-z]+\d*\): (mounted|shut down)|\[sd[a-z]+\] (Synchronizing|Attached)`;
// Kernel mencatat hilangnya disk pada detik yang sama dengan "USB disconnect"; diberi sedikit kelonggaran.
const DISCONNECT_WINDOW_SEC = 10;

/**
 * Baris `journalctl -o short-unix` → Map UUID → [{ start, end }] (detik epoch, end null = masih terputus).
 * UUID yang pernah terpasang di log selalu ada di Map, walau tidak pernah putus.
 */
export function parseUsbLog(text) {
  const byUuid = new Map();
  const uuidOf = new Map(); // "sda1" → UUID yang terakhir terpasang di nama itu
  let disconnectAt = -Infinity;
  for (const line of text.split("\n")) {
    const at = parseFloat(line);
    if (Number.isNaN(at)) continue;
    if (/ usb \S+: USB disconnect/.test(line)) {
      disconnectAt = at;
      continue;
    }
    const mounted = /\((sd[a-z]+\d*)\): mounted filesystem ([0-9a-f-]{36})/.exec(line);
    if (mounted) {
      const [, name, uuid] = mounted;
      uuidOf.set(name, uuid);
      if (!byUuid.has(uuid)) byUuid.set(uuid, []);
      const last = byUuid.get(uuid).at(-1);
      if (last && last.end === null) last.end = at;
      continue;
    }
    const disk = /[[(](sd[a-z]+)\d*[\])]/.exec(line)?.[1];
    if (!disk) continue;
    const attached = line.includes("Attached SCSI disk");
    if (!attached && at - disconnectAt > DISCONNECT_WINDOW_SEC) continue; // mis. server dimatikan, bukan USB putus
    for (const [name, uuid] of uuidOf) {
      if (name.replace(/\d+$/, "") !== disk) continue;
      if (attached) uuidOf.delete(name); // nama ini sekarang milik perangkat lain
      else if (byUuid.get(uuid).at(-1)?.end !== null) byUuid.get(uuid).push({ start: disconnectAt, end: null });
    }
  }
  return byUuid;
}

/** Kejadian yang menyentuh hari ini; count hanya menghitung yang putusnya hari ini. */
export function eventsToday(events, midnight) {
  const today = events.filter((e) => e.end === null || e.end >= midnight);
  const iso = (sec) => (sec === null ? null : new Date(sec * 1000).toISOString());
  return {
    count: today.filter((e) => e.start >= midnight).length,
    events: today.map((e) => ({ start: iso(e.start), end: iso(e.end) })),
  };
}

/** Disk USB dari fstab (tetap ada walau sedang putus) ditambah yang sedang terpasang menurut `lsblk -J`. */
export function usbDisks(fstab, lsblk) {
  const present = new Map();
  const walk = (dev, tran) => {
    if (dev.uuid && dev.fstype === "ext4") present.set(dev.uuid, { usb: tran === "usb", mount: dev.mountpoint });
    for (const child of dev.children || []) walk(child, child.tran || tran);
  };
  for (const dev of lsblk.blockdevices) walk(dev, dev.tran);

  const disks = new Map();
  for (const [, uuid, mount] of fstab.matchAll(/^\s*(?:UUID=|\/dev\/disk\/by-uuid\/)(\S+)\s+(\S+)\s+ext4\s/gm)) {
    const dev = present.get(uuid);
    if (!dev || dev.usb) disks.set(uuid, { uuid, mount, mounted: Boolean(dev?.mount) });
  }
  for (const [uuid, dev] of present) {
    if (dev.usb && dev.mount && !disks.has(uuid)) disks.set(uuid, { uuid, mount: dev.mount, mounted: true });
  }
  return [...disks.values()];
}

async function kernelLog(...range) {
  // _TRANSPORT=kernel, bukan -k: -k hanya membaca boot terakhir, padahal server bisa reboot di tengah hari.
  const args = ["_TRANSPORT=kernel", ...range, "--no-pager", "-o", "short-unix", "--grep", PATTERN];
  const { stdout, stderr } = await execFileAsync("journalctl", args, {
    timeout: 30_000,
    maxBuffer: 32 << 20,
    env: { ...process.env, LC_ALL: "C" },
  }).catch((err) => {
    if (err.code === 1 && !err.killed) return err; // 1 = tidak ada baris yang cocok
    throw err;
  });
  if (/permission|not seeing messages|failed/i.test(stderr)) throw new Error(stderr.trim());
  return stdout;
}

// Log sebelum hari ini dibutuhkan untuk tahu disk mana yang terpasang di sdX mana, dan putus yang melewati tengah malam.
// Isinya tidak berubah, jadi cukup dibaca sekali per hari (±2 detik); log hari ini hanya puluhan milidetik.
let history = { midnight: 0, text: "" };

async function readOutages(midnight) {
  if (history.midnight !== midnight) history = { midnight, text: await kernelLog("--until", `@${midnight}`) };
  return parseUsbLog(`${history.text}\n${await kernelLog("--since", `@${midnight}`)}`);
}

async function collect() {
  const midnight = new Date().setHours(0, 0, 0, 0) / 1000;
  const [fstab, lsblk, outages] = await Promise.all([
    readFile("/etc/fstab", "utf8"),
    // NAME wajib ada: tanpanya lsblk tidak menyusun partisi di bawah disknya, padahal TRAN hanya ada di disk.
    execFileAsync("lsblk", ["-J", "-o", "NAME,UUID,FSTYPE,MOUNTPOINT,TRAN"], { timeout: 10_000 }).then((r) => JSON.parse(r.stdout)),
    readOutages(midnight).catch((err) => {
      console.warn("Log kernel tidak bisa dibaca:", err.message);
      return new Map();
    }),
  ]);
  // Disk tanpa jejak terpasang di log: riwayatnya tidak diketahui (null), jangan dilaporkan 0.
  return usbDisks(fstab, lsblk).map(({ uuid, ...disk }) => ({
    ...disk,
    ...(outages.has(uuid) ? eventsToday(outages.get(uuid), midnight) : { count: null, events: [] }),
  }));
}

let cache = { at: 0, promise: null };

export function usbDiskStatus() {
  if (!cache.promise || Date.now() - cache.at > CACHE_MS) {
    const promise = collect();
    cache = { at: Date.now(), promise };
    promise.catch(() => {
      if (cache.promise === promise) cache.promise = null;
    });
  }
  return cache.promise;
}
