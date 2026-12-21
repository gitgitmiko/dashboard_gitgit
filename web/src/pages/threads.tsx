import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ErrText, ExtLink, Thumb } from "@/components/automation";
import { ErrorNote, RefreshButton, StatCard } from "@/components/common";
import { GpcAction, JobList, type GpcJob } from "@/components/gpc-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, BASE, postJson } from "@/lib/api";
import { fmtShort } from "@/lib/format";

type Me = { username: string; name: string; picture?: string; bio?: string; expiresAt: string; quota: { used: number; total: number } | null; insights7d: Record<string, number>; error?: string };
type Post = { id: string; text?: string; media_type: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp: string; insights: Record<string, number> };
type Queued = { id: string; at: string; text: string; images: string[]; first_reply: string | null; status: string; permalink?: string; error?: string };
type Overview = { connected: boolean; updated?: string; me?: Me; posts?: Post[] | { error: string }; queue: Queued[] };
type Product = { slug: string; name: string; tagline: string; url: string; features: string[]; images: { name: string; url: string }[]; articles: { title: string; url: string }[] };
type Variant = { angle: string; text: string; firstReply: string; topic?: string };
type Reply = { id: string; text?: string; username: string; timestamp: string; permalink?: string; hide_status?: string };

const num = (n?: number) => (n == null ? "—" : n.toLocaleString("id-ID"));
const len = (s: string) => [...s].length;
// datetime-local "2026-12-20T19:00" -> gpc-cli "2026-12-20 19:00" (WIB)
const toAt = (v: string) => v.replace("T", " ").slice(0, 16);
const wibNow = (plusMin = 60) => {
  const d = new Date(Date.now() + plusMin * 60000);
  return new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 16);
};
// Busy hours on Threads Indonesia: lunch and evening. Next occurrence of HH:MM in WIB as "YYYY-MM-DDTHH:MM".
const PRIME = ["12:00", "19:00", "20:30"];
function nextWib(hm: string) {
  const now = wibNow(0);
  const today = now.slice(0, 11) + hm;
  if (today > now) return today;
  const d = new Date(Date.parse(now.slice(0, 10) + "T00:00:00Z") + 86400000);
  return d.toISOString().slice(0, 11) + hm;
}
// 00:00–06:59 WIB: most people sleep, a post there gets few views
const quietHour = (local: string) => Number(local.slice(11, 13)) < 7;

