<script lang="ts" module>
  /** Onglet ouvert : retrouvé au retour d'une fiche ouverte depuis la rétrospective. */
  let lastTab: "month" | "year" = "month";
  let lastYear: number | null = null;
</script>

<script lang="ts">
  import YearStats from "../components/YearStats.svelte";
  import TrackSelect from "../components/TrackSelect.svelte";
  import { defaultYear, yearsSince } from "../lib/yearStats";
  import ErrorCard from "../components/ErrorCard.svelte";
  import ServiceSetup from "../components/ServiceSetup.svelte";
  import { reloadView } from "../lib/nav.svelte";
  import { onDestroy, untrack } from "svelte";
  import { api, errorText, formatLongDuration, tracearrLogin, type Session, type TracearrDashboard } from "../lib/api";
  import { genreLabel } from "../lib/genres";
  import { go, nav } from "../lib/nav.svelte";
  import { player } from "../lib/player.svelte";
  import { device } from "../lib/device";
  import { useAmbient } from "../lib/ambient.svelte";
  import Icon from "../components/Icon.svelte";
  import ScrollArrows from "../components/ScrollArrows.svelte";

  /** Rangée du Top 10, que ses flèches font défiler (ordinateur). */
  let topRow = $state<HTMLElement>();
  import { t, locale } from "../lib/i18n";

  let { session, onChange }: { session: Session; onChange: () => void } = $props();

  let data = $state<TracearrDashboard | null>(null);
  let error = $state<string | null>(null);
  let needsLogin = $state(false);
  let connecting = $state(false);
  let timer: ReturnType<typeof setInterval> | undefined;

  /** Les chiffres se rafraîchissent toutes les 15 s, tant que la session Tracearr est ouverte. */
  function watch() {
    clearInterval(timer);
    timer = setInterval(tick, 15000);
  }

  /** Une demande à la fois : un Tracearr lent ne voit pas les demandes s'empiler. */
  let loading = false;

  /** Rafraîchissement périodique : pas pendant une vidéo ni quand Maku n'est pas à l'écran, où personne ne le voit. */
  function tick() {
    if (document.hidden || (player.active && player.video)) return;
    load();
  }

  /** Session expirée : le rafraîchissement s'arrête jusqu'à la reconnexion, et l'application n'est prévenue qu'une
      fois (elle relit alors toute sa session : le refaire toutes les 15 s la rechargeait en boucle). */
  function expired() {
    clearInterval(timer);
    timer = undefined;
    if (needsLogin) return;
    needsLogin = true;
    onChange();
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      data = await api.tracearrDashboard();
      needsLogin = false;
      error = null;
    } catch (e) {
      const message = errorText(e);
      if (message.includes("SESSION_EXPIRED")) expired();
      else error = message;
    } finally {
      loading = false;
    }
  }

  async function connect() {
    connecting = true;
    error = null;
    try {
      await tracearrLogin();
      onChange();
      await load();
      if (!needsLogin) watch();
    } catch (e) {
      error = errorText(e);
    } finally {
      connecting = false;
    }
  }

  let tab = $state(lastTab);
  const years = $derived(yearsSince(data?.allTime.firstPlay?.startedAt));
  let picked = $state(lastYear);
  const year = $derived(picked !== null && years.includes(picked) ? picked : defaultYear(years));
  $effect(() => {
    lastTab = tab;
    lastYear = picked;
  });

  // Variation par rapport aux 30 jours précédents.
  function delta(current: number, previous: number): number | null {
    if (!previous) return null;
    return Math.round(((current - previous) / previous) * 100);
  }

  function longDate(iso: string): string {
    return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
  }

  // « il y a 1 an et 10 mois ».
  function since(iso: string): string {
    const months = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / (30.44 * 86_400_000)));
    const y = Math.floor(months / 12);
    const m = months % 12;
    const yPart = y ? t("stats.since.years", { count: y }) : "";
    const mPart = m ? t("stats.since.months", { count: m }) : "";
    const time = yPart && mPart ? t("stats.since.yearsAndMonths", { years: yPart, months: mPart }) : yPart || mPart;
    return time ? t("stats.since.ago", { time }) : t("stats.since.thisMonth");
  }

  const hours = (ms: number) => Math.round(ms / 3_600_000).toLocaleString(locale);

  const kpis = $derived(
    data
      ? [
          {
            icon: "clock" as const,
            label: t("stats.kpi.screenTime"),
            value: formatLongDuration(data.month.watchMs),
            hint: data.month.listenMs ? t("stats.kpi.musicPart", { time: formatLongDuration(data.month.listenMs) }) : null,
            delta: delta(data.month.watchMs, data.previous.watchMs),
          },
          {
            icon: "play" as const,
            label: t("stats.kpi.plays"),
            value: data.month.plays.toLocaleString(locale),
            hint: null,
            delta: delta(data.month.plays, data.previous.plays),
          },
          {
            icon: "film" as const,
            label: t("stats.kpi.titles"),
            value: data.month.titles.toLocaleString(locale),
            hint: null,
            delta: delta(data.month.titles, data.previous.titles),
          },
        ]
      : [],
  );

  // Fond d'ambiance : l'affiche du titre le plus regardé.
  const monthArt = $derived(data?.topTitles[0]?.poster ?? data?.bingeArt?.backdrop ?? null);
  // « Mon année » : l'image de l'artiste ou du titre de l'année, dès qu'elle est connue.
  let yearAmbient = $state<string | null>(null);
  const ambient = $derived((tab === "year" ? yearAmbient : null) ?? monthArt);
  // Téléviseur : la page glisse quand le menu se déplie ; le fond, lui, reste derrière toute la fenêtre.
  $effect(() => (device.tv ? useAmbient(ambient) : undefined));
  const genres = $derived(data?.allTime.topGenres?.slice(0, 5) ?? []);
  const maxGenre = $derived(Math.max(1, ...genres.map((g) => g.plays)));

  // Le tableau se charge dès que la session dit Tracearr connecté, même si elle n'arrive qu'après l'ouverture de la
  // page (connexion faite juste avant, depuis les Réglages) : sinon la page redemandait une connexion déjà faite.
  let started = false;
  $effect(() => {
    const ready = !!session.tracearrUrl && session.tracearrConnected;
    const hasUrl = !!session.tracearrUrl;
    untrack(() => {
      if (started) return;
      if (!ready) {
        needsLogin = hasUrl;
        return;
      }
      started = true;
      needsLogin = false;
      load();
      watch();
    });
  });

  onDestroy(() => clearInterval(timer));
