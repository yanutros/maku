<script lang="ts" module>
  import { SvelteMap } from "svelte/reactivity";
  import type { TracearrArt, TracearrYear } from "../lib/api";

  /** Années déjà lues, par compte : une année finie ne change plus, celle en cours est relue au bout de dix minutes. */
  type Loaded = { at: number; year: TracearrYear; art: SvelteMap<string, TracearrArt | null>; /** Son ouverture s'est déjà animée : une fois suffit. */ played?: boolean };
  const loaded = new Map<string, Loaded>();
  const FRESH_MS = 10 * 60_000;
</script>

<script lang="ts">
  // Mes statistiques › Mon année : la rétrospective, calculée par `yearStats.ts` à partir des lectures de l'année.
  import { onDestroy, untrack } from "svelte";
  import { api, errorText, formatLongDuration } from "../lib/api";
  import { t, locale } from "../lib/i18n";
  import { device } from "../lib/device";
  import { reducedMotion } from "../lib/motion";
  import { go } from "../lib/nav.svelte";
  import { monthStarts, summarize, type Ranked } from "../lib/yearStats";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";
  import RankPanel from "./RankPanel.svelte";

  let {
    year,
    account,
    onexpired,
    ambient = $bindable(null),
  }: { year: number; /** Serveur et compte : les années de l'un ne servent pas à l'autre. */ account: string; onexpired: () => void; ambient?: string | null } = $props();

  let shown = $state.raw<Loaded | null>(null);
  let error = $state<string | null>(null);
  const summary = $derived(shown ? summarize(shown.year.plays) : null);

  /** Ouverture d'une année : ses chiffres montent (`progress`, de 0 à 1) et ses mois poussent. Pas au téléviseur. */
  const OPENING_MS = 900;
  let progress = $state(1);
  let opening = $state(false);
  let frame = 0;
  function animate(entry: Loaded) {
    cancelAnimationFrame(frame);
    opening = !entry.played && !device.tv && !reducedMotion();
    entry.played = true;
    progress = opening ? 0 : 1;
    if (!opening) return;
    let start = 0;
    const step = (now: number) => {
      start ||= now;
      const at = Math.min(1, (now - start) / OPENING_MS);
      progress = 1 - (1 - at) ** 3;
      if (at < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  onDestroy(() => cancelAnimationFrame(frame));

  /** Les mois poussent quand on les voit : au téléphone, ils sont plus bas que l'écran. */
  function whenSeen(node: HTMLElement) {
    const watch = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      node.classList.add("seen");
      watch.disconnect();
    }, { threshold: 0.3 });
    watch.observe(node);
    return { destroy: () => watch.disconnect() };
  }

  /** Classement ouvert en entier. */
  let opened = $state<string | null>(null);

  const artKey = (kind: string, title: string) => `${kind}\n${title}`;

  /** Portraits et affiches, demandés au serveur par petits groupes et une seule fois ; les pochettes, elles, viennent
      avec les lectures. */
  async function fetchArt(entry: Loaded, list: Ranked[]) {
    const wanted = list.filter((r) => r.kind !== "track" && !entry.art.has(artKey(r.kind, r.title)));
    const missing = [...new Map(wanted.map((r) => [artKey(r.kind, r.title), { kind: r.kind, title: r.title }])).values()];
    for (const w of missing) entry.art.set(artKey(w.kind, w.title), null);
    for (let i = 0; i < missing.length; i += 12) {
      const group = missing.slice(i, i + 12);
      const found = await api.tracearrYearArt(group).catch(() => []);
      group.forEach((w, n) => found[n] && entry.art.set(artKey(w.kind, w.title), found[n]));
    }
  }

  async function load(wantedYear: number, who: string) {
    const key = `${who}\n${wantedYear}`;
    error = null;
    shown = null;
    opened = null;
    ambient = null;
    const kept = loaded.get(key);
    const current = () => wantedYear === year && who === account;
    // Lue avant le 31 décembre à minuit, elle n'était pas finie.
    const finished = !!kept && kept.at >= new Date(wantedYear + 1, 0, 1).getTime();
    let entry = kept && (finished || Date.now() - kept.at < FRESH_MS) ? kept : null;
    if (!entry) {
      try {
        const data = await api.tracearrYear(monthStarts(wantedYear));
        const s = summarize(data.plays);
        entry = { at: Date.now(), year: data, art: new SvelteMap() };
        if (s) await fetchArt(entry, [s.artists, s.videos, ...(s.artists.length ? [] : [s.shows, s.movies])].flatMap((l) => l.slice(0, 5)));
        loaded.set(key, entry);
      } catch (e) {
        if (!current()) return;
        const message = errorText(e);
        if (message.includes("SESSION_EXPIRED")) onexpired();
        else error = message;
        return;
      }
    }
    if (!current()) return;
    animate(entry);
    shown = entry;
  }

  $effect(() => {
    const [y, who] = [year, account];
    untrack(() => load(y, who));
  });

  function art(r: Ranked): { poster: string | null; backdrop: string | null; ratingKey: string | null } {
    const found = shown?.art.get(artKey(r.kind, r.title));
    if (found) return found;
    const image = r.image === null ? null : shown?.year.images[r.image];
    // L'image d'un morceau est celle de son album : pour un artiste, elle remplace le portrait, sans y mener.
    return { poster: image?.poster ?? null, backdrop: null, ratingKey: r.kind === "artist" || r.kind === "show" ? null : (image?.ratingKey ?? null) };
  }

  /** L'artiste de l'année, ou le film ou la série de ceux qui n'écoutent pas de musique. */
  const star = $derived(summary ? (summary.artists[0] ?? summary.videos[0] ?? null) : null);
  const starArt = $derived(star ? art(star) : null);
  $effect(() => {
    ambient = starArt?.backdrop ?? starArt?.poster ?? null;
  });

  const lists = $derived.by(() => {
    if (!summary) return [];
    const { artists, tracks, videos, shows, movies } = summary;
    const all = artists.length || tracks.length
      ? [{ id: "artists", list: artists }, { id: "tracks", list: tracks }, { id: "videos", list: videos }]
      : [{ id: "shows", list: shows }, { id: "movies", list: movies }];
    return all.filter((l) => l.list.length);
  });

  const whole = (n: number) => Math.round(n).toLocaleString(locale);
  const kpis = $derived.by(() => {
    if (!summary) return [];
    const { videoMs, musicMs, plays, titles } = summary;
    return [
      ...(videoMs ? [{ icon: "clock" as const, value: videoMs, format: formatLongDuration, label: t("stats.kpi.screenTime") }] : []),
      ...(musicMs ? [{ icon: "music" as const, value: musicMs, format: formatLongDuration, label: t("stats.year.music") }] : []),
      { icon: "play" as const, value: plays, format: whole, label: t("stats.kpi.plays") },
      ...(videoMs && !musicMs ? [{ icon: "film" as const, value: titles, format: whole, label: t("stats.kpi.titles") }] : []),
    ];
  });

  const listName = (id: string) => t(`stats.year.lists.${id as "artists" | "tracks" | "videos" | "shows" | "movies"}`);
  const openedList = $derived(lists.find((l) => l.id === opened));

  function count(r: Ranked): string {
    if (r.kind === "show") return t("stats.top.episodes", { count: r.plays });
    if (r.kind === "movie") return t("stats.top.plays", { count: r.plays });
    return t("stats.year.listens", { count: r.plays });
  }

  const monthName = (m: number, style: "long" | "narrow") => new Date(2026, m, 1).toLocaleDateString(locale, { month: style });
  // Le 4 janvier 2026 est un dimanche.
  const dayName = (d: number) => {
    const name = new Date(2026, 0, 4 + d).toLocaleDateString(locale, { weekday: "long" });
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  };
  const hourName = (h: number) => new Date(2026, 0, 4, h).toLocaleTimeString(locale, { hour: "numeric" });
  const top = $derived(Math.max(1, ...(summary?.months ?? [])));
</script>

{#snippet picture(poster: string | null, kind: Ranked["kind"])}
  <span class="pic" class:round={kind === "artist"} class:tall={kind === "movie" || kind === "show"}>{#if poster}<img src={poster} alt="" loading="lazy" />{/if}</span>
{/snippet}

<div class="page year">
  {#if error}
    <ErrorCard page message={error} onretry={() => load(year, account)} />
  {:else if !shown}
    <p class="wait" role="status">{t("stats.year.loading", { year })}</p>
    <div class="skeleton" style:height="280px"></div>
  {:else if !summary}
    <p class="wait">{t("stats.year.empty", { year })}</p>
  {:else}
    <div class="line kpis">
      {#each kpis as k (k.label)}
        <div class="card kpi">
          <span class="kpi-icon"><Icon name={k.icon} size={16} /></span>
          <div class="value">{k.format(k.value * progress)}</div>
          <div class="dim">{k.label}</div>
        </div>
      {/each}
    </div>

    <div class="line">
      {#if star}
        <button class="card star" data-key="star" disabled={!starArt?.ratingKey} onclick={() => starArt?.ratingKey && go({ name: "item", ratingKey: starArt.ratingKey })}>
          {@render picture(starArt?.poster ?? null, star.kind)}
          <span class="words">
            <span class="dim">{t(`stats.year.star.${star.kind as "artist" | "show" | "movie"}`)}</span>
            <span class="value name">{star.title}</span>
            <span class="dim">{count(star)} · {formatLongDuration(star.ms)}</span>
          </span>
        </button>
      {/if}
      {#if summary.marathon}
        <div class="card marathon">
          <span class="dim">{t("stats.year.marathon")}</span>
          <span class="value">{t("stats.top.episodes", { count: summary.marathon.episodes })}</span>
          <span class="dim">{summary.marathon.title} · {summary.marathon.day.toLocaleDateString(locale, { day: "numeric", month: "long" })}</span>
        </div>
      {/if}
    </div>

    <div class="line lists">
      {#each lists as l (l.id)}
        <section class="card list">
          <h2><button class="open" data-key={`open-${l.id}`} aria-haspopup="dialog" onclick={() => (opened = l.id)}>{listName(l.id)} <Icon name="chevronRight" size={18} /></button></h2>
          {#each l.list.slice(0, 5) as r, i (artKey(r.kind, `${r.sub}\n${r.title}`))}
            {@const image = art(r)}
            <button class="entry" data-key={`${l.id}-${i}`} disabled={!image.ratingKey} onclick={() => image.ratingKey && go({ name: "item", ratingKey: image.ratingKey })}>
              <span class="rank">{i + 1}</span>
              {@render picture(image.poster, r.kind)}
              <span class="words">
                <span class="title">{r.title}</span>
                <span class="dim">{r.sub ? `${r.sub} · ` : ""}{count(r)}</span>
              </span>
            </button>
          {/each}
        </section>
      {/each}
    </div>

    <div class="line">
      <section class="card months">
        <h2>{t("stats.year.months")} <span class="peak">{t("stats.year.peak", { month: monthName(summary.peak, "long") })}</span></h2>
        <div class="bars" class:opening use:whenSeen>
          {#each summary.months as ms, m (m)}
            <div class="bar" class:best={m === summary.peak} role="img" aria-label={`${monthName(m, "long")} : ${formatLongDuration(ms)}`} title={`${monthName(m, "long")} : ${formatLongDuration(ms)}`}>
              <span class="track"><span class="fill" style:--m={m} style:height="{ms ? Math.max(4, (ms / top) * 100) : 0}%"></span></span>
              <span class="initial" aria-hidden="true">{monthName(m, "narrow")}</span>
            </div>
          {/each}
        </div>
      </section>
      <section class="card moment">
        <span class="dim">{t("stats.year.moment")}</span>
        <span class="value">{dayName(summary.weekday)}</span>
        <span class="dim">{t("stats.year.around", { hour: hourName(summary.hour) })}</span>
      </section>
    </div>
  {/if}
</div>

{#if openedList && shown}
  {@const entry = shown}
  <RankPanel
    eyebrow={t("stats.year.eyebrow", { year })}
    title={listName(openedList.id)}
    list={openedList.list}
    {art}
    fetchArt={(list) => fetchArt(entry, list)}
    {count}
    monthName={(m) => monthName(m, "long")}
    onclose={() => (opened = null)}
  />
{/if}

<style>
  .year {
    display: grid;
    gap: 16px;
    padding-top: 20px;
  }

  .wait {
    margin: 0;
    color: var(--text-dim);
  }

  /* Chaque ligne se partage entre ses cartes : l'une d'elles absente, les autres prennent sa place. */
  .line {
    display: flex;
    gap: 16px;
  }

  .line > * {
    flex: 1 1 0;
    min-width: 0;
  }

  .card {
    padding: 18px 20px;
    border: 1px solid #ffffff1c;
    border-radius: 22px;
    background: #ffffff0f;
    backdrop-filter: blur(24px) saturate(1.4);
    color: var(--text);
    font: inherit;
    text-align: left;
  }

  .dim {
    color: #ffffffa8;
    font-size: 13px;
  }

  .value {
    font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
    font-size: 36px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1.1;
  }

  .kpi .value {
    margin: 12px 0 4px;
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

  .pic {
    flex: none;
    width: 44px;
    height: 44px;
    overflow: hidden;
    border-radius: 12px;
    background: var(--bg-hover);
  }

  .pic.round {
    border-radius: 50%;
  }

  /* Une affiche garde sa forme, à la même hauteur que les portraits et les pochettes : les listes restent alignées. */
  .pic.tall {
    width: 30px;
    margin-inline: 7px;
    border-radius: 8px;
  }

  .pic img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .words {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .star {
    display: flex;
    align-items: center;
    gap: 22px;
    flex-grow: 2;
    background: color-mix(in srgb, var(--accent) 16%, #ffffff0a);
  }

  .star .pic {
    width: 120px;
    height: 120px;
    border-radius: 20px;
  }

  .star .pic.round {
    border-radius: 50%;
  }

  .star .pic.tall {
    width: 100px;
    height: 150px;
    margin-inline: 0;
    border-radius: 16px;
  }

  .name {
    overflow-wrap: anywhere;
  }

  .marathon,
  .moment {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
  }

  h2 {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin: 0 0 10px;
    font-size: 16px;
    font-weight: 700;
  }

  /* Le titre d'un classement l'ouvre en entier. */
  .open {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: -6px -8px -6px -12px;
    padding: 6px 8px 6px 12px;
    border: none;
    border-radius: 999px;
    background: none;
    color: inherit;
    font: inherit;
  }

  .open :global(svg) {
    color: var(--accent);
  }

  :global(html:not(.tv)) .open:hover {
    background: #ffffff14;
  }

  .entry {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 6px 12px 6px 8px;
    border: none;
    border-radius: 999px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
  }

  .entry:disabled,
  .star:disabled {
    cursor: default;
    opacity: 1;
  }

  :global(html:not(.tv)) .entry:not(:disabled):hover {
    background: #ffffff14;
  }

  .entry .rank {
    flex: none;
    width: 16px;
    color: var(--accent);
    font-weight: 700;
    text-align: center;
  }

  .entry .title,
  .entry .dim {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .entry .title {
    font-weight: 600;
  }

  .months {
    flex-grow: 2;
  }

  .peak {
    color: var(--accent);
    font-size: 13px;
    font-weight: 600;
  }

  .bars {
    display: flex;
    gap: 8px;
  }

  .bar {
    display: grid;
    flex: 1;
    gap: 6px;
    justify-items: center;
  }

  .track {
    display: flex;
    align-items: flex-end;
    width: 100%;
    max-width: 34px;
    height: 110px;
    overflow: hidden;
  }

  .fill {
    width: 100%;
    border-radius: 999px;
    background: #ffffff3d;
  }

  /* À l'ouverture de l'année, les mois poussent l'un après l'autre. */
  .bars.opening .fill {
    transform: translateY(100%);
  }

  .bars.opening:global(.seen) .fill {
    animation: sprout 0.6s var(--ease) calc(var(--m) * 45ms) both;
  }

  @keyframes sprout {
    to {
      transform: none;
    }
  }

  .best .fill {
    background: var(--accent);
  }

  .initial {
    color: #ffffffa8;
    font-size: 12px;
  }

  .best .initial {
    color: var(--accent);
    font-weight: 700;
  }

  @media (max-width: 1000px) {
    .lists {
      flex-direction: column;
    }
  }

  /* Téléphone : les cartes l'une sous l'autre, l'artiste de l'année en premier, les chiffres deux par deux. */
  :global(html.phone) .year {
    gap: 10px;
    padding-top: 16px;
  }

  :global(html.phone) .line {
    flex-direction: column;
    gap: 10px;
  }

  :global(html.phone) .kpis {
    flex-flow: row wrap;
    order: 1;
  }

  :global(html.phone) .kpis > * {
    flex-basis: 40%;
  }

  :global(html.phone) .kpis > :first-child:nth-last-child(3) {
    flex-basis: 100%;
  }

  :global(html.phone) .kpis ~ .line {
    order: 2;
  }

  :global(html.phone) .kpis + .line {
    order: 0;
  }

  :global(html.phone) .value {
    font-size: 28px;
  }

  :global(html.phone) .star {
    flex-direction: column;
    gap: 14px;
    text-align: center;
  }

  :global(html.phone) .star .words {
    justify-items: center;
  }

  :global(html.phone) .bars {
    gap: 5px;
  }

  :global(html.phone) .track {
    height: 80px;
  }
</style>
