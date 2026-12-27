# Regression tests

Run from the repository root:

```sh
node tests/layout.test.cjs
node tests/bridge.test.cjs
php tests/lint.php
php tests/connectors.test.php
php tests/storage.test.php
php tests/zabbix.test.php
php tests/json-fields.test.php
php tests/snapshot.test.php
php tests/penguops.test.php
node tests/router.test.cjs
node tests/theme.test.cjs
node tests/penguops.live.test.cjs
```

`penguops.live.test.cjs` and `penguops.frontend.test.cjs` start a small homelab
(`tests/fixtures/homelab.cjs`) on 127.0.0.1: Home Assistant with WebSocket,
OPNsense, Proxmox VE and Backup Server, Docker, Portainer, Zabbix, Pi-hole,
AdGuard Home and stand-ins for the AI providers.

The PHP connector tests substitute an HTTP transport fixture. The storage tests
use a fresh temporary SQLite database; they never use the application's data
folder. Sodium-dependent checks are explicitly skipped if that extension is
unavailable. The production Dockerfile continues to install sodium.

The browser suite uses Playwright with a local static server and API fixtures:

```sh
npm install --no-save playwright
npx playwright install chromium
node tests/frontend.test.cjs
node tests/dashboard.frontend.test.cjs
node tests/penguops.frontend.test.cjs
node tests/pages.live.test.cjs
node tests/tiles.live.test.cjs
```

`pages.live.test.cjs` runs the real server with a temporary data folder and covers
pages and their permissions, tidy and undo, info buttons, themes and background
pictures, app status, the installable app and the full screen view.

`tiles.live.test.cjs` covers the dashboard tiles against the small homelab: open
findings, details, single values, comparison, calendar, weather and camera, the
width of the layout, swapping, pulling edges, closing gaps, editing several tiles, templates and permissions.

Optionally set `CHROMIUM_EXECUTABLE` to an existing Chromium binary. Tests cover
150 widgets, body geometry across modes, 12 edit/save/cancel cycles with stable
timer counts and no reload burst, drag/save/cancel, resizing, exact dimensions,
short vs. deliberate group hover, ioBroker/Node-RED controls and a 390px viewport.
Screenshots go to the OS temporary directory. Tests are excluded from Docker
images; PHP test entrypoints also reject web requests.

No live home automation system is required or contacted by these tests.
