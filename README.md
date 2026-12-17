# WebDesk

Dateien, Terminals und ein Texteditor für deinen Linux-Rechner, im Browser.

- **Dateien:** hoch- und herunterladen (auch ganze Ordner), kopieren, verschieben, umbenennen, suchen; Vorschau für Bilder, Videos, Musik und PDFs; Gelöschtes landet im Papierkorb
- **Terminals:** beliebig viele, frei nebeneinander und untereinander anordnen; sie laufen weiter, wenn du den Browser schließt
- **Editor:** Monaco (der Editor aus VS Code) mit Tabs und Syntaxfarben
- **Handy und Tablet:** eigene Ansicht mit großen Knöpfen und einer Tastenleiste für Esc, Tab, Strg und Pfeile

Angemeldet wird mit einem normalen Linux-Benutzer. Alles läuft dann mit genau dessen Rechten.

## Installieren

```sh
curl -fsSL https://raw.githubusercontent.com/Pyromagie/Webdesk/main/install.sh | sudo sh
```

Danach ist WebDesk unter <http://127.0.0.1:8700> erreichbar, zunächst nur vom selben Rechner aus.

Derselbe Befehl aktualisiert eine vorhandene Installation. Die Einstellungen bleiben erhalten, offene Terminals werden dabei beendet.

**Voraussetzungen:** Linux auf x86_64 oder arm64 mit glibc ab 2.28 (Debian 10, Ubuntu 20.04, RHEL 8, Fedora, Arch, openSUSE …) oder musl (Alpine). Node.js ist im Paket enthalten. Für den Autostart wird systemd oder OpenRC gebraucht. Anmelden können sich lokale Benutzer mit Passwort und einer UID ab 1000, root nicht.

## Von anderen Geräten aus zugreifen

WebDesk gibt jedem, der sich anmelden kann, ein Terminal. Stell es deshalb nicht ungeschützt ins Internet.

- **VPN wie Tailscale oder WireGuard (empfohlen):** WebDesk nur auf der VPN-Adresse des Rechners öffnen:
  ```sh
  curl -fsSL https://raw.githubusercontent.com/Pyromagie/Webdesk/main/install.sh | sudo sh -s -- --host VPN-ADRESSE
  ```
- **SSH-Tunnel:** `ssh -L 8700:127.0.0.1:8700 benutzer@rechner`, dann <http://127.0.0.1:8700> öffnen.
- **Alle Netzwerke:** `--host 0.0.0.0`, am besten zusammen mit HTTPS. Sonst gehen Passwörter unverschlüsselt durchs Netz.

## Einstellungen

Stehen in `/etc/webdesk.conf`. Nach Änderungen: `sudo systemctl restart webdesk` (OpenRC: `sudo rc-service webdesk restart`).

| Name                  | Standard    | Bedeutung                                                  |
| --------------------- | ----------- | ---------------------------------------------------------- |
| `HOST`                | `127.0.0.1` | Adresse, auf der WebDesk erreichbar ist                    |
| `PORT`                | `8700`      | Port                                                       |
| `TLS_CERT`, `TLS_KEY` |             | Pfade zu Zertifikat und Schlüssel (PEM), schalten HTTPS an |
| `MIN_UID`             | `1000`      | Benutzer mit kleinerer UID dürfen sich nicht anmelden      |

Hinter einem Reverse Proxy muss dieser den `Host`-Header unverändert weitergeben und WebSockets unterstützen.

## Tasten in der Dateiliste

| Taste                      | Wirkung                                 |
| -------------------------- | --------------------------------------- |
| `Strg+C` `Strg+X` `Strg+V` | Kopieren, ausschneiden, einfügen        |
| `Strg+A`                   | Alles auswählen                         |
| `Strg+F`                   | Im Ordner und allen Unterordnern suchen |
| `Enter`, `F2`              | Öffnen, umbenennen                      |
| `Entf`, `Umschalt+Entf`    | In den Papierkorb, endgültig löschen    |

Auf Touch-Bildschirmen öffnet Antippen, langes Drücken wählt aus.

Der Papierkorb ist derselbe wie auf dem Linux-Desktop (`~/.local/share/Trash`).

## Zwei-Faktor-Anmeldung

Ist zunächst aus. Jeder Benutzer kann sie für sich einschalten: oben rechts auf den eigenen Namen klicken und den QR-Code mit einer Authenticator-App scannen (z. B. Aegis oder Google Authenticator). Beim Anmelden fragt WebDesk dann zusätzlich nach dem Code aus der App. Dafür ist kein weiterer Dienst nötig, nur die Uhr des Rechners muss stimmen. Geschützt ist damit WebDesk, nicht SSH.

Wer Handy und Ersatzcodes verloren hat, lässt sie von root ausschalten:

```sh
sudo /opt/webdesk/bin/node /opt/webdesk/gateway/reset-2fa.js BENUTZER
```

## Entfernen

```sh
curl -fsSL https://raw.githubusercontent.com/Pyromagie/Webdesk/main/install.sh | sudo sh -s -- --uninstall
```

## Sicherheit

- Das **Gateway** (`server.js`, `gateway/`) läuft als root, weil nur root Passwörter prüfen und Prozesse als andere Benutzer starten kann. Es fasst selbst keine Benutzerdateien an.
- Für jeden angemeldeten Benutzer startet es einen **Worker** (`worker/`), der nur dessen Rechte hat. Was der Benutzer nicht darf, verhindert der Kernel.
- In den Terminals funktionieren `sudo` und `su` absichtlich nicht. Ein gestohlenes WebDesk-Passwort reicht so nicht, um root zu werden.
- Nach fünf Anmeldeversuchen muss eine Adresse warten, jedes Mal länger. Sitzungen enden nach 12 Stunden.

## Entwickeln

```sh
npm ci                     # braucht Node.js ab 22, Python 3 und einen C++-Compiler
sudo node server.js        # startet auf http://127.0.0.1:8700
npm test                   # schnelle Tests
npm run format             # Code formatieren
scripts/build-release.sh   # baut die Pakete nach dist/ (braucht Docker)
scripts/test-release.sh    # installiert und testet sie auf mehreren Distributionen
```

Der Oberflächentest in `test/ui` bedient ein laufendes WebDesk auf demselben Rechner mit einem echten Browser. Wie man ihn startet, steht am Anfang der Datei.

Ein Release entsteht durch einen Tag: `git tag v1.0.0 && git push origin v1.0.0`.

| Ordner     | Inhalt                                                   |
| ---------- | -------------------------------------------------------- |
| `gateway/` | Anmeldung, Sitzungen, Start der Worker, Weiterleitung    |
| `worker/`  | Datei-API und Terminals, läuft als angemeldeter Benutzer |
| `public/`  | Oberfläche (JavaScript-Module ohne Build-Schritt)        |
| `test/`    | Tests                                                    |

## Lizenz

[GPL-3.0](LICENSE). Mitgelieferte Schriften und Bibliotheken behalten ihre eigenen Lizenzen.
