import { Boxes, Bot, CalendarClock, LayoutGrid, MessagesSquare, Database, FolderOpen, Gamepad2, LayoutDashboard, type LucideIcon, Rocket, ShieldCheck, Share2, Smartphone, SquareTerminal, Video, Cpu } from "lucide-react";

export type TabId = "overview" | "files" | "terminal" | "remote" | "mimo" | "hermes" | "database" | "scraper" | "cron" | "deploy" | "services" | "cctv" | "sosmed" | "apps" | "konsol" | "security";

export type NavGroup = "server" | "otomasi" | "produk";

export const NAV_GROUPS: { id: NavGroup; label: string }[] = [
  { id: "server", label: "Server" },
  { id: "otomasi", label: "Otomasi" },
  { id: "produk", label: "Produk" },
];

// Menu MiMo Chat disembunyikan karena langganan MiMo berhenti. Ubah ke true (dan set MIMO_CHAT_ENABLED=1
// di .env server) untuk menyalakannya lagi; halaman dan modulnya tidak dihapus.
export const MIMO_CHAT_ENABLED = false;

// Menu Apps and Games disembunyikan. Ubah ke true untuk menyalakannya lagi; halaman (pages/apps.tsx),
// modul apps.js, dan API /api/apps tidak dihapus.
export const APPS_GAMES_ENABLED = false;

const ALL_NAV: { id: TabId; label: string; icon: LucideIcon; group: NavGroup }[] = [
  { id: "overview", label: "Ringkasan", icon: LayoutDashboard, group: "server" },
  { id: "files", label: "Folder", icon: FolderOpen, group: "server" },
  { id: "terminal", label: "Terminal", icon: SquareTerminal, group: "server" },
  { id: "remote", label: "Remote Claude", icon: Smartphone, group: "server" },
  { id: "deploy", label: "Deploy", icon: Rocket, group: "server" },
  { id: "services", label: "Layanan", icon: Boxes, group: "server" },
  { id: "mimo", label: "MiMo Chat", icon: MessagesSquare, group: "server" },
  { id: "hermes", label: "Hermes Chat", icon: Cpu, group: "server" },
  { id: "database", label: "Database", icon: Database, group: "server" },
  { id: "cctv", label: "CCTV", icon: Video, group: "server" },
  { id: "security", label: "Keamanan", icon: ShieldCheck, group: "server" },
  { id: "scraper", label: "Scraper", icon: Bot, group: "otomasi" },
  { id: "cron", label: "Otomasi", icon: CalendarClock, group: "otomasi" },
  { id: "sosmed", label: "Sosmed", icon: Share2, group: "otomasi" },
  { id: "apps", label: "Apps and Games", icon: Gamepad2, group: "produk" },
  { id: "konsol", label: "Google & Meta", icon: LayoutGrid, group: "produk" },
];

export const NAV = ALL_NAV.filter(
  (n) => (n.id !== "mimo" || MIMO_CHAT_ENABLED) && (n.id !== "apps" || APPS_GAMES_ENABLED),
);

export function tabFromHash(): TabId {
  const raw = window.location.hash.replace(/^#\/?/, "");
  // Bookmark lama "#/logs" (sebelum digabung ke menu Scraper).
  const id = (raw === "logs" ? "scraper" : raw) as TabId;
  return NAV.some((n) => n.id === id) ? id : "overview";
}
