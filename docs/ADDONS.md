# PenguHub Add-on Model

Each bundled package lives under `addons/<id>/` and has a `manifest.json`.

## Minimal manifest

```json
{
  "id": "example",
  "name": "Example",
  "version": "1.0.0",
  "category": "Tools",
  "description": "Example PenguHub package",
  "icon": "box",
  "permissions": []
}
```

## Optional package hooks

A package can declare:

```json
{
  "entrypoint": "page.php",
  "api": "api.php",
  "connector": "connector.php"
}
```

- `entrypoint` provides a full page rendered inside the PenguLab shell.
- `api` provides add-on-specific API actions under `api.php?route=addon/<id>/<action>`.
- `connector` implements server-side integration calls.
- `install.php`, when present, performs an idempotent package migration when the package is enabled.

## Integration declaration

```json
{
  "integration": {
    "type": "example",
    "name": "Example Service",
    "fields": [
      {"key": "base_url", "label": "Address", "type": "url", "required": true, "help": "The address you open in the browser.", "example": "http://192.168.1.10:8080"},
      {"key": "token", "label": "API token", "type": "password", "secret": true, "required": true, "help": "Create one under Settings > API."},
      {"key": "verify_tls", "label": "Verify TLS certificate", "type": "boolean", "default": false}
    ]
  }
}
```

`help` and `example` appear behind an info button next to the label (2.14+); fields themselves stay empty. Both are optional and work for `widget_options`, too. Older packages keep working: their `placeholder` is shown as the example.

A connector returns an associative array. The initial generic summary widget displays simple returned values; package-specific widgets can be added later without changing the integration credentials.

## Widget declaration

```json
{
  "widgets": [
    {
      "type": "integration-summary",
      "integrationType": "example",
      "name": "Example Summary",
      "description": "Service status",
      "icon": "box",
      "defaultSize": [4, 2]
    }
  ]
}
```

## Permissions

Permissions are currently descriptive metadata exposed by PenguHub. Bundled packages use values such as:

- `network.http`
- `secrets.read`
- `service.control` — package exposes a small explicit set of write actions (for example DNS protection pause/resume)
- `storage.addon`

The bundled Home Assistant package is an example of a connector with a package-specific widget. It uses a server-side Long-Lived Access Token and exposes only explicit controls for selected `switch`, `light` and `cover` entities.

The future remote PenguHub should make permissions enforceable before third-party packages are supported.


## PenguLab 2.2 bundled integrations

PenguHub also ships read-only **Proxmox VE** monitoring and **Zabbix** monitoring connectors. Both keep API credentials server-side and reuse the normal integration/widget permission model.

## Uploadable PenguHub packages (2.4+)

Administrators can upload a ZIP package directly in **PenguHub → Integration hochladen**. The package is extracted below `/data/addons/<id>/` and therefore survives normal Docker image updates.

Accepted packages contain either `manifest.json` at the ZIP root, or one top-level folder containing `manifest.json`. Uploaded packages cannot replace a package bundled with PenguLab.

For safety, PenguLab rejects absolute paths, `..` traversal, hidden files, unsupported file types, oversized files and oversized archives. Uploading remains an administrative trust boundary: a connector can contain PHP code and therefore must only be installed from a trusted source.

An uploaded connector can use the normal `integration-summary` widget without frontend code. For a clean generic widget, return a `metrics` object (or array) and optionally `rows`:

```json
{
  "status": "Online",
  "metrics": {
    "Hosts": "12",
    "Problems": "0"
  },
  "rows": [
    {"label": "Last backup", "value": "OK", "meta": "2 min ago"}
  ]
}
```

Package-specific UI can still be added to PenguLab itself when a more specialized presentation is useful.

## Proxmox Backup Server package

The bundled `pbs` package reads the PBS management REST API and summarizes recent task states. By default it queries the last 30 days through `/api2/json/nodes/localhost/tasks` and groups backup, prune, garbage collection, sync, verify and tape tasks into error, warning and OK counters.

## Public files, text size and language (2.12+)

- Only `addons/<id>/assets/` is reachable from the browser (for uploaded packages `data/addons/<id>/assets/`). Everything else of a package stays private, so put scripts and styles there.
- Use `calc(12px*var(--fs))` for font sizes. `--fs` contains the text size of the user and of the tile. Plain `px` values keep working but do not scale.
- `integration.widget_options` may contain `refresh_interval`; its default applies until the user saves another value.
- If a connector throws, the widget keeps the last values and is marked offline. Throw for problems that affect the whole service instead of returning empty values.
- The interface is written in German. Add translations of your texts to `lang/en.json`; English source texts can be translated in `lang/de.json`. `{0}`, `{1}` … stand for variable parts.
- Templates and field mapping of the Generic API package: [JSON_API.md](JSON_API.md).

## Working with PenguOps (2.13+)

An integration package can tell PenguOps how to watch its service and what the
AI may ask it. Put an `ops.php` next to the connector and return an array. Every
key is optional; without the file PenguOps still checks reachability, limits for
`*_percent` values and mapped JSON fields.

```php
<?php
use PenguLab\OpsClient;
use PenguLab\OpsTools;

return [
    // Default notes for the AI. The user can edit them per integration.
    'prompt' => 'A queue above 100 is unusual. Name the affected host.',
    'questions' => ['Why is the queue so long?'],
    // Decide which services a question concerns; the most typical words first.
    'keywords' => ['queue', 'mail', 'delivery'],
    // Connector options PenguOps needs in addition to those of the widget.
    'options' => ['show_queue' => true],
    // Authentication for the requests below: 'headers' and/or 'basic'.
    'client' => fn(array $integration): array => ['headers' => ['X-Api-Key' => $integration['_secrets']['api_key'] ?? '']],
    // Further data for metrics and findings. $rules are the user's settings.
    'collect' => fn(OpsClient $api, array $summary, array $rules): array => ['queue' => $api->json('/api/queue')['length']],
    // Recorded numbers. 'main' shows them on the overview, 'forecast' predicts
    // when a percentage reaches 100, 'watch' => false switches off the check for
    // unusually high values. Counters become rates per second times 'factor'.
    'metrics' => fn(array $s): array => ['queue' => ['label' => 'Queue', 'value' => $s['queue'], 'unit' => '', 'main' => true]],
    // One entry per check: a finding or null. Severity: critical, warning, info.
    'findings' => fn(array $s, array $rules): array => [$s['queue'] > 100 ? ['key' => 'queue', 'severity' => 'warning', 'message' => 'Queue is long'] : null],
    // Queries that run before the AI is asked: [[tool, arguments], …]
    'prefetch' => fn(string $question): array => [['queue', []]],
    // Read-only queries for the AI. 'logs' => true requires a separate release.
    'tools' => ['queue' => [
        'label' => 'Queue',
        'description' => 'Messages in the queue with age and host.',
        'params' => ['host' => ['type' => 'string', 'description' => 'Optional: host name']],
        'required' => [],
        'run' => fn(OpsClient $api, array $args, array $env): array => ['Messages' => $api->json('/api/queue')['messages']],
    ]],
];
```

`OpsClient` offers `json()`, `post()`, `optional()` (null instead of an
exception), `raw()` and `summary()` (the connector's result). `OpsTools` has
helpers for local times (`when`, `time`) and long series (`series`). Tools must
never change anything. PenguOps removes credentials from every result and limits
its length, but only return what helps to answer a question.
