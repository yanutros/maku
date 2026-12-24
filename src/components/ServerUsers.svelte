<script lang="ts">
  // Utilisateurs du serveur Plex (administrateur), comme « Gérer l'accès à la bibliothèque » de Plex : la fiche de
  // chaque compte (voir Accounts.svelte) montre d'un coup ses bibliothèques, ses livres Kavita, ses autorisations et
  // ses restrictions. Chaque changement est envoyé aussitôt à plex.tv (plex_users.rs).
  import { onMount } from "svelte";
  import Accounts, { type Person } from "./Accounts.svelte";
  import BookGrants from "./BookGrants.svelte";
  import ErrorCard from "./ErrorCard.svelte";
  import { invoke } from "@tauri-apps/api/core";
  import Icon from "./Icon.svelte";
  import { errorText } from "../lib/api";
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";
  import { BookAccess, bookPerson } from "../lib/bookAccess.svelte";
  import { nav, toast } from "../lib/nav.svelte";

  type Library = { id: number; key: string; title: string; kind: string; shared: boolean };
  type User = {
    shareId: number;
    userId: number;
    name: string;
    username: string;
    email: string;
    thumb: string | null;
    home: boolean;
    pending: boolean;
    allLibraries: boolean;
    libraries: Library[];
    allowSync: boolean;
    allowCameraUpload: boolean;
    allowChannels: boolean;
    allowSubtitleAdmin: boolean;
    filterMovies: string;
    filterTelevision: string;
    filterMusic: string;
  };

  let users = $state<User[] | null>(null);
  let error = $state<string | null>(null);
  let selected = $state<string | null>(null);
  let busy = $state(false);
  let confirmRemove = $state(false);
  // Invitation : un compte, ses bibliothèques, le droit de télécharger.
  let inviting = $state(false);
  let who = $state("");
  let inviteLibs = $state<Library[]>([]);
  let inviteSync = $state(false);

  // Livres : l'accès au Kavita de Maku Server, connu un peu après l'ouverture de Maku.
  const books = new BookAccess();
  $effect(() => void (nav.kavitaAdmin && books.load()));
  /** Compte pour le relais (identifiant plex.tv) ; aucun si le relais est celui d'un serveur Jellyfin ou Emby. */
  const bookId = (u: User) => (u.userId && books.data?.members === null ? `plex:${u.userId}` : null);
  const others = $derived(books.others((users ?? []).map(bookId)));

  const user = $derived(users?.find((u) => String(u.shareId) === selected) ?? null);
  const other = $derived(others.find((o) => o.id === selected) ?? null);
  const people = $derived<Person[]>([
    ...(users ?? []).map((u) => {
      const count = books.granted(bookId(u)).length;
      const info = [
        ...(u.pending ? [t("settings.users.pending")] : []),
        u.allLibraries ? t("settings.users.allLibraries") : t("settings.users.libraries", { count: u.libraries.filter((l) => l.shared).length }),
        ...(count ? [t("settings.users.booksCount", { count })] : []),
        ...(u.home ? ["Plex Home"] : []),
      ];
      return { id: String(u.shareId), name: u.name, thumb: u.thumb, info: info.join(" · "), books: count, pending: u.pending };
    }),
    ...others.map((o) => bookPerson(books, o)),
  ]);
  // Une confirmation commencée ne vaut que pour le compte affiché.
  $effect(() => {
    void selected;
    confirmRemove = false;
  });

  async function load() {
    try {
      users = await invoke<User[]>("plex_users");
      error = null;
    } catch (e) {
      error = errorText(e);
    }
  }
  onMount(load);

  async function save(f: () => Promise<unknown>, rollback?: () => void) {
    busy = true;
    try {
      await f();
      toast(t("settings.users.saved"));
    } catch (e) {
      rollback?.();
      toast(errorText(e), true);
    } finally {
      busy = false;
    }
  }

  function toggleLibrary(u: User, lib: Library) {
    const before = lib.shared;
    lib.shared = !lib.shared;
    const ids = u.libraries.filter((l) => l.shared).map((l) => l.id);
    if (!ids.length) {
      lib.shared = before;
      return toast(t("settings.users.needLibrary"), true);
    }
    const all = u.allLibraries;
    u.allLibraries = false;
    save(() => invoke("plex_user_libraries", { shareId: u.shareId, libraryIds: ids }), () => ((lib.shared = before), (u.allLibraries = all)));
  }

  function permissions(u: User) {
    return {
      allowSync: u.allowSync,
      allowCameraUpload: u.allowCameraUpload,
      allowChannels: u.allowChannels,
      allowSubtitleAdmin: u.allowSubtitleAdmin,
      filterMovies: u.filterMovies,
      filterTelevision: u.filterTelevision,
      filterMusic: u.filterMusic,
    };
  }

  function setPermission(u: User, key: "allowSync" | "allowCameraUpload" | "allowChannels" | "allowSubtitleAdmin" | "filterMovies" | "filterTelevision" | "filterMusic", value: boolean | string) {
    const before = permissions(u);
    (u as Record<string, unknown>)[key] = value;
    save(() => invoke("plex_user_permissions", { userId: u.userId, permissions: permissions(u) }), () => Object.assign(u, before));
  }

  async function remove(u: User) {
    if (!confirmRemove) {
      confirmRemove = true;
      setTimeout(() => (confirmRemove = false), 5000);
      return;
    }
    confirmRemove = false;
    await save(async () => {
      await invoke("plex_user_remove", { shareId: u.shareId });
      users = users!.filter((x) => x.shareId !== u.shareId);
      selected = null;
    });
  }

  async function startInvite() {
    inviting = true;
    selected = null;
    who = "";
    inviteSync = false;
    try {
      inviteLibs = (await invoke<Library[]>("plex_server_libraries")).map((l) => ({ ...l, shared: true }));
    } catch (e) {
      toast(errorText(e), true);
    }
  }

  async function sendInvite() {
    const ids = inviteLibs.filter((l) => l.shared).map((l) => l.id);
    await save(async () => {
      await invoke("plex_user_invite", { who, libraryIds: ids, allowSync: inviteSync });
      inviting = false;
      await load();
    });
  }

  // « contentRating=PG,PG-13|label=Enfants » → « Classifications : PG, PG-13 · Étiquettes : Enfants ».
  function describe(filter: string): string {
    if (!filter) return t("settings.users.noRestriction");
    return filter
      .split("|")
      .map((part) => {
        const [k, v = ""] = part.split("=");
        const values = decodeURIComponent(v).replace(/,/g, ", ");
        const neg = k.endsWith("!");
        const name = k.replace("!", "") === "contentRating" ? t("settings.users.ratings") : t("settings.users.labels");
        return `${name}${neg ? ` (${t("settings.users.excluded")})` : ""} : ${values}`;
      })
      .join(" · ");
  }

  const kindIcon = (k: string) => (k === "movie" ? "film" : k === "artist" ? "music" : "tv");

  const PERMISSIONS = [
    { key: "allowSync", label: t("settings.users.allowSync"), hint: t("settings.users.allowSyncHint") },
    { key: "allowSubtitleAdmin", label: t("settings.users.allowSubtitles"), hint: t("settings.users.allowSubtitlesHint") },
    { key: "allowChannels", label: t("settings.users.allowChannels"), hint: "" },
    { key: "allowCameraUpload", label: t("settings.users.allowCamera"), hint: "" },
  ] as const;
  const RESTRICTIONS = [
    { key: "filterMovies", label: t("settings.users.movies") },
    { key: "filterTelevision", label: t("settings.users.shows") },
    { key: "filterMusic", label: t("settings.users.music") },
  ] as const;
