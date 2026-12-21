#!/usr/bin/env bash
# Deploy otomatis: kalau origin/main punya commit baru, pull, build web bila perlu, lalu restart dashboard.
# Dijalankan oleh ~/.config/systemd/user/dashboard-auto-deploy.timer. Log: journalctl --user -u dashboard-auto-deploy
set -euo pipefail
cd "$(dirname "$0")/.."

git fetch --quiet origin main
old=$(git rev-parse HEAD)
new=$(git rev-parse origin/main)
[ "$old" = "$new" ] && exit 0

# Commit lokal yang belum di-push (atau cabang menyimpang): jangan diutak-atik, biar manusia yang beresin.
if ! git merge-base --is-ancestor HEAD origin/main; then
  echo "Lewati: HEAD lokal ($old) bukan leluhur origin/main ($new)"
  exit 0
fi

git pull --ff-only --quiet origin main
echo "Deploy $old -> $new"
changed=$(git diff --name-only "$old" "$new")

if grep -q '^package-lock.json$' <<<"$changed"; then npm install; fi
if grep -q '^web/' <<<"$changed"; then
  grep -q '^web/package-lock.json$' <<<"$changed" && npm --prefix web install
  npm --prefix web run build
fi

systemctl --user restart dashboard-gitgit.service
echo "Selesai: $(git log -1 --oneline)"
