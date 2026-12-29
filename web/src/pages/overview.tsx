import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Bot, Boxes, ChevronRight, Cpu, ExternalLink, Gauge, Globe, HardDrive, MemoryStick, Network, Plug, RotateCcw, Router, Wifi } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CleanupButton } from "@/components/cleanup";
import { ClientPager, usePaged } from "@/components/common";
import { Sparkline } from "@/components/sparkline";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, ApiError } from "@/lib/api";
import { useAsk } from "@/lib/dialogs";
import { fmtBytes, fmtClock, fmtDuration, fmtSpan, level } from "@/lib/format";
import { useStats } from "@/lib/stats";
import { cn } from "@/lib/utils";

const HISTORY = 40; // 40 sampel × 3 dtk ≈ 2 menit terakhir

type FreeUsage = {
  combo: string;
  usedToday: number;
  totalModels: number;
  percentToday: number;
  usedAll: number;
  percentAll: number;
  requestsToday: number;
  providers?: { id: string; label: string; state: FreeState; note?: string | null; totalModels: number; usedToday: number; requestsToday: number }[];
  models: { model: string; provider: string; today: number; total: number; tokens?: number; state: FreeState; note?: string | null }[];
};

type FreeState = "ok" | "limit" | "off" | "unknown";

type Addresses = {
  interfaces: { name: string; address: string; info: string }[];
  domains: { hostname: string; path: string; service: string; info: string }[];
  listeners: { address: string; port: number; process: string; info: string; scope: string }[];
  docker: { name: string; image: string; network: string; ip: string }[];
  lan: { ip: string; dev: string; mac: string; state: string; info: string }[];
};

type UsbDisk = {
  mount: string;
  mounted: boolean;
  /** null = log kernel tidak bisa dibaca */
  count: number | null;
  events: { start: string; end: string | null }[];
};

const toneText = { ok: "text-primary", warm: "text-warning", hot: "text-destructive" };

function Metric({
  className,
  icon: Icon,
  label,
  value,
  detail,
  percent,
  history,
  onClick,
}: {
  className?: string;
  icon: typeof Cpu;
  label: string;
  value: ReactNode;
  detail: ReactNode;
  percent?: number;
  history?: number[];
  onClick?: () => void;
}) {
  return (
    <Card
      className={cn("relative gap-3 overflow-hidden py-4", onClick && "cursor-pointer transition-colors hover:border-primary/40", className)}
      onClick={onClick}
      role={onClick ? "button" : undefined}
    >
      <CardContent className="flex flex-col gap-3 px-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Icon className="size-4" />
          {label}
          {onClick && <ChevronRight className="ml-auto size-4" />}
        </div>
        <div className="flex items-end justify-between gap-2">
          <span className="tabular text-2xl font-semibold tracking-tight">{value}</span>
          {history && <Sparkline values={history} className={cn("h-8 w-12 shrink sm:w-24", toneText[level(percent ?? 0)])} />}
        </div>
        {percent !== undefined && <Progress value={percent} />}
        <p className="truncate text-xs text-muted-foreground" title={typeof detail === "string" ? detail : undefined}>
          {detail}
        </p>
      </CardContent>
    </Card>
  );
}

function MetricSkeleton() {
  return (
    <Card className="py-4">
      <CardContent className="flex flex-col gap-3 px-4">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-7 w-24" />
        <Skeleton className="h-1.5 w-full" />
        <Skeleton className="h-3 w-32" />
      </CardContent>
    </Card>
  );
}

function FreeUsageDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (v: boolean) => void; data?: FreeUsage }) {
  const ST = {
    ok: ["Aktif", "success"],
    limit: ["Limit", "warning"],
    off: ["Nonaktif", "outline"],
    unknown: ["Tak terpantau", "outline"],
  } as const;
  // Semua model di pool memang free, jadi akhiran ":free" / "-free" dan prefix vendor cukup jadi keterangan kecil.
  const splitName = (model: string) => {
    const clean = model.replace(/(:free|-free)$/, "");
    const i = clean.lastIndexOf("/");
    return i < 0 ? { name: clean, vendor: null } : { name: clean.slice(i + 1), vendor: clean.slice(0, i) };
  };
  const groups = data?.providers ?? [...new Set(data?.models.map((m) => m.provider))].map((id) => ({ id, label: id, state: "ok" as FreeState, note: null }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Pemakaian model gratis Hermes</DialogTitle>
          <DialogDescription>
            {data
              ? `Combo "${data.combo}" · ${data.totalModels} model dari ${groups.length} provider. Hari ini ${data.usedToday} model terpakai (${data.percentToday.toFixed(0)}%), ${data.requestsToday} request. Sejak awal ${data.usedAll} model pernah dipakai.`
              : "Memuat…"}
          </DialogDescription>
        </DialogHeader>
        {!data ? (
          <p className="text-sm text-muted-foreground">Memuat…</p>
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map((g) => {
              const list = data.models.filter((m) => m.provider === g.id);
              return (
                <section key={g.id} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{g.label}</h3>
                    <Badge variant={ST[g.state][1]}>{ST[g.state][0]}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {list.filter((m) => m.today > 0).length}/{list.length} model hari ini · {list.reduce((n, m) => n + m.today, 0)} request
                    </span>
                  </div>
                  {g.note && <p className="rounded-md border border-dashed px-2.5 py-1.5 text-xs break-words text-muted-foreground">{g.note}</p>}
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Model</TableHead>
                        <TableHead className="text-right">Hari ini / Total</TableHead>
                        <TableHead className="w-28">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {list.length ? (
                        list.map((m) => {
                          const { name, vendor } = splitName(m.model);
                          // Status provider sudah tampil di judul grup; badge model hanya kalau berbeda.
                          const own = m.state !== g.state || m.note;
                          return (
                            <TableRow key={m.model}>
                              <TableCell className="max-w-64 break-all">
                                <div className="font-medium">{name}</div>
                                {vendor && <div className="text-xs text-muted-foreground">{vendor}</div>}
                              </TableCell>
                              <TableCell className={cn("tabular text-right", !m.total && "text-muted-foreground")}>
                                {m.today} / {m.total}
                                {!!m.tokens && <div className="text-xs text-muted-foreground">{m.tokens.toLocaleString("id-ID")} token</div>}
                              </TableCell>
                              <TableCell>
                                {own ? <Badge variant={ST[m.state][1]}>{ST[m.state][0]}</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                                {m.note && <div className="mt-1 max-w-40 truncate text-xs text-muted-foreground" title={m.note}>{m.note}</div>}
                              </TableCell>
                            </TableRow>
                          );
                        })
                      ) : (
                        <TableEmpty cols={3}>Tidak ada model</TableEmpty>
                      )}
                    </TableBody>
                  </Table>
                </section>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const ADDR_TABS = [
  { id: "domains", label: "Domain", icon: Globe },
  { id: "interfaces", label: "IP Server", icon: Wifi },
  { id: "listeners", label: "Port", icon: Plug },
  { id: "docker", label: "Docker", icon: Boxes },
  { id: "lan", label: "Perangkat LAN", icon: Router },
] as const;

function scopeVariant(scope: string) {
  if (scope.startsWith("Lokal")) return "outline" as const;
  if (scope === "Docker") return "secondary" as const;
  return "warning" as const; // terbuka ke LAN
}

function AddressesCard() {
  const [sub, setSub] = useState<(typeof ADDR_TABS)[number]["id"]>("domains");
  const { data, error, isPending } = useQuery({ queryKey: ["addresses"], queryFn: () => api<Addresses>("/api/addresses"), refetchInterval: 60000 });
  const p = usePaged<unknown>(data ? data[sub] : [], sub);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Network className="size-4 text-muted-foreground" /> Alamat IP &amp; Domain
          </CardTitle>
          <CardDescription className="mt-1.5">Dikumpulkan langsung dari server: Cloudflare Tunnel, antarmuka, port, Docker, dan tabel ARP.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {ADDR_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSub(id)}
              className={cn(
                "flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors",
                sub === id ? "border-primary/40 bg-primary/10 text-foreground" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
              {data && <span className="tabular rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{data[id].length}</span>}
            </button>
          ))}
        </div>

        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {isPending && <Skeleton className="h-40 w-full" />}

        {data && sub === "domains" && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {(p.rows as Addresses["domains"]).map((d) => (
              <a
                key={d.hostname + d.path}
                href={`https://${d.hostname}${d.path}`}
                target="_blank"
                rel="noopener"
                className="group flex min-w-0 flex-col gap-2 rounded-lg border bg-background/40 p-4 transition-colors hover:border-primary/40 hover:bg-accent/40"
              >
                <div className="flex items-center gap-2">
                  <Globe className="size-4 shrink-0 text-primary" />
                  <span className="truncate font-medium">
                    {d.hostname}
                    {d.path}
                  </span>
                  <ExternalLink className="ml-auto size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </div>
                <p className="text-sm text-muted-foreground">{d.info || "—"}</p>
                <code className="mt-auto w-fit rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{d.service}</code>
              </a>
            ))}
            {!data.domains.length && <p className="text-sm text-muted-foreground">Tidak ada data</p>}
          </div>
        )}

        {data && sub === "interfaces" && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Antarmuka</TableHead>
                <TableHead>IP</TableHead>
                <TableHead>Keterangan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(p.rows as Addresses["interfaces"]).map((r) => (
                <TableRow key={r.name + r.address}>
                  <TableCell className="font-mono text-xs">{r.name}</TableCell>
                  <TableCell className="font-mono font-medium">{r.address}</TableCell>
                  <TableCell className="text-muted-foreground">{r.info}</TableCell>
                </TableRow>
              ))}
              {!data.interfaces.length && <TableEmpty cols={3}>Tidak ada data</TableEmpty>}
            </TableBody>
          </Table>
        )}

        {data && sub === "listeners" && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Alamat</TableHead>
                <TableHead>Jangkauan</TableHead>
                <TableHead>Keterangan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(p.rows as Addresses["listeners"]).map((r) => (
                <TableRow key={`${r.address}:${r.port}`}>
                  <TableCell className="font-mono text-xs whitespace-nowrap">
                    {r.address.includes(":") ? `[${r.address}]` : r.address}:<span className="font-semibold text-foreground">{r.port}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={scopeVariant(r.scope)}>{r.scope}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{r.info}</TableCell>
                </TableRow>
              ))}
              {!data.listeners.length && <TableEmpty cols={3}>Tidak ada data</TableEmpty>}
            </TableBody>
          </Table>
        )}

        {data && sub === "docker" && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Container</TableHead>
                <TableHead>IP</TableHead>
                <TableHead>Image</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(p.rows as Addresses["docker"]).map((r) => (
                <TableRow key={r.name}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell className="font-mono text-xs">{r.ip}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{r.image}</TableCell>
                </TableRow>
              ))}
              {!data.docker.length && <TableEmpty cols={3}>Tidak ada data</TableEmpty>}
            </TableBody>
          </Table>
        )}

        {data && sub === "lan" && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP</TableHead>
                <TableHead>MAC</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Keterangan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(p.rows as Addresses["lan"]).map((r) => (
                <TableRow key={r.ip}>
                  <TableCell className="font-mono font-medium">{r.ip}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{r.mac}</TableCell>
                  <TableCell>
                    <Badge variant={r.state === "REACHABLE" ? "success" : "outline"}>{r.state}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{r.info}</TableCell>
                </TableRow>
              ))}
              {!data.lan.length && <TableEmpty cols={4}>Tidak ada data</TableEmpty>}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <ClientPager p={p} unit="baris" />
    </Card>
  );
}

function RestartButton() {
  const ask = useAsk();
  const [busy, setBusy] = useState(false);

  async function restart() {
    const yes = await ask({
      title: "Restart service dashboard?",
      description:
        "Service akan berhenti beberapa detik lalu hidup lagi. Terminal web yang terbuka ikut tertutup dan sesi login berakhir (harus masuk lagi). Sesi Remote Claude tetap jalan.",
      confirmLabel: "Restart",
      destructive: true,
    });
    if (!yes) return;
    setBusy(true);
    try {
      await api("/api/service/restart", { method: "POST" });
      toast.success("Service direstart, tunggu beberapa detik…");
    } catch (e) {
      // Koneksi terputus di tengah restart itu sendiri bukan kegagalan; selain itu berhenti di sini.
      if ((e as ApiError).status !== 0) {
        toast.error((e as Error).message);
        setBusy(false);
        return;
      }
    }
    // Sesi disimpan di memori, jadi begitu service hidup lagi cookie lama sudah tak berlaku: 401 dari /api/session
    // adalah tandanya restart sukses (handler sesi di App otomatis membuka layar masuk). Status 0 = server masih
    // mati, terus tunggu; 200 berarti server lama belum tersentuh, tetap tunggu sampai batas waktu.
    const t0 = Date.now();
    for (let i = 0; i < 30 && Date.now() - t0 < 30000; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        await api("/api/session");
      } catch (e) {
        if ((e as ApiError).status !== 0) {
          setBusy(false);
          return;
        }
      }
    }
    toast.error("Service tidak jalan direstart, coba lagi");
    setBusy(false);
  }

  return (
    <Button variant="outline-destructive" size="sm" disabled={busy} onClick={restart}>
      <RotateCcw className={cn(busy && "animate-spin")} /> {busy ? "Restarting…" : "Restart service"}
    </Button>
  );
}

