<p align="center">
  <img src="docs/images/pengulab-header.png" alt="PenguLab – self-hosted Homelab Control Center" width="100%">
</p>

# PenguLab

**All your Homelab. One beautiful dashboard.**

PenguLab is a self-hosted control center for your homelab. It brings your apps, services, integrations and important stats together in one clean dashboard.

It is built for people who want a fast overview, useful widgets and a setup that stays easy to manage.

## Why people like PenguLab

- **Unified overview** – keep your most important apps, widgets and services in one place.
- **Real-time monitoring** – view live values, status information and small charts at a glance.
- **Smart integrations** – connect tools like Pi-hole, AdGuard Home, OPNsense, NPMplus, Home Assistant, Proxmox VE, Proxmox Backup Server, Zabbix, Docker and Portainer through PenguHub.
- **Useful controls** – pause DNS protection or control selected Home Assistant entities right from the dashboard.
- **Free 8 px canvas layout** – move and resize widgets freely on desktop or iPad with the same 8 px magnetic snap horizontally and vertically; nearby tiles temporarily make room while dragging.
- **App groups** – drag one app onto another to create a compact iPhone/iPad-style folder and keep busy dashboards tidy.
- **Readable on every screen** – choose the text size per user and per tile; larger text never cuts off values.
- **German and English** – switch the language in the settings.
- **Private by design** – your data stays on your own server.

## Overview

<p align="center">
  <img src="docs/images/dashboard-overview.png" alt="PenguLab dashboard overview" width="100%">
</p>

## What you can add

PenguLab stays lightweight, but it can grow with your homelab through **PenguHub**.

Available integrations and add-ons include:

- Pi-hole
- AdGuard Home
- OPNsense — gateway, traffic, WireGuard, system resources, services and CARP/VIP status
- NPMplus — read Proxy Hosts and import selected entries as PenguLab apps
- Home Assistant
- Proxmox VE
- Proxmox Backup Server
- Zabbix
- Docker Engine
- Portainer
- RSS / Atom feeds
- IP Manager
- Generic JSON API widgets — pick any value of a JSON response, with templates such as SiteWatcher ([guide](docs/JSON_API.md))

Admins can also upload additional PenguHub integration packages as **ZIP files** directly in the web interface. Uploaded packages are stored in `/data/addons`, so they survive normal container updates. Only install packages from sources you trust, because an integration package may contain server-side code.

## NPMplus

The **NPMplus** integration reads Proxy Hosts through the NPMplus API and lets an administrator choose which hosts should become PenguLab apps. New apps can stay only in the app library, be placed on the dashboard individually, or be collected directly in one PenguLab app group. Existing matching apps are reused instead of duplicated, and later imports can update their target URL without overwriting your custom name, icon or category.

NPMplus authentication is performed server-side. PenguLab supports the current secure-cookie session flow as well as bearer-token responses used by older/upstream-compatible API versions.

## Proxmox Backup Server

The PBS integration uses a read-only API token and can show the familiar **Task Summary** for a selectable time window (7, 30 or 90 days): backups, prunes, garbage collection, syncs, verify jobs and tape backup/restore tasks with OK, warning and error counts.

For API-token authentication, use the PBS token ID (`user@realm!tokenname`) and token secret. A monitoring token needs appropriate read/audit permissions for the tasks it should see.

## Docker & Portainer

The **Docker Engine** integration provides a read-only dashboard view of containers, images and host resources through a remote Docker Engine API. Do not expose an unauthenticated Docker API directly to untrusted networks; use a protected TLS/reverse-proxy endpoint if you need direct Docker monitoring.

The **Portainer** integration uses a Portainer API access token and can summarize accessible environments, running containers and stacks. For many homelabs this is the easier way to monitor several Docker hosts from one PenguLab widget.

## Install with Docker

Create a new folder, add a compose file and start PenguLab.

```yaml
services:
  pengulab:
    image: ghcr.io/borderlane-ha/pengulab:latest
    container_name: pengulab
    restart: unless-stopped
    ports:
      - "19961:8080"
    volumes:
      - ./data:/app/data
```

Then run:

```bash
mkdir -p pengulab/data
cd pengulab
docker compose up -d
```

