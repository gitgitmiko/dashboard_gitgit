#!/usr/bin/env bash
# Deploy otomatis semua repo yang jalan di server: kalau origin/<branch> punya commit baru, pull (fast-forward),
# build/install bila perlu, lalu restart service yang kodenya berubah.
# Dijalankan tiap 2 menit oleh ~/.config/systemd/user/dashboard-auto-deploy.timer.
# Log: journalctl --user -u dashboard-auto-deploy
# Tanpa argumen: proses semua repo, masing-masing di proses terpisah supaya satu gagal tidak menghentikan lainnya.
set -euo pipefail
REPOS=~/github-repos
PENDING=~/.cache/auto-deploy   # service yang restart-nya ditunda karena sedang bekerja
mkdir -p "$PENDING"

if [ $# -eq 0 ]; then
  for r in WEBUNIME whatif-automation intro-ekstro gitgitdev-site gitgit3d gitgit_standup \
           youtube_short_automation cctv-stack gpc-cli scraper-data-gitgit dashboard_gitgit; do
    "$0" "$r" 2>&1 | sed "s/^/[$r] /" || echo "[$r] GAGAL (lihat pesan di atas); dicoba lagi di putaran berikutnya"
  done
  exit 0
fi

repo=$1
cd "$REPOS/$repo"

# Restart hanya kalau service sedang jalan (try-restart), dan tunda kalau ada proses kerja (mis. render whatif):
# proses yang lahir setelah proses utama service dianggap pekerjaan yang sedang berjalan.
restart() {
  local s=$1 cg pids
  cg=$(systemctl --user show -p ControlGroup --value "$s")
  pids=$(cat "/sys/fs/cgroup$cg/cgroup.procs" 2>/dev/null || true)
  if [ -n "$pids" ] && [ "${2:-}" != now ]; then
    read -r young old < <(ps -o etimes= -p $pids | sort -n | sed -n '1p;$p' | tr '\n' ' ')
    if [ "$((old - young))" -gt 5 ]; then
      touch "$PENDING/$s"; echo "Restart $s ditunda: sedang bekerja"; return
    fi
  fi
  rm -f "$PENDING/$s"
  systemctl --user try-restart "$s"; echo "Restart $s"
}
for f in "$PENDING"/*; do   # coba lagi restart yang tertunda
  [ -e "$f" ] || continue
  case "$repo:${f##*/}" in
    whatif-automation:whatif|intro-ekstro:intro-ekstro-api|gitgit3d:gitgit3d|WEBUNIME:webunime|\
    cctv-stack:cctv-notifier|cctv-stack:ptz-guard|gitgitdev-site:gitgitdev-site) restart "${f##*/}" ;;
  esac
done

branch=$(git branch --show-current)
git fetch --quiet origin "$branch"
old=$(git rev-parse HEAD)
new=$(git rev-parse "origin/$branch")
[ "$old" = "$new" ] && exit 0

# Commit lokal yang belum di-push (atau cabang menyimpang): jangan diutak-atik, biar manusia yang beresin.
if ! git merge-base --is-ancestor HEAD "origin/$branch"; then
  echo "Lewati: HEAD lokal ${old:0:7} bukan leluhur origin/$branch ${new:0:7}"
  exit 0
fi

git pull --ff-only --quiet origin "$branch"   # gagal kalau file yang diubah lokal ikut berubah di remote
echo "Pull ${old:0:7} -> ${new:0:7}: $(git log -1 --format=%s)"
CHANGED=$(git diff --name-only "$old" "$new")
changed() { grep -qE "$1" <<<"$CHANGED"; }
# shortcut: dependency Python (.venv) tidak di-install otomatis, cukup diberi peringatan; tambahkan kalau sering terjadi.
changed '(^|/)(requirements[^/]*\.txt|pyproject\.toml|uv\.lock)$' && echo "PERINGATAN: dependency Python berubah, install manual ke .venv"

case $repo in
  WEBUNIME)
    changed '^package-lock\.json$' && npm install
    changed '^(src/|public/|plugins/|index\.html|vite\.config\.js|package-lock\.json)' && npm run build
    changed '^server/' && restart webunime
    ;;
  whatif-automation)   # skrip pipeline lain dipanggil sebagai proses baru, cukup di-pull
    changed '^pipeline/server\.py$' && restart whatif
    ;;
  intro-ekstro)
    changed '^pipeline/serve\.py$' && restart intro-ekstro-api
    ;;
  gitgitdev-site)      # ExecStartPre service menjalankan build.py
    restart gitgitdev-site
    ;;
  gitgit3d)
    changed '^(app|engine|web)/' && restart gitgit3d
    ;;
  gitgit_standup|youtube_short_automation)   # service-nya sedang mati; cukup pull + npm install
    changed '^package-lock\.json$' && npm install
    ;;
  cctv-stack)
    changed '^notifier/' && restart cctv-notifier
    changed '^ptz-guard/' && restart ptz-guard
    changed '^(docker-compose\.yml|frigate/|homeassistant/|mosquitto/)' && echo "PERINGATAN: konfigurasi docker berubah, jalankan docker compose manual"
    ;;
  gpc-cli)
    changed '^package-lock\.json$' && npm install
    ;;
  dashboard_gitgit)
    changed '^package-lock\.json$' && npm install
    if changed '^web/'; then
      changed '^web/package-lock\.json$' && npm --prefix web install
      npm --prefix web run build
    fi
    changed '^cctv-recorder/' && restart cctv-recorder now
    restart dashboard-gitgit now   # sesi terminal/Remote Claude tersambung lagi sendiri
    ;;
esac
true
