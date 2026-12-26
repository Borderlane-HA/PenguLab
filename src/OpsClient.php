<?php
declare(strict_types=1);

namespace PenguLab;

use RuntimeException;

/** Authenticated read access to one integration for the tools in addons/<type>/ops.php. */
final class OpsClient
{
    public function __construct(
        public readonly array $integration,
        private HttpClient $http,
        private array $options = [],
        private mixed $summary = null,
    ) {}

    public function base(): string { return rtrim((string)$this->integration['base_url'], '/'); }
    public function secret(string $key): string { return trim((string)($this->integration['_secrets'][$key] ?? '')); }
    public function verifyTls(): bool { return (bool)($this->integration['verify_tls'] ?? false); }
    public function name(): string { return (string)$this->integration['name']; }

    /** Current result of the regular connector with the extended settings PenguOps uses. */
    public function summary(): array
    {
        if (is_callable($this->summary)) $this->summary = ($this->summary)();
        return is_array($this->summary) ? $this->summary : [];
    }

    public function raw(string $method, string $path, array $options = []): array
    {
        $options['headers'] = ($options['headers'] ?? []) + ($this->options['headers'] ?? []);
        if (isset($this->options['basic'])) $options['basic'] = $this->options['basic'];
        $options += ['verify_tls' => $this->verifyTls(), 'timeout' => 10];
        return $this->http->request($method, $this->base() . $path, $options);
    }

    public function json(string $path, array $query = [], int $timeout = 10): array
    {
        if ($query) $path .= (str_contains($path, '?') ? '&' : '?') . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        return $this->decode($this->raw('GET', $path, ['timeout' => $timeout]), $path);
    }

    /** For interfaces that read data with POST, such as JSON-RPC. */
    public function post(string $path, array $json, int $timeout = 10): array
    {
        return $this->decode($this->raw('POST', $path, ['json' => $json, 'timeout' => $timeout]), $path);
    }

    /** @return array|null null instead of an exception: for details that need extra permissions */
    public function optional(string $path, array $query = [], int $timeout = 10): ?array
    {
        try { return $this->json($path, $query, $timeout); } catch (\Throwable) { return null; }
    }

    private function decode(array $res, string $path): array
    {
        $path = strtok($path, '?');
        if ($res['status'] === 401 || $res['status'] === 403) throw new RuntimeException("Keine Berechtigung für $path (HTTP {$res['status']}). Rechte des API-Zugangs prüfen.");
        if ($res['status'] < 200 || $res['status'] >= 300) throw new RuntimeException("$path antwortet mit HTTP {$res['status']}.");
        if (!is_array($res['json'])) throw new RuntimeException("$path liefert kein JSON.");
        return $res['json'];
    }
}