function SwapButton() {
  const ask = useAsk();
  const [busy, setBusy] = useState(false);

  async function clear() {
    const yes = await ask({
      title: "Kosongkan swap?",
      description:
        "Isi swap dipindah kembali ke RAM (swapoff lalu swapon). Hanya jalan bila RAM tersedia cukup + cadangan 1 GB; bisa makan waktu 1–2 menit dan server sedikit sibuk selama itu.",
      confirmLabel: "Kosongkan",
    });
    if (!yes) return;
    setBusy(true);
    try {
      const d = await api<{ message: string }>("/api/swap/clear", { method: "POST" });
      toast.success(d.message);
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={clear}>
      <HardDrive className={cn(busy && "animate-pulse")} /> {busy ? "Mengosongkan…" : "Kosongkan swap"}
    </Button>
  );
}

/** Jam saja untuk hari ini; dengan tanggal bila putusnya sebelum tengah malam. */
function clockToday(iso: string) {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString("id-ID") : fmtClock(iso);
}

function UsbOutages({ disk }: { disk: UsbDisk }) {
  if (disk.count === null) return <p className="text-xs text-warning">Riwayat putus USB hari ini tidak bisa dibaca</p>;
  const down = disk.events.some((e) => !e.end);
  return (
    <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <span>{disk.count ? `USB putus ${disk.count} kali hari ini` : disk.events.length ? "USB putus sebelum tengah malam" : "Hari ini tidak ada putus USB"}</span>
        {down ? <Badge variant="destructive">Masih terputus</Badge> : !disk.mounted && <Badge variant="warning">Tidak terpasang</Badge>}
      </div>
      {!!disk.events.length && (
        <ul className="tabular divide-y rounded-lg border bg-background/40 px-3">
          {[...disk.events].reverse().map((e) => (
            <li key={e.start} className="flex flex-wrap justify-between gap-x-3 py-1.5">
              <span>
                Putus {clockToday(e.start)} · {e.end ? `terpasang ${clockToday(e.end)}` : <span className="font-medium text-destructive">masih terputus</span>}
              </span>
              <span className="font-medium text-foreground">{fmtSpan(e.start, e.end ?? new Date().toISOString())}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Overview() {
  const { data: s, error } = useStats();
  const free = useQuery({ queryKey: ["free-usage"], queryFn: () => api<FreeUsage>("/api/free-usage"), refetchInterval: 30000 });
  const usb = useQuery({ queryKey: ["disk-usb"], queryFn: () => api<{ disks: UsbDisk[] }>("/api/disk-usb"), refetchInterval: 30000 });
  const usbOf = (mount: string) => usb.data?.disks.find((u) => u.mount === mount);
  const [freeOpen, setFreeOpen] = useState(false);
  const [showVeth, setShowVeth] = useState(false);
  const vethCount = s?.network.filter((n) => n.name.startsWith("veth")).length ?? 0;
  const [hist, setHist] = useState<{ cpu: number[]; ram: number[]; net: Record<string, number[]> }>({ cpu: [], ram: [], net: {} });

  // Riwayat singkat untuk sparkline, dikumpulkan di browser dari polling /api/stats.
  useEffect(() => {
    if (!s) return;
    setHist((h) => {
      const net: Record<string, number[]> = {};
      for (const n of s.network) net[n.name] = [...(h.net[n.name] || []), n.rx_bps + n.tx_bps].slice(-HISTORY);
      return { cpu: [...h.cpu, s.cpu.percent].slice(-HISTORY), ram: [...h.ram, s.memory.percent].slice(-HISTORY), net };
    });
  }, [s?.time]); // eslint-disable-line react-hooks/exhaustive-deps

  const swapPct = s?.memory.swap_total ? (s.memory.swap_used / s.memory.swap_total) * 100 : 0;
  const loadPct = s ? (s.load.one / Math.max(1, s.cpu.cores)) * 100 : 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{s ? `${s.hostname} · hidup ${fmtDuration(s.uptime_sec)}` : "Memuat…"}</p>
        <div className="flex flex-wrap items-center gap-2">
          <RestartButton />
          <CleanupButton />
          <SwapButton />
        </div>
      </div>
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error.message}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {!s ? (
          Array.from({ length: 5 }, (_, i) => <MetricSkeleton key={i} />)
        ) : (
          <>
            <Metric icon={Cpu} label="CPU" value={`${s.cpu.percent.toFixed(1)}%`} percent={s.cpu.percent} history={hist.cpu} detail={`${s.cpu.model} (${s.cpu.cores} core)`} />
            <Metric
              icon={MemoryStick}
              label="RAM"
              value={`${s.memory.percent.toFixed(1)}%`}
              percent={s.memory.percent}
              history={hist.ram}
              detail={`${fmtBytes(s.memory.used)} / ${fmtBytes(s.memory.total)}`}
            />
            <Metric
              icon={HardDrive}
              label="Swap"
              value={s.memory.swap_total ? `${swapPct.toFixed(1)}%` : "Tidak ada"}
              percent={s.memory.swap_total ? swapPct : undefined}
              detail={s.memory.swap_total ? `${fmtBytes(s.memory.swap_used)} / ${fmtBytes(s.memory.swap_total)}` : "Swap tidak aktif"}
            />
            <Metric
              icon={Gauge}
              label="Load"
              value={s.load.one.toFixed(2)}
              percent={loadPct}
              detail={`${s.load.one.toFixed(2)} · ${s.load.five.toFixed(2)} · ${s.load.fifteen.toFixed(2)} · hidup ${fmtDuration(s.uptime_sec)}`}
            />
            <Metric
              className="col-span-2 md:col-span-1"
              icon={Bot}
              label="Model gratis"
              value={free.data ? `${free.data.percentToday.toFixed(0)}%` : "—"}
              percent={free.data?.percentToday ?? 0}
              detail={free.data ? `${free.data.usedToday} / ${free.data.totalModels} model hari ini · ${free.data.requestsToday} request` : free.error ? "Gagal memuat" : "Memuat…"}
              onClick={() => {
                setFreeOpen(true);
                free.refetch();
              }}
            />
          </>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HardDrive className="size-4 text-muted-foreground" /> Penyimpanan
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {!s && <Skeleton className="h-24 w-full" />}
            {s?.disks.map((d) => (
              <div key={d.mount} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-mono text-xs font-medium" title={d.source}>
                    {d.mount}
                  </span>
                  <span className="tabular shrink-0 text-xs text-muted-foreground">
                    {fmtBytes(d.used)} / {fmtBytes(d.size)} · <span className={cn("font-medium", toneText[level(d.percent)])}>{d.percent}%</span>
                  </span>
                </div>
                <Progress value={d.percent} />
                <p className="text-xs text-muted-foreground">{fmtBytes(d.avail)} kosong</p>
                {usbOf(d.mount) && <UsbOutages disk={usbOf(d.mount)!} />}
              </div>
            ))}
            {/* Disk yang sedang putus bisa hilang dari df, tapi tetap harus terlihat. */}
            {s &&
              usb.data?.disks
                .filter((u) => !s.disks.some((d) => d.mount === u.mount))
                .map((u) => (
                  <div key={u.mount} className="flex flex-col gap-1.5">
                    <span className="truncate font-mono text-xs font-medium">{u.mount}</span>
                    <UsbOutages disk={u} />
                  </div>
                ))}
            {usb.error && <p className="text-xs text-warning">Riwayat putus disk USB tidak bisa dibaca: {usb.error.message}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wifi className="size-4 text-muted-foreground" /> Jaringan
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {!s && <Skeleton className="h-24 w-full" />}
            {s && !s.network.length && <p className="text-sm text-muted-foreground">Tidak ada antarmuka</p>}
            {s?.network
              .filter((n) => showVeth || !n.name.startsWith("veth"))
              .map((n) => (
                <div key={n.name} className="flex items-center gap-3 rounded-lg border bg-background/40 px-3 py-2.5 sm:px-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs font-medium">{n.name}</p>
                    <div className="tabular mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm whitespace-nowrap">
                      <span className="flex items-center gap-1">
                        <ArrowDown className="size-3.5 text-success" />
                        {fmtBytes(n.rx_bps)}/dtk
                      </span>
                      <span className="flex items-center gap-1">
                        <ArrowUp className="size-3.5 text-primary" />
                        {fmtBytes(n.tx_bps)}/dtk
                      </span>
                    </div>
                  </div>
                  <Sparkline values={hist.net[n.name] || []} max={1} className="h-8 w-16 shrink-0 text-primary sm:w-28" />
                </div>
              ))}
            {!!vethCount && (
              <Button variant="ghost" size="sm" className="h-auto self-start py-1.5 text-left whitespace-normal text-muted-foreground" onClick={() => setShowVeth((v) => !v)}>
                {showVeth ? "Sembunyikan" : "Tampilkan"} {vethCount} antarmuka virtual Docker (veth)
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      <AddressesCard />
      <FreeUsageDialog open={freeOpen} onOpenChange={setFreeOpen} data={free.data} />
    </div>
  );
}
