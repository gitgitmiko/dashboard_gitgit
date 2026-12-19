import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ErrorNote, LogView } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, BASE, postJson } from "@/lib/api";

export type GpcJob = {
  id: string;
  action: string;
  label: string;
  dry: boolean;
  readOnly: boolean;
  status: "queued" | "running" | "done" | "failed";
  at: string;
  finishedAt?: string;
  exit?: number;
  lines: string[];
};

const tone = (l: string) => (/✗|error|gagal|failed|gpc-cli:|Sesi habis/i.test(l) ? "err" : /✓|would|nothing|done/i.test(l) ? "ok" : "");
const STATUS: Record<GpcJob["status"], [string, "secondary" | "warning" | "success" | "destructive"]> = {
  queued: ["Antre", "secondary"],
  running: ["Berjalan", "warning"],
  done: ["Selesai", "success"],
  failed: ["Gagal", "destructive"],
};

export function JobBadge({ status }: { status: GpcJob["status"] }) {
  const [label, variant] = STATUS[status];
  return <Badge variant={variant}>{label}</Badge>;
}

/**
 * Tombol satu aksi gpc-cli. Aksi yang mengubah sesuatu selalu: pratinjau (--dry-run) → konfirmasi → jalankan.
 * Aksi read-only (cek, inspeksi) langsung dijalankan. Output tampil langsung dari /api/gpc/jobs/:id.
 */
