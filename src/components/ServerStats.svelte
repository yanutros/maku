<script lang="ts" module>
  import { onScopeChange } from "../lib/nav.svelte";
  import type { Period } from "../lib/periods";

  /** Périodes et utilisateurs choisis : gardés pendant qu'on ouvre un historique, oubliés avec le serveur. */
  const initial = { top: "week" as Period, hist: "month" as Period, most: "month" as Period, bwUser: "all", histUser: "all", mostUser: "all", media: "all" };
  const choice = $state({ ...initial });
  onScopeChange(() => Object.assign(choice, initial));
</script>

<script lang="ts">
  import ErrorCard from "./ErrorCard.svelte";
  import { onDestroy, onMount } from "svelte";
  import { api, errorText, formatLongDuration, type Bandwidth, type MediaStats, type ResourcePoint, type StatAccount, type TopTitle } from "../lib/api";
  import { go, nav } from "../lib/nav.svelte";
  import { PERIODS, periodOptions, since } from "../lib/periods";
  import LineChart from "./LineChart.svelte";
  import { locale, t } from "../lib/i18n";
  import TrackSelect from "./TrackSelect.svelte";
  import Icon from "./Icon.svelte";

  // Statistiques du serveur, comme le tableau de bord de Plex Web : débit (temps réel ou passé), top des
  // utilisateurs, historique des lectures par type, et les titres les plus lus. Les couleurs suivent le type
  // (films, TV, musique, photos) ou la provenance (distant, local), jamais le rang.
  const KINDS = [
    { id: "movie", plex: 1, color: "#3987e5", label: t("dashboard.movies") },
    { id: "show", plex: 4, color: "#d95926", label: t("dashboard.tv") },
    { id: "music", plex: 10, color: "#199e70", label: t("dashboard.music") },
    { id: "photo", plex: 13, color: "#c98500", label: t("dashboard.photos") },
  ] as const;
  const kindOf = (plex: number) => KINDS.find((k) => k.plex === plex)?.id ?? null;
  const REMOTE = "#3987e5";
  const LOCAL = "#d95926";

  const now = () => Math.floor(Date.now() / 1000);
  const DAY = 86400;

  /** Comptes connus (statistiques et historique), pour les noms, avatars et le choix d'utilisateur. */
  let accounts = $state<StatAccount[]>([]);
  function learn(list: StatAccount[]) {
    const known = new Map(accounts.map((a) => [a.id, a]));
    for (const a of list) if (!known.has(a.id) || (!known.get(a.id)!.thumb && a.thumb)) known.set(a.id, a);
    accounts = [...known.values()];
  }
  const nameOf = (id: number) => accounts.find((a) => a.id === id)?.name || t("dashboard.unknownUser");
  const thumbOf = (id: number) => accounts.find((a) => a.id === id)?.thumb ?? null;
  const userOptions = $derived([{ value: "all", label: t("dashboard.allUsers") }, ...accounts.filter((a) => a.name).map((a) => ({ value: String(a.id), label: a.name }))]);

  const fmtRate = (mbps: number) => (mbps >= 1 ? `${mbps.toFixed(mbps >= 10 ? 0 : 1)} Mb/s` : `${Math.round(mbps * 1000)} kb/s`);
  const fmtHours = (sec: number) => formatLongDuration(sec * 1000);

  // ---------------- Débit ----------------
  const BW = {
    live: { timespan: 6, span: 120, label: t("dashboard.live") },
    day: { timespan: 4, span: DAY, label: t("dashboard.last24h") },
    month: { timespan: 3, span: 30 * DAY, label: t("dashboard.last30d") },
  } as const;
  let bwRange = $state<keyof typeof BW>("live");
  let bw = $state<Bandwidth | null>(null);
  let bwError = $state<string | null>(null);
  let bwTimer: ReturnType<typeof setInterval> | undefined;

  async function loadBandwidth() {
    const r = BW[bwRange];
    try {
      const data = await api.bandwidth(r.timespan, now() - r.span);
      bw = data;
      learn(data.accounts);
      bwError = null;
    } catch (e) {
      bwError = errorText(e);
    }
  }

  /** Points du graphique : débit distant et local (Mb/s) à chaque instant, pour l'utilisateur choisi. */
  const bwSeries = $derived.by(() => {
    if (!bw) return [];
    const byAt = new Map<number, { remote: number; local: number }>();
    for (const p of bw.points) {
      if (choice.bwUser !== "all" && String(p.accountId) !== choice.bwUser) continue;
      const b = byAt.get(p.at) ?? { remote: 0, local: 0 };
      if (p.lan) b.local += p.bytes;
      else b.remote += p.bytes;
      byAt.set(p.at, b);
    }
    const ats = [...byAt.keys()].sort((a, b) => a - b);
    // Durée d'un intervalle : le plus petit écart entre deux relevés (sinon celle de la période).
    let step = Infinity;
    for (let i = 1; i < ats.length; i++) step = Math.min(step, ats[i] - ats[i - 1]);
    if (!isFinite(step) || step <= 0) step = bwRange === "live" ? 6 : bwRange === "day" ? 3600 : DAY;
    return ats.map((at) => {
      const b = byAt.get(at)!;
      return { at, remote: (b.remote * 8) / step / 1e6, local: (b.local * 8) / step / 1e6 };
    });
  });
  const bwAverage = $derived.by(() => {
    const n = bwSeries.length || 1;
    return { remote: bwSeries.reduce((s, p) => s + p.remote, 0) / n, local: bwSeries.reduce((s, p) => s + p.local, 0) / n };
  });

  // ---------------- Top des utilisateurs, historique ----------------
  let top = $state<MediaStats | null>(null);
  let topError = $state<string | null>(null);

  async function loadTop() {
    try {
      // Par jour : assez fin pour toutes les périodes, et le total se fait ici.
      const data = await api.mediaStats(3, since(choice.top));
      top = data;
      learn(data.accounts);
      topError = null;
    } catch (e) {
      topError = errorText(e);
    }
  }

  const topUsers = $derived.by(() => {
    const users = new Map<number, { id: number; count: number; duration: number; byKind: Record<string, number> }>();
    for (const e of top?.entries ?? []) {
      const kind = kindOf(e.kind);
      if (!kind) continue;
      const u = users.get(e.accountId) ?? { id: e.accountId, count: 0, duration: 0, byKind: {} };
      u.count += e.count;
      u.duration += e.duration;
      u.byKind[kind] = (u.byKind[kind] ?? 0) + e.duration;
      users.set(e.accountId, u);
    }
    return [...users.values()].sort((a, b) => b.duration - a.duration);
  });

  let hist = $state<MediaStats | null>(null);
  let histError = $state<string | null>(null);

  async function loadHistory() {
    try {
      const data = await api.mediaStats(PERIODS[choice.hist].timespan, since(choice.hist));
      hist = data;
      learn(data.accounts);
      histError = null;
    } catch (e) {
      histError = errorText(e);
    }
  }

  /** Une barre par jour, semaine ou mois : la durée de chaque type (secondes). */
  const histBars = $derived.by(() => {
    const byAt = new Map<number, Record<string, number>>();
    for (const e of hist?.entries ?? []) {
      const kind = kindOf(e.kind);
      if (!kind || (choice.histUser !== "all" && String(e.accountId) !== choice.histUser) || (choice.media !== "all" && kind !== choice.media)) continue;
      const b = byAt.get(e.at) ?? {};
      b[kind] = (b[kind] ?? 0) + e.duration;
      byAt.set(e.at, b);
    }
    return [...byAt.entries()].sort((a, b) => a[0] - b[0]).map(([at, byKind]) => ({ at, byKind, total: Object.values(byKind).reduce((s, v) => s + v, 0) }));
  });
  const openHistory = () => go({ name: "history", period: choice.hist, account: choice.histUser === "all" ? null : Number(choice.histUser) });
  const histTotals = $derived(KINDS.map((k) => ({ ...k, total: histBars.reduce((s, b) => s + (b.byKind[k.id] ?? 0), 0) })));

  // ---------------- Processeur et mémoire ----------------
  let resources = $state<ResourcePoint[] | null>(null);
  let resourcesError = $state<string | null>(null);

  async function loadResources() {
    try {
      resources = await api.resources();
      resourcesError = null;
    } catch (e) {
      resourcesError = errorText(e);
    }
  }
  const percent = (v: number) => `${v.toLocaleString(locale, { maximumFractionDigits: v < 10 ? 1 : 0 })} %`;
  const USAGE = [{ label: "Plex Media Server", color: LOCAL }, { label: t("dashboard.system"), color: REMOTE }];
  const usage = $derived.by(() => {
    const list = resources ?? [];
    const of = (id: string, label: string, pick: (p: ResourcePoint) => number[]) => {
      const points = list.map((p) => ({ at: p.at, values: pick(p) }));
      const mean = (i: number) => points.reduce((s, p) => s + p.values[i], 0) / (points.length || 1);
      return { id, label, points, note: t("dashboard.usageAverage", { server: percent(mean(0)), system: percent(mean(1)) }) };
    };
    return [of("cpu", t("dashboard.cpu"), (p) => [p.cpu, p.hostCpu]), of("memory", t("dashboard.memory"), (p) => [p.memory, p.hostMemory])];
  });

  // ---------------- Les plus lus ----------------
  const COLUMNS = [
    { id: "movie", plex: 1, label: t("dashboard.movies") },
    { id: "show", plex: 2, label: t("dashboard.tv") },
    { id: "artist", plex: 8, label: t("dashboard.artists") },
  ];
  let most = $state<TopTitle[][] | null>(null);
  let mostError = $state<string | null>(null);
  let mostAsked = 0;

  async function loadMost() {
    const asked = ++mostAsked;
    const account = choice.mostUser === "all" ? null : Number(choice.mostUser);
    try {
      const from = since(choice.most);
      const lists = await Promise.all(COLUMNS.map((c) => api.topTitles(c.plex, from, account)));
      if (asked !== mostAsked) return;
      most = lists;
      mostError = null;
    } catch (e) {
      if (asked === mostAsked) mostError = errorText(e);
    }
  }

  /** Toutes les lectures d'un titre, avec la période et l'utilisateur choisis ici. */
  function openPlays(kind: string, r: TopTitle) {
    const account = choice.mostUser === "all" ? null : Number(choice.mostUser);
    go({ name: "history", period: choice.most, account, item: { key: r.ratingKey, title: r.title, kind, plays: r.plays, period: choice.most, account } });
  }

  // ---------------- Dessin des graphiques ----------------
  let barWidth = $state(800);
  const H = 220;
  const PAD = { left: 56, right: 12, top: 12, bottom: 28 };

  /** Haut d'échelle arrondi (1, 2, 5 × 10ⁿ), pour des graduations lisibles. */
  function niceMax(v: number) {
    if (v <= 0) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }

  const timeFmt = (at: number, range: string) =>
    new Intl.DateTimeFormat(
      locale,
      range === "live" ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : range === "day" ? { hour: "2-digit", minute: "2-digit" } : range === "year" ? { month: "short" } : range === "all" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" },
    ).format(new Date(at * 1000));

  const bwMax = $derived(niceMax(Math.max(0, ...bwSeries.map((p) => Math.max(p.remote, p.local)))));
  const histMax = $derived(niceMax(Math.max(0, ...histBars.map((b) => b.total)) / 3600));
  const barSlot = $derived(histBars.length ? (barWidth - PAD.left - PAD.right) / histBars.length : 0);
  const barW = $derived(Math.max(4, Math.min(56, barSlot * 0.6)));
  const histY = (hours: number) => PAD.top + (1 - hours / histMax) * (H - PAD.top - PAD.bottom);
  let histHover = $state<number | null>(null);

  /** Segments empilés d'une barre (du bas vers le haut), séparés par 2 px de fond. */
  function segments(b: { byKind: Record<string, number> }) {
    let base = 0;
    return KINDS.filter((k) => b.byKind[k.id]).map((k) => {
      const hours = b.byKind[k.id] / 3600;
      const y1 = histY(base);
      base += hours;
      const y2 = histY(base);
      return { ...k, y: y2, h: Math.max(0, y1 - y2 - 2) };
    });
  }

  onMount(() => {
    loadBandwidth();
    loadTop();
    loadHistory();
    loadMost();
    loadResources();
    bwTimer = setInterval(() => {
      if (bwRange === "live") loadBandwidth();
      loadResources();
    }, 6000);
  });
  onDestroy(() => clearInterval(bwTimer));
