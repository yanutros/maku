<script lang="ts">
  // Fiche d'un compte : ses bibliothèques Kavita, un interrupteur chacune (voir bookAccess.svelte.ts).
  import type { BookAccess } from "../lib/bookAccess.svelte";
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";

  /** `id` : le compte pour le relais ; null, l'administrateur, qui lit avec le compte administrateur de Kavita. */
  let { books, id, name }: { books: BookAccess; id: string | null; name: string } = $props();

  const touch = device.phone || device.mobile;
  const account = $derived(books.account(id));
  const granted = $derived(books.granted(id));

  /** Refusé par le serveur, l'interrupteur revient comme avant. */
  async function toggle(box: HTMLInputElement, library: number) {
    const account = id!;
    await books.toggle(account, name, library);
    if (id === account) box.checked = granted.includes(library);
  }
</script>

<section>
  <h3 class="title">
    <span class="name">{t("settings.users.books")}
    {#if id && books.data}<small>{account ? t("books.access.account", { username: account.username }) : t("books.access.noAccount")}</small>{/if}</span>
    <!-- Une croix, son nom au survol (écrit au téléphone et à la tablette). Elle garde le compte Kavita et la progression : dit au survol, et une fois fait. -->
    {#if id && granted.length}
      <button class="btn close-all" class:round={!touch} disabled={books.busy} title="{t("books.access.closeAll")}. {t("books.access.keepsProgress")}" aria-label={t("books.access.closeAll")} onclick={() => books.save(id!, name, [])}>
        <Icon name="x" size={16} />{#if touch}{t("books.access.closeAll")}{/if}
      </button>
    {/if}
  </h3>
  {#if books.error}
    <ErrorCard message={books.error} onretry={books.load} />
  {:else if !books.data}
    <div class="skeleton" style:height="54px"></div>
  {:else if !id}
    <p class="muted small">{t("settings.users.booksOwner")}</p>
  {:else}
    <div class="tiles" role="group" aria-label={t("books.access.libraries", { name })}>
      {#each books.data.libraries as lib (lib.id)}
        <label class="tile" class:on={granted.includes(lib.id)}>
          <Icon name="book" size={18} />
          <span class="tile-text">{lib.name}</span>
          <input type="checkbox" class="switch" checked={granted.includes(lib.id)} disabled={books.busy} onchange={(e) => toggle(e.currentTarget, lib.id)} />
        </label>
      {/each}
    </div>
  {/if}
</section>

<style>
  /* La place du bouton est gardée : rien ne bouge quand il apparaît. */
  .title {
    flex-wrap: nowrap;
    align-items: center;
    min-height: 40px;
    margin-bottom: 8px;
  }

  .name {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 12px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .close-all {
    flex: none;
    margin-left: auto;
    /* Pas celle du titre où il se trouve. */
    font-size: 14px;
    letter-spacing: normal;
  }
</style>
