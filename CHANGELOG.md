# 2.16.0 · 2026-12-27

Kacheln anordnen fühlt sich ruhiger an: Die anderen weichen nur nach unten aus, ähnlich große Kacheln tauschen die Plätze, und auf Wunsch schließen sich Lücken von selbst.

## Verschieben

- Die gezogene Kachel folgt dem Zeiger, ein **gestrichelter Umriss** zeigt, wo sie landet. Andere Kacheln rücken nur noch nach unten, nie mehr zur Seite, und kommen zurück, sobald du weiterziehst.
- **Tauschen**: Eine Kachel auf eine ähnlich große ziehen, dann wechseln beide die Plätze. Sonst bewegt sich nichts. Bei Apps gilt: loslassen tauscht, halten macht eine Gruppe.
- **Lücken schließen** ist ein neuer Schalter im Editor. Kacheln rücken dann von selbst nach oben auf. Er gilt für die jeweilige Seite und ist zunächst aus.
- Am oberen und unteren Rand **scrollt die Seite mit**, auch auf dem Handy.
- Mehrere ausgewählte Kacheln rasten beim Verschieben jetzt ebenfalls ein.

## Größe ändern

- **An allen vier Seiten** ziehen, nicht mehr nur an der Ecke. Die gegenüberliegende Seite bleibt stehen. Auf dem Tablet erscheinen die Griffe, sobald die Kachel angetippt wurde.
- Der Knopf **↔** bietet Klein, Mittel, Groß und Volle Breite. Genaue Zahlen stehen weiter unter „Position und Größe“.

## Neue Kacheln

- Sie landen in der **ersten passenden Lücke** statt ganz unten, werden kurz hervorgehoben und ins Bild gescrollt. Das gilt auch für Apps und für Kacheln, die auf eine andere Seite wandern.
- Im Editor eine **freie Fläche anklicken** und dort eine Kachel hinzufügen.
- „Rückgängig“ und „Abbrechen“ nehmen auch solche Kacheln wieder weg.

## Nach dem Update

Container neu bauen und starten (`docker compose up -d --build`). Alle Kacheln bleiben, wo sie sind.

# 2.15.0 · 2026-12-27

Das Dashboard zeigt zuerst, was Aufmerksamkeit braucht. Kacheln öffnen Details mit Verlauf, das Layout nutzt die ganze Breite, es gibt fünf neue Kacheln und Seitenvorlagen.

<details><summary>Alle Änderungen in 2.15.0</summary>

### Probleme zuerst

- **Oben in der Leiste** steht „Alles in Ordnung“, „6 Hinweise“ oder „2 Probleme“. Ein Klick zeigt die Liste, sortiert nach Schwere, ein weiterer führt zum Dienst. Auf dem Handy erscheint dafür ein Knopf, sobald etwas ansteht.
- **Betroffene Kacheln** bekommen einen farbigen Rand, und statt „Online“ steht dort die Zahl der Befunde.
- Mit PenguOps gelten dessen Regeln, Grenzwerte und Wartungszeiten. Ohne PenguOps bewertet PenguLab die zuletzt geladenen Werte.

### Kacheln anklicken

- Ein Klick auf eine Dienst-Kachel öffnet offene Befunde, den **Verlauf** über 3 Stunden bis 30 Tage, weitere Werte und bei Pi-hole und AdGuard Home die letzten Blockierungen. **Öffnen** führt zur Oberfläche des Dienstes.
- **Warum?** neben einem Befund gibt die Frage direkt an die KI in PenguOps weiter.
- Sensoren aus Home Assistant zeigen ihren Verlauf aus Home Assistant.

### Platz nutzen

- Das Layout **füllt immer die Breite des Fensters**. Die Anordnung bleibt dabei erhalten. In schmalen Fenstern werden die Kacheln erst schmaler, dann insgesamt kleiner.
- Mit **Kachelbreite − / +** im Editor bleibt rechts Platz für weitere Spalten.
- Ist eine Kachel höher als nötig, erscheinen darin Kurven oder die zuletzt blockierten Domains. Abschaltbar je Integration unter „Freien Platz nutzen“.
- Bei Pi-hole und AdGuard Home steht der Zustand nur noch einmal in der Kachel.

### Neue Kacheln

- **Einzelwert**: eine Zahl groß, mit Verlauf im Hintergrund, aus jedem Dienst oder Sensor.
- **Vergleich**: mehrere Dienste untereinander, zum Beispiel alle DNS-Filter mit Summe.
- **Kalender**, **Wetter** und **Kamera** aus Home Assistant. Die Kamera zeigt Einzelbilder alle 2 Sekunden bis 5 Minuten. Das Zugangstoken bleibt auf dem Server.

### Bearbeiten

- **Mehrere Kacheln auswählen** mit Umschalt + Klick oder einem Rahmen, auf dem Tablet über „Auswählen“. Danach gemeinsam verschieben, duplizieren (Strg + D), auf eine andere Seite legen oder entfernen (Entf).
- **Seitenvorlagen** für Netzwerk, Server, Smart Home und Wandtablet. Sie entstehen aus den eigenen Integrationen und Apps. Auch eine Kopie der offenen Seite ist möglich.
- „Abbrechen“ nimmt auch Kopien zurück, die beim Bearbeiten entstanden sind.
- „Position und Größe“ rechnet in Rasterschritten statt in Pixeln. RSS-Kacheln lassen sich nachträglich ändern.

### Nach dem Update

