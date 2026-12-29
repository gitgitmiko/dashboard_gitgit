import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsToday, parseUsbLog, usbDisks } from "./disk-usb.js";

const DATA = "9bac7e67-1b09-4dc3-b478-4562340ea323";
const CCTV = "b4c489d1-2880-4682-87a8-fe8191b58d22";
const log = (...rows) => rows.map(([at, msg]) => `${at}.000000 server kernel: ${msg}`).join("\n");
const mounted = (at, name, uuid) => [at, `EXT4-fs (${name}): mounted filesystem ${uuid} r/w with ordered data mode. Quota mode: none.`];
const unmounted = (at, name, uuid) => [at, `EXT4-fs (${name}): unmounting filesystem ${uuid}.`];
const attached = (at, disk) => [at, `sd 2:0:0:0: [${disk}] Attached SCSI disk`];
const unplugged = (at, disk) => [
  [at, "usb 4-2: USB disconnect, device number 41"],
  [at, `EXT4-fs (${disk}1): shut down requested (2)`],
  [at, `sd 0:0:0:0: [${disk}] Synchronizing SCSI cache`],
];
const start = [mounted(10, "sdb1", CCTV), mounted(11, "sda1", DATA)];

test("putus lalu sambung dengan nama sdX yang berganti; unmount mount lama bukan putus baru", () => {
  const out = parseUsbLog(
    log(
      ...start,
      ...unplugged(100, "sda"),
      attached(102, "sdc"),
      mounted(150, "sdc1", DATA),
      unmounted(151, "sda1", DATA),
      ...unplugged(200, "sdc"),
      attached(202, "sda"),
      mounted(230, "sda1", DATA),
      unmounted(260, "sdc1", DATA),
    ),
  );
  assert.deepEqual(out.get(DATA), [
    { start: 100, end: 150 },
    { start: 200, end: 230 },
  ]);
  assert.deepEqual(out.get(CCTV), []);
});

test("masih putus: tersambung lagi tapi belum terpasang belum dianggap pulih", () => {
  const out = parseUsbLog(log(...start, ...unplugged(100, "sda"), attached(102, "sdc"), ...unplugged(110, "sdc")));
  assert.deepEqual(out.get(DATA), [{ start: 100, end: null }]);
});

test("perangkat bukan disk, flashdisk lain, dan server dimatikan tidak dihitung", () => {
  const out = parseUsbLog(
    log(
      ...start,
      [50, "usb 1-3: USB disconnect, device number 5"],
      [90, "sd 0:0:0:0: [sda] Synchronizing SCSI cache"], // server dimatikan
      attached(120, "sda"), // setelah boot, sda milik flashdisk
      mounted(121, "sdc1", DATA),
      ...unplugged(130, "sda"),
    ),
  );
  assert.deepEqual([...out.values()], [[], []]);
});

test("dua disk putus bersamaan masing-masing tercatat", () => {
  const out = parseUsbLog(log(...start, ...unplugged(100, "sda"), ...unplugged(100, "sdb"), mounted(130, "sdd1", CCTV)));
  assert.deepEqual(out.get(DATA), [{ start: 100, end: null }]);
  assert.deepEqual(out.get(CCTV), [{ start: 100, end: 130 }]);
});

test("lintas tengah malam: tampil hari ini tapi tidak dihitung sebagai putus hari ini", () => {
  const events = [
    { start: 100, end: 150 },
    { start: 990, end: 1020 },
    { start: 1100, end: null },
  ];
  assert.deepEqual(eventsToday(events, 1000), {
    count: 1,
    events: [
      { start: "1970-01-01T00:16:30.000Z", end: "1970-01-01T00:17:00.000Z" },
      { start: "1970-01-01T00:18:20.000Z", end: null },
    ],
  });
});

test("disk fstab yang sedang putus tetap terdaftar, disk internal tidak", () => {
  const fstab = `# komentar
/dev/disk/by-uuid/boot-uuid /boot ext4 defaults 0 1
UUID=${CCTV} /mnt/cctv ext4 defaults,nofail 0 2
UUID=${DATA} /mnt/data ext4 defaults,nofail 0 2
`;
  const lsblk = {
    blockdevices: [
      { uuid: null, fstype: null, mountpoint: null, tran: "usb", children: [{ uuid: CCTV, fstype: "ext4", mountpoint: "/mnt/cctv", tran: null }] },
      { uuid: null, fstype: null, mountpoint: null, tran: "nvme", children: [{ uuid: "boot-uuid", fstype: "ext4", mountpoint: "/boot", tran: "nvme" }] },
    ],
  };
  assert.deepEqual(usbDisks(fstab, lsblk), [
    { uuid: CCTV, mount: "/mnt/cctv", mounted: true },
    { uuid: DATA, mount: "/mnt/data", mounted: false },
  ]);
});
