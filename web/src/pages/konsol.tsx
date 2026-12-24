import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Banknote, Megaphone, Search, Smartphone, Boxes, KeyRound, Cloud } from "lucide-react";
import { ErrText, ExtLink } from "@/components/automation";
import { GpcAction, GpcLogin, JobList, type GpcJob } from "@/components/gpc-action";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ErrorNote, RefreshButton } from "@/components/common";
import { SubTabs, type SubTabDef } from "@/components/subtabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, postJson } from "@/lib/api";
import { fmtShort } from "@/lib/format";

type Svc = "play" | "admob" | "adsense" | "search" | "meta" | "ai" | "gcp";
type Entry<T> = { at?: string; ms?: number; data: T | null; error: string | null; errorAt?: string; expired?: boolean } | null;
type Issue = { title: string; summary: string; evidence: string[]; howToFix?: string; url: string };
type PlayApp = {
  pkg: string;
  name: string;
  managed: string;
  last: string;
  sections: Record<string, string[]>;
  publishBtn: string | null;
  sendBtn: string | null;
  rejected: boolean;
  error?: string;
  issues: Issue[];
  setup?: { sections?: { name: string; progress: string; done: string[]; todo: string[] }[]; error?: string };
};
type AdmobApp = { name: string; appId: string; pkg: string | null; status: string; units: number; unitList?: { name: string; unitId: string; format: string }[] };
type AdsenseSite = { site: string; status: string; details: string; adsTxt: string; updated: string; autoOptimise: string; autoAds: string };
type SearchSite = { property: string; type: string; sitemaps?: { sitemap: string; status: string; submitted: string; lastRead: string; pages: string }[] | { error: string } };
type MetaApp = { name: string; id: string; mode: string };
type Gpc = {
  services: Record<Svc, Entry<any>>;
  running: Svc | null;
  step: string | null;
  queue: Svc[];
  job: { id: string; label: string } | null;
  jobsQueued: number;
  jobs: (Omit<GpcJob, "lines"> & { last: string })[];
};

const LABEL: Record<Svc, string> = { play: "Play Console", admob: "AdMob", adsense: "AdSense", search: "Search Console", meta: "Meta for Developers", ai: "AI Studio (Gemini API key)", gcp: "Google Cloud / Firebase" };
// which account each service signs in with (one Google account for the four Google products)
// ai and gcp have no browser login: they use the gcloud CLI login on the server
const SITE: Record<Svc, "google" | "facebook" | null> = { play: "google", admob: "google", adsense: "google", search: "google", meta: "facebook", ai: null, gcp: null };

function useGpc(active: boolean) {
  return useQuery({
    queryKey: ["gpc"],
    queryFn: () => api<Gpc>("/api/gpc"),
    refetchInterval: (q) => (!active ? false : q.state.data?.running || q.state.data?.queue.length ? 3000 : 60000),
  });
}

/** Header kartu tiap layanan: kapan terakhir dibaca, tombol Muat ulang, status antrean, error/sesi habis. */
function ServiceCard<T>({ svc, active, children, description }: { svc: Svc; active: boolean; description: ReactNode; children: (data: T) => ReactNode }) {
  const qc = useQueryClient();
  const q = useGpc(active);
  const refresh = useMutation({ mutationFn: () => postJson("/api/gpc/refresh", { service: svc }), onSuccess: () => qc.invalidateQueries({ queryKey: ["gpc"] }) });
  const e: Entry<T> = q.data?.services[svc] ?? null;
  const running = q.data?.running === svc, queued = q.data?.queue.includes(svc);
  const busyNote = running
    ? `Sedang membaca${q.data?.step ? ` (${q.data.step})` : ""}…`
    : queued
      ? `Antre di belakang ${q.data?.running ? LABEL[q.data.running] : q.data?.job ? q.data.job.label : "layanan lain"}`
      : null;
  return (
    <div className="flex flex-col gap-5">
      <ErrorNote>{q.error?.message || refresh.error?.message}</ErrorNote>
      <Card className="gap-3 pb-3">
        <CardHeader>
          <div className="min-w-0">
            <CardTitle>{LABEL[svc]}</CardTitle>
            <CardDescription className="mt-1.5">
              {description}
              {e?.at && ` · dibaca ${fmtShort(e.at)}${e.ms ? ` (${Math.round(e.ms / 1000)} dtk)` : ""}`}
            </CardDescription>
            {busyNote && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-warning">
                <span className="size-1.5 animate-pulse rounded-full bg-warning" />
                {busyNote}
              </p>
            )}
          </div>
          <CardAction className="flex items-center gap-2">
            {SITE[svc] && (
              <GpcLogin site={SITE[svc]!} variant={e?.expired ? "outline-destructive" : "outline"}>
                Login {SITE[svc] === "google" ? "Google" : "Facebook"}
              </GpcLogin>
            )}
            <RefreshButton busy={running || queued || refresh.isPending} onClick={() => refresh.mutate()} />
          </CardAction>
        </CardHeader>
        {e?.error && (
          <CardContent>
            <ErrText>
              {e.expired
                ? SITE[svc]
                  ? `Sesi ${SITE[svc] === "google" ? "Google" : "Facebook"} habis: tekan Login ${SITE[svc] === "google" ? "Google" : "Facebook"} di atas (${e.error})`
                  : `Login gcloud habis: jalankan ~/google-cloud-sdk/bin/gcloud auth login --no-launch-browser di Terminal (${e.error})`
                : `Gagal dibaca ${fmtShort(e.errorAt)}: ${e.error}`}
              {e.data ? " · data di bawah dari pembacaan terakhir yang berhasil" : ""}
            </ErrText>
          </CardContent>
        )}
        <CardContent className="px-2 sm:px-3">
          {!q.data && <div className="h-40 animate-pulse rounded-lg bg-muted" />}
          {q.data && !e?.data && <p className="px-2 py-6 text-center text-sm text-muted-foreground">{busyNote || "Belum pernah dibaca. Tekan Muat ulang."}</p>}
          {e?.data && children(e.data)}
          <JobList jobs={q.data?.jobs || []} prefix={`${svc}.`} />
        </CardContent>
      </Card>
    </div>
  );
}

