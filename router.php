<?php
declare(strict_types=1);
/**
 * Front controller for PHP's built-in server (Docker image and LXC installer).
 *
 * The built-in server would otherwise hand out every file below the document
 * root - including data/pengulab.sqlite and data/secret.key. Only the entries
 * listed here are reachable; everything else is answered with 404.
 */
if (PHP_SAPI !== 'cli-server') { http_response_code(404); exit; }

header_remove('X-Powered-By');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');

$path = rawurldecode((string)(parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/'));

$scripts = ['/' => 'index.php', '/index.php' => 'index.php', '/api.php' => 'api.php'];
if (isset($scripts[$path])) {
    ini_set('zlib.output_compression', '1');
    require __DIR__ . '/' . $scripts[$path];
    return true;
}

$types = [
    'html' => 'text/html; charset=utf-8', 'css' => 'text/css; charset=utf-8', 'js' => 'text/javascript; charset=utf-8', 'svg' => 'image/svg+xml',
    'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'webp' => 'image/webp',
    'gif' => 'image/gif', 'ico' => 'image/x-icon', 'woff2' => 'font/woff2',
    'webmanifest' => 'application/manifest+json; charset=utf-8',
];
$file = null;
if (in_array($path, ['/favicon.png', '/manifest.webmanifest', '/sw.js', '/offline.html'], true) || preg_match('~^/(?:assets|addons/[a-z0-9][a-z0-9_-]*/assets)/[A-Za-z0-9_./-]+$~', $path) === 1) {
    $real = realpath(__DIR__ . $path);
    // realpath() resolves "..": the result must still be the very file that was asked for.
    if ($real !== false && $real === __DIR__ . $path && is_file($real)) $file = $real;
} elseif (preg_match('~^/data/(addons/[a-z0-9][a-z0-9_-]*/assets/[A-Za-z0-9_./-]+)$~', $path, $m) === 1) {
    // Uploaded packages live in the data directory; only their assets folder is public.
    $data = realpath(getenv('PENGULAB_DATA_DIR') ?: __DIR__ . '/data');
    $real = $data !== false ? realpath($data . '/' . $m[1]) : false;
    if ($real !== false && $real === $data . '/' . $m[1] && is_file($real)) $file = $real;
}
$type = $file ? ($types[strtolower(pathinfo($file, PATHINFO_EXTENSION))] ?? null) : null;
if (!$file || !$type) {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Not found';
    return true;
}

$etag = '"' . dechex((int)filemtime($file)) . '-' . dechex((int)filesize($file)) . '"';
header('Content-Type: ' . $type);
header('ETag: ' . $etag);
// Versioned URLs (?v=2.12.0) never change; everything else is revalidated.
header('Cache-Control: ' . (isset($_GET['v']) ? 'public, max-age=31536000, immutable' : 'no-cache'));
if (trim((string)($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === $etag) { http_response_code(304); return true; }
if (preg_match('~^(text/|image/svg)~', $type) === 1) ini_set('zlib.output_compression', '1');
else header('Content-Length: ' . filesize($file));
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') readfile($file);
return true;
