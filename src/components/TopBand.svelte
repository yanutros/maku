<script lang="ts">
  import type { TopTitle } from "../lib/api";
  import { t } from "../lib/i18n";

  // Un classement du tableau de bord (films, séries ou artistes) : le premier en vedette sur son image de fond, les
  // suivants en affiches, leur rang en grand derrière. Les barres comparent chaque titre au premier.
  let { label, color, titles, round = false, canOpen, onopen, onplays }: {
    label: string;
    color: string;
    titles: TopTitle[];
    round?: boolean;
    canOpen: boolean;
    onopen: (title: TopTitle) => void;
    onplays: (title: TopTitle) => void;
  } = $props();

  const first = $derived(titles[0]);
  /** Le fond vient de l'affiche, floutée, quand le titre n'a pas d'image de fond. */
  const scene = $derived(first?.backdrop ?? first?.poster ?? null);

  /** Le nombre et son mot, séparés pour écrire le nombre en grand (« 83 », « lectures »). */
  function count(n: number) {
    const [before, after] = t("dashboard.plays", { count: n }).split(String(n));
    return { before, after };
  }

  // L'entrée se joue quand le bandeau arrive à l'écran, pas au chargement de la page.
  let seen = $state(false);
  function watch(node: HTMLElement) {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      seen = true;
      observer.disconnect();
    }, { threshold: 0.2 });
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }
</script>

