<script lang="ts">
  // Choix de la qualité d'un téléchargement vidéo (bouton Télécharger d'une fiche, menu « ⋮ » d'un épisode) :
  // le fichier d'origine, ou une version convertie par le serveur, plus légère.
  import { t } from "../lib/i18n";
  import type { Quality } from "../lib/offline.svelte";

  let { onpick }: { onpick: (quality: Quality) => void } = $props();
</script>

<p class="hint">{t("offline.qualityHint")}</p>
<button role="menuitem" class="quality" onclick={() => onpick("original")}><strong>{t("offline.original")}</strong><span>{t("offline.originalHint")}</span></button>
<button role="menuitem" class="quality" onclick={() => onpick("1080")}><strong>1080p</strong><span>{t("offline.convertedHint", { size: "≈ 3,5 Go / h" })}</span></button>
<button role="menuitem" class="quality" onclick={() => onpick("720")}><strong>720p</strong><span>{t("offline.convertedHint", { size: "≈ 1,8 Go / h" })}</span></button>

<style>
  .hint {
    margin: 4px 12px 6px;
    color: var(--text-dim);
    font-size: 12px;
  }

  .quality {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: 10px 12px;
    border: none;
    border-radius: 10px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
  }

  .quality:hover,
  .quality:focus-visible {
    background: #ffffff10;
  }

  .quality span {
    color: var(--text-dim);
    font-size: 12px;
  }
</style>
