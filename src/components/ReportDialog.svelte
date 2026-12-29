<script lang="ts">
  // « Signaler un problème » : ce qui ne va pas, avec un mot, envoyé à Seerr. Les signalements déjà faits sur le titre
  // sont rappelés au-dessus, avec les réponses reçues.
  import { onMount, tick } from "svelte";
  import { api, errorText, type SeerrIssue } from "../lib/api";
  import { nav, toast } from "../lib/nav.svelte";
  import { ISSUE_KINDS, issueKind, issueScope } from "../lib/issues";
  import { refreshPending } from "../lib/seerrAdmin.svelte";
  import { withReport, type ReportLine } from "../lib/playbackReport";
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";
  import ErrorCard from "./ErrorCard.svelte";
  import IssueCard from "./IssueCard.svelte";

  const target = nav.reporting!;
  const scope = issueScope(target.season, target.episode);

  let media = $state<{ mediaType: "movie" | "tv"; tmdbId: number } | null>(null);
  let known = $state<SeerrIssue[]>([]);
  let kind = $state<number | null>(null);
  let message = $state("");
  let sending = $state(false);
  let error = $state<string | null>(null);
  let dialog = $state<HTMLElement>();

  // Signalé pendant la vidéo : le relevé du lecteur, montré avant l'envoi et joint sauf avis contraire.
  const playback = target.playback;
  let lines = $state<ReportLine[]>(playback?.now ?? []);
  let reading = $state(!!playback);
  let attach = $state(true);
  const complete = playback?.rest.then((rest) => {
    lines = [...playback.now, ...rest];
    reading = false;
  });

  async function load() {
    if (media) known = await api.seerrTitleIssues(media.mediaType, media.tmdbId);
  }

  onMount(async () => {
    // Télécommande : la sélection entre dans la fenêtre, sur le premier type.
    if (device.tv) tick().then(() => dialog?.querySelector<HTMLElement>(".kinds button")?.focus({ preventScroll: true }));
    try {
      media = await api.seerrTitle(target.ratingKey);
    } catch (e) {
      error = errorText(e);
      return;
    }
    // Sans les anciens signalements, on peut quand même en faire un.
    load().catch(() => {});
  });

  function close() {
    nav.reporting = null;
  }

  async function submit() {
    if (!media || kind === null) return;
    sending = true;
    error = null;
    try {
      await complete;
      // Seerr attend un message : à défaut, le type du problème.
      await api.seerrIssueCreate({ ...media, kind, season: target.season, episode: target.episode, message: withReport(message.trim() || issueKind(kind), attach ? lines : []) });
      toast(t("issues.done.sent", { title: target.title }));
      close();
      refreshPending();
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
  <div class="dialog" bind:this={dialog} onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t("issues.report")} tabindex="-1">
    <h2>{t("issues.report")}</h2>
    <p class="muted">{target.title}{scope ? ` · ${scope}` : ""}</p>

    {#if known.length}
      <strong class="label">{t("issues.already")}</strong>
      <div class="known">
        {#each known as i (i.id)}<IssueCard issue={i} onchange={() => Promise.all([load(), refreshPending()])} />{/each}
      </div>
    {/if}

    <strong class="label" id="report-kind">{t("issues.what")}</strong>
    <div class="kinds" role="radiogroup" aria-labelledby="report-kind">
      {#each ISSUE_KINDS as k (k)}
        <button class="btn" class:on={kind === k} role="radio" aria-checked={kind === k} onclick={() => (kind = k)}>{issueKind(k)}</button>
      {/each}
    </div>

    <!-- Téléviseur : le type suffit, écrire un message à la télécommande serait pénible. -->
    {#if !device.tv}
      <label class="label" for="report-message">{t("issues.message")}</label>
      <textarea id="report-message" rows="3" bind:value={message} placeholder={t("issues.messagePlaceholder")}></textarea>
    {/if}

    {#if playback}
      <section class="context" class:off={!attach}>
        <label class="attach"><input type="checkbox" bind:checked={attach} /> {t("issues.context.attach")}</label>
        <p class="muted hint">{t("issues.context.hint")}</p>
        <dl>
          {#each lines as l (l.label)}<dt>{l.label}</dt><dd>{l.value}</dd>{/each}
        </dl>
        {#if reading}<p class="muted hint" role="status">{t("issues.context.reading")}</p>{/if}
      </section>
    {/if}

    {#if error}<ErrorCard message={error} />{/if}

    <div class="actions">
      <button class="btn" onclick={close}>{t("request.cancel")}</button>
      <button class="btn primary" disabled={sending || !media || kind === null} onclick={submit}>{sending ? t("request.sending") : t("issues.send")}</button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: #000a;
  }

  .dialog {
    width: min(560px, 92vw);
    max-height: 86vh;
    padding: 8px 24px 20px;
    overflow-y: auto;
    scrollbar-width: thin;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--bg-elev);
  }

  h2 {
    margin: 12px 0 4px;
  }

  p {
    margin: 0;
  }

  .label {
    display: block;
    margin: 18px 0 8px;
    font-weight: 600;
  }

  .known {
    display: grid;
    gap: 10px;
  }

  .kinds {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }

  .kinds .btn {
    justify-content: center;
  }

  .kinds .btn.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--accent);
  }

  textarea {
    width: 100%;
    padding: 9px 12px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
    resize: vertical;
  }

  .context {
    margin-top: 18px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
  }

  .attach {
    display: flex;
    align-items: center;
    gap: 9px;
    font-weight: 600;
    cursor: pointer;
  }

  .attach input {
    width: 17px;
    height: 17px;
    accent-color: var(--accent);
  }

  .hint {
    margin: 4px 0 0;
    font-size: 13px;
  }

  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 5px 14px;
    margin: 12px 0 0;
    font-size: 13px;
    transition: opacity 0.2s;
  }

  .off dl {
    opacity: 0.4;
  }

  dt {
    color: var(--text-dim);
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  /* Toujours visibles, même quand la fenêtre défile. */
  .actions {
    position: sticky;
    bottom: -20px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin: 8px -24px -20px;
    padding: 12px 24px 20px;
    background: var(--bg-elev);
  }

  :global(html.phone) .kinds {
    grid-template-columns: 1fr 1fr;
  }

  :global(html.tv) .dialog {
    max-height: 78vh;
  }
</style>
