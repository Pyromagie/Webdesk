#!/bin/sh
# Installiert oder aktualisiert WebDesk:
#   curl -fsSL https://raw.githubusercontent.com/Pyromagie/Webdesk/main/install.sh | sudo sh
# Mit Optionen:
#   curl -fsSL https://raw.githubusercontent.com/Pyromagie/Webdesk/main/install.sh | sudo sh -s -- --host 0.0.0.0
set -eu

APP=/opt/webdesk
CONFIG=/etc/webdesk.conf
SYSTEMD_UNIT=/etc/systemd/system/webdesk.service
OPENRC_SCRIPT=/etc/init.d/webdesk
DOWNLOAD_URL=${WEBDESK_DOWNLOAD_URL:-https://github.com/Pyromagie/Webdesk/releases/latest/download}

usage() {
  cat <<'END'
WebDesk installieren oder aktualisieren. Optionen:
  --host ADRESSE  Adresse, auf der WebDesk erreichbar ist (Standard 127.0.0.1 = nur dieser Rechner,
                  0.0.0.0 = alle Netzwerke)
  --port PORT     Port (Standard 8700)
  --uninstall     WebDesk entfernen (Dateien der Benutzer bleiben unberührt)
END
}

say() { printf '%s\n' "$*"; }
fail() { printf 'Fehler: %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

# ---------- system ----------
is_musl() { ! getconf GNU_LIBC_VERSION >/dev/null 2>&1; }

package_name() {
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) fail "Dieser Prozessor wird nicht unterstützt: $(uname -m). Möglich sind x86_64 und arm64." ;;
  esac
  if is_musl; then say "webdesk-linux-$arch-musl"; else say "webdesk-linux-$arch"; fi
}

check_glibc() {
  is_musl && return
  version=$(getconf GNU_LIBC_VERSION | cut -d' ' -f2)
  major=${version%%.*} minor=${version#*.}
  [ "$major" -gt 2 ] || [ "${minor%%.*}" -ge 28 ] ||
    fail "Dieses Linux ist zu alt: glibc $version gefunden, mindestens 2.28 nötig."
}

has_chkpwd() {
  for dir in /usr/bin /usr/sbin /bin /sbin; do [ -x "$dir/unix_chkpwd" ] && return; done
  return 1
}
# the setpriv of BusyBox cannot change the user
has_setpriv() { setpriv --help 2>&1 | grep -q -- --reuid; }
has_requirements() { has tar && has gzip && has sha256sum && has_setpriv && has_chkpwd; }

install_requirements() {
  has_requirements && return
  say "Installiere fehlende Systempakete …"
  if has apt-get; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tar gzip util-linux libpam-modules-bin
  elif has dnf; then dnf install -y -q tar gzip util-linux pam
  elif has yum; then yum install -y -q tar gzip util-linux pam
  elif has zypper; then zypper --non-interactive --quiet install tar gzip util-linux pam
  elif has pacman; then pacman -S --needed --noconfirm tar gzip util-linux pam
  elif has apk; then apk add --quiet setpriv linux-pam
  fi >/dev/null || true
  hash -r # forget where the old setpriv was
  has_requirements || fail "Bitte zuerst installieren: tar, gzip, sha256sum, setpriv (util-linux) und unix_chkpwd (pam)."
}

# ---------- application ----------
check_target() {
  [ -e "$APP" ] || return 0
  if [ -e "$APP/.git" ] || [ ! -x "$APP/bin/node" ]; then
    fail "$APP gibt es schon, wurde aber nicht mit diesem Skript installiert. Bitte zuerst wegräumen."
  fi
}

download_app() {
  name=$(package_name)
  temp=$(mktemp -d)
  trap 'rm -rf "$temp" "$APP.new"' EXIT
  say "Lade $name …"
  curl -fL --progress-bar -o "$temp/$name.tar.gz" "$DOWNLOAD_URL/$name.tar.gz" || fail "Download fehlgeschlagen."
  curl -fsSL -o "$temp/SHA256SUMS" "$DOWNLOAD_URL/SHA256SUMS" || fail "Download der Prüfsummen fehlgeschlagen."
  (cd "$temp" && grep " $name.tar.gz\$" SHA256SUMS | sha256sum -c - >/dev/null) || fail "Die Prüfsumme stimmt nicht."
  rm -rf "$APP.new"
  mkdir -p "$APP.new"
  tar -xzf "$temp/$name.tar.gz" -C "$APP.new" --strip-components=1
}

replace_app() {
  rm -rf "$APP"
  mv "$APP.new" "$APP"
  if has restorecon; then restorecon -R "$APP" || true; fi
}

# ---------- settings ----------
write_config() {
  if [ ! -e "$CONFIG" ]; then
    cat >"$CONFIG" <<'END'
# Einstellungen von WebDesk. Nach Änderungen neu starten: systemctl restart webdesk
# 127.0.0.1 = nur dieser Rechner, 0.0.0.0 = alle Netzwerke, oder die IP eines bestimmten Netzwerks
HOST=127.0.0.1
PORT=8700
# HTTPS: Pfade zu Zertifikat und Schlüssel (PEM)
#TLS_CERT=
#TLS_KEY=
END
  fi
  [ -z "$host" ] || set_config HOST "$host"
  [ -z "$port" ] || set_config PORT "$port"
}

set_config() {
  if grep -q "^$1=" "$CONFIG"; then sed -i "s/^$1=.*/$1=$2/" "$CONFIG"; else say "$1=$2" >>"$CONFIG"; fi
}

# ---------- service ----------
uses_systemd() { [ -d /run/systemd/system ]; }
uses_openrc() { has rc-service && [ -e /run/openrc ]; }

stop_service() {
  if uses_systemd; then systemctl stop webdesk 2>/dev/null || true
  elif uses_openrc; then rc-service --ifexists webdesk stop >/dev/null 2>&1 || true
  fi
}

start_service() {
  if uses_systemd; then
    cat >"$SYSTEMD_UNIT" <<END
[Unit]
Description=WebDesk (Dateien, Terminals und Editor im Browser)
After=network.target

[Service]
EnvironmentFile=$CONFIG
ExecStart=$APP/bin/node $APP/server.js
Restart=on-failure
RestartSec=3
OOMPolicy=continue

[Install]
WantedBy=multi-user.target
END
    systemctl daemon-reload
    systemctl enable --quiet webdesk
    systemctl restart webdesk
  elif uses_openrc; then
    cat >"$OPENRC_SCRIPT" <<END
#!/sbin/openrc-run
name=WebDesk
supervisor=supervise-daemon
command=$APP/bin/node
command_args=$APP/server.js
respawn_delay=3
respawn_max=0
output_log=/var/log/webdesk.log
error_log=/var/log/webdesk.log

set -a
. $CONFIG
set +a

depend() {
  need localmount
  after net
}
END
    chmod 755 "$OPENRC_SCRIPT"
    rc-update add webdesk default >/dev/null
    rc-service webdesk restart >/dev/null
  else
    return 1
  fi
}

# Reads the settings back, because an existing file is kept on updates.
load_config() {
  HOST='' PORT='' TLS_CERT=''
  # shellcheck disable=SC1090
  . "$CONFIG"
  scheme=http
  [ -z "$TLS_CERT" ] || scheme=https
}

wait_until_running() {
  case "$HOST" in
    0.0.0.0 | ::) address=127.0.0.1 ;;
    *:*) address="[$HOST]" ;;
    *) address=$HOST ;;
  esac
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    curl -fsk --max-time 2 -o /dev/null "$scheme://$address:$PORT/" && return
    sleep 1
  done
  return 1
}