/** Sosmed → Threads @gitgitmiko: akun, buat posting (draf AI, gambar, jadwal), antrean, riwayat + insight, balasan. */
export function ThreadsPage({ active }: { active: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["threads"], queryFn: () => api<Overview>("/api/threads"), refetchInterval: active ? 60000 : false });
  const gpc = useQuery({ queryKey: ["gpc"], queryFn: () => api<{ jobs: (Omit<GpcJob, "lines"> & { last: string })[] }>("/api/gpc"), refetchInterval: active ? 5000 : false });
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("threads");
    if (p) {
      setNote(p === "ok" ? "ok" : p);
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
  }, []);
  const d = q.data;
  const reload = () => qc.invalidateQueries({ queryKey: ["threads"] });

  return (
    <div className="flex flex-col gap-5">
      {note && (note === "ok" ? <p className="rounded-lg border border-success/40 bg-success/10 p-3 text-sm">Akun Threads berhasil dihubungkan.</p> : <ErrorNote>{`Gagal menghubungkan Threads: ${note}`}</ErrorNote>)}
      <ErrorNote>{q.error?.message}</ErrorNote>
      {d && !d.connected && <ConnectCard />}
      {d?.connected && <AccountCard me={d.me} onRefresh={() => api("/api/threads?refresh=1").then(reload)} busy={q.isFetching} />}
      {d?.connected && <Composer onDone={reload} />}
      {d && <QueueCard queue={d.queue} />}
      {d?.connected && <PostsCard posts={d.posts} />}
      {(gpc.data?.jobs || []).some((j) => j.action.startsWith("threads.")) && (
        <Card className="gap-3 py-4">
          <CardContent>
            <JobList jobs={gpc.data?.jobs || []} prefix="threads." />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ConnectCard() {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Hubungkan akun Threads</CardTitle>
        <CardDescription className="mt-1.5">
          Pastikan undangan Threads Tester sudah diterima di Threads (Pengaturan → Akun → Izin situs web → Undangan), lalu tekan tombol di bawah dan setujui akses untuk
          "gitgitmiko Threads". Token disimpan di server (berlaku 60 hari, diperpanjang otomatis).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <a href={`${BASE}/api/threads/connect`}>
          <Button>Hubungkan Threads</Button>
        </a>
      </CardContent>
    </Card>
  );
}

function AccountCard({ me, onRefresh, busy }: { me?: Me; onRefresh: () => void; busy: boolean }) {
  if (!me) return null;
  if (me.error)
    return (
      <Card className="gap-2 py-4">
        <CardContent className="flex flex-col gap-2">
          <ErrText>{`Akun Threads tidak terbaca: ${me.error}`}</ErrText>
          <a href={`${BASE}/api/threads/connect`}>
            <Button size="sm" variant="outline">
              Hubungkan ulang
            </Button>
          </a>
        </CardContent>
      </Card>
    );
  const days = Math.round((Date.parse(me.expiresAt) - Date.now()) / 86400000);
  const ins = me.insights7d || {};
  return (
    <>
      <Card className="gap-3">
        <CardHeader>
          <div className="flex min-w-0 items-center gap-3">
            {me.picture && <img src={me.picture} alt="" className="size-12 shrink-0 rounded-full" />}
            <div className="min-w-0">
              <CardTitle>
                <a href={`https://www.threads.net/@${me.username}`} target="_blank" rel="noopener" className="hover:underline">
                  @{me.username}
                </a>
              </CardTitle>
              <CardDescription className="mt-1">
                {me.name} · token berlaku {days} hari lagi{me.quota ? ` · ${me.quota.used}/${me.quota.total} posting 24 jam terakhir` : ""}
              </CardDescription>
            </div>
          </div>
          <CardAction className="flex items-center gap-2">
            <GpcAction action="threads.refresh" title="Perpanjang token Threads" description="Token diperpanjang 60 hari dari sekarang (minimal 24 jam setelah perpanjangan terakhir).">
              Perpanjang token
            </GpcAction>
            <RefreshButton busy={busy} onClick={onRefresh} />
          </CardAction>
        </CardHeader>
      </Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatCard label="Pengikut" value={num(ins.followers_count)} />
        <StatCard label="Views 7 hari" value={num(ins.views)} />
        <StatCard label="Likes 7 hari" value={num(ins.likes)} />
        <StatCard label="Balasan 7 hari" value={num(ins.replies)} />
        <StatCard label="Repost 7 hari" value={num(ins.reposts)} />
        <StatCard label="Quote 7 hari" value={num(ins.quotes)} />
      </div>
    </>
  );
}

function Composer({ onDone }: { onDone: () => void }) {
  const products = useQuery({ queryKey: ["threads-products"], queryFn: () => api<{ products: Product[] }>("/api/threads/products").then((r) => r.products) });
  const [product, setProduct] = useState("valoid");
  const [mode, setMode] = useState<"promo" | "build">("promo");
  const [topic, setTopic] = useState("");
  const [brief, setBrief] = useState("");
  const [variants, setVariants] = useState<Variant[]>([]);
  const [text, setText] = useState("");
  const [firstReply, setFirstReply] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [replyControl, setReplyControl] = useState("everyone");
  const [at, setAt] = useState(wibNow());
  const p = products.data?.find((x) => x.slug === product);
  const draft = useMutation({
    mutationFn: () => postJson<{ variants: Variant[] }>("/api/threads/draft", { brief, product: product || null, mode }),
    onSuccess: (r) => setVariants(r.variants),
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const data = await new Promise<string>((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(",")[1] || "");
        fr.onerror = () => rej(new Error("File tidak terbaca"));
        fr.readAsDataURL(file);
      });
      return postJson<{ url: string }>("/api/threads/upload", { name: file.name, data });
    },
    onSuccess: (r) => setImages((x) => [...x, r.url].slice(0, 10)),
  });
  const toggle = (u: string) => setImages((x) => (x.includes(u) ? x.filter((y) => y !== u) : [...x, u].slice(0, 10)));
  const params = { text, firstReply, image: images.join(","), replyControl, topic };
  const badTopic = topic.length > 50 || /[.&]/.test(topic);
  const tooLong = len(text) > 500 || len(firstReply) > 500 || badTopic;

  return (
    <Card className="gap-4">
      <CardHeader>
        <div>
          <CardTitle>Buat posting</CardTitle>
          <CardDescription className="mt-1.5">Tulis brief, pilih draf dari AI, edit, lalu posting sekarang atau jadwalkan.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect value={product} onChange={(e) => setProduct(e.target.value)} className="w-48">
              {products.data?.map((x) => (
                <option key={x.slug} value={x.slug}>
                  {x.name}
                </option>
              ))}
              <option value="">Tanpa produk (umum)</option>
            </NativeSelect>
            <NativeSelect value={mode} onChange={(e) => setMode(e.target.value as "promo" | "build")} className="w-48">
              <option value="promo">Mode: Promosi</option>
              <option value="build">Mode: Build in public</option>
            </NativeSelect>
            {p && <ExtLink href={p.url}>Link produk</ExtLink>}
          </div>
          {mode === "build" && <p className="text-xs text-muted-foreground">Cerita di balik layar dari riwayat commit aplikasinya. Brief boleh kosong.</p>}
          <textarea
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            rows={3}
            maxLength={1500}
            placeholder={
              mode === "build"
                ? "Opsional, mis.: fokus ke perbaikan login, ceritakan kenapa susah"
                : "Brief, mis.: promosi Valoid Hub untuk pemain yang sering solo queue; ajak orang cerita pengalaman mabar"
            }
            className="rounded-md border bg-background p-2 text-sm"
          />
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={(mode === "promo" && !brief.trim()) || (mode === "build" && !product) || draft.isPending} onClick={() => draft.mutate()}>
              {draft.isPending ? "Membuat draf… (±30 detik)" : "Buat draf AI"}
            </Button>
            <ErrText>{draft.error?.message}</ErrText>
          </div>
          {variants.length > 0 && (
            <div className="grid gap-2 md:grid-cols-3">
              {variants.map((v, i) => (
                <div key={i} className="flex flex-col gap-2 rounded-md border bg-muted/30 p-2.5">
                  <Badge variant="secondary" className="self-start">
                    {v.angle}
                  </Badge>
                  <p className="text-sm whitespace-pre-line">{v.text}</p>
                  {v.firstReply && <p className="text-xs whitespace-pre-line text-muted-foreground">↳ {v.firstReply}</p>}
                  {v.topic && <p className="text-xs text-primary">Topik: {v.topic}</p>}
                  <Button
                    size="xs"
                    variant="outline"
                    className="mt-auto"
                    onClick={() => {
                      setText(v.text);
                      setFirstReply(v.firstReply);
                      setTopic(v.topic || "");
                    }}
                  >
                    Pakai draf ini
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium">Teks posting</label>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} className="rounded-md border bg-background p-2 text-sm" placeholder="Baris pertama = hook" />
          <p className={`text-xs ${len(text) > 500 ? "text-destructive" : "text-muted-foreground"}`}>{len(text)}/500</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium">Balasan pertama (opsional, mis. link download)</label>
          <textarea value={firstReply} onChange={(e) => setFirstReply(e.target.value)} rows={2} className="rounded-md border bg-background p-2 text-sm" />
          <p className={`text-xs ${len(firstReply) > 500 ? "text-destructive" : "text-muted-foreground"}`}>{len(firstReply)}/500 · diposting otomatis sebagai balasan Anda sendiri</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium">Topik (topic tag)</label>
          <Input value={topic} onChange={(e) => setTopic(e.target.value.replace(/^#/, ""))} placeholder="mis. Valorant, Game Indie, Android Developer" maxLength={50} className="h-8 max-w-sm text-sm" />
          <p className={`text-xs ${badTopic ? "text-destructive" : "text-muted-foreground"}`}>
            {badTopic ? 'Maksimal 50 karakter, tanpa "." dan "&"' : "Memasukkan posting ke feed komunitas topik itu. Satu topik per posting."}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">
            Gambar <span className="text-xs font-normal text-muted-foreground">({images.length}/10 dipilih; lebih dari 1 = carousel)</span>
          </p>
          {p && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {p.images.map((im) => (
                <button
                  key={im.url}
                  type="button"
                  onClick={() => toggle(im.url)}
                  className={`relative shrink-0 rounded-md border-2 ${images.includes(im.url) ? "border-primary" : "border-transparent"}`}
                  title={im.name}
                >
                  <img src={im.url} alt={im.name} className="h-24 w-auto max-w-none rounded" loading="lazy" />
                  {images.includes(im.url) && <span className="absolute top-1 right-1 rounded bg-primary px-1 text-[10px] text-primary-foreground">{images.indexOf(im.url) + 1}</span>}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="cursor-pointer text-xs font-medium text-primary hover:underline">
              {upload.isPending ? "Mengunggah…" : "+ Unggah gambar (JPEG/PNG)"}
              <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
            </label>
            {images.length > 0 && (
              <Button size="xs" variant="ghost" onClick={() => setImages([])}>
                Kosongkan gambar
              </Button>
            )}
            <ErrText>{upload.error?.message}</ErrText>
          </div>
          {images.some((u) => u.includes("/uploads/")) && (
            <div className="flex flex-wrap gap-2">
              {images
                .filter((u) => u.includes("/uploads/"))
                .map((u) => (
                  <Thumb key={u} src={u} href={u} className="h-16 w-16 object-cover" />
                ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3 border-t pt-3">
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Siapa yang bisa membalas</label>
            <NativeSelect value={replyControl} onChange={(e) => setReplyControl(e.target.value)} className="w-48">
              <option value="everyone">Semua orang</option>
              <option value="accounts_you_follow">Akun yang Anda ikuti</option>
              <option value="mentioned_only">Hanya yang disebut</option>
            </NativeSelect>
          </div>
          <GpcAction
            action="threads.post"
            params={params}
            variant="secondary"
            disabled={!text.trim() || tooLong}
            title="Posting ke Threads sekarang"
            description={
              quietHour(wibNow(0))
                ? `Sekarang ${wibNow(0).slice(11, 16)} WIB, jam sepi: pertimbangkan Jadwalkan ke jam ramai (12.00, 19.00, 20.30).`
                : "Pratinjau dulu, lalu Jalankan sungguhan untuk memposting."
            }
          >
            Posting sekarang
          </GpcAction>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Jadwal (WIB)</label>
            <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="h-8 w-52 text-xs" />
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] text-muted-foreground">Jam ramai:</span>
              {PRIME.map((hm) => (
                <Button key={hm} size="xs" variant={at.slice(11, 16) === hm ? "secondary" : "ghost"} onClick={() => setAt(nextWib(hm))}>
                  {hm}
                </Button>
              ))}
            </div>
            {quietHour(at) && <p className="text-[11px] text-warning">Jam {at.slice(11, 16)} WIB sepi; pilih jam ramai agar lebih banyak dilihat.</p>}
          </div>
          <GpcAction
            action="threads.schedule"
            params={{ ...params, at: toAt(at) }}
            disabled={!text.trim() || tooLong || !at}
            title={`Jadwalkan posting ${toAt(at)} WIB`}
            description="Antrean diperiksa setiap 5 menit dan diposting saat waktunya tiba."
          >
            Jadwalkan
          </GpcAction>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setText("");
              setFirstReply("");
              setImages([]);
              onDone();
            }}
          >
            Bersihkan
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function QueueCard({ queue }: { queue: Queued[] }) {
  const items = [...queue].reverse().slice(0, 30);
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Antrean terjadwal</CardTitle>
        <CardDescription>{queue.filter((x) => x.status === "scheduled").length} menunggu</CardDescription>
      </CardHeader>
      <CardContent className="px-2 sm:px-3">
        <Table>
          <TableBody>
            {!items.length && <TableEmpty cols={2}>Belum ada posting terjadwal.</TableEmpty>}
            {items.map((x) => (
              <TableRow key={x.id}>
                <TableCell className="w-0 align-top whitespace-nowrap">
                  <p className="tabular text-sm">{new Date(x.at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" })}</p>
                  <Badge variant={x.status === "posted" ? "success" : x.status === "failed" ? "destructive" : x.status === "scheduled" ? "warning" : "outline"}>{x.status}</Badge>
                </TableCell>
                <TableCell className="align-top">
                  <p className="line-clamp-3 text-sm whitespace-pre-line">{x.text}</p>
                  {x.images?.length > 0 && <p className="text-xs text-muted-foreground">{x.images.length} gambar</p>}
                  <ErrText>{x.error}</ErrText>
                  <ExtLink href={x.permalink}>Lihat posting</ExtLink>
                  {x.status === "scheduled" && (
                    <div className="mt-1.5">
                      <GpcAction action="threads.cancel" params={{ id: x.id }} variant="outline-destructive" title="Batalkan posting terjadwal">
                        Batalkan
                      </GpcAction>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function PostsCard({ posts }: { posts?: Post[] | { error: string } }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!posts) return null;
  if (!Array.isArray(posts)) return <ErrorNote>{`Posting tidak terbaca: ${posts.error}`}</ErrorNote>;
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Riwayat posting</CardTitle>
        <CardDescription>25 posting terakhir dengan insight</CardDescription>
      </CardHeader>
      <CardContent className="px-2 sm:px-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Posting</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Views</TableHead>
              <TableHead className="hidden text-right sm:table-cell">♥</TableHead>
              <TableHead className="hidden text-right sm:table-cell">💬</TableHead>
              <TableHead className="hidden text-right md:table-cell">Repost · Quote · Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!posts.length && <TableEmpty cols={5}>Belum ada posting.</TableEmpty>}
            {posts.map((p) => {
              const i = p.insights || {};
              return [
                <TableRow key={p.id}>
                  <TableCell className="min-w-52 align-top">
                    <div className="flex gap-2">
                      {(p.thumbnail_url || p.media_url) && p.media_type !== "TEXT_POST" && <Thumb src={p.thumbnail_url || p.media_url} href={p.permalink} className="h-14 w-14 object-cover" />}
                      <div className="min-w-0">
                        <p className="line-clamp-3 text-sm whitespace-pre-line">{p.text || p.media_type}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          <span className="tabular">{fmtShort(p.timestamp)}</span>
                          <span className="sm:hidden">
                            {" "}
                            · {num(i.views)} views · {num(i.likes)} ♥ · {num(i.replies)} 💬
                          </span>
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <ExtLink href={p.permalink}>Buka</ExtLink>
                          <Button size="xs" variant="ghost" onClick={() => setOpen(open === p.id ? null : p.id)}>
                            {open === p.id ? "Tutup balasan" : `Balasan (${num(i.replies)})`}
                          </Button>
                          <GpcAction action="threads.delete" params={{ id: p.id }} variant="outline-destructive" title="Hapus posting Threads" description="Posting dihapus permanen dari Threads.">
                            Hapus
                          </GpcAction>
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="tabular hidden text-right align-top sm:table-cell">{num(i.views)}</TableCell>
                  <TableCell className="tabular hidden text-right align-top sm:table-cell">{num(i.likes)}</TableCell>
                  <TableCell className="tabular hidden text-right align-top sm:table-cell">{num(i.replies)}</TableCell>
                  <TableCell className="tabular hidden text-right align-top text-muted-foreground md:table-cell">
                    {num(i.reposts)} · {num(i.quotes)} · {num(i.shares)}
                  </TableCell>
                </TableRow>,
                open === p.id && (
                  <TableRow key={`${p.id}-replies`}>
                    <TableCell colSpan={5} className="bg-muted/30">
                      <Replies postId={p.id} />
                    </TableCell>
                  </TableRow>
                ),
              ];
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Replies({ postId }: { postId: string }) {
  const r = useQuery({ queryKey: ["threads-replies", postId], queryFn: () => api<{ replies: Reply[] }>(`/api/threads/replies/${postId}`).then((x) => x.replies) });
  const [text, setText] = useState<Record<string, string>>({});
  const box = (id: string, label: string) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <Input value={text[id] || ""} onChange={(e) => setText({ ...text, [id]: e.target.value })} placeholder={label} className="h-7 min-w-52 flex-1 text-xs" />
      <GpcAction action="threads.reply" params={{ id, text: text[id] || "" }} disabled={!(text[id] || "").trim() || len(text[id] || "") > 500} title="Kirim balasan Threads" description={text[id]}>
        Balas
      </GpcAction>
    </div>
  );
  return (
    <div className="flex flex-col gap-2">
      <ErrText>{r.error?.message}</ErrText>
      {r.isLoading && <p className="text-xs text-muted-foreground">Memuat balasan…</p>}
      {r.data && !r.data.length && <p className="text-xs text-muted-foreground">Belum ada balasan.</p>}
      {r.data?.map((x) => (
        <div key={x.id} className="rounded-md border bg-background p-2">
          <p className="text-xs">
            <span className="font-medium">@{x.username}</span> <span className="text-muted-foreground">· {fmtShort(x.timestamp)}</span>
            {x.hide_status === "HIDDEN" && <Badge variant="outline" className="ml-1.5">disembunyikan</Badge>}
          </p>
          <p className="text-sm whitespace-pre-line">{x.text}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {box(x.id, `Balas @${x.username}`)}
            <GpcAction action="threads.hide" params={{ id: x.id, ...(x.hide_status === "HIDDEN" ? { unhide: "1" } : {}) }} variant="outline" title={x.hide_status === "HIDDEN" ? "Tampilkan balasan" : "Sembunyikan balasan"}>
              {x.hide_status === "HIDDEN" ? "Tampilkan" : "Sembunyikan"}
            </GpcAction>
          </div>
        </div>
      ))}
      {box(postId, "Tulis balasan ke posting ini")}
    </div>
  );
}
