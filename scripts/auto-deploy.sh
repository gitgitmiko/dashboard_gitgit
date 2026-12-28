#!/usr/bin/env bash
# Deploy otomatis semua repo yang jalan di server: kalau origin/<branch> punya commit baru, pull (fast-forward),
# build/install bila perlu, lalu restart service yang kodenya berubah.
# Dijalankan tiap 2 menit oleh ~/.config/systemd/user/dashboard-auto-deploy.timer.
# Log: ~/.cache/auto-deploy.log (dibaca tab Deploy), juga journalctl --user -u dashboard-auto-deploy
# Tanpa argumen: proses semua repo, masing-masing di proses terpisah supaya satu gagal tidak menghentikan lainnya.
set -euo pipefail
REPOS=~/github-repos
PENDING=~/.cache/auto-deploy   # service yang restart-nya ditunda karena sedang bekerja
DONE=~/.cache/auto-deploy-done   # per repo: commit terakhir yang semua langkah deploy-nya selesai
LOG=~/.cache/auto-deploy.log
mkdir -p "$PENDING" "$DONE"

if [ $# -eq 0 ]; then
  run=${INVOCATION_ID:-manual-$$}
  for r in $(grep -v '^#' "$(dirname "$0")/auto-deploy.repos"); do
    out=$("$0" "$r" 2>&1) || out="${out:+$out$'\n'}GAGAL (lihat pesan di atas); dicoba lagi di putaran berikutnya"
    [ -n "$out" ] || continue
    # Ditulis dari proses ini (bukan lewat pipe ke sed): baris dari proses berumur pendek kehilangan atribusi unit di journal.
    while IFS= read -r l; do
      [ -n "${l// }" ] || continue
      echo "[$r] $l"
      printf '%s\t%s\t[%s] %s\n' "$(date +%s%6N)" "$run" "$r" "$l" >>"$LOG"
    done <<<"$out"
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
    read -r young old <<<"$(ps -o etimes= -p $pids | sort -n | sed -n '1p;$p' | paste -sd' ')"
    if [ "$((old - young))" -gt 5 ]; then
      touch "$PENDING/$s"; echo "Restart $s ditunda: sedang bekerja"; return
    fi
  fi
  rm -f "$PENDING/$s"
  systemctl --user try-restart "$s"; echo "Restart $s"
}
# Repo ber-Docker (punya docker-compose.yml buatan kita): image diberi tag commit lalu container diganti.
# 5 image terakhir disimpan supaya bisa rollback dari tab Layanan dashboard.
docker_deploy() {
  local tag=${new:0:7} img
  export TAG=$tag
  # Hanya service yang di-build dari repo ini; compose juga bisa berisi image jadi seperti mysql.
  img=$(docker compose config --format json | jq -er 'first(.services[] | select(.build)).image')
  img=${img%:*}
  # docker build biasa (buildx tidak terpasang): peringatannya hanya derau, output ditampilkan kalau build gagal.
  local out
  if ! out=$(docker build -q -t "$img:$tag" . 2>&1); then echo "$out"; return 1; fi
  docker compose --progress quiet up -d --no-build
  docker tag "$img:$tag" "$img:latest"
  echo "Container $img -> $tag"
  # || true: pada deploy pertama belum ada image lama, dan itu bukan kegagalan.
  docker image ls "$img" --format '{{.Tag}}' | { grep -vx -e latest -e "$tag" || true; } | tail -n +5 |
    while read -r old; do docker image rm "$img:$old" >/dev/null 2>&1 || true; done
}
for f in "$PENDING"/*; do   # coba lagi restart yang tertunda
  [ -e "$f" ] || continue
  case "$repo:${f##*/}" in
    whatif-automation:whatif|gitgit3d:gitgit3d|WEBUNIME:webunime|\
    cctv-stack:cctv-notifier|cctv-stack:ptz-guard) restart "${f##*/}" ;;
  esac
done

branch=$(git branch --show-current)
git fetch --quiet origin "$branch"
head=$(git rev-parse HEAD)
new=$(git rev-parse "origin/$branch")
# Dihitung dari deploy terakhir yang selesai, bukan HEAD: kalau langkah sesudah pull gagal, putaran berikutnya mengulangnya.
# Belum ada catatan: mulai dari commit yang sudah ada di lokal dan origin. Tanpa ini, commit yang dibuat di server ini
# (HEAD sudah sama dengan origin sesudah push) tidak pernah terlihat sebagai commit baru.
[ -s "$DONE/$repo" ] || git merge-base HEAD "origin/$branch" >"$DONE/$repo"
old=$(cat "$DONE/$repo")
git cat-file -e "$old^{commit}" 2>/dev/null || old=$head
[ "$old" = "$new" ] && [ "$head" = "$new" ] && exit 0

if [ "$head" != "$new" ]; then
  # Commit lokal yang belum di-push (atau cabang menyimpang): jangan diutak-atik, biar manusia yang beresin.
  if ! git merge-base --is-ancestor HEAD "origin/$branch"; then
    echo "Lewati: HEAD lokal ${head:0:7} bukan leluhur origin/$branch ${new:0:7}"
    exit 0
  fi
  git pull --ff-only --quiet origin "$branch"   # gagal kalau file yang diubah lokal ikut berubah di remote
fi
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
  gitgitdev-site)      # Docker sejak 2026-12-21 (build.py jalan saat build image); unit systemd lama dimatikan
    docker_deploy
    ;;
  gitgit-fillandsign)  # Docker (project fillandsign); database di volume fillandsign_data tidak tersentuh
    docker_deploy
    ;;
  laci-gitgit)         # Docker (project laci); database di volume laci_db dan foto nota di laci_receipts tidak tersentuh
    docker_deploy
    ;;
  gitgit_converter_doc)  # Docker (project konverter); tidak menyimpan data apa pun
    docker_deploy
    ;;
  gitgit3d)
    changed '^(app|engine|web)/' && restart gitgit3d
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
echo "$new" >"$DONE/$repo"