const SECTION_LABEL: Record<string, string> = {
  "Changes ready to publish": "Siap dipublish",
  "Changes in review": "Sedang ditinjau",
  "Changes not yet sent for review": "Belum dikirim review",
  "Changes not yet submitted for review": "Belum dikirim review",
  "Changes rejected": "Ditolak",
};

function PlayPage({ active }: { active: boolean }) {
  return (
    <ServiceCard<PlayApp[]> svc="play" active={active} description="Status publikasi, policy issue, dan checklist sebelum rilis per app">
      {(apps) => (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>App</TableHead>
              <TableHead className="hidden sm:table-cell">Perubahan</TableHead>
              <TableHead className="hidden md:table-cell">Policy issue</TableHead>
              <TableHead className="hidden lg:table-cell">Setup</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!apps.length && <TableEmpty cols={4}>Tidak ada app</TableEmpty>}
            {apps.map((a) => {
              const todo = (a.setup?.sections || []).filter((s) => s.todo.length);
              return (
                <TableRow key={a.pkg}>
                  <TableCell className="min-w-44 align-top">
                    <p className="font-medium">{a.name}</p>
                    <p className="text-xs text-muted-foreground">{a.pkg}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Publish terakhir {a.last || "—"} · managed publishing {a.managed}
                    </p>
                    <ExtLink href={`https://play.google.com/store/apps/details?id=${a.pkg}`}>Play Store</ExtLink>
                    <ErrText>{a.error}</ErrText>
                    {/* phones: only this column is shown, so the rest of the row comes under the app */}
                    <div className="mt-2 flex flex-col gap-1.5 sm:hidden">
                      <PlayChanges a={a} />
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant={a.issues.length ? "destructive" : "success"}>{a.issues.length ? `${a.issues.length} policy issue` : "Tanpa policy issue"}</Badge>
                        <Badge variant={todo.length ? "warning" : "success"}>{todo.length ? `Setup: ${todo.map((t) => t.name).join(", ")}` : "Setup lengkap"}</Badge>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden align-top sm:table-cell">
                    <PlayChanges a={a} />
                  </TableCell>
                  <TableCell className="hidden max-w-80 align-top md:table-cell">
                    {!a.issues.length ? (
                      <Badge variant="success">Tidak ada</Badge>
                    ) : (
                      a.issues.map((x) => (
                        <div key={x.url + x.title} className="mb-1.5">
                          <a href={x.url} target="_blank" rel="noopener" className="text-sm font-medium text-destructive hover:underline">
                            {x.title}
                          </a>
                          <p className="text-xs text-muted-foreground">{x.summary}</p>
                        </div>
                      ))
                    )}
                  </TableCell>
                  <TableCell className="hidden max-w-80 align-top lg:table-cell">
                    {a.setup?.error ? (
                      <ErrText>{a.setup.error}</ErrText>
                    ) : !todo.length ? (
                      <Badge variant="success">Lengkap</Badge>
                    ) : (
                      todo.map((s) => (
                        <div key={s.name} className="mb-1.5">
                          <p className="text-sm font-medium">
                            {s.name} <span className="text-xs font-normal text-muted-foreground">{s.progress}</span>
                          </p>
                          <p className="text-xs text-muted-foreground">{s.todo.join(" · ")}</p>
                        </div>
                      ))
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </ServiceCard>
  );
}

function PlayChanges({ a }: { a: PlayApp }) {
  const pending = Object.entries(a.sections || {}).filter(([, v]) => v.length);
  return (
    <div>
      {!pending.length && <Badge variant="success">Tidak ada yang tertunda</Badge>}
      {pending.map(([k, v]) => (
        <div key={k} className="mb-1.5">
          <Badge variant={k === "Changes rejected" ? "destructive" : k === "Changes ready to publish" ? "warning" : "secondary"}>{SECTION_LABEL[k] || k}</Badge>
          <p className="mt-0.5 max-w-72 text-xs text-muted-foreground">{v.slice(0, 4).join(" · ")}</p>
        </div>
      ))}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <GpcAction action="play.publish" params={{ pkg: a.pkg }} disabled={!a.publishBtn} title={`Publish perubahan · ${a.name}`} description={a.publishBtn ? `Menekan "${a.publishBtn}" di Publishing overview.` : "Tidak ada perubahan yang siap dipublish."}>
          Publish
        </GpcAction>
        <GpcAction action="play.send-review" params={{ pkg: a.pkg }} disabled={!a.sendBtn} title={`Kirim review · ${a.name}`} description={a.sendBtn ? `Menekan "${a.sendBtn}".` : "Tidak ada perubahan yang menunggu dikirim."}>
          Kirim review
        </GpcAction>
        <GpcAction
          action="play.managed"
          params={{ pkg: a.pkg, value: a.managed === "on" ? "off" : "on" }}
          title={`Managed publishing ${a.managed === "on" ? "off" : "on"} · ${a.name}`}
          description={a.managed === "on" ? "Off: perubahan yang disetujui Google langsung dipublish otomatis." : "On: perubahan yang disetujui menunggu Anda menekan Publish."}
        >
          Managed {a.managed === "on" ? "off" : "on"}
        </GpcAction>
      </div>
    </div>
  );
}

function AdmobPage({ active }: { active: boolean }) {
  return (
    <ServiceCard<AdmobApp[]> svc="admob" active={active} description="App AdMob dan ad unit-nya">
      {(apps) => (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>App</TableHead>
              <TableHead className="hidden sm:table-cell">Status</TableHead>
              <TableHead className="hidden sm:table-cell">Ad unit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!apps.length && <TableEmpty cols={3}>Tidak ada app</TableEmpty>}
            {apps.map((a) => (
              <TableRow key={a.appId}>
                <TableCell className="min-w-44 align-top">
                  <p className="font-medium">{a.name}</p>
                  <p className="text-xs text-muted-foreground">{a.pkg || "tidak terhubung ke Play"}</p>
                  <p className="font-mono text-xs break-all text-muted-foreground">{a.appId}</p>
                  <div className="mt-2 flex flex-col gap-1.5 sm:hidden">
                    <Badge variant={/Ready|enabled/i.test(a.status) ? "success" : "warning"} className="whitespace-normal">
                      {a.status}
                    </Badge>
                    <AdmobUnits a={a} />
                  </div>
                </TableCell>
                <TableCell className="hidden align-top sm:table-cell">
                  <Badge variant={/Ready|enabled/i.test(a.status) ? "success" : "warning"}>{a.status}</Badge>
                </TableCell>
                <TableCell className="hidden align-top sm:table-cell">
                  <AdmobUnits a={a} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ServiceCard>
  );
}

function AdmobUnits({ a }: { a: AdmobApp }) {
  return (
    <div>
      {(a.unitList || []).map((u) => (
        <div key={u.unitId} className="mb-1">
          <p className="text-sm">
            {u.name} <span className="text-xs text-muted-foreground">· {u.format}</span>
          </p>
          <p className="font-mono text-xs break-all text-muted-foreground">{u.unitId}</p>
        </div>
      ))}
      {!a.unitList?.length && <span className="text-sm text-muted-foreground">{a.units} unit</span>}
    </div>
  );
}

function AdsensePage({ active }: { active: boolean }) {
  return (
    <ServiceCard<AdsenseSite[]> svc="adsense" active={active} description="Situs AdSense: status peninjauan, ads.txt, iklan otomatis">
      {(sites) => (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Situs</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden sm:table-cell">ads.txt</TableHead>
              <TableHead className="hidden md:table-cell">Auto ads · Auto optimize</TableHead>
              <TableHead className="hidden sm:table-cell">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!sites.length && <TableEmpty cols={5}>Tidak ada situs</TableEmpty>}
            {sites.map((s) => [
              <TableRow key={s.site}>
                <TableCell className="align-top">
                  <ExtLink href={`https://${s.site}`} className="text-sm">
                    {s.site}
                  </ExtLink>
                  <p className="text-xs text-muted-foreground">diperbarui {s.updated}</p>
                </TableCell>
                <TableCell className="align-top">
                  <Badge variant={/Ready/i.test(s.status) && !/Getting/i.test(s.status) ? "success" : /Requires|Needs|attention/i.test(s.status) ? "destructive" : "warning"}>{s.status}</Badge>
                  {s.details && <p className="mt-0.5 max-w-64 text-xs text-muted-foreground">{s.details}</p>}
                </TableCell>
                <TableCell className="hidden align-top sm:table-cell">
                  <Badge variant={/Authorized/i.test(s.adsTxt) ? "success" : "warning"}>{s.adsTxt || "—"}</Badge>
                </TableCell>
                <TableCell className="hidden align-top text-sm md:table-cell">
                  {s.autoAds} · {s.autoOptimise}
                </TableCell>
                <TableCell className="hidden align-top sm:table-cell">
                  <AdsenseActions s={s} />
                </TableCell>
              </TableRow>,
              // phones: the buttons get a full-width row of their own instead of a squeezed column
              <TableRow key={`${s.site}-actions`} className="sm:hidden">
                <TableCell colSpan={2} className="pt-0">
                  <AdsenseActions s={s} />
                </TableCell>
              </TableRow>,
            ])}
          </TableBody>
        </Table>
      )}
    </ServiceCard>
  );
}

function AdsenseActions({ s }: { s: AdsenseSite }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <GpcAction action="adsense.check" params={{ domain: s.site }} readOnly title={`Cek kode AdSense · ${s.site}`} description="Membuka situs seperti browser, Googlebot dan crawler AdSense: kode iklan, CSP, ads.txt.">
        Cek situs
      </GpcAction>
      <GpcAction action="adsense.verify" params={{ domain: s.site }} title={`Verifikasi kepemilikan · ${s.site}`} description="Menekan Verify di AdSense (metode: meta tag google-adsense-account).">
        Verifikasi
      </GpcAction>
      <GpcAction action="adsense.request-review" params={{ domain: s.site }} title={`Minta peninjauan · ${s.site}`} description="Mengirim situs untuk ditinjau AdSense.">
        Minta review
      </GpcAction>
      <GpcAction
        action="adsense.auto-optimize"
        params={{ domain: s.site, value: /on/i.test(s.autoOptimise) ? "off" : "on" }}
        title={`Auto optimize ${/on/i.test(s.autoOptimise) ? "off" : "on"} · ${s.site}`}
        description="Eksperimen format iklan otomatis dari AdSense."
      >
        Auto optimize {/on/i.test(s.autoOptimise) ? "off" : "on"}
      </GpcAction>
    </div>
  );
}

function SearchPage({ active }: { active: boolean }) {
  return (
    <ServiceCard<SearchSite[]> svc="search" active={active} description="Properti Search Console dan status sitemap">
      {(sites) => (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="hidden sm:table-cell">Properti</TableHead>
              <TableHead>Sitemap</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!sites.length && <TableEmpty cols={2}>Tidak ada properti</TableEmpty>}
            {sites.map((s) => (
              <TableRow key={s.property}>
                <TableCell className="hidden min-w-40 align-top sm:table-cell">
                  <p className="font-medium break-all">{s.property}</p>
                  <p className="text-xs text-muted-foreground">{s.type === "domain" ? "Domain" : "URL prefix"}</p>
                </TableCell>
                <TableCell className="align-top">
                  <p className="mb-1.5 font-medium break-all sm:hidden">
                    {s.property} <span className="text-xs font-normal text-muted-foreground">· {s.type === "domain" ? "Domain" : "URL prefix"}</span>
                  </p>
                  {!Array.isArray(s.sitemaps) ? (
                    <ErrText>{s.sitemaps?.error || "—"}</ErrText>
                  ) : !s.sitemaps.length ? (
                    <span className="text-sm text-muted-foreground">Belum ada sitemap</span>
                  ) : (
                    s.sitemaps.map((m) => (
                      <div key={m.sitemap} className="mb-1.5">
                        <div className="float-right">
                          <GpcAction action="search.sitemap-add" params={{ url: m.sitemap }} title="Kirim ulang sitemap" description={m.sitemap}>
                            Kirim ulang
                          </GpcAction>
                        </div>
                        <ExtLink href={m.sitemap} className="text-sm break-all whitespace-normal">
                          {m.sitemap}
                        </ExtLink>
                        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <Badge variant={/Success/i.test(m.status) ? "success" : /Couldn't|error/i.test(m.status) ? "destructive" : "secondary"}>{m.status}</Badge>
                          dikirim {m.submitted} · dibaca {m.lastRead || "—"} · {m.pages} halaman
                        </p>
                      </div>
                    ))
                  )}
                  <UrlTools property={s} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ServiceCard>
  );
}

/** Satu URL di properti ini: inspeksi, request indexing, atau kirim sebagai sitemap. */
function UrlTools({ property }: { property: SearchSite }) {
  const base = property.type === "domain" ? `https://${property.property}/` : property.property;
  const [url, setUrl] = useState(base);
  const ok = /^https?:\/\/\S+$/.test(url);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t pt-2">
      <Input value={url} onChange={(e) => setUrl(e.target.value.trim())} className="h-7 min-w-52 flex-1 text-xs" aria-label={`URL di ${property.property}`} />
      <GpcAction action="search.inspect" params={{ url }} readOnly disabled={!ok} title="Inspeksi URL" description={url}>
        Inspeksi
      </GpcAction>
      <GpcAction action="search.request-index" params={{ url }} disabled={!ok} title="Request indexing" description={`${url} · Google membatasi sekitar 10 permintaan per hari.`}>
        Request indexing
      </GpcAction>
      <GpcAction action="search.sitemap-add" params={{ url }} disabled={!ok || !/\.xml($|\?)/.test(url)} title="Kirim sitemap" description={url}>
        Kirim sitemap
      </GpcAction>
    </div>
  );
}

function MetaPage({ active }: { active: boolean }) {
  return (
    <ServiceCard<MetaApp[]> svc="meta" active={active} description="App di developers.facebook.com · Reels Andai Kereta ada di Sosmed → Facebook">
      {(apps) => (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>App</TableHead>
              <TableHead className="hidden sm:table-cell">App ID</TableHead>
              <TableHead>Mode</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!apps.length && <TableEmpty cols={3}>Tidak ada app</TableEmpty>}
            {apps.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="align-top font-medium">
                  <ExtLink href={`https://developers.facebook.com/apps/${a.id}/dashboard/`} className="text-sm">
                    {a.name}
                  </ExtLink>
                  <p className="font-mono text-xs font-normal text-muted-foreground sm:hidden">{a.id}</p>
                </TableCell>
                <TableCell className="hidden align-top font-mono text-xs sm:table-cell">{a.id}</TableCell>
                <TableCell className="align-top">
                  <Badge variant={/Live|Published/i.test(a.mode) ? "success" : "secondary"}>{a.mode}</Badge>
                  <div className="mt-1.5">
                    <GpcAction
                      action="meta.live"
                      params={{ id: a.id, value: /Live|Published/i.test(a.mode) ? "off" : "on" }}
                      title={`${/Live|Published/i.test(a.mode) ? "Kembalikan ke Development" : "Jadikan Live"} · ${a.name}`}
                      description="Live butuh Privacy Policy URL yang bisa dibuka, Data deletion URL, kategori dan ikon (Settings → Basic)."
                    >
                      {/Live|Published/i.test(a.mode) ? "Development" : "Live"}
                    </GpcAction>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ServiceCard>
  );
}

type AiProject = { id: string; name: string; gemini: boolean; billing: boolean | null; keys: number | null };
type AiKey = {
  project: string;
  uid: string;
  name: string;
  created: string;
  deleted: string | null;
  gemini: boolean;
  targets: string[];
  appRestriction: string | null;
  unrestricted: boolean;
  usage7d: { requests: number; errors: number; services: Record<string, number> } | null;
};
type AiUsage = { project: string; name: string; gemini: boolean; days: number; reportUrl: string | null; error?: string; models: { model: string; input: number; output: number }[] };
const num = (n: number) => n.toLocaleString("id-ID");

function AiPage({ active }: { active: boolean }) {
  return (
    <ServiceCard<{ projects: AiProject[]; keys: AiKey[]; usage?: AiUsage[] | { error: string } }> svc="ai" active={active} description="API key Gemini dan key Google Cloud lain di semua project, lewat Google Cloud API (login gcloud)">
      {({ projects, keys, usage }) => (
        <>
          <AiUsageCard usage={usage} />
          <AiContent projects={projects} keys={keys} />
        </>
      )}
    </ServiceCard>
  );
}

/** Token Gemini per model untuk project yang billing-nya aktif (Cloud Monitoring); biaya rupiah/dolar ada di laporan Cloud Billing. */
function AiUsageCard({ usage }: { usage?: AiUsage[] | { error: string } }) {
  if (!usage) return null;
  if (!Array.isArray(usage)) return <ErrText>{`Pemakaian Gemini tidak terbaca: ${usage.error}`}</ErrText>;
  return (
    <div className="mx-2 mb-4 rounded-lg border p-3">
      <p className="text-sm font-medium">Pemakaian Gemini · project dengan billing aktif · {usage[0]?.days ?? 30} hari terakhir</p>
      <p className="mb-2 text-xs text-muted-foreground">Jumlah token dari Cloud Monitoring. Biaya dalam rupiah/dolar ada di laporan Cloud Billing (link per project).</p>
      {!usage.length && <p className="text-sm text-muted-foreground">Tidak ada project dengan billing aktif.</p>}
      {usage.map((p) => {
        const total = p.models.reduce((t, m) => ({ input: t.input + m.input, output: t.output + m.output }), { input: 0, output: 0 });
        return (
          <div key={p.project} className="border-t py-2 first:border-t-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">
                {p.name} <span className="font-mono text-[11px] font-normal text-muted-foreground">{p.project}</span>
              </p>
              <ExtLink href={p.reportUrl}>Laporan biaya</ExtLink>
            </div>
            {!p.gemini && <p className="text-xs text-muted-foreground">Gemini API tidak aktif</p>}
            {p.error && <ErrText>{p.error}</ErrText>}
            {p.gemini && !p.error && !p.models.length && <p className="text-xs text-muted-foreground">Belum ada pemakaian Gemini</p>}
            {p.models.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Model</TableHead>
                    <TableHead className="text-right">Input</TableHead>
                    <TableHead className="text-right">Output</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.models.map((m) => (
                    <TableRow key={m.model}>
                      <TableCell className="font-mono text-xs">{m.model}</TableCell>
                      <TableCell className="tabular text-right text-sm">{num(m.input)}</TableCell>
                      <TableCell className="tabular text-right text-sm">{num(m.output)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="text-xs font-medium">Total token</TableCell>
                    <TableCell className="tabular text-right text-sm font-medium">{num(total.input)}</TableCell>
                    <TableCell className="tabular text-right text-sm font-medium">{num(total.output)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AiContent({ projects, keys }: { projects: AiProject[]; keys: AiKey[] }) {
  const gemini = projects.filter((p) => p.gemini);
  const [project, setProject] = useState(gemini[0]?.id || "");
  const [name, setName] = useState("");
  const live = keys.filter((k) => !k.deleted), deleted = keys.filter((k) => k.deleted);
  const pname = (id: string) => projects.find((p) => p.id === id)?.name || id;
  return (
    <div className="flex flex-col gap-4">
      <div className="mx-2 rounded-lg border p-3">
        <p className="mb-2 text-sm font-medium">Buat API key Gemini</p>
        <div className="flex flex-wrap items-center gap-2">
          <select value={project} onChange={(e) => setProject(e.target.value)} className="h-7 w-full min-w-0 rounded-md border bg-background px-2 text-xs sm:w-auto" aria-label="Project">
            {gemini.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.id}){p.billing ? " · berbayar" : " · Free tier"}
              </option>
            ))}
          </select>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama key, mis. whatif-tts" maxLength={63} className="h-7 min-w-40 flex-1 text-xs sm:w-52 sm:flex-none" />
          <GpcAction
            action="ai.create"
            params={{ project, name }}
            disabled={!project || !name.trim()}
            title={`Buat API key "${name}"`}
            description={`Di ${pname(project)}, hanya untuk Gemini API. Nilai key tampil sekali di output; simpan di tempat aman.`}
          >
            Buat key
          </GpcAction>
        </div>
        {!gemini.length && <p className="mt-1 text-xs text-muted-foreground">Belum ada project dengan Gemini API aktif.</p>}
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Key</TableHead>
            <TableHead className="hidden sm:table-cell">Pembatasan</TableHead>
            <TableHead className="hidden text-right sm:table-cell">7 hari</TableHead>
            <TableHead className="hidden md:table-cell">Aksi</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {!live.length && <TableEmpty cols={4}>Tidak ada API key</TableEmpty>}
          {live.map((k) => {
            const used = Object.keys(k.usage7d?.services || {});
            const badge = k.unrestricted ? (
              <Badge variant="destructive">Tanpa pembatasan API</Badge>
            ) : k.gemini ? (
              <Badge variant="success">Gemini API</Badge>
            ) : (
              <Badge variant="secondary">{k.targets.length} API</Badge>
            );
            const usage = k.usage7d ? `${num(k.usage7d.requests)} request${k.usage7d.errors ? ` · ${num(k.usage7d.errors)} error` : ""}` : "—";
            const actions = (
              <div className="flex flex-wrap gap-1.5">
                <GpcAction action="ai.key-string" params={{ project: k.project, uid: k.uid }} readOnly title={`Nilai key · ${k.name}`} description="Jangan bagikan atau simpan key di repo publik.">
                  Tampilkan key
                </GpcAction>
                {k.unrestricted && (
                  <GpcAction
                    action="ai.restrict"
                    params={{ project: k.project, uid: k.uid, services: (used.length ? used : ["generativelanguage.googleapis.com"]).join(",") }}
                    title={`Batasi key · ${k.name}`}
                    description={used.length ? `Hanya izinkan API yang dipakai 7 hari terakhir: ${used.join(", ")}.` : "Belum dipakai 7 hari terakhir: dibatasi ke Gemini API. Pastikan key ini memang untuk Gemini."}
                  >
                    Batasi
                  </GpcAction>
                )}
                <GpcAction action="ai.delete" params={{ project: k.project, uid: k.uid }} variant="outline-destructive" title={`Hapus key · ${k.name}`} description="Aplikasi yang memakai key ini berhenti bekerja. Bisa dipulihkan dalam 30 hari.">
                  Hapus
                </GpcAction>
              </div>
            );
            return (
              <TableRow key={k.uid}>
                <TableCell className="min-w-44 align-top">
                  <p className="font-medium">{k.name || "(tanpa nama)"}</p>
                  <p className="text-xs text-muted-foreground">
                    {pname(k.project)} · dibuat {k.created}
                  </p>
                  <p className="font-mono text-[11px] break-all text-muted-foreground">{k.uid}</p>
                  <div className="mt-2 flex flex-col gap-1.5 sm:hidden">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {badge}
                      <span className="text-xs text-muted-foreground">{usage}</span>
                    </div>
                    {actions}
                  </div>
                  <div className="mt-2 hidden sm:block md:hidden">{actions}</div>
                </TableCell>
                <TableCell className="hidden align-top sm:table-cell">
                  {badge}
                  {k.appRestriction && <p className="mt-0.5 text-xs text-muted-foreground">+ {k.appRestriction.replace("KeyRestrictions", "")}</p>}
                </TableCell>
                <TableCell className="tabular hidden text-right align-top text-sm sm:table-cell">{usage}</TableCell>
                <TableCell className="hidden align-top md:table-cell">{actions}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {deleted.length > 0 && (
        <div className="mx-2 rounded-lg border p-3">
          <p className="mb-1.5 text-sm font-medium">Terhapus (bisa dipulihkan 30 hari)</p>
          {deleted.map((k) => (
            <div key={k.uid} className="flex flex-wrap items-center gap-2 py-1 text-sm">
              <span>{k.name}</span>
              <span className="text-xs text-muted-foreground">
                {pname(k.project)} · dihapus {k.deleted}
              </span>
              <GpcAction action="ai.restore" params={{ project: k.project, uid: k.uid }} title={`Pulihkan key · ${k.name}`}>
                Pulihkan
              </GpcAction>
            </div>
          ))}
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Project</TableHead>
            <TableHead>Gemini API</TableHead>
            <TableHead className="hidden sm:table-cell">Billing</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {projects.map((p) => (
            <TableRow key={p.id}>
              <TableCell className="align-top">
                <p className="text-sm font-medium">{p.name}</p>
                <p className="font-mono text-[11px] text-muted-foreground">{p.id}</p>
                <p className="text-xs text-muted-foreground sm:hidden">
                  {p.billing == null ? "billing ?" : p.billing ? "billing aktif" : "tanpa billing"} · {p.keys ?? "?"} key
                </p>
              </TableCell>
              <TableCell className="align-top">
                <Badge variant={p.gemini ? "success" : "outline"}>{p.gemini ? (p.billing ? "Aktif · berbayar" : "Aktif · Free tier") : "Tidak aktif"}</Badge>
              </TableCell>
              <TableCell className="hidden align-top text-sm sm:table-cell">
                {p.billing == null ? "?" : p.billing ? "Aktif" : "Tidak"} · {p.keys ?? "?"} key
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

type GcpApp = { platform: "android" | "ios" | "web"; appId: string; name: string; id: string; sha?: string[] };
type GcpInfo = {
  error?: string;
  billing?: boolean | null;
  enabledApis: number;
  apps: GcpApp[];
  auth: { methods: string[]; authorizedDomains: string[]; users: number | null; _error?: string };
  firestore: { id: string; location: string }[];
  realtimeDatabase: { url: string; state: string }[];
};
type GcpProject = { id: string; name: string; number: string; created: string; billing: boolean | null; firebase: boolean; info?: GcpInfo };

function GcpPage({ active }: { active: boolean }) {
  return (
    <ServiceCard<GcpProject[]> svc="gcp" active={active} description="Project Google Cloud dan Firebase lewat Google Cloud API (login gcloud)">
      {(projects) => <GcpContent projects={projects} />}
    </ServiceCard>
  );
}

const billingText = (b: boolean | null) => (b == null ? "billing ?" : b ? "billing aktif" : "tanpa billing");

function GcpContent({ projects }: { projects: GcpProject[] }) {
  const firebase = projects.filter((p) => p.firebase);
  const [sel, setSel] = useState(firebase[0]?.id || "");
  const p = firebase.find((x) => x.id === sel);
  return (
    <div className="flex flex-col gap-4">
      <GcpCreate />
      {firebase.length > 0 && (
        <div className="mx-2 rounded-lg border p-3">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Project Firebase</p>
            <NativeSelect value={sel} onChange={(e) => setSel(e.target.value)} aria-label="Project Firebase" className="w-full sm:w-auto">
              {firebase.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({x.id})
                </option>
              ))}
            </NativeSelect>
            {p && <ExtLink href={`https://console.firebase.google.com/project/${p.id}/overview`}>Firebase console</ExtLink>}
          </div>
          {p && <GcpFirebase key={p.id} p={p} />}
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Project</TableHead>
            <TableHead className="hidden sm:table-cell">Billing</TableHead>
            <TableHead>Aksi</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {!projects.length && <TableEmpty cols={3}>Tidak ada project</TableEmpty>}
          {projects.map((x) => (
            <TableRow key={x.id}>
              <TableCell className="align-top">
                <p className="text-sm font-medium">
                  {x.name} {x.firebase && <Badge variant="secondary">Firebase</Badge>}
                </p>
                <p className="font-mono text-[11px] break-all text-muted-foreground">{x.id}</p>
                <p className="text-xs text-muted-foreground">
                  dibuat {x.created}
                  <span className="sm:hidden"> · {billingText(x.info?.billing ?? x.billing)}</span>
                </p>
              </TableCell>
              <TableCell className="hidden align-top text-sm sm:table-cell">{billingText(x.info?.billing ?? x.billing)}</TableCell>
              <TableCell className="align-top">
                <div className="flex flex-wrap gap-1.5">
                  <GpcLogs project={x.id} />
                  <ExtLink href={`https://console.cloud.google.com/welcome?project=${x.id}`}>Console</ExtLink>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function GcpCreate() {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [fb, setFb] = useState(true);
  const okId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id);
  return (
    <div className="mx-2 rounded-lg border p-3">
      <p className="mb-2 text-sm font-medium">Buat project baru</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input value={id} onChange={(e) => setId(e.target.value.toLowerCase())} placeholder="ID project" maxLength={30} className="h-7 min-w-40 flex-1 font-mono text-xs sm:w-48 sm:flex-none" aria-label="ID project" />
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama, mis. Laci" maxLength={30} className="h-7 min-w-32 flex-1 text-xs sm:w-40 sm:flex-none" aria-label="Nama project" />
        <label className="flex items-center gap-1.5 text-xs">
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={fb} onChange={(e) => setFb(e.target.checked)} />
          Tambah Firebase
        </label>
        <GpcAction
          action="gcp.create"
          params={{ project: id, name: name.trim(), firebase: fb ? "yes" : "" }}
          disabled={!okId || name.trim().length < 4}
          title={`Buat project ${id}`}
          description="ID project tidak bisa diganti dan tidak bisa dipakai ulang. Kuota akun biasanya ±10–12 project; project yang dihapus tetap terhitung 30 hari."
        >
          Buat project
        </GpcAction>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">ID 6–30 karakter: huruf kecil, angka, tanda -, diawali huruf. Nama 4–30 karakter.</p>
    </div>
  );
}

function GcpFirebase({ p }: { p: GcpProject }) {
  const i = p.info;
  const [pkg, setPkg] = useState("");
  const [appName, setAppName] = useState("");
  const [path, setPath] = useState("");
  const [topic, setTopic] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  if (!i) return <p className="text-sm text-muted-foreground">Detail belum dibaca. Tekan Muat ulang.</p>;
  if (i.error) return <ErrText>{i.error}</ErrText>;
  const android = i.apps.filter((a) => a.platform === "android");
  const row = (k: string, v: ReactNode) => (
    <div className="flex flex-wrap gap-x-3 border-t py-1.5 text-sm first:border-t-0">
      <span className="w-32 shrink-0 text-muted-foreground">{k}</span>
      <span className="min-w-0 flex-1 break-words">{v}</span>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <div>
        {row("Billing", billingText(i.billing ?? p.billing).replace("tanpa billing", "tanpa billing (Spark, gratis)"))}
        {row("Auth", i.auth._error ? <ErrText>{i.auth._error}</ErrText> : `${i.auth.users ?? "?"} pengguna · ${i.auth.methods.join(", ") || "belum ada metode login"}`)}
        {row("Domain login", i.auth.authorizedDomains?.join(", ") || "—")}
        {row("Firestore", i.firestore.map((d) => `${d.id} · ${d.location}`).join(", ") || "—")}
        {row("Realtime DB", i.realtimeDatabase.map((d) => `${d.url} · ${d.state === "DISABLED" ? "nonaktif" : d.state}`).join(", ") || "—")}
        {row("API aktif", i.enabledApis)}
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium">App</p>
        {!i.apps.length && <p className="text-xs text-muted-foreground">Belum ada app.</p>}
        {i.apps.map((a) => (
          <GcpAppRow key={a.appId} project={p.id} a={a} />
        ))}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Input value={pkg} onChange={(e) => setPkg(e.target.value.trim())} placeholder="Package, mis. com.gitgit.app" className="h-7 min-w-44 flex-1 font-mono text-xs sm:w-56 sm:flex-none" aria-label="Package Android" />
          <Input value={appName} onChange={(e) => setAppName(e.target.value)} placeholder="Nama app" maxLength={60} className="h-7 min-w-32 flex-1 text-xs sm:w-40 sm:flex-none" aria-label="Nama app" />
          <GpcAction action="gcp.add-android" params={{ project: p.id, package: pkg, name: appName.trim() }} disabled={!/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(pkg)} title={`Daftarkan ${pkg}`} description="Package harus sama dengan applicationId di build.gradle; tidak bisa diganti setelah didaftarkan.">
            Tambah app Android
          </GpcAction>
        </div>
        {android.length > 0 && <p className="mt-1 text-xs text-muted-foreground">google-services.json: ./run.sh gcp android-config &lt;app-id&gt; --project {p.id} di Terminal.</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p className="w-full text-sm font-medium">Data</p>
        <GpcAction action="gcp.users" params={{ project: p.id }} readOnly title={`Pengguna Auth · ${p.name}`} description="Email ditampilkan sebagian.">
          Lihat pengguna
        </GpcAction>
        <Input value={path} onChange={(e) => setPath(e.target.value.trim())} placeholder="Path, mis. users (kosong = semua)" className="h-7 min-w-44 flex-1 font-mono text-xs sm:w-64 sm:flex-none" aria-label="Path Firestore" />
        <GpcAction action="gcp.firestore" params={{ project: p.id, path }} readOnly title={`Firestore · ${path || "koleksi"}`} description="Isi dokumen tampil apa adanya (bisa memuat data pribadi pengguna).">
          Buka Firestore
        </GpcAction>
      </div>

      <div>
        <p className="mb-1.5 text-sm font-medium">Push notifikasi (FCM)</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input value={topic} onChange={(e) => setTopic(e.target.value.trim())} placeholder="Topic" className="h-7 min-w-40 flex-1 font-mono text-xs sm:w-52 sm:flex-none" aria-label="Topic" />
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Judul" maxLength={100} className="h-7 min-w-32 flex-1 text-xs sm:w-44 sm:flex-none" aria-label="Judul" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Isi pesan" maxLength={500} className="h-7 min-w-40 flex-1 text-xs" aria-label="Isi" />
          <GpcAction
            action="gcp.fcm"
            params={{ project: p.id, topic, title: title.trim(), text: text.trim() }}
            disabled={!topic || !title.trim() || !text.trim()}
            title={`Push ke topic ${topic}`}
            description={`Pratinjau hanya memvalidasi pesan di Google. Kalau dijalankan, notifikasi langsung muncul di HP semua pelanggan topic ini.${/^konten-baru-(film|series|anime)$/.test(topic) ? " Dikirim dalam format push konten baru app WEBUNIME (ikut setelan on/off di app)." : ""}`}
          >
            Kirim push
          </GpcAction>
        </div>
      </div>
    </div>
  );
}

function GcpAppRow({ project, a }: { project: string; a: GcpApp }) {
  const [hash, setHash] = useState("");
  const h = hash.replace(/:/g, "").toLowerCase();
  return (
    <div className="border-t py-2 first:border-t-0">
      <p className="text-sm">
        <Badge variant="outline">{a.platform}</Badge> {a.name} <span className="font-mono text-xs text-muted-foreground">{a.id}</span>
      </p>
      <p className="font-mono text-[11px] break-all text-muted-foreground">{a.appId}</p>
      {a.platform === "android" && (
        <>
          <p className="font-mono text-[11px] break-all text-muted-foreground">SHA: {a.sha?.length ? a.sha.join(", ") : "belum ada (login Google di app tidak akan jalan)"}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Input value={hash} onChange={(e) => setHash(e.target.value.trim())} placeholder="SHA-1 atau SHA-256" className="h-7 min-w-44 flex-1 font-mono text-xs sm:w-80 sm:flex-none" aria-label="Sidik jari" />
            <GpcAction action="gcp.add-sha" params={{ project, app: a.appId, hash: h }} disabled={!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(h)} title={`Tambah sidik jari · ${a.name}`}>
              Tambah SHA
            </GpcAction>
          </div>
        </>
      )}
    </div>
  );
}

function GpcLogs({ project }: { project: string }) {
  const [sev, setSev] = useState("WARNING");
  const [hours, setHours] = useState("24");
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <NativeSelect value={sev} onChange={(e) => setSev(e.target.value)} aria-label="Level log" className="w-28">
        <option value="INFO">INFO+</option>
        <option value="WARNING">WARNING+</option>
        <option value="ERROR">ERROR+</option>
      </NativeSelect>
      <NativeSelect value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Rentang" className="w-24">
        <option value="24">24 jam</option>
        <option value="168">7 hari</option>
        <option value="720">30 hari</option>
      </NativeSelect>
      <GpcAction action="gcp.logs" params={{ project, severity: sev, hours }} readOnly title={`Log ${project}`}>
        Log
      </GpcAction>
    </div>
  );
}

const SUBTABS: SubTabDef<Svc>[] = [
  { id: "play", label: "Play Console", icon: Smartphone, Page: PlayPage },
  { id: "admob", label: "AdMob", icon: Megaphone, Page: AdmobPage },
  { id: "adsense", label: "AdSense", icon: Banknote, Page: AdsensePage },
  { id: "search", label: "Search Console", icon: Search, Page: SearchPage },
  { id: "meta", label: "Meta", icon: Boxes, Page: MetaPage },
  { id: "ai", label: "AI Studio", icon: KeyRound, Page: AiPage },
  { id: "gcp", label: "Google Cloud", icon: Cloud, Page: GcpPage },
];

/** Konsol Google & Meta: status semua layanan yang diotomasi gpc-cli (read-only). */
export function Konsol({ active }: { active: boolean }) {
  return <SubTabs tabs={SUBTABS} storageKey="dg-konsol-tab" active={active} />;
}
