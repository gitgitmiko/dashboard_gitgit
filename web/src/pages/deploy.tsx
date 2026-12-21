import { useQuery } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ClientPager, ErrorNote, RefreshButton, StatCard, usePaged } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { fmtShort } from "@/lib/format";

// Tab Deploy: pantau deploy otomatis (scripts/auto-deploy.sh, timer tiap 2 menit). Server: deploy.js.

type Commit = { sha: string; subject: string; author: string; at: string; pr: number | null };
type Repo = {
  name: string;
  branch?: string;
  url?: string | null;
  head?: Commit;
  ahead?: number;
  behind?: number;
  dirty?: number;
  pending?: string[];
  error?: string;
};
type Status = "ok" | "failed" | "skipped" | "info";
type Event = {
  repo: string;
  at: number;
  since?: number;
  count: number;
  status: Status;
  from: string | null;
  to: string | null;
  restarts: string[];
  delayed: string[];
  warnings: string[];
  lines: string[];
  commits?: Commit[];
};
type Data = {
  timer: { active: boolean; last: string | null; next: string | null; running: boolean; result: string };
  repos: Repo[];
  events: Event[];
  log: { at: number; msg: string }[];
  days: number;
};

const BADGE: Record<Status, [string, "success" | "destructive" | "outline" | "secondary"]> = {
  ok: ["Ter-deploy", "success"],
  failed: ["Gagal", "destructive"],
  skipped: ["Dilewati", "outline"],
  info: ["Info", "secondary"],
};
const iso = (ms: number) => new Date(ms).toISOString();
const short = (sha: string | null) => sha?.slice(0, 7) ?? "—";

function repoState(r: Repo): [string, "success" | "destructive" | "warning" | "outline"] {
  if (r.error) return ["Error", "destructive"];
  if (r.ahead) return [`${r.ahead} commit lokal belum di-push`, "destructive"];
  if (r.pending?.length) return [`Restart tertunda: ${r.pending.join(", ")}`, "warning"];
  if (r.behind) return [`Tertinggal ${r.behind} commit`, "warning"];
  return ["Sinkron", "success"];
}

function CommitLink({ url, c }: { url?: string | null; c: Commit }) {
  return (
    <span className="min-w-0">
      {url ? (
        <a href={`${url}/commit/${c.sha}`} target="_blank" rel="noreferrer" className="font-mono text-xs text-primary hover:underline">
          {short(c.sha)}
        </a>
      ) : (
        <span className="font-mono text-xs">{short(c.sha)}</span>
      )}{" "}
      <span className="text-sm">{c.subject}</span>
      {c.pr && url && (
        <>
          {" "}
          <a href={`${url}/pull/${c.pr}`} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">
            PR #{c.pr}
          </a>
        </>
      )}
      <span className="text-xs text-muted-foreground"> · {c.author}</span>
    </span>
  );
}

