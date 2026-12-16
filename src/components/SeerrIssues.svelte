<script lang="ts">
  // Signalements de tous les utilisateurs (Admin › Demandes › Signalements) : y répondre, les clore ou les rouvrir.
  import { api, errorText, type SeerrIssue } from "../lib/api";
  import { toast } from "../lib/nav.svelte";
  import { refreshPending } from "../lib/seerrAdmin.svelte";
  import { t } from "../lib/i18n";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";
  import IssueCard from "./IssueCard.svelte";

  const PAGE = 20;
  let filter = $state<"open" | "resolved">("open");
  let list = $state<SeerrIssue[] | null>(null);
  let total = $state(0);
  let error = $state<string | null>(null);
  let more = $state(false);

  async function load(count = PAGE) {
    const wanted = filter;
    try {
      const page = await api.seerrIssues(wanted, 0, Math.max(count, PAGE));
      // Réponse d'un filtre quitté entre-temps.
      if (wanted !== filter) return;
      list = page.results;
      total = page.total;
      error = null;
    } catch (e) {
      error = errorText(e);
    }
  }

  $effect(() => {
    void filter;
    list = null;
    load();
  });

  async function loadMore() {
    if (!list) return;
    more = true;
    try {
      const page = await api.seerrIssues(filter, list.length, PAGE);
      list = [...list, ...page.results];
      total = page.total;
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      more = false;
    }
  }
</script>

<div class="filters" role="group" aria-label={t("issues.title")}>
  {#each ["open", "resolved"] as const as f (f)}
    <button class="btn" class:on={filter === f} aria-pressed={filter === f} onclick={() => (filter = f)}>{t(f === "open" ? "issues.tabOpen" : "issues.tabClosed")}</button>
  {/each}
</div>

{#if error}
  <ErrorCard message={error} onretry={() => load(list?.length)} />
{:else if !list}
  <div class="list">{#each [0, 1] as i (i)}<div class="skeleton" style:height="150px" style:border-radius="16px"></div>{/each}</div>
{:else if !list.length}
  <div class="empty"><Icon name="checkCircle" size={34} /><p>{t(filter === "open" ? "issues.emptyOpen" : "issues.emptyClosed")}</p></div>
{:else}
  <div class="list">
    {#each list as i (i.id)}<IssueCard issue={i} onchange={() => Promise.all([load(list?.length), refreshPending()])} />{/each}
  </div>
  {#if list.length < total}
    <div class="more"><button class="btn" disabled={more} onclick={loadMore}>{t("requests.more", { count: total - list.length })}</button></div>
  {/if}
{/if}

<style>
  .filters {
    display: flex;
    gap: 8px;
    margin-bottom: 14px;
  }

  .filters .on {
    border-color: var(--accent);
    color: var(--accent);
  }

  .list {
    display: grid;
    gap: 14px;
  }

  .empty {
    display: grid;
    justify-items: center;
    gap: 10px;
    padding: 60px 20px;
    border: 1px dashed var(--border);
    border-radius: 16px;
    color: var(--text-faint);
    text-align: center;
  }

  .empty p {
    margin: 0;
    color: var(--text-dim);
  }

  .more {
    display: flex;
    justify-content: center;
    margin: 18px 0 8px;
  }
</style>