report() {
  say ""
  case "$HOST" in
    127.* | localhost | ::1)
      say "WebDesk läuft: $scheme://$HOST:$PORT (nur von diesem Rechner aus erreichbar)"
      say "Für andere Geräte das Skript noch einmal mit --host ausführen, siehe README."
      ;;
    0.0.0.0 | ::) say "WebDesk läuft: $scheme://<IP dieses Rechners>:$PORT" ;;
    *) say "WebDesk läuft: $scheme://$HOST:$PORT" ;;
  esac
  case "$scheme $HOST" in
    "http 127."* | "http localhost" | "http ::1") ;;
    http*) say "Achtung: Ohne HTTPS werden Passwörter unverschlüsselt übertragen. Nur über VPN oder im eigenen Netz nutzen." ;;
  esac
  say "Anmelden mit Name und Passwort eines normalen Linux-Benutzers (nicht root)."
  say "Einstellungen: $CONFIG"
}

uninstall() {
  check_target
  stop_service
  if uses_systemd; then systemctl disable --quiet webdesk 2>/dev/null || true; fi
  if uses_openrc; then rc-update del webdesk default >/dev/null 2>&1 || true; fi
  rm -rf "$APP" "$CONFIG" "$SYSTEMD_UNIT" "$OPENRC_SCRIPT" /run/webdesk /var/lib/webdesk /var/log/webdesk.log
  if uses_systemd; then systemctl daemon-reload; fi
  say "WebDesk ist entfernt."
}

main() {
  host='' port='' action=install
  while [ $# -gt 0 ]; do
    case "$1" in
      --host | --port)
        [ $# -ge 2 ] || fail "Nach $1 fehlt ein Wert."
        if [ "$1" = --host ]; then host=$2; else port=$2; fi
        shift
        ;;
      --uninstall) action=uninstall ;;
      -h | --help) usage && exit ;;
      *) usage >&2 && fail "Unbekannte Option: $1" ;;
    esac
    shift
  done
  case "$host" in *[!A-Za-z0-9.:-]*) fail "Ungültige Adresse: $host" ;; esac
  case "$port" in *[!0-9]*) fail "Ungültiger Port: $port" ;; esac

  [ "$(uname -s)" = Linux ] || fail "WebDesk läuft nur unter Linux."
  [ "$(id -u)" = 0 ] || fail "Bitte mit sudo oder als root ausführen."
  if [ "$action" = uninstall ]; then uninstall && exit; fi

  check_glibc
  check_target
  install_requirements
  download_app
  stop_service
  replace_app
  write_config
  load_config
  if ! start_service; then
    say "Installiert, aber ohne Autostart: Hier läuft weder systemd noch OpenRC. Von Hand starten (als root):"
    say "  set -a; . $CONFIG; set +a; $APP/bin/node $APP/server.js"
  elif wait_until_running; then
    report
  else
    fail "WebDesk antwortet nicht. Ursache suchen mit: journalctl -u webdesk  (OpenRC: /var/log/webdesk.log)"
  fi
}

# The call is at the very end, so that an interrupted download of this script does nothing.
main "$@"