{#snippet rank(r: TopTitle, i: number)}
  <div class="rank" class:champion={i === 0} style:--i={i}>
    <div class="visual">
      <span class="number" aria-hidden="true">{i + 1}</span>
      <button class="open" disabled={!canOpen} onclick={() => onopen(r)} aria-label={r.title} title={r.title}>
        {#if r.poster}<img src={r.poster} alt="" loading="lazy" />{:else}<span class="initial">{r.title.slice(0, 1)}</span>{/if}
      </button>
    </div>
    <div class="text">
      <span class="title" title={r.title}>{r.title}</span>
      <button class="plays" title={t("dashboard.seePlays")} onclick={() => onplays(r)}>{count(r.plays).before}<b>{r.plays}</b>{count(r.plays).after}</button>
      {#if i > 0}<span class="bar" aria-hidden="true"><i style:width="{first.plays ? Math.min(100, (r.plays / first.plays) * 100) : 0}%"></i></span>{/if}
      <span class="users">{t("dashboard.users", { count: r.users })}</span>
    </div>
  </div>
{/snippet}

<section class="band" class:round class:seen class:empty={!first} style:--kind={color} use:watch>
  {#if scene}<div class="scene" class:blurred={!first.backdrop}><img src={scene} alt="" loading="lazy" /></div>{/if}
  <h4>{label}</h4>
  {#if first}
    <div class="ranks">
      {@render rank(first, 0)}
      {#if titles.length > 1}
        <div class="others">
          {#each titles.slice(1) as r, i (r.ratingKey)}{@render rank(r, i + 1)}{/each}
        </div>
      {/if}
    </div>
  {:else}
    <p>{t("dashboard.noData")}</p>
  {/if}
</section>

<style>
  .band {
    container-type: inline-size;
    position: relative;
    isolation: isolate;
    overflow: hidden;
    padding: 20px 24px 22px;
    border: 1px solid var(--border);
    border-radius: 18px;
    background: radial-gradient(120% 140% at 100% 100%, color-mix(in srgb, var(--kind) 16%, transparent), transparent 60%), var(--bg-sidebar);
  }

  h4 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 0 14px;
    color: #fff;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    text-shadow: 0 1px 6px #000a;
  }

  h4::before {
    content: "";
    width: 22px;
    height: 4px;
    border-radius: 2px;
    background: var(--kind);
  }

  p {
    margin: 0;
    color: var(--text-dim);
    font-size: 13px;
  }

  /* L'image de fond du premier, nette à gauche, fondue sous les affiches. */
  .scene {
    position: absolute;
    inset: 0 30% 0 0;
    z-index: -1;
    mask-image: linear-gradient(90deg, #000 35%, transparent);
  }

  .scene img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 25%;
    transform: scale(1.12);
    transition: transform 2.4s var(--ease);
  }

  .seen .scene img {
    transform: none;
  }

  .scene.blurred img {
    filter: blur(28px) saturate(1.4);
    transform: scale(1.25);
  }

  .scene::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(0deg, #000000d9, #00000073 55%, #0000008c);
  }

  .ranks {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-items: end;
    gap: 28px;
  }

  .others {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 14px;
  }

  .rank {
    min-width: 0;
    opacity: 0;
    transform: translateY(26px);
    transition:
      opacity 0.5s var(--ease) calc(var(--i) * 70ms),
      transform 0.6s var(--ease) calc(var(--i) * 70ms);
  }

  .seen .rank {
    opacity: 1;
    transform: none;
  }

  .visual {
    position: relative;
    display: flex;
    justify-content: flex-end;
  }

  /* Le rang, en contour, en partie caché par l'affiche. */
  .number {
    position: absolute;
    left: -4px;
    bottom: -0.1em;
    color: var(--bg-sidebar);
    font-size: clamp(90px, 12cqi, 150px);
    font-weight: 900;
    line-height: 1;
    letter-spacing: -0.06em;
    -webkit-text-stroke: 3px color-mix(in srgb, var(--kind) 75%, #fff);
    paint-order: stroke fill;
    user-select: none;
  }

  .open {
    position: relative;
    display: grid;
    place-items: center;
    width: 66%;
    aspect-ratio: 2 / 3;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: 10px;
    background: var(--bg-hover);
    box-shadow: 0 10px 26px #0009;
    transition:
      transform 0.25s var(--ease),
      box-shadow 0.25s var(--ease);
  }

  .round .open {
    aspect-ratio: 1;
    border-radius: 50%;
  }

  .open img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .open:disabled {
    cursor: default;
    opacity: 1;
  }

  .open:not(:disabled):hover,
  .open:focus-visible {
    transform: translateY(-6px) scale(1.04);
    box-shadow:
      0 0 0 2px var(--kind),
      0 18px 36px #000c;
  }

  .initial {
    color: var(--text-dim);
    font-size: 34px;
    font-weight: 800;
    text-transform: uppercase;
  }

  .text {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    min-width: 0;
    margin-top: 12px;
  }

  .title {
    max-width: 100%;
    overflow: hidden;
    color: #fff;
    font-size: 14px;
    font-weight: 650;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .plays {
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-dim);
    font-size: 13px;
    white-space: nowrap;
  }

  .plays b {
    color: var(--accent);
    font-size: 24px;
    font-weight: 800;
    line-height: 1.15;
    font-variant-numeric: tabular-nums;
  }

  .plays:hover,
  .plays:focus-visible {
    color: #fff;
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  .bar {
    width: 100%;
    height: 5px;
    margin: 2px 0;
    overflow: hidden;
    border-radius: 3px;
    background: #ffffff1f;
  }

  .bar i {
    display: block;
    height: 100%;
    border-radius: 3px;
    background: var(--kind);
    transform: scaleX(0);
    transform-origin: left;
    transition: transform 0.9s var(--ease) calc(250ms + var(--i) * 70ms);
  }

  .seen .bar i {
    transform: none;
  }

  .users {
    color: var(--text-dim);
    font-size: 12px;
  }

  /* ---------- Le premier ---------- */
  .champion {
    display: flex;
    align-items: flex-end;
    gap: 22px;
  }

  .champion .visual {
    flex: 0 0 clamp(170px, 19cqi, 250px);
  }

  .champion .number {
    color: var(--accent);
    font-size: clamp(150px, 20cqi, 250px);
    -webkit-text-stroke: 0;
    text-shadow: 0 6px 30px #000a;
  }

  .champion .open {
    width: 76%;
    border-radius: 12px;
  }

  .round .champion .open {
    border-radius: 50%;
  }

  .champion .text {
    flex: 1;
    gap: 4px;
    margin: 0 0 4px;
    text-shadow: 0 1px 10px #000c;
  }

  .champion .title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    font-size: clamp(22px, 2.3cqi, 32px);
    font-weight: 800;
    line-height: 1.12;
    text-wrap: balance;
    white-space: normal;
  }

  .champion .plays {
    color: #fff;
    font-size: 16px;
    font-weight: 600;
  }

  .champion .plays b {
    margin-right: 2px;
    font-size: clamp(52px, 6cqi, 84px);
    font-weight: 900;
    line-height: 1;
    letter-spacing: -0.03em;
  }

  .champion .users {
    color: #ffffffd0;
    font-size: 14px;
  }

  /* ---------- Plus étroit : le premier au-dessus, les suivants dessous ---------- */
  @container (max-width: 900px) {
    .scene {
      inset: 0 0 45%;
      mask-image: linear-gradient(180deg, #000 50%, transparent);
    }

    .ranks {
      grid-template-columns: minmax(0, 1fr);
    }

    .champion .visual {
      flex-basis: 230px;
    }

    .champion .number {
      font-size: 200px;
    }
  }

  /* Téléphone : les suivants défilent de côté. */
  @container (max-width: 600px) {
    .others {
      grid-template-columns: none;
      grid-auto-flow: column;
      grid-auto-columns: 132px;
      margin: 0 -24px;
      padding: 10px 24px 4px;
      overflow-x: auto;
      scroll-snap-type: x proximity;
      scroll-padding-left: 24px;
      scrollbar-width: none;
    }

    .others .rank {
      scroll-snap-align: start;
    }

    .champion {
      gap: 14px;
    }

    .champion .visual {
      flex-basis: 150px;
    }

    .champion .number {
      font-size: 150px;
    }
  }
</style>
