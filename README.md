# Tab-List Sync (WebDAV)

Browser-Erweiterung für Chromium-Browser (Vivaldi, Chrome, Edge, Brave), die offene Tabs, Lesezeichen und Verlauf über die eigene Nextcloud oder einen anderen WebDAV-Server abgleicht. Sie zeigt eine Liste mit Reitern für alle verbundenen Geräte. In den Browser geschrieben wird nichts; Einträge lassen sich bei Bedarf über das Kontextmenü in die eigenen Lesezeichen importieren. Optional ist alles mit einer Passphrase verschlüsselt (AES-256-GCM).

Hersteller: furioSys · Version 2.4.0.4

Dieses Projekt wurde mit Unterstützung von KI (Claude von Anthropic) entwickelt.

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `fys-tablistsync/` | die Erweiterung, genau so wie im Release-ZIP; Bedienungsanleitung in `fys-tablistsync/README.md` |
| `docs/` | Bildschirmfotos für diese Anleitung |
| `tests/` | Unit-Tests ohne Browser und ohne externe Dienste (`node tests/unit.mjs`, nur Node.js nötig) |
| `DATENSCHUTZ.md` | Datenschutzerklärung (Deutsch und Englisch) |

## Kurzanleitung

### 1. Installieren

1. Das Release-ZIP entpacken und den Ordner `fys-tablistsync` an einen festen Ort legen.
2. `vivaldi://extensions` bzw. `chrome://extensions` öffnen und den **Entwicklermodus** einschalten.
3. **Entpackte Erweiterung laden** und den Ordner `fys-tablistsync` wählen.

### 2. Verbinden

Über das Zahnrad im Erweiterungsfenster öffnen sich die Einstellungen. Dort die Adresse der Nextcloud eintragen und **Mit Nextcloud verbinden** klicken. In der Nextcloud anmelden und den Zugriff gewähren. Das App-Passwort wird dann automatisch angelegt. Andere WebDAV-Server richtest du darunter mit Adresse, Benutzer und Passwort ein. Erlaubt sind nur Adressen mit `https://`.

<img src="docs/01-verbinden.png" alt="Verbindung zur Nextcloud einrichten" width="560">

### 3. Gerät und Verschlüsselung einstellen

Vergib einen Gerätenamen und wähle, was übertragen wird: Tabs, Lesezeichen und Verlauf. Der Verlauf ist ab Werk aus. Für die Verschlüsselung trägst du auf allen Geräten dieselbe Passphrase ein. Dann liegen Tabs, Lesezeichen und Verlauf nur verschlüsselt auf dem Server.

<img src="docs/02-einstellungen.png" alt="Einstellungen für Gerät, Übertragung und Verschlüsselung" width="560">

### 4. Andere Geräte ansehen

Ein Klick auf das Symbol der Erweiterung zeigt einen Reiter pro anderem Gerät. Darunter wählst du zwischen **Tabs**, **Lesezeichen** und **Verlauf**. Ein Klick öffnet den Eintrag, mit Strg-Klick oder Mittelklick öffnet er sich im Hintergrund.

<p>
<img src="docs/03-tabs.png" alt="Tabs eines anderen Geräts, ein Block pro Fenster" width="270">
<img src="docs/04-lesezeichen.png" alt="Lesezeichen eines anderen Geräts mit aufgeklapptem Ordner" width="270">
<img src="docs/05-verlauf.png" alt="Verlauf eines anderen Geräts, nach Tagen gruppiert" width="270">
</p>

### 5. Suchen und weiterverwenden

Die Lupe durchsucht alle Geräte und Ansichten, die Zahlen zeigen die Treffer. Ein Rechtsklick auf einen Eintrag oder Ordner öffnet das Kontextmenü. Darüber kannst du Einträge öffnen, kopieren (auch als Markdown) oder in die eigenen Lesezeichen importieren.

<p>
<img src="docs/06-suche.png" alt="Suche über alle Geräte" width="270">
<img src="docs/07-kontextmenue.png" alt="Kontextmenü eines Eintrags" width="270">
</p>

Die ausführliche Anleitung steht in [`fys-tablistsync/README.md`](fys-tablistsync/README.md).

## Datenschutz

Daten gehen nur an den selbst eingetragenen Server, ausschließlich über HTTPS. Details in [`DATENSCHUTZ.md`](DATENSCHUTZ.md).

## Lizenz

Copyright (C) 2026 furioSys. Freie Software unter der GNU General Public License, Version 3 oder (nach deiner Wahl) jeder späteren Version. Siehe [`LICENSE`](LICENSE).
