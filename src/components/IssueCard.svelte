<script lang="ts">
  // Un signalement : ce qui ne va pas, les messages échangés, et de quoi répondre, modifier, supprimer, clore ou
  // rouvrir. Ce que le compte peut modifier ou supprimer vient du moteur, d'après les règles de Seerr.
  import { api, errorText, type SeerrIssue } from "../lib/api";
  import { go, toast } from "../lib/nav.svelte";
  import { ago } from "../lib/seerrAdmin.svelte";
  import { issueKind, issueScope } from "../lib/issues";
  import { device } from "../lib/device";
  import { locale, t } from "../lib/i18n";
  import Icon from "./Icon.svelte";

  let { issue, onchange }: { issue: SeerrIssue; onchange: () => Promise<unknown> } = $props();

  let reply = $state("");
  let busy = $state(false);
  /** Message en cours de modification, et son nouveau texte. */
  let editing = $state<number | null>(null);
  let draft = $state("");
  /** Suppression qui attend sa confirmation : une réponse (son identifiant), ou tout le signalement. */
  let confirming = $state<number | "issue" | null>(null);
  const scope = $derived(issueScope(issue.season, issue.episode));

  async function act(run: () => Promise<unknown>, done: string) {
    busy = true;
    try {
      await run();
      editing = confirming = null;
      toast(done);
      await onchange();
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      busy = false;
    }
  }

  const send = () =>
    act(async () => {
      await api.seerrIssueComment(issue.id, reply.trim());
      reply = "";
    }, t("issues.done.replied"));
  const save = (id: number) => act(() => api.seerrIssueCommentEdit(id, draft.trim()), t("issues.done.edited"));
  const removeReply = (id: number) => act(() => api.seerrIssueCommentDelete(id), t("issues.done.replyDeleted"));
  const remove = () => act(() => api.seerrIssueDelete(issue.id), t("issues.done.deleted"));

  function edit(id: number, message: string) {
    confirming = null;
    editing = id;
    draft = message;
  }
  // Un mot écrit part avec la clôture : « Corrigé, merci » puis « Clore » en un geste.
  const resolve = (resolved: boolean) =>
    act(async () => {
      if (reply.trim()) await api.seerrIssueComment(issue.id, reply.trim());
      reply = "";
      await api.seerrIssueResolve(issue.id, resolved);
    }, t(resolved ? "issues.done.closed" : "issues.done.reopened"));
</script>

