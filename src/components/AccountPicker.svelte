<!-- Plusieurs comptes Jellyfin (ou Emby) gardés : on choisit le sien, comme un serveur Plex. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { api, errorText, type KeptAccount } from "../lib/api";
  import { t } from "../lib/i18n";
  import { release, remote, stop } from "../lib/player.svelte";
  import { relink } from "../lib/remoteLink.svelte";
  import { THEME_COLORS, themeOf } from "../lib/theme";
  import AvatarChoice from "./AvatarChoice.svelte";
  import ChoiceScreen from "./ChoiceScreen.svelte";

  let {
    accounts,
    brand,
    current = null,
    cancel,
    onDone,
    onAdd,
    onSignIn,
    onServices,
    onChange,
  }: {
    accounts: KeptAccount[];
    brand: string;
    /** « Qui regarde ? » : le compte déjà ouvert, au lancement ou depuis le menu. Absent : on a quitté son serveur. */
    current?: string | null;
    /** Ouvert depuis le menu : revenir sans changer. */
    cancel?: () => void;
    /** `switched` : ce n'est plus le même compte. */
    onDone: (switched: boolean) => void;
    onAdd: () => void;
    /** Ce compte redemande son mot de passe (`error` : ce que le serveur a répondu). */
    onSignIn: (account: KeptAccount, error?: string) => void;
    onServices: () => void;
    /** La liste a changé : noms et photos arrivés, ou compte retiré. */
    onChange: (accounts: KeptAccount[]) => void;
  } = $props();

  let connecting = $state<string | null>(null);
  let managing = $state(false);
  let leaving = $state<string | null>(null);
  let error = $state<string | null>(null);

  // Toujours au même endroit, quel que soit le dernier utilisé.
  const label = (a: KeptAccount) => a.user ?? a.server;
  const sorted = $derived([...accounts].sort((a, b) => label(a).localeCompare(label(b)) || a.server.localeCompare(b.server) || a.key.localeCompare(b.key)));

  onMount(() => {
    // Compte gardé par une version précédente : son nom et sa photo ne sont pas encore connus.
    if (accounts.some((a) => !a.user)) api.jellyfinAccounts().then(onChange, () => {});
  });

  async function choose(a: KeptAccount) {
    error = null;
    if (managing) {
      if (leaving !== a.key) {
        leaving = a.key;
        return;
      }
      leaving = null;
      try {
        onChange(await api.forgetJellyfinAccount(a.key));
      } catch (e) {
        error = errorText(e);
      }
      return;
    }
    // Déjà ouvert : rien à demander au serveur (éteint, les téléchargements restent accessibles).
    if (a.key === current && !a.expired) return onDone(false);
    if (a.expired) return onSignIn(a);
    connecting = a.key;
    try {
      if (current) quiet();
      await api.resumeJellyfin(a.key);
      if (current) relink();
      onDone(true);
    } catch (e) {
      // Serveur éteint : les autres comptes restent à portée. Session fermée : son mot de passe est à redonner.
      const message = errorText(e);
      const now = (await api.session().catch(() => null))?.accounts.find((x) => x.key === a.key);
      if (now?.expired) onSignIn(now, message);
      else error = message;
    } finally {
      connecting = null;
    }
  }

  /** Ce qui joue s'arrête, et sa position est retenue au nom du compte que l'on quitte. */
  function quiet() {
    if (remote.target) release();
    else stop();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape" && cancel) cancel();
  }

  function sub(a: KeptAccount) {
    if (leaving === a.key) return t("accounts.confirm");
    if (connecting === a.key) return t("servers.connecting");
    return a.expired ? t("accounts.expired") : a.server;
  }
</script>

<svelte:window onkeydown={onKey} />

<ChoiceScreen title={current ? t("profiles.title") : t("accounts.title", { brand })} {error}>
  {#each sorted as a, i (a.key)}
    <!-- Le cercle du compte visé est à la couleur choisie pour son serveur. -->
    <AvatarChoice
      name={label(a)}
      sub={sub(a)}
      thumb={a.thumb}
      accent={THEME_COLORS[themeOf(a.key.split("#")[0])]}
      busy={connecting === a.key}
      disabled={connecting !== null && connecting !== a.key}
      dimmed={a.expired}
      removing={managing}
      danger={leaving === a.key}
      first={current ? a.key === current : i === 0}
      onclick={() => choose(a)}
    />
  {/each}
  {#if !managing}<AvatarChoice name={t("accounts.add")} sub={brand} icon="plus" disabled={connecting !== null} onclick={onAdd} />{/if}
  {#snippet actions()}
    {#if managing}
      <button class="btn" onclick={() => ((managing = false), (leaving = null))}>{t("accounts.done")}</button>
    {:else}
      <button class="btn" onclick={onServices}>{t("accounts.otherService")}</button>
      <button class="btn" onclick={() => (managing = true)}>{t("accounts.manage")}</button>
      {#if cancel}<button class="btn" onclick={cancel}>{t("profiles.cancel")}</button>{/if}
    {/if}
  {/snippet}
</ChoiceScreen>
