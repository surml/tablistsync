# Tab-List Sync (WebDAV)

Browser-Erweiterung für Chromium-Browser (Vivaldi, Chrome, Edge, Brave), die offene Tabs, Lesezeichen und Verlauf über die eigene Nextcloud oder einen anderen WebDAV-Server abgleicht. Sie zeigt eine Liste mit Reitern für alle verbundenen Geräte. In den Browser geschrieben wird nichts; Einträge lassen sich bei Bedarf über das Kontextmenü in die eigenen Lesezeichen importieren. Optional ist alles mit einer Passphrase verschlüsselt (AES-256-GCM).

Hersteller: furioSys · Version 2.3.0.2

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `fys-tablistsync/` | die Erweiterung, genau so wie im Release-ZIP; Bedienungsanleitung in `fys-tablistsync/README.md` |
| `tests/` | Unit-Tests (`node tests/unit.mjs`) und Browser-Test mit nachgebauter Nextcloud (`python3 tests/e2e.py`, braucht Playwright und Chrome; Pfad über `FYS_CHROME`) |
| `DATENSCHUTZ.md` | Datenschutzerklärung (Deutsch und Englisch) |

## Installation

1. Ordner `fys-tablistsync` an einen festen Ort kopieren.
2. In `vivaldi://extensions` bzw. `chrome://extensions` den Entwicklermodus einschalten.
3. **Entpackte Erweiterung laden** und den Ordner `fys-tablistsync` wählen.

Einrichtung und Bedienung stehen in [`fys-tablistsync/README.md`](fys-tablistsync/README.md).

## Datenschutz

Daten gehen nur an den selbst eingetragenen Server, ausschließlich über HTTPS. Details in [`DATENSCHUTZ.md`](DATENSCHUTZ.md).

## Lizenz

Copyright (C) 2026 furioSys. Freie Software unter der GNU General Public License, Version 3 oder (nach deiner Wahl) jeder späteren Version. Siehe [`LICENSE`](LICENSE).