<article class="issue" class:busy>
  {#if issue.media}
    <button class="poster" onclick={() => go({ name: "seerr", mediaType: issue.media!.mediaType, tmdbId: issue.media!.tmdbId })} aria-label={issue.media.title}>
      {#if issue.media.poster}<img src={issue.media.poster} alt="" loading="lazy" />{:else}<Icon name="film" size={24} />{/if}
    </button>
  {/if}
  <div class="main">
    <div class="head">
      <span class="kind">{issueKind(issue.kind)}</span>
      {#if scope}<span class="muted">{scope}</span>{/if}
      <span class="state" class:closed={issue.resolved}>{t(issue.resolved ? "issues.closed" : "issues.open")}</span>
    </div>
    {#if issue.media}<div class="title">{issue.media.title}</div>{/if}
    {#each issue.comments as c (c.id)}
      <div class="comment">
        <div class="who">
          <span class="muted small">{c.user?.name ?? ""} · {ago(c.createdAt, locale)}</span>
          <!-- Téléviseur : on y lit et on y clôt, on n'y écrit pas. -->
          {#if !device.tv && editing !== c.id && confirming !== c.id}
            {#if c.editable}<button class="tool" disabled={busy} onclick={() => edit(c.id, c.message)} aria-label={t("issues.edit")} title={t("issues.edit")}><Icon name="edit" size={15} /></button>{/if}
            {#if c.deletable}<button class="tool del" disabled={busy} onclick={() => (confirming = c.id)} aria-label={t("issues.deleteReply")} title={t("issues.deleteReply")}><Icon name="trash" size={15} /></button>{/if}
          {/if}
        </div>
        {#if editing === c.id}
          <!-- svelte-ignore a11y_autofocus -->
          <textarea
            rows="2"
            autofocus
            bind:value={draft}
            aria-label={t("issues.edit")}
            onkeydown={(e) => {
              // Échap abandonne la modification, sans fermer la fenêtre « Signaler un problème ».
              if (e.key === "Escape") {
                e.stopPropagation();
                editing = null;
              }
            }}
          ></textarea>
          <div class="actions">
            <button class="btn" disabled={busy} onclick={() => (editing = null)}>{t("request.cancel")}</button>
            <button class="btn" disabled={busy || !draft.trim() || draft.trim() === c.message} onclick={() => save(c.id)}>{t("requests.edit.save")}</button>
          </div>
        {:else}
          <p>{c.message}</p>
        {/if}
        {#if confirming === c.id}
          <div class="actions">
            <span class="confirm">{t("issues.confirmDeleteReply")}</span>
            <button class="btn" disabled={busy} onclick={() => (confirming = null)}>{t("request.cancel")}</button>
            <button class="btn danger" disabled={busy} onclick={() => removeReply(c.id)}>{t("requests.delete")}</button>
          </div>
        {/if}
      </div>
    {/each}
    {#if !device.tv}
      <textarea rows="2" bind:value={reply} placeholder={t("issues.replyPlaceholder")} aria-label={t("issues.reply")}></textarea>
    {/if}
    <div class="actions">
      {#if confirming === "issue"}
        <span class="confirm">{t("issues.confirmDelete")}</span>
        <button class="btn" disabled={busy} onclick={() => (confirming = null)}>{t("request.cancel")}</button>
        <button class="btn danger" disabled={busy} onclick={remove}>{t("requests.delete")}</button>
      {:else}
        {#if issue.deletable && !device.tv}
          <button class="btn ghost-danger" disabled={busy} onclick={() => (confirming = "issue")} aria-label={t("issues.delete")} title={t("issues.delete")}><Icon name="trash" size={16} /></button>
        {/if}
        {#if !device.tv}<button class="btn" disabled={busy || !reply.trim()} onclick={send}>{t("issues.reply")}</button>{/if}
        <button class="btn" disabled={busy} onclick={() => resolve(!issue.resolved)}>
          <Icon name={issue.resolved ? "restart" : "check"} size={16} /> {t(issue.resolved ? "issues.reopen" : "issues.close")}
        </button>
      {/if}
    </div>
  </div>
</article>

<style>
  .issue {
    display: flex;
    gap: 16px;
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #ffffff05;
    transition: opacity 0.15s;
  }

  .issue.busy {
    opacity: 0.6;
  }

  .poster {
    display: grid;
    flex: none;
    place-items: center;
    width: 64px;
    aspect-ratio: 2 / 3;
    align-self: start;
    padding: 0;
    overflow: hidden;
    border: none;
    border-radius: 10px;
    background: var(--bg-hover);
    color: var(--text-faint);
  }

  .poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .main {
    display: grid;
    flex: 1;
    gap: 8px;
    min-width: 0;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    font-size: 13px;
  }

  .kind {
    font-weight: 700;
  }

  .state {
    margin-left: auto;
    padding: 2px 9px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
    font-size: 11px;
    font-weight: 700;
  }

  .state.closed {
    background: color-mix(in srgb, var(--ok) 16%, transparent);
    color: var(--ok);
  }

  .title {
    font-size: 17px;
    font-weight: 800;
  }

  .small {
    font-size: 12px;
  }

  .who {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
  }

  .who .small {
    margin-right: 4px;
  }

  .tool {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 8px;
    background: none;
    color: var(--text-faint);
  }

  .tool:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text);
  }

  .tool.del:hover:not(:disabled),
  .btn.ghost-danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 22%, transparent);
    color: var(--danger);
  }

  /* Au doigt, des cibles plus larges. */
  :global(html.phone) .tool {
    width: 40px;
    height: 40px;
  }

  .btn.danger {
    border-color: transparent;
    background: var(--danger);
    color: #fff;
  }

  .btn.danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 85%, #fff);
  }

  .confirm {
    color: var(--danger);
    font-size: 13px;
    font-weight: 600;
  }

  .comment .actions {
    margin-top: 8px;
  }

  .comment p {
    margin: 2px 0 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  textarea {
    width: 100%;
    padding: 9px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    resize: vertical;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
