<script lang="ts">
  import ErrorCard from "./ErrorCard.svelte";
  import { onDestroy, onMount } from "svelte";
  import { api, errorText, formatClock, type Section, type ServerSession } from "../lib/api";
  import { closeOnBack, nav, toast } from "../lib/nav.svelte";
  import { expectChanges } from "../lib/libraryWatch";
  import Icon from "./Icon.svelte";
  import ServerStats from "./ServerStats.svelte";
  import JellyfinOverview from "./JellyfinOverview.svelte";
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";

  // Tableau de bord du serveur : lectures en cours de tous les utilisateurs et entretien des bibliothèques.
  // Jellyfin et Emby : les mêmes lectures en cours (arrêt, message), puis leur propre tableau de bord
  // (JellyfinOverview) à la place des statistiques et des bibliothèques de Plex.
  const jellyfin = nav.serverKind === "jellyfin";
  let sessions = $state<ServerSession[] | null>(null);
  let sections = $state<Section[]>([]);
  // Ordinateur : l'entretien d'une bibliothèque est dans son menu ⋮, à gauche (LibraryMenu). Il reste ici sur téléphone
  // et tablette, sans survol, et en mode unifié, où le menu réunit les bibliothèques de plusieurs serveurs.
  const inDashboard = !jellyfin && (device.mobile || device.phone || nav.unified);
  let error = $state<string | null>(null);
  let timer: ReturnType<typeof setInterval> | undefined;
  /** Jaquettes qui n'ont pas pu se charger : on montre une icône à la place. */
  let broken = $state<Record<string, boolean>>({});

  // En direct, comme Plex Web : les lectures sont relues toutes les 3 s, et la position avance d'elle-même chaque
  // seconde pour celles en cours de lecture. Le lecteur ne donne sa position au serveur que toutes les ~10 s :
  // entre deux, le serveur renvoie une position en retard. On garde donc notre propre repère (position, instant)
  // par lecture, recalé seulement quand le serveur est en avance, ou nettement différent (retour en arrière,
  // saut dans la lecture), pause ou reprise : le temps affiché ne recule plus de quelques secondes.
  type Anchor = { pos: number; at: number; state: string };
  let anchors = new Map<string, Anchor>();
  let now = $state(Date.now());
  let clock: ReturnType<typeof setInterval> | undefined;
  const keyOf = (s: ServerSession, i: number) => s.sessionId || [i, s.user, s.title].join(":");
  const estimate = (a: Anchor, at: number) => (a.state === "playing" ? a.pos + (at - a.at) : a.pos);

  function reanchor(list: ServerSession[]) {
    const at = Date.now();
    const next = new Map<string, Anchor>();
    list.forEach((s, i) => {
      const key = keyOf(s, i);
      const old = anchors.get(key);
      const guess = old ? estimate(old, at) : NaN;
      const keep = old && old.state === s.state && s.state === "playing" && s.progressMs <= guess && guess - s.progressMs < 15000;
      next.set(key, keep ? { pos: guess, at, state: s.state } : { pos: s.progressMs, at, state: s.state });
    });
    anchors = next;
  }

  function progressOf(s: ServerSession, i: number) {
    const a = anchors.get(keyOf(s, i));
    const pos = a ? estimate(a, now) : s.progressMs;
    return Math.max(0, Math.min(s.durationMs || Infinity, pos));
  }

  /** Une demande à la fois : un serveur lent ne voit pas les demandes s'empiler toutes les trois secondes. */
  let loading = false;

  async function load() {
    // Rien à rafraîchir quand Maku n'est pas à l'écran.
    if (loading || document.hidden) return;
    loading = true;
    try {
      const list = await api.sessions();
      reanchor(list);
      sessions = list;
      error = null;
    } catch (e) {
      error = errorText(e);
    } finally {
      loading = false;
    }
  }

  async function act(action: () => Promise<void>, done: string) {
    try {
      await action();
      toast(done);
    } catch (e) {
      toast(errorText(e), true);
    }
  }

  // « Arrêter la lecture », comme dans Plex : un message s'affiche chez celui qui regarde (Plex Pass). Jellyfin et
  // Emby savent aussi envoyer un message seul, sans arrêter la lecture (`messaging`).
  let stopping = $state<ServerSession | null>(null);
  /** Hauteur du texte de chaque carte : sa jaquette prend exactement cette hauteur. */
  let textHeights = $state<number[]>([]);
  let messaging = $state(false);
  // Retour et Échap ferment la confirmation d'arrêt d'une lecture.
  $effect(() => (stopping ? closeOnBack(() => (stopping = null)) : undefined));
  let reason = $state("");
  let stopBusy = $state(false);

  async function stopSession() {
    const s = stopping;
    if (!s) return;
    stopBusy = true;
    try {
      if (messaging) {
        await api.sendMessage(s.sessionId, reason.trim());
        toast(t("dashboard.messageSent", { user: s.user }));
      } else {
        await api.stopSession(s.sessionId, reason.trim());
        toast(t("dashboard.stopped", { user: s.user }));
        setTimeout(load, 1500);
      }
      stopping = null;
      reason = "";
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      stopBusy = false;
    }
  }

  onMount(() => {
    load();
    if (inDashboard) api.serverSections().then((s) => (sections = s), () => {});
    timer = setInterval(load, 3000);
    clock = setInterval(() => (now = Date.now()), 1000);
  });

  onDestroy(() => (clearInterval(timer), clearInterval(clock)));
