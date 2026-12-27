<?php
declare(strict_types=1);

namespace PenguLab;

use RuntimeException;

/**
 * Appearance of an account. The palettes themselves live in assets/js/theme.js;
 * the server only stores the choice, the own colours and the background picture.
 */
final class Themes
{
    private const MAX_IMAGE = 6_291_456;
    private const TYPES = [IMAGETYPE_JPEG => ['jpg', 'image/jpeg'], IMAGETYPE_PNG => ['png', 'image/png'], IMAGETYPE_WEBP => ['webp', 'image/webp']];

    /** What a page needs to show itself in the right colours from the first paint. */
    public static function look(Database $db, ?Auth $auth = null): array
    {
        $shared = $db->setting('look', []);
        $shared = is_array($shared) ? $shared : [];
        $own = $auth?->user() ? $auth->preference('look', null) : null;
        $look = is_array($own) ? $own : $shared;
        return self::clean($look + ['theme' => (string)$db->setting('theme', 'system')]) + ['own' => is_array($own)];
    }

    /** Everything is checked again when read, so a hand-edited value cannot break the page. */
    public static function clean(array $in): array
    {
        $number = static fn(mixed $v, int $min, int $max, int $default): int => is_numeric($v) ? max($min, min($max, (int)round((float)$v))) : $default;
        $color = static fn(mixed $v, string $default): string => is_string($v) && preg_match('/^#[0-9a-f]{6}$/i', $v) ? strtolower($v) : $default;
        $c = is_array($in['custom'] ?? null) ? $in['custom'] : [];
        $b = is_array($in['background'] ?? null) ? $in['background'] : [];
        return [
            'theme' => is_string($in['theme'] ?? null) && preg_match('/^[a-z0-9-]{1,30}$/', $in['theme']) ? $in['theme'] : 'system',
            'effects' => (bool)($in['effects'] ?? true),
            'custom' => [
                'primary' => $color($c['primary'] ?? null, '#8a82ff'), 'bg' => $color($c['bg'] ?? null, '#0e1118'),
                'surface' => $color($c['surface'] ?? null, '#171c26'), 'text' => $color($c['text'] ?? null, '#edf0f7'),
                'radius' => $number($c['radius'] ?? null, 0, 30, 22),
                'font' => in_array($c['font'] ?? '', ['standard', 'mono', 'serif', 'rund'], true) ? $c['font'] : 'standard',
                'effect' => in_array($c['effect'] ?? '', ['', 'scanlines', 'grid', 'stars', 'rain', 'horizon'], true) ? (string)($c['effect'] ?? '') : '',
            ],
            'background' => [
                'file' => is_string($b['file'] ?? null) && preg_match('/^[a-z0-9-]{1,80}\.(jpg|png|webp)$/', $b['file']) ? $b['file'] : '',
                'brightness' => $number($b['brightness'] ?? null, 10, 150, 70), 'blur' => $number($b['blur'] ?? null, 0, 40, 6),
                'cards' => $number($b['cards'] ?? null, 30, 100, 82),
                'fit' => in_array($b['fit'] ?? '', ['cover', 'contain', 'tile'], true) ? $b['fit'] : 'cover',
            ],
        ];
    }

    public static function save(Database $db, Auth $auth, array $in): array
    {
        $old = self::look($db, $auth);
        unset($old['own']);
        $new = self::clean(array_replace($old, array_intersect_key($in, $old)));
        // A picture can only be changed by uploading or removing one.
        $new['background']['file'] = $old['background']['file'];
        $auth->setPreference('look', $new);
        return $new + ['own' => true];
    }

    // ---- Background picture --------------------------------------------------------------

    private static function dir(string $dataDir): string
    {
        $dir = $dataDir . '/backgrounds';
        if (!is_dir($dir) && !@mkdir($dir, 0770, true) && !is_dir($dir)) throw new RuntimeException('Der Ordner für Hintergrundbilder lässt sich nicht anlegen.');
        return $dir;
    }

