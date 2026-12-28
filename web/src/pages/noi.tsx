import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CircleCheck } from "lucide-react";
import type { ReactNode } from "react";
import { ErrorNote, RefreshButton } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { fmtShort } from "@/lib/format";

type Agent = { name: string; repo: string; status: string; link: string | null; since: number | null };
type Item = { kind: "izin" | "tugas" | "otomasi" | "deploy" | "herdr"; title: string; detail?: string; link?: string | null; at?: number | string | null; tab?: string };
type Status = {
  noi: Agent | null;
  workers: Agent[];
  tasks: { running: string[]; waiting: string[]; done: string[] };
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

function OpenClaude({ link, label }: { link: string; label: string }) {
  return (
    <Button size="sm" asChild>
      <a href={link} target="_blank" rel="noopener">
        {label} <ArrowUpRight />
      </a>
    </Button>
  );
}

function InboxCard({ item }: { item: Item }) {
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
          {item.link && <OpenClaude link={item.link} label="Jawab di Claude" />}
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

export function Noi({ active }: { active: boolean }) {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["noi"],
    queryFn: () => api<Status>("/api/noi"),
    refetchInterval: active ? 10_000 : false,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm text-muted-foreground">Hal yang butuh keputusan Anda. Tugas dan izin dijawab di aplikasi Claude.</p>
        <RefreshButton onClick={() => refetch()} busy={isFetching} />
      </div>
      <ErrorNote>{error?.message}</ErrorNote>
      {!data && !error && <Skeleton className="h-40 rounded-xl" />}
      {data && (
        <>
          <Section title="Perlu Anda" count={data.inbox.length}>
            {data.inbox.length ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {data.inbox.map((item, i) => (
                  <InboxCard key={i} item={item} />
                ))}
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded-xl border px-4 py-4 text-sm">
                <CircleCheck className="size-4 shrink-0 text-success" /> Tidak ada yang menunggu Anda.
              </p>
            )}
          </Section>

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