</script>

{#if !session.tracearrUrl || needsLogin || (error && !data) || !data}
  <div class="page">
    {#if !session.tracearrUrl}
      <ServiceSetup service="tracearr" {session} {onChange} />
    {:else if needsLogin}
      <div class="empty">
        <p>{nav.serverKind === "jellyfin" ? t("stats.loginPromptJellyfin") : t("stats.loginPrompt")}</p>
        <button class="btn primary" disabled={connecting} onclick={connect}>
          {connecting ? (nav.serverKind === "jellyfin" ? t("stats.connecting") : t("stats.waitingBrowser")) : nav.serverKind === "jellyfin" ? t("stats.loginWithJellyfin") : t("stats.loginWithPlex")}
        </button>
        {#if error}<ErrorCard message={error} />{/if}
      </div>
    {:else if error}
      <ErrorCard page message={error} onretry={reloadView} />
    {:else}
      <div class="skeleton" style:height="320px"></div>
    {/if}
  </div>
{:else}
  <!-- Bandeau d'ambiance : affiche du titre le plus regardé, très floutée. Elle est fixée à la fenêtre,
       sur toute sa largeur : elle passe derrière le menu translucide, comme dans « En cours de lecture ». -->
  <div class="backdrop" aria-hidden="true">
    {#if ambient}<div class="ambient" style:background-image={`url("${ambient}")`}></div>{/if}
  </div>
  <!-- Téléphone et Windows (barre de la fenêtre) : l'en-tête laisse voir ce fond ; la page qui défile s'y éteint peu à peu au lieu d'être coupée net. -->
  {#if ambient && (device.phone || device.framed)}
    <div class="backdrop-fade-top" aria-hidden="true"><div class="ambient" style:background-image={`url("${ambient}")`}></div></div>
  {/if}
  <section class="hero">
    <div class="hero-body">
      <div class="head">
        <div class="greet">
          <h1>{t("stats.hero.hello", { name: data.username ?? "" })}</h1>
          <div class="eyebrow">{tab === "year" ? t("stats.year.eyebrow", { year }) : t("stats.hero.last30Days")}</div>
        </div>
        <div class="choices">
          {#if tab === "year" && years.length > 1}
            <div class="years"><TrackSelect panel value={year} label={t("stats.year.choose")} options={years.map((y) => ({ value: y, label: String(y) }))} onchange={(y) => (picked = Number(y))} /></div>
          {/if}
          <div class="seg" role="group" aria-label={t("stats.title")}>
            <button aria-pressed={tab === "month"} class:on={tab === "month"} onclick={() => (tab = "month")}>{t("stats.year.tabMonth")}</button>
            <button aria-pressed={tab === "year"} class:on={tab === "year"} onclick={() => (tab = "year")}>{t("stats.year.tabYear")}</button>
          </div>
        </div>
      </div>
      {#if tab === "month"}
      <div class="kpis">
        {#each kpis as k (k.label)}
          <div class="kpi">
            <div class="kpi-top">
              <span class="kpi-icon"><Icon name={k.icon} size={16} /></span>
              {#if k.delta !== null}
                <span class="pill" class:up={k.delta >= 0}>
                  {k.delta >= 0 ? "▲" : "▼"} {t("stats.kpi.percent", { value: Math.abs(k.delta) })}
                </span>
              {/if}
            </div>
            <div class="kpi-value">{k.value}</div>
            <div class="kpi-label">{k.label}{k.hint ? ` · ${k.hint}` : ""}</div>
          </div>
        {/each}
      </div>
      {/if}
    </div>
  </section>

  {#if tab === "year"}
    <YearStats {year} account={`${session.serverId}|${session.tracearrUrl}|${data.username}`} onexpired={expired} bind:ambient={yearAmbient} />
  {:else}
  <div class="page content">
    {#if data.topTitles.length}
      <h2 class="section">{t("stats.top.title")} <span class="muted">{t("stats.top.period")}</span><ScrollArrows target={topRow} /></h2>
      <div class="top" bind:this={topRow}>
        {#each data.topTitles as top (top.rank + top.title)}
          <button
            class="chart"
            data-key={`top-${top.rank}`}
            disabled={!top.ratingKey}
            onclick={() => top.ratingKey && go({ name: "item", ratingKey: top.ratingKey })}
          >
            <span class="rank">{top.rank}</span>
            <span class="chart-poster">{#if top.poster}<img src={top.poster} alt="" loading="lazy" />{/if}</span>
            <span class="chart-name">{top.title}</span>
            <span class="chart-sub">
              {top.episodes ? t("stats.top.episodes", { count: top.episodes }) : t("stats.top.plays", { count: top.plays })}
              · {formatLongDuration(top.watchMs)}
            </span>
          </button>
        {/each}
      </div>
    {/if}

    <h2 class="section">{t("stats.allTime.title")}</h2>
    <div class="bento">
      {#if data.allTime.totalWatchTimeMs}
        <div class="tile total">
          <div class="tile-label"><Icon name="clock" size={16} /> {t("stats.allTime.watchTime")}</div>
          <div class="huge">{formatLongDuration(data.allTime.totalWatchTimeMs)}</div>
          <div class="tile-foot">
            {t("stats.allTime.hours", { hours: hours(data.allTime.totalWatchTimeMs) })}
            {#if data.allTime.daysWatched}· {t("stats.allTime.spreadOver", { count: data.allTime.daysWatched })}{/if}
          </div>
        </div>
      {/if}

      {#if data.allTime.longestStreak}
        <div class="tile streak">
          <div class="tile-label"><span class="flame">🔥</span> {t("stats.allTime.longestStreak")}</div>
          <div class="big">{data.allTime.longestStreak} <small>{t("stats.allTime.daysInARow")}</small></div>
          <div class="tile-foot">
            {#if data.allTime.currentStreak}
              <span class="pill up">{t("stats.allTime.currentStreak", { count: data.allTime.currentStreak })}</span>
            {:else}
              {t("stats.allTime.noStreak")}
            {/if}
          </div>
        </div>
      {/if}

      {#if genres.length}
        <div class="tile genres">
          <div class="tile-label"><Icon name="stats" size={16} /> {t("stats.allTime.favoriteGenres")}</div>
          <div class="bars">
            {#each genres as g, i (g.genre)}
              <div class="bar-row">
                <div class="bar-head"><span>{genreLabel(g.genre)}</span><span class="dim">{g.plays}</span></div>
                <div class="bar-track"><div class="bar-fill" style:width="{(g.plays / maxGenre) * 100}%" style:--i={i}></div></div>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      {#if data.allTime.biggestBinge}
        <button
          class="tile art binge"
          data-key="binge"
          disabled={!data.bingeArt}
          onclick={() => data?.bingeArt && go({ name: "item", ratingKey: data.bingeArt.ratingKey })}
        >
          {#if data.bingeArt?.backdrop}<span class="art-bg" style:background-image={`url("${data.bingeArt.backdrop}")`}></span>{/if}
          <span class="art-shade"></span>
          <span class="art-body">
            <span class="tile-label">{t("stats.allTime.biggestBinge")}</span>
            <span class="big">{data.allTime.biggestBinge.episodes} <small>{t("stats.allTime.episodesInADay")}</small></span>
            <span class="art-title">{data.allTime.biggestBinge.showTitle}</span>
            <span class="tile-foot">{longDate(data.allTime.biggestBinge.day)}</span>
          </span>
        </button>
      {/if}

      {#if data.allTime.firstPlay}
        <button
          class="tile art first"
          data-key="first"
          disabled={!data.firstPlayArt}
          onclick={() => data?.firstPlayArt && go({ name: "item", ratingKey: data.firstPlayArt.ratingKey })}
        >
          {#if data.firstPlayArt?.backdrop}<span class="art-bg" style:background-image={`url("${data.firstPlayArt.backdrop}")`}></span>{/if}
          <span class="art-shade"></span>
          <span class="art-body">
            <span class="tile-label">{t("stats.allTime.firstPlay")}</span>
            <span class="art-title">{data.allTime.firstPlay.grandparentTitle ?? data.allTime.firstPlay.mediaTitle}</span>
            <span class="tile-foot">{longDate(data.allTime.firstPlay.startedAt)} · {since(data.allTime.firstPlay.startedAt)}</span>
          </span>
        </button>
      {/if}
    </div>
  </div>
  {/if}
{/if}

<style>
  .empty {
    display: grid;
    justify-items: start;
    gap: 14px;
    max-width: 560px;
    padding: 28px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-elev);
  }

  .empty p {
    margin: 0;
  }

  /* ---------- Bandeau ---------- */

  .hero {
    position: relative;
    margin-top: -68px;
    /* Rien en bas : l'espace avant la zone suivante est celui de son titre (.section). */
    padding: 120px 40px 0;
  }

  /* Ordinateur : pas de barre du haut sur cette page (voir App.svelte), le bandeau commence en haut. */
  :global(html:not(.tv):not(.phone)) .hero {
    margin-top: 0;
    /* Le bonjour à la hauteur du logo, dans le menu. */
    padding-top: 13px;
  }

  /* Toute la fenêtre, menu compris, comme dans « En cours de lecture » : le menu translucide flotte par-dessus. */
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
  }

  :global(html.tv) .backdrop {
    display: none;
  }

  /* Le contenu de la page passe au-dessus du fond fixé. */
  .backdrop ~ * {
    position: relative;
  }

  /* Même traitement que le fond d'« En cours de lecture » : uniforme sur toute la fenêtre. */
  .ambient {
    position: absolute;
    inset: -80px;
    background-size: cover;
    background-position: center;
    filter: blur(70px) saturate(1.5) brightness(0.45);
    transform: scale(1.1);
  }

  /* Téléphone : sous l'en-tête transparent, la page se fond dans une copie du fond, fixée à la fenêtre comme l'original :
     les deux se superposent exactement. */
  .backdrop-fade-top .ambient {
    position: fixed;
  }

  .backdrop-fade-top {
    position: sticky;
    top: 0;
    z-index: 1;
    height: 24px;
    margin-bottom: -24px;
    pointer-events: none;
    -webkit-mask-image: linear-gradient(to top, transparent, #000);
    mask-image: linear-gradient(to top, transparent, #000);
  }

  /* Windows : du haut de la fenêtre (la page a une marge de 6 px sous la barre transparente) à un peu sous la barre. */
  :global(html.framed) .backdrop-fade-top {
    top: calc(-6px - var(--bar));
    height: calc(var(--bar) + 14px);
    margin: calc(-6px - var(--bar)) 0 -8px;
    -webkit-mask-image: linear-gradient(#000 60%, transparent);
    mask-image: linear-gradient(#000 60%, transparent);
  }

  .hero-body {
    position: relative;
  }

  /* Le bonjour et les onglets sur la même ligne. */
  .head,
  .choices {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .head {
    flex-wrap: wrap;
    justify-content: space-between;
  }

  .greet {
    min-width: 0;
    max-width: 100%;
  }

  .seg {
    display: inline-flex;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: #0000004d;
  }

  .seg button {
    flex: 1;
    height: 32px;
    padding: 0 16px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .seg button.on {
    background: var(--accent);
    color: var(--accent-text);
  }

  .years {
    display: flex;
    min-width: 96px;
  }

  :global(html.tv) .seg button {
    height: 40px;
    padding: 0 20px;
    font-size: 16px;
  }

  :global(html.phone) .greet,
  :global(html.phone) .choices {
    flex: 1 0 100%;
  }

  :global(html.phone) .seg {
    flex: 1;
    order: -1;
  }

  /* Au téléphone, le bonjour et sa période sont au milieu de l'écran. */
  :global(html.phone) .greet {
    text-align: center;
  }

  .eyebrow {
    color: var(--accent);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  h1 {
    margin: 0 0 6px;
    font-size: 46px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.05;
  }

  .kpis {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
    margin-top: 20px;
  }

  .kpi {
    padding: 18px 20px;
    border: 1px solid #ffffff1c;
    border-radius: 20px;
    background: #ffffff0f;
    backdrop-filter: blur(24px) saturate(1.4);
    box-shadow: 0 10px 30px #0004;
  }

  .kpi-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .kpi-icon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--accent);
  }

  .kpi-value {
    margin-top: 14px;
    font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
    font-size: 40px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1;
  }

  .kpi-label {
    margin-top: 6px;
    color: #ffffffa8;
    font-size: 13px;
  }

  .pill {
    padding: 3px 9px;
    border-radius: 20px;
    background: color-mix(in srgb, var(--danger) 18%, transparent);
    color: var(--danger);
    font-size: 12px;
    font-weight: 700;
  }

  .pill.up {
    background: color-mix(in srgb, var(--ok) 18%, transparent);
    color: var(--ok);
  }

  /* ---------- Contenu ---------- */

  .content {
    padding-top: 0;
  }

  .section {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin: 24px 0 14px;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }

  .section .muted {
    font-size: 14px;
    font-weight: 500;
  }

  /* Top 10 : grand numéro en relief derrière chaque affiche. */
  .top {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 210px;
    gap: 8px;
    overflow-x: auto;
    padding: 6px 4px 4px;
    margin: -6px -4px 0;
  }

  .chart {
    position: relative;
    display: grid;
    padding: 0 0 0 58px;
    border: none;
    background: none;
    text-align: left;
  }

  .chart:disabled {
    cursor: default;
  }

  .rank {
    position: absolute;
    left: -4px;
    bottom: 40px;
    font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
    font-size: 150px;
    font-weight: 900;
    line-height: 0.8;
    letter-spacing: -0.08em;
    color: var(--bg);
    /* Sur Android, la police du chiffre est faite de formes qui se chevauchent (3, 4, 6, 8) : le contour seul
       montrait leurs jointures. Le contour est peint d'abord et le chiffre plein par-dessus, qui les cache :
       il ne reste que le bord extérieur (d'où 6 px, dont la moitié visible). */
    -webkit-text-stroke: 6px #ffffff40;
    paint-order: stroke fill;
    transition: -webkit-text-stroke-color 0.2s;
  }

  :global(html:not(.tv)) .chart:not(:disabled):hover .rank {
    -webkit-text-stroke-color: var(--accent);
  }

  .chart-poster {
    position: relative;
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: 12px;
    background: var(--bg-hover);
    box-shadow: -10px 10px 24px #000a;
    transition: transform 0.25s var(--ease);
  }

  :global(html:not(.tv)) .chart:not(:disabled):hover .chart-poster {
    transform: translateY(-4px);
  }

  /* Télécommande : comme pour les acteurs, la sélection entoure l'affiche seule (plus le numéro et le
     titre en couleur), plutôt qu'un cadre autour de tout le bloc. Le survol est réservé à la souris :
     Android laisse le titre ouvert « survolé » au retour. */
  /* Téléviseur : pas de barre de recherche au-dessus, la page commence en haut de l'écran. */
  :global(html.tv) .hero {
    padding-top: 28px;
  }

  :global(html.tv) .top {
    padding-top: 14px;
    margin-top: -14px;
  }

  :global(html.tv) .chart:focus {
    outline: none;
  }

  :global(html.tv) .chart:focus .chart-poster {
    outline: 3px solid var(--accent);
    outline-offset: 3px;
    transform: scale(1.04);
  }

  :global(html.tv) .chart:focus .rank {
    -webkit-text-stroke-color: var(--accent);
  }

  :global(html.tv) .chart:focus .chart-name {
    color: var(--accent);
  }

  .chart-poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .chart-name {
    margin-top: 10px;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chart-sub {
    color: var(--text-dim);
    font-size: 12px;
  }

  /* ---------- Depuis toujours : mosaïque de cartes ---------- */

  .bento {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-auto-rows: 200px;
    gap: 16px;
  }

  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 20px 22px;
    overflow: hidden;
    border: 1px solid #ffffff14;
    border-radius: 22px;
    background: var(--bg-elev);
    text-align: left;
  }

  .tile-label {
    display: flex;
    align-items: center;
    gap: 8px;
    color: #ffffffb8;
    font-size: 13px;
    font-weight: 600;
  }

  .tile-foot {
    color: #ffffffa0;
    font-size: 13px;
  }

  .huge {
    font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
    font-size: 64px;
    font-weight: 900;
    letter-spacing: -0.04em;
    line-height: 1;
  }

  .big {
    font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
    font-size: 48px;
    font-weight: 900;
    letter-spacing: -0.03em;
    line-height: 1;
  }

  .big small {
    font-size: 15px;
    font-weight: 600;
    letter-spacing: 0;
    color: #ffffffc0;
  }

  .total {
    grid-column: span 2;
    background:
      radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--accent) 33%, transparent) 0%, transparent 55%),
      linear-gradient(135deg, #2a2216, var(--bg-elev));
    /* Les dégradés couvrent aussi la bordure : sans cela, ils se répètent dedans et le bord opposé y laisse un liseré. */
    background-origin: border-box;
  }

  .total .huge {
    /* Le dégradé ne colore que l'intérieur du bloc : il descend sous la ligne, sinon la queue du « j » est coupée. */
    margin-bottom: -0.25em;
    padding-bottom: 0.25em;
    background: linear-gradient(90deg, #fff, #ffd27a);
    background-clip: text;
    -webkit-background-clip: text;
    color: transparent;
  }

  .streak {
    background:
      radial-gradient(120% 120% at 0% 100%, #ff6b3555 0%, transparent 60%),
      linear-gradient(160deg, #2a1a17, var(--bg-elev));
    /* Les dégradés couvrent aussi la bordure : sans cela, ils se répètent dedans et le bord opposé y laisse un liseré. */
    background-origin: border-box;
  }

  .flame {
    font-size: 15px;
  }

  .genres {
    grid-row: span 2;
    justify-content: flex-start;
    gap: 18px;
    background: linear-gradient(180deg, #1f2230, var(--bg-elev));
  }

  .bars {
    display: grid;
    gap: 16px;
  }

  .bar-head {
    display: flex;
    justify-content: space-between;
    margin-bottom: 6px;
    font-size: 14px;
    font-weight: 600;
  }

  .dim {
    color: var(--text-dim);
    font-weight: 500;
  }

  .bar-track {
    height: 8px;
    overflow: hidden;
    border-radius: 4px;
    background: #ffffff12;
  }

  .bar-fill {
    height: 100%;
    border-radius: 4px;
    background: linear-gradient(90deg, hsl(calc(220 + var(--i) * 28) 80% 62%), hsl(calc(250 + var(--i) * 28) 80% 70%));
    animation: grow 0.9s var(--ease) both;
    animation-delay: calc(var(--i) * 0.08s);
    transform-origin: left;
  }

  @keyframes grow {
    from {
      transform: scaleX(0);
    }
  }

  /* Cartes illustrées par la scène du titre. */
  .art {
    justify-content: flex-end;
    padding: 0;
    border: none;
  }

  .art:not(:disabled) {
    cursor: pointer;
  }

  .binge {
    grid-column: span 2;
  }

  .art-bg {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center 25%;
    transition: transform 0.6s var(--ease);
  }

  .art:not(:disabled):hover .art-bg {
    transform: scale(1.05);
  }

  .art-shade {
    position: absolute;
    inset: 0;
    background: linear-gradient(0deg, #000000e6 0%, #00000080 45%, #00000030 100%);
  }

  .art-body {
    position: relative;
    display: grid;
    gap: 4px;
    padding: 20px 22px;
  }

  .art-title {
    font-size: 22px;
    font-weight: 800;
    letter-spacing: -0.01em;
    line-height: 1.15;
  }

  @media (max-width: 1250px) {
    .bento {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .genres {
      grid-row: span 1;
      grid-column: span 2;
    }
  }

  @media (max-width: 1000px) {
    .kpis {
      grid-template-columns: 1fr;
    }
  }

  /* ---------- Téléphone : l'en-tête est opaque, le bandeau reste en place ---------- */

  :global(html.phone) .hero {
    margin-top: 0;
    padding: 16px 16px 0;
  }

  /* Téléphone : le temps d'écran sur toute la largeur, les deux autres chiffres côte à côte dessous. */
  :global(html.phone) .kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-top: 20px;
  }

  :global(html.phone) .kpi {
    padding: 14px 16px;
  }

  :global(html.phone) .kpi:first-child {
    grid-column: 1 / -1;
  }

  :global(html.phone) .kpi-value {
    margin-top: 10px;
    font-size: 32px;
  }

  :global(html.phone) .bento {
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: auto;
  }

  :global(html.phone) .bento > :global(*) {
    grid-column: auto !important;
    grid-row: auto !important;
    min-height: 160px;
  }
</style>
