<script lang="ts">
  import AvatarChoice from "../components/AvatarChoice.svelte";
  import ChoiceScreen from "../components/ChoiceScreen.svelte";
  import { onMount } from "svelte";
  import { api, errorText, type ServerSummary } from "../lib/api";
  import { t } from "../lib/i18n";
  import { THEME_COLORS, themeOf } from "../lib/theme";

  /**
   * Choix du serveur, façon sélection de profil (Netflix, Apple TV) : la photo du compte Plex du
   * propriétaire dans un cercle, le nom du serveur et à qui il appartient.
   */
  let { onDone }: { onDone: () => void } = $props();

  let servers = $state<ServerSummary[] | null>(null);
  let connecting = $state<string | null>(null);
  let error = $state<string | null>(null);

  onMount(async () => {
    try {
      servers = await api.servers();
      // Le sien d'abord, les serveurs partagés ensuite.
      servers.sort((a, b) => Number(b.owned) - Number(a.owned));
    } catch (e) {
      error = errorText(e);
    }
  });

  async function select(s: ServerSummary) {
    connecting = s.machineId;
    error = null;
    try {
      await api.selectServer(s.machineId);
      onDone();
    } catch (e) {
      error = errorText(e);
    } finally {
      connecting = null;
    }
  }

  // Autre service (Jellyfin, Emby) : l'écran de choix des services, connexions gardées. Avec « Plex »
  // seul dans les Réglages, Maku passe à « les deux » : on utilise désormais plusieurs services.
  let plexOnly = $state(false);
  api.session().then((s) => (plexOnly = s.serverKinds === "plex"), () => {});

  async function otherService() {
    try {
      if (plexOnly) await api.setServerKinds("both");
      await api.forgetServer();
      onDone();
    } catch (e) {
      error = errorText(e);
    }
  }

  function switchAccount() {
    api.switchPlexAccount().then(onDone, (e) => (error = errorText(e)));
  }
</script>

<ChoiceScreen title={t("servers.title")} note={!servers && !error ? t("servers.searching") : servers && !servers.length ? t("servers.none") : undefined} {error}>
  {#each servers ?? [] as s (s.machineId)}
    <!-- Le cercle du serveur visé est à la couleur choisie pour lui. -->
    <AvatarChoice
      name={s.name}
      sub={connecting === s.machineId
        ? t("servers.connecting")
        : s.owned
          ? t("servers.mine")
          : s.owner
            ? t("servers.sharedBy", { owner: s.owner })
            : t("servers.shared")}
      thumb={s.ownerThumb}
      accent={THEME_COLORS[themeOf(`plex:${s.machineId}`)]}
      busy={connecting === s.machineId}
      disabled={connecting !== null && connecting !== s.machineId}
      onclick={() => select(s)}
    />
  {/each}
  {#snippet actions()}
    <button class="btn" onclick={otherService}>{t("servers.chooseKind")}</button>
    <button class="btn" onclick={switchAccount}>{t("servers.switchAccount")}</button>
  {/snippet}
</ChoiceScreen>
