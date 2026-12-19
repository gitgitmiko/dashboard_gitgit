import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

// Kartu "Ide & penjurian" di tab Sosmed: kandidat yang dipertimbangkan tiap video, nilainya, dan yang terpilih.

type Cand = { text: string; score?: number | null; chosen: boolean };
type WhatifData = {
  date: string | null;
  insight: string;
  juri: string | null;
  drafts: { topic: string; mode: string; title: string; nilai: number | null; alasan: string; slot: string | null; status: string | null }[];
  items: {
    format: "mekanisme" | "cerita"; slot: string; mekanisme: string; ytTitle: string; topic: string; angle: string; hook: string; nilai: number | null; alasan: string;
    kalimat: number; tokoh: string[]; shotBaru: { nama: string; deskripsi: string }[]; build: { status: string; alasan: string } | null;
    inspired: { title: string; views: number; why: string }[];
    run: { id: string; title: string | null; status: string } | null;
    unrelated: string | null;
    hooks: Cand[];
  }[];
};

const UPLOAD: Record<string, string> = { slot1: "10:00", slot2: "12:00", slot3: "15:00", slot4: "18:00", slot5: "20:00" };
const DESC = {
  whatif: "Jam 19:00 Opus memilih pengandaian kereta baru untuk besok (spec animasi + angka jawaban) dan menulis naskah cerita besok lengkap dengan cek fakta; jam 22:00 agen Claude membangun set 3D andai (dicoba ulang sampai 03:30 bila kena limit); jam 07:00 agen membangun adegan cerita; produksi 06:00 (andai, tayang 12:00) dan 14:00 (cerita, tayang 18:00)",
};

/** Daftar kandidat; yang terpilih ditandai. */
function Candidates({ items }: { items: Cand[] }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-1">
      {items.map((c, i) => (
        <li key={i} className={cn("flex items-start gap-2 rounded-md px-2 py-1 text-sm", c.chosen ? "bg-primary/10 font-medium" : "text-muted-foreground")}>
          {c.score != null && <span className={cn("tabular w-6 shrink-0 text-right font-semibold", c.chosen ? "text-primary" : "")}>{c.score}</span>}
          <span className="min-w-0 flex-1">{c.text}</span>
          {c.chosen && <Badge variant="success" className="shrink-0">Terpilih</Badge>}
        </li>
      ))}
    </ul>
  );
}

function Item({ title, meta, open, children }: { title: ReactNode; meta: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group rounded-lg border px-3 py-2">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="font-medium">{title}</span>
          <span className="block text-xs text-muted-foreground">{meta}</span>
        </span>
        <span className="text-xs text-muted-foreground group-open:hidden">Lihat</span>
      </summary>
      <div className="mt-2 flex flex-col gap-2 text-sm">{children}</div>
    </details>
  );
}

const Label = ({ children }: { children: ReactNode }) => <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{children}</p>;
const Missing = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground italic">{children}</p>;