</script>

<!-- ---------- Débit ---------- -->
<div class="block">
  <div class="block-head">
    <h3 class="sub">{t("dashboard.bandwidthTitle")}</h3>
    <div class="filters">
      <div class="filter"><TrackSelect bind:value={choice.bwUser} label={t("dashboard.allUsers")} options={userOptions} /></div>
      <div class="filter">
        <TrackSelect value={bwRange} label={t("dashboard.period")} options={Object.entries(BW).map(([value, r]) => ({ value, label: r.label }))} onchange={(v) => ((bwRange = v as keyof typeof BW), (bw = null), loadBandwidth())} />
      </div>
    </div>
  </div>
  {#if bwError}
    <ErrorCard message={t("dashboard.statsUnavailable", { error: bwError })} onretry={() => ((bwError = null), (bw = null), loadBandwidth())} />
  {:else if !bw}
    <div class="skeleton" style:height="{H}px"></div>
  {:else if !bwSeries.length}
    <p class="muted">{t("dashboard.noData")}</p>
  {:else}
    <LineChart
      points={bwSeries.map((p) => ({ at: p.at, values: [p.remote, p.local] }))}
      series={[{ label: t("dashboard.remoteSeries"), color: REMOTE }, { label: t("dashboard.localSeries"), color: LOCAL }]}
      max={bwMax}
      label={t("dashboard.bandwidthTitle")}
      format={fmtRate}
      time={(at) => timeFmt(at, bwRange)}
      note={t("dashboard.average", { remote: fmtRate(bwAverage.remote), local: fmtRate(bwAverage.local) })}
    />
  {/if}
</div>

<!-- ---------- Processeur et mémoire ---------- -->
{#each usage as u (u.id)}
  <div class="block">
    <div class="block-head"><h3 class="sub">{u.label}</h3></div>
    {#if resourcesError}
      <ErrorCard message={t("dashboard.statsUnavailable", { error: resourcesError })} onretry={() => ((resourcesError = null), loadResources())} />
    {:else if !resources}
      <div class="skeleton" style:height="{H}px"></div>
    {:else if !u.points.length}
      <p class="muted">{t("dashboard.noData")}</p>
    {:else}
      <LineChart points={u.points} series={USAGE} max={100} label={u.label} format={percent} time={(at) => timeFmt(at, "live")} note={u.note} />
    {/if}
  </div>
{/each}

<!-- ---------- Historique de lecture ---------- -->
<div class="block">
  <div class="block-head">
    <h3 class="sub">{t("dashboard.history")}</h3>
    <div class="filters three">
      <div class="filter"><TrackSelect bind:value={choice.media} label={t("dashboard.allMedia")} options={[{ value: "all", label: t("dashboard.allMedia") }, ...KINDS.map((k) => ({ value: k.id, label: k.label }))]} /></div>
      <div class="filter"><TrackSelect bind:value={choice.histUser} label={t("dashboard.allUsers")} options={userOptions} /></div>
      <div class="filter">
        <TrackSelect value={choice.hist} label={t("dashboard.period")} options={periodOptions} onchange={(v) => ((choice.hist = v as Period), (hist = null), loadHistory())} />
      </div>
    </div>
  </div>
  {#if histError}
    <ErrorCard message={t("dashboard.statsUnavailable", { error: histError })} onretry={() => ((histError = null), (hist = null), loadHistory())} />
  {:else if !hist}
    <div class="skeleton" style:height="{H}px"></div>
  {:else if !histBars.length}
    <p class="muted">{t("dashboard.noData")}</p>
  {:else}
    <div class="chart" bind:clientWidth={barWidth}>
      <svg width={barWidth} height={H} role="img" aria-label={t("dashboard.history")}>
        {#each [0, 0.25, 0.5, 0.75, 1] as f (f)}
          <line class="grid" x1={PAD.left} x2={barWidth - PAD.right} y1={histY(histMax * f)} y2={histY(histMax * f)} />
          <text class="axis" x={PAD.left - 8} y={histY(histMax * f) + 4} text-anchor="end">{fmtHours(histMax * f * 3600)}</text>
        {/each}
        {#each histBars as b, i (b.at)}
          {@const x = PAD.left + i * barSlot + (barSlot - barW) / 2}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g onpointerenter={() => (histHover = i)} onpointerleave={() => (histHover = null)}>
            <rect class="hit" x={PAD.left + i * barSlot} y={PAD.top} width={barSlot} height={H - PAD.top - PAD.bottom} />
            {#each segments(b) as s (s.id)}<rect x={x} y={s.y} width={barW} height={s.h} rx="3" fill={s.color} />{/each}
          </g>
          {#if histBars.length <= 12 || i % Math.ceil(histBars.length / 8) === 0}
            <text class="axis" x={x + barW / 2} y={H - 8} text-anchor="middle">{timeFmt(b.at, choice.hist)}</text>
          {/if}
        {/each}
      </svg>
      {#if histHover !== null}
        {@const b = histBars[histHover]}
        <div class="tip" style:left="{Math.min(PAD.left + histHover * barSlot + barSlot, barWidth - 190)}px">
          <strong>{timeFmt(b.at, choice.hist)}</strong>
          {#each KINDS.filter((k) => b.byKind[k.id]) as k (k.id)}
            <span><i style:background={k.color}></i>{k.label} <b>{fmtHours(b.byKind[k.id])}</b></span>
          {/each}
        </div>
      {/if}
    </div>
    <div class="legend">
      {#each histTotals as k (k.id)}<span><i style:background={k.color}></i>{k.label} <b>{fmtHours(k.total)}</b></span>{/each}
      <button class="link right" onclick={openHistory}>{t("dashboard.fullHistory")}</button>
    </div>
  {/if}
</div>

<!-- ---------- Top des utilisateurs ---------- -->
<div class="block wide">
  <div class="block-head">
    <h3 class="sub">{t("dashboard.topUsers")}</h3>
    <div class="filters">
      <div class="filter">
        <TrackSelect value={choice.top} label={t("dashboard.period")} options={periodOptions} onchange={(v) => ((choice.top = v as Period), (top = null), loadTop())} />
      </div>
    </div>
  </div>
  {#if topError}
    <ErrorCard message={t("dashboard.statsUnavailable", { error: topError })} onretry={() => ((topError = null), (top = null), loadTop())} />
  {:else if !top}
    <div class="skeleton" style:height="200px"></div>
  {:else if !topUsers.length}
    <p class="muted">{t("dashboard.noData")}</p>
  {:else}
    <div class="users">
      {#each topUsers as u (u.id)}
        <div class="user">
          <button class="user-head" title={t("dashboard.userHistory")} onclick={() => go({ name: "history", period: choice.top, account: u.id })}>
            {#if thumbOf(u.id)}<img class="avatar" src={thumbOf(u.id)} alt="" />{:else}<span class="avatar ph"></span>{/if}
            <span class="who">
              <span class="strong">{nameOf(u.id)}</span>
              <span class="muted small">{t("dashboard.plays", { count: u.count })} · {fmtHours(u.duration)}</span>
            </span>
            <Icon name="chevronRight" size={16} />
          </button>
          {#each KINDS as k (k.id)}
            <div class="user-row">
              <span><i style:background={k.color}></i>{k.label}</span>
              <span class="muted">{fmtHours(u.byKind[k.id] ?? 0)}</span>
            </div>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</div>

<!-- ---------- Les plus lus ---------- -->
<div class="block wide">
  <div class="block-head">
    <h3 class="sub">{t("dashboard.mostPlayed")}</h3>
    <div class="filters">
      <div class="filter"><TrackSelect bind:value={choice.mostUser} label={t("dashboard.allUsers")} options={userOptions} onchange={() => ((most = null), loadMost())} /></div>
      <div class="filter">
        <TrackSelect value={choice.most} label={t("dashboard.period")} options={periodOptions} onchange={(v) => ((choice.most = v as Period), (most = null), loadMost())} />
      </div>
    </div>
  </div>
  {#if mostError}
    <ErrorCard message={t("dashboard.statsUnavailable", { error: mostError })} onretry={() => ((mostError = null), (most = null), loadMost())} />
  {:else if !most}
    <div class="skeleton" style:height="300px"></div>
  {:else}
    <div class="most">
      {#each COLUMNS as col, c (col.id)}
        <div class="most-col">
          <h4>{col.label}</h4>
          {#each most[c] as r (r.ratingKey)}
            <div class="most-row">
              <!-- Mode unifié : la clé est celle du serveur principal, pas celle du titre réuni ; pas de fiche. -->
              <button class="most-open" disabled={nav.unified} onclick={() => go({ name: "item", ratingKey: r.ratingKey })} aria-label={r.title} title={r.title}>
                <span class="most-img" class:round={col.id === "artist"}>{#if r.poster}<img src={r.poster} alt="" loading="lazy" />{/if}</span>
              </button>
              <span class="most-text">
                <span class="strong" title={r.title}>{r.title}</span>
                <button class="link plays" title={t("dashboard.seePlays")} onclick={() => openPlays(col.id, r)}>{t("dashboard.plays", { count: r.plays })}</button>
                <span class="muted small">{t("dashboard.users", { count: r.users })}</span>
              </span>
            </div>
          {:else}
            <p class="muted small">{t("dashboard.noData")}</p>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  /* Chaque bloc est une tuile ; le tableau de bord les range sur deux colonnes (voir ServerDashboard). */
  .block {
    min-width: 0;
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #ffffff05;
  }

  /* Deux tuiles côte à côte partagent leurs trois lignes (titre, courbe, légende) : leurs courbes restent à la même
     hauteur, même si les menus ou la légende de l'une passent sur deux lignes. */
  .block:not(.wide) {
    display: grid;
    grid-row: span 3;
    grid-template-rows: subgrid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: 0;
  }

  .block-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    align-self: start;
    gap: 4px 16px;
    margin-bottom: 14px;
  }

  /* La hauteur d'un menu : le titre est au même endroit, avec ou sans menus à côté. */
  .sub {
    margin: 0;
    line-height: 39px;
    font-size: 17px;
  }

  /* Sur un écran étroit (téléphone), les deux menus se partagent la largeur au lieu de déborder. */
  .filters {
    display: flex;
    min-width: 0;
    max-width: 100%;
    gap: 10px;
  }

  .filter {
    display: flex;
    flex: 0 1 210px;
    min-width: 0;
  }

  /* Trois menus : plus étroits, pour tenir à côté du titre comme dans les autres tuiles. */
  .three .filter {
    flex-basis: 140px;
  }

  .chart {
    position: relative;
    padding: 6px 0;
    border-radius: 14px;
    background: #ffffff08;
  }

  svg {
    display: block;
  }

  .grid {
    stroke: #ffffff14;
    stroke-width: 1;
  }

  .axis {
    fill: var(--text-faint);
    font-size: 11px;
  }

  .hit {
    fill: transparent;
  }

  .tip {
    position: absolute;
    top: 12px;
    display: grid;
    gap: 4px;
    min-width: 170px;
    padding: 10px 12px;
    border: 1px solid #ffffff1a;
    border-radius: 10px;
    background: color-mix(in srgb, var(--bg-elev) 95%, transparent);
    box-shadow: 0 10px 30px #000a;
    font-size: 12px;
    pointer-events: none;
  }

  .tip span,
  .legend span,
  .user-row span:first-child {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .tip b {
    margin-left: auto;
    padding-left: 10px;
  }

  i {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 18px;
    margin-top: 10px;
    font-size: 12px;
  }

  .users {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 14px;
  }

  .user {
    overflow: hidden;
    border-radius: 14px;
    background: #ffffff08;
  }

  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-size: 13px;
    text-align: left;
  }

  .link:hover {
    text-decoration: underline;
  }

  .plays {
    justify-self: start;
    font-size: 12px;
  }

  .most-open {
    flex: none;
    padding: 0;
    border: none;
    border-radius: 6px;
    background: none;
  }

  .who {
    display: grid;
    flex: 1;
    min-width: 0;
  }

  .user-head:hover {
    background: #ffffff0f;
  }

  .user-head :global(svg) {
    flex: none;
    color: var(--text-faint);
  }

  .user-head {
    display: flex;
    width: 100%;
    border: none;
    border-radius: 0;
    background: none;
    text-align: left;
    align-items: center;
    gap: 12px;
    padding: 14px;
    border-bottom: 1px solid var(--border);
  }

  .avatar {
    width: 44px;
    height: 44px;
    flex: none;
    border-radius: 50%;
    object-fit: cover;
  }

  .avatar.ph {
    background: #ffffff14;
  }

  .user-row {
    display: flex;
    justify-content: space-between;
    padding: 9px 14px;
    font-size: 13px;
  }

  /* Écrit comme le reste de la légende, pour ne pas la rendre plus haute que celle des autres tuiles. */
  .right {
    margin-left: auto;
    font-size: 12px;
    line-height: inherit;
  }

  .user-row:nth-child(odd) {
    background: #ffffff05;
  }

  .strong {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .small {
    font-size: 12px;
  }

  .most {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 16px;
  }

  .most-col {
    overflow: hidden;
    border-radius: 14px;
    background: #ffffff08;
  }

  .most-col h4 {
    margin: 0;
    padding: 14px;
    border-bottom: 1px solid var(--border);
    font-size: 14px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .most-col > .small {
    padding: 0 14px;
  }

  .most-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
  }

  .most-img {
    display: block;
    width: 40px;
    height: 60px;
    flex: none;
    overflow: hidden;
    border-radius: 6px;
    background: #ffffff10;
  }

  .most-img.round {
    height: 40px;
    border-radius: 50%;
  }

  .most-img img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .most-text {
    display: grid;
    min-width: 0;
  }
</style>
