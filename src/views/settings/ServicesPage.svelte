<!-- Réglages → Services : configuration rapide, Seerr, Tracearr, clé TMDB, invitations de l'administrateur. -->
<script lang="ts">
  import ErrorCard from "../../components/ErrorCard.svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { listen } from "@tauri-apps/api/event";
  import { untrack } from "svelte";
  import QrCode from "../../components/QrCode.svelte";
  import PasswordInput from "../../components/PasswordInput.svelte";
  import Icon from "../../components/Icon.svelte";
  import ActionButton from "./ActionButton.svelte";
  import QrButton from "./QrButton.svelte";
  import { revealQr } from "./qr";
  import { applyInvite, decodeInvite, encodeInvite, readQrImage, signInInvite, type Invite, type InviteStatus } from "../../lib/invite";
  import { api, errorText, tracearrLogin, type RelayFound, type Session } from "../../lib/api";
  import { go, nav, toast } from "../../lib/nav.svelte";
  import { device } from "../../lib/device";
  import { forgetRemoteLogos } from "../../lib/logos";
  import { onlineArt, setOnlineArt } from "../../lib/books.svelte";
  import { t } from "../../lib/i18n";

  /** `relay` : le Maku Server trouvé sur le réseau à l'ouverture des réglages (voir Settings.svelte). */
  let { session, onChange, relay }: { session: Session; onChange: () => unknown; relay: RelayFound | null } = $props();

  /** QR code déplié sous sa ligne : un seul à la fois. */
  let qr = $state<string | null>(null);
  function toggleQr(id: string) {
    qr = qr === id ? null : id;
    if (qr) revealQr();
  }

  // Champs éditables, initialisés une fois depuis la session.
  let seerrUrl = $state("");
  let tracearrUrl = $state("");
  $effect.pre(() => {
    // Une invitation acceptée mais pas encore connectée : son adresse, prête pour l'identifiant et le mot de passe.
    seerrUrl = session.seerrPending ?? session.seerrUrl ?? "";
    tracearrUrl = session.tracearrUrl ?? "";
  });

  // Avec Jellyfin, Seerr demande l'identifiant et le mot de passe Jellyfin (gardés le temps de la connexion).
  let seerrUser = $state("");
  let seerrPassword = $state("");
  let seerrBusy = $state(false);
  let seerrError = $state<string | null>(null);
  let tracearrBusy = $state(false);
  // Emby n'a pas Quick Connect : Tracearr y vérifie l'identifiant et le mot de passe, qui ne sont pas gardés.
  const emby = $derived(session.serverBrand === "Emby");
  let tracearrUser = $state("");
  let tracearrPassword = $state("");
  /** Relais Maku Server trouvé sur la machine du serveur. */
  let relayFound = $state<string | null>(null);
  let tracearrError = $state<string | null>(null);

  // --- Kavita : livres, BD et mangas (pas au téléviseur) ---

  let kavitaUrl = $state("");
  /** Fond et logo des séries cherchés en ligne (AniList, TMDB). */
  let bookArt = $state(onlineArt());
  let kavitaKey = $state("");
  let kavitaBusy = $state(false);
  let kavitaError = $state<string | null>(null);
  $effect.pre(() => {
    kavitaUrl = session.kavitaUrl ?? "";
  });

  async function connectKavita(remove = false) {
    kavitaBusy = true;
    kavitaError = null;
    try {
      const base = await api.kavitaConfigure(remove ? "" : kavitaUrl, remove ? "" : kavitaKey);
      kavitaKey = "";
      if (base) kavitaUrl = base;
      toast(remove ? t("settings.kavita.disconnected") : t("settings.kavita.connected"));
      onChange();
    } catch (e) {
      kavitaError = errorText(e);
    } finally {
      kavitaBusy = false;
    }
  }

  // --- TMDB : logos des titres que Plex n'a pas ---

  let tmdbKey = $state("");
  let tmdbBusy = $state(false);
  let tmdbError = $state<string | null>(null);

  async function saveTmdb(remove = false) {
    tmdbBusy = true;
    tmdbError = null;
    try {
      await api.tmdbConfigure(remove ? "" : tmdbKey);
      forgetRemoteLogos();
      tmdbKey = "";
      toast(remove ? t("settings.tmdb.removed") : t("settings.tmdb.saved"));
      onChange();
      return true;
    } catch (e) {
      tmdbError = errorText(e);
      return false;
    } finally {
      tmdbBusy = false;
    }
  }

  // Clé collée sur le téléphone (page …/tmdb du relais) : vérifiée ici, résultat renvoyé au téléphone.
  async function tmdbFromPhone(key: string) {
    tmdbKey = key;
    const ok = await saveTmdb();
    api.relayStatus(ok ? { step: "done" } : { step: "error", error: tmdbError }, true).catch(() => {});
  }

  // Seerr par le plugin Maku de Jellyfin : le plugin agit sous le compte Seerr de l'utilisateur, sans mot de passe.
  const viaPlugin = $derived(!!relay?.plugin && !!seerrUrl && seerrUrl.startsWith(relay.url));
  /** Seerr demande le compte Jellyfin ou Emby, sauf par le plugin, qui le connaît déjà. */
  const seerrAccount = $derived(session.serverKind === "jellyfin" && !viaPlugin);

  async function saveSeerr() {
    seerrBusy = true;
    seerrError = null;
    try {
      if (session.serverKind === "jellyfin" && seerrUrl && !viaPlugin) {
        await api.seerrConfigureJellyfin(seerrUrl, seerrUser, seerrPassword);
        seerrPassword = "";
      } else {
        await api.seerrConfigure(seerrUrl);
      }
      // « avec ton compte Plex » : seulement pour un compte Plex.
      const connected = session.serverKind === "jellyfin" ? t("settings.services.seerrConnectedAccount") : t("settings.services.seerrConnected");
      toast(seerrUrl ? connected : t("settings.services.seerrDisabled"));
      onChange();
    } catch (e) {
      seerrError = errorText(e);
    } finally {
      seerrBusy = false;
    }
  }

  async function connectTracearr() {
    tracearrBusy = true;
    tracearrError = null;
    try {
      if (tracearrUrl.trim() !== (session.tracearrUrl ?? "")) await api.tracearrConfigure(tracearrUrl);
      if (!tracearrUrl.trim()) {
        toast(t("settings.services.tracearrDisabled"));
      } else {
        if (emby) {
          await api.tracearrEmbyLogin(tracearrUser, tracearrPassword);
          tracearrPassword = "";
        } else {
          await tracearrLogin();
        }
        // La session relue d'abord : Mes statistiques s'ouvrirait sinon sur l'ancienne (« pas connecté ») et
        // redemanderait la connexion qui vient d'être faite.
        await onChange();
        toast(t("settings.services.tracearrConnected"));
        go({ name: "stats" });
        return;
      }
      await onChange();
    } catch (e) {
      tracearrError = errorText(e);
    } finally {
      tracearrBusy = false;
    }
  }

  // --- Invitations ---
  // L'administrateur partage ses adresses Seerr et Tracearr ; les autres les appliquent en un geste.
  // Adresses à partager : celles de l'administrateur par défaut, modifiables (il n'a pas besoin
  // de s'être connecté lui-même pour inviter).
  let inviteSeerr = $state("");
  let inviteTracearr = $state("");
  $effect.pre(() => {
    inviteSeerr = session.seerrUrl ?? "";
    inviteTracearr = session.tracearrUrl ?? "";
  });
  const isUrl = (v: string) => /^https?:\/\/[^\s]+$/.test(v.trim());
  const inviteCode = $derived(
    isUrl(inviteSeerr) || isUrl(inviteTracearr)
      ? encodeInvite({
          seerr: isUrl(inviteSeerr) ? inviteSeerr.trim().replace(/\/+$/, "") : undefined,
          tracearr: isUrl(inviteTracearr) ? inviteTracearr.trim().replace(/\/+$/, "") : undefined,
        })
      : "",
  );
  let inviteQr = $state<HTMLElement>();
  let relayUrl = $state<string | null>(null);
  let relayError = $state<string | null>(null);
  let applying = $state<InviteStatus | null>(null);
  let pasted = $state("");
  let inviteError = $state<string | null>(null);

  /** Invitation lue, en attente d'accord : ses adresses sont montrées avant que Maku s'y connecte. */
  let pending = $state<{ invite: Invite; phone: boolean } | null>(null);

  /**
   * Une invitation peut venir de n'importe qui (image, code collé, téléphone du réseau) : rien n'est enregistré ni
   * contacté avant que l'utilisateur ait vu les adresses et accepté, sur cet appareil.
   */
  function runInvite(text: string, phone: boolean) {
    const invite = decodeInvite(text);
    if (!invite) {
      inviteError = t("settings.invite.invalid");
      if (phone) api.relayStatus({ step: "error", error: inviteError }).catch(() => {});
      return;
    }
    inviteError = null;
    // Une invitation précédente attendait encore un compte : la nouvelle la remplace.
    if (account) applying = null;
    closeAccount();
    pending = { invite, phone };
  }

  function declineInvite() {
    if (pending?.phone) api.relayStatus({ step: "error", error: t("settings.invite.declined") }).catch(() => {});
    pending = null;
  }

  async function acceptInvite() {
    if (!pending) return;
    const { invite, phone } = pending;
    pending = null;
    const result = await applyInvite(invite, (status) => showInvite(status, phone), { phone, server: session.serverBrand });
    onChange();
    if (result.step === "login") account = { invite, phone };
    if (result.step === "done") toast(t("settings.invite.configured"));
  }

  function showInvite(status: InviteStatus, phone: boolean) {
    applying = status;
    if (phone) api.relayStatus(status).catch(() => {});
  }

  /** Invitation acceptée dont un service attend l'identifiant et le mot de passe du serveur, demandés une seule fois. */
  let account = $state<{ invite: Invite; phone: boolean } | null>(null);
  let accountUser = $state("");
  let accountPassword = $state("");

  function closeAccount() {
    account = null;
    accountPassword = "";
  }

  // Le compte vient du formulaire de cette page, ou de celui du téléphone (`relay-account`) : le premier arrivé sert.
  async function signIn(username: string, password: string) {
    if (!account || !applying || applying.step === "running") return;
    const { invite, phone } = account;
    const result = await signInInvite(invite, applying, username, password, (status) => showInvite(status, phone));
    onChange();
    if (result.step === "login") return;
    closeAccount();
    if (result.step === "done") toast(t("settings.invite.configured"));
  }

  function accountFromPhone(payload: string) {
    let form: { username?: string; password?: string };
    try {
      form = JSON.parse(payload);
    } catch {
      return;
    }
    signIn(form.username ?? "", form.password ?? "");
  }

  // Les adresses sont déjà enregistrées : la connexion se finit plus bas, service par service.
  function postponeAccount() {
    if (account?.phone) api.relayStatus({ step: "error", error: t("settings.invite.postponed") }).catch(() => {});
    closeAccount();
    applying = null;
    toast(t("settings.invite.postponed"));
  }

  async function onInviteImage(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const text = await readQrImage(file).catch(() => null);
    if (text) runInvite(text, false);
    else inviteError = t("settings.invite.noQr");
  }

  async function copyInviteCode() {
    await navigator.clipboard.writeText(inviteCode);
    toast(t("settings.invite.codeCopied"));
  }

  // Android : le presse-papiers de la page n'y garde pas d'image (« copiée », mais rien à coller) ; l'image passe
  // par le partage d'Android, qui propose aussi de la copier.
  const shareBridge = (window as { PlexrDevice?: { shareImage?(base64: string, name: string): void } }).PlexrDevice;
  const canShareImage = !!shareBridge?.shareImage;

  // Le QR code en image PNG, à coller dans un message (ou, sur Android, à partager).
  async function copyInviteImage() {
    const svg = inviteQr?.querySelector("svg");
    if (!svg) return;
    try {
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 600;
      canvas.getContext("2d")!.drawImage(img, 0, 0, 600, 600);
      if (canShareImage) {
        shareBridge!.shareImage!(canvas.toDataURL("image/png").split(",")[1], "maku-invitation");
        return;
      }
      const blob = await new Promise<Blob>((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error("image"))), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast(t("settings.invite.imageCopied"));
    } catch (e) {
      toast(errorText(e), true);
    }
  }

  // Tablette et téléviseur : le téléphone envoie le code par le relais, tant que la page est ouverte.
  $effect(() => {
    if (!device.mobile || device.phone) return;
    let closed = false;
    let unlisten: (() => void) | undefined;
    api.relayStart().then(
      (url) => {
        if (!closed) relayUrl = url;
      },
      (e) => (relayError = errorText(e)),
    );
    listen<string>("relay-code", (e) => runInvite(e.payload, true)).then((f) => (closed ? f() : (unlisten = f)));
    let unlistenAccount: (() => void) | undefined;
    listen<string>("relay-account", (e) => accountFromPhone(e.payload)).then((f) => (closed ? f() : (unlistenAccount = f)));
    let unlistenTmdb: (() => void) | undefined;
    listen<string>("relay-tmdb", (e) => tmdbFromPhone(e.payload)).then((f) => (closed ? f() : (unlistenTmdb = f)));
    return () => {
      closed = true;
      unlisten?.();
      unlistenAccount?.();
      unlistenTmdb?.();
      api.relayStop().catch(() => {});
      relayUrl = null;
    };
  });

  const STEP: Record<string, string> = {
    run: t("settings.invite.steps.run"),
    ok: t("settings.invite.steps.ok"),
    err: t("settings.invite.steps.err"),
    login: t("settings.invite.steps.login"),
  };

  async function disconnectTracearr() {
    await api.tracearrLogout();
    toast(t("settings.services.tracearrDisconnected"));
    onChange();
  }

  // Relais Maku Server : ses adresses remplissent les champs vides (et Seerr se connecte avec Plex).
  $effect(() => {
    const r = relay;
    if (!r) return;
    untrack(() => {
      relayFound = r.url;
      if (r.seerr && !seerrUrl) seerrUrl = r.url + "/seerr";
      if (r.tracearr && !tracearrUrl) tracearrUrl = r.url + "/tracearr";
      if (!inviteSeerr && r.seerr) inviteSeerr = r.url + "/seerr";
      if (!inviteTracearr && r.tracearr) inviteTracearr = r.url + "/tracearr";
    });
  });
