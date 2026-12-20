<script lang="ts">
  // Historique des lectures du serveur (administrateur Plex) : tout, ou celui d'un utilisateur, d'une bibliothèque,
  // d'un titre. Ouvert depuis le tableau de bord.
  import { onMount } from "svelte";
  import { api, errorText, type PlayEntry, type Section, type StatAccount, type StatDevice } from "../lib/api";
  import { go, nav, type HistoryColumn, type View } from "../lib/nav.svelte";
  import { device } from "../lib/device";
  import { periodOptions, since, type Period } from "../lib/periods";
  import { locale, t } from "../lib/i18n";
  import ErrorCard from "../components/ErrorCard.svelte";
  import Icon from "../components/Icon.svelte";
  import TrackSelect from "../components/TrackSelect.svelte";

  let { view }: { view: Extract<View, { name: "history" }> } = $props();
  const item = $derived(view.item ?? null);

  const PAGE = 100;
  let entries = $state.raw<PlayEntry[]>([]);
  let total = $state<number | null>(null);
  let accounts = $state<StatAccount[]>([]);
  let devices = $state<Map<number, StatDevice>>(new Map());
  let sections = $state<Section[]>([]);
  let error = $state<string | null>(null);
  let loading = false;
  /** Numéro de la liste demandée : la réponse d'un choix précédent est ignorée. */
  let asked = 0;
  let from = 0;

  // ---------------- Tri, en cliquant sur une colonne ----------------
  // Plex donne les lectures de la plus récente à la plus ancienne, page par page. Pour tout autre ordre, la liste
  // entière est lue d'abord : trier les seules lignes déjà arrivées placerait mal les autres.
  const COLUMNS: { id: HistoryColumn; label: string }[] = [
    { id: "kind", label: t("history.kind") },
    { id: "what", label: t("history.title") },
    { id: "user", label: t("dashboard.unknownUser") },
    { id: "device", label: t("history.device") },
    { id: "platform", label: t("history.platform") },
    { id: "when", label: t("history.when") },
  ];
  const sort = $derived(view.sort ?? { by: "when" as HistoryColumn, desc: true });
  const newestFirst = $derived(sort.by === "when" && sort.desc);
  const complete = $derived(total !== null && entries.length >= total);
  /** Lignes affichées d'une liste entière : la suite vient en descendant. */
  let shown = $state(PAGE);

  const order = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const rows = $derived.by(() => {
    if (newestFirst) return entries;
    if (!complete) return [];
    const { by, desc } = sort;
    if (by === "when") return [...entries].reverse();
    const text = { kind: kindOf, what: label, user: (e: PlayEntry) => nameOf(e.accountId), device: (e: PlayEntry) => devices.get(e.deviceId)?.name ?? "", platform: (e: PlayEntry) => devices.get(e.deviceId)?.platform ?? "" }[by];
    // À égalité, la plus récente d'abord, dans les deux sens.
    return entries
      .map((e) => ({ e, k: text(e) }))
      .sort((a, b) => (desc ? order.compare(b.k, a.k) : order.compare(a.k, b.k)))
      .map((r) => r.e);
  });
  const visible = $derived(newestFirst ? rows : rows.slice(0, shown));

  function sortBy(by: HistoryColumn) {
    // Premier clic : de A à Z, ou la plus récente d'abord ; le suivant inverse.
    view.sort = { by, desc: sort.by === by ? !sort.desc : by === "when" };
    shown = PAGE;
    if (!complete) more();
  }

  async function more() {
    if (loading) return;
    if (complete) {
      shown += PAGE;
      return;
    }
    loading = true;
    const mine = asked;
    try {
      do {
        const size = newestFirst ? PAGE : 500;
        const h = await api.history({ since: from, account: view.account ?? null, section: view.section ?? null, item: item?.key ?? null, start: entries.length, size });
        if (mine !== asked) return;
        if (!entries.length) {
          accounts = h.accounts;
          devices = new Map(h.devices.map((d) => [d.id, d]));
        }
        // Une page vide : il n'y a plus rien, même si des titres supprimés entre-temps faussent le total.
        total = h.entries.length ? h.total : entries.length;
        entries = [...entries, ...h.entries];
        error = null;
      } while (!newestFirst && !complete);
    } catch (e) {
      if (mine === asked) error = errorText(e);
    } finally {
      if (mine === asked) loading = false;
    }
  }

  function reload() {
    asked++;
    loading = false;
    entries = [];
    total = null;
    error = null;
    shown = PAGE;
    from = since(view.period);
    more();
  }

  onMount(() => {
    reload();
    if (!item) api.serverSections().then((s) => (sections = s), () => {});
  });

  /** Suite de la liste, à l'approche du bas de la page. */
  function tail(el: HTMLElement) {
    const io = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && more(), { rootMargin: "600px" });
    io.observe(el);
    return { destroy: () => io.disconnect() };
  }

  // Les choix sont gardés dans la page ouverte : on les retrouve au retour d'une fiche.
  const userOptions = $derived([{ value: "all", label: t("dashboard.allUsers") }, ...accounts.filter((a) => a.name).map((a) => ({ value: String(a.id), label: a.name }))]);
  const sectionOptions = $derived([{ value: "all", label: t("history.allLibraries") }, ...sections.map((s) => ({ value: s.key, label: s.title }))]);

  const nameOf = (id: number) => accounts.find((a) => a.id === id)?.name || t("dashboard.unknownUser");
  const KIND: Record<string, string> = { movie: t("history.movie"), episode: t("history.episode"), track: t("history.track"), clip: t("history.clip"), photo: t("history.photo") };
  const kindOf = (e: PlayEntry) => KIND[e.kind] ?? e.kind;
  const two = (n: number) => String(n).padStart(2, "0");

  function label(e: PlayEntry) {
    const number = e.kind === "episode" && e.season !== null && e.episode !== null ? `S${two(e.season)}E${two(e.episode)}` : null;
    const album = e.kind === "track" ? e.parentTitle : null;
    return [e.grandparentTitle, album, number, e.title].filter(Boolean).join(" · ");
  }

  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  /** Un titre supprimé n'a plus de fiche ; un morceau non plus. En mode unifié, la clé n'est pas celle du titre réuni. */
  const opens = (e: PlayEntry) => !!e.ratingKey && !nav.unified && ["movie", "episode"].includes(e.kind);
