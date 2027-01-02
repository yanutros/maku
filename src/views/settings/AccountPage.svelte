<!-- Réglages → Compte : profil, serveur, connexion automatique (Plex Home), version et soutien. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { getVersion } from "@tauri-apps/api/app";
  import { onMount } from "svelte";
  import QrCode from "../../components/QrCode.svelte";
  import PhotoDialog from "../../components/PhotoDialog.svelte";
  import KofiLogo from "../../components/KofiLogo.svelte";
  import Icon from "../../components/Icon.svelte";
  import ActionButton from "./ActionButton.svelte";
  import Fold, { inFold } from "./Fold.svelte";
  import QrButton from "./QrButton.svelte";
  import UnifiedSettings from "./UnifiedSettings.svelte";
  import { revealQr } from "./qr";
  import { api, errorText, type Account, type HomeUser, type ServerKinds, type Session } from "../../lib/api";
  import { describeError, nav, notify, toast } from "../../lib/nav.svelte";
  import { device } from "../../lib/device";
  import { checkForUpdate, showReleaseNotes, update } from "../../lib/update.svelte";
  import { t } from "../../lib/i18n";

  /** `tabs` : les rubriques des Réglages, au pied du profil (ordinateur). */
  let { session, onChange, tabs }: { session: Session; onChange: () => void; tabs?: Snippet } = $props();

  /** QR code déplié sous sa ligne : un seul à la fois. */
  let qr = $state<string | null>(null);
  function toggleQr(id: string) {
    qr = qr === id ? null : id;
    if (qr) revealQr();
  }

  const KOFI = "https://ko-fi.com/yanutros";
  let account = $state<Account | null>(null);
  let photo = $state(false);

  // Serveurs utilisés : choisir Plex ou Jellyfin seul y bascule aussitôt (connexion gardée si possible).
  let serverKinds = $state<ServerKinds>("both");
  $effect.pre(() => {
    serverKinds = session.serverKinds;
  });
  async function chooseKinds(kinds: ServerKinds) {
    serverKinds = kinds;
    await api.setServerKinds(kinds);
    if (kinds === "both" || kinds === session.serverKind) return onChange();
    if (kinds === "jellyfin") {
      try {
        await api.resumeJellyfin();
        return onChange();
      } catch {
        // Pas de connexion Jellyfin gardée : l'écran de connexion Jellyfin.
      }
    }
    await api.forgetServer();
    onChange();
  }

  async function changeServer() {
    // Oublier le serveur ramène à l'écran de choix.
    await api.forgetServer();
    onChange();
  }

  // Version installée, et recherche manuelle d'une nouvelle version.
  let version = $state("");
  getVersion().then((v) => (version = v), () => {});

  async function openNotes() {
    try {
      await showReleaseNotes();
    } catch (e) {
      toast(errorText(e), true);
    }
  }

  async function checkUpdates() {
    try {
      if (!(await checkForUpdate())) notify({ kind: "success", title: t("toast.upToDate"), text: t("toast.latest", { version }) });
    } catch (e) {
      notify({ kind: "error", ...describeError(errorText(e)), action: { label: t("toast.retry"), run: checkUpdates } });
    }
  }

  async function logout() {
    await api.logout();
    onChange();
  }

  // Plex Home : la connexion automatique se règle depuis un compte complet (pas un profil géré).
  let autoSignIn = $state(false);
  let homeUsers = $state<HomeUser[]>([]);
  let homeCurrent = $state<string | null>(null);
  const restricted = $derived(homeUsers.find((u) => u.uuid === homeCurrent)?.restricted ?? false);

  async function toggleAutoSignIn() {
    try {
      await api.setAutoSignIn(autoSignIn);
    } catch (e) {
      autoSignIn = !autoSignIn;
      toast(errorText(e), true);
    }
  }

  onMount(() => {
    api.account().then((a) => (account = a), () => {});
    // Valeur à jour : la session reçue par la page date de son ouverture.
    api.session().then((s) => (autoSignIn = s.autoSignIn), () => {});
    if (session.serverKind === "plex" && session.plexRemembered) {
      api.homeUsers().then((h) => ((homeUsers = h.users), (homeCurrent = h.current)), () => {});
    }
  });
</script>