1. Container neu bauen und starten (`docker compose up -d --build`).
2. Alle Kacheln bleiben an ihrem Platz. Auf breiten Bildschirmen werden sie breiter, weil das Layout jetzt das Fenster füllt. Wem das zu breit ist, der stellt es mit „Kachelbreite −“ ein.
3. Kalender, Wetter und Kamera brauchen keine neuen Rechte, das vorhandene Home-Assistant-Token genügt.

</details>

# 2.14.0 · 2026-12-27

Mehrere Dashboard-Seiten, 22 Themes mit Umschalter in der Kopfzeile, eigenes Theme mit Hintergrundbild, Status an den Apps, Info-Knöpfe statt vorausgefüllter Felder und PenguLab als App auf dem Handy.

<details><summary>Alle Änderungen in 2.14.0</summary>

### Aussehen

- **Theme-Umschalter in der Kopfzeile** auf jeder Seite. Neben System, Hell und Dunkel gibt es Packeis und Hochkontrast, sieben aus dem Editor (Nord, Dracula, Tokyo Night, Catppuccin, Gruvbox, Solarized dunkel und hell) und zehn für den Serverkeller: Terminal, Bernstein-Monitor, Synthwave, Cyberdeck, Blaupause, Heimcomputer, Handheld, Bluescreen, Weltraum und E-Ink. Raster, Sterne, Bildzeilen und Zeichenregen lassen sich abschalten.
- **Eigenes Theme** unter *Einstellungen → Themes*: vier Farben, Ecken, Schriftart und Effekt, auf Wunsch von einem fertigen Theme ausgehend. PenguLab warnt, wenn Text schlecht lesbar wird.
- **Eigenes Hintergrundbild** mit Helligkeit, Unschärfe und Deckkraft der Kacheln. Es funktioniert mit jedem Theme.
- Das Aussehen gehört zum Benutzerkonto. Administratoren können ihres zur Vorgabe für alle machen, die noch nichts gewählt haben.

### Dashboard

- **Mehrere Seiten** als Reiter, sortierbar, auf Wunsch nur für Administratoren. Kacheln lassen sich auf eine andere Seite verschieben.
- **Überschrift** als neue Kachel, um eine Seite zu gliedern.
- **Aufräumen** richtet Kanten, Größen und Abstände aus. **Rückgängig** (Strg + Z) nimmt jeden Schritt im Editor zurück.
- **Vollbild** für Wandtablets, auch direkt über `?kiosk=1`, mit automatischem Seitenwechsel. Passt das Layout nicht in die Breite, wird es verkleinert. Über HTTPS bleibt der Bildschirm dabei an.
- **Status an Apps**: PenguLab ruft jede App einmal pro Minute auf und zeigt einen grünen oder roten Punkt. Erst der zweite Fehlschlag zählt. Ausfälle stehen auch in PenguOps und gehen, falls eingerichtet, aufs Handy. Je App abschaltbar.
- Pausieren und Anhalten von Pi-hole und AdGuard Home sitzen jetzt im Menü **⋯** der Kachel. „Schutz fortsetzen“ bleibt sichtbar.

### Formulare

- In den Feldern stehen keine Beispielwerte mehr. Neben jeder Beschriftung erklärt ein **Info-Knopf** beim Darüberfahren oder Antippen, was hineingehört, mit Beispiel. Das gilt für Apps, Widgets, alle Integrationen, IP-Manager, Benutzer und PenguOps.
- Bei Integrationen steht dabei, wo man Token und Schlüssel findet und welche Rechte nötig sind.
- Der IP-Manager schlägt die nächste freie Adresse vor, trägt sie aber nicht mehr ungefragt ein.

### Handy

- PenguLab lässt sich als App installieren. Android und Desktop-Browser verlangen dafür HTTPS, auf dem iPhone geht es über „Zum Home-Bildschirm“.
- Ist der Server nicht erreichbar, erscheint eine eigene Seite, die sich von selbst wieder verbindet. Zwischengespeichert werden nur Programmdateien, nie Inhalte.

### Nach dem Update

1. Container neu bauen und starten (`docker compose up -d --build`). Der Statuspunkt an den Apps kommt vom Hintergrunddienst.
2. Das bisherige Dashboard wird die erste Seite. Das gewählte Theme bleibt.
3. Wer nginx mit PHP-FPM benutzt, ergänzt die Freigabeliste um die drei neuen Dateien, siehe README.

</details>

# 2.13.0 · 2026-12-26

PenguOps neu gebaut: Fragen an die KI mit Live-Abfragen in Home Assistant, OPNsense, Proxmox, PBS, Zabbix, Pi-hole, AdGuard Home, Docker und Portainer, Einstellungen und eigene KI-Hinweise je Dienst, Verlauf, Ausblick und Meldungen aufs Handy.

<details><summary>Alle Änderungen in 2.13.0</summary>

PenguOps ist neu gebaut: Es fragt deine Dienste selbst ab, zeichnet den Verlauf auf, meldet sich auf dem Handy und beantwortet Fragen wie „Warum ist das Netzwerk so langsam?“ mit Live-Daten.

### Fragen an die KI

