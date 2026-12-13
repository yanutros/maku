<script lang="ts">
  import ErrorCard from "./ErrorCard.svelte";
  import { onMount, tick } from "svelte";
  import { api, errorText, seerrStatusLabel, type ArrOptions, type ArrServer, type SeerrMedia, type SeerrSeason } from "../lib/api";
  import { bytes } from "../lib/seerrAdmin.svelte";
  import { nav, toast } from "../lib/nav.svelte";
  import { t, locale } from "../lib/i18n";
  import { device } from "../lib/device";
  import { reveal } from "../lib/spatial";

  let { media }: { media: SeerrMedia } = $props();

  let seasons = $state<SeerrSeason[]>([]);
  let selected = $state<number[]>([]);
  let loading = $state(media.mediaType === "tv");
  let sending = $state(false);
  let error = $state<string | null>(null);

  // Saisons déjà demandées, en cours ou disponibles : non sélectionnables.
  const isLocked = (s: SeerrSeason) => s.status >= 2 && s.status !== 4;
  const available = $derived(seasons.filter((s) => s.seasonNumber > 0 && !isLocked(s)));

  // « Options avancées » de Seerr : le serveur Radarr / Sonarr, le profil de qualité et le dossier, pour les comptes
  // qui en ont le droit (Seerr ignore ceux des autres). Chaque liste part du choix par défaut de Seerr et n'est
  // montrée que s'il y a de quoi choisir ; seul ce qui a été changé est envoyé, le reste est laissé à Seerr (ses
  // règles, le profil des animés). Pas au téléviseur : une liste déroulante ne s'y parcourt pas à la télécommande.
  let servers = $state<ArrServer[]>([]);
  let options = $state<ArrOptions | null>(null);
  let defaultServer = $state<number | null>(null);
  let serverId = $state<number | null>(null);
  let profileId = $state<number | null>(null);
  let rootFolder = $state<string | null>(null);

  async function loadOptions(id: number) {
    options = null;
    const o = await api.seerrArrOptions(media.mediaType, id);
    profileId = o.activeProfileId;
    rootFolder = o.activeDirectory;
    options = o;
  }

  // Un échec ici ne bloque pas la demande : elle part sans ces options, comme avant.
  const quietly = (work: Promise<void>) => work.catch(() => {});

  onMount(() => {
    if (device.tv) return;
    quietly(
      (async () => {
        if (!(await api.seerrCanAdvanced())) return;
        // Maku ne demande pas en 4K : les serveurs 4K ne sont pas proposés.
        const list = (await api.seerrArrServers(media.mediaType)).filter((s) => !s.is4k);
        defaultServer = serverId = list.find((s) => s.isDefault)?.id ?? null;
        servers = list;
        if (serverId !== null) await loadOptions(serverId);
      })(),
    );
  });

  function changeServer(id: number) {
    serverId = id;
    quietly(loadOptions(id));
  }

  const choices = $derived({
    server: servers.length > 1,
    profile: (options?.profiles.length ?? 0) > 1,
    folder: (options?.rootFolders.length ?? 0) > 1,
  });

  /** Ce qui s'écarte du choix par défaut de Seerr ; rien si tout y est resté. */
  function chosen() {
    const o = {
      serverId: serverId !== defaultServer ? serverId : null,
      profileId: options && profileId !== options.activeProfileId ? profileId : null,
      rootFolder: options && rootFolder !== options.activeDirectory ? rootFolder : null,
    };
    return o.serverId === null && o.profileId === null && o.rootFolder === null ? null : o;
  }

  onMount(async () => {
    if (media.mediaType !== "tv") return;
    try {
      seasons = await api.seerrTvSeasons(media.tmdbId);
      selected = available.map((s) => s.seasonNumber);
    } catch (e) {
      error = errorText(e);
    } finally {
      loading = false;
    }
  });

  // Télécommande : la sélection entre dans la fenêtre dès l'ouverture, sur « Envoyer la demande » (une fois les
  // saisons chargées), sinon elle restait sur la page derrière et la fenêtre n'était jamais atteinte.
  let submitBtn = $state<HTMLButtonElement>();
  let focused = false;
  $effect(() => {
    if (!device.tv || focused || loading || !submitBtn) return;
    focused = true;
    tick().then(() => {
      const target = submitBtn && !submitBtn.disabled ? submitBtn : submitBtn?.closest(".dialog")?.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled)");
      target?.focus({ preventScroll: true });
      if (target) reveal(target);
    });
  });

  function toggle(n: number) {
    selected = selected.includes(n) ? selected.filter((x) => x !== n) : [...selected, n];
  }

  function close() {
    nav.requesting = null;
  }

  async function submit() {
    sending = true;
    error = null;
    try {
      await api.seerrRequest(media.mediaType, media.tmdbId, media.mediaType === "tv" ? selected : null, chosen());
      media.status = 2;
      toast(t("request.sent", { title: media.title }));
      close();
    } catch (e) {
      error = errorText(e);
    } finally {
      sending = false;
    }
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close}>
  <div class="dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1">
    {#if media.backdrop}<img class="hero" src={media.backdrop} alt="" />{/if}
    <div class="body">
      <h2>{t("request.title", { title: media.title })}</h2>
      {#if media.overview}<p class="muted overview">{media.overview}</p>{/if}

      {#if media.mediaType === "tv"}
        {#if loading}
          <p class="muted">{t("request.loadingSeasons")}</p>
        {:else}
          <div class="seasons-head">
            <strong>{t("request.seasons")}</strong>
            <button
              class="link"
              onclick={() =>
                (selected = selected.length === available.length ? [] : available.map((s) => s.seasonNumber))}
            >
              {selected.length === available.length ? t("request.uncheckAll") : t("request.checkAll")}
            </button>
          </div>
          <div class="seasons">
            {#each seasons as s (s.seasonNumber)}
              <label class:locked={isLocked(s)}>
                <input
                  type="checkbox"
                  class="switch"
                  disabled={isLocked(s)}
                  checked={selected.includes(s.seasonNumber)}
                  onchange={() => toggle(s.seasonNumber)}
                />
                <span>{s.name}</span>
                <span class="muted">{t("request.episodes", { count: s.episodeCount })}</span>
                {#if seerrStatusLabel(s.status)}<span class="badge">{seerrStatusLabel(s.status)}</span>{/if}
              </label>
            {/each}
          </div>
        {/if}
      {/if}

      {#if choices.server || choices.profile || choices.folder}
        <strong class="advanced">{t("request.advanced")}</strong>
        <div class="fields">
          {#if choices.server}
            <label class="field">
              <span>{t("requests.edit.server")}</span>
              <select value={serverId} onchange={(e) => changeServer(Number(e.currentTarget.value))}>
                {#each servers as s (s.id)}
                  <option value={s.id}>{s.id === defaultServer ? t("requests.edit.default", { name: s.name }) : s.name}</option>
                {/each}
              </select>
            </label>
          {/if}
          {#if choices.profile && options}
            <label class="field">
              <span>{t("requests.edit.profile")}</span>
              <select bind:value={profileId}>
                {#each options.profiles as p (p.id)}
                  <option value={p.id}>{p.id === options.activeProfileId ? t("requests.edit.default", { name: p.name }) : p.name}</option>
                {/each}
              </select>
            </label>
          {/if}
          {#if choices.folder && options}
            <label class="field wide">
              <span>{t("requests.edit.folder")}</span>
              <select bind:value={rootFolder}>
                {#each options.rootFolders as f (f.path)}
                  <option value={f.path}>{f.freeSpace !== null ? t("requests.edit.freeSpace", { path: f.path, size: bytes(f.freeSpace, locale) }) : f.path}</option>
                {/each}
              </select>
            </label>
          {/if}
        </div>
      {/if}

      {#if error}<ErrorCard message={error} />{/if}

      <div class="actions">
        <button class="btn" onclick={close}>{t("request.cancel")}</button>
        <button
          class="btn primary"
          bind:this={submitBtn}
          disabled={sending || loading || (media.mediaType === "tv" && !selected.length)}
          onclick={submit}
        >
          {sending ? t("request.sending") : t("request.submit")}
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: #000a;
    display: grid;
    place-items: center;
    z-index: 50;
  }

  .dialog {
    width: min(560px, 92vw);
    max-height: 86vh;
    scrollbar-width: thin;
    overflow-y: auto;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 12px;
  }

  .hero {
    width: 100%;
    height: 180px;
    object-fit: cover;
    display: block;
    mask-image: linear-gradient(#000 50%, transparent);
  }

  .body {
    padding: 4px 24px 20px;
  }

  h2 {
    margin: 12px 0 8px;
  }

  .overview {
    display: -webkit-box;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .seasons-head {
    display: flex;
    justify-content: space-between;
    margin: 16px 0 8px;
  }

  .link {
    background: none;
    border: none;
    color: var(--accent);
  }

  .seasons {
    display: grid;
    gap: 4px;
  }

  .advanced {
    display: block;
    margin: 18px 0 10px;
  }

  .fields {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }

  .field {
    display: grid;
    gap: 6px;
    min-width: 0;
  }

  .field.wide {
    grid-column: 1 / -1;
  }

  .field span {
    color: var(--text-dim);
    font-size: 13px;
    font-weight: 600;
  }

  .field select {
    width: 100%;
  }

  :global(html.phone) .fields {
    grid-template-columns: 1fr;
  }

  .seasons label {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border-radius: 6px;
  }

  .seasons label:hover:not(.locked) {
    background: var(--bg-hover);
  }

  .seasons label.locked {
    opacity: 0.6;
  }

  .seasons label span:nth-of-type(1) {
    flex: 1;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 20px;
  }

  /* Téléviseur : la fenêtre tient dans l'écran visible, boutons compris (elle défile avec la sélection). */
  :global(html.tv) .dialog {
    max-height: 78vh;
  }

  :global(html.tv) .hero {
    height: 130px;
  }
</style>
