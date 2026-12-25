# PenguLab 2.12.0

**Sicherheitsupdate. Bitte zeitnah installieren.**

## Sicherheit

- **Datenverzeichnis war ohne Anmeldung abrufbar.** Der Webserver im Docker-Image lieferte jede Datei unterhalb von `/app` aus, auch `data/pengulab.sqlite` und `data/secret.key`. Ab 2.12.0 sind nur noch die Einstiegsseiten und Assets erreichbar (`router.php`).
- Die alten Skripte unter `legacy/` waren ebenfalls offen. Sie sind gesperrt und nicht mehr im Image enthalten.
- Nach fünf falschen Passwörtern wächst die Wartezeit von 30 Sekunden auf bis zu 15 Minuten, getrennt nach Benutzername und Adresse.
- Hinter einem HTTPS-Proxy (`X-Forwarded-Proto: https`) werden Cookies als `Secure` gesetzt.

**Nach dem Update:** War PenguLab für andere erreichbar, sollten die Passwörter geändert und die hinterlegten API-Tokens in den Diensten neu erstellt werden. Das Update kann nicht feststellen, ob jemand die Dateien geladen hat.

## Schriftgröße

- Neuer Knopf **Aa** oben rechts: 90 bis 150 %, gespeichert pro Benutzerkonto. Auch unter *Einstellungen → Darstellung*.
- Eigene Größe pro Kachel: *Layout bearbeiten → Aa*, 70 bis 250 %.
- Größere Schrift schneidet nichts ab. Reicht der Platz nicht, nimmt die Kachel die größte passende Schrift. Gleich große Kacheln derselben Art bleiben einheitlich.
- Kleinstschrift mit 7 und 8 px gibt es nicht mehr, das Minimum bei 100 % ist 9 px.

## Dashboard

- **Behoben: Live-Werte froren ein.** Jede Abfrage verlängerte den Zwischenspeicher. War das Intervall kürzer als 30 Sekunden, kamen keine neuen Werte an, solange das Dashboard offen war. Betroffen waren vor allem Pi-hole, AdGuard Home, OPNsense und Proxmox sowie die Bewertung in PenguOps.
- **Behoben: Ausgefallene Dienste blieben „Online“.** Alle Live-Widgets zeigen jetzt einheitlich *Offline · Stand 12:02* mit den letzten Werten in Grau und erholen sich von selbst. Die Statusanzeige oben nennt die Zahl der gestörten Dienste.
- **Behoben:** vereinzelte Meldung „database is locked“.
- Das eingestellte Intervall gilt nun auch, wenn es nie gespeichert wurde. Nach einem Wechsel zurück in den Tab wird sofort aktualisiert.
- Listen behalten beim Aktualisieren ihre Scrollposition.
- Schnellerer Start: App-Kacheln brauchen keine eigene Anfrage mehr, CSS und JavaScript werden komprimiert und zwischengespeichert.

## Zabbix

- Zählt wie *Monitoring → Probleme*: ohne Probleme deaktivierter Hosts, Items und Trigger, ohne abhängige, unterdrückte und Symptom-Probleme. **Die Zahlen können deshalb deutlich niedriger sein als bisher.**
- Problemliste mit Hostname, Datum und Link, die schwersten zuerst. Bestätigte Probleme sind markiert.
- „Hosts“ zeigt die überwachten Hosts. Deaktivierte, nicht erreichbare und Hosts in Wartung stehen darunter.
- Neue Optionen: Mindest-Schweregrad, Sortierung, bestätigte und unterdrückte Probleme.
- Der API-Token braucht zusätzlich `trigger.get`, falls seine Rolle Methoden einschränkt. Fehlt das Recht, steht „ungefiltert“ im Widget.

## JSON-Widget und SiteWatcher (#1)

- Beliebige Werte aus einer JSON-Antwort anzeigen, auch verschachtelt, mit Name, Einheit, Nachkommastellen, Bedingung und Link.
- *Werte aus URL laden* zeigt die Antwort zum Anklicken.
- Vorlage für SiteWatcher. Fehlende Daten erscheinen als „unbekannt“, nie als 0 %.
- Anleitung: [docs/JSON_API.md](docs/JSON_API.md)

## Sprache

- Oberfläche komplett auf Deutsch oder Englisch, umschaltbar unter *Einstellungen → Darstellung*.

## Upgrade-Hinweise

- Bestehende Dashboards, Apps und Integrationen bleiben unverändert.
- Docker: Image aktualisieren genügt. Wer in der Compose-Datei ein eigenes `command` mit `php -S` nutzt, braucht nichts zu ändern; der Schutz wird automatisch ergänzt.
- Eigene Installation mit `php -S`: künftig mit `php -S 0.0.0.0:8080 -t . router.php` starten. Apache nutzt die mitgelieferte `.htaccess`. Für nginx steht ein Beispiel im [README](README.md#security).
- Das JSON-Widget wird ohne eigene Einstellung alle 30 statt alle 10 Sekunden aktualisiert.
- Vor dem Update das `data`-Verzeichnis sichern.