- Die KI sieht vor der Antwort **live in den Diensten nach** und kann dabei weiterfragen, zum Beispiel von einem langsamen Dienst über seinen Host zum Speicher. Jede Abfrage steht aufklappbar unter der Antwort, mit genau den Daten, die die KI gesehen hat.
- **„Warum wurde die Automation ausgeführt?“** beantwortet PenguOps aus dem Ablaufprotokoll von Home Assistant: Auslöser mit Zustandswechsel, Bedingungen, Schritte, Fehler. Bei „Warum ging das Licht an?“ findet es Automation, Person oder Gerät dahinter.
- **„Warum ist das Netzwerk so langsam?“** prüft Gateway, Paketverlust, Durchsatz, größte Verbraucher mit Gerätenamen, Firewall-Last, DNS und was sich zuletzt verändert hat.
- Weitere Abfragen gibt es für Proxmox, Proxmox Backup Server, Zabbix, Pi-hole, AdGuard Home, Docker und Portainer.
- Neben jedem Befund steht ein Knopf **Warum?**
- Gespräche mit Rückfragen bleiben 30 Tage gespeichert.
- Ollama, Claude, OpenAI, Gemini, IONOS und xAI. Kann ein Modell nicht selbst nachfragen, antwortet es mit den Daten, die PenguOps vorab passend zur Frage abruft.
- Unter *Einstellungen* lässt sich notieren, was die KI über das Homelab wissen soll.

### Einstellungen je Dienst

- Abfrageintervall von 15 Sekunden bis 1 Stunde
- KI darf den Dienst abfragen: ja oder nein, Protokolle getrennt davon
- eigene Hinweise für die KI, mit Vorgabe und Rückkehr zur Vorgabe
- Verlauf und Meldungen: an oder aus
- „Hängt ab von“: Fällt der Host aus, melden sich seine Dienste nicht einzeln
- Grenzwerte, Pflicht-Container, bis zu 20 Home-Assistant-Entitäten mit Suche, Wartung
- Jede Abfrage der KI lässt sich von Hand ausprobieren

### Lage, Verlauf, Ausblick

- Neue Übersicht mit einem klaren Satz zum Zustand, offenen Befunden und den wichtigsten Werten jedes Dienstes.
- Diagramme für 3 Stunden bis 1 Jahr, auch als Tabelle.
- Ausblick: wann ein Speicher voll ist, und welcher Wert ungewöhnlich hoch liegt.
- Neue Befunde: Gateway offline, Paketverlust, pausierter Werbeschutz, fehlgeschlagene Backups je Maschine, Umgebungen in Portainer, Zabbix-Probleme ab „Hoch“. CPU zählt als Mittel über 5 Minuten.
- Der Verlauf speichert nur Zahlen und ist auf 200 MB begrenzt (einstellbar). Bei weniger als 300 MB freiem Platz pausiert er.

### Meldungen

- Über die Home-Assistant-App oder ntfy, mit Mindestschwere, Verzögerung, Ruhezeit und Entwarnung.
- Täglicher Bericht, auf Wunsch von der KI zusammengefasst.

### Datenschutz

- PenguOps **liest nur**. Es startet, stoppt und ändert nichts.
- Passwörter, Tokens und API-Keys werden aus allen Ergebnissen entfernt, bevor sie eine KI sieht.
- Bei Cloud-Anbietern fragt PenguOps vor der ersten Frage um Erlaubnis und nennt, was übertragen wird. Mit Ollama im eigenen Netz verlässt nichts das Haus.
- Fragen stellen und Einstellungen ändern können nur Administratoren. Andere Benutzer sehen Lage und Verlauf ihrer freigegebenen Integrationen.

### Behoben

- PenguOps landete auf dem Dashboard, wenn beim Aktualisieren Dateien fehlten. Dieses Paket bringt alle Dateien mit. Fehlen einmal welche, sagt PenguLab das jetzt.

### Nach dem Update

1. Container neu bauen und starten (`docker compose up -d --build`), damit Sammler und KI-Dienst die neue Version nutzen.
2. Regeln, Befunde und KI-Profile bleiben erhalten. Alte Einzelanalysen aus 2.11 und 2.12 zeigt die neue Oberfläche nicht mehr an.
3. Cloud-Profile brauchen einmalig die neue Freigabe.

#### Rechte der API-Zugänge

Fehlt ein Recht, antwortet PenguOps mit dem, was erreichbar ist, und nennt die Lücke.

| Dienst | Für alle Abfragen nötig |
|---|---|
| Home Assistant | Token eines Benutzers mit Administratorrechten (Ablauf- und Fehlerprotokoll) |
| OPNsense | Leserechte für Diagnose (ARP, Firewall-Log, Traffic, System) und Gateways |
| Proxmox VE | Rolle `PVEAuditor` auf `/` |
| Proxmox Backup Server | Rolle `Audit` auf `/` |
| Zabbix | zusätzlich `event.get`, `item.get`, `history.get`, `trend.get`, falls die Rolle Methoden einschränkt |

</details>

# 2.12.0 · 2026-12-25

Sicherheitsupdate: Das Datenverzeichnis war im Docker-Image ohne Anmeldung abrufbar. Dazu einstellbare Schriftgröße, korrekte Live-Werte und Offline-Anzeige, neue Zabbix-Auswertung, JSON-Widget mit Feldauswahl und SiteWatcher-Vorlage sowie Deutsch/Englisch.

<details><summary>Alle Änderungen in 2.12.0</summary>

**Sicherheitsupdate. Bitte zeitnah installieren.**

### Sicherheit

- **Datenverzeichnis war ohne Anmeldung abrufbar.** Der Webserver im Docker-Image lieferte jede Datei unterhalb von `/app` aus, auch `data/pengulab.sqlite` und `data/secret.key`. Ab 2.12.0 sind nur noch die Einstiegsseiten und Assets erreichbar (`router.php`).
- Die alten Skripte unter `legacy/` waren ebenfalls offen. Sie sind gesperrt und nicht mehr im Image enthalten.
- Nach fünf falschen Passwörtern wächst die Wartezeit von 30 Sekunden auf bis zu 15 Minuten, getrennt nach Benutzername und Adresse.
- Hinter einem HTTPS-Proxy (`X-Forwarded-Proto: https`) werden Cookies als `Secure` gesetzt.

