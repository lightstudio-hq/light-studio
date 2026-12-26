#!/usr/bin/env sh
# 定时拉取 Light Studio 整站 `.tar.gz` 备份并按保留份数轮转（ADR-0116 / D-317）。
# 本脚本不硬编码任何口令或会话凭证；请将凭据放在仅当前用户可读（chmod 600）的独立文件中：
#   - 方式 A：PSB_BACKUP_COOKIE_FILE=/path/to/cookies.txt（已含 psb_session 的 Netscape cookie 文件）
#   - 方式 B：PSB_BACKUP_PASSWORD_FILE=/path/to/admin-password（仅一行站长口令；脚本登录获取临时会话并自动清理）
# 必填环境变量：
#   - PSB_BACKUP_URL=https://photos.example.com（若服务端配置了 https PSB_ADMIN_ORIGIN，必须走公网 HTTPS 入口）
# 可选环境变量：
#   - PSB_ADMIN_ORIGIN（默认同 PSB_BACKUP_URL，用于同源 Origin 校验）
#   - PSB_BACKUP_DIR（默认 ./backups）
#   - PSB_BACKUP_KEEP（默认 7，正整数）
#   - PSB_BACKUP_INCLUDE_GIT（默认 true）
set -eu

umask 077

check_secret_file_mode() {
  secret_path="$1"
  if [ ! -f "$secret_path" ]; then
    echo "backup-cron: credential file not found: $secret_path" >&2
    exit 2
  fi
  perms="$(stat -c '%a' "$secret_path" 2>/dev/null || stat -f '%Lp' "$secret_path" 2>/dev/null || true)"
  if [ -z "$perms" ]; then
    echo "backup-cron: unable to verify permissions of $secret_path" >&2
    exit 2
  fi
  # 仅允许属主权限（后两位 group/other 必须为 00）。
  case "$perms" in
    *00) ;;
    *)
      echo "backup-cron: refusing overly permissive credential file ($perms): $secret_path (run chmod 600)" >&2
      exit 2
      ;;
  esac
}

json_escape_string() {
  raw_value="$1"
  if command -v node >/dev/null 2>&1; then
    printf '%s' "$raw_value" | node -e "const s=require('fs').readFileSync(0,'utf8');process.stdout.write(JSON.stringify(s));"
    return
  fi
  if command -v python3 >/dev/null 2>&1; then
    printf '%s' "$raw_value" | python3 -c "import json,sys;sys.stdout.write(json.dumps(sys.stdin.read(), ensure_ascii=False))"
    return
  fi
  printf '%s\n' "$raw_value" | LC_ALL=C awk '
    BEGIN {
      for (i = 1; i < 32; i++) {
        c = sprintf("%c", i)
        if (i == 8) ctrl[c] = "\\b"
        else if (i == 9) ctrl[c] = "\\t"
        else if (i == 10) ctrl[c] = "\\n"
        else if (i == 12) ctrl[c] = "\\f"
        else if (i == 13) ctrl[c] = "\\r"
        else ctrl[c] = sprintf("\\u%04x", i)
      }
      ORS = ""
      print "\""
    }
    {
      if (NR > 1) print "\\n"
      n = length($0)
      for (j = 1; j <= n; j++) {
        ch = substr($0, j, 1)
        if (ch == "\\") print "\\\\"
        else if (ch == "\"") print "\\\""
        else if (ch in ctrl) print ctrl[ch]
        else print ch
      }
    }
    END {
      print "\""
    }
  '
}

if [ -n "${BACKUP_ENV_FILE:-}" ]; then
  if [ ! -f "$BACKUP_ENV_FILE" ]; then
    echo "backup-cron: BACKUP_ENV_FILE does not exist: $BACKUP_ENV_FILE" >&2
    exit 2
  fi
  check_secret_file_mode "$BACKUP_ENV_FILE"
  # shellcheck disable=SC1090
  . "$BACKUP_ENV_FILE"
fi

BASE_URL="${PSB_BACKUP_URL:-}"
if [ -z "$BASE_URL" ]; then
  echo "backup-cron: PSB_BACKUP_URL is required" >&2
  exit 2
fi
BASE_URL="${BASE_URL%/}"
ORIGIN="${PSB_ADMIN_ORIGIN:-$BASE_URL}"
case "$BASE_URL:$ORIGIN" in
  http://*:https://*)
    echo "backup-cron: PSB_BACKUP_URL uses http:// while PSB_ADMIN_ORIGIN requires https:// — point PSB_BACKUP_URL at the HTTPS reverse-proxy URL" >&2
    exit 2
    ;;
esac
BACKUP_DIR="${PSB_BACKUP_DIR:-./backups}"
KEEP="${PSB_BACKUP_KEEP:-7}"
INCLUDE_GIT="${PSB_BACKUP_INCLUDE_GIT:-true}"

case "$KEEP" in
  ''|*[!0-9]*|0)
    echo "backup-cron: PSB_BACKUP_KEEP must be a positive integer (got: $KEEP)" >&2
    exit 2
    ;;
