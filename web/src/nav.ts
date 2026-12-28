import { Boxes, Bot, CalendarClock, LayoutGrid, Database, FolderOpen, LayoutDashboard, type LucideIcon, Rocket, ShieldCheck, Share2, Smartphone, SquareTerminal, Video, Cpu, Inbox } from "lucide-react";

export type TabId = "overview" | "noi" | "files" | "terminal" | "remote" | "hermes" | "database" | "scraper" | "cron" | "deploy" | "services" | "cctv" | "sosmed" | "konsol" | "security";

export type NavGroup = "server" | "otomasi" | "produk";

export const NAV_GROUPS: { id: NavGroup; label: string }[] = [
  { id: "server", label: "Server" },
  { id: "otomasi", label: "Otomasi" },
  { id: "produk", label: "Produk" },
];

export const NAV: { id: TabId; label: string; icon: LucideIcon; group: NavGroup }[] = [
  { id: "overview", label: "Ringkasan", icon: LayoutDashboard, group: "server" },
  { id: "noi", label: "Neu", icon: Inbox, group: "server" },
  { id: "files", label: "Folder", icon: FolderOpen, group: "server" },
  { id: "terminal", label: "Terminal", icon: SquareTerminal, group: "server" },
  { id: "remote", label: "Remote Claude", icon: Smartphone, group: "server" },
  { id: "deploy", label: "Deploy", icon: Rocket, group: "server" },
  { id: "services", label: "Layanan", icon: Boxes, group: "server" },
  { id: "hermes", label: "Hermes Chat", icon: Cpu, group: "server" },
  { id: "database", label: "Database", icon: Database, group: "server" },
  { id: "cctv", label: "CCTV", icon: Video, group: "server" },
  { id: "security", label: "Keamanan", icon: ShieldCheck, group: "server" },
  { id: "scraper", label: "Scraper", icon: Bot, group: "otomasi" },
  { id: "cron", label: "Otomasi", icon: CalendarClock, group: "otomasi" },
  { id: "sosmed", label: "Sosmed", icon: Share2, group: "otomasi" },
  { id: "konsol", label: "Google & Meta", icon: LayoutGrid, group: "produk" },
];

export function tabFromHash(): TabId {
  const raw = window.location.hash.replace(/^#\/?/, "");
  // Bookmark lama "#/logs" (sebelum digabung ke menu Scraper).
  const id = (raw === "logs" ? "scraper" : raw) as TabId;
  return NAV.some((n) => n.id === id) ? id : "overview";
}
