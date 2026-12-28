<!-- Réglages des sous-titres, dans le lecteur : synchronisation automatique (Plex), couleur, position, taille et décalage.
     Chaque choix se voit aussitôt sur l'image. Ce que la piste ne permet pas est grisé, avec la raison. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "./Icon.svelte";
  import { errorText } from "../lib/api";
  import { device } from "../lib/device";
  import { locale, t } from "../lib/i18n";
  import { toast } from "../lib/nav.svelte";
  import { player, setSubtitleSize, setSubtitleSync, shiftSubtitles, subtitleShift } from "../lib/player.svelte";
  import {
    OFFSET_MAX,
    OFFSET_STEP,
    SUBTITLE_COLORS,
    SUBTITLE_POSITIONS,
    SUBTITLE_SIZES,
    canSync,
    setSubtitleColor,
    setSubtitlePosition,
    subStyle,
    subtitleAbility,
    subtitleStream,
  } from "../lib/player/subtitles.svelte";

  let { onback }: { onback: () => void } = $props();

  const can = $derived(subtitleAbility());
  const syncable = $derived(canSync(subtitleStream()));
  const offset = $derived(subtitleShift());
  const seconds = $derived(`${offset > 0 ? "+" : offset < 0 ? "−" : ""}${(Math.abs(offset) / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`);
  const sizeAt = $derived(SUBTITLE_SIZES.findIndex((s) => s === subStyle.size));

  let syncing = $state(false);
  async function toggleSync() {
    if (syncing || !syncable) return;
    syncing = true;
    try {
      await setSubtitleSync(!subStyle.sync);
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      syncing = false;
    }
  }

  const resize = (by: number) => setSubtitleSize(SUBTITLE_SIZES[sizeAt + by])?.catch((e) => toast(errorText(e), true));

  // Décalage : le doigt ou la souris maintenus, il défile. (Au clavier et à la télécommande, la touche se répète déjà.)
  let hold: ReturnType<typeof setTimeout> | undefined;
  let held = false;
  function press(dir: -1 | 1) {
    held = false;
    const again = () => {
      held = true;
      shiftSubtitles(subtitleShift() + dir * OFFSET_STEP);
      hold = setTimeout(again, 90);
    };
    hold = setTimeout(again, 450);
  }
  const release = () => clearTimeout(hold);
  onDestroy(release);

  function step(dir: -1 | 1) {
    release();
    // Le relâchement d'un appui maintenu n'ajoute pas un pas de plus.
    if (held) held = false;
    else shiftSubtitles(subtitleShift() + dir * OFFSET_STEP);
  }
</script>

