import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CircleCheck, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { ErrorNote, RefreshButton } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api, postJson } from "@/lib/api";
import { useAsk } from "@/lib/dialogs";
import { fmtShort } from "@/lib/format";

type Agent = { name: string; repo: string; status: string; link: string | null; since: number | null };
type Item = { kind: "izin" | "tugas" | "otomasi" | "deploy" | "herdr"; title: string; detail?: string; link?: string | null; at?: number | string | null; tab?: string; options?: string[] };
type Status = {
  noi: Agent | null;
  workers: Agent[];
  tasks: { running: string[]; waiting: { title: string; options: string[] }[]; done: string[] };
  ideas: string[];
  repos: { name: string; branch: string; dirty: number; ahead: number }[];
  inbox: Item[];
};

const STATUS: Record<string, { label: string; variant: "success" | "warning" | "outline" }> = {
  working: { label: "Bekerja", variant: "success" },
  blocked: { label: "Menunggu izin", variant: "warning" },
  idle: { label: "Siap", variant: "outline" },
  done: { label: "Selesai", variant: "outline" },
};

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-muted-foreground">
        {title}
        {count ? ` (${count})` : ""}
      </h2>
      {children}
    </section>
  );
}

const since = (t: Item["at"]) => (t ? fmtShort(new Date(t).toISOString()) : "");

function OpenClaude({ link, label, variant }: { link: string; label: string; variant?: "outline" }) {
  return (
    <Button size="sm" variant={variant} asChild>
      <a href={link} target="_blank" rel="noopener">
        {label} <ArrowUpRight />
      </a>
    </Button>
  );
}

