<script lang="ts">
  // Utilisateurs d'un serveur Jellyfin ou Emby (administrateur) : la fiche de chaque compte (voir Accounts.svelte) règle
  // ses bibliothèques, ses livres Kavita et son droit de télécharger pour la lecture hors ligne (« Autoriser le
  // téléchargement de médias » du serveur), changés aussitôt. Les autres droits restent dans le tableau de bord du serveur.
  import { onMount } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import Accounts, { type Person } from "./Accounts.svelte";
  import BookGrants from "./BookGrants.svelte";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";
  import { errorText } from "../lib/api";
  import { BookAccess, bookPerson } from "../lib/bookAccess.svelte";
  import { t } from "../lib/i18n";
  import { nav, toast } from "../lib/nav.svelte";

  type User = { id: string; name: string; thumb: string | null; admin: boolean; disabled: boolean; canDownload: boolean; allLibraries: boolean; libraries: string[] };
  type Folder = { id: string; title: string; kind: string | null };

  let users = $state<User[] | null>(null);
  let folders = $state<Folder[]>([]);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let selected = $state<string | null>(null);

  const books = new BookAccess();
  $effect(() => void (nav.kavitaAdmin && books.load()));
  const others = $derived(books.others((users ?? []).map((u) => books.member(u.id))));

  const user = $derived(users?.find((u) => u.id === selected) ?? null);
  const other = $derived(others.find((o) => o.id === selected) ?? null);
  const opened = (u: User) => folders.filter((f) => u.allLibraries || u.libraries.includes(f.id));
  const people = $derived<Person[]>([
    ...(users ?? []).map((u) => {
      const count = books.granted(books.member(u.id)).length;
      const info = [
        ...(u.disabled ? [t("settings.users.disabled")] : []),
        ...(u.admin ? [t("settings.users.administrator")] : []),
        u.allLibraries ? t("settings.users.allLibraries") : t("settings.users.libraries", { count: opened(u).length }),
        ...(count ? [t("settings.users.booksCount", { count })] : []),
      ];
      return { id: u.id, name: u.name, thumb: u.thumb, info: info.join(" · "), books: count };
    }),
    ...others.map((o) => bookPerson(books, o)),
  ]);

  async function load() {
    try {
      [users, folders] = await Promise.all([invoke<User[]>("jellyfin_users"), invoke<Folder[]>("jellyfin_access_folders")]);
      error = null;
    } catch (e) {
      error = errorText(e);
    }
  }
  onMount(load);

  /** Change le compte tout de suite, puis sur le serveur ; refusé, il revient comme avant. */
  async function change(u: User, next: Partial<User>, send: () => Promise<unknown>) {
    const before = { ...u, libraries: [...u.libraries] };
    Object.assign(u, next);
    busy = true;
    try {
      await send();
      toast(t("settings.users.saved"));
    } catch (e) {
      Object.assign(u, before);
      toast(errorText(e), true);
    } finally {
      busy = false;
    }
  }

  const setDownload = (u: User, allowed: boolean) => change(u, { canDownload: allowed }, () => invoke("jellyfin_user_download", { userId: u.id, allowed }));

  function setLibraries(u: User, all: boolean, ids: string[]) {
    return change(u, { allLibraries: all, libraries: ids }, () => invoke("jellyfin_user_libraries", { userId: u.id, all, libraryIds: ids }));
  }

  function toggle(u: User, folder: Folder) {
    const now = opened(u).map((f) => f.id);
    setLibraries(u, false, now.includes(folder.id) ? now.filter((id) => id !== folder.id) : [...now, folder.id]);
  }

  const kindIcon = (k: string | null) => (k === "movies" ? "film" : k === "tvshows" ? "tv" : k === "music" ? "music" : k === "books" ? "book" : "library");
</script>

{#if error}
  <ErrorCard message={error} onretry={() => ((error = null), load())} />
{:else if !users}
  <div class="skeleton" style:flex="1" style:min-height="320px"></div>
{:else}
  <Accounts
    {people}
    bind:selected
    withBooks={nav.kavitaAdmin}
    subtitle={user
      ? [t(user.admin ? "settings.users.administrator" : "settings.users.member"), ...(user.disabled ? [t("settings.users.disabled")] : [])].join(" · ")
      : other?.gone
        ? t("books.access.gone")
        : undefined}
  >
    {#snippet detail()}
      {#if user}
        <section>
          <h3>{t("settings.users.tabLibraries")}</h3>
          <div class="tiles" role="group" aria-label={t("settings.users.librariesOf", { name: user.name })}>
            <label class="tile all" class:on={user.allLibraries}>
              <Icon name="star" size={18} />
              <span class="tile-text">{t("settings.users.allLibraries")}<small>{t("settings.users.allLibrariesHint")}</small></span>
              <input type="checkbox" class="switch" checked={user.allLibraries} disabled={busy} onchange={(e) => setLibraries(user!, e.currentTarget.checked, folders.map((f) => f.id))} />
            </label>
            {#each folders as f (f.id)}
              {@const on = user.allLibraries || user.libraries.includes(f.id)}
              <label class="tile" class:on>
                <Icon name={kindIcon(f.kind)} size={18} />
                <span class="tile-text">{f.title}</span>
                <input type="checkbox" class="switch" checked={on} disabled={busy} onchange={() => toggle(user!, f)} />
              </label>
            {/each}
          </div>
        </section>
        {#if nav.kavitaAdmin && (!books.data || books.member(user.id) || (user.admin && books.data.members?.length))}
          <BookGrants {books} id={books.member(user.id)} name={user.name} />
        {/if}
        <div class="cards">
          <section>
            <h3>{t("settings.users.tabPermissions")}</h3>
            <label class="line">
              <span class="line-text">{t("settings.users.allowSync")}<small>{t("settings.users.allowSyncHint")}</small></span>
              <input type="checkbox" class="switch" checked={user.canDownload} disabled={busy} onchange={(e) => setDownload(user!, e.currentTarget.checked)} />
            </label>
            <p class="muted small note">{t("settings.users.jellyfinHint")}</p>
          </section>
        </div>
      {:else if other}
        <BookGrants {books} id={other.id} name={other.name} />
      {/if}
    {/snippet}
  </Accounts>
{/if}

<style>
  .all {
    grid-column: 1 / -1;
  }

  .note {
    margin: 8px 0 0;
  }
</style>