</script>

{#if error}
  <ErrorCard message={error} onretry={() => ((error = null), load())} />
{:else if !users}
  <div class="skeleton" style:flex="1" style:min-height="320px"></div>
{:else}
  <Accounts
    {people}
    bind:selected
    bind:inviting
    withBooks={nav.kavitaAdmin}
    oninvite={startInvite}
    subtitle={user ? [user.username, ...(user.pending ? [t("settings.users.pending")] : [])].join(" · ") : other?.gone ? t("books.access.gone") : undefined}
    actions={user ? removal : undefined}
  >
    {#snippet detail()}
      {#if user}
        <section>
          <h3>{t("settings.users.tabLibraries")}</h3>
          <div class="tiles" role="group" aria-label={t("settings.users.librariesOf", { name: user.name })}>
            {#each user.libraries as lib (lib.id)}
              <label class="tile" class:on={lib.shared}>
                <Icon name={kindIcon(lib.kind)} size={18} />
                <span class="tile-text">{lib.title}</span>
                <input type="checkbox" class="switch" checked={lib.shared} disabled={busy} onchange={(e) => ((e.currentTarget.checked = lib.shared), toggleLibrary(user!, lib))} />
              </label>
            {/each}
          </div>
        </section>
        {#if nav.kavitaAdmin && (bookId(user) || !books.data)}<BookGrants {books} id={bookId(user)} name={user.name} />{/if}
        <div class="cards">
          <section>
            <h3>{t("settings.users.tabPermissions")}</h3>
            {#each PERMISSIONS as p (p.key)}
              <label class="line">
                <span class="line-text">{p.label}{#if p.hint}<small>{p.hint}</small>{/if}</span>
                <input type="checkbox" class="switch" checked={user[p.key]} disabled={busy} onchange={(e) => setPermission(user!, p.key, e.currentTarget.checked)} />
              </label>
            {/each}
          </section>
          <section>
            <h3>{t("settings.users.tabRestrictions")}</h3>
            {#each RESTRICTIONS as f (f.key)}
              <div class="line">
                <span class="line-text">{f.label}<small>{describe(user[f.key])}</small></span>
                {#if user[f.key]}<button class="btn" disabled={busy} onclick={() => setPermission(user!, f.key, "")}>{t("settings.users.clear")}</button>{/if}
              </div>
            {/each}
            <p class="muted small note">{t("settings.users.restrictionsHint")}</p>
          </section>
        </div>
      {:else if other}
        <BookGrants {books} id={other.id} name={other.name} />
      {/if}
    {/snippet}
    {#snippet invitation()}
      <label class="field">
        {t("settings.users.who")}
        <input bind:value={who} placeholder="ami@exemple.fr" autocomplete="off" spellcheck="false" />
      </label>
      <section>
        <h3>{t("settings.users.tabLibraries")}</h3>
        <div class="tiles">
          {#each inviteLibs as lib (lib.id)}
            <label class="tile" class:on={lib.shared}>
              <Icon name={kindIcon(lib.kind)} size={18} />
              <span class="tile-text">{lib.title}</span>
              <input type="checkbox" class="switch" bind:checked={lib.shared} />
            </label>
          {/each}
        </div>
      </section>
      <section>
        <h3>{t("settings.users.tabPermissions")}</h3>
        <label class="line">
          <span class="line-text">{t("settings.users.allowSync")}<small>{t("settings.users.allowSyncHint")}</small></span>
          <input type="checkbox" class="switch" bind:checked={inviteSync} />
        </label>
      </section>
      <div class="row">
        <button class="btn primary" disabled={busy || !who.trim()} onclick={sendInvite}>{t("settings.users.send")}</button>
        <button class="btn" onclick={() => (inviting = false)}>{t("settings.users.cancel")}</button>
      </div>
    {/snippet}
  </Accounts>
{/if}

{#snippet removal()}
  <!-- Une croix, son nom au survol (écrit au téléphone et à la tablette, sans survol) ; la confirmation, elle, s'écrit toujours. -->
  {@const label = confirmRemove ? t("settings.users.confirmRemove", { name: user!.name }) : t("settings.users.remove")}
  {@const icon = !device.phone && !device.mobile && !confirmRemove}
  <button class="btn" class:round={icon} class:danger={confirmRemove} disabled={busy} title={icon ? label : undefined} aria-label={label} onclick={() => remove(user!)}>
    <Icon name="x" size={16} />
    {#if !icon}{label}{/if}
  </button>
{/snippet}

<style>
  .field {
    display: grid;
    gap: 6px;
    max-width: 520px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .btn.danger {
    border-color: transparent;
    background: var(--danger);
    color: #fff;
  }

  .note {
    margin: 8px 0 0;
  }
</style>