</script>

<section class="card list">
  <div class="line">
    <div class="line-text">
      <strong>{t("settings.invite.quickSetup")}</strong>
      <span class="muted small">
        {device.phone ? t("settings.invite.photoHint") : device.mobile ? t("settings.invite.phoneHint") : t("settings.invite.pasteHint")}
      </span>
    </div>
    {#if device.phone}
      <!-- La photo se choisit à côté du code, plus bas. -->
    {:else if device.mobile}
      <QrButton open={qr === "invite"} onclick={() => toggleQr("invite")} />
    {:else}
      <label class="btn">
        <Icon name="image" size={16} /> {t("settings.invite.importImage")}
        <input type="file" accept="image/*" hidden onchange={onInviteImage} />
      </label>
    {/if}
  </div>
  {#if device.mobile && !device.phone}
    {#if qr === "invite"}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="qr-open" tabindex="0">
        <!-- Le mode d'emploi est déjà sur la ligne, au-dessus : il n'est pas redit sous le code. -->
        {#if relayUrl}<QrCode text={relayUrl} size={device.tv ? 260 : 190} />{:else}<div class="qr-wait skeleton"></div>{/if}
      </div>
      {#if relayError}<ErrorCard message={relayError} />{/if}
    {/if}
  {:else}
    <div class="line-body row">
      <input class="grow" bind:value={pasted} placeholder="MAKU-INVITE:…" spellcheck="false" />
      {#if device.phone}
        <label class="btn round" class:disabled={applying?.step === "running"} title={t("settings.invite.pickPhoto")}>
          <Icon name="image" size={18} />
          <input type="file" accept="image/*" hidden aria-label={t("settings.invite.pickPhoto")} onchange={onInviteImage} />
        </label>
      {/if}
      <ActionButton icon="check" primary disabled={!pasted.trim() || applying?.step === "running"} label={t("settings.invite.apply")} onclick={() => runInvite(pasted, false)} />
    </div>
  {/if}
  {#if pending}
    <!-- Le refus reçoit le focus : à la télécommande, un appui machinal sur OK n'accepte pas une invitation venue du réseau. -->
    <div class="line-body confirm" role="alertdialog" aria-labelledby="invite-confirm">
      <strong id="invite-confirm">{t("settings.invite.confirmTitle")}</strong>
      <dl>
        {#if pending.invite.seerr}<dt>{t("settings.invite.labelSeerr")}</dt><dd>{pending.invite.seerr}</dd>{/if}
        {#if pending.invite.tracearr}<dt>{t("settings.invite.labelTracearr")}</dt><dd>{pending.invite.tracearr}</dd>{/if}
      </dl>
      <p class="muted small">{t("settings.invite.confirmHint")}</p>
      <div class="row">
        <button class="btn" onclick={declineInvite} {@attach (b) => b.focus()}>{t("settings.invite.decline")}</button>
        <button class="btn primary" onclick={acceptInvite}>{t("settings.invite.confirm")}</button>
      </div>
    </div>
  {/if}
  {#if account}
    <form
      class="line-body confirm account"
      aria-labelledby="invite-account"
      onsubmit={(e) => {
        e.preventDefault();
        signIn(accountUser, accountPassword);
      }}
    >
      <strong id="invite-account">{t("settings.invite.accountTitle", { server: session.serverBrand })}</strong>
      <p class="muted small">{account.phone ? t("settings.invite.accountPhoneHint") : t("settings.invite.accountHint")}</p>
      <label>{t("login.username")} <input bind:value={accountUser} autocomplete="username" autocapitalize="off" spellcheck="false" {@attach (i) => i.focus()} /></label>
      <label>{t("login.password")} <PasswordInput bind:value={accountPassword} /></label>
      <div class="row">
        <button type="button" class="btn" disabled={applying?.step === "running"} onclick={postponeAccount}>{t("settings.invite.later")}</button>
        <button type="submit" class="btn primary" disabled={!accountUser.trim() || applying?.step === "running"}>
          {applying?.step === "running" ? t("settings.services.connecting") : t("settings.invite.accountConnect")}
        </button>
      </div>
    </form>
  {/if}
  {#if applying}
    <ul class="steps line-body">
      {#if applying.seerr}<li class={applying.seerrError ? "err" : applying.seerr}>{t("settings.invite.stepSeerr", { status: applying.seerrError ?? STEP[applying.seerr] })}</li>{/if}
      {#if applying.tracearr}
        <li class={applying.tracearrError ? "err" : applying.tracearr}>
          {t("settings.invite.stepTracearr", {
            status: applying.tracearrError ?? (applying.authUrl ? t("settings.invite.authorizeOnPhone") : STEP[applying.tracearr]),
          })}
        </li>
      {/if}
    </ul>
  {/if}
  {#if inviteError}<div class="line-body"><ErrorCard message={inviteError} /></div>{/if}
</section>

<!-- Relais Maku Server trouvé : un panneau comme ceux de Seerr et Tracearr, qui passent par lui. -->
{#if relayFound}
  <div class="tile">
    <h2 class="group-title">{relay?.plugin ? t("settings.services.pluginTitle") : t("settings.services.relayTitle")} <span class="ok">● {t("settings.services.connected")}</span></h2>
    <section class="card">
      <p class="muted">{relay?.plugin ? t("settings.services.pluginFound") : t("settings.services.relayFound")}</p>
    </section>
  </div>
{/if}

<div class="tile">
<h2 class="group-title">Seerr {#if session.seerrUrl && !session.seerrPending}<span class="ok">● {t("settings.services.connected")}</span>{/if}</h2>
<section class="card">
  <p class="muted">
    {viaPlugin
      ? t("settings.services.seerrIntroPlugin")
      : emby
        ? t("settings.services.seerrIntroEmby")
        : session.serverKind === "jellyfin"
          ? t("settings.services.seerrIntroJellyfin")
          : t("settings.services.seerrIntro")}
  </p>
  <!-- `field-row` : au téléphone, le bouton rond est à droite du dernier champ. -->
  {#snippet seerrAddress()}<label>{t("settings.services.seerrAddress")} <input bind:value={seerrUrl} placeholder="https://seerr.mondomaine.fr" /></label>{/snippet}
  {#if seerrAccount}
    {@render seerrAddress()}
    <label>{t("login.username")} <input bind:value={seerrUser} autocomplete="username" spellcheck="false" /></label>
  {/if}
  <div class="field-row">
    {#if seerrAccount}
      <label>{t("login.password")} <PasswordInput bind:value={seerrPassword} /></label>
    {:else}
      {@render seerrAddress()}
    {/if}
    <div class="row">
      <ActionButton
        icon="link"
        primary
        busy={seerrBusy}
        label={seerrBusy
          ? t("settings.services.connecting")
          : viaPlugin
            ? t("settings.services.connectViaPlugin")
            : emby
              ? t("settings.services.connectWithEmby")
              : session.serverKind === "jellyfin"
                ? t("settings.services.connectWithJellyfin")
                : t("settings.services.connectWithPlex")}
        onclick={saveSeerr}
      />
    </div>
  </div>
  {#if seerrError}<ErrorCard message={seerrError} />{/if}
</section>
</div>

<div class="tile">
<h2 class="group-title">Tracearr {#if session.tracearrConnected}<span class="ok">● {t("settings.services.connected")}</span>{/if}</h2>
<section class="card">
  <p class="muted">
    {emby ? t("settings.services.tracearrIntroEmby") : session.serverKind === "jellyfin" ? t("settings.services.tracearrIntroJellyfin") : t("settings.services.tracearrIntro")}
  </p>
  {#snippet tracearrAddress()}<label>{t("settings.services.tracearrAddress")} <input bind:value={tracearrUrl} placeholder="https://tracearr.mondomaine.fr" /></label>{/snippet}
  {#if emby}
    {@render tracearrAddress()}
    <label>{t("login.username")} <input bind:value={tracearrUser} autocomplete="username" spellcheck="false" data-tracearr-user /></label>
  {/if}
  <div class="field-row">
    {#if emby}
      <label>{t("login.password")} <PasswordInput bind:value={tracearrPassword} /></label>
    {:else}
      {@render tracearrAddress()}
    {/if}
    <div class="row">
      <ActionButton
        icon="link"
        primary
        busy={tracearrBusy}
        label={tracearrBusy
          ? session.serverKind === "jellyfin" ? t("settings.services.connecting") : t("settings.services.waitingBrowser")
          : emby
            ? t("settings.services.connectWithEmby")
            : session.serverKind === "jellyfin"
              ? t("settings.services.connectWithJellyfin")
              : t("settings.services.connectWithPlex")}
        onclick={connectTracearr}
      />
      {#if session.tracearrConnected}
        <ActionButton icon="unlink" label={t("settings.services.logout")} confirm onclick={disconnectTracearr} />
      {/if}
    </div>
  </div>
  {#if tracearrError}<ErrorCard message={tracearrError} />{/if}
</section>
</div>

{#if !device.tv}
<div class="tile">
<h2 class="group-title">Kavita {#if session.kavitaUrl}<span class="ok">● {t("settings.services.connected")}</span>{/if}</h2>
<section class="card">
  <p class="muted">{t("settings.kavita.intro")}</p>
  {#if session.kavitaRelay}
  <!-- Fourni par Maku Server : l'administrateur du serveur choisit les bibliothèques ; rien à saisir. -->
  <p class="relay-note">{t("settings.kavita.relay")}</p>
  {:else}
  <label>{t("settings.kavita.address")} <input bind:value={kavitaUrl} placeholder="http://kavita.lan:5000" /></label>
  <div class="field-row">
    <label>{t("settings.kavita.key")} <PasswordInput bind:value={kavitaKey} /></label>
    {#if !device.phone}<p class="muted small">{t("settings.kavita.keyHint")}</p>{/if}
    <div class="row">
      <ActionButton icon="link" primary busy={kavitaBusy} disabled={!kavitaUrl.trim() || !kavitaKey.trim()} label={kavitaBusy ? t("settings.services.connecting") : t("settings.kavita.connect")} onclick={() => connectKavita()} />
      {#if session.kavitaUrl}
        <ActionButton icon="unlink" disabled={kavitaBusy} label={t("settings.services.logout")} confirm onclick={() => connectKavita(true)} />
      {/if}
    </div>
  </div>
  {#if device.phone}<p class="muted small">{t("settings.kavita.keyHint")}</p>{/if}
  {#if kavitaError}<ErrorCard message={kavitaError} />{/if}
  {/if}
  {#if session.kavitaUrl}
    <label class="line">
      <div class="line-text">
        <strong>{t("settings.kavita.artwork")}</strong>
        <span class="muted small">{t("settings.kavita.artworkHint")}</span>
      </div>
      <input type="checkbox" class="switch" bind:checked={bookArt} onchange={() => setOnlineArt(bookArt)} />
    </label>
  {/if}
</section>
</div>
{/if}

<div class="tile">
<h2 class="group-title">{t("settings.tmdb.title")} {#if session.tmdb}<span class="ok">● {t("settings.tmdb.active")}</span>{/if}</h2>
<section class="card">
  <p class="muted">
    {t("settings.tmdb.intro")}
    <button class="link" onclick={() => invoke("open_url", { url: "https://www.themoviedb.org/settings/api" }).catch(() => {})}>
      themoviedb.org
    </button>
  </p>
  <!-- Tablette et téléviseur : la clé se colle sur le téléphone, plutôt qu'au clavier de la télécommande. -->
  {#if device.mobile && !device.phone && relayUrl}
    <div class="row"><QrButton open={qr === "tmdb"} onclick={() => toggleQr("tmdb")} /></div>
    {#if qr === "tmdb"}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="qr-open" tabindex="0">
        <QrCode text={relayUrl + "/tmdb"} size={device.tv ? 240 : 160} />
        <p class="muted">{t("settings.tmdb.phoneHint")}</p>
      </div>
    {/if}
  {/if}
  <div class="field-row">
    <label>
      {t("settings.tmdb.key")}
      <input bind:value={tmdbKey} placeholder={session.tmdb ? "••••••••••••" : ""} spellcheck="false" autocomplete="off" />
    </label>
    <div class="row">
      <ActionButton icon="check" primary busy={tmdbBusy} disabled={!tmdbKey.trim()} label={tmdbBusy ? t("settings.services.connecting") : t("settings.tmdb.save")} onclick={() => saveTmdb()} />
      {#if session.tmdb}
        <ActionButton icon="trash" disabled={tmdbBusy} label={t("settings.tmdb.remove")} confirm onclick={() => saveTmdb(true)} />
      {/if}
    </div>
  </div>
  {#if tmdbError}<ErrorCard message={tmdbError} />{/if}
</section>
</div>

{#if nav.admin}
  <div class="tile">
  <h2 class="group-title">{t("settings.invite.title")}</h2>
  <section class="card">
    <p class="muted">{t("settings.invite.intro")}</p>
    <p class="muted small">{t("settings.invite.relayHint")}</p>
    <div class="invite-fields">
      <label>{t("settings.services.seerrAddress")} <input bind:value={inviteSeerr} placeholder="https://seerr.mondomaine.fr" /></label>
      <label>{t("settings.services.tracearrAddress")} <input bind:value={inviteTracearr} placeholder="https://tracearr.mondomaine.fr" /></label>
    </div>
    {#if inviteCode}
      <div class="invite">
        <!-- Téléviseur : un arrêt de la télécommande, pour descendre jusqu'au QR code. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="invite-qr" bind:this={inviteQr} tabindex={device.tv ? 0 : undefined}><QrCode text={inviteCode} size={170} /></div>
        <div class="invite-side">
          <code class="invite-code">{inviteCode}</code>
          {#if !device.tv}
            <div class="row">
              <ActionButton icon="copy" iconed label={t("settings.invite.copyCode")} onclick={copyInviteCode} />
              <ActionButton icon={canShareImage && device.phone ? "share" : "image"} iconed label={canShareImage ? t("settings.invite.shareImage") : t("settings.invite.copyImage")} onclick={copyInviteImage} />
            </div>
          {/if}
        </div>
      </div>
    {/if}
  </section>
  </div>
{/if}
