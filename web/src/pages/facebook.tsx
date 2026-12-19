import { useQuery } from "@tanstack/react-query";
import { ErrText, ExtLink, PostBadge, Thumb } from "@/components/automation";
import { ErrorNote, LogView, RefreshButton, StatCard } from "@/components/common";
import { GpcAction } from "@/components/gpc-action";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { fmtShort } from "@/lib/format";

type Reel = {
  youtube: string;
  fb_video: string;
  title: string;
  url: string;
  at: string;
  plays: number;
  replays: number;
  avgWatchS: number;
  reactions: number;
  comments: number;
  shares: number;
  followers: number;
  ytViews: number;
  error?: string;
};
type Queued = { youtube: string; title: string; views: number };
type FbData = {
  page: string;
  cronRan: boolean;
  updated: string;
  totals: { posted: number; queued: number; plays: number; reactions: number };
  next: { time: string; reel: Queued | null } | null;
  slots: { time: string; past: boolean; reel: Reel | null }[];
  reels: Reel[];
  queue: Queued[];
  log: string[];
};

const ytThumb = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const num = (n: number) => n.toLocaleString("id-ID");
const logTone = (l: string) => (/error|gagal|failed|gpc-cli:/i.test(l) ? "err" : /✓|posted/.test(l) ? "ok" : "");
// Cron writes "== YYYY-MM-DD HH:MM:SS" before every run.

