<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$ctx = require dirname(__DIR__) . '/bootstrap.php';
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
// No user is signed in here; the worker sees all services.
unset($ctx['auth']);
$kind = in_array('--ai', $argv, true) ? 'ai' : 'collector';
// One process per kind, otherwise services would be queried twice and paid AI calls repeated.
$lock = fopen($ctx['dataDir'] . '/penguops-' . $kind . '.lock', 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) exit;
$once = in_array('--once', $argv, true);
$ready = false;
$reported = '';
do {
    try {
        if ($kind === 'collector') PenguLab\AppMonitor::run($ctx);
        if ($ctx['addons']->enabled('penguops')) {
            $pdo = $ctx['db']->pdo();
            if (!$ready) {
                PenguLab\OpsStore::ensure($pdo);
                if ($kind === 'ai') PenguLab\OpsChat::recover($pdo);
                $ready = true;
            }
            if ($kind === 'ai') while (PenguLab\OpsChat::work($ctx)) if ($once) break;
            if ($kind === 'collector') {
                PenguLab\OpsCollector::run($ctx, $once);
                PenguLab\OpsNotify::run($ctx);
            }
        }
        $reported = '';
    } catch (Throwable $e) {
        // The same problem every few seconds would only fill the log.
        $text = 'PenguOps worker: ' . get_class($e) . ': ' . $e->getMessage() . ' (' . basename($e->getFile()) . ':' . $e->getLine() . ")\n";
        if ($text !== $reported) fwrite(STDERR, $text);
        $reported = $text;
    }
    if (!$once) $kind === 'ai' ? usleep(1000000) : sleep(5);
} while (!$once);
