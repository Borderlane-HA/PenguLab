<?php
declare(strict_types=1);

namespace PenguLab;

use PDO;

/**
 * Checks whether the apps on the dashboard answer. It only asks for the start
 * page, without any credentials. Runs in the background worker, independent of PenguOps.
 */
final class AppMonitor
{
    private const INTERVAL = 60;
    private const RETRY = 15;
    /** Older results say nothing about the present. */
    public const FRESH = 300;

    public static function run(array $ctx): int
    {
        $p = $ctx['db']->pdo();
        $now = time();
        $p->exec('DELETE FROM app_status WHERE app_id NOT IN (SELECT id FROM apps WHERE monitor=1)');
        $q = $p->prepare('SELECT a.id,a.url,s.ok,s.fails,s.since,s.checked_at FROM apps a LEFT JOIN app_status s ON s.app_id=a.id WHERE a.monitor=1 AND (s.checked_at IS NULL OR s.checked_at<=? OR (s.fails=1 AND s.checked_at<=?)) LIMIT 200');
        $q->execute([$now - self::INTERVAL, $now - self::RETRY]);
        $rows = $q->fetchAll();
        if (!$rows) return 0;
        $results = self::probe(array_column($rows, 'url', 'id'));
        $save = $p->prepare('INSERT INTO app_status(app_id,ok,fails,since,ms,error,checked_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(app_id) DO UPDATE SET ok=excluded.ok,fails=excluded.fails,since=excluded.since,ms=excluded.ms,error=excluded.error,checked_at=excluded.checked_at');
        foreach ($rows as $row) {
            [$ok, $ms, $error] = $results[$row['id']] ?? [false, null, 'keine Antwort'];
            $fails = $ok ? 0 : (int)$row['fails'] + 1;
            // A single failure is no outage: the second check decides.
            $state = $ok ? 1 : ($fails >= 2 ? 0 : ($row['ok'] === null ? null : (int)$row['ok']));
            $since = $row['ok'] !== null && $state === (int)$row['ok'] ? (int)$row['since'] : $now;
            $save->execute([$row['id'], $state, $fails, $since, $ms, $ok ? '' : $error, $now]);
        }
        return count($rows);
    }

    /** @param array<string,string> $urls @return array<string,array{0:bool,1:?int,2:string}> */
    private static function probe(array $urls): array
    {
        $out = [];
        foreach (array_chunk($urls, 25, true) as $chunk) {
            $multi = curl_multi_init();
            $handles = [];
            foreach ($chunk as $id => $url) {
                $ch = curl_init();
                curl_setopt_array($ch, [
                    CURLOPT_URL => $url, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
                    CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 8, CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                    // Reachability only: nothing secret is sent, and many homelab certificates are self-signed.
                    CURLOPT_SSL_VERIFYPEER => false, CURLOPT_SSL_VERIFYHOST => 0,
                    CURLOPT_USERAGENT => 'PenguLab status check', CURLOPT_HTTPHEADER => ['Accept: text/html,*/*;q=0.5'],
                    // The status line is enough, the page itself is not needed.
                    CURLOPT_WRITEFUNCTION => static fn($c, string $data): int => 0,
                ]);
                curl_multi_add_handle($multi, $ch);
                $handles[$id] = $ch;
            }
            $codes = [];
            do {
                $status = curl_multi_exec($multi, $running);
                while ($info = curl_multi_info_read($multi)) $codes[spl_object_id($info['handle'])] = $info['result'];
                if ($running) curl_multi_select($multi, 0.5);
            } while ($running && $status === CURLM_OK);
            foreach ($handles as $id => $ch) {
                $http = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
                $code = $codes[spl_object_id($ch)] ?? 0;
                $ms = (int)round(curl_getinfo($ch, CURLINFO_STARTTRANSFER_TIME) * 1000);
                // Login pages and refused requests are answers, too. Only the service itself failing is an error.
                $out[$id] = $http >= 500 ? [false, $ms, "HTTP $http"] : ($http > 0 ? [true, $ms, ''] : [false, null, match ($code) {
                    CURLE_COULDNT_RESOLVE_HOST => 'Name nicht gefunden', CURLE_COULDNT_CONNECT => 'keine Verbindung', CURLE_OPERATION_TIMEDOUT => 'Zeitüberschreitung', default => 'keine Antwort',
                }]);
                curl_multi_remove_handle($multi, $ch);
            }
            curl_multi_close($multi);
        }
        return $out;
    }

    /** @return array<string,array{ok:?bool,since:int,ms:?int,error:string,checked_at:int}> */
    public static function status(PDO $p): array
    {
        $out = [];
        foreach ($p->query('SELECT * FROM app_status')->fetchAll() as $s) {
            $fresh = (int)$s['checked_at'] > time() - self::FRESH;
            $out[$s['app_id']] = ['ok' => $fresh && $s['ok'] !== null ? (bool)$s['ok'] : null, 'since' => (int)$s['since'], 'ms' => $s['ms'] === null ? null : (int)$s['ms'], 'error' => (string)$s['error'], 'checked_at' => (int)$s['checked_at']];
        }
        return $out;
    }

    /** All apps as one service for PenguOps. */
    public static function summary(PDO $p): array
    {
        $status = self::status($p);
        $apps = [];
        foreach ($p->query('SELECT id,name,url FROM apps WHERE monitor=1 ORDER BY name')->fetchAll() as $a) $apps[] = $a + ($status[$a['id']] ?? ['ok' => null, 'since' => 0, 'ms' => null, 'error' => '', 'checked_at' => 0]);
        return ['apps' => $apps];
    }

    public static function active(PDO $p): bool
    {
        return (int)$p->query('SELECT COUNT(*) FROM apps WHERE monitor=1')->fetchColumn() > 0;
    }
}
