#!/bin/sh
# StreamIQ gateway: install, or update in place (item 4). The web app's
# Gateways -> Add gateway shows the first-run command (it sets STREAMIQ_API_URL +
# STREAMIQ_ENROLL_TOKEN); later, updating is just:
#   curl -fsSL https://github.com/bifi627/streamiq/releases/latest/download/install.sh | sh
# (another install dir: STREAMIQ_DIR=<dir> sh, as the gateway's update notice prints it)
# The state dir (cert, credential, paired browsers) is never touched.
set -eu
umask 077 # state, gateway.env and the log are for this user only
DIR="${STREAMIQ_DIR:-$HOME/.local/share/streamiq}"
DL="${STREAMIQ_DOWNLOAD:-https://github.com/bifi627/streamiq/releases/latest/download}"

os=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$(uname -m)" in
  x86_64 | amd64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "StreamIQ: unsupported CPU $(uname -m)" >&2; exit 1 ;;
esac
bin="streamiq-gateway-$os-$arch"

if [ ! -f "$DIR/gateway.env" ] && [ -z "${STREAMIQ_API_URL:-}" ]; then
  echo "StreamIQ: first install needs the command from the web app (Gateways -> Add gateway)" >&2
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/$bin" "$DL/$bin"
curl -fsSL -o "$tmp/SHA256SUMS" "$DL/SHA256SUMS"
if command -v sha256sum >/dev/null 2>&1; then sum="sha256sum"; else sum="shasum -a 256"; fi
(cd "$tmp" && grep "[ *]$bin$" SHA256SUMS | $sum -c - >/dev/null) || {
  echo "StreamIQ: checksum mismatch for $bin, not installing" >&2
  exit 1
}

mkdir -p "$DIR/state"
# Update: the installed (old) binary backs up its own state first, and is kept
# next to it, for `gateway rollback` (#296). No backup, no update. A gateway
# older than `gateway backup` (#52) can't: it's replaced without one.
keep=
chmod +x "$tmp/$bin"
if [ ! -f "$DIR/state/gateway.json" ]; then
  : # not enrolled (fresh install, failed enrollment, removed gateway): nothing to roll back to
elif [ -x "$DIR/gateway" ] && "$DIR/gateway" -h 2>/dev/null | grep -q '^  backup '; then
  ver=$("$DIR/gateway" version 2>/dev/null) || ver=unknown
  # A re-run of the installed release keeps no copy (it would push the real previous one out).
  if ! cmp -s "$DIR/gateway" "$tmp/$bin"; then
    keep="$DIR/backups/$(date +%Y%m%d-%H%M%S)-$ver"
    mkdir -p "$keep" # umask 077: 0700
    "$DIR/gateway" backup "$keep/state.zip" >/dev/null || {
      rm -rf "$keep"
      echo "StreamIQ: backing up the installed gateway failed, nothing changed" >&2
      exit 1
    }
  fi
elif [ -f "$DIR/gateway" ]; then
  echo "StreamIQ: the installed gateway can't back itself up; updating without a rollback point" >&2
fi
# Running copy (update), as the gateway's own stop does: gateway.pid names one
# started any way (./gateway, gateway run) while its process is still a gateway;
# pkill, one older than the pid file (started by its full path).
stopped=
# Its name: /proc on Linux (BusyBox ps has no -p), ps on macOS.
pid=$(cat "$DIR/gateway.pid" 2>/dev/null) &&
  comm=$(cat "/proc/$pid/comm" 2>/dev/null || ps -p "$pid" -o comm= 2>/dev/null) &&
  [ "$(basename "$comm")" = gateway ] &&
  kill "$pid" 2>/dev/null && stopped=1
