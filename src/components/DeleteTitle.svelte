<script lang="ts">
  import { onMount } from "svelte";
  import { api, errorText, type Item } from "../lib/api";
  import { back, closeOnBack, nav, reload, toast } from "../lib/nav.svelte";
  import { seesQuality } from "../lib/quality.svelte";
  import { placedTracks, replaceIn, type Placed } from "../lib/replaceTrack";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";
  import QualityBadge from "./QualityBadge.svelte";
  import { t } from "../lib/i18n";

  /**
   * Confirmation avant de supprimer un morceau, un album (leurs fichiers partent du disque du serveur) ou une playlist.
   * « Annuler » est choisi d'office : Entrée ne supprime rien. Un morceau rangé dans des playlists en disparaîtrait : elles
   * sont nommées, et un autre fichier du même morceau peut y prendre sa place avant la suppression.
   */
  const item = nav.deleting!;
  const texts = {
    track: { title: t("deleteTitle.track"), text: t("deleteTitle.trackText", { title: item.title }) },
    album: { title: t("deleteTitle.album"), text: t("deleteTitle.albumText", { title: item.title }) },
    playlist: { title: t("deleteTitle.playlist"), text: t("deleteTitle.playlistText", { title: item.title }) },
  }[item.kind as "track" | "album" | "playlist"];

  let busy = $state(false);
  let error = $state<string | null>(null);
  let cancel = $state<HTMLButtonElement>();
  /** Les morceaux rangés dans des playlists ; rien tant qu'on les cherche. */
  let placed = $state<Placed[] | null>(item.kind === "playlist" ? [] : null);
  let unread = $state(false);
  /** Le remplaçant choisi pour chaque morceau. */
  let by = $state<Record<string, Item | null>>({});
  const replacing = $derived((placed ?? []).filter((p) => by[p.track.ratingKey]));

  onMount(async () => {
    cancel?.focus();
    if (placed) return;
    try {
      const found = await placedTracks(item);
      by = Object.fromEntries(found.map((p) => [p.track.ratingKey, p.sure ? p.choices[0] : null]));
      placed = found;
    } catch {
      unread = true;
      placed = [];
    }
  });
  const time = (ms: number | null) => (ms ? `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}` : "");

  function close() {
    if (!busy) nav.deleting = null;
  }
  $effect(() => closeOnBack(close));

  async function confirm() {
    busy = true;
    error = null;
    const swapped = replacing.length > 0;
    try {
      // Avant de supprimer : si un remplacement échoue, le fichier est toujours là.
      for (const p of replacing) for (const playlist of p.playlists) await replaceIn(playlist, p.track, by[p.track.ratingKey]!);
    } catch (e) {
      error = `${t("deleteTitle.replaceFailed")} ${errorText(e)}`;
      busy = false;
      return;
    }
    if (swapped) placed = placed!.filter((p) => !by[p.track.ratingKey]);
    try {
      await api.deleteTitle(item.ratingKey);
    } catch (e) {
      error = errorText(e);
      busy = false;
      // La playlist affichée derrière a déjà changé.
      if (swapped) reload();
      return;
    }
    nav.deleting = null;
    toast(t(swapped ? "deleteTitle.replaced" : "deleteTitle.done", { title: item.title }));
    // Sa propre page n'existe plus ; ailleurs, la liste se relit sans lui.
    if (nav.view.name === "item" && nav.view.ratingKey === item.ratingKey) back();
    else reload();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close}></div>
{#snippet song(tr: Item)}
  <span class="cover">{#if tr.poster}<img src={tr.poster} alt="" />{:else}<Icon name="music" size={18} />{/if}</span>
  <span class="names">
    <b>{tr.title}</b>
    <span class="muted">{[tr.subtitle, tr.albumTitle, time(tr.durationMs)].filter(Boolean).join(" · ")}</span>
  </span>
  {#if seesQuality(tr)}<QualityBadge keys={tr.ratingKey} />{/if}
{/snippet}

<div class="dialog" class:wide={!!placed?.length} role="alertdialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-text">
  <h2 id="delete-title">{texts.title}</h2>
  <p id="delete-text" class="muted">{texts.text}</p>
  {#if !placed}
    <p class="muted wait" role="status">{t("deleteTitle.checking")}</p>
  {:else if unread}
    <p class="warn">{t("deleteTitle.unread")}</p>
  {:else if placed.length}
    <div class="placed">
      {#each placed as { track, playlists, choices } (track.ratingKey)}
        <section>
          <h3>{item.kind === "album" ? track.title : t("deleteTitle.inPlaylists")}</h3>
          <div class="lists">{#each playlists as p (p.ratingKey)}<span><Icon name="music" size={14} />{p.title}</span>{/each}</div>
          {#if choices.length}
            <div class="choices" role="radiogroup" aria-label={`${t("deleteTitle.replaceBy")} (${track.title})`}>
              <span class="muted by">{t("deleteTitle.replaceBy")}</span>
              <!-- Un album peut avoir beaucoup de morceaux : le meilleur choix de chacun. -->
              {#each item.kind === "album" ? choices.slice(0, 1) : choices as choice (choice.ratingKey)}
                {@const on = by[track.ratingKey]?.ratingKey === choice.ratingKey}
                <button class="choice" class:on role="radio" aria-checked={on} disabled={busy} onclick={() => (by[track.ratingKey] = choice)}>{@render song(choice)}</button>
              {/each}
              <button class="choice none" class:on={!by[track.ratingKey]} role="radio" aria-checked={!by[track.ratingKey]} disabled={busy} onclick={() => (by[track.ratingKey] = null)}>{t("deleteTitle.keepOut")}</button>
            </div>
          {:else}
            <p class="muted">{t("deleteTitle.noChoice")}</p>
          {/if}
        </section>
      {/each}
    </div>
  {/if}
  {#if error}<ErrorCard message={error} />{/if}
  <div class="actions">
    <button class="btn" bind:this={cancel} disabled={busy} onclick={close}>{t("common.c1.cancel")}</button>
    <button class="btn danger" disabled={busy || !placed} onclick={confirm}>{t(replacing.length ? "deleteTitle.replaceConfirm" : "deleteTitle.confirm")}</button>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: #000a;
  }

  .dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(440px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);
    padding: 22px;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg-elev) 97%, transparent);
    box-shadow: 0 24px 60px #000c;
    transform: translate(-50%, -50%);
  }

  .dialog.wide {
    width: min(540px, calc(100vw - 32px));
  }

  /* Les morceaux défilent ; le titre et les boutons restent. */
  .placed {
    display: grid;
    gap: 20px;
    min-height: 0;
    overflow-y: auto;
  }

  section {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  h3 {
    margin: 0;
    font-size: 15px;
  }

  .lists {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .lists span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 5px 12px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    font-size: 13px;
    font-weight: 600;
  }

  .choices {
    display: grid;
    gap: 6px;
  }

  .by {
    font-size: 13px;
  }

  .choice {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: 40px;
    padding: 6px 14px 6px 6px;
    border: 1px solid transparent;
    border-radius: 999px;
    background: #ffffff0d;
    color: var(--text);
    text-align: left;
  }

  .choice.none {
    padding-left: 18px;
  }

  .choice:hover:not(:disabled) {
    background: #ffffff1a;
  }

  .choice.on {
    border-color: var(--accent);
  }

  .cover {
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 40px;
    overflow: hidden;
    border-radius: 50%;
    background: #ffffff14;
  }

  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .names {
    display: grid;
    flex: 1;
    min-width: 0;
  }

  .names > * {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .names .muted {
    font-size: 13px;
  }

  .warn {
    color: var(--warn);
  }

  h2 {
    margin: 0;
    font-size: 21px;
  }

  p {
    margin: 0;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 6px;
  }

  .danger {
    color: var(--danger);
  }
</style>
