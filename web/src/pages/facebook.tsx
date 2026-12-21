import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ErrText, ExtLink, PostBadge, Thumb } from "@/components/automation";
import { ErrorNote, LogView, RefreshButton, StatCard } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GpcAction } from "@/components/gpc-action";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, postJson } from "@/lib/api";
import { useAsk } from "@/lib/dialogs";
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

type Group = { id: string; name: string; url: string; rules: string; every: number; due: boolean; nextAllowed: string | null; lastShare: { reel: string; at: string } | null; shared: string[] };
type GroupData = { groups: Group[]; reels: { fb_video: string; title: string; url: string; plays: number; at: string }[] };
// Facebook group search, opened in the owner's own app/browser
const SEARCHES = ["kereta api indonesia", "railfans indonesia", "KRL commuter line", "pecinta kereta api"];

/**
 * Bagikan Reels ke grup Facebook secara MANUAL: daftar grup Anda, caption AI, Salin → Buka grup → posting sendiri →
 * "Sudah dibagikan". Meta tidak punya API posting ke grup dan posting otomatis ke grup dianggap spam.
 */
export function GroupShare({ active }: { active: boolean }) {
  const qc = useQueryClient();
  const ask = useAsk();
  const q = useQuery({ queryKey: ["fb-groups"], queryFn: () => api<GroupData>("/api/sosmed/facebook/groups"), refetchInterval: active ? 60000 : false });
  const change = useMutation({
    mutationFn: (b: Record<string, unknown>) => postJson("/api/sosmed/facebook/groups", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["fb-groups"] }),
  });
  const [reel, setReel] = useState("");
  const [captions, setCaptions] = useState<{ angle: string; text: string }[]>([]);
  const [chosen, setChosen] = useState("");
  const [copied, setCopied] = useState("");
  const caption = useMutation({
    mutationFn: () => postJson<{ result: { captions: { angle: string; text: string }[] } }>("/api/sosmed/facebook/groups/caption", { reel }),
    onSuccess: (r) => {
      setCaptions(r.result.captions);
      setChosen(r.result.captions[0]?.text || "");
    },
  });
  const [form, setForm] = useState({ name: "", url: "", rules: "", every: "7" });
  const d = q.data;
  const r = d?.reels.find((x) => x.fb_video === reel);
  useEffect(() => {
    if (!reel && d?.reels[0]) setReel(d.reels[0].fb_video);
  }, [d, reel]);
  const copy = async (g: Group) => {
    try {
      await navigator.clipboard.writeText(chosen);
      setCopied(g.id);
    } catch {
      setCopied("");
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <ErrorNote>{q.error?.message || change.error?.message}</ErrorNote>
      <p className="rounded-lg border p-3 text-sm text-muted-foreground">
        Posting ke grup dilakukan <strong>manual oleh Anda</strong>: Meta tidak menyediakan API untuk grup, dan posting otomatis ke banyak grup dianggap spam (risiko akun dibatasi).
        Di sini Anda menyimpan daftar grup, membuat caption, menyalin, membuka grup, lalu mencatat setelah memposting. Satu grup sebaiknya tidak lebih dari sekali seminggu.
      </p>

      <Card className="gap-3">
        <CardHeader>
          <div>
            <CardTitle>1. Pilih Reel dan buat caption</CardTitle>
            <CardDescription className="mt-1.5">Caption bergaya diskusi (bukan iklan) dari fakta videonya, dengan link Reel di akhir.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select value={reel} onChange={(e) => setReel(e.target.value)} className="h-8 w-full min-w-0 rounded-md border bg-background px-2 text-sm sm:w-auto">
              {d?.reels.map((x) => (
                <option key={x.fb_video} value={x.fb_video}>
                  {x.title || x.fb_video} · {x.plays} plays
                </option>
              ))}
            </select>
            <ExtLink href={r?.url}>Lihat Reel</ExtLink>
            <Button size="sm" disabled={!reel || caption.isPending} onClick={() => caption.mutate()}>
              {caption.isPending ? "Membuat caption… (±20 detik)" : "Buat caption"}
            </Button>
          </div>
          <ErrText>{caption.error?.message}</ErrText>
          {captions.length > 0 && (
            <div className="grid gap-2 md:grid-cols-3">
              {captions.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setChosen(c.text)}
                  className={`rounded-md border p-2.5 text-left text-sm whitespace-pre-line ${chosen === c.text ? "border-primary bg-primary/5" : ""}`}
                >
                  <Badge variant="secondary" className="mb-1.5">
                    {c.angle}
                  </Badge>
                  <span className="block">{c.text}</span>
                </button>
              ))}
            </div>
          )}
          {chosen && <textarea value={chosen} onChange={(e) => setChosen(e.target.value)} rows={5} className="rounded-md border bg-background p-2 text-sm" aria-label="Caption terpilih" />}
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <div>
            <CardTitle>2. Bagikan ke grup</CardTitle>
            <CardDescription className="mt-1.5">Salin caption → Buka grup → posting di Facebook → tekan Sudah dibagikan.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="px-2 sm:px-3">
          <Table>
            <TableBody>
              {d && !d.groups.length && <TableEmpty cols={1}>Belum ada grup. Cari dan gabung ke grup kereta, lalu tambahkan di bawah.</TableEmpty>}
              {d?.groups.map((g) => {
                const sharedThis = g.shared.includes(reel);
                return (
                  <TableRow key={g.id}>
                    <TableCell className="min-w-44 align-top">
                      <ExtLink href={g.url} className="text-sm">
                        {g.name}
                      </ExtLink>
                      <p className="text-xs text-muted-foreground">
                        tiap {g.every} hari · {g.lastShare ? `terakhir ${fmtShort(g.lastShare.at)}` : "belum pernah"}
                      </p>
                      {g.rules && <p className="text-xs text-warning">Aturan: {g.rules}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge variant={g.due ? "success" : "outline"}>{g.due ? "Boleh dibagikan" : `Tunggu sampai ${fmtShort(g.nextAllowed).slice(0, 6)}`}</Badge>
                        {sharedThis && <Badge variant="secondary">Reel ini sudah pernah</Badge>}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Button size="xs" variant="outline" disabled={!chosen} onClick={() => copy(g)}>
                          {copied === g.id ? "Tersalin ✓" : "Salin caption"}
                        </Button>
                        <a href={g.url} target="_blank" rel="noopener">
                          <Button size="xs" variant="outline">
                            Buka grup
                          </Button>
                        </a>
                        <Button size="xs" variant="secondary" disabled={!reel || change.isPending} onClick={() => change.mutate({ action: "shared", group: g.id, reel })}>
                          Sudah dibagikan
                        </Button>
                        <Button size="xs" variant="ghost" onClick={async () => (await ask({ title: `Hapus ${g.name}?`, description: "Grup dan catatan bagikannya dihapus dari daftar (grupnya di Facebook tidak berubah).", confirmLabel: "Hapus", destructive: true })) && change.mutate({ action: "remove", group: g.id })}>
                          Hapus
                        </Button>
                      </div>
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
            <CardTitle>3. Cari dan tambahkan grup</CardTitle>
            <CardDescription className="mt-1.5">Cari di Facebook, gabung, baca aturan grupnya, lalu simpan di sini.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-1.5">
            {SEARCHES.map((s) => (
              <a key={s} href={`https://www.facebook.com/search/groups/?q=${encodeURIComponent(s)}`} target="_blank" rel="noopener">
                <Button size="xs" variant="outline">
                  Cari "{s}"
                </Button>
              </a>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nama grup" className="h-8 text-sm" />
            <Input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://www.facebook.com/groups/…" className="h-8 text-sm" />
            <Input value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} placeholder="Aturan promosi (opsional), mis. hanya hari Sabtu" className="h-8 text-sm" />
            <div className="flex items-center gap-2">
              <span className="text-xs whitespace-nowrap text-muted-foreground">Jeda (hari)</span>
              <Input type="number" min={1} max={60} value={form.every} onChange={(e) => setForm({ ...form, every: e.target.value })} className="h-8 w-20 text-sm" />
              <Button
                size="sm"
                disabled={!form.name.trim() || !form.url.trim() || change.isPending}
                onClick={() => change.mutate({ action: "add", ...form }, { onSuccess: () => setForm({ name: "", url: "", rules: "", every: "7" }) })}
              >
                Tambah grup
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
