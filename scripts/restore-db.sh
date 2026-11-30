#!/usr/bin/env bash
# Sahachara_Ops — Authenticated & Encrypted Logical PostgreSQL Restore Script
# Verifies keyed HMAC-SHA256 before decryption (rejects tampered or wrong-key archives),
# decrypts with AES-256-CBC (PBKDF2), restores via pg_restore, and invalidates active sessions.

set -euo pipefail
umask 077

if [[ -n "${PG_BIN_DIR:-}" ]]; then
  export PATH="${PG_BIN_DIR}:${PATH}"
elif [[ -d "/opt/homebrew/opt/postgresql@18/bin" ]]; then
  export PATH="/opt/homebrew/opt/postgresql@18/bin:${PATH}"
fi

if [[ -z "${TARGET_DATABASE_URL:-}" ]]; then
  echo "[RESTORE ERROR] TARGET_DATABASE_URL environment variable is required." >&2
  exit 1
fi

# Fail-closed guard against accidental production restore unless explicitly authorized
if [[ "${TARGET_DATABASE_URL}" == *"supabase.co"* ]] && [[ "${ALLOW_PRODUCTION_RESTORE:-false}" != "true" ]]; then
  echo "[RESTORE ERROR] Production Supabase URL detected without ALLOW_PRODUCTION_RESTORE=true." >&2
  exit 1
fi

if [[ -z "${BACKUP_FILE:-}" ]] || [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "[RESTORE ERROR] Valid BACKUP_FILE (.dump.enc) path is required." >&2
  exit 1
fi

if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]]; then
  echo "[RESTORE ERROR] BACKUP_ENCRYPTION_KEY environment variable is required." >&2
  exit 1
fi

HMAC_FILE="${BACKUP_FILE}.hmac"
TMP_DUMP="$(mktemp "${TMPDIR:-/tmp}/sahachara_restore.XXXXXX.dump")"

cleanup() {
  rm -f "${TMP_DUMP}"
}
trap cleanup EXIT

if [[ ! -f "${HMAC_FILE}" ]]; then
  echo "[RESTORE ERROR] Missing cryptographic authentication sidecar (${HMAC_FILE}). Refusing unauthenticated restore." >&2
  exit 1
fi

echo "[RESTORE] Verifying keyed HMAC-SHA256 authentication..."
MAC_KEY="$(printf 'sahachara-backup-mac-v1:%s' "${BACKUP_ENCRYPTION_KEY}" | openssl dgst -sha256 -r | awk '{print $1}')"
COMPUTED_HMAC="$(openssl dgst -sha256 -hmac "${MAC_KEY}" -r "${BACKUP_FILE}" | awk '{print $1}')"
STORED_HMAC="$(cat "${HMAC_FILE}")"
if [[ "${COMPUTED_HMAC}" != "${STORED_HMAC}" ]]; then
  echo "[RESTORE ERROR] Cryptographic authentication failed (wrong key or tampered backup)." >&2
  exit 1
fi

echo "[RESTORE] Decrypting backup archive..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 \
  -in "${BACKUP_FILE}" \
  -out "${TMP_DUMP}" \
  -pass env:BACKUP_ENCRYPTION_KEY

echo "[RESTORE] Validating decrypted dump table of contents..."
pg_restore --list "${TMP_DUMP}" >/dev/null

echo "[RESTORE] Restoring database into target..."
pg_restore \
  --dbname="${TARGET_DATABASE_URL}" \
  --no-owner \
  --no-acl \
  --exit-on-error \
  "${TMP_DUMP}"

rm -f "${TMP_DUMP}"

if [[ "${SKIP_SESSION_INVALIDATION:-false}" != "true" ]]; then
  echo "[RESTORE] Executing post-restore session invalidation..."
  psql "${TARGET_DATABASE_URL}" -v ON_ERROR_STOP=1 -c "
    UPDATE public.user_sessions
      SET \"revokedAt\" = NOW(), \"revokedReason\" = 'post_restore_invalidation'
      WHERE \"revokedAt\" IS NULL;
    UPDATE public.users
      SET \"sessionInvalidBefore\" = NOW();
  " >/dev/null
fi

echo "[RESTORE] Restore and post-restore session invalidation completed successfully."