export function Deploy({ active }: { active: boolean }) {
  const q = useQuery({ queryKey: ["deploy"], queryFn: () => api<Data>("/api/deploy"), refetchInterval: active ? 20000 : false, enabled: active });
  const [repo, setRepo] = useState("");
  const [status, setStatus] = useState<"" | Status>("");
  const [starting, setStarting] = useState(false);
  const d = q.data;
  const urls = Object.fromEntries((d?.repos ?? []).map((r) => [r.name, r.url]));
  const events = (d?.events ?? []).filter((e) => (!repo || e.repo === repo) && (!status || e.status === status));
  const p = usePaged(events, `${repo}/${status}`);
  const deployed = (d?.events ?? []).filter((e) => e.status === "ok");
  const failed = (d?.events ?? []).filter((e) => e.status === "failed");
  const problems = (d?.repos ?? []).filter((r) => repoState(r)[0] !== "Sinkron");

  async function runNow() {
    setStarting(true);
    try {
      await api("/api/deploy/run", { method: "POST" });
      toast.success("Pengecekan dimulai. Hasilnya muncul di sini dalam beberapa detik.");
      setTimeout(() => q.refetch(), 5000);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <ErrorNote>{q.error?.message}</ErrorNote>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          loading={!d}
          label="Timer deploy"
          value={d && (d.timer.running ? "Berjalan…" : d.timer.active ? <span className="text-success">Aktif</span> : <span className="text-destructive">Mati</span>)}
          detail={d && `cek berikutnya ${fmtShort(d.timer.next)}`}
        />
        <StatCard
          loading={!d}
          label="Deploy terakhir"
          value={deployed[0] ? fmtShort(iso(deployed[0].at)) : "—"}
          detail={deployed[0] ? deployed[0].repo : `belum ada dalam ${d?.days} hari`}
        />
        <StatCard
          loading={!d}
          label={`Deploy ${d?.days ?? ""} hari`}
          value={deployed.length}
          detail={failed.length ? <span className="text-destructive">{failed.length} kejadian gagal</span> : "tanpa kegagalan"}
        />
        <StatCard
          loading={!d}
          label="Repo dipantau"
          value={d && `${(d.repos.length - problems.length)}/${d.repos.length}`}
          detail={problems.length ? <span className="text-warning">{problems.length} perlu dicek</span> : "semua sinkron"}
        />
      </div>

      <Card className="gap-3">
        <CardHeader>
          <div>
            <CardTitle>Repo</CardTitle>
            <CardDescription className="mt-1.5">
              Tiap 2 menit server mengecek GitHub. Commit baru di branch utama otomatis di-pull, di-build bila perlu, lalu service-nya di-restart. Repo
              yang punya commit lokal belum di-push dilewati; restart ditunda selama service sedang bekerja (mis. render).
            </CardDescription>
          </div>
          <CardAction className="flex gap-2">
            <Button size="sm" onClick={runNow} disabled={starting || d?.timer.running}>
              <Play />
              <span className="hidden sm:inline">Cek sekarang</span>
            </Button>
            <RefreshButton onClick={() => q.refetch()} busy={q.isFetching} />
          </CardAction>
        </CardHeader>
        <CardContent className="px-2 sm:px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Repo</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Commit terpasang</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!d && <TableEmpty cols={3}>Memuat…</TableEmpty>}
              {d?.repos.map((r) => {
                const [label, variant] = repoState(r);
                return (
                  <TableRow key={r.name}>
                    <TableCell className="align-top">
                      {r.url ? (
                        <a href={r.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                          {r.name}
                        </a>
                      ) : (
                        <span className="font-medium">{r.name}</span>
                      )}
                      <p className="text-xs text-muted-foreground">{r.branch}</p>
                    </TableCell>
                    <TableCell className="align-top">
                      <Badge variant={variant}>{label}</Badge>
                      {!!r.dirty && <p className="mt-1 text-xs text-muted-foreground">{r.dirty} file diubah lokal</p>}
                      {r.error && <p className="mt-1 text-xs text-destructive">{r.error}</p>}
                    </TableCell>
                    <TableCell className="hidden max-w-xl align-top md:table-cell">
                      {r.head && (
                        <>
                          <CommitLink url={r.url} c={r.head} />
                          <p className="text-xs text-muted-foreground">{fmtShort(r.head.at)}</p>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <div>
            <CardTitle>Riwayat deploy</CardTitle>
            <CardDescription className="mt-1.5">Setiap kali ada commit baru yang diterapkan (atau gagal/dilewati), {d?.days} hari terakhir. Terbaru di atas.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <NativeSelect value={repo} onChange={(e) => setRepo(e.target.value)} className="w-52">
            <option value="">Semua repo</option>
            {d?.repos.map((r) => (
              <option key={r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-40">
            <option value="">Semua status</option>
            <option value="ok">Ter-deploy</option>
            <option value="failed">Gagal</option>
            <option value="skipped">Dilewati</option>
          </NativeSelect>
        </CardContent>
        <CardContent>
          {d && !events.length && <p className="py-6 text-center text-sm text-muted-foreground">Belum ada deploy.</p>}
          <ul className="flex flex-col divide-y">
            {p.rows.map((e) => (
              <li key={`${e.repo}-${e.at}`} className="flex flex-col gap-1.5 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant={BADGE[e.status][1]}>{BADGE[e.status][0]}</Badge>
                  <span className="text-sm font-medium text-foreground">{e.repo}</span>
                  <span className="tabular">{fmtShort(iso(e.at))}</span>
                  {e.count > 1 && e.since && (
                    <span>
                      · terulang {e.count}× sejak {fmtShort(iso(e.since))}
                    </span>
                  )}
                  {e.from && (
                    <span className="font-mono">
                      {short(e.from)} → {short(e.to)}
                    </span>
                  )}
                </div>
                {!!e.commits?.length && (
                  <ul className="flex flex-col gap-0.5 pl-1">
                    {e.commits.map((c) => (
                      <li key={c.sha}>
                        <CommitLink url={urls[e.repo]} c={c} />
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {e.restarts.map((s) => (
                    <Badge key={s} variant="secondary">
                      restart {s}
                    </Badge>
                  ))}
                  {e.delayed.map((s) => (
                    <Badge key={s} variant="warning">
                      restart {s} ditunda
                    </Badge>
                  ))}
                </div>
                {e.warnings.map((w) => (
                  <p key={w} className="text-xs text-warning">
                    {w}
                  </p>
                ))}
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">Log ({e.lines.length} baris)</summary>
                  <pre className="mt-1.5 overflow-x-auto rounded-md bg-muted p-2 whitespace-pre-wrap">{e.lines.join("\n")}</pre>
                </details>
              </li>
            ))}
          </ul>
        </CardContent>
        <ClientPager p={p} unit="kejadian" />
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <div>
            <CardTitle>Log mentah</CardTitle>
            <CardDescription className="mt-1.5">Output skrip deploy dari journal (journalctl --user -u dashboard-auto-deploy), tanpa baris start/selesai tiap 2 menit. Terbaru di atas.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <pre className="max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
            {d?.log
              .slice()
              .reverse()
              .map((l) => `${fmtShort(iso(l.at))}  ${l.msg}`)
              .join("\n") || "Memuat…"}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
