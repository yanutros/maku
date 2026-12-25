<script lang="ts">
  import { reducedMotion } from "../lib/motion";
  import { onDestroy, onMount } from "svelte";
  import { episodeTitle, errorText, formatDuration, type Item } from "../lib/api";
  import { go, toast } from "../lib/nav.svelte";
  import { play } from "../lib/player.svelte";
  import Icon from "./Icon.svelte";
  import TitleLogo from "./TitleLogo.svelte";
  import { t } from "../lib/i18n";

  /**
   * Bandeau qui fait défiler jusqu'à 5 éléments, 5 s chacun (pause au survol).
   * `bleed` : pleine largeur sous l'en-tête (accueil) ; sinon carte arrondie dans la page.
   */
  let {
    items,
    eyebrow = null,
    bleed = false,
  }: { items: Item[]; eyebrow?: ((item: Item) => string | null) | null; bleed?: boolean } = $props();

  const SLIDE_MS = 5000;

  let slide = $state(0);
  let hovering = $state(false);
  /** Incrémenté à chaque relance, pour repartir de zéro la jauge de progression. */
  let cycle = $state(0);
  let timer: ReturnType<typeof setInterval> | undefined;

  const slides = $derived(items.slice(0, 5));
  const featured = $derived(slides[slide] ?? slides[0] ?? null);
  const remaining = $derived(
    featured?.durationMs && featured.viewOffsetMs ? featured.durationMs - featured.viewOffsetMs : null,
  );

  // Relance le compte à rebours à chaque changement manuel ; pause au survol.
  function restart() {
    cycle++;
    clearInterval(timer);
    timer = setInterval(() => {
      // Animations réduites : le bandeau ne change plus tout seul.
      if (hovering || reducedMotion() || slides.length < 2) return;
      entry = -16;
      slide = (slide + 1) % slides.length;
    }, SLIDE_MS);
  }

  function show(i: number) {
    entry = -16;
    slide = i;
    restart();
  }

  /** Balayage au doigt en cours : d'où il part, et de combien le texte a suivi. */
  let from: { id: number; x: number; y: number } | null = null;
  let drag = $state(0);
  /** Côté d'où entre le texte : la droite pour le suivant balayé, sinon la gauche. */
  let entry = $state(-16);

  function touchDown(e: PointerEvent) {
    if (e.pointerType !== "touch" || !e.isPrimary || slides.length < 2) return;
    from = { id: e.pointerId, x: e.clientX, y: e.clientY };
    clearInterval(timer);
  }

  function touchMove(e: PointerEvent) {
    if (from?.id !== e.pointerId) return;
    const dx = e.clientX - from.x;
    if (drag || (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - from.y))) drag = dx;
  }

  // Lâché assez loin : la diapositive suivante (vers la gauche) ou la précédente, en boucle. Un défilement de la page
  // annule le geste (`touch-action: pan-y`) et ne change rien.
  function touchUp(e: PointerEvent) {
    if (from?.id !== e.pointerId) return;
    const dx = e.type === "pointerup" ? drag : 0;
    from = null;
    drag = 0;
    if (Math.abs(dx) > 40) {
      entry = dx < 0 ? 40 : -40;
      slide = (slide + (dx < 0 ? 1 : slides.length - 1)) % slides.length;
    }
    restart();
  }

  // Un épisode ou un film se lit directement ; une série ou une saison ouvre sa fiche.
  function start() {
    if (!featured) return;
    if (featured.playable) play(featured.ratingKey).catch((e) => toast(errorText(e), true));
    else go({ name: "item", ratingKey: featured.ratingKey });
  }

  onMount(restart);
  onDestroy(() => clearInterval(timer));
</script>