/** Reels Facebook dari Shorts Andai Kereta (gpc-cli `fb reels`, cron 3x sehari). Data: /api/sosmed/facebook. */
export function FacebookReels({ active }: { active: boolean }) {
  const q = useQuery({
    queryKey: ["sosmed-facebook"],
    queryFn: () => api<FbData>("/api/sosmed/facebook"),
    refetchInterval: active ? 60000 : false,
  });
  const refresh = useQuery({ queryKey: ["sosmed-facebook-refresh"], queryFn: () => api<FbData>("/api/sosmed/facebook?refresh=1"), enabled: false });
  const d = refresh.data && refresh.dataUpdatedAt > q.dataUpdatedAt ? refresh.data : q.data;
  const busy = q.isFetching || refresh.isFetching;

  return (
    <div className="flex flex-col gap-5">
      <ErrorNote>{q.error?.message || refresh.error?.message}</ErrorNote>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard loading={!d} label="Reels terposting" value={d && num(d.totals.posted)} detail={d && `${d.totals.queued} video lagi di antrean`} />
        <StatCard loading={!d} label="Total plays" value={d && num(d.totals.plays)} detail={d && `${num(d.totals.reactions)} reaksi, komentar & share`} />
        <StatCard
          loading={!d}
          label="Posting berikutnya"
          value={d?.next ? d.next.time : "—"}
          detail={d && (d.next ? d.next.reel?.title || "Antrean habis" : "Tidak ada lagi hari ini")}
        />
        <StatCard loading={!d} label="Data diperbarui" value={d ? fmtShort(d.updated).slice(-5).replace(".", ":") : "—"} detail="Insight Facebook, cache 5 menit" />
      </div>

      {!d && !q.error && <div className="h-60 animate-pulse rounded-xl border bg-card" />}

      {d && (
        <Card className="gap-3">
          <CardHeader>
            <div className="min-w-0">
              <CardTitle>Jadwal hari ini · {d.page}</CardTitle>
              <CardDescription className="mt-1.5">
                Shorts YouTube di atas 2.000 views yang belum pernah diposting, views tertinggi dulu · diunggah gpc-cli lewat Graph API
              </CardDescription>
            </div>
            <CardAction className="flex items-center gap-2">
              <Badge variant={d.slots.length ? "success" : "outline"}>{d.slots.length ? "Aktif" : "Tidak terjadwal"}</Badge>
              <GpcAction
                action="fb.reels"
                disabled={!d.queue.length}
                title="Posting 1 Reel sekarang"
                description={d.queue[0] ? `Berikutnya di antrean: ${d.queue[0].title}. Di luar jadwal cron; jadwal berikutnya tetap jalan.` : "Antrean kosong."}
              >
                Posting sekarang
              </GpcAction>
            </CardAction>
          </CardHeader>
          <CardContent className="px-2 sm:px-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Upload</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Konten</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!d.slots.length && <TableEmpty cols={3}>Tidak ada baris crontab `run.sh fb reels`</TableEmpty>}
                {d.slots.map((s, i) => {
                  const upcoming = !s.reel && !s.past ? d.queue[d.slots.filter((x, j) => j < i && !x.past && !x.reel).length] : null;
                  return (
                    <TableRow key={s.time}>
                      <TableCell className="tabular align-top font-medium whitespace-nowrap">{s.time}</TableCell>
                      <TableCell className="align-top">
                        <PostBadge status={s.reel ? "posted" : !s.past ? "waiting" : d.cronRan ? "missed" : "skipped"} />
                        {!s.reel && s.past && (d.cronRan ? <ErrText>Tidak ada Reel tercatat untuk slot ini, cek log di bawah</ErrText> : <p className="mt-1 text-xs text-muted-foreground">Cron belum pernah jalan</p>)}
                      </TableCell>
                      <TableCell className="max-w-96 align-top">
                        {s.reel ? (
                          <>
                            <ExtLink href={s.reel.url}>Tonton</ExtLink>
                            <p className="truncate text-xs text-muted-foreground">{s.reel.title}</p>
                          </>
                        ) : (
                          <p className="truncate text-xs text-muted-foreground">{upcoming ? `Berikutnya: ${upcoming.title}` : "—"}</p>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card className="gap-3 pb-3">
        <CardHeader>
          <CardTitle>Riwayat Reels</CardTitle>
          <CardAction>
            <RefreshButton busy={busy} onClick={() => refresh.refetch()} />
          </CardAction>
        </CardHeader>
        <CardContent className="px-2 sm:px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-0" />
                <TableHead>Konten</TableHead>
                <TableHead className="text-right">Plays</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Rata-rata tonton</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Interaksi</TableHead>
                <TableHead className="hidden text-right md:table-cell">Views YouTube</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!d && <TableEmpty cols={6}>Memuat…</TableEmpty>}
              {d && !d.reels.length && <TableEmpty cols={6}>Belum ada Reel.</TableEmpty>}
              {d?.reels.map((r) => (
                <TableRow key={r.fb_video}>
                  <TableCell className="align-top">
                    <Thumb src={ytThumb(r.youtube)} href={r.url} className="h-16 w-12 object-cover sm:h-[68px] sm:w-[54px]" />
                  </TableCell>
                  <TableCell className="min-w-44 align-top">
                    <a href={r.url} target="_blank" rel="noopener" className="font-medium hover:underline">
                      {r.title || r.fb_video}
                    </a>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      <span className="tabular">{fmtShort(r.at)}</span>
                      <span className="sm:hidden"> · tonton {r.avgWatchS} dtk · {r.reactions + r.comments + r.shares} interaksi</span>
                    </p>
                    <ErrText>{r.error}</ErrText>
                  </TableCell>
                  <TableCell className="tabular text-right align-top font-medium">
                    {num(r.plays)}
                    {r.replays > 0 && <p className="text-xs font-normal text-muted-foreground">{num(r.replays)} ulang</p>}
                  </TableCell>
                  <TableCell className="tabular hidden text-right align-top sm:table-cell">{r.avgWatchS} dtk</TableCell>
                  <TableCell className="tabular hidden text-right align-top sm:table-cell">
                    {num(r.reactions + r.comments + r.shares)}
                    <p className="text-xs text-muted-foreground">
                      {r.reactions} reaksi · {r.comments} komentar · {r.shares} share
                    </p>
                  </TableCell>
                  <TableCell className="tabular hidden text-right align-top text-muted-foreground md:table-cell">
                    <ExtLink href={`https://www.youtube.com/shorts/${r.youtube}`}>{num(r.ytViews)}</ExtLink>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <CardTitle>Antrean berikutnya</CardTitle>
          <CardDescription>{d ? `${d.queue.length} video, diposting berurutan dari atas` : ""}</CardDescription>
        </CardHeader>
        <CardContent className="px-2 sm:px-3">
          <Table>
            <TableBody>
              {d && !d.queue.length && <TableEmpty cols={3}>Antrean kosong, menunggu Shorts baru melewati 2.000 views.</TableEmpty>}
              {d?.queue.slice(0, 10).map((v, i) => (
                <TableRow key={v.youtube}>
                  <TableCell className="tabular w-0 align-top text-muted-foreground">{i + 1}</TableCell>
                  <TableCell className="align-top">{v.title}</TableCell>
                  <TableCell className="tabular text-right align-top text-muted-foreground">
                    <ExtLink href={`https://www.youtube.com/shorts/${v.youtube}`}>{num(v.views)}</ExtLink>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <CardTitle>Log cron</CardTitle>
          <CardDescription>~/.config/gpc-cli/fb-reels.log</CardDescription>
        </CardHeader>
        <CardContent>
          <LogView lines={d?.log || []} tone={logTone} empty={d ? "Log kosong (cron belum pernah jalan)." : "Memuat…"} className="max-h-[50vh]" />
        </CardContent>
      </Card>
    </div>
  );
}
