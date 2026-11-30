# Datenschutzerklärung – Tab-List Sync (WebDAV)

*Entwurf, Stand 30. November 2026. Platzhalter in [eckigen Klammern] vor der Veröffentlichung ausfüllen.*

## Kurz gesagt

Tab-List Sync überträgt Daten ausschließlich an den Server, den du selbst einträgst (deine Nextcloud oder einen anderen WebDAV-Server). furioSys erhält keine Daten, betreibt keinen Server für die Erweiterung und setzt keine Analyse-, Werbe- oder Tracking-Dienste ein.

## Entwickler und Verantwortung

Entwickler der Erweiterung: furioSys, [Name], Kontakt: [E-Mail-Adresse].

Die Erweiterung überträgt keine Daten an den Entwickler. Sie verbindet sich ausschließlich mit dem Server, den du selbst einträgst. Für diesen Server und die dort gespeicherten Daten bist du selbst verantwortlich bzw. der Betreiber, den du dafür gewählt hast (z. B. dein Nextcloud-Anbieter). Das betrifft auch Zugriffsrechte, Sicherungen und die Löschung.

## Welche Daten die Erweiterung verarbeitet

| Daten | Zweck | Wohin |
| --- | --- | --- |
| Adressen und Titel der offenen Tabs (ohne private Fenster) | Anzeige auf deinen anderen Geräten | nur dein Server |
| Lesezeichen (Ordner, Titel, Adressen) | Anzeige und Import auf deinen anderen Geräten | nur dein Server |
| Verlauf der eingestellten Tage (Standard: aus) | Anzeige auf deinen anderen Geräten | nur dein Server |
| Website-Symbole (Favicons) aus dem Browser-Cache | Darstellung der Listen | nur dein Server |
| Gerätename, Browser, Betriebssystem, Geräte-ID, Zeitpunkt der letzten Änderung | Zuordnung der Listen zu Geräten | nur dein Server |
| Serveradresse, Benutzername, Passwort bzw. App-Passwort | Anmeldung am Server | nur lokal im Browserprofil |
| Passphrase und daraus abgeleitete Schlüssel | Ver- und Entschlüsselung | nur lokal (auf Wunsch nur bis zum Schließen des Browsers) |
| Einstellungen und Zwischenspeicher der Listen anderer Geräte | Funktion der Erweiterung | nur lokal im Browserprofil |

Was übertragen wird, legst du in den Einstellungen fest (Tabs, Lesezeichen, Verlauf jeweils einzeln abschaltbar).

## Verschlüsselung

Die Verbindung zum Server erfolgt ausschließlich über HTTPS. Optional werden Tabs, Lesezeichen, Verlauf und Symbole vor dem Hochladen mit einer Passphrase verschlüsselt (AES-256-GCM). Ohne Passphrase liegen diese Daten im Klartext auf deinem Server und sind für alle lesbar, die Zugriff auf den Ordner haben. Gerätename, Browser, Betriebssystem und Zeitpunkt bleiben auch mit Verschlüsselung lesbar.

## Keine Weitergabe

Die Erweiterung sendet keine Daten an furioSys oder Dritte. Die Daten werden nicht verkauft, nicht für Werbung genutzt und nicht für andere Zwecke als die Anzeige auf deinen eigenen Geräten verwendet. Website-Symbole werden nicht von Websites geladen, sondern aus dem Cache deines Browsers gelesen.

## Löschung

- **Abmelden** in den Einstellungen löscht Verbindung, Zwischenspeicher und abgeleitete Schlüssel; auf Wunsch auch die Dateien dieses Geräts auf dem Server und die Passphrase. Bei Nextcloud wird das App-Passwort widerrufen.
- **Übertragung ausschalten** löscht die betreffende Datei dieses Geräts auf dem Server.
- **Entfernen der Erweiterung** löscht alle lokal gespeicherten Daten. Dateien auf dem Server löschst du in diesem Fall selbst (Ordner `tab-list-sync`).

## Deine Rechte

Da furioSys keine personenbezogenen Daten aus der Erweiterung erhält, gibt es bei furioSys nichts, worüber Auskunft erteilt oder was gelöscht werden könnte. Für Daten auf deinem Server wende dich an dessen Betreiber. Bei Fragen erreichst du furioSys unter [E-Mail-Adresse].

## Änderungen

Ändert sich die Verarbeitung, wird diese Erklärung angepasst. Das Datum oben zeigt den aktuellen Stand.

---

# Privacy Policy – Tab-List Sync (WebDAV)

*Draft, as of 30 November 2026. Fill in the placeholders in [square brackets] before publishing.*

**In short:** Tab-List Sync sends data only to the server you enter yourself (your Nextcloud or another WebDAV server). furioSys receives no data, runs no server for the extension and uses no analytics, advertising or tracking services.

**Developer and responsibility:** furioSys, [name], contact: [email address]. The extension transfers no data to the developer. It connects only to the server you enter yourself. You, or the operator you chose (e.g. your Nextcloud provider), are responsible for that server and the data stored there, including access rights, backups and deletion.

**Data processed:** addresses and titles of open tabs (private windows excluded), bookmarks, browsing history of the chosen days (off by default), favicons from the browser cache, device name, browser, operating system, device ID and time of the last change. These go to your server only. Server address, user name, password or app password, passphrase, derived keys, settings and the cache of other devices' lists stay local in the browser profile (the passphrase optionally only until the browser closes). You choose in the settings what is transferred.

**Encryption:** connections use HTTPS only. Optionally, tabs, bookmarks, history and icons are encrypted with a passphrase (AES-256-GCM) before upload. Without a passphrase they are stored in plain text on your server. Device name, browser, operating system and time stay readable.

**No sharing:** the extension sends no data to furioSys or third parties. Data is not sold, not used for advertising and not used for any purpose other than showing it on your own devices.

**Deletion:** logging out removes the connection, cache and derived keys, optionally the device's files on the server and the passphrase, and revokes the Nextcloud app password. Switching a transfer off deletes the matching file on the server. Removing the extension deletes all local data; delete the `tab-list-sync` folder on your server yourself.

**Contact:** [email address].
