#!/usr/bin/env bash
# Backup harian semua database MySQL (kecuali bawaan sistem) ke /mnt/data, satu berkas per database.
# Dijalankan ~/.config/systemd/user/mysql-backup.timer; memakai user read-only dg_monitor (setup-db-monitor.sh).
# Kembalikan: gunzip -c <berkas>.sql.gz | sudo mysql <database>   (akun/hak akses MySQL sendiri tidak ikut)
set -euo pipefail
umask 077   # isinya termasuk akun pengguna situs
DEST=${BACKUP_DIR:-/mnt/data/backups/mysql}
KEEP_DAYS=${KEEP_DAYS:-7}

# Jangan menulis ke disk sistem kalau disk backup tidak ter-mount.
case "$DEST" in /mnt/data/*) mountpoint -q /mnt/data || { echo "backup: /mnt/data tidak ter-mount" >&2; exit 1; } ;; esac
env_file="$(dirname "$0")/../.env"
val() { sed -n "s/^$1=//p" "$env_file" | tail -1; }
MYSQL_PWD=$(val DB_MON_MYSQL_PASSWORD); export MYSQL_PWD
conn=(-h 127.0.0.1 -u "$(val DB_MON_MYSQL_USER)")

mkdir -p "$DEST"
dbs=$(mysql "${conn[@]}" -Ne "SHOW DATABASES" | grep -vxE 'mysql|sys|information_schema|performance_schema')
[ -n "$dbs" ] || { echo "backup: tidak ada database yang terbaca" >&2; exit 1; }
for db in $dbs; do
  out="$DEST/$db-$(date +%F).sql.gz"
  # Tabel saja: view scraper_data dibuat ulang oleh scraper sendiri, dan definisinya membuat dump gagal dipulihkan.
  tables=$(mysql "${conn[@]}" -Ne "SHOW FULL TABLES IN \`$db\` WHERE Table_type = 'BASE TABLE'" | cut -f1)
  [ -n "$tables" ] || continue
  # shellcheck disable=SC2086
  mysqldump "${conn[@]}" --single-transaction --no-tablespaces "$db" $tables | gzip >"$out.part"
  # Baris penutup hanya ditulis kalau dump selesai utuh.
  gunzip -c "$out.part" | tail -1 | grep -q '^-- Dump completed' || { echo "backup: $db tidak lengkap" >&2; exit 1; }
  mv "$out.part" "$out"
  echo "backup: $out ($(du -h "$out" | cut -f1))"
done
find "$DEST" -name '*.sql.gz' -mtime +"$KEEP_DAYS" -delete
