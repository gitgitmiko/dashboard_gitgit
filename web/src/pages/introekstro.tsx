import { useQuery } from "@tanstack/react-query";
import { ExtLink, fmtDayLong, Thumb } from "@/components/automation";
import { ErrorNote, LogView, RefreshButton, StatCard } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, BASE } from "@/lib/api";

// Intro vs Ekstro (repo intro-ekstro, pipeline/): video dibuat di ROG Ally, folder episode ditaruh di share, server
// mengupload satu video sehari (17.00, tayang 18.00): long di hari folder masuk, lalu 1 short per hari.
type Item = {
  episode: string;
  id: string;
  kind: "long" | "short";
  file: string;
  title: string;
  metadata_source: string;
  status: "pending" | "picked" | "uploaded" | "failed";
  date: string | null;
  youtube_id: string | null;
  uploaded_at: string | null;
  error: string | null;
  thumb: boolean;
  duration?: number | null;
};
type Plan = { now: string; upload_at: string; publish_at: string; items: Item[] };

const ytUrl = (it: Item) => (it.youtube_id ? `https://www.youtube.com/watch?v=${it.youtube_id}` : null);
const logTone = (l: string) => (/failed|gagal|error|missing/i.test(l) ? "err" : /uploaded|queued|picked/.test(l) ? "ok" : "");

function StatusBadge({ it, plan }: { it: Item; plan: Plan }) {
  const today = plan.now.slice(0, 10);
  if (it.status === "uploaded") {
    // diupload 17.00 sebagai private, YouTube menayangkannya 18.00
    const live = it.date! < today || plan.now.slice(11, 16) >= plan.publish_at;
    return live ? <Badge variant="success">Tayang</Badge> : <Badge variant="secondary">Tayang {plan.publish_at}</Badge>;
  }
  if (it.status === "failed") return <Badge variant="destructive">Gagal, diulang besok</Badge>;
  if (it.status === "picked") return <Badge variant="warning">Sedang diupload</Badge>;
  return <Badge variant="outline">Menunggu</Badge>;
}

export function IntroEkstro({ active }: { active: boolean }) {
  const poll = active ? 60000 : false;
  const q = useQuery({ queryKey: ["ive-plan"], queryFn: () => api<Plan>("/api/introekstro/plan"), refetchInterval: poll });
  const logs = useQuery({ queryKey: ["ive-logs"], queryFn: () => api<{ lines: string[] }>("/api/introekstro/logs?lines=200"), enabled: active, refetchInterval: poll });
  const d = q.data;
  const items = [...(d?.items ?? [])].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.id.localeCompare(b.id));
  const done = items.filter((it) => it.status === "uploaded");
  const left = items.filter((it) => it.status !== "uploaded");
  const next = left.find((it) => it.date);
  const last = [...done].sort((a, b) => (a.uploaded_at ?? "").localeCompare(b.uploaded_at ?? "")).at(-1);

  return (
    <div className="flex flex-col gap-5">
      <ErrorNote>{q.error?.message ?? null}</ErrorNote>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard loading={!d} label="Sudah diupload" value={d && `${done.length}/${items.length}`} detail={d && `${items.filter((i) => i.kind === "long").length} episode · ${items.filter((i) => i.kind === "short").length} short`} />
        <StatCard loading={!d} label="Tayang berikutnya" value={next?.date ? `${next.date.slice(8)}/${next.date.slice(5, 7)} ${d!.publish_at}` : "—"} detail={next ? `${next.kind === "long" ? "Episode" : "Short"} · ${next.title}` : "Antrean kosong: taruh folder episode baru di share"} />
        <StatCard loading={!d} label="Sisa antrean" value={d && left.length} detail={left.length && left.at(-1)?.date ? `cukup sampai ${fmtDayLong(left.at(-1)!.date!)}` : "—"} />
        <StatCard
          loading={!d}
          label="Terakhir diupload"
          value={last ? <ExtLink href={ytUrl(last)} className="text-xl sm:text-2xl">Tonton</ExtLink> : "—"}
          detail={last?.title ?? "Belum ada"}
        />
      </div>

      <Card className="gap-3">
        <CardHeader>
          <div className="min-w-0">
            <CardTitle>Jadwal tayang · Intro vs Ekstro (@gitgitmiko)</CardTitle>
            <CardDescription className="mt-1.5">
              Folder episode di share <span className="font-medium">Intro vs Ekstro - Episode</span> · upload {d?.upload_at ?? "17:00"}, tayang {d?.publish_at ?? "18:00"} WIB ·
              long di hari folder masuk (sebelum 17.00), lalu 1 short per hari · judul, deskripsi &amp; bab ditulis AI dari transkrip
            </CardDescription>
          </div>
          <CardAction>
            <RefreshButton busy={q.isFetching} onClick={() => q.refetch()} />
          </CardAction>
        </CardHeader>
        <CardContent className="px-2 sm:px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tayang</TableHead>
                <TableHead className="hidden sm:table-cell">Thumbnail</TableHead>
                <TableHead>Video</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!items.length && <TableEmpty cols={4}>{q.isLoading ? "Memuat…" : "Belum ada episode di antrean."}</TableEmpty>}
              {items.map((it) => (
                <TableRow key={it.id}>
                  <TableCell className="whitespace-nowrap text-xs tabular">{it.date ? fmtDayLong(`${it.date}T12:00:00`) : "—"}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <Thumb
                      src={it.thumb ? `${BASE}/api/introekstro/thumb/${it.id}` : null}
                      href={ytUrl(it)}
                      className={it.kind === "long" ? "h-[63px] w-28" : "h-[63px] w-9"}
                    />
                  </TableCell>
                  <TableCell className="min-w-0">
                    <p className="text-sm font-medium">{it.title}</p>
                    <p className="text-xs text-muted-foreground">
                      Episode {it.episode} · {it.kind === "long" ? "video long" : `short ${it.id.split("-").at(-1)}`}
                      {it.metadata_source !== "ai" && " · judul dari nama file (AI belum selesai)"}
                    </p>
                    {it.error && <p className="text-xs text-destructive">{it.error}</p>}
                    <ExtLink href={ytUrl(it)} className="mt-1">Buka di YouTube</ExtLink>
                  </TableCell>
                  <TableCell>{d && <StatusBadge it={it} plan={d} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <CardTitle>Log pipeline</CardTitle>
          <CardAction>
            <RefreshButton busy={logs.isFetching} onClick={() => logs.refetch()} />
          </CardAction>
        </CardHeader>
        <CardContent>
          <LogView lines={logs.data?.lines || []} tone={logTone} empty={logs.error?.message || (logs.data ? "Log kosong." : "Memuat…")} className="max-h-[50vh]" />
        </CardContent>
      </Card>
    </div>
  );
}