esac

case "$INCLUDE_GIT" in
  true|false) ;;
  *)
    echo "backup-cron: PSB_BACKUP_INCLUDE_GIT must be true or false (got: $INCLUDE_GIT)" >&2
    exit 2
    ;;
esac

TMP_DIR="$(mktemp -d)"
TMP_ARCHIVE=""
COOKIE_JAR=""
LOGGED_IN="false"
MAX_TIME="${PSB_BACKUP_MAX_TIME:-900}"
cleanup() {
  if [ "$LOGGED_IN" = "true" ] && [ -n "$COOKIE_JAR" ] && [ -f "$COOKIE_JAR" ]; then
    curl -fsS --connect-timeout 5 --max-time 15 \
      -b "$COOKIE_JAR" \
      -X POST \
      -H "Origin: $ORIGIN" \
      -H "Content-Type: application/json" \
      -d '{}' \
      "$BASE_URL/api/auth/logout" >/dev/null 2>&1 || true
  fi
  if [ -n "$TMP_ARCHIVE" ] && [ -f "$TMP_ARCHIVE" ]; then
    rm -f "$TMP_ARCHIVE"
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM
if [ -n "${PSB_BACKUP_COOKIE_FILE:-}" ]; then
  check_secret_file_mode "$PSB_BACKUP_COOKIE_FILE"
  COOKIE_JAR="$PSB_BACKUP_COOKIE_FILE"
elif [ -n "${PSB_BACKUP_PASSWORD_FILE:-}" ]; then
  check_secret_file_mode "$PSB_BACKUP_PASSWORD_FILE"
  COOKIE_JAR="$TMP_DIR/session.cookies"
  if [ "$(wc -l < "$PSB_BACKUP_PASSWORD_FILE" | tr -d ' ')" -gt 1 ]; then
    echo "backup-cron: password file must contain a single line" >&2
    exit 2
  fi
  PASSWORD="$(tr -d '\r\n' < "$PSB_BACKUP_PASSWORD_FILE")"
  if [ -z "$PASSWORD" ]; then
    echo "backup-cron: password file is empty" >&2
    exit 2
  fi
  ESCAPED_PASSWORD="$(json_escape_string "$PASSWORD")"
  printf '{"password":%s}' "$ESCAPED_PASSWORD" | curl -fsS \
    --connect-timeout 15 --max-time 60 \
    -c "$COOKIE_JAR" \
    -X POST \
    -H "Origin: $ORIGIN" \
    -H "Content-Type: application/json" \
    --data-binary @- \
    "$BASE_URL/api/auth/login" >/dev/null
  unset PASSWORD ESCAPED_PASSWORD
  LOGGED_IN="true"
else
  echo "backup-cron: set PSB_BACKUP_COOKIE_FILE or PSB_BACKUP_PASSWORD_FILE" >&2
  exit 2
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/psb-project-backup-$STAMP.tar.gz"
TMP_ARCHIVE="$TARGET.tmp.$$"

HEADERS_FILE="$TMP_DIR/headers.txt"
curl -fsS \
  --connect-timeout 15 --max-time "$MAX_TIME" \
  -D "$HEADERS_FILE" \
  -b "$COOKIE_JAR" \
  -X POST \
  -H "Origin: $ORIGIN" \
  -H "Content-Type: application/json" \
  -d "{\"includeGit\":$INCLUDE_GIT}" \
  -o "$TMP_ARCHIVE" \
  "$BASE_URL/api/backup/archive"

RESP_CT="$(tr -d '\r' < "$HEADERS_FILE" | grep -i '^content-type:' | tail -n 1 || true)"
case "$RESP_CT" in
  *application/json*)
    echo "backup-cron: server returned JSON error instead of archive:" >&2
    cat "$TMP_ARCHIVE" >&2
    echo "" >&2
    exit 1
    ;;
esac

if [ ! -s "$TMP_ARCHIVE" ]; then
  echo "backup-cron: downloaded backup archive is empty" >&2
  exit 1
fi

gzip -t "$TMP_ARCHIVE"
chmod 600 "$TMP_ARCHIVE"
mv "$TMP_ARCHIVE" "$TARGET"
TMP_ARCHIVE=""

# 保留最新 KEEP 份备份，按文件名（UTC 时间戳）逆序删除多余旧归档（兼容目录含空格）。
COUNT=0
OLD_IFS="$IFS"
IFS='
'
set -- "$BACKUP_DIR"/psb-project-backup-*.tar.gz
if [ -e "$1" ]; then
  SORTED_FILES="$(printf '%s\n' "$@" | LC_ALL=C sort -r)"
  for file in $SORTED_FILES; do
    COUNT=$((COUNT + 1))
    if [ "$COUNT" -gt "$KEEP" ]; then
      rm -f "$file"
    fi
  done
fi
IFS="$OLD_IFS"

echo "backup-cron: saved $TARGET (kept up to $KEEP archives)"
