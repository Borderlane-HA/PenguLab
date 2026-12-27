<?php
declare(strict_types=1);

namespace PenguLab;

function icon(string $name): string
{
    $paths = [
        'dashboard' => '<path d="M4 4h6v6H4zM14 4h6v10h-6zM4 14h6v6H4zM14 18h6v2h-6z"/>',
        'apps' => '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
        'plug' => '<path d="M9 3v6m6-6v6M7 9h10v3a5 5 0 0 1-5 5v4m-5-9h10"/>',
        'store' => '<path d="M4 9l2-5h12l2 5M5 10v10h14V10M9 20v-6h6v6"/>',
        'settings' => '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21h-4v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H3v-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6V3h4v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.1v4H21a1.7 1.7 0 0 0-1.6 1z"/>',
        'search' => '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
        'network' => '<rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="15" width="7" height="5" rx="1"/><rect x="3" y="15" width="7" height="5" rx="1"/><path d="M6.5 9v3h11v3M6.5 12v3"/>',
        'back' => '<path d="m15 18-6-6 6-6"/>',
        'menu' => '<path d="M4 7h16M4 12h16M4 17h16"/>',
        'collapse' => '<path d="m14 7-5 5 5 5"/>',
        'theme' => '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.9-.9 1.9-1.9 0-1.2-.9-1.5-.9-2.6 0-1 .8-1.6 1.8-1.6H17a4 4 0 0 0 4-4C21 6.3 17 3 12 3z"/><path d="M7.5 12h.01M9.5 7.8h.01M14.5 7.8h.01"/>',
        'logout' => '<path d="M10 17l5-5-5-5M15 12H3M14 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"/>',
    ];
    $path = $paths[$name] ?? $paths['apps'];
    return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' . $path . '</svg>';
}

/** Dictionary and translator, inline and first in <head> so that nothing is painted untranslated. */
function i18nHead(string $language, string $assetVersion): string
{
    $language = $language === 'en' ? 'en' : 'de';
    $dict = json_decode((string)@file_get_contents(dirname(__DIR__) . '/lang/' . $language . '.json'), true);
    $json = json_encode(['lang' => $language, 'dict' => is_array($dict) ? $dict : new \stdClass()], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP);
    return '<script>window.PENGULAB_I18N=' . $json . ';</script><script src="assets/js/i18n.js?v=' . htmlspecialchars($assetVersion) . '"></script>';
}

function fontButton(): string
{
    return '<button class="topbar-font" id="fontButton" type="button" title="Schriftgröße" aria-label="Schriftgröße" aria-expanded="false"><small>A</small>A</button>';
}

function themeButton(): string
{
    return '<button class="topbar-font topbar-theme" id="themeButton" type="button" title="Theme" aria-label="Theme wählen" aria-expanded="false">' . icon('theme') . '</button>';
}

/** Installable app: manifest, icons and the colour of the phone's status bar. */
function appHead(string $assetVersion): string
{
    $v = htmlspecialchars($assetVersion);
    return '<link rel="manifest" href="manifest.webmanifest?v=' . $v . '"><link rel="apple-touch-icon" href="assets/img/app-180.png?v=' . $v . '">'
        . '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="PenguLab"><meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="theme-color" content="#0a0d16">';
}

function renderSidebar(AddonManager $addons, string $active = 'dashboard', ?Auth $auth = null, string $version = 'dev'): void
{
    $ops = $addons->enabled('penguops');
    $ipm = $addons->enabled('ipmanager') && (!$auth || $auth->canIpManager());
    $admin = !$auth || $auth->isAdmin();
    $hasIntegrations = !$auth || $auth->isAdmin() || count($auth->user()['permissions']['integrations'] ?? []) > 0;
    $version = trim($version) !== '' ? trim($version) : 'dev';
    ?>
    <aside class="sidebar" id="sidebar">
      <div class="brand-row"><a class="brand" href="./#dashboard" aria-label="PenguLab">
        <img class="brand-logo-img" src="assets/img/pengulab-logo.png?v=<?= rawurlencode($version) ?>" alt="" aria-hidden="true">
        <span class="brand-name">PenguLab</span>
      </a><button class="sidebar-collapse-btn" data-sidebar-collapse type="button" title="Seitenleiste ausblenden" aria-label="Seitenleiste ausblenden"><?= icon('collapse') ?></button></div>
      <nav class="primary-nav">
        <a class="nav-item <?= $active==='dashboard'?'active':'' ?>" href="./#dashboard"><?= icon('dashboard') ?><span>Dashboard</span></a>
        <a class="nav-item <?= $active==='apps'?'active':'' ?>" href="./#apps"><?= icon('apps') ?><span>Apps</span></a>
        <?php if ($hasIntegrations): ?><a class="nav-item <?= $active==='integrations'?'active':'' ?>" href="./#integrations"><?= icon('plug') ?><span>Integrationen</span></a><?php endif; ?>
        <?php if ($admin): ?><a class="nav-item <?= $active==='hub'?'active':'' ?>" href="./#hub"><?= icon('store') ?><span>PenguHub</span></a><?php endif; ?>
      </nav>
      <?php if ($ipm || $ops): ?>
      <div class="nav-section-label">ADD-ONS</div>
      <nav class="primary-nav addon-nav">
        <?php if ($ops): ?><a class="nav-item <?= $active==='penguops'?'active':'' ?>" href="./?addon=penguops"><?= icon('dashboard') ?><span>PenguOps</span></a><?php endif; ?>
        <?php if ($ipm): ?><a class="nav-item <?= $active==='ipmanager'?'active':'' ?>" href="./?addon=ipmanager"><?= icon('network') ?><span>IP Manager</span></a><?php endif; ?>
      </nav>
      <?php endif; ?>
      <div class="sidebar-spacer"></div>
      <nav class="primary-nav sidebar-bottom">
        <a class="nav-item <?= $active==='settings'?'active':'' ?>" href="./#settings"><?= icon('settings') ?><span>Einstellungen</span></a>
      </nav>
      <div class="sidebar-version">PenguLab <b><?= htmlspecialchars($version) ?></b></div>
    </aside>
    <?php
}