<div class="style" class:tv={device.tv}>
  {#if device.tv}
    <div class="head">{t("subtitleStyle.title")}</div>
  {:else}
    <button class="back" onclick={onback} aria-label="{t("common.c1.back")} · {t("subtitleStyle.title")}"><Icon name="chevronLeft" size={16} /> {t("subtitleStyle.title")}</button>
  {/if}

  {#if player.subSearch?.tracks && !player.offline}
    <!-- `aria-disabled` plutôt que `disabled` : la sélection de la télécommande ne se perd pas pendant l'attente. -->
    <button class="line sync" role="switch" aria-checked={subStyle.sync && syncable} aria-disabled={syncing || !syncable} aria-busy={syncing} onclick={toggleSync}>
      <span class="text">
        <span>{t("subtitleStyle.sync")}</span>
        <span class="hint">{syncing ? t("subtitleStyle.syncing") : syncable ? t("subtitleStyle.syncHint") : t("subtitleStyle.syncUnavailable")}</span>
      </span>
      <span class="knob" class:on={subStyle.sync && syncable}></span>
    </button>
  {/if}

  <div class="line" class:off={!can.color}>
    <span>{t("subtitleStyle.color")}</span>
    <div class="colors" role="radiogroup" aria-label={t("subtitleStyle.color")}>
      {#each SUBTITLE_COLORS as color, i (color)}
        <button class="color" role="radio" aria-checked={subStyle.color === color} disabled={!can.color} style:--c={color} aria-label={t(`subtitleStyle.colors.${i}`)} title={t(`subtitleStyle.colors.${i}`)} onclick={() => setSubtitleColor(color)}></button>
      {/each}
    </div>
  </div>

  <div class="line" class:off={!can.position}>
    <span>{t("subtitleStyle.position")}</span>
    <div class="choices" role="radiogroup" aria-label={t("subtitleStyle.position")}>
      {#each SUBTITLE_POSITIONS as p (p)}
        <button role="radio" aria-checked={subStyle.position === p} disabled={!can.position} onclick={() => setSubtitlePosition(p)}>{t(`subtitleStyle.${p}`)}</button>
      {/each}
    </div>
  </div>

  <div class="line" class:off={!can.size}>
    <span>{t("subtitleStyle.size")}</span>
    <div class="stepper">
      <button aria-disabled={!can.size || sizeAt === 0} aria-label={t("subtitleStyle.smaller")} title={t("subtitleStyle.smaller")} onclick={() => can.size && sizeAt > 0 && resize(-1)}>−</button>
      <output>{t(`subtitleStyle.sizes.${sizeAt}`)}</output>
      <button aria-disabled={!can.size || sizeAt === SUBTITLE_SIZES.length - 1} aria-label={t("subtitleStyle.larger")} title={t("subtitleStyle.larger")} onclick={() => can.size && sizeAt < SUBTITLE_SIZES.length - 1 && resize(1)}>+</button>
    </div>
  </div>

  <div class="line" class:off={!can.offset}>
    <span>{t("subtitleStyle.offset")}</span>
    <div class="stepper">
      <button aria-disabled={!can.offset || offset <= -OFFSET_MAX} aria-label={t("subtitleStyle.earlier")} title={t("subtitleStyle.earlier")} onpointerdown={() => can.offset && press(-1)} onpointerup={release} onpointerleave={release} onpointercancel={release} onclick={() => can.offset && step(-1)}>−</button>
      <button class="value" aria-disabled={!offset} aria-label="{t("subtitleStyle.reset")} · {seconds}" title={offset ? t("subtitleStyle.reset") : undefined} onclick={() => shiftSubtitles(0)}>{seconds}</button>
      <button aria-disabled={!can.offset || offset >= OFFSET_MAX} aria-label={t("subtitleStyle.later")} title={t("subtitleStyle.later")} onpointerdown={() => can.offset && press(1)} onpointerup={release} onpointerleave={release} onpointercancel={release} onclick={() => can.offset && step(1)}>+</button>
    </div>
  </div>

  {#if can.note}<p class="note">{t(`subtitleStyle.notes.${can.note}`)}</p>{/if}
</div>

<style>
  .style {
    display: grid;
    gap: 2px;
    width: 372px;
    max-width: 100%;
    color: #fffd;
  }

  .style.tv {
    width: auto;
    gap: 8px;
    font-size: 18px;
  }

  button {
    border: none;
    background: none;
    color: inherit;
    font: inherit;
  }

  .head {
    padding: 6px 10px 14px;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #fff9;
  }

  .back {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
    padding: 9px 10px;
    border-radius: 999px;
    font-weight: 600;
  }

  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 46px;
    padding: 4px 4px 4px 12px;
    text-align: left;
  }

  .tv .line {
    flex-wrap: wrap;
    min-height: 56px;
  }

  .off > span {
    opacity: 0.45;
  }

  .sync {
    padding-right: 12px;
    border-radius: 999px;
  }

  .text {
    display: grid;
    gap: 1px;
  }

  .hint {
    font-size: 12px;
    color: #ffffff8c;
  }

  .tv .hint {
    font-size: 14px;
  }

  .sync[aria-disabled="true"]:not([aria-busy="true"]) {
    opacity: 0.45;
  }

  .knob {
    position: relative;
    flex: none;
    width: 42px;
    height: 24px;
    border-radius: 999px;
    background: #ffffff33;
    transition: background 0.15s;
  }

  .knob::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #fff;
    transition: translate 0.15s;
  }

  .knob.on {
    background: var(--accent);
  }

  .knob.on::after {
    translate: 18px 0;
  }

  .colors {
    display: flex;
    gap: 6px;
  }

  .color {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 3px solid transparent;
    border-radius: 50%;
    background: var(--c) padding-box;
  }

  .tv .color {
    width: 40px;
    height: 40px;
  }

  .color[aria-checked="true"] {
    border-color: #16181c;
    box-shadow: 0 0 0 2px var(--accent);
  }

  .choices,
  .stepper {
    display: flex;
    align-items: center;
    padding: 3px;
    border-radius: 999px;
    background: #ffffff14;
  }

  .choices button {
    padding: 6px 13px;
    border-radius: 999px;
  }

  .choices button[aria-checked="true"] {
    background: #ffffff2e;
    color: #fff;
  }

  .stepper {
    justify-content: space-between;
    width: 196px;
  }

  .tv .stepper {
    width: 250px;
  }

  .stepper button:not(.value) {
    flex: none;
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 50%;
    font-size: 20px;
    line-height: 1;
    /* Un appui maintenu ne sélectionne rien et ne fait pas défiler. */
    touch-action: none;
  }

  .tv .stepper button:not(.value) {
    width: 42px;
    height: 42px;
  }

  .stepper output,
  .stepper .value {
    flex: 1;
    padding: 6px 4px;
    border-radius: 999px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .off button:disabled,
  .stepper button:not(.value)[aria-disabled="true"],
  .off output,
  .off .value {
    opacity: 0.4;
  }

  button:not(:disabled, [aria-disabled="true"], .color):hover {
    background: #ffffff1f;
  }

  .color:not(:disabled):hover {
    scale: 1.12;
  }

  :global(html.tv) .style button:focus {
    outline: none;
    background: #fff;
    color: #111;
  }

  :global(html.tv) .style .color:focus {
    border-color: #101215;
    background: var(--c) padding-box;
    box-shadow: 0 0 0 4px #fff;
  }

  :global(html.tv) .style .sync:focus .hint {
    color: #1119;
  }

  :global(html.tv) .style .sync:focus .knob:not(.on) {
    background: #1115;
  }

  .note {
    margin: 4px 0 6px;
    padding: 0 12px;
    font-size: 13px;
    line-height: 1.35;
    color: #fffa;
  }

  .tv .note {
    font-size: 15px;
  }
</style>
