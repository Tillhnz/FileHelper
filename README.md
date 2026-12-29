# FileHelper

Deine Dateien von der NAS – mit einer schicken Oberfläche im Browser und auf dem Handy. Läuft als kleiner LXC-Container auf deinem Proxmox-Server, Design wie die [Proxmox Zentrale (BetterProxmoxUI)](https://github.com/Tillhnz/BetterProxmoxUI).

## Was FileHelper kann

- **Alle Freigaben auf einen Blick** – jeder Ordner, der im Container unter `/mnt` eingebunden ist (z. B. NAS-Freigaben per NFS oder SMB), erscheint als eigene Freigabe mit freiem Speicherplatz
- **Ansehen ohne Herunterladen** – Fotos (auch iPhone-HEIC und Kamera-RAW wie Fujifilm `.RAF`), Videos mit Vorspulen, Musik, PDFs und Textdateien; durchblättern mit Pfeiltasten oder Wischen
- **PDFs überall** – am Rechner mit dem eingebauten PDF-Betrachter des Browsers, auf Handy und Tablet mit [PDF.js](https://mozilla.github.io/pdf.js/) (Apache-2.0; Chrome auf Android kann PDFs nicht in einer Seite zeigen): Seiten laden erst beim Hinscrollen, große Dateien werden stückweise geladen, Zoom per Knopf oder zwei Fingern
- **3D-Modelle ansehen** – STL, 3MF, STEP/STP, IGES und OBJ direkt im Browser drehen, zoomen und verschieben (auch per Touch), mit Maßen in mm, Druckbett-Raster und Ansichten Iso/Vorne/Seite/Oben; STEP-Farben werden übernommen. STEP/IGES liest der CAD-Kern OpenCascade ([occt-import-js](https://github.com/kovacsv/occt-import-js), LGPL-2.1), der beim Installieren geladen wird
- **3D-Bibliothek** – sammelt alle 3D-Modelle (STL, 3MF, STEP, IGES, OBJ, SolidCraft, Fusion) aus allen Freigaben als Karten mit Vorschaubild, Suche und Filtern; gleichnamige Formate eines Modells stehen auf einer Karte. Ein Mac lässt sich verbinden und liefert neue Modelle alle 5 Minuten von selbst ab
- **Vorschau neben der Liste** – auf großen Bildschirmen (ab ca. 1180 px Breite) öffnen Fotos, Videos, PDFs, Texte und 3D-Modelle rechts neben den Dateien; Breite per Ziehen anpassbar, Pfeiltasten blättern, Vollbild per Knopf, umschaltbar im „⋯“-Menü
- **Vorschaubilder** für Fotos und Videos, Kachel- und Foto-Ansicht (Ordner voller Bilder öffnen automatisch als Kacheln)
- **Herunterladen** – einzelne Dateien direkt, mehrere Dateien oder ganze Ordner als ZIP (wird beim Herunterladen erzeugt, ohne Zwischendatei)
- **Hochladen** – Dateien und ganze Ordner, per Knopf oder einfach ins Fenster ziehen; große Dateien werden in Stücken übertragen (läuft auch hinter Proxys wie dem Nginx Proxy Manager) und nach Verbindungsabbrüchen fortgesetzt; Bildschirmfotos per Strg+V einfügen
- **Ordnen** – neuer Ordner, neue Textdatei, umbenennen, verschieben und kopieren (auch zwischen Freigaben, per Ziehen auf einen Ordner), löschen; Textdateien direkt bearbeiten
- **Suchen** – sofort im aktuellen Ordner, mit Enter auch in allen Unterordnern
- **Links teilen** – für Dateien und Ordner, ohne Konto nutzbar, wahlweise mit Ablaufdatum und Passwort; Übersicht mit Download-Zähler
- **Favoriten** für Ordner und Dateien, die du oft brauchst
- **Benutzer** mit Rollen: Administrator, Benutzer, Nur ansehen
- **Zwei-Faktor-Anmeldung** – je Konto zuschaltbar, mit jeder Authenticator-App
- **Fürs Handy gemacht** – untere Navigationsleiste, große Tippflächen, langes Drücken zum Auswählen, Menüs von unten, Zurück-Taste schließt die Vorschau; als App auf den Home-Bildschirm legen
- Hell und dunkel, alles auf Deutsch

## Installation (eine Zeile)

Auf dem **Proxmox-Server** als `root` (z. B. *Rechenzentrum → Knoten → Shell*):

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/Tillhnz/FileHelper/main/proxmox/create-lxc.sh)"
```

Das Skript

1. legt einen kleinen, **unprivilegierten** Debian-Container an (2 Kerne, 1 GB RAM, 6 GB Festplatte, Netzwerk per DHCP),
2. fragt, welche schon eingebundenen NAS-Freigaben gleich angezeigt werden sollen (optional),
3. installiert FileHelper darin und zeigt am Ende **Adresse, Benutzer und Passwort** an.

Danach im Browser öffnen: `http://<IP-des-Containers>:8080`

Anpassen per Umgebungsvariablen, z. B. feste IP und eigene ID:

```bash
CTID=150 IP=192.168.1.50/24 GW=192.168.1.1 bash -c "$(curl -fsSL https://raw.githubusercontent.com/Tillhnz/FileHelper/main/proxmox/create-lxc.sh)"
```

| Variable | Standard | Bedeutung |
|---|---|---|
| `CTID` | nächste freie | Container-ID |
| `CT_HOSTNAME` | `filehelper` | Name des Containers |
| `STORAGE` | `local-lvm`/`local-zfs` | Speicher für die Container-Festplatte |
| `DISK_GB` / `CORES` / `MEMORY_MB` | `6` / `2` / `1024` | Größe |
| `IP` / `GW` / `VLAN` / `BRIDGE` | `dhcp` / – / – / `vmbr0` | Netzwerk |
| `PORT` | `8080` | Port der Oberfläche |
| `SHARES` | – | Ordner des Hosts, die gleich eingebunden werden, z. B. `/mnt/pve/nas-fotos,/mnt/pve/nas-dokumente` |
| `DEBIAN` | `12` | Debian-Version der Vorlage |

## NAS-Ordner anzeigen

FileHelper zeigt jeden Unterordner von `/mnt` im Container als Freigabe. Am einfachsten geht das Freigeben mit der **Proxmox Zentrale**:

1. **Speicher & NAS → NAS-Freigabe verbinden** (NFS oder SMB) – Proxmox bindet die Freigabe unter `/mnt/pve/<name>` ein.
2. Bei der Freigabe auf **„Im FileHelper anzeigen“** tippen und den Ordner wählen (ganze Freigabe oder ein Unterordner).
3. Der Container startet kurz neu – fertig, der Ordner erscheint im FileHelper.

Von Hand auf dem Proxmox-Host:

```bash
pct set <CTID> -mp0 /mnt/pve/nas-fotos,mp=/mnt/fotos
pct reboot <CTID>
```

**Schreibrechte:** Der Container ist unprivilegiert (sicherer). Damit FileHelper auf die NAS schreiben darf (Hochladen, Löschen …):

- **NFS:** In der NFS-Freigabe der NAS „Alle Benutzer zu admin zuordnen“ (Squash / `all_squash`) einstellen.
- **SMB:** Die Freigabe in der Proxmox Zentrale mit „Für Container beschreibbar machen“ verbinden (setzt `uid=100000,gid=100000`).

Ist eine Freigabe nur lesbar, zeigt FileHelper „nur lesen“ an und sperrt Hochladen, Umbenennen und Löschen. Soll eine Freigabe bewusst nur lesbar sein, beim Teilen „Nur lesen“ wählen.

## 3D-Bibliothek und Mac verbinden

Die Bibliothek durchsucht alle sichtbaren Freigaben (alle 6 Stunden und per Knopf) und liest dabei nur. Damit auch Modelle vom Mac erscheinen:

1. *Einstellungen → 3D-Bibliothek*: beschreibbaren **Zielordner** auf der NAS wählen
2. **Mac verbinden** – den angezeigten Befehl im Terminal ausführen und den Schlüssel einfügen

Der Mac kopiert danach alle 5 Minuten neue und geänderte 3D-Modelle aus dem Benutzerordner nach `<Zielordner>/<Name des Macs>/…`. Originale werden nur gelesen; was auf dem Mac gelöscht wird, bleibt in der Bibliothek. „In SolidCraft öffnen“ öffnet auf diesem Mac das Original, auf anderen Geräten wird die Datei heruntergeladen. Der Schlüssel liegt im Schlüsselbund und darf nur Modelle abliefern.

- Ordner auslassen: je Zeile einen Pfad ab Benutzerordner in `~/Library/Application Support/FileHelper/ausschluss.txt`
- Protokoll: `~/Library/Application Support/FileHelper/abgleich.log`
- Entfernen: `zsh ~/Library/Application\ Support/FileHelper/filehelper-sync.sh uninstall`

## Von unterwegs und mit eigener Domain

FileHelper selbst spricht nur HTTP im Heimnetz. Für eine Adresse wie `dateien.all-heinzen.de` im **Nginx Proxy Manager** einen Proxy-Host auf `http://<IP-des-Containers>:8080` anlegen (mit SSL, „Websockets“ nicht nötig). Danach in `/etc/filehelper.env` die IP des Proxy Managers bei `FH_TRUSTED_PROXIES` eintragen, damit die Sperre nach Fehlversuchen die echte Besucher-IP sieht. Geteilte Links funktionieren dann auch für andere.

## Updates & Sicherheit (wie bei den anderen Helpern)

- **Dependabot** prüft wöchentlich die Python-Pakete und GitHub Actions; Sicherheitslücken bekommen sofort einen eigenen Pull Request (in GitHub: *Settings → Code security → Dependabot alerts / security updates*).
- **Automatisch übernommen** werden kleine Updates und Sicherheitskorrekturen, sobald die Tests (CI) grün sind; große Versionssprünge bleiben zum Ansehen liegen.
- **Sicherheitsprüfung** (`pip-audit`) läuft bei jeder Änderung und jeden Morgen; findet sie eine Lücke, schickt GitHub eine E-Mail.
- **Push-Nachricht** über [ntfy](https://ntfy.sh): FileHelper schaut alle 6 Stunden auf GitHub nach neuen Commits – auch automatisch übernommenen Dependabot-Updates – und meldet jede neue Version einmal, Sicherheitsupdates mit hoher Priorität. Thema unter *Einstellungen → Benachrichtigungen* eintragen (oder `FH_NTFY_TOPIC` in `/etc/filehelper.env`, bzw. `NTFY_TOPIC=…` beim Installieren).

## Aktualisieren & Befehle

- In der Oberfläche: **Einstellungen → System → Auf … aktualisieren**
- Auf dem Proxmox-Host: das Installations-Skript einfach noch einmal ausführen – es erkennt den vorhandenen Container und bietet das Update an
- Im Container (`pct enter <CTID>`):

| Befehl | Wirkung |
|---|---|
| `filehelper update` | neueste Version installieren |
| `filehelper passwd <name>` | Passwort setzen (legt den Benutzer an, falls neu) |
| `filehelper 2fa-off <name>` | Zwei-Faktor-Anmeldung ausschalten (Handy und Wiederherstellungscodes weg) |
| `filehelper users` | Benutzer anzeigen |
| `filehelper logs` | Protokoll ansehen |
| `filehelper uninstall` | entfernen (Dateien bleiben unberührt) |

Einstellungen stehen in `/etc/filehelper.env` (danach `filehelper restart`).

## Sicherheit

- Anmeldung mit eigenem Konto (Passwörter mit scrypt gespeichert), Sperre nach 10 Fehlversuchen für 15 Minuten
- Zwei-Faktor-Anmeldung (TOTP) unter *Einstellungen → Zwei-Faktor-Anmeldung*: Der Code wird nur beim Anmelden gefragt, jeder Code gilt einmal, nach 10 falschen Codes ist das Konto 15 Minuten gesperrt. Zehn Wiederherstellungscodes helfen, wenn das Handy weg ist; Administratoren können 2FA für andere ausschalten, sonst hilft `filehelper 2fa-off <name>` im Container. Geteilte Links und verbundene Macs brauchen keinen Code
- Sitzungs-Cookie `HttpOnly`/`SameSite=Strict`, Schutz gegen fremde Seiten (CSRF), strenge Content-Security-Policy
- Kein Zugriff außerhalb der Freigaben – auch nicht über Verknüpfungen (Symlinks)
- HTML-, SVG- und Skriptdateien werden nie als Webseite ausgeführt, sondern als Text angezeigt
- Geteilte Links sind nur für das Geteilte gültig, optional mit Passwort und Ablaufdatum
- Läuft in einem unprivilegierten Container – root im Container ist auf dem Host ein normaler Benutzer

## Technik

Python (Starlette/Uvicorn) und eine Oberfläche ohne Build-Schritt (Vanilla-JS, gleiche Bausteine wie die Proxmox Zentrale). 3D-Ansicht mit eigenem WebGL-Betrachter, STEP/IGES über occt-import-js im Web Worker (nur dieser Worker darf WebAssembly/eval ausführen, die Seite selbst hat eine strenge CSP). Vorschaubilder mit Pillow (+ pillow-heif für HEIC) und ffmpeg für Videos; Zwischenspeicher unter `/var/lib/filehelper/thumbs` (Größe per `FH_THUMB_CACHE_MB`).

Lokal ausprobieren:

```bash
pip install -r backend/requirements.txt
FH_ROOT=./test-data FH_STATE_DIR=./data python -m backend.cli passwd admin
FH_ROOT=./test-data FH_STATE_DIR=./data uvicorn backend.app:app --port 8080
```
