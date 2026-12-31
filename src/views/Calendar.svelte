<script lang="ts">
  import { tick, untrack } from "svelte";
  import ErrorCard from "../components/ErrorCard.svelte";
  import Icon from "../components/Icon.svelte";
  import { errorText } from "../lib/api";
  import {
    addDays,
    calendarRange,
    dayLabel,
    dayOf,
    fromDay,
    groupDays,
    loadCalendar,
    type Badge,
    type CalendarData,
    type CalendarEntry,
    type CalendarMode,
    type Filter,
    weekName,
    weekStart,
  } from "../lib/calendar";
  import { device } from "../lib/device";
  import { locale, t } from "../lib/i18n";
  import { go, reloadView } from "../lib/nav.svelte";
  import { focusMiniPlayer, moveFocus } from "../lib/spatial";
  import { inTopbar } from "../lib/topbar.svelte";

  /** Seerr est réglé : une carte ouvre la fiche du titre (résumé, bande-annonce, « Regarder dans Maku »). */
  let { seerr }: { seerr: boolean } = $props();

  /** Ordinateur et téléviseur : la semaine en sept colonnes, ou en programme (un jour par ligne) quand la fenêtre est
   *  trop étroite pour elles. Téléphone : le mois en grille, la liste dessous. Le
   *  téléviseur peut aussi passer au mois, en grille d'affiches. */
  let mode = $state<CalendarMode>(device.phone ? "month" : "week");
  /** Mois en affiches : l'espace entre deux affiches, et la place du liseré vert dessous (voir .thumbs). */
  const POSTER_GAP = 6;
  const READY_LINE = 3;
  const today = new Date();
  const todayKey = dayOf(today);

  /** Semaines (ordinateur) ou mois (téléphone) d'écart avec aujourd'hui. */
  let shift = $state(0);
  const range = $derived(calendarRange(mode, today, shift));

  let data = $state<CalendarData | null>(null);
  /** Pas de Maku Server qui propose le calendrier. */
  let absent = $state(false);
  let error = $state<string | null>(null);
  let filter = $state<Filter>("all");
  /** Affiches que la page n'a pas pu charger : la carte montre le titre à la place. */
  let broken = $state<Record<string, boolean>>({});

  const days = $derived(data ? groupDays(data.items, range.from, range.to, filter, today) : []);
  const byDate = $derived(new Map(days.map((d) => [d.date, d])));

  const FILTERS: { id: Filter; label: string }[] = [
    { id: "all", label: t("calendar.filter.all") },
    { id: "movies", label: t("calendar.filter.movies") },
    { id: "shows", label: t("calendar.filter.shows") },
  ];
  const badge = (b: Badge) => t(`calendar.badge.${b}`);
  // Téléviseur (cartes étroites, lues de loin) et lignes de la semaine : l'étiquette tient en un mot, le nom complet
  // reste lu à voix haute.
  const shortBadge = (b: Badge) => (b !== "movie" ? t(`calendar.badgeShort.${b}`) : badge(b));
  const tag = (b: Badge) => (device.tv ? shortBadge(b) : badge(b));
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const short = new Intl.DateTimeFormat(locale, { weekday: "short" });
  const weekday = (d: Date) => short.format(d).replace(".", "");
  /** « S2 · E5 · 21:00 » ; un film n'a que sa durée. */
  const line = (e: CalendarEntry) => [e.line, e.time].filter(Boolean).join(" · ");
  const status = (e: CalendarEntry) => (e.available ? t("calendar.available") : e.late ? t("calendar.late") : null);
  const label = (e: CalendarEntry) => [e.title, line(e), e.episodeTitle, e.badge ? badge(e.badge) : null, status(e)].filter(Boolean).join(", ");

  const opens = (e: CalendarEntry) => seerr && e.tmdbId !== null;
  function open(e: CalendarEntry) {
    if (opens(e)) go({ name: "seerr", mediaType: e.kind === "movie" ? "movie" : "tv", tmdbId: e.tmdbId! });
  }

  // Ordinateur : les sept jours de la semaine, vides compris.
  const columns = $derived(
    Array.from({ length: 7 }, (_, i) => {
      const d = addDays(range.from, i);
      const key = dayOf(d);
      return { key, name: weekday(d), number: d.getDate(), title: dayLabel(key, today), entries: byDate.get(key)?.entries ?? [] };
    }),
  );
  /** Place de la page. Sous 1120 px, sept colonnes couperaient les étiquettes et poseraient les titres sur ceux des
   *  affiches. Il faut 30 px de plus pour en revenir : la barre de défilement, qui va et vient avec la hauteur de la
   *  page, ferait sinon hésiter entre les deux. */
  let box = $state<DOMRectReadOnly>();
  let narrow = $state(false);
  $effect(() => {
    const width = box?.width;
    if (width && !device.tv) narrow = width < (untrack(() => narrow) ? 1150 : 1120);
  });
  /** Téléviseur : le jour le plus chargé donne la hauteur des cartes, pour que toute la semaine reste à l'écran. */
  const tallest = $derived(Math.min(5, Math.max(2, ...columns.map((c) => c.entries.length))));
  /** La carte sélectionnée à l'arrivée : la première d'aujourd'hui ou d'après, sinon la première de la semaine. */
  const firstDay = $derived((columns.find((c) => c.key >= todayKey && c.entries.length) ?? columns.find((c) => c.entries.length))?.key);
  const weekDates = $derived.by(() => {
    const f = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: range.to.getFullYear() === today.getFullYear() ? undefined : "numeric" });
    return f.formatRange ? f.formatRange(range.from, range.to) : `${f.format(range.from)} – ${f.format(range.to)}`;
  });

  /** « Cette semaine », « Semaine prochaine »… ; ses dates plus loin. Les numéros des jours sont déjà sur les colonnes. */
  const weekLabel = $derived(weekName(shift) ?? weekDates);

  // Téléphone : la grille du mois (semaines entières), et le jour choisi.
  const monthLabel = $derived(capital(new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(range.anchor)));
  const weekdays = $derived(Array.from({ length: 7 }, (_, i) => weekday(addDays(range.from, i))));
  const cells = $derived.by(() => {
    const out: { key: string; number: number; out: boolean; movies: boolean; shows: boolean; done: boolean; label: string; entries: CalendarEntry[] }[] = [];
    const full = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" });
    for (let d = range.from; dayOf(d) <= dayOf(range.to); d = addDays(d, 1)) {
      const key = dayOf(d);
      const entries = byDate.get(key)?.entries ?? [];
      out.push({
        key,
        number: d.getDate(),
        out: d.getMonth() !== range.anchor.getMonth(),
        movies: entries.some((e) => e.kind === "movie"),
        shows: entries.some((e) => e.kind === "episode"),
        done: entries.length > 0 && entries.every((e) => e.available),
        label: entries.length ? t("calendar.dayCount", { date: full.format(d), count: entries.length }) : full.format(d),
        entries,
      });
    }
    return out;
  });
  /** Mois en affiches : combien tiennent en entier dans une case, et leur hauteur. Une seule se resserre s'il le faut ;
   *  les autres sorties du jour sont comptées à côté de la date. */
  let gridBox = $state<DOMRectReadOnly>();
  let fit = $state(1);
  let posterHeight = $state(0);
  $effect(() => {
    if (!gridBox || !cells.length) return;
    // Toutes les cases ont la même taille : la première suffit.
    const slot = root?.querySelector<HTMLElement>(".posters .thumbs");
    if (!slot) return;
    // Ces mesures sont arrondies, parfois vers le haut : un demi-pixel de moins, et rien n'est rogné.
    const width = slot.clientWidth - 0.5;
    const height = Math.min(slot.clientHeight - 0.5 - READY_LINE, width * 1.5);
    posterHeight = Math.max(0, Math.floor(height));
    fit = Math.max(1, Math.floor((width + POSTER_GAP) / ((posterHeight * 2) / 3 + POSTER_GAP)));
  });

  let picked = $state<string | null>(null);
  /** Le jour choisi : aujourd'hui dans son mois, le premier du mois ailleurs. */
  const selected = $derived(picked ?? (shift === 0 ? todayKey : dayOf(range.anchor)));
  /** La liste sous la grille : le jour choisi (même vide), puis les suivants. */
  const agenda = $derived([
    byDate.get(selected) ?? { date: selected, ...dayLabel(selected, today), entries: [] },
    ...days.filter((d) => d.date > selected),
  ]);

  let root = $state<HTMLElement>();
  /** Téléviseur : la dernière carte ou case sélectionnée, pour y revenir en redescendant de la barre du haut. */
  let lastBody: HTMLElement | null = null;
  function remember(e: FocusEvent) {
    const el = e.target as HTMLElement;
    if (el.closest(".week, .monthgrid")) lastBody = el;
  }
  /** Téléviseur : ce qu'il faut sélectionner quand la semaine ou le mois demandé est affiché. */
  let pending: string | null = device.tv ? "default" : null;

  function move(by: number, then: string | null = null) {
    shift += by;
    picked = null;
    pending = then;
  }
  function backToday() {
    shift = 0;
    picked = null;
    pending = device.tv ? "default" : null;
  }
  /** Téléviseur : passer de la semaine au mois, et retour. */
  function show(next: CalendarMode) {
    if (next === mode) return;
    mode = next;
    shift = 0;
    pending = "view";
  }
  /** Téléviseur, mois : OK sur un jour ouvre sa semaine. */
  function openWeek(day: string) {
    mode = "week";
    shift = Math.round((weekStart(fromDay(day)).getTime() - weekStart(today).getTime()) / 604_800_000);
    pending = day;
  }

  /** Téléviseur : pose la sélection une fois la page à jour. */
  async function settle() {
    const what = pending;
    pending = null;
    if (!what) return;
    await tick();
    if (!root) return;
    // Programme : le jour choisi dans le mois peut être plus bas que l'écran.
    if (!device.tv) return void root.querySelector(`.plan [data-day="${what}"]`)?.scrollIntoView({ block: "nearest" });
    const q = (selector: string) => root!.querySelector<HTMLElement>(selector);
    const filled = [...root.querySelectorAll<HTMLElement>(".week .col")].filter((c) => c.querySelector(".card"));
    const target =
      what === "view"
        ? q(".switch [aria-pressed=true]")
        : what === "first"
          ? (filled[0]?.querySelector<HTMLElement>(".card") ?? q(".next"))
          : what === "last"
            ? (filled[filled.length - 1]?.querySelector<HTMLElement>(".card") ?? q(".previous"))
            : what === "default"
              ? (q("[data-nav-default]") ?? q(".next"))
              : (q(`[data-day="${what}"] .card`) ?? q(".switch [aria-pressed=true]"));
    target?.focus({ preventScroll: true });
  }

  /** Téléviseur : les flèches. Dans une colonne, haut et bas restent dans le jour ; au bout de la semaine, droite
   *  passe à la suivante (et gauche revient, tant qu'on n'est pas à la semaine d'aujourd'hui) ; sous la dernière
   *  ligne du mois, bas passe au mois suivant. Le reste va au plus proche, comme partout. */
  function keys(e: KeyboardEvent) {
    if (!device.tv || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const el = document.activeElement as HTMLElement | null;
    const col = el?.closest<HTMLElement>(".week .col");
    if (el && col) {
      const cards = [...col.querySelectorAll<HTMLElement>(".card")];
      const i = cards.indexOf(el);
      if (e.key === "ArrowDown") return void (cards[i + 1] ? cards[i + 1].focus({ preventScroll: true }) : focusMiniPlayer());
      if (e.key === "ArrowUp" && i > 0) return void cards[i - 1].focus({ preventScroll: true });
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const cols = [...root!.querySelectorAll<HTMLElement>(".week .col")];
        const at = cols.indexOf(col);
        const rest = (e.key === "ArrowRight" ? cols.slice(at + 1) : cols.slice(0, at).reverse()).filter((c) => c.querySelector(".card"));
        if (rest.length) {
          // La carte à la même hauteur dans le jour voisin, sinon sa dernière.
          const next = [...rest[0].querySelectorAll<HTMLElement>(".card")];
          return void (next[i] ?? next[next.length - 1]).focus({ preventScroll: true });
        }
        if (e.key === "ArrowRight") return move(1, "first");
        if (shift > 0) return move(-1, "last");
      }
    }
    // De la barre du haut, bas revient où l'on était, sinon à aujourd'hui.
    if (e.key === "ArrowDown" && el?.closest(".top")) {
      const back = lastBody?.isConnected ? lastBody : root!.querySelector<HTMLElement>("[data-nav-default]");
      if (back) return void back.focus({ preventScroll: true });
    }
    const cell = el?.closest<HTMLElement>(".monthgrid .cell");
    if (cell && e.key === "ArrowDown") {
      const all = [...root!.querySelectorAll<HTMLElement>(".monthgrid .cell")];
      if (all.indexOf(cell) >= all.length - 7) return move(1, "default");
    }
    moveFocus(e.key as "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight");
  }

  // Chaque semaine (ou mois) affichée est demandée une fois ; l'ancienne reste à l'écran en attendant la nouvelle.
  $effect(() => {
    const { from, to } = range;
    let live = true;
    loadCalendar(from, to).then(
      (d) => {
        if (!live) return;
        data = d;
        absent = d === null;
        error = null;
        void settle();
      },
      (e) => live && (error = errorText(e)),
    );
    return () => (live = false);
  });