**Nach dem Update:** War PenguLab für andere erreichbar, sollten die Passwörter geändert und die hinterlegten API-Tokens in den Diensten neu erstellt werden. Das Update kann nicht feststellen, ob jemand die Dateien geladen hat.

### Schriftgröße

- Neuer Knopf **Aa** oben rechts: 90 bis 150 %, gespeichert pro Benutzerkonto. Auch unter *Einstellungen → Darstellung*.
- Eigene Größe pro Kachel: *Layout bearbeiten → Aa*, 70 bis 250 %.
- Größere Schrift schneidet nichts ab. Reicht der Platz nicht, nimmt die Kachel die größte passende Schrift. Gleich große Kacheln derselben Art bleiben einheitlich.
- Kleinstschrift mit 7 und 8 px gibt es nicht mehr, das Minimum bei 100 % ist 9 px.

### Dashboard

- **Behoben: Live-Werte froren ein.** Jede Abfrage verlängerte den Zwischenspeicher. War das Intervall kürzer als 30 Sekunden, kamen keine neuen Werte an, solange das Dashboard offen war. Betroffen waren vor allem Pi-hole, AdGuard Home, OPNsense und Proxmox sowie die Bewertung in PenguOps.
- **Behoben: Ausgefallene Dienste blieben „Online“.** Alle Live-Widgets zeigen jetzt einheitlich *Offline · Stand 12:02* mit den letzten Werten in Grau und erholen sich von selbst. Die Statusanzeige oben nennt die Zahl der gestörten Dienste.
- **Behoben:** vereinzelte Meldung „database is locked“.
- Das eingestellte Intervall gilt nun auch, wenn es nie gespeichert wurde. Nach einem Wechsel zurück in den Tab wird sofort aktualisiert.
- Listen behalten beim Aktualisieren ihre Scrollposition.
- Schnellerer Start: App-Kacheln brauchen keine eigene Anfrage mehr, CSS und JavaScript werden komprimiert und zwischengespeichert.

### Zabbix

- Zählt wie *Monitoring → Probleme*: ohne Probleme deaktivierter Hosts, Items und Trigger, ohne abhängige, unterdrückte und Symptom-Probleme. **Die Zahlen können deshalb deutlich niedriger sein als bisher.**
- Problemliste mit Hostname, Datum und Link, die schwersten zuerst. Bestätigte Probleme sind markiert.
- „Hosts“ zeigt die überwachten Hosts. Deaktivierte, nicht erreichbare und Hosts in Wartung stehen darunter.
- Neue Optionen: Mindest-Schweregrad, Sortierung, bestätigte und unterdrückte Probleme.
- Der API-Token braucht zusätzlich `trigger.get`, falls seine Rolle Methoden einschränkt. Fehlt das Recht, steht „ungefiltert“ im Widget.

### JSON-Widget und SiteWatcher (#1)

- Beliebige Werte aus einer JSON-Antwort anzeigen, auch verschachtelt, mit Name, Einheit, Nachkommastellen, Bedingung und Link.
- *Werte aus URL laden* zeigt die Antwort zum Anklicken.
- Vorlage für SiteWatcher. Fehlende Daten erscheinen als „unbekannt“, nie als 0 %.
- Anleitung: [docs/JSON_API.md](docs/JSON_API.md)

### Sprache

- Oberfläche komplett auf Deutsch oder Englisch, umschaltbar unter *Einstellungen → Darstellung*.

### Upgrade-Hinweise