</script>

<div class="dash">
<div class="block wide">
<h3 class="sub">{t("dashboard.nowPlaying")}</h3>
{#if error}
  <ErrorCard message={error} onretry={() => ((error = null), load())} />
{:else if !sessions}
  <div class="skeleton" style:height="120px"></div>
{:else if !sessions.length}
  <p class="muted">{t("dashboard.nobody")}</p>
{:else}
  <div class="sessions">
    {#each sessions as s, i (i)}
      <div class="session" style:--text-height={textHeights[i] ? `${textHeights[i]}px` : null}>
        <!-- Le fond de la carte : la jaquette de ce qui est lu, floutée. -->
        {#if s.poster}<div class="session-bg" style:background-image={`url("${s.poster}")`}></div>{/if}
        <!-- Jaquette à ses vraies proportions : affiche (2:3) pour un film ou une série, carrée pour la musique ; de la
             hauteur du texte, du nom de l'utilisateur à la ligne d'informations. -->
        <div class="poster" class:square={s.music}>
          {#if s.poster && !broken[s.poster]}
            <img src={s.poster} alt="" onerror={() => (broken[s.poster ?? ""] = true)} />
          {:else}
            <Icon name={s.music ? "music" : "film"} size={28} />
          {/if}
        </div>
        <div class="body" bind:clientHeight={textHeights[i]}>
          <div class="who">
            {#if s.userThumb}<img class="avatar" src={s.userThumb} alt="" />{/if}
            <span>{s.user}</span>
          </div>
          <div class="title">{s.title}</div>
          {#if s.subtitle}<div class="muted small">{s.subtitle}</div>{/if}
          <div class="bar"><div style:width="{s.durationMs ? (progressOf(s, i) / s.durationMs) * 100 : 0}%"></div></div>
          <!-- Une seule ligne d'informations : l'état et le temps à gauche ; à droite l'appareil, le
               réseau et le mode de lecture (le débit au survol). Les boutons, réduits à leur icône, dans le coin de la carte. -->
          <div class="meta">
            <span>{s.state === "paused" ? t("dashboard.paused") : s.state === "buffering" ? t("dashboard.buffering") : t("dashboard.playing")} · {formatClock(progressOf(s, i) / 1000)} / {formatClock(s.durationMs / 1000)}</span>
            <span title={s.bandwidthKbps ? t("dashboard.bandwidth", { rate: (s.bandwidthKbps / 1000).toFixed(1) }) : undefined}>
              {[s.player, s.local ? t("dashboard.local") : t("dashboard.remote"), s.transcode ? t("dashboard.transcode") : t("dashboard.direct")].join(" · ")}
            </span>
          </div>
          {#if s.sessionId}
            <div class="foot">
              {#if jellyfin}
                <button class="btn message" onclick={() => ((stopping = s), (messaging = true), (reason = ""))} aria-label={t("dashboard.message")} title={t("dashboard.message")}><Icon name="message" size={15} /></button>
              {/if}
              <button class="btn stop" onclick={() => ((stopping = s), (messaging = false), (reason = ""))} aria-label={t("dashboard.stop")} title={t("dashboard.stop")}><Icon name="x" size={15} /></button>
            </div>
          {/if}
        </div>
      </div>
    {/each}
  </div>
{/if}

</div>

{#if jellyfin}
<JellyfinOverview />
{:else}
<ServerStats />

{#if inDashboard}
<div class="block wide">
<h3 class="sub">{t("dashboard.libraries")}</h3>
<div class="libs">
  {#each sections as s (s.key)}
    <div class="lib">
      <Icon name={s.kind === "movie" ? "film" : s.kind === "artist" ? "music" : "tv"} />
      <span class="lib-name">{s.title}</span>
      <button class="btn" onclick={() => act(() => api.libraryAction(s.key, "scan").then(expectChanges), t("dashboard.scanStarted", { title: s.title }))}>
        <Icon name="search" size={16} /> {t("dashboard.scan")}
      </button>
      <button class="btn" onclick={() => act(() => api.libraryAction(s.key, "emptyTrash"), t("dashboard.trashEmptied", { title: s.title }))} title={t("dashboard.emptyTrashHint")}>
        <Icon name="x" size={16} /> {t("dashboard.emptyTrash")}
      </button>
    </div>
  {/each}
</div>

</div>
{/if}
{/if}
</div>

{#if stopping}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="stop-backdrop" onclick={() => (stopping = null)}></div>
  <div class="stop-dialog" role="dialog" aria-modal="true" aria-label={messaging ? t("dashboard.messageTitle", { user: stopping.user }) : t("dashboard.stopTitle", { title: stopping.title })}>
    <h3>{messaging ? t("dashboard.messageTitle", { user: stopping.user }) : t("dashboard.stopTitle", { title: stopping.title })}</h3>
    <div class="stop-who">
      {#if stopping.userThumb}<img class="avatar big" src={stopping.userThumb} alt="" />{/if}
      <p>{messaging ? t("dashboard.messageQuestion", { user: stopping.user, title: stopping.title }) : t("dashboard.stopQuestion", { user: stopping.user })}</p>
    </div>
    <label class="stop-label" for="stop-reason">{t("dashboard.stopMessage", { user: stopping.user })}</label>
    <textarea id="stop-reason" bind:value={reason} rows="3" maxlength="300" placeholder={t("dashboard.stopPlaceholder")}></textarea>
    <div class="stop-actions">
      <button class="btn" onclick={() => (stopping = null)}>{t("common.c1.cancel")}</button>
      <button class="btn primary" disabled={stopBusy || (messaging && !reason.trim())} onclick={stopSession}>{messaging ? t("dashboard.messageConfirm") : t("dashboard.stopConfirm")}</button>
    </div>
  </div>
{/if}

<style>
  /* Tableau de bord en tuiles, façon Netflix : débit et historique côte à côte, le reste sur toute la largeur. */
  .dash {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    /* Deux tuiles côte à côte ont la même hauteur (voir ServerStats). */
    gap: 20px;
  }

  .dash > :global(.wide) {
    grid-column: 1 / -1;
  }

  @media (max-width: 1280px) {
    .dash {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .block {
    min-width: 0;
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #ffffff05;
  }

  .block .sub {
    margin: 0 0 14px;
  }

  .foot .btn {
    width: 34px;
    height: 34px;
    padding: 0;
  }

  .btn.stop {
    background: #c0392b33;
    color: #ff8a80;
  }

  .btn.stop:hover {
    background: #c0392b;
    color: #fff;
  }

  .stop-backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: #000a;
  }

  .stop-dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: grid;
    gap: 12px;
    width: min(480px, calc(100vw - 32px));
    padding: 22px;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg-elev) 97%, transparent);
    box-shadow: 0 24px 60px #000c;
    transform: translate(-50%, -50%);
  }

  .stop-dialog h3 {
    margin: 0;
    font-size: 19px;
  }

  .stop-who {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .stop-who p {
    margin: 0;
  }

  .avatar.big {
    width: 56px;
    height: 56px;
  }

  .stop-label {
    color: var(--text-dim);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  textarea {
    resize: vertical;
    padding: 10px 12px;
    font: inherit;
  }

  .stop-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .sub {
    margin: 8px 0 14px;
    font-size: 17px;
  }

  .sub:not(:first-child) {
    margin-top: 32px;
  }

  .small {
    font-size: 13px;
  }

  .sessions {
    display: grid;
    /* min() : sur un écran plus étroit que 420 px (téléphone), une carte prend toute la largeur. */
    grid-template-columns: repeat(auto-fill, minmax(min(480px, 100%), 1fr));
    gap: 14px;
  }

  /* isolation : le fond flouté passe sous le contenu de la carte, sans sortir d'elle. */
  .session {
    position: relative;
    display: flex;
    gap: 16px;
    padding: 16px;
    overflow: hidden;
    isolation: isolate;
    border: 1px solid #ffffff17;
    border-radius: 20px;
    background: var(--bg-elev);
  }

  .session-bg {
    position: absolute;
    z-index: -1;
    inset: -40px;
    /* Safari (iPad, Mac) ne coupe pas un calque flouté selon les coins arrondis de son cadre : il le découpe
       lui-même, au contour exact du cadre (son débord, plus le bord de 1 px). */
    clip-path: inset(40px round 19px);
    background-size: cover;
    background-position: center;
    filter: blur(40px) saturate(1.5);
    opacity: 0.35;
  }

  /* La jaquette a la hauteur du texte (mesurée), sa largeur suit ses proportions : la barre de progression prend
     ce qui reste. */
  .poster {
    display: grid;
    flex: none;
    place-items: center;
    align-self: flex-start;
    /* Avant la mesure, à peu près la bonne : trop grande, elle ferait passer le texte à la ligne, puis la carte rétrécirait. */
    height: var(--text-height, 118px);
    aspect-ratio: 2 / 3;
    color: var(--text-faint);
    overflow: hidden;
    border-radius: 8px;
    background: var(--bg-hover);
  }

  .poster.square {
    aspect-ratio: 1;
  }

  .poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* Le texte en colonne, le pied de carte poussé en bas : toutes les cartes d'une rangée ont la même hauteur,
     leurs boutons tombent donc sur la même ligne. */
  /* align-self : sans lui, le texte s'étire sur la hauteur de la jaquette, qui se règle sur la sienne — et la carte
     garde la hauteur de l'image d'origine. */
  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-self: flex-start;
    min-width: 0;
  }

  .title,
  .body > .muted {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Les boutons dans le coin en haut à droite de la carte ; le nom de l'utilisateur s'arrête avant eux. */
  .foot {
    position: absolute;
    top: 16px;
    right: 16px;
    display: flex;
    gap: 8px;
  }

  .session:has(.foot) .who {
    min-height: 34px;
    padding-right: 42px;
  }

  .session:has(.message) .who {
    padding-right: 84px;
  }

  /* Téléphone : la même carte, plus serrée, avec des boutons un peu plus grands sous le doigt. */
  :global(html.phone) .session {
    gap: 12px;
    padding: 12px;
  }

  :global(html.phone) .poster {
    width: 64px;
    height: auto;
  }

  :global(html.phone) .foot {
    top: 12px;
    right: 12px;
  }

  :global(html.phone) .foot .btn {
    width: 36px;
    height: 36px;
  }

  :global(html.phone) .session:has(.foot) .who {
    padding-right: 44px;
  }

  :global(html.phone) .session:has(.message) .who {
    padding-right: 88px;
  }

  .who {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .avatar {
    width: 20px;
    height: 20px;
    border-radius: 50%;
  }

  /* Un nom long se coupe avant les boutons, au lieu de passer dessous. */
  .who span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    margin-top: 4px;
    font-size: 17px;
    font-weight: 700;
  }

  .bar {
    height: 5px;
    margin: 12px 0 8px;
    overflow: hidden;
    border-radius: 2px;
    background: #ffffff1a;
  }

  /* La barre avance en continu entre deux secondes. */
  .bar div {
    height: 100%;
    background: var(--accent);
    transition: width 1s linear;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 10px;
    color: #ffffff99;
    font-size: 12px;
  }

  .libs {
    display: grid;
    gap: 8px;
  }

  .lib {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
  }

  .lib-name {
    flex: 1;
    min-width: 140px;
    font-weight: 600;
  }

  .lib .btn {
    height: 34px;
    padding: 0 12px;
    font-size: 13px;
  }
</style>
