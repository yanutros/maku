<script lang="ts">
  // Tableau de bord d'un serveur Jellyfin ou Emby (administrateur), sous les lectures en cours : le serveur (nom,
  // version, actualisation de toutes les médiathèques, redémarrage, extinction), ses titres, l'activité des comptes,
  // les alertes (extensions, mises à jour, redémarrage en attente) et ses dossiers avec la place sur leur disque.
  // Chaque bloc est une tuile du tableau de bord (voir ServerDashboard), comme ceux de Plex.
  import { onDestroy, onMount } from "svelte";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon, { type IconName } from "./Icon.svelte";
  import { api, errorText, type ActivityEntry, type ServerOverview } from "../lib/api";
  import { closeOnBack, toast } from "../lib/nav.svelte";
  import { ago, bytes } from "../lib/seerrAdmin.svelte";
  import { locale, t } from "../lib/i18n";

  let overview = $state<ServerOverview | null>(null);
  let overviewError = $state<string | null>(null);
  let activity = $state<{ recent: ActivityEntry[]; alerts: ActivityEntry[] } | null>(null);
  let activityError = $state<string | null>(null);
  let timer: ReturnType<typeof setInterval> | undefined;

  async function loadOverview() {
    try {
      overview = await api.serverOverview();
      overviewError = null;
    } catch (e) {
      overviewError = errorText(e);
    }
  }

  async function loadActivity() {
    if (document.hidden) return;
    try {
      activity = await api.serverActivity();
      activityError = null;
    } catch (e) {
      activityError = errorText(e);
    }
  }

  onMount(() => {
    api.session().then((s) => (brand = s.serverBrand || "Jellyfin"), () => {});
    loadOverview();
    loadActivity();
    // L'activité et les alertes se relisent d'elles-mêmes, comme le tableau de bord du serveur.
    timer = setInterval(loadActivity, 30_000);
  });
  onDestroy(() => clearInterval(timer));

  /** « Jellyfin » ou « Emby », dans les textes. */
  let brand = $state("Jellyfin");

  let refreshing = $state(false);
  async function refreshAll() {
    refreshing = true;
    try {
      await api.refreshLibraries();
      toast(t("admin.server.refreshStarted"));
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      refreshing = false;
    }
  }

  // Redémarrer ou éteindre : toujours après une confirmation (les lectures en cours sont coupées).
  let confirming = $state<"restart" | "shutdown" | null>(null);
  $effect(() => (confirming ? closeOnBack(() => (confirming = null)) : undefined));
  let busy = $state(false);

  async function confirmPower() {
    const action = confirming;
    if (!action) return;
    busy = true;
    try {
      await (action === "restart" ? api.restartServer() : api.shutdownServer());
      toast(t(action === "restart" ? "admin.server.restarting" : "admin.server.shuttingDown", { brand }));
      confirming = null;
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      busy = false;
    }
  }

  const COUNTS: { key: keyof ServerOverview["counts"]; label: string; icon: IconName }[] = [
    { key: "movies", label: t("admin.server.movies"), icon: "film" },
    { key: "series", label: t("admin.server.series"), icon: "tv" },
    { key: "episodes", label: t("admin.server.episodes"), icon: "play" },
    { key: "albums", label: t("admin.server.albums"), icon: "music" },
    { key: "songs", label: t("admin.server.songs"), icon: "audio" },
  ];

  /** Icône d'une ligne du journal, d'après son type. */
  function entryIcon(e: ActivityEntry): IconName {
    if (e.severity === "Error" || e.severity === "Warning" || /Fail/i.test(e.kind)) return "alert";
    if (/Plugin|Package/i.test(e.kind)) return "download";
    if (/Session|Authentication|Login/i.test(e.kind)) return "user";
    if (/Playback|VideoPlayback|AudioPlayback/i.test(e.kind)) return "play";
    if (/Task/i.test(e.kind)) return "clock";
    return "info";
  }

  const iso = (ms: number) => new Date(ms).toISOString();
  const fmt = (n: number) => n.toLocaleString(locale);
</script>

