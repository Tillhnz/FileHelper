#!/bin/zsh
# FileHelper-Abgleich für den Mac
#   Kopiert 3D-Modelle aus dem Benutzerordner in die 3D-Bibliothek des FileHelpers und öffnet
#   Modelle aus der Bibliothek in SolidCraft. Die Originale werden nur gelesen, nie verändert oder gelöscht.
#
#   filehelper-sync.sh install <Adresse>   einrichten (fragt nach dem Geräteschlüssel)
#   filehelper-sync.sh sync                jetzt abgleichen
#   filehelper-sync.sh open <filehelper://…>
#   filehelper-sync.sh uninstall           wieder entfernen
emulate -L zsh
setopt pipefail no_unset
export LC_ALL=en_US.UTF-8

BASE_DIR="${FH_SYNC_DIR:-$HOME/Library/Application Support/FileHelper}"
SOURCE="${FH_SYNC_HOME:-$HOME}"
APP="$HOME/Applications/FileHelper Abgleich.app"
LABEL="de.filehelper.sync"
AGENT="$HOME/Library/LaunchAgents/$LABEL.plist"
KEYCHAIN="filehelper-sync"
EXTS=(stl 3mf step stp igs iges obj sc solidcraft scprt scasm f3d)

die() { print -u2 -- "Fehler: $*"; exit 1; }
log() { print -r -- "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$BASE_DIR/abgleich.log"; }

token() {
  [[ -n "${FH_SYNC_TOKEN:-}" ]] && { print -r -- "$FH_SYNC_TOKEN"; return; }
  security find-generic-password -s "$KEYCHAIN" -w 2>/dev/null
}

# Schlüssel über die Standardeingabe an curl geben, damit er nicht in der Prozessliste steht
request() {
  print -r -- "header = \"Authorization: Bearer $TOKEN\"" | curl -K - -fsS -H "X-FileHelper: 1" --connect-timeout 10 "$@"
}

