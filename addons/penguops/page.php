<?php
declare(strict_types=1);
$opsAdmin = $penguLab['auth']->isAdmin();
$opsVersion = rawurlencode((string)$penguLab['version']);
?>
<link rel="stylesheet" href="addons/penguops/assets/ops.css?v=<?= $opsVersion ?>">
<div id="penguOps" class="ops">
  <header class="ops-head">
    <div class="ops-head-main">
      <div class="eyebrow">PenguOps</div>
      <h1 id="opsHeadline" class="unknown" aria-live="polite">Lade Messwerte …</h1>
      <p id="opsSub" class="ops-muted"></p>
    </div>
  </header>
  <div id="opsNotice" class="ops-notice" role="status" aria-live="polite" hidden></div>
  <?php if ($opsAdmin): ?>
  <form id="opsAsk" class="ops-ask">
    <label class="ops-sr" for="opsQuestion">Frage an dein Homelab</label>
    <textarea id="opsQuestion" rows="1" maxlength="4000" placeholder="Frag dein Homelab, zum Beispiel: Warum ist das Netzwerk so langsam?"></textarea>
    <button class="btn primary" type="submit">Fragen</button>
  </form>
  <div id="opsChips" class="ops-chips" aria-label="Vorschläge"></div>
  <?php endif; ?>
  <nav class="ops-tabs" role="tablist" aria-label="Bereiche von PenguOps">
    <button type="button" role="tab" data-tab="lage" aria-selected="true">Lage</button>
    <?php if ($opsAdmin): ?><button type="button" role="tab" data-tab="fragen" aria-selected="false">Fragen</button><?php endif; ?>
    <button type="button" role="tab" data-tab="verlauf" aria-selected="false">Verlauf</button>
    <?php if ($opsAdmin): ?><button type="button" role="tab" data-tab="dienste" aria-selected="false">Dienste</button>
    <button type="button" role="tab" data-tab="einstellungen" aria-selected="false">Einstellungen</button><?php endif; ?>
  </nav>
  <section data-panel="lage"></section>
  <?php if ($opsAdmin): ?><section data-panel="fragen" hidden></section><?php endif; ?>
  <section data-panel="verlauf" hidden></section>
  <?php if ($opsAdmin): ?><section data-panel="dienste" hidden></section>
  <section data-panel="einstellungen" hidden></section><?php endif; ?>
</div>
<dialog id="opsDialog" class="ops-dialog"></dialog>
<script>window.OPS_CONFIG=<?= json_encode(['csrf' => $penguLab['csrf'], 'admin' => $opsAdmin], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?>;</script>
<script defer src="addons/penguops/assets/ops.js?v=<?= $opsVersion ?>"></script>