<!-- ---------- Le serveur ---------- -->
<div class="block">
  <h3 class="sub">{t("admin.server.title")}</h3>
  {#if overviewError}
    <ErrorCard message={overviewError} onretry={() => ((overviewError = null), loadOverview())} />
  {:else if !overview}
    <div class="skeleton" style:height="160px"></div>
  {:else}
    <dl class="facts">
      <dt>{t("admin.server.name")}</dt><dd>{overview.name}</dd>
      <dt>{t("admin.server.version")}</dt><dd>{brand} {overview.version}</dd>
      {#if overview.os}<dt>{t("admin.server.os")}</dt><dd>{overview.os}</dd>{/if}
    </dl>
    <div class="counts">
      {#each COUNTS as c (c.key)}
        <div class="count">
          <Icon name={c.icon} size={18} />
          <span class="count-label">{c.label}</span>
          <strong>{fmt(overview.counts[c.key])}</strong>
        </div>
      {/each}
    </div>
  {/if}
  <div class="actions">
    <button class="btn primary" disabled={refreshing} onclick={refreshAll}><Icon name="restart" size={16} /> {t("admin.server.refresh")}</button>
    <button class="btn danger" onclick={() => (confirming = "restart")}><Icon name="restart" size={16} /> {t("admin.server.restart")}</button>
    <button class="btn danger" onclick={() => (confirming = "shutdown")}><Icon name="power" size={16} /> {t("admin.server.shutdown")}</button>
  </div>
</div>

<!-- ---------- Activité des comptes ---------- -->
<div class="block">
  <h3 class="sub">{t("admin.server.activity")}</h3>
  {#if activityError}
    <ErrorCard message={activityError} onretry={() => ((activityError = null), loadActivity())} />
  {:else if !activity}
    <div class="skeleton" style:height="160px"></div>
  {:else if !activity.recent.length}
    <p class="muted">{t("admin.server.noActivity")}</p>
  {:else}
    <ul class="entries" aria-label={t("admin.server.activity")}>
      {#each activity.recent as e (e.id)}
        <li class="entry">
          {#if e.userThumb}<img class="who" src={e.userThumb} alt="" />{:else}<span class="who"><Icon name={entryIcon(e)} size={16} /></span>{/if}
          <span class="entry-text">
            <span class="entry-name">{e.name}</span>
            <span class="muted small">{[e.overview, ago(iso(e.dateMs), locale)].filter(Boolean).join(" · ")}</span>
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<!-- ---------- Alertes du serveur ---------- -->
<div class="block">
  <h3 class="sub">{t("admin.server.alerts")}</h3>
  {#if activityError}
    <ErrorCard message={activityError} onretry={() => ((activityError = null), loadActivity())} />
  {:else if !activity}
    <div class="skeleton" style:height="120px"></div>
  {:else}
    <ul class="entries" aria-label={t("admin.server.alerts")}>
      {#if overview?.pendingRestart}
        <li class="entry pending"><span class="who"><Icon name="restart" size={16} /></span><span class="entry-text"><span class="entry-name">{t("admin.server.pendingRestart", { brand })}</span></span></li>
      {/if}
      {#if overview?.updateAvailable}
        <li class="entry pending"><span class="who"><Icon name="download" size={16} /></span><span class="entry-text"><span class="entry-name">{t("admin.server.updateAvailable", { brand })}</span></span></li>
      {/if}
      {#each activity.alerts as e (e.id)}
        <li class="entry" class:failed={e.severity === "Error"} class:warned={e.severity === "Warning"}>
          <span class="who"><Icon name={entryIcon(e)} size={16} /></span>
          <span class="entry-text">
            <span class="entry-name">{e.name}</span>
            <span class="muted small">{[e.overview, ago(iso(e.dateMs), locale)].filter(Boolean).join(" · ")}</span>
          </span>
        </li>
      {/each}
    </ul>
    {#if !activity.alerts.length && !overview?.pendingRestart && !overview?.updateAvailable}
      <p class="muted">{t("admin.server.noAlerts")}</p>
    {/if}
  {/if}
</div>

<!-- ---------- Dossiers du serveur ---------- -->
<div class="block">
  <h3 class="sub">{t("admin.server.paths")}</h3>
  {#if overview}
    <ul class="paths">
      {#each overview.paths as p (p.id)}
        {@const total = p.usedBytes != null && p.freeBytes != null ? p.usedBytes + p.freeBytes : null}
        <li class="path">
          <span class="path-label">{t(`admin.server.path.${p.id}`)}</span>
          <code>{p.path}</code>
          {#if total}
            <div class="disk" role="meter" aria-label={t("admin.server.path." + p.id)} aria-valuemin="0" aria-valuemax={total} aria-valuenow={p.usedBytes}>
              <div style:width="{((p.usedBytes ?? 0) / total) * 100}%"></div>
            </div>
            <span class="muted small">{t("admin.server.diskUsage", { used: bytes(p.usedBytes ?? 0, locale), total: bytes(total, locale) })}</span>
          {/if}
        </li>
      {/each}
    </ul>
  {:else if !overviewError}
    <div class="skeleton" style:height="120px"></div>
  {/if}
</div>

{#if confirming}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="confirm-backdrop" onclick={() => (confirming = null)}></div>
  <div class="confirm-dialog" role="dialog" aria-modal="true" aria-label={t(confirming === "restart" ? "admin.server.restartTitle" : "admin.server.shutdownTitle", { brand })}>
    <h3>{t(confirming === "restart" ? "admin.server.restartTitle" : "admin.server.shutdownTitle", { brand })}</h3>
    <p class="muted">{t(confirming === "restart" ? "admin.server.restartText" : "admin.server.shutdownText", { brand })}</p>
    <div class="confirm-actions">
      <button class="btn" onclick={() => (confirming = null)}>{t("common.c1.cancel")}</button>
      <button class="btn danger" disabled={busy} onclick={confirmPower}>
        {t(confirming === "restart" ? "admin.server.restart" : "admin.server.shutdown")}
      </button>
    </div>
  </div>
{/if}

<style>
  /* Une tuile du tableau de bord, comme celles de ServerStats. */
  .block {
    min-width: 0;
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #ffffff05;
  }

  .sub {
    margin: 0 0 14px;
    font-size: 17px;
  }

  .small {
    font-size: 12px;
  }

  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 18px;
    margin: 0 0 16px;
  }

  .facts dt {
    color: var(--text-dim);
    font-weight: 600;
  }

  .facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .counts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
    gap: 8px;
    margin-bottom: 16px;
  }

  .count {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 2px 8px;
    padding: 10px 12px;
    border-radius: 12px;
    background: #ffffff0a;
    color: var(--text-dim);
  }

  .count-label {
    font-size: 12px;
  }

  .count strong {
    grid-column: 1 / -1;
    color: var(--text);
    font-size: 22px;
    font-variant-numeric: tabular-nums;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .actions .btn {
    height: 36px;
    padding: 0 14px;
    font-size: 13px;
  }

  .btn.danger {
    background: #c0392b33;
    color: #ff8a80;
  }

  .btn.danger:hover:not(:disabled) {
    background: #c0392b;
    color: #fff;
  }

  .entries,
  .paths {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .who {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--accent);
    object-fit: cover;
  }

  .entry.pending .who,
  .entry.warned .who {
    background: color-mix(in srgb, var(--info) 22%, transparent);
    color: var(--info);
  }

  .entry.failed .who {
    background: color-mix(in srgb, var(--danger) 22%, transparent);
    color: var(--danger);
  }

  .entry-text {
    display: grid;
    min-width: 0;
  }

  .entry-name {
    overflow-wrap: anywhere;
  }

  .path {
    display: grid;
    gap: 4px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 12px;
  }

  .path-label {
    color: var(--text-dim);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  code {
    overflow-wrap: anywhere;
    font-size: 13px;
  }

  .disk {
    height: 4px;
    margin-top: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: #ffffff1a;
  }

  .disk div {
    height: 100%;
    background: var(--ok);
  }

  .confirm-backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: #000a;
  }

  .confirm-dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: grid;
    gap: 12px;
    width: min(440px, calc(100vw - 32px));
    padding: 22px;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg-elev) 97%, transparent);
    box-shadow: 0 24px 60px #000c;
    transform: translate(-50%, -50%);
  }

  .confirm-dialog h3,
  .confirm-dialog p {
    margin: 0;
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