export function GpcAction({
  action,
  params = {},
  children,
  title,
  description,
  readOnly = false,
  disabled,
  variant = "outline",
}: {
  action: string;
  params?: Record<string, string>;
  children: ReactNode;
  title: string;
  description?: ReactNode;
  readOnly?: boolean;
  disabled?: boolean;
  variant?: "outline" | "secondary" | "outline-destructive";
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"preview" | "real">("preview");
  const [err, setErr] = useState("");

  const job = useQuery({
    queryKey: ["gpc-job", jobId],
    queryFn: () => api<{ job: GpcJob }>(`/api/gpc/jobs/${jobId}`).then((r) => r.job),
    enabled: !!jobId && open,
    refetchInterval: (q) => (q.state.data && ["done", "failed"].includes(q.state.data.status) ? false : 1500),
  });
  const j = job.data;
  const finished = !!j && ["done", "failed"].includes(j.status);

  async function start(dry: boolean) {
    setErr("");
    try {
      const r = await postJson<{ job: GpcJob }>("/api/gpc/action", { action, params, dry });
      setJobId(r.job.id);
      setPhase(dry ? "preview" : "real");
      qc.invalidateQueries({ queryKey: ["gpc"] });
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  function openDialog() {
    setOpen(true);
    setJobId(null);
    start(!readOnly);
  }

  function close() {
    setOpen(false);
    // a real action re-reads its service when done: show it
    if (phase === "real") qc.invalidateQueries({ queryKey: ["gpc"] });
  }

  return (
    <>
      <Button size="xs" variant={variant} disabled={disabled} onClick={openDialog}>
        {children}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription asChild>
              <div>
                {description}
                {!readOnly && (
                  <p className="mt-1.5 text-xs">
                    {phase === "preview" ? "Langkah 1: pratinjau (--dry-run), belum ada yang diubah." : "Langkah 2: dijalankan sungguhan."}
                  </p>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          <ErrorNote>{err || job.error?.message}</ErrorNote>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {j && <JobBadge status={j.status} />}
            {j?.status === "queued" && "Menunggu perintah gpc-cli lain selesai (satu Chrome profile)…"}
            {j?.status === "running" && "Berjalan, biasanya 10 detik sampai beberapa menit…"}
          </div>
          <LogView lines={j?.lines || []} tone={tone} empty={jobId ? "Menunggu output…" : "Memulai…"} className="max-h-[45vh] min-h-32" />
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Tutup
            </Button>
            {!readOnly && phase === "preview" && (
              <Button variant="destructive" disabled={!finished || j?.status !== "done"} onClick={() => start(false)}>
                Jalankan sungguhan
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Riwayat aksi dashboard (10 terakhir sejak service hidup) untuk satu awalan aksi, mis. "play." */
export function JobList({ jobs, prefix }: { jobs: (Omit<GpcJob, "lines"> & { last: string })[]; prefix: string }) {
  const mine = jobs.filter((j) => j.action.startsWith(prefix));
  if (!mine.length) return null;
  return (
    <div className="mt-3 border-t px-2 pt-3">
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">Aksi terakhir dari dashboard</p>
      {mine.map((j) => (
        <div key={j.id} className="flex flex-wrap items-center gap-1.5 py-0.5 text-xs">
          <JobBadge status={j.status} />
          <span className="font-medium">{j.label}</span>
          {j.dry && <Badge variant="outline">pratinjau</Badge>}
          <span className="truncate text-muted-foreground">{j.last}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Login ulang Google atau Facebook: Chrome di layar virtual server, tampil di sini lewat noVNC. Anda yang mengetik
 * password dan 2FA; "Selesai" menutup Chrome, lalu gpc-cli memeriksa sesinya.
 */
export function GpcLogin({ site, children, variant = "outline" }: { site: "google" | "facebook"; children: ReactNode; variant?: "outline" | "secondary" | "outline-destructive" }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const job = useQuery({
    queryKey: ["gpc-job", jobId],
    queryFn: () => api<{ job: GpcJob & { vnc: { password: string } | null } }>(`/api/gpc/jobs/${jobId}`).then((r) => r.job),
    enabled: !!jobId && open,
    refetchInterval: (q) => (q.state.data && ["done", "failed"].includes(q.state.data.status) ? false : 1500),
  });
  const j = job.data;
  const finished = !!j && ["done", "failed"].includes(j.status);
  const base = BASE.replace(/^\//, "");
  const src = j?.vnc ? `${BASE}/novnc/vnc_lite.html?path=${encodeURIComponent(`${base}/ws/vnc`)}&password=${j.vnc.password}&scale=true&autoconnect=true` : null;

  async function start() {
    setOpen(true);
    setErr("");
    setJobId(null);
    try {
      const r = await postJson<{ job: GpcJob }>("/api/gpc/action", { action: `login.${site}`, params: {} });
      setJobId(r.job.id);
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function finish() {
    try {
      await postJson("/api/gpc/login/finish", { id: jobId });
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  function close() {
    setOpen(false);
    qc.invalidateQueries({ queryKey: ["gpc"] });
  }

  return (
    <>
      <Button size="xs" variant={variant} onClick={start}>
        {children}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && (j?.vnc ? undefined : close())}>
        <DialogContent className="max-w-[min(96vw,1340px)]">
          <DialogHeader>
            <DialogTitle>Login ulang {site === "google" ? "Google" : "Facebook"}</DialogTitle>
            <DialogDescription>
              Ketik email, password dan 2FA sendiri di jendela di bawah sampai halaman {site === "google" ? "Play Console" : "My Apps"} terbuka, lalu tekan
              Selesai. Sesi disimpan di Chrome profile gpc-cli di server.
            </DialogDescription>
          </DialogHeader>
          <ErrorNote>{err || job.error?.message}</ErrorNote>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {j && <JobBadge status={j.status} />}
            {j?.status === "queued" && "Menunggu perintah gpc-cli lain selesai…"}
            {j?.status === "running" && !src && "Menyiapkan browser…"}
            {finished && (j?.status === "done" ? "Sesi tersimpan, data layanan dibaca ulang." : "Login belum berhasil, lihat output.")}
          </div>
          {src && !finished && <iframe src={src} title="Browser login" className="h-[62vh] w-full rounded-md border bg-black" />}
          {(finished || !src) && <LogView lines={j?.lines || []} tone={tone} empty="Menunggu output…" className="max-h-[40vh] min-h-24" />}
          <DialogFooter>
            {j?.vnc && !finished ? (
              <Button variant="default" onClick={finish}>
                Selesai, saya sudah login
              </Button>
            ) : (
              <Button variant="outline" onClick={close}>
                Tutup
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