- Bestehende Dashboards, Apps und Integrationen bleiben unverändert.
- Docker: Image aktualisieren genügt. Wer in der Compose-Datei ein eigenes `command` mit `php -S` nutzt, braucht nichts zu ändern; der Schutz wird automatisch ergänzt.
- Eigene Installation mit `php -S`: künftig mit `php -S 0.0.0.0:8080 -t . router.php` starten. Apache nutzt die mitgelieferte `.htaccess`. Für nginx steht ein Beispiel im [README](README.md#security).
- Das JSON-Widget wird ohne eigene Einstellung alle 30 statt alle 10 Sekunden aktualisiert.
- Vor dem Update das `data`-Verzeichnis sichern.

</details>

# 2.11.0 · 2026-09-29

Optionales PenguOps Health Center mit nachvollziehbarem Score, Regeln, Befundverlauf, Hintergrund-Collector und AI Model Hub für Ollama, OpenAI, Claude, Gemini, IONOS und xAI.

<details><summary>Alle Änderungen in 2.11.0</summary>

PenguOps ergänzt PenguLab um ein optionales, zunächst rein lesendes Homelab Health Center. Das Add-on nutzt die bereits eingerichteten Integrationen und führt deren verfügbare Messwerte in einer nachvollziehbaren Teilbewertung zusammen.

### Neu

- Health Score mit sichtbaren Abzügen: 15 Punkte je kritischem Befund und 5 Punkte je Warnung.
- Unbekannte, fehlende oder über fünf Minuten alte Daten werden niemals als gesund gewertet.
- Befundverlauf mit erstem und letztem Auftreten, Erholung und 90 Tagen Aufbewahrung.
- Regeln pro Integration: Warn-/Kritisch-Grenzen, Pflicht-VMs oder -Container, ausgewählte Home-Assistant-Entitäten, Toleranzzeit, Wartungsfenster und Ausnahmen.
- Zusätzliche Detaildaten aus Proxmox, Docker und Portainer ohne zweite Abfrage derselben API-Antwort.
- Getrennte Hintergrundprozesse für Erfassung und KI-Analyse; langsame lokale Modelle blockieren weder Dashboard noch Monitoring.
- Dashboard-Widget „Homelab Health“ und eigener Eintrag unter Add-ons.
- AI Model Hub mit Ollama, OpenAI, Claude/Anthropic, Google Gemini, IONOS AI Model Hub und xAI.
- Live-Modellabfrage, manuell wählbare Modell-ID, Zeit- und Tokenlimits, Jobstatus und Abbruch.
- Verbindliche Datenvorschau vor jeder externen Analyse. Es werden nur freigegebene Dienstnamen, Zustände, Messzeiten, Prüfungen und Befunde übermittelt – keine Zugangsdaten, URLs oder Rohlogs.

### Betrieb

Nach dem Update `PenguOps` im PenguHub installieren. Beim offiziellen Docker-Image starten Collector und AI-Worker automatisch mit dem Container. Bei manueller PHP-Installation werden sie separat ausgeführt:

```sh
php bin/penguops-worker.php
php bin/penguops-worker.php --ai
```

Beide Kommandos sind dauerhaft laufende Prozesse und sollten durch systemd, Supervisor oder einen vergleichbaren Prozessmanager überwacht werden. Für einen einzelnen Erfassungsdurchlauf steht `--once` zur Verfügung.

### Bewertungsgrenzen

PenguOps bewertet nur tatsächlich verfügbare APIs und aktivierte Regeln. Ein hoher Score ist keine vollständige Sicherheits-, Backup- oder Verfügbarkeitsgarantie. Insbesondere werden Neustart-Schleifen oder Backup-Alter nur dann bewertet, wenn ein Connector diese Information zuverlässig liefert. Ein nicht erreichbares API beweist keinen Ausfall des dahinterliegenden Dienstes.

### Sicherheit

- KI-Schlüssel werden mit dem bestehenden PenguLab-Schlüsselspeicher verschlüsselt.
- Nicht-Administratoren sehen nur Integrationen, für die sie bereits berechtigt sind; Regeln und AI Model Hub sind Administratoren vorbehalten.
- Cloud-Anbieter benötigen HTTPS. Bei Änderung von Anbieter oder Basis-URL muss der Schlüssel erneut eingegeben werden.
- KI-Ausgaben sind Hinweise und Hypothesen. PenguOps führt keine vorgeschlagenen Aktionen aus.

### Upgrade-Hinweis

Das Update ist additiv. Es verändert bestehende Apps, Integrationen und Dashboard-Positionen nicht. Das Add-on legt seine Tabellen erst bei der Installation an. Vor jedem Update bleibt eine Sicherung des persistenten `data`-Verzeichnisses empfohlen.

</details>

# 2.10.0 · 2026-09-12

Schnellerer Dashboard-Editor, magnetisches Ausrichten, identische Editor-Geometrie, reparierter Polling-Lebenszyklus sowie ioBroker- und Node-RED-Datenpunkt-Widgets.

<details><summary>Alle Änderungen in 2.10.0</summary>

### Dashboard-Editor

- Eine Aktualisierung pro Bildschirmbild statt einer Neuberechnung bei jedem
  Pointer-Event. Unveränderte Rasterpositionen und Widgets werden übersprungen.
- Kollisionsauflösung reserviert unbeteiligte Karten und sucht freie Kanten
  statt Hunderte von Rasterzeilen abzutasten.
- Magnetische Kanten, Mittellinien, gleiche Breiten/Höhen und vorhandene Abstände
  mit sichtbaren Hilfslinien. Fangbereich ca. 9 px, Haltebereich 16 px.
- **Alt** unterdrückt den Magneten; das bestehende 8-Pixel-Raster bleibt erhalten.
- Fokussierte Karte mit **Pfeiltasten** um 8 px verschieben; **Shift + Pfeil**
  um 32 px. **↔** öffnet genaue Position/Größe in 8-Pixel-Schritten.
- Keine zusätzlichen Inhaltsüberschriften im Editor; vorhandene echte Titel
  bleiben gleich. Werkzeuge liegen über der Karte. Kein dauerhaftes Wackeln.
- Abbrechen einer Desktop-Geste per Escape oder Pointer-Cancel.
- App-Gruppen entstehen nach 650 ms im mittleren Bereich einer Zielkarte.

### Aktualisierungen

- Timer werden vor einem Dashboard-Neuaufbau beendet. Kein Anwachsen der
  Polling-Intervalle beim wiederholten Bearbeiten oder Speichern.
- Bestehende Widget-Inhalte werden beim Moduswechsel erhalten.
- Sequenzielles Polling je Widget; Pausierung bei verborgenem Tab und während
  einer Desktop-Geste. Laufende Antworten dürfen veraltete Ansichten nicht
  überschreiben. Gleiche Daten werden nicht erneut gerendert.
- Docker startet den vorhandenen PHP-Server mit `PHP_CLI_SERVER_WORKERS=4`
  (über die Container-Umgebung anpassbar).
- Datenabfragen geben die PHP-Session frei, damit langsame Integrationen keine
  Layout-Speicheranfragen in derselben Session blockieren.
  Hintergrund zur Worker-Einstellung: https://www.php.net/manual/en/features.commandline.webserver.php

### Neue Integrationen

**ioBroker REST-API 4.0.2:** Datenpunkte mit Filter auswählen, Werte anzeigen,
Schalter, Zahlenfelder und Buttons steuern.

**Node-RED 5.0.7:** Importierbarer Bridge-Flow für ausdrücklich bereitgestellte
Werte und Aktionen. Einrichtung: [docs/SMART_HOME.md](docs/SMART_HOME.md).

### Update

Dies ist das vollständige Quellcodepaket. Ein veröffentlichtes Docker-Image
oder GitHub-Release ist damit noch nicht erstellt. Das Paket kann wie bisher
ins Repository übernommen und über dessen Build veröffentlicht werden.

Bei einer Installation aus Quellcode die Programmdateien aktualisieren und
**das bestehende Datenverzeichnis einschließlich SQLite-Datenbank und
Verschlüsselungsschlüssel behalten**. Bei Docker aus diesem Ordner neu bauen
und das bisherige Datenvolume weiterverwenden. Die Datei `assets/js/layout.js`
muss zusammen mit den übrigen Programmdateien ausgeliefert werden.

Gespeicherte 8-Pixel-Layouts benötigen keine Migration. Die neuen Pakete werden
anschließend unter PenguHub angeboten und dort bei Bedarf installiert.

</details>

# Changelog

## 2.9.1

- Fixed NPMplus Proxy Host import against current NPMplus releases.
- Removed unnecessary Proxy Host `expand` query parameters that could trigger HTTP 500 responses.
- Improved NPMplus API error details for troubleshooting.

## 2.9.0

- Added a bundled **NPMplus** PenguHub integration.
- Read NPMplus Proxy Hosts via `/api/nginx/proxy-hosts`.
- Added a controlled Proxy Host importer with per-host selection.
- New imports can stay in the App Library, become standalone dashboard shortcuts, or be placed directly into one PenguLab App Group.
- Existing matching apps are reused instead of duplicated.
- Re-import can update the app URL while preserving custom names, icons and categories.
- NPMplus connector supports secure session cookies and bearer-token compatible API responses.
- Generic integration cards now only show the **Widget** button when the installed connector actually provides a widget.
- HTTP integration client now exposes response headers to connectors, required for secure cookie based APIs.

## 2.8.0

- Added iPhone/iPad-style App Groups to the dashboard. Drag an App widget onto another App and hold briefly to create a folder.
- Added drag-to-folder support for adding more standalone App widgets to existing groups on desktop, iPad and iPhone.
- Added compact folder previews with up to four app icons plus an overflow count.
- Added an App Group overlay for launching grouped apps without leaving the dashboard.
- Added App Group settings for renaming, sorting, adding apps, extracting apps back to the dashboard and dissolving a group.
- Added a manual `+ Widget → App-Gruppe` flow for creating folders from the app library.
- Prevented one dashboard app from simultaneously living in multiple folders or as a new standalone shortcut while grouped.
- Existing 8 px canvas and smartphone layout behavior remains unchanged.

## 2.7.0

- Replaced the coarse dashboard grid on desktop/iPad with a free canvas editor using an equal 8 px magnetic snap on both axes.
- Existing 2.6 layouts are measured in the browser and migrated from their real rendered geometry, preserving the visible layout as closely as possible.
- Widget collision/reflow now works in the same 8 px units horizontally and vertically.
- New/empty installations start directly with the canvas layout; iPhone keeps the simplified one-column mobile editor.
- Added the anonymized Dashboard and IP Manager screenshots to the README while keeping the existing hero image.

## 2.6.1

- Doubled the desktop/tablet dashboard grid from 12 to 24 columns for finer horizontal resizing while preserving existing layouts.
- Fixed integration settings opened from dashboard widgets returning/rendering the Integrations page after save.
- Simplified the top-bar logout action to icon-only and added a confirmation prompt.
- Added automatic horizontal grid migration and portable-import scaling for layouts created before 2.6.1.

## 2.6.0

- Made the vertical dashboard grid four times finer while preserving existing widget positions and sizes during migration.
- Improved AdGuard Home metric layout so three metrics use the full widget width and no invisible fourth column stretches the card.
- Expanded the OPNsense widget with optional CPU, RAM, disk, temperature, uptime, firewall states, gateway loss/jitter, interface errors, WireGuard peer traffic, services and CARP/VIP status.
- Added automatic OPNsense gateway discovery and gateway selection for Multi-WAN setups.
- Changed new built-in integrations to start with TLS certificate verification disabled for common self-signed homelab certificates; existing integration settings are preserved.
- Updated portable import handling so layouts exported before 2.6 are migrated to the finer grid automatically.

## 2.5.3

- Fixed integration widget headers still appearing when the title was only the automatically stored integration name.
- Pi-hole, AdGuard Home, OPNsense, Proxmox, PBS, Zabbix, Docker, Portainer and other integration widgets now correctly hide the redundant header in normal dashboard mode.
- Explicitly customized widget titles remain visible. RSS/News remains unchanged.

## 2.5.2

- Removed redundant dashboard title bars from clock and integration widgets when no custom widget title is set.
- Integration names remain visible inside their cards, saving vertical space and avoiding duplicated labels.
- RSS/News keeps its header because it is useful as a section title.
- Edit mode still shows widget headers so drag, settings and remove controls remain accessible.
- Custom widget titles continue to be shown.

## 2.5.1

- Added a real smartphone layout editor: drag widgets vertically on iPhone-sized screens and choose compact, standard or large mobile widget sizes.
- Kept free-grid drag/resize for iPad, tablets and desktop while improving touch targets.
- Added the settings button to every integration-summary widget so its integration can be opened directly from dashboard edit mode.
- Reduced the visual weight of edit controls while keeping remove/settings accessible on small widgets.
- Responsive mobile order and size are stored with the dashboard layout and can be cancelled before saving.

## 2.5.0

- Added a touch-first dashboard editor: drag from the entire tile, larger edit controls and temporary collision reflow while moving/resizing widgets.
- Added a visible logout action to the dashboard top bar.
- Simplified and polished the login screen.
- Split Proxmox Backup Server task categories into individual display toggles, including separate Tape Backup and Tape Restore controls.
- Added Docker Engine monitoring integration.
- Added Portainer monitoring integration using API access tokens.
- Added a standalone `pengulabctl` installer/repair helper for existing Proxmox LXCs.

## 2.4.0

- Added admin-only PenguHub ZIP uploads for custom integration/add-on packages. Uploaded packages are validated and stored under `/data/addons` so they survive container updates.
- Added package update/delete controls for uploaded PenguHub packages and a generic metrics/rows renderer for simple third-party connectors.
- Added Proxmox Backup Server integration with API-token authentication and a selectable 7/30/90-day Task Summary.
- PBS Task Summary groups backups, prunes, garbage collection, syncs, verify jobs and tape backup/restore tasks into error, warning and OK counts.
- Added ZIP support and upload-size configuration to the Docker image.

## 2.3.0

- Added the new PenguLab penguin logo to the real application, login page and browser favicon.
- Removed the version badge from the top-left brand area; version remains available in the sidebar footer.
- Refreshed the login screen with the new dark PenguLab visual language.
- Home Assistant entity widgets can now shrink to 1×1 and automatically switch between compact and tile layouts.
- Zabbix widgets can configure how many recent problems are displayed (3, 5, 10, 15 or 20).
- OPNsense gateway latency now uses the current gateway status API with legacy fallback.
- OPNsense WireGuard monitoring now shows peer counts, peer names, status and latest handshake information.
- Browser favicon URLs are versioned to avoid stale browser cache after upgrades.

## 2.2.1

- Refined the README with a more inviting, user-friendly structure and updated hero presentation.
- Updated the bundled header image to match the new PenguLab brand presentation without hard-coded version numbers.
- Adjusted documentation wording to be more realistic and less overpromising.
- Version bump and release packaging cleanup.


## 2.2.0

- Added Proxmox VE PenguHub integration with read-only node, guest, CPU, RAM and storage status.
- Added Zabbix PenguHub integration with host and problem overview through API tokens.
- Home Assistant widgets without a custom title no longer show a redundant Home Assistant header.
- Fixed `pengulabctl` availability after `pct enter` by adding a `/usr/bin` compatibility link in new Proxmox installations.
- Reworked README into a shorter, user-focused introduction with a generated header and current dashboard screenshot.

## 2.1.1

### Fixed

- Fixed the sidebar/footer version label still showing `2.0 alpha`; UI version labels now come from the central `VERSION` file.
- Fixed dashboard edit mode not showing drag handles, widget remove/settings controls, or resize grips after entering `Layout bearbeiten`.
- Fixed new Proxmox LXC installs placing `pengulabctl` only in `/usr/local/sbin`; it is now installed in `/usr/local/bin` with a compatibility symlink in `/usr/local/sbin`.

## 2.1.0

### Added
- Added automatic OPNsense interface discovery for traffic widgets. Users select from their own configured interfaces instead of entering `wan`, `vtnet0`, `igb0`, VLAN or PPPoE device names manually.
- Added an `Automatisch (WAN erkennen)` traffic option with explicit interface selection for multi-WAN and custom interface layouts.
- Added optional recent blocked-domain lists to Pi-hole and AdGuard Home widgets with configurable 3, 5 or 10 entries.

### Fixed
- Fixed OPNsense traffic parsing for current `get_interface_statistics` responses under the `statistics` map and the `received-bytes` / `sent-bytes` counter names.
- Fixed OPNsense widgets falsely rendering `0 bit/s` when traffic counters were missing or could not be parsed.
- Fixed dashboard widgets occasionally moving after save. Dragging and resizing now use a local draft and only one atomic layout snapshot is written when `Speichern` is pressed.
- Removed automatic top-left relocation for manually moved widgets. A colliding drop is rejected and the widget returns to its previous position.
- Added server-side overlap validation so an invalid or stale layout cannot silently rearrange the dashboard.

### Changed
- Changing the selected OPNsense traffic interface resets only that integration's traffic history, preventing counters from two interfaces being mixed in one graph.
- DNS recent-block data uses the same persistent widget cache as the rest of the integration summary, so it appears immediately after dashboard navigation or reload.

## 2.0.0

### Added
- Added the Home Assistant PenguHub integration using Home Assistant's REST API and server-side Long-Lived Access Token storage.
- Added configurable Home Assistant dashboard widgets for up to eight `sensor`, `switch`, `light` and `cover` entities.
- Added compact/tile layouts, optional domain/device-class icons, sensor units and percentage bars.
- Added switch/light toggle controls and cover open/stop/close controls through PenguLab's server-side API proxy.
- Added persistent per-widget Home Assistant snapshots so the last known state renders immediately after navigation or reload.
- Fixed the Docker healthcheck for authenticated PenguLab 2.0 installations by checking the login/start page instead of the protected bootstrap API.

### Stable milestone
- Promoted the PenguLab 2.0 architecture from alpha to stable after the dashboard, PenguHub, SQLite migration, app library, IP Manager, user management, DNS controls, OPNsense monitoring and Proxmox LXC workflow were exercised through the alpha series.
- Stable Docker releases publish both the exact version tag and `latest`; future pre-releases remain isolated on `prerelease`.

## 2.0.0-alpha.7

- Added local authentication and user management.
- New installations create `admin` / `admin`; README and UI warn to change the default password.
- Added 90-day HttpOnly remember-login tokens stored server-side as hashes.
- Added per-user permissions for individual integrations and the IP Manager.
- Added a fully collapsible sidebar with per-user persistence and a reopen button in the top bar.
- Restricted PenguHub, integration/app configuration, dashboard editing, backups and user management to administrators.
- Fixed Pi-hole protection-state parsing for boolean as well as `enabled`/`disabled` API responses.
- Added Pi-hole CSRF header alongside SID authentication when available.
- AdGuard Home protection state now also consults `/control/dns_info`.
- DNS control actions now immediately re-read the actual service state, overwrite the widget cache, and fail visibly if the requested state did not change.

## 2.0.0-alpha.6

### Added
- Added persistent SQLite snapshots and time-series samples for integration widgets. Cached Pi-hole, AdGuard Home and OPNsense values/graphs render immediately after dashboard navigation or a browser reload, then update in the background.
- Added a selectable live refresh interval (5, 10, 15, 30 or 60 seconds) per Pi-hole, AdGuard Home and OPNsense integration.
- Added a local-only self-signed TLS fallback for automatic favicon discovery. Public HTTPS targets still require valid certificates.
- Added dense 1×1 app shortcuts that show a smaller icon plus the app name, allowing four shortcuts in the area previously used by one 2×2 app tile.

### Changed
- App widget labels now use one consistent text size across normal dashboard tile sizes; icon size, spacing and secondary information adapt instead.
- New app shortcuts added directly to the dashboard default to 1×1 and icon-over-text layout.
- Integration polling no longer allows overlapping requests for the same widget.
- Empty graph state is limited to the first measurement interval; once one rate sample exists a flat trace is rendered and then grows with future samples.

## 2.0.0-alpha.5

### Added
- Added per-network IP Manager discovery with an active Nmap scan and optional OPNsense ARP enrichment.
- Added one-click import of discovered devices into the normal device editor with IP, hostname and MAC prefilled.
- Added per-device gateway, DNS and DHCP-reservation documentation.
- Added configurable integration widget contents. Pi-hole/AdGuard can toggle stats, graph, clients and controls; OPNsense can toggle system, gateway, RAM, traffic graph and WireGuard.
- Added a sampled OPNsense WAN traffic mini-graph and gateway/RAM status metrics.
- Added per-app-widget layout selection: automatic, icon above text, icon beside text, or icon-only.
- Added Proxmox local/web-console root auto-login for new appliance installs; SSH service is disabled by the installer.

### Changed
- OPNsense connector now uses the diagnostics ARP/interface APIs and gateway/WireGuard status APIs when the API user has matching privileges.
- IP Manager device table now shows gateway, DNS and DHCP-reservation state.
- New app widgets default to a vertical icon-over-text layout.
- Docker image now includes `nmap` for network discovery.


## 2.0.0-alpha.4

### Added
- Added Pi-hole v6 and AdGuard Home protection controls directly to dashboard widgets: resume, pause for 5 minutes, and pause indefinitely.
- Restored server-side automatic favicon discovery for apps, with a manual “reload favicon” action in the app editor.
- Added a compact app-library view for larger Homelabs, category chips, search, and a compact/details view switch.
- Added adaptive app shortcut widgets that can be resized down to 1×1.

### Fixed
- Fixed app dashboard widgets snapping back to a wider size after saving; app widgets now support a minimum width of one grid column on both client and server.
- Pi-hole widgets now read the real blocking state from `/api/dns/blocking` instead of assuming protection is active.
- Proxmox installer now installs the Debian `docker-cli` package explicitly and uses `C.UTF-8` during package installation to avoid locale warnings.

### Changed
- New app dashboard shortcuts default to a compact 2×1 size instead of 3×2.
- DNS control actions are explicit PenguHub permissions (`service.control`) and are routed server-side so credentials never reach the browser.

## 2.0.0-alpha.3

### Fixed
- Fixed startup failure on Docker bind mounts (`SQLSTATE[HY000] [14] unable to open database file`).
- Added a small container entrypoint that repairs ownership of the persistent data directory before dropping privileges to the unprivileged `pengulab` user.
- This makes `/app/data` work consistently with the Proxmox LXC installer and normal Docker Compose bind mounts.

## 2.0.0-alpha.2

- Added an interactive Proxmox VE 8/9 LXC installer with Debian 13 and Debian 12 fallback.
- Added separate Stable, Pre-release and exact-version installation modes for Proxmox.
- Added `pengulabctl` inside Proxmox LXC installations for status, updates, logs, backups, restarts and release-channel selection.
- Added automatic backups before Proxmox image updates and retention of the ten newest backups.
- Added documented side-by-side pre-release testing using a separate Proxmox LXC.
- Split Docker publishing into `latest` (stable) and `prerelease` (alpha/beta/RC) moving tags.
- Fixed the release workflow so GitHub pre-releases no longer overwrite the stable `latest` Docker tag.
- Added manual workflow inputs for republishing an exact source ref to a selected Docker channel.

## 2.0.0-alpha.1

- Rebuilt PenguLab around a small core plus PenguHub packages.
- Added SQLite persistence and automatic PenguLab 1.x migration.
- Moved IP Manager from a monolithic PHP add-on into an isolated package with its own tables, API, page and dashboard widget.
- Reworked IP Manager UX around assigned addresses and free-IP suggestions.
- Added draggable/resizable dashboard widgets.
- Added Apps, Integrations, PenguHub and Settings views.
- Added global Ctrl+K search across apps, integrations and IP Manager data.
- Added Pi-hole v6, AdGuard Home and OPNsense read-only integration connectors.
- Added RSS and Generic API packages.
- Added encrypted server-side credential storage and TLS verification by default.
- Added JSON export/import without integration secrets.
- Preserved legacy 1.x source files under `legacy/` for migration reference.
