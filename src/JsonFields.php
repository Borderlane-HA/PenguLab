<?php
declare(strict_types=1);

namespace PenguLab;

/** Maps values of an arbitrary JSON document to labelled dashboard fields. */
final class JsonFields
{
    public const MAX_FIELDS = 12;

    /** Splits "totals.success_percent", "domains[0].state", 'a["x.y"]' or "domains[domain=example.org].state". */
    public static function tokens(string $path): ?array
    {
        $path = trim($path);
        if ($path === '') return null;
        if (str_starts_with($path, '$.')) $path = substr($path, 2);
        $tokens = [];
        $offset = 0;
        $length = strlen($path);
        while ($offset < $length) {
            if (preg_match('/\G\[(\d+)\]/', $path, $m, 0, $offset)) $tokens[] = ['key', $m[1]];
            elseif (preg_match('/\G\["([^"]+)"\]/', $path, $m, 0, $offset)) $tokens[] = ['key', $m[1]];
            elseif (preg_match('/\G\[([^\[\]="]+)=([^\]]*)\]/', $path, $m, 0, $offset)) $tokens[] = ['find', trim($m[1]), trim($m[2], " \"'")];
            elseif (preg_match($offset === 0 ? '/\G([^.\[\]]+)/' : '/\G\.([^.\[\]]+)/', $path, $m, 0, $offset)) $tokens[] = ['key', $m[1]];
            else return null;
            $offset += strlen($m[0]);
        }
        return $tokens;
    }

    /** @return array{0:bool,1:mixed} whether the path exists, and its value */
    public static function get(mixed $data, string $path): array
    {
        $tokens = self::tokens($path);
        if ($tokens === null) return [false, null];
        foreach ($tokens as $token) {
            if (!is_array($data)) return [false, null];
            if ($token[0] === 'key') {
                if (!array_key_exists($token[1], $data)) return [false, null];
                $data = $data[$token[1]];
                continue;
            }
            $found = false;
            foreach ($data as $row) {
                if (is_array($row) && isset($row[$token[1]]) && is_scalar($row[$token[1]]) && (string)$row[$token[1]] === $token[2]) {
                    $data = $row;
                    $found = true;
                    break;
                }
            }
            if (!$found) return [false, null];
        }
        return [true, $data];
    }

    /** Validates the mapping that an administrator saves with the integration. */
    public static function clean(array $config): array
    {
        $fields = [];
        foreach (is_array($config['json_fields'] ?? null) ? $config['json_fields'] : [] as $field) {
            if (!is_array($field)) continue;
            $path = mb_substr(trim((string)($field['path'] ?? '')), 0, 200);
            if ($path === '') continue;
            if (self::tokens($path) === null) throw new \RuntimeException('Invalid JSON path: ' . $path);
            $requires = mb_substr(trim((string)($field['requires'] ?? '')), 0, 200);
            if ($requires !== '' && self::tokens($requires) === null) throw new \RuntimeException('Invalid JSON path: ' . $requires);
            $decimals = $field['decimals'] ?? '';
            $format = (string)($field['format'] ?? 'auto');
            $label = mb_substr(trim((string)($field['label'] ?? '')), 0, 60);
            $fields[] = [
                'label' => $label !== '' ? $label : $path,
                'path' => $path,
                'unit' => mb_substr(trim((string)($field['unit'] ?? '')), 0, 12),
                'decimals' => is_numeric($decimals) ? max(0, min(4, (int)$decimals)) : '',
                'format' => in_array($format, ['auto', 'datetime', 'text'], true) ? $format : 'auto',
                'requires' => $requires,
            ];
            if (count($fields) >= self::MAX_FIELDS) break;
        }
        $config['json_fields'] = $fields;
        $link = trim((string)($config['json_link'] ?? ''));
        if ($link !== '' && (!preg_match('~^https?://~i', $link) || !filter_var($link, FILTER_VALIDATE_URL))) {
            throw new \RuntimeException('The link must be a valid HTTP or HTTPS URL.');
        }
        $config['json_link'] = $link;
        return $config;
    }

    /** A missing, null or non-scalar value - or an unmet condition - is reported as unknown, never as 0. */
    public static function map(array $json, array $fields): array
    {
        $out = [];
        foreach ($fields as $field) {
            [$found, $value] = self::get($json, (string)($field['path'] ?? ''));
            $known = $found && is_scalar($value) && $value !== '';
            if ($known && ($field['requires'] ?? '') !== '') {
                [$has, $guard] = self::get($json, (string)$field['requires']);
                $known = $has && is_scalar($guard) && (is_numeric($guard) ? (float)$guard > 0 : ($guard !== false && $guard !== ''));
            }
            $out[] = [
                'label' => (string)($field['label'] ?? ''),
                'value' => $known ? $value : null,
                'known' => $known,
                'unit' => (string)($field['unit'] ?? ''),
                'decimals' => $field['decimals'] ?? '',
                'format' => (string)($field['format'] ?? 'auto'),
            ];
        }
        return $out;
    }

    /** Lists the scalar values of a document so that the mapping can be clicked together. */
    public static function flatten(array $json, int $limit = 200): array
    {
        $out = [];
        $walk = static function (mixed $value, string $path, int $depth) use (&$walk, &$out, $limit): void {
            if (count($out) >= $limit) return;
            if (is_array($value)) {
                if ($depth > 6) return;
                $list = array_is_list($value);
                foreach ($value as $key => $child) {
                    if ($list && $key >= 3) break; // enough to see the structure
                    $key = (string)$key;
                    if ($list) $next = $path . '[' . $key . ']';
                    elseif (preg_match('/[.\[\]]/', $key)) $next = $path . '["' . str_replace('"', '', $key) . '"]';
                    else $next = $path === '' ? $key : $path . '.' . $key;
                    $walk($child, $next, $depth + 1);
                }
                return;
            }
            $out[] = ['path' => $path, 'value' => is_string($value) ? mb_substr($value, 0, 80) : $value];
        };
        $walk($json, '', 0);
        return $out;
    }
}
