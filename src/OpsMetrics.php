<?php
declare(strict_types=1);

namespace PenguLab;

use PDO;

/**
 * History of numeric values: one value per minute for 48 hours, 15-minute
 * mean/min/max for 30 days, one row per day for a year. The size stays constant.
 */
final class OpsMetrics
{
    public const RAW = 172800;
    public const QUARTER = 2592000;
    public const DAY = 31536000;
    private const ROW_BYTES = ['ops_raw' => 24, 'ops_quarter' => 46, 'ops_day' => 46];

    public static function install(PDO $p): void
    {
        $p->exec("CREATE TABLE IF NOT EXISTS ops_series (id INTEGER PRIMARY KEY AUTOINCREMENT, integration_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, unit TEXT NOT NULL, kind TEXT NOT NULL, last_raw REAL, last_value REAL, last_at INTEGER NOT NULL DEFAULT 0, UNIQUE(integration_id,key));
CREATE TABLE IF NOT EXISTS ops_raw (s INTEGER NOT NULL, t INTEGER NOT NULL, v REAL NOT NULL, PRIMARY KEY(s,t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ops_quarter (s INTEGER NOT NULL, t INTEGER NOT NULL, a REAL NOT NULL, lo REAL NOT NULL, hi REAL NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(s,t)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ops_day (s INTEGER NOT NULL, t INTEGER NOT NULL, a REAL NOT NULL, lo REAL NOT NULL, hi REAL NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(s,t)) WITHOUT ROWID;");
    }

    /**
     * Stores the current values and returns them with counters converted to rates.
     * @param array<string,array{label:string,value:mixed,unit?:string,kind?:string}> $metrics
     */
    public static function store(PDO $p, string $integrationId, array $metrics, int $now, bool $history = true): array
    {
        $q = $p->prepare('SELECT * FROM ops_series WHERE integration_id=?');
        $q->execute([$integrationId]);
        $known = array_column($q->fetchAll(), null, 'key');
        $out = [];
        $p->exec('BEGIN IMMEDIATE');
        try {
            foreach (array_slice($metrics, 0, 200, true) as $key => $m) {
                if (!isset($m['value']) || !is_numeric($m['value']) || !is_finite((float)$m['value'])) continue;
                $key = mb_substr((string)$key, 0, 160);
                $raw = (float)$m['value'];
                $kind = (string)($m['kind'] ?? 'gauge');
                $unit = (string)($m['unit'] ?? '');
                $old = $known[$key] ?? null;
                $value = $raw;
                if ($old && (int)$old['last_at'] >= $now) {
                    // This reading is already stored.
                    if ($old['last_value'] !== null) $out[$key] = self::entry((int)$old['id'], $m, (float)$old['last_value'], $unit, $kind);
                    continue;
                }
                if ($kind === 'counter') {
                    // Counters start again at 0 after a restart: skip that interval instead of showing a spike.
                    $seconds = $old ? $now - (int)$old['last_at'] : 0;
                    $value = $old && $old['last_raw'] !== null && $seconds > 0 && $seconds < 7500 && $raw >= (float)$old['last_raw'] ? ($raw - (float)$old['last_raw']) / $seconds * (float)($m['factor'] ?? 1) : null;
                }
                if (!$old) {
                    $p->prepare('INSERT INTO ops_series(integration_id,key,label,unit,kind,last_raw,last_value,last_at) VALUES(?,?,?,?,?,?,?,?)')->execute([$integrationId, $key, $m['label'], $unit, $kind, $raw, $value, $now]);
                    $id = (int)$p->lastInsertId();
                } else {
                    $id = (int)$old['id'];
                    $p->prepare('UPDATE ops_series SET label=?,unit=?,kind=?,last_raw=?,last_value=?,last_at=? WHERE id=?')->execute([$m['label'], $unit, $kind, $raw, $value, $now, $id]);
                }
                if ($value === null) continue;
                $value = round($value, 3);
                if ($history) $p->prepare('INSERT OR REPLACE INTO ops_raw VALUES(?,?,?)')->execute([$id, intdiv($now, 60) * 60, $value]);
                $out[$key] = self::entry($id, $m, $value, $unit, $kind);
            }
            $p->exec('COMMIT');
        } catch (\Throwable $e) { $p->exec('ROLLBACK'); throw $e; }
        return $out;
    }

    private static function entry(int $id, array $m, float $value, string $unit, string $kind): array
    {
        return ['id' => $id, 'label' => (string)$m['label'], 'value' => $value, 'unit' => $unit, 'kind' => $kind] + (isset($m['main']) ? ['main' => (bool)$m['main']] : []);
    }

    public static function average(PDO $p, string $integrationId, string $key, int $seconds, int $now): ?float
    {
        $q = $p->prepare('SELECT AVG(r.v) a,COUNT(*) n FROM ops_raw r JOIN ops_series s ON s.id=r.s WHERE s.integration_id=? AND s.key=? AND r.t>?');
        $q->execute([$integrationId, $key, $now - $seconds]);
        $row = $q->fetch();
        return $row && (int)$row['n'] >= 2 ? round((float)$row['a'], 1) : null;
    }

    /** Condenses finished periods and removes what is too old or does not fit. */
    public static function maintain(PDO $p, int $now, int $limitMb): array
    {
        $last = (int)OpsStore::meta($p, 'rolled_at', '0');
        $from = intdiv(max($last - 1800, $now - self::RAW), 900) * 900;
        $to = intdiv($now, 900) * 900;
        $p->prepare('INSERT OR REPLACE INTO ops_quarter SELECT s,(t/900)*900 q,AVG(v),MIN(v),MAX(v),COUNT(*) FROM ops_raw WHERE t>=? AND t<? GROUP BY s,q')->execute([$from, $to]);
        $dayFrom = intdiv(max($last, $now - self::QUARTER), 86400) * 86400 - 86400;
        $dayTo = intdiv($now, 86400) * 86400;
        $p->prepare('INSERT OR REPLACE INTO ops_day SELECT s,(t/86400)*86400 d,SUM(a*n)/SUM(n),MIN(lo),MAX(hi),SUM(n) FROM ops_quarter WHERE t>=? AND t<? GROUP BY s,d')->execute([$dayFrom, $dayTo]);
        foreach (['ops_raw' => self::RAW, 'ops_quarter' => self::QUARTER, 'ops_day' => self::DAY] as $table => $age) $p->prepare("DELETE FROM $table WHERE t<?")->execute([$now - $age]);
        // Series of removed services or entities disappear once their last value has expired.
        $p->prepare('DELETE FROM ops_series WHERE last_at<? AND NOT EXISTS(SELECT 1 FROM ops_day d WHERE d.s=ops_series.id) AND NOT EXISTS(SELECT 1 FROM ops_quarter q WHERE q.s=ops_series.id)')->execute([$now - self::RAW]);
        foreach (array_keys(self::ROW_BYTES) as $table) $p->exec("DELETE FROM $table WHERE s NOT IN (SELECT id FROM ops_series)");

        $size = self::size($p);
        $limit = $limitMb * 1048576;
        for ($i = 0; $i < 60 && $size['bytes'] > $limit; $i++) {
            // The largest table loses its oldest tenth.
            $table = array_search(max($size['tables']), $size['tables'], true);
            $range = $p->query("SELECT MIN(t) a,MAX(t) b FROM $table")->fetch();
            $p->prepare("DELETE FROM $table WHERE t<=?")->execute([(int)$range['a'] + (int)ceil(((int)$range['b'] - (int)$range['a']) / 10)]);
            $size = self::size($p);
        }
        OpsStore::setMeta($p, 'rolled_at', (string)$now);
        OpsStore::setMeta($p, 'history_bytes', (string)$size['bytes']);
        return $size;
    }

    /** @return array{bytes:int,tables:array<string,int>} */
    public static function size(PDO $p): array
    {
        $tables = [];
        foreach (self::ROW_BYTES as $table => $bytes) $tables[$table] = (int)$p->query("SELECT COUNT(*) FROM $table")->fetchColumn() * $bytes;
        return ['bytes' => array_sum($tables), 'tables' => $tables];
    }

    public static function clear(PDO $p): void
    {
        foreach (array_keys(self::ROW_BYTES) as $table) $p->exec("DELETE FROM $table");
        $p->exec('DELETE FROM ops_series');
        OpsStore::setMeta($p, 'history_bytes', '0');
        try { $p->exec('VACUUM'); } catch (\Throwable) { /* the space is reused anyway */ }
    }

    /** @return list<array{0:int,1:float,2:float,3:float}> time, mean, min, max */
    public static function points(PDO $p, int $series, int $from, int $to, int $limit = 300): array
    {
        $now = time();
        $span = $to - $from;
        if ($from >= $now - self::RAW && $span <= self::RAW) { $sql = 'SELECT t,v a,v lo,v hi FROM ops_raw'; $step = 60; }
        elseif ($from >= $now - self::QUARTER - 3600) { $sql = 'SELECT t,a,lo,hi FROM ops_quarter'; $step = 900; }
        else { $sql = 'SELECT t,a,lo,hi FROM ops_day'; $step = 86400; }
        $bucket = max($step, (int)ceil($span / $limit / $step) * $step);
        $q = $p->prepare("SELECT (t/$bucket)*$bucket b,AVG(a) a,MIN(lo) lo,MAX(hi) hi FROM ($sql WHERE s=? AND t>=? AND t<=?) GROUP BY b ORDER BY b");
        $q->execute([$series, $from, $to]);
        return array_map(static fn($r): array => [(int)$r['b'], round((float)$r['a'], 3), round((float)$r['lo'], 3), round((float)$r['hi'], 3)], $q->fetchAll());
    }

    /** Days until a percentage reaches 100, if it grows steadily enough to say so. */
    public static function forecast(PDO $p, int $series, int $now): ?array
    {
        $q = $p->prepare('SELECT (t/86400)*86400 d,AVG(a) a FROM ops_quarter WHERE s=? AND t>? GROUP BY d ORDER BY d');
        $q->execute([$series, $now - 14 * 86400]);
        $rows = $q->fetchAll();
        $n = count($rows);
        if ($n < 4) return null;
        $t0 = (int)$rows[0]['d'];
        $sx = $sy = $sxx = $sxy = $syy = 0.0;
        foreach ($rows as $r) { $x = ((int)$r['d'] - $t0) / 86400; $y = (float)$r['a']; $sx += $x; $sy += $y; $sxx += $x * $x; $sxy += $x * $y; $syy += $y * $y; }
        $dx = $n * $sxx - $sx * $sx;
        $dy = $n * $syy - $sy * $sy;
        if ($dx <= 0 || $dy <= 0) return null;
        $slope = ($n * $sxy - $sx * $sy) / $dx;
        $r2 = ($n * $sxy - $sx * $sy) ** 2 / ($dx * $dy);
        if ($slope < 0.05 || $r2 < 0.7) return null;
        $current = (float)end($rows)['a'];
        return ['days' => max(0, (int)floor((100 - $current) / $slope)), 'per_day' => round($slope, 2), 'current' => round($current, 1)];
    }

    /** Compares the last quarter of an hour with the usual range of this very value. */
    public static function anomaly(PDO $p, int $series, string $unit, int $now): ?array
    {
        $q = $p->prepare('SELECT COUNT(*) n,MIN(t) first,AVG(a) mean,AVG(a*a) sq,MAX(hi) top FROM ops_quarter WHERE s=? AND t>? AND t<?');
        $q->execute([$series, $now - 14 * 86400, $now - 3600]);
        $base = $q->fetch();
        if (!$base || (int)$base['n'] < 200 || $now - (int)$base['first'] < 3 * 86400) return null;
        $q = $p->prepare('SELECT AVG(v) a,COUNT(*) n FROM ops_raw WHERE s=? AND t>?');
        $q->execute([$series, $now - 900]);
        $recent = $q->fetch();
        if (!$recent || (int)$recent['n'] < 5) return null;
        $value = (float)$recent['a'];
        $mean = (float)$base['mean'];
        $deviation = sqrt(max(0.0, (float)$base['sq'] - $mean * $mean));
        $distance = match ($unit) { '%' => 15.0, 'ms' => max(20.0, $mean), '°C' => 8.0, default => INF };
        if ($value - $mean < $distance || $value <= $mean + 4 * $deviation || $value <= (float)$base['top']) return null;
        return ['value' => round($value, 1), 'usual' => round($mean, 1)];
    }
}
