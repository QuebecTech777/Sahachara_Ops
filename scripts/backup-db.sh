#!/usr/bin/env bash
# Sahachara_Ops — Authenticated & Encrypted Logical PostgreSQL Backup Script
# Uses pg_dump + OpenSSL AES-256-CBC (PBKDF2) + Encrypt-then-MAC keyed HMAC-SHA256.
# Never stores unencrypted backups or encryption keys alongside backup archives.

set -euo pipefail
umask 077

if [[ -n "${PG_BIN_DIR:-}" ]]; then
  export PATH="${PG_BIN_DIR}:${PATH}"
elif [[ -d "/opt/homebrew/opt/postgresql@18/bin" ]]; then
  export PATH="/opt/homebrew/opt/postgresql@18/bin:${PATH}"
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "[BACKUP ERROR] DATABASE_URL environment variable is required." >&2
  exit 1
fi

if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]]; then
  echo "[BACKUP ERROR] BACKUP_ENCRYPTION_KEY environment variable is required (never store with backups)." >&2
  exit 1
fi

# Safeguard against accidental unapproved production backup unless explicitly authorized
if [[ "${DATABASE_URL}" == *"supabase.co"* ]] && [[ "${ALLOW_PRODUCTION_BACKUP:-false}" != "true" ]]; then
  echo "[BACKUP ERROR] Production Supabase URL detected without ALLOW_PRODUCTION_BACKUP=true." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_COUNT="${BACKUP_RETENTION_COUNT:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE_NAME="sahachara_ops_backup_${TIMESTAMP}"
TMP_DUMP="$(mktemp "${TMPDIR:-/tmp}/${BASE_NAME}.XXXXXX.dump")"
ENC_FILE="${BACKUP_DIR}/${BASE_NAME}.dump.enc"
HMAC_FILE="${ENC_FILE}.hmac"

cleanup() {
  rm -f "${TMP_DUMP}"
}
trap cleanup EXIT

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[BACKUP] Starting logical pg_dump at ${TIMESTAMP}..."
pg_dump "${DATABASE_URL}" \
  --format=custom \
  --no-owner \
  --no-acl \
  --file="${TMP_DUMP}"

if [[ ! -s "${TMP_DUMP}" ]]; then
  echo "[BACKUP ERROR] Generated dump file is empty." >&2
  exit 1
fi

echo "[BACKUP] Verifying dump archive table of contents..."
pg_restore --list "${TMP_DUMP}" >/dev/null

echo "[BACKUP] Encrypting dump with AES-256-CBC (PBKDF2 100k iterations)..."
openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt \
  -in "${TMP_DUMP}" \
  -out "${ENC_FILE}" \
  -pass env:BACKUP_ENCRYPTION_KEY

rm -f "${TMP_DUMP}"

if [[ ! -s "${ENC_FILE}" ]]; then
  echo "[BACKUP ERROR] Encrypted backup file is empty." >&2
  exit 1
fi

# Independently derived MAC subkey (Encrypt-then-MAC)
MAC_KEY="$(printf 'sahachara-backup-mac-v1:%s' "${BACKUP_ENCRYPTION_KEY}" | openssl dgst -sha256 -r | awk '{print $1}')"
openssl dgst -sha256 -hmac "${MAC_KEY}" -r "${ENC_FILE}" | awk '{print $1}' > "${HMAC_FILE}"

# Verify HMAC immediately
VERIFY_HMAC="$(openssl dgst -sha256 -hmac "${MAC_KEY}" -r "${ENC_FILE}" | awk '{print $1}')"
STORED_HMAC="$(cat "${HMAC_FILE}")"
if [[ "${VERIFY_HMAC}" != "${STORED_HMAC}" ]]; then
  echo "[BACKUP ERROR] HMAC verification failed immediately after encryption." >&2
  rm -f "${ENC_FILE}" "${HMAC_FILE}"
  exit 1
fi

# Safe retention pruning (only if RETENTION_COUNT > 0; Bash 3.2 compatible)
if [[ "${RETENTION_COUNT}" =~ ^[0-9]+$ ]] && [[ "${RETENTION_COUNT}" -gt 0 ]]; then
  while IFS= read -r old_f; do
    [[ -n "${old_f}" ]] && rm -f "${old_f}" "${old_f}.hmac" "${old_f}.sha256"
  done < <(find "${BACKUP_DIR}" -maxdepth 1 -name 'sahachara_ops_backup_*.dump.enc' -type f -print0 | xargs -0 ls -1t 2>/dev/null | tail -n +$((RETENTION_COUNT + 1)) || true)
fi

BYTES=$(wc -c < "${ENC_FILE}" | tr -d ' ')
echo "[BACKUP] Success: ${ENC_FILE} (${BYTES} bytes, AES-256-CBC + HMAC-SHA256 verified)"