function Whatif({ d }: { d: WhatifData }) {
  return (
    <>
      {d.insight && (
        <div className="rounded-lg bg-muted/50 p-3 text-sm">
          <Label>Pola yang sedang menang · riset {d.date}</Label>
          <p className="mt-1">{d.insight}</p>
        </div>
      )}
      {d.drafts.length > 0 && (
        <div>
          <Label>Draf naskah dan nilai juri {d.juri === "opus" ? "Opus" : d.juri || ""}</Label>
          <Candidates
            items={[...d.drafts]
              .sort((a, b) => (b.nilai ?? 0) - (a.nilai ?? 0))
              .map((x) => ({ text: `${x.title || x.topic} · ${x.mode}${x.slot ? ` · tayang ${UPLOAD[x.slot]}` : x.status ? ` · ${x.status}` : ""}`, score: x.nilai, chosen: Boolean(x.slot) }))}
          />
        </div>
      )}
      {d.items.map((i, k) =>
        i.format === "cerita" ? (
          <Cerita key={i.slot} i={i} open={k === 0} />
        ) : (
        <Item key={i.slot} open={k === 0} title={`${UPLOAD[i.slot] || i.slot} · ${i.topic}`} meta={`mekanisme ${i.mekanisme}${i.build ? ` · set 3D ${BUILD[i.build.status] || i.build.status}` : ""}${i.run?.title ? ` · ${i.run.title}` : i.unrelated ? "" : " · belum diproduksi"}`}>
          <p>{i.angle}</p>
          {i.ytTitle && <p className="text-xs text-muted-foreground">Draf judul: {i.ytTitle}</p>}
          {i.alasan && <p className="text-xs text-muted-foreground">Alasan Opus ({i.nilai}): {i.alasan}</p>}
          {i.unrelated && <Missing>Slot ini sudah diproduksi sebelum riset selesai, tanpa ide ini: "{i.unrelated}".</Missing>}
          {i.hooks.length ? (
            <div>
              <Label>Kandidat ide naskah (nilai Opus)</Label>
              <Candidates items={i.hooks} />
            </div>
          ) : (
            <Missing>Draf hook dari riset: "{i.hook}"</Missing>
          )}
          {i.inspired.length > 0 && (
            <div>
              <Label>Terinspirasi dari</Label>
              <ul className="mt-1 flex flex-col gap-1 text-xs text-muted-foreground">
                {i.inspired.map((v, j) => (
                  <li key={j}>
                    <span className="text-foreground">{v.title}</span> · {v.views?.toLocaleString("id-ID")} views · {v.why}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Item>
        ),
      )}
    </>
  );
}

const BUILD: Record<string, string> = { ok: "jadi", gagal: "gagal", "tidak perlu": "tidak perlu", "tidak ada ide set baru": "tidak ada" };
type IdeaItem = WhatifData["items"][number];

/** Naskah cerita besok: pembukanya, tokoh dan suaranya, shot baru yang diminta dan hasil pembangunannya malam ini. */
function Cerita({ i, open }: { i: IdeaItem; open: boolean }) {
  const shot = i.shotBaru.length
    ? ` · shot baru ${i.build ? BUILD[i.build.status] || i.build.status : "menunggu 22:00"}`
    : "";
  return (
    <Item open={open} title={`${UPLOAD[i.slot] || i.slot} · cerita · ${i.ytTitle || i.topic}`}
      meta={`${i.kalimat} kalimat${shot}${i.run?.title ? ` · ${i.run.title}` : i.unrelated ? "" : " · belum diproduksi"}`}>
      <p>{i.topic}</p>
      <div>
        <Label>Pembuka naskah</Label>
        <p className="mt-1 italic">"{i.hook}"</p>
      </div>
      {i.tokoh.length > 0 && <p className="text-xs text-muted-foreground">Tokoh: {i.tokoh.join(", ")} · narator Charon</p>}
      {i.shotBaru.length > 0 && (
        <div>
          <Label>Shot baru untuk agen malam</Label>
          <ul className="mt-1 flex flex-col gap-1 text-xs text-muted-foreground">
            {i.shotBaru.map((b) => (
              <li key={b.nama}>
                <span className="font-medium text-foreground">{b.nama}</span> · {b.deskripsi}
              </li>
            ))}
          </ul>
          {i.build?.status === "gagal" && <Missing>Gagal dibangun ({i.build.alasan.slice(0, 160)}); video memakai shot cadangan.</Missing>}
        </div>
      )}
      {i.unrelated && <Missing>Slot ini sudah diproduksi sebelum riset selesai, tanpa ide ini: "{i.unrelated}".</Missing>}
    </Item>
  );
}

export function IdeasCard({ channel, active }: { channel: "whatif"; active: boolean }) {
  const q = useQuery({
    queryKey: ["ideas", channel],
    queryFn: () => api<WhatifData>(`/api/ideas/${channel}`),
    enabled: active,
    refetchInterval: active ? 120000 : false,
  });
  const d = q.data;
  return (
    <Card className="gap-3">
      <CardHeader>
        <div>
          <CardTitle>Ide & penjurian</CardTitle>
          <CardDescription className="mt-1.5">{DESC[channel]}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {q.error && <p className="text-sm text-destructive">{q.error.message}</p>}
        {!d && !q.error && <p className="text-sm text-muted-foreground">Memuat…</p>}
        {d && !d.items.length && <p className="text-sm text-muted-foreground">Belum ada data.</p>}
        {d && channel === "whatif" && <Whatif d={d} />}
      </CardContent>
    </Card>
  );
}