urlencode() {
  local LC_ALL=C s="$1" out="" c i
  for (( i = 1; i <= ${#s}; i++ )); do
    c="${s[i]}"
    if [[ "$c" == [A-Za-z0-9._~/-] ]]; then out+="$c"; else out+=$(printf '%%%02X' "'$c"); fi
  done
  print -r -- "$out"
}

list_models() {
  local -a names prune
  local e x
  for e in $EXTS; do names+=(-o -iname "*.$e"); done
  prune=(-path "$SOURCE/Library" -o -path "$SOURCE/Applications" -o -name ".?*" -o -name node_modules -o -name "*.app"
         -o -name "anaconda3" -o -name "miniconda3")
  if [[ -r "$BASE_DIR/ausschluss.txt" ]]; then
    while IFS= read -r x; do [[ -n "$x" && "$x" != \#* ]] && prune+=(-o -path "$SOURCE/$x"); done < "$BASE_DIR/ausschluss.txt"
  fi
  # Erst Dateien, die seit 10 Sekunden ruhen – sonst käme eine halb gespeicherte Datei an
  find "$SOURCE" -mindepth 1 -type d \( $prune \) -prune -o -type f ! -name ".*" \( ${names[2,-1]} \) ! -mtime -10s -print0 2>/dev/null \
    | xargs -0 stat -f '%z%t%m%t%N' 2>/dev/null
}

sync_now() {
  URL="$(cat "$BASE_DIR/adresse" 2>/dev/null)" || die "Noch nicht eingerichtet."
  TOKEN="$(token)"; [[ -n "$TOKEN" ]] || die "Geräteschlüssel fehlt im Schlüsselbund."
  local lock="$BASE_DIR/.laeuft"
  [[ -d "$lock" && -n "$(find "$lock" -maxdepth 0 -mmin +120)" ]] && rmdir "$lock"
  mkdir "$lock" 2>/dev/null || return 0  # läuft schon
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"; rmdir "$BASE_DIR/.laeuft" 2>/dev/null' EXIT
  trap 'exit 130' INT TERM

  list_models > "$TMP/voll"
  local -a lines need
  lines=("${(@f)$(<"$TMP/voll")}")
  local l
  for l in "${lines[@]}"; do
    [[ -n "$l" ]] || continue
    print -r -- "${l%%$'\t'*}"$'\t'"${${l#*$'\t'}%%$'\t'*}"$'\t'"${${l#*$'\t'*$'\t'}#$SOURCE/}"
  done > "$TMP/liste"
  request -X POST -H "Content-Type: text/plain" --data-binary "@$TMP/liste" -o "$TMP/plan" "$URL/api/sync/plan" 2>"$TMP/err" \
    || { log "Plan fehlgeschlagen: $(<"$TMP/err")"; die "$(<"$TMP/err")"; }
  need=(${(f)"$(<"$TMP/plan")"})
  local n ok=0 bad=0 size mtime rel
  lines=("${(@f)$(<"$TMP/liste")}")
  for n in $need; do
    l="${lines[n]}"
    size="${l%%$'\t'*}"; mtime="${${l#*$'\t'}%%$'\t'*}"; rel="${l#*$'\t'*$'\t'}"
    if request -o /dev/null -T "$SOURCE/$rel" "$URL/api/sync/file?size=$size&mtime=$mtime&path=$(urlencode "$rel")" 2>"$TMP/err"; then
      (( ok++ ))
    else
      (( bad++ )); log "Nicht übertragen: $rel – $(<"$TMP/err")"
    fi
  done
  if (( ok )); then request -o /dev/null -X POST "$URL/api/sync/done" 2>/dev/null; fi
  if (( ok || bad )); then log "$ok übertragen, $bad fehlgeschlagen"; fi
  print -- "$ok übertragen, $bad fehlgeschlagen, $(( ${#lines} - ${#need} )) unverändert"
  (( bad == 0 ))
}

# filehelper://open?path=… – öffnet nur vorhandene 3D-Dateien im Benutzerordner, sonst nichts
open_model() {
  local url="$1" rel file
  [[ "$url" == filehelper://open\?path=* ]] || die "Unbekannter Link."
  rel="${url#filehelper://open\?path=}"
  [[ "$rel" != *\\* ]] || die "Ungültiger Pfad."
  rel="$(printf '%b' "${rel//\%/\\x}")"
  [[ "/$rel/" != */../* && "$rel" != *$'\n'* ]] || die "Ungültiger Pfad."
  file="$SOURCE/${rel#/}"
  (( ${EXTS[(Ie)${(L)file:e}]} )) || die "Das ist kein 3D-Modell."
  [[ -f "$file" ]] || die "Die Datei liegt nicht mehr auf diesem Mac: $rel"
  ${FH_OPEN:-open} -a SolidCraft "$file"
}

install_all() {
  local url="${1%/}"
  [[ "$url" == http://* || "$url" == https://* ]] || die "Adresse des FileHelpers fehlt, z. B. https://dateien.example.de"
  mkdir -p "$BASE_DIR" "$HOME/Applications" "$HOME/Library/LaunchAgents"
  cp "$0" "$BASE_DIR/filehelper-sync.sh" && chmod 700 "$BASE_DIR/filehelper-sync.sh"
  print -r -- "$url" > "$BASE_DIR/adresse"
  print "Bitte den Geräteschlüssel aus dem FileHelper einfügen (wird zweimal abgefragt, die Eingabe bleibt unsichtbar):"
  security add-generic-password -U -s "$KEYCHAIN" -a filehelper -w || die "Schlüssel wurde nicht gespeichert."
  build_app "$APP"
  cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/usr/bin/open</string><string>-g</string><string>-j</string><string>-a</string><string>$APP</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>300</integer>
</dict></plist>
PLIST
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null
  launchctl bootstrap "gui/$UID" "$AGENT" || die "Der automatische Start konnte nicht eingerichtet werden."
  print "Fertig. Der erste Abgleich läuft jetzt. Fragt macOS nach Zugriff auf Ordner, bitte erlauben."
}

# Kleine App: nötig für filehelper://-Links und damit macOS nach dem Zugriff auf Downloads & Co. fragen kann
build_app() {
  local app="$1" plist="$1/Contents/Info.plist"
  rm -rf "$app"
  osacompile -o "$app" \
    -e 'property tool : "/bin/zsh " & quoted form of (POSIX path of (path to library folder from user domain) & "Application Support/FileHelper/filehelper-sync.sh")' \
    -e 'on run' -e 'try' -e 'do shell script tool & " sync"' -e 'end try' -e 'end run' \
    -e 'on open location u' -e 'try' -e 'do shell script tool & " open " & quoted form of u' \
    -e 'on error m' -e 'display alert "FileHelper" message m' -e 'end try' -e 'end open location' || die "Die Hilfs-App konnte nicht erstellt werden."
  /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string $LABEL" "$plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $LABEL" "$plist"
  /usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" -c "Add :CFBundleURLTypes array" -c "Add :CFBundleURLTypes:0 dict" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLName string FileHelper" -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string filehelper" "$plist" || die "Die Hilfs-App konnte nicht angepasst werden."
  codesign --force --deep -s - "$app" 2>/dev/null || die "Die Hilfs-App konnte nicht signiert werden."
}

uninstall_all() {
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null
  rm -f "$AGENT"
  rm -rf "$APP" "$BASE_DIR"
  security delete-generic-password -s "$KEYCHAIN" >/dev/null 2>&1
  print "Entfernt. Deine Modelle auf dem Mac und im FileHelper bleiben erhalten."
}

case "${1:-}" in
  install) install_all "${2:-}" ;;
  sync) sync_now ;;
  open) open_model "${2:-}" ;;
  build-app) build_app "${2:?}" ;;
  uninstall) uninstall_all ;;
  *) print "Aufruf: $0 install <Adresse> | sync | open <Link> | uninstall"; exit 2 ;;
esac
