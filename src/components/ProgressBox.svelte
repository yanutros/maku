<script lang="ts">
  // Avancement d'un titre demandé, sur sa fiche : pourcentage, temps restant, taille reçue, et le détail par épisode.
  import { bytes } from "../lib/seerrAdmin.svelte";
  import { device } from "../lib/device";
  import { locale, t } from "../lib/i18n";
  import { leftLabel, percent, progressLabel, readyLabel, type Progress } from "../lib/progress.svelte";
  import Icon from "./Icon.svelte";
  import ProgressBar from "./ProgressBar.svelte";

  let { progress: p }: { progress: Progress } = $props();

  const MAX = 8;
  const title = $derived(
    p.state !== "downloading"
      ? t(`requestProgress.${p.state}`)
      : p.episodes.length
        ? t("requestProgress.episodes", { count: p.episodes.length, percent: percent(p.percent) })
        : t("requestProgress.title", { percent: percent(p.percent) }),
  );
  const when = $derived([readyLabel(p.leftMs), leftLabel(p.leftMs)].filter(Boolean).join(" · "));
</script>

<section class="box">
  <div class="line">
    <strong><Icon name="download" size={17} /> {title}</strong>
    {#if when}<span class="muted">{when}</span>{/if}
  </div>
  <ProgressBar progress={p} />
  {#if p.total}<div class="muted small">{t("requestProgress.size", { done: bytes(p.done, locale), total: bytes(p.total, locale) })}</div>{/if}
  <!-- Téléviseur : le total suffit, la liste ne se parcourrait pas à la télécommande. -->
  {#if p.episodes.length > 1 && !device.tv}
    <ul>
      {#each p.episodes.slice(0, MAX) as e (`${e.season}-${e.episode}`)}
        <li><span>{t("posterCard.episodeCode", { season: e.season, episode: e.episode })}</span><span class="muted">{[progressLabel(e), leftLabel(e.leftMs)].filter(Boolean).join(" · ")}</span></li>
      {/each}
    </ul>
    {#if p.episodes.length > MAX}<div class="muted small">{t("requestProgress.more", { count: p.episodes.length - MAX })}</div>{/if}
  {/if}
</section>

<style>
  .box {
    display: grid;
    gap: 10px;
    margin-top: 24px;
    padding: 14px 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: color-mix(in srgb, var(--bg-elev) 80%, transparent);
  }

  .line,
  li {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 14px;
  }

  strong {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .small,
  li {
    font-size: 13px;
  }

  ul {
    display: grid;
    gap: 6px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
</style>
