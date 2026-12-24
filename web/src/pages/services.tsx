import { useQuery } from "@tanstack/react-query";
import { History, Play, RotateCw, ScrollText, Square } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote, RefreshButton, StatCard } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { useAsk } from "@/lib/dialogs";
import { fmtBytes, fmtShort } from "@/lib/format";

// Tab Layanan: semua aplikasi yang jalan terus di server, di Docker maupun systemd, dengan aksi dan log. Server: services.js

type Kind = "docker" | "systemd";
type App = {
  kind: Kind;
  name: string;
  description: string;
  repo: string | null;
  state: string;
  health: string | null;
  since: string | null;
  restarts: number;
  autostart: string;
  image: string | null;
  version: string | null;
  ports: string[];
  mem: number | null;
  cpu: number | null;
  managed: boolean;
  versions: { tag: string; created: string }[];
  fallback?: string;
};
type Action = "restart" | "stop" | "start" | "rollback";

const SELF = "dashboard-gitgit";
const STATE: Record<string, [string, "success" | "destructive" | "warning" | "outline"]> = {
  running: ["Jalan", "success"],
  restarting: ["Restart terus", "destructive"],
  failed: ["Gagal", "destructive"],
  dead: ["Mati (error)", "destructive"],
  exited: ["Berhenti", "outline"],
  stopped: ["Berhenti", "outline"],
  paused: ["Dijeda", "warning"],
  created: ["Dibuat", "outline"],
};
const wantsRun = (a: App) => (a.kind === "docker" ? a.autostart !== "no" : a.autostart === "enabled");
const problem = (a: App) => a.health === "unhealthy" || ["failed", "dead", "restarting"].includes(a.state) || (a.state !== "running" && wantsRun(a));

function LogsDialog({ app, onClose }: { app: App | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["service-logs", app?.kind, app?.name],
    queryFn: () => api<{ lines: string[] }>(`/api/services/logs?kind=${app!.kind}&name=${encodeURIComponent(app!.name)}`),
    enabled: !!app,
  });
  return (
    <Dialog open={!!app} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Log {app?.name}</DialogTitle>
          <DialogDescription>
            300 baris terakhir ({app?.kind === "docker" ? `docker logs ${app?.name}` : `journalctl --user -u ${app?.name}`}). Terbaru di bawah.
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end">
          <RefreshButton onClick={() => q.refetch()} busy={q.isFetching} />
        </div>
        {q.error && <ErrorNote>{q.error.message}</ErrorNote>}
        <pre className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
          {q.data ? q.data.lines.join("\n") || "(log kosong)" : "Memuat…"}
        </pre>
      </DialogContent>
    </Dialog>
  );
}