</script>

<div class="page">
  {#if !nav.admin}
    <p class="muted">{t("settings.menu.locked")}</p>
  {:else}
    <header class="head">
      <div class="name">
        <!-- Téléphone : le nom de la page est déjà dans l'en-tête. -->
        {#if item || !device.phone}<h2>{item ? item.title : t("dashboard.history")}</h2>{/if}
        <span class="muted" aria-live="polite">{total === null ? "" : t("dashboard.plays", { count: total })}</span>
      </div>
      <div class="filters">
        {#if !item}
          <div class="filter"><TrackSelect value={view.section ?? "all"} label={t("history.allLibraries")} options={sectionOptions} onchange={(v) => ((view.section = v === "all" ? null : String(v)), reload())} /></div>
        {/if}
        <div class="filter"><TrackSelect value={String(view.account ?? "all")} label={t("dashboard.allUsers")} options={userOptions} onchange={(v) => ((view.account = v === "all" ? null : Number(v)), reload())} /></div>
        <div class="filter"><TrackSelect value={view.period} label={t("dashboard.period")} options={periodOptions} onchange={(v) => ((view.period = v as Period), reload())} /></div>
      </div>
    </header>

    {#if item && item.plays !== undefined && total !== null && item.plays > total && view.period === item.period && (view.account ?? null) === item.account}
      <p class="note"><Icon name="info" size={16} /> {t("history.fewer", { plays: item.plays, kept: total })}</p>
    {/if}

    {#if total === 0}
      <p class="muted">{t("dashboard.noData")}</p>
    {:else if entries.length}
      <table class:one={item?.kind === "movie"}>
        <thead>
          <tr>
            {#each COLUMNS as col (col.id)}
              {@const on = sort.by === col.id}
              <th class={col.id} aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined}>
                <button class:on onclick={() => sortBy(col.id)}>{col.label}{#if on}<Icon name={sort.desc ? "chevronDown" : "chevronUp"} size={14} />{/if}</button>
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each visible as e, i (i)}
            {@const played = devices.get(e.deviceId)}
            <tr>
              <td class="kind">{kindOf(e)}</td>
              <td class="what" title={label(e)}>
                {#if opens(e)}<button onclick={() => go({ name: "item", ratingKey: e.ratingKey })}>{label(e)}</button>{:else}{label(e)}{/if}
              </td>
              <td class="user" title={nameOf(e.accountId)}>{nameOf(e.accountId)}</td>
              <td class="device" title={played?.name}>{played?.name || "—"}</td>
              <td class="platform">{played?.platform || "—"}</td>
              <td class="when">{date.format(e.viewedAt * 1000)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if error}
      <ErrorCard message={error} onretry={() => ((error = null), more())} />
    {:else if !newestFirst && !complete}
      <!-- Liste entière à lire avant de la trier : longue sur un gros serveur, on dit où elle en est. -->
      <p class="muted" role="status">{total === null ? t("common.c1.loading") : t("history.sorting", { done: entries.length, total })}</p>
    {:else if total === null}
      <div class="skeleton" style:height="320px"></div>
    {:else if visible.length < total}
      <!-- Remonté à chaque page : s'il est encore à l'écran, la suivante est demandée aussitôt. -->
      {#key visible.length}<div class="skeleton" style:height="120px" use:tail></div>{/key}
    {/if}
  {/if}
</div>

<style>
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px 24px;
    margin-bottom: 18px;
  }

  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 14px;
    min-width: 0;
  }

  h2 {
    margin: 0;
  }

  .filters {
    display: flex;
    gap: 10px;
    min-width: 0;
    max-width: 100%;
  }

  .filter {
    display: flex;
    flex: 0 1 190px;
    min-width: 0;
  }

  .note {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 16px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .note :global(svg) {
    flex: none;
  }

  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: 14px;
  }

  th,
  td {
    padding: 10px 14px;
    overflow: hidden;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  th {
    color: var(--text-faint);
    font-size: 12px;
    font-weight: 600;
  }

  th button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    margin: -6px -8px;
    padding: 6px 8px;
    border: none;
    border-radius: 999px;
    background: none;
    color: inherit;
    font: inherit;
  }

  th button:hover {
    background: #ffffff0f;
    color: var(--text);
  }

  th button.on {
    color: var(--accent);
  }

  th button :global(svg) {
    flex: none;
  }

  tbody tr {
    border-top: 1px solid var(--border);
  }

  tbody tr:hover {
    background: #ffffff08;
  }

  td {
    color: var(--text-dim);
  }

  td.what,
  table.one td.user {
    color: var(--text);
  }

  td.what button {
    max-width: 100%;
    padding: 0;
    overflow: hidden;
    border: none;
    background: none;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  td.what button:hover {
    text-decoration: underline;
  }

  .kind {
    width: 100px;
  }

  .user,
  .device {
    width: 14%;
  }

  .platform {
    width: 120px;
  }

  .when {
    width: 190px;
  }

  /* Un film : son titre est déjà en haut de la page. */
  .one .kind,
  .one .what {
    display: none;
  }

  .one .user,
  .one .device {
    width: auto;
  }

  /* Téléphone : deux lignes par lecture, sans en-tête de colonnes ; les choix sur toute la largeur. */
  :global(html.phone) .head,
  :global(html.phone) .filters {
    width: 100%;
  }

  :global(html.phone) .filters {
    flex-wrap: wrap;
  }

  :global(html.phone) .filter {
    flex: 1 1 40%;
  }

  :global(html.phone) thead {
    display: none;
  }

  :global(html.phone) table,
  :global(html.phone) tbody {
    display: block;
  }

  :global(html.phone) tr {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;
    padding: 10px 0;
  }

  :global(html.phone) td {
    width: auto;
    max-width: 100%;
    padding: 0;
    font-size: 13px;
  }

  :global(html.phone) td.what {
    flex: 1 0 100%;
    font-size: 15px;
  }

  :global(html.phone) td.kind,
  :global(html.phone) td.platform {
    display: none;
  }
</style>