Open PenguLab in your browser:

```text
http://YOUR-SERVER:19961
```

## Install on Proxmox (LXC)

If you prefer Proxmox, use the included installer on your **Proxmox host**:

```bash
curl -fsSL https://raw.githubusercontent.com/Borderlane-HA/PenguLab/main/scripts/proxmox-lxc-install.sh -o /tmp/pengulab-lxc-install.sh
bash /tmp/pengulab-lxc-install.sh
```

The installer creates an unprivileged LXC, installs Docker and deploys PenguLab for you.

## Update PenguLab

### Docker

Open the folder that contains your `compose.yml` and run:

```bash
docker compose pull
docker compose up -d --remove-orphans
```

Your data stays in the mounted `data/` folder.

### Proxmox LXC

Open the LXC in the Proxmox console or enter it from the Proxmox host:

```bash
pct enter <CTID>
pengulabctl update
```

`pengulabctl update` creates a backup of the persistent PenguLab data before pulling and starting the new image.

If an older PenguLab LXC says `pengulabctl: command not found`, install/repair the helper once inside the LXC:

```bash
curl -fsSL https://raw.githubusercontent.com/Borderlane-HA/PenguLab/main/scripts/install-pengulabctl.sh | bash
```

## First login

A fresh installation starts with:

```text
Username: admin
Password: admin
```

Please change the password after your first login.

## Security

- Update to **2.12.0 or later**. Earlier Docker images served the data directory without a login. If your instance was reachable by others, change the passwords and renew the stored API tokens after updating.
- Change the default password and publish PenguLab only through a reverse proxy with HTTPS. The proxy should send `X-Forwarded-Proto`.
- The Docker image serves only the entry points and static assets (`router.php`). For a manual installation with PHP's built-in server use:

  ```bash
  php -S 0.0.0.0:8080 -t . router.php
  ```

- Apache uses the bundled `.htaccess`. With nginx and PHP-FPM allow only what is public:

  ```nginx
  location = / { rewrite ^ /index.php last; }
  location ~ ^/(index|api)\.php$ { include fastcgi_params; fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name; fastcgi_pass unix:/run/php/php-fpm.sock; }
  location ~ ^/(favicon\.png|assets/.+|(data/)?addons/[a-z0-9_-]+/assets/.+\.(css|js|svg|png|jpe?g|webp))$ { try_files $uri =404; }
  location / { return 404; }
  ```

## Screenshots

### Dashboard

<p align="center">
  <img src="docs/images/dashboard-anonymized.png" alt="PenguLab dashboard" width="100%">
</p>

### IP Manager

<p align="center">
  <img src="docs/images/ipmanager-anonymized.png" alt="PenguLab IP Manager" width="100%">
</p>

## License

See [LICENSE](LICENSE).

## 2.12.0: Sicherheit, Schriftgröße und stimmige Live-Werte

Sicherheitsupdate für alle Docker-Installationen. Dazu einstellbare Schriftgröße, verlässliche Live- und Offline-Anzeige, neue Zabbix-Auswertung und ein JSON-Widget mit Feldauswahl. Siehe [Release Notes](RELEASE_NOTES_2.12.0.md).

## 2.11.0: PenguOps Health Center

PenguOps ist ein optionales PenguHub-Add-on für eine regelbasierte Teilbewertung des Homelabs. Es verwendet vorhandene Proxmox-, Docker-, Portainer-, Home-Assistant-, PBS- und weitere Integrationen, führt einen Befundverlauf und kann den freigegebenen Snapshot über Ollama, OpenAI, Claude, Gemini, IONOS AI Model Hub oder xAI erklären lassen.

Das Add-on wird nach dem Update im PenguHub installiert. Docker startet Collector und AI-Worker automatisch. Hinweise für manuelle Installationen, Bewertungsgrenzen und Datenschutz stehen in den [Release Notes](RELEASE_NOTES_2.11.0.md).

## 2.10.0: Editor und Smart Home

Magnetisches Ausrichten, weniger Layout-Arbeit und ioBroker-/Node-RED-Widgets.
Siehe [Release Notes](RELEASE_NOTES_2.10.0.md) und [Einrichtung der neuen Integrationen](docs/SMART_HOME.md).