pkill -f "^$DIR/gateway$" 2>/dev/null && stopped=1
[ -n "$stopped" ] && sleep 1
[ -n "$keep" ] && mv "$DIR/gateway" "$keep/gateway"
mv "$tmp/$bin" "$DIR/gateway" || {
  [ -n "$keep" ] && mv "$keep/gateway" "$DIR/gateway"
  exit 1
}
# The last 3 updates' backups stay (as gateway update keeps them).
# shellcheck disable=SC2012 # backup dirs are timestamps the gateway names; ls | sort is the newest-first order
[ -d "$DIR/backups" ] && ls -1 "$DIR/backups" | sort -r | tail -n +4 | while read -r d; do rm -rf "${DIR:?}/backups/$d"; done

if [ ! -f "$DIR/gateway.env" ]; then
  # Ports: the first free pair (Jellyfin, local page) from 8096/8097 on, so an
  # install in another STREAMIQ_DIR runs beside this one; a port set on the
  # command is taken as it is. Without bash (/dev/tcp) every port looks free.
  busy() { bash -c 'exec 3<>"/dev/tcp/127.0.0.1/$1"' _ "$1" 2>/dev/null; }
  p=8096
  while { [ -z "${STREAMIQ_ORIGIN:-}" ] && busy $p; } || { [ -z "${STREAMIQ_PAGE_PORT:-}" ] && busy $((p + 1)); }; do
    p=$((p + 2))
  done
  {
    echo "STREAMIQ_API_URL=$STREAMIQ_API_URL"
    echo "STREAMIQ_STATE_DIR=$DIR/state"
    echo "STREAMIQ_ORIGIN=${STREAMIQ_ORIGIN:-http://localhost:$p}"
    echo "STREAMIQ_PAGE_PORT=${STREAMIQ_PAGE_PORT:-$((p + 1))}"
    # Optional first-install settings persist, so updates keep them.
    [ -n "${STREAMIQ_NAME:-}" ] && echo "STREAMIQ_NAME=$STREAMIQ_NAME"
    true
  } > "$DIR/gateway.env"
fi

# The enrollment token only matters on the first start; it is never stored.
rm -f "$DIR/state/page-link" # the installer waits for this start's fresh link
# A backup onto this machine (#52): restored before the first start, so it doesn't enroll a new gateway.
if [ -n "${STREAMIQ_RESTORE:-}" ]; then
  "$DIR/gateway" restore "$STREAMIQ_RESTORE" || exit 1
fi
# With systemd: a unit starts it now and at boot (gateway service install, as
# root via sudo); without, or when that fails: nohup, started by hand after a reboot.
service=
if [ -d /run/systemd/system ]; then
  if (cd "$DIR" && ./gateway service install); then
    service=1
    # The crontab line older installers printed would start a second copy at boot.
    # As the installer printed it, and as docs/install.md did (~ for $HOME).
    old="@reboot cd $DIR && ./gateway"
    tilde="@reboot cd ~${DIR#"$HOME"} && ./gateway"
    if crontab -l 2>/dev/null | grep -qF -e "$old" -e "$tilde"; then
      if crontab -l | grep -vF -e "$old" -e "$tilde" | crontab -; then
        echo "StreamIQ: removed your @reboot crontab line, the service replaces it"
      else
        echo "StreamIQ: remove the @reboot line for $DIR yourself (crontab -e): it would start a second copy" >&2
      fi
    fi
  else
    echo "StreamIQ: no systemd service (above), starting it without one" >&2
  fi
fi
[ -z "$service" ] && (cd "$DIR" && nohup "$DIR/gateway" >> "$DIR/gateway.log" 2>&1 &)
sleep 2
echo "StreamIQ gateway started"
echo "  installed:  $DIR"
port=$(sed -n 's/^STREAMIQ_PAGE_PORT=//p' "$DIR/gateway.env")
echo "  local page: http://localhost:${port:-8097}"
# The gateway writes its LAN login link once enrolled (page token, item 6 / #42).
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -f "$DIR/state/page-link" ] && break; sleep 1; done
[ -f "$DIR/state/page-link" ] && echo "  from another device: $(cat "$DIR/state/page-link")"
echo "  log:        $DIR/gateway.log"
[ -z "$service" ] && echo "  no autostart: start it again after a reboot (docs/install.md, Start on boot)"
true
