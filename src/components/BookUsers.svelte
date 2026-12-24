<script lang="ts">
  // Admin › Livres : seulement pour qui gère le Kavita de Maku Server sans administrer le serveur ouvert dans Maku. Les
  // autres règlent les livres dans la fiche de chaque compte (Dashboard › Utilisateurs).
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { BookAccess, bookPerson } from "../lib/bookAccess.svelte";
  import { t } from "../lib/i18n";
  import Accounts from "./Accounts.svelte";
  import BookGrants from "./BookGrants.svelte";
  import ErrorCard from "./ErrorCard.svelte";

  const books = new BookAccess();
  let selected = $state<string | null>(null);
  /** Serveur Plex : le relais ne donne pas ses utilisateurs, plex.tv si. */
  let friends = $state<{ id: string; name: string; gone: boolean }[]>([]);
  const others = $derived([...friends, ...books.others(friends.map((f) => f.id))]);
  const other = $derived(others.find((o) => o.id === selected) ?? null);
  onMount(async () => {
    await books.load();
    if (books.data?.members !== null) return;
    const users = await invoke<{ userId: number; name: string }[]>("plex_users").catch(() => []);
    friends = users.map((u) => ({ id: `plex:${u.userId}`, name: u.name, gone: false }));
  });
</script>

{#if books.error}
  <ErrorCard message={books.error} onretry={books.load} />
{:else if !books.data}
  <div class="skeleton" style:flex="1" style:min-height="320px"></div>
{:else}
  <Accounts people={others.map((o) => bookPerson(books, o))} bind:selected subtitle={other?.gone ? t("books.access.gone") : undefined}>
    {#snippet detail()}
      {#if other}<BookGrants {books} id={other.id} name={other.name} />{/if}
    {/snippet}
  </Accounts>
{/if}