</script>

<!-- Téléphone : le filtre, dans la page. -->
{#snippet filters()}
  <div class="seg" role="tablist" aria-label={t("calendar.filter.label")}>
    {#each FILTERS as f (f.id)}
      <button role="tab" aria-selected={filter === f.id} class:on={filter === f.id} onclick={() => (filter = f.id)}>{f.label}</button>
    {/each}
  </div>
{/snippet}

<!-- Ordinateur : les flèches et la date rejoignent la ligne de la recherche, juste après elle. -->
{#snippet stepper(text: string, previous: string, next: string, dates?: string)}
  <div class="stepper" use:inTopbar={"tools"}>
    <button class="round previous" aria-label={previous} title={previous} onclick={() => move(-1)}><Icon name="chevronLeft" size={18} /></button>
    <span class="when" aria-live="polite" title={dates}>{text}</span>
    <button class="round next" aria-label={next} title={next} onclick={() => move(1)}><Icon name="chevronRight" size={18} /></button>
    {#if shift !== 0}
      <button class="back" onclick={backToday}>{t("calendar.today")}</button>
    {/if}
  </div>
{/snippet}

<!-- Semaine ou mois, puis le filtre. Ordinateur : à droite de la ligne de la recherche, comme les onglets des autres
     pages. Téléviseur : de simples boutons, que les flèches traversent d'un bout à l'autre. -->
{#snippet choices()}
  <div class="choices" use:inTopbar>
    <div class="seg switch" role="group" aria-label={t("calendar.view")}>
      <button aria-pressed={mode === "week"} class:on={mode === "week"} onclick={() => show("week")}>{t("calendar.week")}</button>
      <button aria-pressed={mode === "month"} class:on={mode === "month"} onclick={() => show("month")}>{t("calendar.month")}</button>
    </div>
    {#if device.tv}
      <div class="seg kinds" role="group" aria-label={t("calendar.filter.label")}>
        {#each FILTERS as f (f.id)}
          <button aria-pressed={filter === f.id} class:on={filter === f.id} onclick={() => (filter = f.id)}>{f.label}</button>
        {/each}
      </div>
    {:else}
      {@render filters()}
    {/if}
  </div>
{/snippet}

<!-- Sur le serveur : une coche verte ; déjà sorti mais absent : une horloge orange ; à venir : rien. -->
{#snippet mark(e: CalendarEntry)}
  {#if e.available || e.late}<span class="mark {e.late ? "late" : "ok"}" title={status(e)}><Icon name={e.late ? "clock" : "check"} size={13} /></span>{/if}
{/snippet}

{#snippet art(e: CalendarEntry, id: string)}
  {#if e.poster && !broken[id]}
    <img src={e.poster} alt="" loading="lazy" onerror={() => (broken[id] = true)} />
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="page calendar" class:month={mode === "month"} bind:this={root} bind:contentRect={box} data-nav-grid={device.tv ? "" : undefined} onkeydown={keys} onfocusin={remember}>
  {#if error}
    <ErrorCard page message={error} onretry={reloadView} />
  {:else if absent}
    <div class="empty">
      <span class="mark"><Icon name="calendar" size={28} /></span>
      <h2>{t("calendar.absent.title")}</h2>
      <p>{t("calendar.absent.body")}</p>
    </div>
  {:else if !data}
    <div class="skeleton" style:height="44px" style:max-width="320px"></div>
    <div class="skeleton" style:height="320px" style:margin-top="20px"></div>
  {:else}
    {#if data.missing.length}
      <p class="missing"><Icon name="alert" size={16} /> {t("calendar.missing", { name: data.missing.map((m) => (m === "radarr" ? "Radarr" : "Sonarr")).join(", ") })}</p>
    {/if}
    {#if !device.phone}
      <!-- Pas de titre : le menu dit déjà où l'on est. Sur ordinateur, tout ceci monte dans la barre du haut. -->
      <header class="top">
        {@render stepper(mode === "week" ? weekLabel : monthLabel, t(mode === "week" ? "calendar.previousWeek" : "calendar.previousMonth"), t(mode === "week" ? "calendar.nextWeek" : "calendar.nextMonth"), mode === "week" && weekLabel !== weekDates ? weekDates : undefined)}
        {@render choices()}
      </header>
    {/if}
    {#if mode === "week" && narrow}
      <!-- Fenêtre étroite : un jour par ligne, ses sorties à côté avec leur texte en entier. -->
      <div class="plan">
        {#each columns as c (c.key)}
          <section class="slot" class:bare={!c.entries.length} class:today={c.key === todayKey} class:past={c.key < todayKey} data-day={c.key} aria-labelledby="day-{c.key}">
            <h2 id="day-{c.key}" title="{c.title.title} · {c.title.subtitle}"><span>{c.name}</span><b>{c.number}</b></h2>
            {#if c.entries.length}
              <div class="list">
                {#each c.entries as e (e.key)}
                  <svelte:element
                    this={opens(e) ? "button" : "div"}
                    class="card row"
                    role={opens(e) ? undefined : "group"}
                    aria-label={label(e)}
                    title={e.episodeTitle ?? undefined}
                    onclick={opens(e) ? () => open(e) : undefined}
                  >
                    <span class="thumb">{@render art(e, `${c.key}/${e.key}`)}</span>
                    <span class="text">
                      <span class="title">{e.title}</span>
                      <span class="line">{line(e)}</span>
                      {#if e.badge}<span class="tag" class:film={e.badge === "movie"}>{badge(e.badge)}</span>{/if}
                    </span>
                    {@render mark(e)}
                  </svelte:element>
                {/each}
              </div>
            {:else}
              <p>{t("calendar.nothing")}</p>
            {/if}
          </section>
        {/each}
      </div>
    {:else if mode === "week"}
      <!-- La semaine sur une ligne : une colonne par jour. Sa première sortie en affiche, les suivantes en lignes : un jour
           chargé n'allonge pas toute la semaine. Téléviseur : des affiches partout, leur hauteur suit le jour le plus chargé. -->
      <div class="week" style:--rows={tallest}>
        {#each columns as c (c.key)}
          <section class="col" class:today={c.key === todayKey} class:past={c.key < todayKey} data-day={c.key} aria-labelledby="day-{c.key}">
            <h2 id="day-{c.key}" title="{c.title.title} · {c.title.subtitle}"><span>{c.name}</span><b>{c.number}</b></h2>
            {#each c.entries as e, i (e.key)}
              <svelte:element
                this={opens(e) ? "button" : "div"}
                class="card {device.tv || i === 0 ? "tile" : "mini"}"
                role={opens(e) ? undefined : "group"}
                tabindex={device.tv && !opens(e) ? 0 : undefined}
                data-nav-default={device.tv && i === 0 && c.key === firstDay ? "" : undefined}
                aria-label={label(e)}
                title={e.episodeTitle ?? e.title}
                onclick={opens(e) ? () => open(e) : undefined}
              >
                {#if device.tv || i === 0}
                  {@render art(e, `${c.key}/${e.key}`)}
                  {#if e.badge}<span class="tag" class:film={e.badge === "movie"}>{tag(e.badge)}</span>{/if}
                  {@render mark(e)}
                  <span class="meta">
                    <span class="title">{e.title}</span>
                    <span class="line">{line(e)}</span>
                  </span>
                {:else}
                  <span class="thumb">{@render art(e, `${c.key}/${e.key}`)}{@render mark(e)}</span>
                  <span class="text">
                    <span class="title">{e.title}</span>
                    <!-- L'heure passe dessous quand la colonne est étroite. -->
                    <span class="line"><span>{e.line}</span>{#if e.time}<span>{e.time}</span>{/if}</span>
                    {#if e.badge}<span class="tag" class:film={e.badge === "movie"}>{shortBadge(e.badge)}</span>{/if}
                  </span>
                {/if}
              </svelte:element>
            {:else}
              <span class="none" aria-label={t("calendar.nothing")}></span>
            {/each}
          </section>
        {/each}
      </div>
      {#if !days.length}<p class="quiet">{t("calendar.nothingWeek")}</p>{/if}
    {:else if !device.phone}
      <!-- Ordinateur et téléviseur, mois : une case par jour avec ses affiches ; un clic (OK) ouvre la semaine de ce jour. -->
      <div class="monthgrid posters" style:--weeks={cells.length / 7} style:--poster="{posterHeight}px" bind:contentRect={gridBox}>
        {#each weekdays as w, i (i)}<span class="wd" aria-hidden="true">{w}</span>{/each}
        {#each cells as c (c.key)}
          <button class="cell" class:out={c.out} class:today={c.key === todayKey} class:past={c.key < todayKey} aria-label={c.label} data-nav-default={c.key === selected ? "" : undefined} onclick={() => openWeek(c.key)}>
            <span class="date">
              <span class="n">{c.number}</span>
              {#if c.entries.length > fit}<span class="more" title={t("calendar.more", { count: c.entries.length - fit })}>+{c.entries.length - fit}</span>{/if}
            </span>
            <span class="thumbs">
              {#each c.entries.slice(0, fit) as e (e.key)}
                <span class="thumb" class:ready={e.available} class:late={e.late} title={[e.title, status(e)].filter(Boolean).join(" · ")}>{@render art(e, `${c.key}/${e.key}`)}</span>
              {/each}
            </span>
          </button>
        {/each}
      </div>
    {:else}
      <!-- Téléphone : le mois en grille (un point par genre de sortie), puis la liste à partir du jour choisi. -->
      <div class="controls">
        {@render stepper(monthLabel, t("calendar.previousMonth"), t("calendar.nextMonth"))}
        {@render filters()}
      </div>
      <div class="monthgrid">
        {#each weekdays as w, i (i)}<span class="wd" aria-hidden="true">{w}</span>{/each}
        {#each cells as c (c.key)}
          <button class="cell" class:out={c.out} class:today={c.key === todayKey} class:on={c.key === selected} aria-pressed={c.key === selected} aria-label={c.label} onclick={() => (picked = c.key)}>
            <span class="n">{c.number}</span>
            <span class="dots" class:done={c.done}>
              {#if c.shows}<i class="show"></i>{/if}
              {#if c.movies}<i class="movie"></i>{/if}
            </span>
          </button>
        {/each}
      </div>
      <div class="agenda">
        {#each agenda as day (day.date)}
          <section class="day" aria-labelledby="day-{day.date}">
            <h2 id="day-{day.date}" class:today={day.date === todayKey}><b>{day.title}</b><span>{day.subtitle}</span></h2>
            {#each day.entries as e (e.key)}
              <svelte:element
                this={opens(e) ? "button" : "div"}
                class="card row"
                class:available={e.available}
                class:late={e.late}
                class:film={e.kind === "movie"}
                role={opens(e) ? undefined : "group"}
                aria-label={label(e)}
                onclick={opens(e) ? () => open(e) : undefined}
              >
                <span class="thumb">{@render art(e, `${day.date}/${e.key}`)}</span>
                <span class="text">
                  <span class="title">{e.title}</span>
                  <span class="line">{[e.line, e.episodeTitle].filter(Boolean).join(" · ")}</span>
                  {#if e.badge}<span class="tag" class:film={e.badge === "movie"}>{badge(e.badge)}</span>{/if}
                </span>
                <span class="side">
                  {#if e.time}<span class="time">{e.time}</span>{/if}
                  {@render mark(e)}
                </span>
              </svelte:element>
            {:else}
              <p class="quiet">{t("calendar.nothingDay")}</p>
            {/each}
          </section>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 24px;
    margin-bottom: 18px;
  }

  /* Ordinateur : la barre du haut a tout pris, il ne reste rien ici. */
  :global(html:not(.tv)) .top {
    margin: 0;
  }

  .choices {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .stepper {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .round {
    display: grid;
    place-items: center;
    flex: none;
    width: 36px;
    height: 36px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 50%;
    background: #ffffff0a;
    color: var(--text);
    cursor: pointer;
  }

  .round:hover {
    background: var(--bg-hover);
  }

  .when {
    min-width: 150px;
    font-size: 15px;
    font-weight: 700;
    text-align: center;
  }

  .back {
    height: 36px;
    padding: 0 14px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .back:hover {
    background: var(--bg-hover);
  }

  .seg {
    display: inline-flex;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: #0000004d;
  }

  .seg button {
    height: 32px;
    padding: 0 16px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }

  .seg button.on {
    background: var(--accent);
    color: var(--accent-text);
  }

  .missing {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 14px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .quiet {
    margin: 14px 0 0;
    color: var(--text-faint);
    font-size: 14px;
  }

  /* La semaine : sept colonnes sur une ligne ; sur une fenêtre étroite, elle défile de côté plutôt que de se casser. */
  .week {
    display: grid;
    grid-template-columns: repeat(7, minmax(104px, 1fr));
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 6px;
  }

  .col {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    min-height: 340px;
    padding: 8px;
    border: 1px solid transparent;
    border-radius: 22px;
    background: #ffffff08;
  }

  .col.today {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }

  .col h2 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0;
    padding: 4px 4px 4px 8px;
    font-size: inherit;
  }

  .col h2 span {
    color: var(--text-dim);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .col h2 b {
    display: grid;
    place-items: center;
    min-width: 34px;
    height: 34px;
    border-radius: 50%;
    font-size: 18px;
    font-weight: 800;
  }

  .col.today h2 span {
    color: var(--accent);
  }

  .col.today h2 b {
    background: var(--accent);
    color: var(--accent-text);
  }

  .col.past h2 {
    opacity: 0.6;
  }

  .tile {
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 2 / 3;
    padding: 0;
    overflow: hidden;
    border: none;
    border-radius: 16px;
    background: #ffffff12;
    color: #fff;
    font: inherit;
    text-align: left;
    transition: transform 0.15s;
  }

  button.card {
    cursor: pointer;
  }

  button.tile:hover,
  button.tile:focus-visible {
    transform: translateY(-2px);
  }

  .tile img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .col.past .tile img {
    filter: saturate(0.75) brightness(0.8);
  }

  .tile .meta {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 34px 10px 9px;
    background: linear-gradient(#0000, #000000d9 55%);
  }

  .tile .title {
    display: -webkit-box;
    overflow: hidden;
    font-size: 13px;
    font-weight: 700;
    line-height: 1.2;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .tile .line {
    overflow: hidden;
    color: #ffffffc7;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Les sorties suivantes d'un jour : une ligne, à la largeur de l'affiche du dessus. */
  .mini {
    position: relative;
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr);
    align-items: center;
    gap: 9px;
    box-sizing: border-box;
    width: 100%;
    padding: 6px;
    border: none;
    border-radius: 16px;
    background: #ffffff0f;
    color: inherit;
    font: inherit;
    text-align: left;
    transition: background 0.15s;
  }

  button.mini:hover {
    background: var(--bg-hover);
  }

  .mini .thumb {
    position: relative;
    border-radius: 11px;
  }

  .mini .text {
    grid-template-columns: minmax(0, 1fr);
  }

  .mini .title {
    display: -webkit-box;
    overflow: hidden;
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.2;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .mini .line {
    display: flex;
    flex-wrap: wrap;
    gap: 0 7px;
    color: var(--text-dim);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
  }

  .mini .tag {
    box-sizing: border-box;
    padding: 2px 7px;
    font-size: 10px;
  }

  /* Dans le coin de la petite affiche. */
  .mini .mark {
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 18px;
    height: 18px;
  }

  .col.past .mini img {
    filter: saturate(0.75) brightness(0.8);
  }

  .tag {
    max-width: 100%;
    padding: 3px 8px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 10.5px;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* « Film » : une simple étiquette, moins voyante qu'une nouvelle saison ou un final. */
  .tag.film {
    background: #000000b3;
    color: #fff;
  }

  .tile .tag {
    position: absolute;
    top: 7px;
    left: 7px;
    max-width: calc(100% - 40px);
  }

  .mark {
    display: grid;
    place-items: center;
    flex: none;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--ok);
    color: #04210f;
  }

  .mark.late {
    background: var(--warn);
    color: #2b1000;
  }

  .tile .mark {
    position: absolute;
    top: 7px;
    right: 7px;
  }

  .none {
    flex: 1;
    min-height: 60px;
    border: 1px dashed var(--border);
    border-radius: 16px;
  }

  /* La semaine en programme : la date à gauche, les sorties du jour à côté, autant par ligne que la place le permet. */
  .plan {
    display: grid;
    gap: 8px;
  }

  .slot {
    display: grid;
    grid-template-columns: 52px minmax(0, 1fr);
    align-items: start;
    gap: 12px;
    padding: 10px;
    border: 1px solid transparent;
    border-radius: 22px;
    background: #ffffff08;
  }

  .slot.today {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }

  .slot h2 {
    display: grid;
    justify-items: center;
    gap: 4px;
    margin: 0;
    padding-top: 6px;
    font-size: inherit;
  }

  .slot h2 span {
    color: var(--text-dim);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .slot h2 b {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    font-size: 20px;
    font-weight: 800;
  }

  .slot.today h2 span {
    color: var(--accent);
  }

  .slot.today h2 b {
    background: var(--accent);
    color: var(--accent-text);
  }

  .slot.past h2 {
    opacity: 0.6;
  }

  .list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(250px, 100%), 1fr));
    gap: 8px;
  }

  .plan .row {
    margin: 0;
    padding: 8px 12px 8px 8px;
    transition: background 0.15s;
  }

  .plan button.row:hover {
    background: var(--bg-hover);
  }

  .plan .row::before {
    display: none;
  }

  .plan .thumb {
    border-radius: 11px;
  }

  .plan .row .title {
    line-height: 1.25;
    white-space: normal;
  }

  .slot.past .thumb img {
    filter: saturate(0.75) brightness(0.8);
  }

  /* Un jour vide a le même panneau, à la hauteur de sa date. */
  .slot.bare {
    align-items: center;
  }

  .slot.bare h2 {
    padding: 0;
  }

  .slot p {
    margin: 0;
    padding-left: 8px;
    color: var(--text-faint);
    font-size: 13px;
  }

  /* Téléphone : le mois. */
  .controls {
    display: grid;
    justify-items: center;
    gap: 12px;
  }

  .controls .when {
    min-width: 170px;
    font-size: 17px;
  }

  .monthgrid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 2px 0;
    margin-top: 14px;
    padding: 10px 6px;
    border: 1px solid var(--border);
    border-radius: 22px;
    background: #ffffff08;
  }

  .wd {
    padding-bottom: 6px;
    color: var(--text-faint);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-align: center;
    text-transform: uppercase;
  }

  .cell {
    display: grid;
    justify-items: center;
    gap: 3px;
    padding: 2px 0 4px;
    border: none;
    background: none;
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }

  .cell .n {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border: 1.5px solid transparent;
    border-radius: 50%;
    font-size: 15px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .cell.out .n {
    color: var(--text-faint);
    opacity: 0.6;
  }

  .cell.today .n {
    border-color: var(--accent);
    color: var(--accent);
  }

  .cell.on .n {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-text);
    opacity: 1;
  }

  .dots {
    display: flex;
    gap: 3px;
    height: 5px;
  }

  .dots i {
    width: 5px;
    height: 5px;
    border-radius: 50%;
  }

  .dots .show {
    background: var(--accent);
  }

  .dots .movie {
    background: var(--info);
  }

  /* Tout ce jour-là est déjà sur le serveur. */
  .dots.done i {
    background: var(--ok);
  }

  .agenda .day {
    margin-top: 20px;
  }

  .agenda h2 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    margin: 0 0 8px;
    font-size: 17px;
    font-weight: 800;
  }

  .agenda h2 span {
    color: var(--text-dim);
    font-size: 13px;
    font-weight: 500;
  }

  .agenda h2.today b {
    color: var(--accent);
  }

  .agenda .quiet {
    margin: 0;
  }

  .row {
    position: relative;
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    width: 100%;
    margin-top: 8px;
    padding: 8px 12px 8px 14px;
    overflow: hidden;
    border: none;
    border-radius: 18px;
    background: #ffffff0a;
    color: inherit;
    font: inherit;
    text-align: left;
  }

  /* Le trait de gauche dit où en est la sortie : attendue (série ou film), ou déjà là. */
  .row::before {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 4px;
    background: var(--accent);
  }

  .row.film::before {
    background: var(--info);
  }

  .row.available::before {
    background: var(--ok);
  }

  .row.late::before {
    background: var(--warn);
  }

  .thumb {
    aspect-ratio: 2 / 3;
    overflow: hidden;
    border-radius: 8px;
    background: #ffffff12;
  }

  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .text {
    display: grid;
    justify-items: start;
    gap: 3px;
    min-width: 0;
  }

  .row .title,
  .row .line {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row .title {
    font-size: 15px;
    font-weight: 700;
  }

  .row .line {
    color: var(--text-dim);
    font-size: 13px;
  }

  .side {
    display: grid;
    justify-items: end;
    gap: 6px;
  }

  .time {
    color: var(--text-dim);
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .empty {
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: 64px 16px;
    text-align: center;
  }

  .empty .mark {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    margin-bottom: 8px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
  }

  .empty h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 800;
  }

  .empty p {
    max-width: 460px;
    margin: 0;
    color: var(--text-dim);
  }

  /* Ordinateur : sur la ligne de la recherche, le filtre prend l'allure des onglets des autres pages. */
  /* Sur la ligne de la recherche, tout se resserre pour y tenir même dans une fenêtre moyenne. */
  /* Les flèches et la date dans une même pilule, à l'image des choix de droite. */
  :global(#topbar-tools) .stepper {
    gap: 6px;
    box-sizing: border-box;
    height: 40px;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: #0000006b;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }

  :global(#topbar-tools) .round {
    width: 32px;
    height: 32px;
    border: none;
    background: none;
  }

  :global(#topbar-tools) .round:hover {
    background: var(--bg-hover);
  }

  /* « Aujourd'hui » : dans la pilule aussi, teinté pour se détacher de la date. */
  :global(#topbar-tools) .back {
    height: 32px;
    border: none;
    background: #ffffff1a;
  }

  :global(#topbar-tools) .back:hover {
    background: #ffffff2e;
  }

  :global(#topbar-tools) .when {
    min-width: 118px;
    font-size: 14px;
  }

  /* Grande fenêtre : la place du plus long nom de semaine des cinq langues, même avec les lettres plus larges de Linux
     et de macOS. Les flèches ne bougent pas d'une semaine à l'autre. (Pas dans une
     fenêtre plus étroite : cette place en plus y enverrait les boutons à la ligne.) */
  @media (min-width: 1500px) {
    :global(#topbar-tools) .when {
      min-width: 166px;
    }
  }

  :global(#topbar-slot) .seg button {
    padding: 0 12px;
  }

  :global(#topbar-slot) .seg {
    background: #0000006b;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }

  /* Téléviseur : la semaine entière à l'écran, sans défilement. La hauteur des cartes suit le jour le plus chargé. */
  /* Même départ que les autres pages du téléviseur (voir .tv-page) : 28 px du haut, 48 px du bord. */
  /* Menu déplié, la page glisse vers la droite : la semaine se resserre d'autant, pour rester entière à l'écran. */
  :global(html.tv) .calendar {
    margin-top: -68px;
    padding: 28px calc(48px + var(--menu-shift, 0px)) 24px 48px;
  }

  :global(html.tv) .top {
    gap: 12px 28px;
    margin-bottom: 20px;
  }

  :global(html.tv) .when {
    min-width: 220px;
    font-size: 20px;
  }

  :global(html.tv) .round {
    width: 44px;
    height: 44px;
  }

  :global(html.tv) .back,
  :global(html.tv) .seg button {
    height: 40px;
    padding: 0 20px;
    font-size: 16px;
  }

  :global(html.tv) .choices {
    gap: 28px;
    margin-left: auto;
  }

  :global(html.tv) .week {
    gap: 12px;
    overflow: visible;
  }

  :global(html.tv) .col {
    gap: 10px;
    min-height: calc(100vh - 150px);
    padding: 10px;
  }

  :global(html.tv) .col h2 span {
    font-size: 15px;
  }

  :global(html.tv) .col h2 b {
    min-width: 42px;
    height: 42px;
    font-size: 22px;
  }

  :global(html.tv) .tile {
    aspect-ratio: auto;
    height: min(340px, calc((100vh - 242px - (var(--rows) - 1) * 10px) / var(--rows)));
    transition: none;
  }

  :global(html.tv) .tile:focus {
    outline-offset: 2px;
  }

  :global(html.tv) .tile img {
    object-position: center 25%;
  }

  :global(html.tv) .tile .title {
    font-size: 17px;
  }

  :global(html.tv) .tile .line {
    font-size: 15px;
  }

  /* De la marge pour le mot le plus long : la police du téléviseur n'est pas celle de l'ordinateur. */
  :global(html.tv) .tag {
    padding: 3px 6px;
    font-size: 12px;
  }

  :global(html.tv) .tile .tag {
    left: 6px;
    max-width: calc(100% - 30px);
  }

  :global(html.tv) .tile .mark {
    right: 6px;
    width: 18px;
    height: 18px;
  }

  :global(html.tv) .none {
    border: none;
  }

  /* Téléviseur, mois : une case par jour, ses affiches en petit. */
  .posters {
    grid-template-rows: auto repeat(var(--weeks), minmax(0, 1fr));
    gap: 8px;
    height: calc(100vh - 124px - var(--bar));
    min-height: 460px;
    margin-top: 0;
    padding: 0;
    border: none;
    background: none;
  }

  .posters .wd {
    padding-bottom: 2px;
    font-size: 14px;
  }

  .posters .cell {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    min-height: 0;
    padding: 8px 10px 10px;
    border-radius: 18px;
    background: #ffffff08;
    text-align: left;
  }

  .posters .cell.out,
  .posters .cell.past {
    opacity: 0.55;
  }

  .posters .cell.today {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .posters .cell .n {
    width: auto;
    height: auto;
    place-items: start;
    border: none;
    font-size: 18px;
    font-weight: 800;
  }

  .posters .thumbs {
    display: flex;
    flex: 1;
    gap: 6px;
    min-height: 0;
    /* La place du liseré vert : sans elle, la case le coupait et n'en laissait que les deux coins. */
    padding-bottom: 3px;
    overflow: hidden;
  }

  .posters .thumb {
    position: relative;
    flex: none;
    height: var(--poster);
    aspect-ratio: 2 / 3;
    border-radius: 8px;
  }

  /* Déjà sur le serveur : un liseré vert sous l'affiche. */
  .posters .thumb.ready {
    box-shadow: 0 3px 0 var(--ok);
  }

  /* Déjà sorti, mais pas sur le serveur : orange. */
  .posters .thumb.late {
    box-shadow: 0 3px 0 var(--warn);
  }

  :global(html.tv) .posters {
    height: calc(100vh - 150px);
  }

  .posters .cell:hover {
    background: var(--bg-hover);
  }

  .date {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    /* Même hauteur avec ou sans compteur : les affiches restent alignées. */
    height: 24px;
  }

  /* Les sorties du jour qui ne tiennent pas dans la case. */
  .more {
    padding: 2px 8px;
    border-radius: 999px;
    background: #ffffff24;
    color: var(--text);
    font-size: 12px;
    font-weight: 700;
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
  }
</style>
