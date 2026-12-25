# Generic JSON API widgets

The **Generic API** package shows values of any HTTP endpoint that returns JSON. The request is made by the PenguLab server; credentials never reach the browser.

## Set up

1. **PenguHub →** install *Generic API*.
2. **Integrations → + Connection → Generic JSON API**, enter the endpoint URL and, if needed, a bearer token or basic auth.
3. **Load values from URL** lists the values of the response. Click one to add it, or type the path yourself.
4. Save, then add the widget with **Widget**.

Without a mapping the widget shows the first simple values of the top level, as in earlier versions.

## Fields (up to 12)

| Setting | Meaning |
| --- | --- |
| Name | Label on the tile |
| Path | Where the value is, see below |
| Unit | Appended to the value, for example `%` |
| Decimals | 0–4; empty = up to two |
| Only valid if … | Second path. The value is only shown if that one is greater than 0 |
| Format | Automatic, date & time (ISO 8601 or Unix time) or text |

**Link** turns the name of the widget into a link, for example to a public status page.

### Paths

| Path | Reads |
| --- | --- |
| `totals.success_percent` | nested value |
| `domains[0].current_state` | entry by position |
| `domains[domain=example.org].current_state` | first entry whose `domain` is `example.org` |
| `["key.with.dots"].value` | key that contains dots |

## Unknown is not zero

A value is shown as **unknown** if

- the path does not exist or the value is `null`,
- the condition is not met,
- the request failed. The tile is then also marked *Offline*, with the time of the last successful request.

## Recipe: SiteWatcher

[SiteWatcher](https://github.com/NikKurkov/sitewatcher) publishes the history of monitored sites as JSON. Choose the template **SiteWatcher**, then enter your own address:

| Setting | Value (public demo) |
| --- | --- |
| Endpoint URL | `https://monitoring.kurkov.dev/demo/data?days=1` |
| Verify TLS certificate | on |
| Link | `https://monitoring.kurkov.dev/demo` |

| Name | Path | Unit | Decimals | Only valid if |
| --- | --- | --- | --- | --- |
| Available (1 day) | `totals.success_percent` | `%` | 2 | `totals.sample_count` |
| Samples | `totals.sample_count` | | 0 | `totals.sample_count` |

- No credentials are needed for a public page.
- `totals.success_percent` is the availability over the requested period (`days`), not the current state. For the current state of one site add `domains[domain=example.org].current_state`.
- An empty period shows *unknown* instead of 0 %.
- The endpoint is not versioned. If it changes, the affected values become *unknown*; use **Load values from URL** to map them again.

## Contribute a template

Templates are plain data in `addons/generic-api/manifest.json` under `integration.templates`: `id`, `name`, `info`, `base_url` and `link` as example addresses, `verify_tls`, `refresh_interval` and `fields`. Pull requests are welcome.