{#if featured}
  <section
    class="hero"
    class:bleed
    aria-label={t("hero.featured")}
    onpointerdown={touchDown}
    onpointermove={touchMove}
    onpointerup={touchUp}
    onpointercancel={touchUp}
    onmouseenter={() => (hovering = true)}
    onmouseleave={() => {
      hovering = false;
      restart();
    }}
  >
    {#each slides as s, i (s.ratingKey)}
      <div
        class="slide-bg"
        class:visible={i === slide}
        style:background-image={s.backdrop ? `url("${s.backdrop}")` : undefined}
      ></div>
    {/each}
    <div class="shade"></div>
    {#key featured.ratingKey}
      <div class="hero-body" style:--entry="{entry}px" style:translate={drag ? `${drag * 0.6}px` : null} style:opacity={drag ? Math.max(0.3, 1 - Math.abs(drag) / 300) : null}>
        {#if eyebrow?.(featured)}<div class="eyebrow">{eyebrow(featured)}</div>{/if}
        <h1><TitleLogo logo={featured.logo} guid={featured.logoGuid} title={featured.showTitle ?? featured.title} /></h1>
        <div class="meta">
          {#if featured.kind === "episode"}
            <span>
              {episodeTitle(featured.title)
                ? t("hero.episodeLine", { season: featured.parentIndex ?? "", episode: featured.index ?? "", title: episodeTitle(featured.title) ?? "" })
                : t("item.seasonEpisode", { season: featured.parentIndex ?? "", episode: featured.index ?? "" })}
            </span>
          {:else if featured.year}
            <span>{featured.year}</span>
          {/if}
          {#if featured.genres.length}<span>{featured.genres.slice(0, 3).join(" · ")}</span>{/if}
          {#if featured.rating}<span class="rating"><Icon name="star" size={14} filled /> {featured.rating.toFixed(1)}</span>{/if}
          {#if remaining}<span>{t("common.c1.remaining", { time: formatDuration(remaining) })}</span>{/if}
        </div>
        {#if featured.summary}<p class="summary">{featured.summary}</p>{/if}
        <div class="actions">
          <button class="btn primary" onclick={start}>
            <Icon name="play" size={18} filled />
            {featured.viewOffsetMs ? t("common.c1.resume") : featured.playable ? t("common.c1.play") : t("hero.view")}
          </button>
          <!-- Un seul bouton avec du texte : la fiche est une icône ronde à côté, son nom en infobulle. -->
          <button class="btn round" onclick={() => go({ name: "item", ratingKey: featured!.ratingKey })} title={t("common.c1.moreInfo")} aria-label={t("common.c1.moreInfo")}>
            <Icon name="info" size={20} />
          </button>
        </div>
      </div>
    {/key}
    {#if slides.length > 1}
      <div class="dots">
        {#each slides as s, i (s.ratingKey)}
          <button class:active={i === slide} onclick={() => show(i)} aria-label={t("hero.showSlide", { title: s.showTitle ?? s.title })}>
            {#if i === slide}
              {#key cycle + slide * 1000}
                <span class="fill" class:paused={hovering} style:animation-duration="{SLIDE_MS}ms"></span>
              {/key}
            {/if}
          </button>
        {/each}
      </div>
    {/if}
  </section>
{/if}

<style>
  .hero {
    position: relative;
    /* Balayé de côté, il change de titre ; de haut en bas, la page défile. */
    touch-action: pan-y;
    height: min(52vh, 460px);
    overflow: hidden;
    border-radius: var(--radius-lg);
    box-shadow: 0 20px 50px #0008;
  }

  .hero.bleed {
    height: min(62vh, 560px);
    margin-top: calc(-1 * var(--page-top));
    border-radius: 0;
    box-shadow: none;
  }

  /* Les fonds sont empilés et se fondent l'un dans l'autre. */
  .slide-bg {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center 20%;
    opacity: 0;
    transform: scale(1.04);
    transition:
      opacity 0.9s ease,
      transform 6s ease-out;
  }

  .slide-bg.visible {
    opacity: 1;
    transform: scale(1);
  }

  .shade {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(90deg, color-mix(in srgb, var(--bg) 95%, transparent) 0%, color-mix(in srgb, var(--bg) 75%, transparent) 32%, color-mix(in srgb, var(--bg) 19%, transparent) 65%, transparent 100%),
      linear-gradient(0deg, color-mix(in srgb, var(--bg) 82%, transparent) 0%, transparent 50%);
  }

  .bleed .shade {
    background:
      linear-gradient(90deg, var(--bg) 0%, color-mix(in srgb, var(--bg) 85%, transparent) 30%, color-mix(in srgb, var(--bg) 25%, transparent) 65%, transparent 100%),
      linear-gradient(0deg, var(--bg) 0%, transparent 45%);
  }

  .hero-body {
    position: absolute;
    left: 40px;
    bottom: 36px;
    max-width: 560px;
    animation: slide-in 0.6s var(--ease);
  }

  @keyframes slide-in {
    from {
      opacity: 0;
      transform: translateX(var(--entry));
    }
  }

  .eyebrow {
    color: var(--accent);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  h1 {
    margin: 6px 0 8px;
    font-size: 40px;
    line-height: 1.05;
    text-shadow: 0 2px 16px #0008;
  }

  .bleed h1 {
    font-size: 44px;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    color: #fffc;
    font-weight: 500;
  }

  .rating {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--accent);
  }

  .summary {
    display: -webkit-box;
    margin: 12px 0 0;
    overflow: hidden;
    color: #ffffffc0;
    line-height: 1.6;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
  }

  .actions {
    display: flex;
    gap: 10px;
    margin-top: 22px;
  }

  .actions .btn {
    height: 44px;
    padding: 0 22px;
  }

  .actions .btn.round {
    width: 44px;
    padding: 0;
  }

  .dots {
    position: absolute;
    right: 32px;
    bottom: 36px;
    display: flex;
    gap: 8px;
  }

  .dots button {
    position: relative;
    width: 28px;
    height: 4px;
    padding: 0;
    overflow: hidden;
    border: none;
    border-radius: 2px;
    background: #ffffff40;
    transition: width 0.3s var(--ease);
  }

  .dots button.active {
    width: 48px;
  }

  .dots button:hover {
    background: #ffffff70;
  }

  /* Progression jusqu'à l'élément suivant. */
  .fill {
    position: absolute;
    inset: 0;
    background: var(--accent);
    transform-origin: left;
    animation: fill linear forwards;
  }

  /* Animations réduites : le bandeau ne tourne plus, sa jauge ne se remplit pas. */
  @media (prefers-reduced-motion: reduce) {
    .fill {
      animation-name: none;
    }
  }

  .fill.paused {
    animation-play-state: paused;
  }

  @keyframes fill {
    from {
      transform: scaleX(0);
    }
  }

  /* ---------- Téléphone : bandeau à la largeur de l'écran, sous l'en-tête ---------- */

  /* Un petit écran garde la place pour les rangées : bandeau bas, sans résumé (il est sur la fiche), les points sur
     la ligne des boutons. */
  :global(html.phone) .hero {
    height: clamp(250px, 36vh, 320px);
  }

  /* Accueil : la même place dans la page, plus celle de l'en-tête, posé sur l'image assombrie en haut. */
  :global(html.phone) .hero.bleed {
    height: calc(clamp(250px, 36vh, 320px) + var(--phone-header));
    margin-top: 0;
  }

  :global(html.phone) .hero.bleed .shade {
    background:
      linear-gradient(180deg, color-mix(in srgb, var(--bg) 70%, transparent), transparent calc(var(--phone-header) + 40px)),
      linear-gradient(90deg, var(--bg) 0%, color-mix(in srgb, var(--bg) 85%, transparent) 30%, color-mix(in srgb, var(--bg) 25%, transparent) 65%, transparent 100%),
      linear-gradient(0deg, var(--bg) 0%, transparent 45%);
  }

  :global(html.phone) .hero-body {
    right: 16px;
    bottom: 14px;
    left: 16px;
    max-width: none;
  }

  :global(html.phone) h1 {
    font-size: 28px;
  }

  :global(html.phone) .summary {
    display: none;
  }

  :global(html.phone) .actions {
    margin-top: 14px;
  }

  :global(html.phone) .dots {
    right: 16px;
    bottom: 34px;
    gap: 4px;
  }

  :global(html.phone) .dots button {
    width: 10px;
  }

  :global(html.phone) .dots button.active {
    width: 20px;
  }

  /* Petit écran : des points plus serrés, pour rester à l'écart des boutons même avec une police large. */
  @media (max-width: 379px) {
    :global(html.phone) .dots {
      gap: 3px;
    }

    :global(html.phone) .dots button {
      width: 7px;
    }

    :global(html.phone) .dots button.active {
      width: 16px;
    }
  }

  /* Logo du titre dans le bandeau. */
  h1 {
    --logo-h: 130px;
    --logo-w: min(440px, 90%);
  }

  /* ---------- Tablette : le même bandeau bas, sans résumé, sous l'en-tête transparent ---------- */

  :global(html.mobile:not(.phone, .tv)) .hero {
    height: clamp(300px, 42vh, 380px);
  }

  :global(html.mobile:not(.phone, .tv)) .hero-body {
    bottom: 24px;
  }

  :global(html.mobile:not(.phone, .tv)) h1 {
    --logo-h: 84px;
    font-size: 34px;
  }

  :global(html.mobile:not(.phone, .tv)) .summary {
    display: none;
  }

  :global(html.mobile:not(.phone, .tv)) .actions {
    margin-top: 16px;
  }

  /* Au milieu de la ligne des boutons. */
  :global(html.mobile:not(.phone, .tv)) .dots {
    bottom: 44px;
  }

  :global(html.phone) h1 {
    --logo-h: 72px;
  }
</style>