    public static function upload(Database $db, Auth $auth, string $dataDir, string $tmp): array
    {
        if (!is_file($tmp) || filesize($tmp) > self::MAX_IMAGE) throw new RuntimeException('Das Bild ist zu groß (höchstens 6 MB).');
        $info = @getimagesize($tmp);
        $type = self::TYPES[$info[2] ?? 0] ?? null;
        if (!$type || $info[0] < 1 || $info[1] < 1 || $info[0] * $info[1] > 40_000_000) throw new RuntimeException('Bitte ein Bild als JPG, PNG oder WebP wählen.');
        $look = self::look($db, $auth);
        unset($look['own']);
        $before = $look['background']['file'];
        $look['background']['file'] = self::owner($auth) . bin2hex(random_bytes(6)) . '.' . $type[0];
        if (!@copy($tmp, self::dir($dataDir) . '/' . $look['background']['file'])) throw new RuntimeException('Das Bild konnte nicht gespeichert werden.');
        $auth->setPreference('look', $look);
        self::drop($auth, $dataDir, $before);
        return $look + ['own' => true];
    }

    public static function removeBackground(Database $db, Auth $auth, string $dataDir): array
    {
        $look = self::look($db, $auth);
        unset($look['own']);
        $before = $look['background']['file'];
        $look['background']['file'] = '';
        $auth->setPreference('look', $look);
        self::drop($auth, $dataDir, $before);
        return $look + ['own' => true];
    }

    private static function owner(Auth $auth): string
    {
        return substr(hash('sha256', (string)$auth->user()['id']), 0, 16) . '-';
    }

    public static function forget(string $dataDir, string $userId): void
    {
        foreach (glob($dataDir . '/backgrounds/' . substr(hash('sha256', $userId), 0, 16) . '-*') ?: [] as $file) @unlink($file);
    }

    /** Only the user's own picture; the shared one belongs to everybody. */
    private static function drop(Auth $auth, string $dataDir, string $file): void
    {
        if ($file !== '' && str_starts_with($file, self::owner($auth))) @unlink($dataDir . '/backgrounds/' . $file);
    }

    /** The administrator's look becomes the one for everybody without an own choice. */
    public static function share(Database $db, Auth $auth, string $dataDir): void
    {
        $look = self::look($db, $auth);
        unset($look['own']);
        $old = (string)($db->setting('look', [])['background']['file'] ?? '');
        $file = $look['background']['file'];
        if ($file !== '' && !str_starts_with($file, 'shared-')) {
            $copy = 'shared-' . bin2hex(random_bytes(6)) . '.' . pathinfo($file, PATHINFO_EXTENSION);
            if (@copy($dataDir . '/backgrounds/' . $file, $dataDir . '/backgrounds/' . $copy)) $look['background']['file'] = $copy;
            else $look['background']['file'] = '';
        }
        $db->setSetting('look', $look);
        $db->setSetting('theme', $look['theme']);
        if ($old !== '' && $old !== $look['background']['file'] && str_starts_with($old, 'shared-')) @unlink($dataDir . '/backgrounds/' . $old);
    }

    /** Sends the picture that belongs to the signed-in user, never one named by the request. */
    public static function send(Database $db, Auth $auth, string $dataDir): never
    {
        $file = self::look($db, $auth)['background']['file'];
        $path = $dataDir . '/backgrounds/' . $file;
        if ($file === '' || !is_file($path)) { http_response_code(404); exit; }
        ini_set('zlib.output_compression', '0');
        header('Content-Type: ' . ['jpg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp'][pathinfo($file, PATHINFO_EXTENSION)]);
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: private, max-age=31536000, immutable');
        header('Content-Length: ' . filesize($path));
        readfile($path);
        exit;
    }

    public static function head(array $look, string $assetVersion): string
    {
        $json = json_encode($look, JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP);
        return '<script>window.PENGULAB_LOOK=' . $json . ';</script><script src="assets/js/theme.js?v=' . htmlspecialchars($assetVersion) . '"></script>';
    }
}