function RollbackDialog({ app, busy, onPick, onClose }: { app: App | null; busy: boolean; onPick: (tag: string) => void; onClose: () => void }) {
  return (
    <Dialog open={!!app} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Rollback {app?.name}</DialogTitle>
          <DialogDescription>
            Pilih versi (commit) yang dijalankan. Image versi itu dipakai lagi tanpa build ulang. Merge berikutnya ke main akan men-deploy versi terbaru
            seperti biasa.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col divide-y rounded-lg border">
          {app?.versions.map((v, i) => (
            <li key={v.tag} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <span className="font-mono text-sm">{v.tag}</span>
                {i === 0 && <span className="ml-2 text-xs text-muted-foreground">terbaru</span>}
                <p className="text-xs text-muted-foreground">dibangun {fmtShort(v.created)}</p>
              </div>
              {v.tag === app.version ? (
                <Badge variant="success">Sedang dipakai</Badge>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onPick(v.tag)}>
                  Pakai versi ini
                </Button>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function Services({ active }: { active: boolean }) {
  const q = useQuery({ queryKey: ["services"], queryFn: () => api<{ apps: App[] }>("/api/services"), refetchInterval: active ? 30000 : false, enabled: active });
  const ask = useAsk();
  const [show, setShow] = useState<"all" | Kind | "bad">("all");
  const [logs, setLogs] = useState<App | null>(null);
  const [rollback, setRollback] = useState<App | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const apps = q.data?.apps ?? [];
  const shown = apps.filter((a) => show === "all" || (show === "bad" ? problem(a) : a.kind === show));
  const docker = apps.filter((a) => a.kind === "docker");
  const bad = apps.filter(problem);

  async function act(a: App, action: Action, tag?: string) {
    const label = { restart: "Restart", stop: "Stop", start: "Start", rollback: "Rollback" }[action];
    if (action !== "rollback") {
      const ok = await ask({
        title: `${label} ${a.name}?`,
        description:
          action === "stop"
            ? `${a.name} berhenti sampai di-start lagi${wantsRun(a) ? " (atau server reboot: autostart tetap aktif)" : ""}.`
            : a.name === SELF
              ? "Dashboard akan terputus beberapa detik lalu tersambung lagi."
              : `${a.name} berhenti sebentar lalu jalan lagi.`,
        confirmLabel: label,
        destructive: action === "stop",
      });
      if (!ok) return;
    }
    setBusy(`${a.kind}/${a.name}`);
    try {
      const r = await api<{ message: string }>("/api/services/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: a.kind, name: a.name, action, tag }),
      });
      toast.success(r.message);
      setRollback(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
      q.refetch();
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <ErrorNote>{q.error?.message}</ErrorNote>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard loading={!q.data} label="Aplikasi" value={apps.length} detail={`${apps.filter((a) => a.state === "running").length} sedang jalan`} />
        <StatCard loading={!q.data} label="Di Docker" value={docker.length} detail={`${docker.filter((a) => a.managed).length} bisa rollback`} />
        <StatCard loading={!q.data} label="Di systemd" value={apps.length - docker.length} detail="belum container" />
        <StatCard
          loading={!q.data}
          label="Bermasalah"
          value={<span className={bad.length ? "text-destructive" : undefined}>{bad.length}</span>}
          detail={bad.length ? bad.map((a) => a.name).join(", ") : "semua sesuai harapan"}
        />
      </div>

      <Card className="gap-3">
        <CardHeader>
          <div>
            <CardTitle>Layanan</CardTitle>
            <CardDescription className="mt-1.5">
              Semua aplikasi yang jalan terus di server: container Docker dan service systemd. Rollback tersedia untuk container yang dibangun deploy
              otomatis (image bertag commit, 5 versi terakhir disimpan).
            </CardDescription>
          </div>
          <CardAction>
            <RefreshButton onClick={() => q.refetch()} busy={q.isFetching} />
          </CardAction>
        </CardHeader>
        <CardContent>
          <NativeSelect value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="w-48">
            <option value="all">Semua ({apps.length})</option>
            <option value="docker">Docker ({docker.length})</option>
            <option value="systemd">systemd ({apps.length - docker.length})</option>
            <option value="bad">Bermasalah ({bad.length})</option>
          </NativeSelect>
        </CardContent>
        <CardContent className="px-2 sm:px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Aplikasi</TableHead>
                <TableHead className="hidden sm:table-cell">Status</TableHead>
                <TableHead className="hidden lg:table-cell">Versi</TableHead>
                <TableHead className="hidden md:table-cell">Memori</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!q.data && <TableEmpty cols={5}>Memuat…</TableEmpty>}
              {q.data && !shown.length && <TableEmpty cols={5}>Tidak ada.</TableEmpty>}
              {shown.map((a) => {
                const [label, variant] = STATE[a.state] ?? [a.state, "outline"];
                const key = `${a.kind}/${a.name}`;
                const running = a.state === "running";
                return (
                  <TableRow key={key} className={problem(a) ? "bg-destructive/5" : undefined}>
                    <TableCell className="max-w-48 align-top sm:max-w-72">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{a.name}</span>
                        <Badge variant={a.kind === "docker" ? "secondary" : "outline"}>{a.kind === "docker" ? "Docker" : "systemd"}</Badge>
                      </div>
                      <p className="truncate text-xs text-muted-foreground" title={a.description}>
                        {[a.repo && `repo ${a.repo}`, a.description].filter(Boolean).join(" · ")}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1 sm:hidden">
                        <Badge variant={variant}>{label}</Badge>
                        {a.health && a.health !== "healthy" && <Badge variant="destructive">{a.health}</Badge>}
                        {a.version && <span className="font-mono text-xs text-muted-foreground">{a.version}</span>}
                      </div>
                      {a.fallback && <p className="text-xs text-muted-foreground">cadangan: {a.fallback}</p>}
                      {!!a.ports.length && <p className="truncate text-xs text-muted-foreground">{a.ports.join(", ")}</p>}
                    </TableCell>
                    <TableCell className="hidden align-top sm:table-cell">
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={variant}>{label}</Badge>
                        {a.health && <Badge variant={a.health === "healthy" ? "success" : a.health === "unhealthy" ? "destructive" : "outline"}>{a.health}</Badge>}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {a.since ? `${running ? "sejak" : "berhenti"} ${fmtShort(a.since)}` : ""}
                        {a.restarts ? ` · ${a.restarts}× restart otomatis` : ""}
                      </p>
                      {!wantsRun(a) && <p className="text-xs text-muted-foreground">autostart mati</p>}
                    </TableCell>
                    <TableCell className="hidden align-top lg:table-cell">
                      <span className="font-mono text-xs">{a.version || "—"}</span>
                      {a.managed && a.versions[0] && a.version !== a.versions[0].tag && <Badge variant="warning" className="ml-1.5">rollback</Badge>}
                      {a.image && a.kind === "docker" && <p className="max-w-56 truncate text-xs text-muted-foreground">{a.image}</p>}
                    </TableCell>
                    <TableCell className="tabular hidden align-top text-sm md:table-cell">
                      {a.mem != null ? fmtBytes(a.mem) : "—"}
                      {a.cpu != null && running && <p className="text-xs whitespace-nowrap text-muted-foreground">CPU {a.cpu.toFixed(1)}%</p>}
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="flex flex-wrap justify-end gap-1 md:flex-nowrap">
                        <Button size="icon" variant="ghost" title="Log" onClick={() => setLogs(a)}>
                          <ScrollText />
                        </Button>
                        <Button size="icon" variant="ghost" title="Restart" disabled={busy === key || !running} onClick={() => act(a, "restart")}>
                          <RotateCw className={busy === key ? "animate-spin" : undefined} />
                        </Button>
                        {running ? (
                          <Button size="icon" variant="ghost" title="Stop" disabled={busy === key || a.name === SELF} onClick={() => act(a, "stop")}>
                            <Square />
                          </Button>
                        ) : (
                          <Button size="icon" variant="ghost" title="Start" disabled={busy === key} onClick={() => act(a, "start")}>
                            <Play />
                          </Button>
                        )}
                        {a.managed && (
                          <Button size="icon" variant="ghost" title="Rollback" disabled={busy === key} onClick={() => setRollback(a)}>
                            <History />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <LogsDialog app={logs} onClose={() => setLogs(null)} />
      <RollbackDialog app={rollback} busy={!!busy} onPick={(tag) => rollback && act(rollback, "rollback", tag)} onClose={() => setRollback(null)} />
    </div>
  );
}
