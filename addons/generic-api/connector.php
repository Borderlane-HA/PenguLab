<?php
declare(strict_types=1);

use PenguLab\HttpClient;
use PenguLab\JsonFields;

return static function(array $integration, HttpClient $http, string $mode = 'summary'): array {
    $headers = [];
    $token = (string)($integration['_secrets']['bearer_token'] ?? '');
    if ($token !== '') $headers['Authorization'] = 'Bearer ' . $token;
    $options = ['verify_tls' => (bool)$integration['verify_tls'], 'headers' => $headers];
    $user = (string)($integration['username'] ?? '');
    $password = (string)($integration['_secrets']['password'] ?? '');
    if ($user !== '' || $password !== '') $options['basic'] = $user . ':' . $password;

    $res = $http->request('GET', (string)$integration['base_url'], $options);
    if ($res['status'] < 200 || $res['status'] >= 300) throw new RuntimeException('JSON API returned HTTP ' . $res['status'] . '.');
    if (!is_array($res['json'])) throw new RuntimeException('JSON API returned non-JSON data.');

    if ($mode === 'preview') return ['paths' => JsonFields::flatten($res['json'])];
    if ($mode !== 'summary') throw new RuntimeException('Unsupported JSON API connector mode.');

    $config = is_array($integration['config'] ?? null) ? $integration['config'] : [];
    $fields = is_array($config['json_fields'] ?? null) ? $config['json_fields'] : [];
    if ($fields) {
        return ['service' => 'Generic API', 'status' => 'online', 'fields' => JsonFields::map($res['json'], $fields), 'link' => (string)($config['json_link'] ?? '')];
    }

    // No mapping: show the first scalar values of the top level, as before 2.12.
    $values = [];
    foreach ($res['json'] as $key => $value) {
        if (is_scalar($value) || $value === null) $values[(string)$key] = $value;
        if (count($values) >= 8) break;
    }
    return ['service' => 'Generic API', 'status' => 'online', 'values' => $values, 'link' => (string)($config['json_link'] ?? '')];
};
