<?php
declare(strict_types=1);

namespace PenguLab;

/** Loads what a package tells PenguOps about its service: addons/<id>/ops.php. */
final class OpsDefinitions
{
    private static array $cache = [];

    public static function for(array $ctx, string $type): array
    {
        if (isset(self::$cache[$type])) return self::$cache[$type];
        $definition = $type === 'apps' ? require __DIR__ . '/ops-apps.php' : [];
        foreach ($ctx['addons']->enabledManifests() as $manifest) {
            if (($manifest['integration']['type'] ?? '') !== $type) continue;
            $file = $manifest['_path'] . '/ops.php';
            if (is_file($file)) {
                try { $definition = require $file; } catch (\Throwable $e) { error_log('PenguOps: ' . $file . ': ' . $e->getMessage()); }
            }
            $definition = (is_array($definition) ? $definition : []) + ['name' => (string)($manifest['integration']['name'] ?? $manifest['name'] ?? $type)];
            break;
        }
        $definition += [
            'name' => $type,
            'prompt' => 'Bewerte nur, was die gelieferten Werte hergeben. Nenne Auffälligkeiten mit Wert und Uhrzeit.',
            'questions' => [],
            'keywords' => [],
            'options' => [],
            'tools' => [],
        ];
        // Every service can at least be asked for its current values.
        $definition['tools'] += ['status' => [
            'label' => 'Aktuelle Werte',
            'description' => 'Aktueller Stand des Dienstes, live abgefragt.',
            'run' => static fn(OpsClient $api): array => $api->summary(),
        ]];
        return self::$cache[$type] = $definition;
    }

    public static function client(array $ctx, string $integrationId): OpsClient
    {
        if ($integrationId === 'apps') return new OpsClient(['id' => 'apps', 'name' => 'Apps', 'base_url' => ''], $ctx['integrations']->http(), [], static fn(): array => AppMonitor::summary($ctx['db']->pdo()));
        $integration = $ctx['integrations']->full($integrationId);
        if (!$integration || empty($integration['enabled'])) throw new \RuntimeException('Integration nicht verfügbar.');
        $definition = self::for($ctx, (string)$integration['type']);
        $http = $ctx['integrations']->http();
        $options = isset($definition['client']) ? ($definition['client'])($integration, $http) : [];
        return new OpsClient($integration, $http, $options, static fn(): array => $ctx['integrations']->collect($integrationId, $definition['options'], 5));
    }
}
