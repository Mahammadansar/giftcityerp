#!/usr/bin/env bash
# Creates a company and its owner, then sends its settings (currency, time zone, details, logo) before anyone
# can enter an order, a payment, or a check in. Run it on the server, which is the only place the platform
# administrator can sign in from. Make that account first: see "Platform administrator" in README.md.
#   bash /opt/order-desk/deploy/vps/create-company.sh /opt/order-desk/deploy/gift-city-settings.json
# Passwords are typed at hidden prompts and saved nowhere.
# The answers are read into variables by name, which shellcheck cannot follow.
# shellcheck disable=SC2154
set -euo pipefail
settings="${1:-}"
[ -f "$settings" ] || { echo "Usage: bash create-company.sh <settings file>" >&2; exit 1; }
base="http://127.0.0.1:${PORT:-3001}"
umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

ask() { read -rp "$2: " "$1"; }
ask_secret() {
  read -rsp "$2: " "$1"
  echo
}
# Builds a JSON object from name/value pairs, so quotes in a name or password cannot break it.
json() { node -e 'const a = process.argv.slice(1); const o = {}; for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1]; process.stdout.write(JSON.stringify(o))' -- "$@"; }

# call <method> <path> <body file or -> [curl arguments]: fails with the app's own message.
call() {
  local method="$1" path="$2" body="$3" status
  shift 3
  status="$(curl -sS -X "$method" -H 'Content-Type: application/json' --data-binary "@$body" -D "$tmp/headers" -o "$tmp/answer" -w '%{http_code}' "$@" "$base$path")"
  case "$status" in
    2??) ;;
    *)
      echo "$method $path was refused ($status): $(cat "$tmp/answer")" >&2
      exit 1
      ;;
  esac
}
# The session cookie is marked Secure and this is plain http to the same machine, so it is passed back by hand.
keep_cookie() { sed -n 's/^[Ss]et-[Cc]ookie: \([^;]*\).*/Cookie: \1/p' "$tmp/headers" >"$1"; }

ask admin_email "Platform administrator email"
ask_secret admin_password "Platform administrator password"
json email "$admin_email" password "$admin_password" | call POST /api/platform/login -
keep_cookie "$tmp/platform"

ask company "Company name (for example Gift City)"
ask slug "Short name, small letters (for example gift-city)"
ask currency "Currency [QAR]"
currency="${currency:-QAR}"
ask owner_name "Owner's name"
ask owner_email "Owner's email"
ask_secret owner_password "Owner's password (8 characters or more)"
ask_secret owner_again "Owner's password again"
[ "$owner_password" = "$owner_again" ] || { echo "The two passwords are not the same." >&2; exit 1; }

node -e 'const [name, slug, currency, n, e, p] = process.argv.slice(1); process.stdout.write(JSON.stringify({ name, slug, currency, owner: { name: n, email: e, password: p } }))' \
  -- "$company" "$slug" "$currency" "$owner_name" "$owner_email" "$owner_password" |
  call POST /api/platform/tenants - -H @"$tmp/platform"
echo "Company created."

json email "$owner_email" password "$owner_password" | call POST /api/auth/login -
keep_cookie "$tmp/owner"
call PATCH /api/settings "$settings" -H @"$tmp/owner"
node -e 'const { settings } = JSON.parse(require("fs").readFileSync(process.argv[1])); console.log(`Settings saved. Currency: ${settings.currency}. Time zone: ${settings.timezone || "NOT SET"}.`)' "$tmp/answer"

echo '{}' | call POST /api/auth/logout - -H @"$tmp/owner"
echo '{}' | call POST /api/platform/logout - -H @"$tmp/platform"