{#snippet about()}
  <div class="line">
    <div class="line-text"><strong>{t("settings.account.version", { version })}</strong></div>
    <div class="row icons">
      {#if !session.store}
        <ActionButton icon="restart" iconed busy={update.checking} label={update.checking ? t("settings.account.checking") : t("settings.account.checkUpdates")} onclick={checkUpdates} />
      {/if}
      <ActionButton icon="library" iconed disabled={update.checking} label={t("settings.account.releaseNotes")} onclick={openNotes} />
    </div>
  </div>
  <!-- Ko-fi : pas dans les versions des magasins, dont les règles interdisent les dons par un lien externe.
       Sur téléviseur, pas de navigateur : un QR code, affiché à la demande. -->
  {#if !session.store}
    <div class="line">
      <div class="line-text">
        <strong class="kofi-title"><KofiLogo size={20} /> {t("settings.account.support")}</strong>
        <span class="muted small">{t("settings.account.supportHint")}</span>
      </div>
      {#if device.tv}
        <QrButton open={qr === "kofi"} onclick={() => toggleQr("kofi")} />
      {:else}
        <ActionButton icon="heart" filled class="kofi-btn" label={t("settings.account.supportButton")} onclick={() => invoke("open_url", { url: KOFI }).catch((e) => toast(errorText(e), true))} />
      {/if}
    </div>
    {#if qr === "kofi"}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="qr-open" tabindex="0"><QrCode text={KOFI} size={200} /></div>
    {/if}
  {/if}
{/snippet}

{#if !inFold()}
{#if photo && account}
  <PhotoDialog {account} {session} onclose={() => (photo = false)} onchange={(a) => ((account = a), nav.accountChanges++)} />
{/if}
<!-- En-tête du profil, aux couleurs du thème : photo, nom, badges, et le serveur en cours. -->
<section class="card hero">
  <div class="hero-row">
    {#snippet face()}
      {#if account?.thumb}<img class="avatar" src={account.thumb} alt="" />{:else}<span class="avatar ph"><Icon name="user" size={34} /></span>{/if}
    {/snippet}
    <!-- Pas au téléviseur, qui n'a pas d'images à choisir, ni sans le droit donné par le serveur. -->
    {#if account?.canChangePhoto && !device.tv}
      <button class="photo" onclick={() => (photo = true)} aria-label={t("photo.change")} title={t("photo.change")}>
        {@render face()}
        <span class="pen"><Icon name="edit" size={14} /></span>
      </button>
    {:else}
      {@render face()}
    {/if}
    <div class="hero-text">
      <div class="big">{account?.username ?? "…"}</div>
      {#if account?.email}<div class="muted">{account.email}</div>{/if}
      <div class="badges">
        {#if account?.plexPass}<span class="badge pass">Plex Pass</span>{/if}
        <span class="badge outline">{(account?.admin ?? nav.admin) ? t("settings.account.admin") : t("settings.account.shared")}</span>
      </div>
    </div>
  </div>
  <div class="hero-actions">
    <!-- Téléphone : tout sur une ligne ; l'icône dit que c'est le serveur. -->
    <span class="chip"><Icon name="server" size={16} /> {#if !device.phone}{t(session.unified ? "settings.unified.mainServer" : "settings.account.server")}{/if} <strong>{session.serverName}</strong></span>
    {#if device.phone && nav.homeProfiles > 1}
      <ActionButton icon="user" label={t("sidebar.switchUser")} onclick={() => (nav.profiles = true)} />
    {/if}
    <ActionButton icon="repeat" label={t("settings.account.changeServer")} confirm onclick={changeServer} />
    <ActionButton icon="logout" iconed label={t("settings.account.logout")} confirm onclick={logout} />
  </div>
  {@render tabs?.()}
</section>

<section class="card list">
  {#if nav.homeProfiles > 1 && !restricted}
    <label class="line">
      <div class="line-text">
        <strong>{t("settings.account.autoSignIn")}</strong>
        <span class="muted small">{t("settings.account.autoSignInHint")}</span>
      </div>
      <input type="checkbox" class="switch" bind:checked={autoSignIn} onchange={toggleAutoSignIn} />
    </label>
  {/if}
  {#if !session.unified}
    <div class="line">
      <div class="line-text">
        <strong>{t("settings.account.serverKinds")}</strong>
        <span class="muted small">{t("settings.account.serverKindsHint")}</span>
      </div>
      <div class="seg" role="radiogroup" aria-label={t("settings.account.serverKinds")}>
        {#each [{ id: "plex", label: "Plex" }, { id: "jellyfin", label: "Jellyfin / Emby" }, { id: "both", label: t("settings.account.bothKinds") }] as k (k.id)}
          <button
            class:on={serverKinds === k.id}
            role="radio"
            aria-checked={serverKinds === k.id}
            onclick={() => serverKinds !== k.id && chooseKinds(k.id as ServerKinds)}
          >
            {k.label}
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <UnifiedSettings {session} {onChange} />
  {#if !device.tv}{@render about()}{/if}
</section>
{/if}

<!-- Téléviseur : la version et le soutien, consultés rarement, ont leur page. -->
{#if device.tv}
  <Fold id="about" icon="info" title={t("settings.account.about")}><section class="card list">{@render about()}</section></Fold>
{/if}