function InboxCard({ item, reload }: { item: Item; reload: () => Promise<unknown> }) {
  const ask = useAsk();
  const [busy, setBusy] = useState(false);

  async function answer(option: string) {
    if (!(await ask({ title: `Kirim "${option}" ke Noi?`, description: item.title, confirmLabel: "Kirim" }))) return;
    setBusy(true);
    try {
      await postJson("/api/noi/answer", { task: item.title, option });
      toast.success("Jawaban terkirim ke Noi");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      await reload();
      setBusy(false);
    }
  }

  return (
    <Card className="gap-3 border-warning/40 py-4">
      <CardContent className="flex flex-col gap-3 px-4">
        <div>
          <p className="font-semibold break-words">{item.title}</p>
          {item.at && <p className="text-xs text-muted-foreground">Sejak {since(item.at)}</p>}
        </div>
        {item.detail &&
          (item.kind === "izin" || item.kind === "deploy" ? (
            <pre className="max-h-64 overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{item.detail}</pre>
          ) : (
            <p className="text-sm break-words text-muted-foreground">{item.detail}</p>
          ))}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {item.options?.map((o) => (
            <Button key={o} size="sm" className="h-auto min-h-8 whitespace-normal" disabled={busy} onClick={() => answer(o)}>
              {o}
            </Button>
          ))}
          {item.link && <OpenClaude link={item.link} label="Jawab di Claude" variant={item.options?.length ? "outline" : undefined} />}
          {item.tab && (
            <Button size="sm" variant="outline" asChild>
              <a href={`#/${item.tab}`}>Lihat detail</a>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function AgentRow({ agent, title }: { agent: Agent; title: string }) {
  const s = STATUS[agent.status] || { label: "Tidak diketahui", variant: "outline" as const };
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{since(agent.since)}</p>
      </div>
      <Badge variant={s.variant}>{s.label}</Badge>
      {agent.link && <OpenClaude link={agent.link} label="Buka" />}
    </li>
  );
}

function TaskList({ tasks }: { tasks: string[] }) {
  return (
    <Card className="py-0">
      <ul className="divide-y">
        {tasks.map((t, i) => (
          <li key={i} className="px-4 py-3 text-sm break-words">
            {t}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Ideas({ ideas, reload }: { ideas: string[]; reload: () => Promise<unknown> }) {
  const ask = useAsk();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(path: string, body: unknown, done: string) {
    setBusy(true);
    try {
      await postJson(path, body);
      toast.success(done);
      await reload();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    if (await send("/api/noi/ideas", { text }, "Ide disimpan")) setText("");
  }

  async function remove(idea: string) {
    if (await ask({ title: "Hapus ide ini?", description: idea, confirmLabel: "Hapus", destructive: true })) await send("/api/noi/ideas/delete", { idea }, "Ide dihapus");
  }

  return (
    <Section title="Titip ide" count={ideas.length}>
      <form onSubmit={add} className="flex flex-col gap-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={2} className="w-full rounded-lg border bg-transparent px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-sm" aria-label="Ide baru" placeholder="Tulis ide singkat, misalnya: Valoid, tambah mode gelap" />
        <div className="flex items-center gap-3">
          <p className="flex-1 text-xs text-muted-foreground">Hanya disimpan. Untuk mengerjakannya, bilang ke Noi: "lihat ide".</p>
          <Button size="sm" type="submit" disabled={busy || !text.trim()}>
            <Plus /> Simpan
          </Button>
        </div>
      </form>
      {ideas.length > 0 && (
        <Card className="py-0">
          <ul className="divide-y">
            {ideas.map((idea, i) => (
              <li key={i} className="flex items-start gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 break-words">{idea}</span>
                <Button size="icon" variant="ghost" className="size-8 shrink-0" aria-label={`Hapus ide: ${idea}`} disabled={busy} onClick={() => remove(idea)}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Section>
  );
}

type Usage = { days: number; total: number; today: number; unknown: string[]; groups: { name: string; cost: number; today: number; answers: number; share: number }[] };

const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%` : "0%");

function UsageSection({ active }: { active: boolean }) {
  const { data, error } = useQuery({
    queryKey: ["noi-usage"],
    queryFn: () => api<Usage>("/api/noi/usage"),
    enabled: active,
    refetchInterval: active ? 60_000 : false,
  });
  return (
    <Section title="Pemakaian Claude 7 hari">
      <ErrorNote>{error?.message}</ErrorNote>
      {!data && !error && <Skeleton className="h-40 rounded-xl" />}
      {data && (
        <Card className="py-0">
          <ul className="divide-y">
            {data.groups.map((g) => (
              <li key={g.name} className="flex flex-col gap-2 px-4 py-3 text-sm">
                <div className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate font-medium">{g.name}</span>
                  {g.today > 0 && <span className="tabular text-xs text-muted-foreground">{pct(g.today, data.today)} hari ini</span>}
                  <span className="tabular w-14 text-right font-semibold">{pct(g.cost, data.total)}</span>
                </div>
                <Progress value={g.share * 100} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">
        Bagian dari seluruh pemakaian Claude Code di server ini, termasuk otomasi. Dibobot dengan tarif API, jadi perkiraan, bukan sisa kuota paket Anda. "Sesi langsung" adalah sesi di luar folder repo.
        {data?.unknown.length ? ` Belum terhitung: ${data.unknown.join(", ")}.` : ""}
      </p>
    </Section>
  );
}

export function Noi({ active }: { active: boolean }) {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["noi"],
    queryFn: () => api<Status>("/api/noi"),
    refetchInterval: active ? 10_000 : false,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm text-muted-foreground">Hal yang butuh keputusan Anda. Pilihan dari Noi bisa dijawab di sini; izin dijawab di aplikasi Claude.</p>
        <RefreshButton onClick={() => refetch()} busy={isFetching} />
      </div>
      <ErrorNote>{error?.message}</ErrorNote>
      {!data && !error && <Skeleton className="h-40 rounded-xl" />}
      {data && (
        <>
          <Section title="Perlu Anda" count={data.inbox.length}>
            {data.inbox.length ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {data.inbox.map((item) => (
                  <InboxCard key={item.kind + item.title} item={item} reload={refetch} />
                ))}
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded-xl border px-4 py-4 text-sm">
                <CircleCheck className="size-4 shrink-0 text-success" /> Tidak ada yang menunggu Anda.
              </p>
            )}
          </Section>

          <Ideas ideas={data.ideas} reload={refetch} />

          {data.noi && (
            <Section title="Agen">
              <Card className="py-0">
                <ul className="divide-y">
                  <AgentRow agent={data.noi} title="Noi" />
                  {data.workers.map((w) => (
                    <AgentRow key={w.name} agent={w} title={w.repo} />
                  ))}
                </ul>
              </Card>
            </Section>
          )}

          {data.tasks.running.length > 0 && (
            <Section title="Tugas berjalan" count={data.tasks.running.length}>
              <TaskList tasks={data.tasks.running} />
            </Section>
          )}

          {data.repos.length > 0 && (
            <Section title="Belum tersimpan di GitHub" count={data.repos.length}>
              <Card className="py-0">
                <ul className="divide-y">
                  {data.repos.map((r) => (
                    <li key={r.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm">
                      <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                      <span className="tabular text-muted-foreground">
                        {[r.dirty && `${r.dirty} berkas belum di-commit`, r.ahead && `${r.ahead} commit belum di-push`].filter(Boolean).join(" · ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </Section>
          )}

          <UsageSection active={active} />

          {data.tasks.done.length > 0 && (
            <Section title="Riwayat Noi">
              <TaskList tasks={data.tasks.done.slice(0, 10)} />
            </Section>
          )}
        </>
      )}
    </div>
  );
}
