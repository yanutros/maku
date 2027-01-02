<script lang="ts">
  import ErrorCard from "../components/ErrorCard.svelte";
  import { onDestroy, onMount, untrack } from "svelte";
  import { listen } from "@tauri-apps/api/event";
  import { api, errorText, type KeptAccount, type LoginPin, type Session } from "../lib/api";
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";
  import { release, remote, stop } from "../lib/player.svelte";
  import Logo from "../components/Logo.svelte";
  import Wordmark from "../components/Wordmark.svelte";
  import QrCode from "../components/QrCode.svelte";
  import PasswordInput from "../components/PasswordInput.svelte";
  import Icon from "../components/Icon.svelte";
  import PosterWall from "../components/PosterWall.svelte";
  import ServerMark from "../components/ServerMark.svelte";
  import AccountPicker from "../components/AccountPicker.svelte";

  /**
   * `current` : « Qui regarde ? », au lancement ou depuis le menu, alors que ce compte Jellyfin ou Emby est ouvert.
   * `cancel` : revenir sans changer. `onLeave` : son serveur vient d'être quitté, il n'y a plus où revenir.
   */
  let { onDone, current: opened = null, cancel, onLeave }: { onDone: (switched: boolean) => void; current?: string | null; cancel?: () => void; onLeave?: () => void } = $props();
  let left = $state(false);
  const current = $derived(left ? null : opened);
  function leave() {
    left = true;
    onLeave?.();
  }

  // D'abord le choix du serveur : Plex, Jellyfin ou Emby (le même formulaire, sans Quick Connect pour Emby).
  let server = $state<"plex" | "jellyfin" | "emby" | null>(null);
  let pin = $state<LoginPin | null>(null);
  let mode = $state<"browser" | "link">("browser");
  let error = $state<string | null>(null);
  /**
   * Relevé en cours (toutes les 2 s : le code a-t-il été validé ?). Un seul à la fois, et jamais deux demandes en
   * même temps : avec un minuteur, une réponse lente laissait deux relevés se chevaucher, qui terminaient chacun la
   * connexion ; et « Nouveau code » pendant une réponse en vol arrêtait le mauvais minuteur.
   */
  let watching = 0;
  const stopWatching = () => void watching++;

  function watch(check: () => Promise<boolean>) {
    const mine = ++watching;
    void (async () => {
      while (mine === watching) {
        await new Promise((r) => setTimeout(r, 2000));
        if (mine !== watching) return;
        try {
          if (await check()) {
            if (mine !== watching) return;
            watching++;
            onDone(true);
            return;
          }
        } catch (e) {
          if (mine !== watching) return;
          watching++;
          error = errorText(e);
          return;
        }
      }
    })();
  }

  // Deux façons de se connecter : valider dans le navigateur de l'appareil, ou saisir un code
  // sur plex.tv/link depuis un téléphone (indispensable sur téléviseur).
  async function login(next: "browser" | "link") {
    server = "plex";
    mode = next;
    error = null;
    stopWatching();
    try {
      const p = await api.startLogin(next === "link");
      pin = p;
      watch(() => api.pollLogin(p.pinId));
    } catch (e) {
      error = errorText(e);
    }
  }

  // Connexions gardées : on revient à Plex ou au serveur Jellyfin sans se reconnecter.
  let remembered = $state<Pick<Session, "plexRemembered" | "accounts" | "lastKind" | "serverKinds"> | null>(null);
  let resuming = $state<"jellyfin" | "emby" | null>(null);
  onMount(() => {
    api.session().then((s) => {
      remembered = s;
      // Plex seul (Réglages → Compte) : on va droit à sa connexion. « Jellyfin / Emby » laisse le choix
      // entre les deux, avec la connexion gardée : pas de formulaire vide à remplir à chaque changement.
      const open = s.accounts.find((a) => a.key === current);
      if (open) picking = open.emby ? "emby" : "jellyfin";
      else if (s.serverKinds === "plex") choosePlex();
      // On quitte un serveur Jellyfin (ou Emby) où plusieurs comptes sont gardés : leur choix, tout de suite.
      else if ((s.lastKind === "jellyfin" || s.lastKind === "emby") && kept(s.lastKind).length > 1) picking = s.lastKind;
    }, () => {});
  });

  // Plex : sur téléviseur, pas de navigateur, le code s'affiche tout de suite.
  async function choosePlex() {
    if (remembered?.plexRemembered) {
      try {
        await api.resumePlex();
        onDone(true);
      } catch (e) {
        error = errorText(e);
      }
    } else if (device.tv) login("link");
    else server = "plex";
  }

  // Comptes gardés, ceux de Jellyfin et ceux d'Emby à part. À plusieurs, on choisit le sien ; seul, il s'ouvre aussitôt.
  type Brand = "jellyfin" | "emby";
  let picking = $state<Brand | null>(null);
  const kept = (kind: Brand) => remembered?.accounts.filter((a) => a.emby === (kind === "emby")) ?? [];

  const hint = (kind: Brand, none: string) => {
    const list = kept(kind);
    return list.length > 1 ? t("accounts.count", { count: list.length }) : list.length ? (list[0].user ?? list[0].server) : none;
  };

  // Les trois services, avec leur compte gardé s'il y en a un. Le dernier quitté est mis en avant.
  const choices = $derived([
    { kind: "plex" as const, name: "Plex", saved: !!remembered?.plexRemembered, hint: remembered?.plexRemembered ? t("login.connected") : t("login.plexHint") },
    { kind: "jellyfin" as const, name: "Jellyfin", saved: kept("jellyfin").length > 0, hint: hint("jellyfin", t("login.jellyfinHint")) },
    { kind: "emby" as const, name: "Emby", saved: kept("emby").length > 0, hint: hint("emby", t("login.embyHint")) },
  ]);
  const known = $derived((choices.find((c) => c.saved && c.kind === remembered?.lastKind) ?? choices.find((c) => c.saved))?.kind ?? null);
  const BRANDS = { plex: "Plex", jellyfin: "Jellyfin", emby: "Emby" };

  async function chooseJellyfin(kind: Brand) {
    const [saved, ...more] = kept(kind);
    if (!saved) return addAccount(kind);
    if (more.length) {
      picking = kind;
      return;
    }
    if (saved.expired) return signInAgain(saved);
    resuming = kind;
    error = null;
    try {
      await api.resumeJellyfin(saved.key);
      onDone(true);
    } catch (e) {
      // Session fermée ou serveur injoignable : le formulaire, avec l'adresse déjà remplie.
      signInAgain(saved, errorText(e));
    } finally {
      resuming = null;
    }
  }

  /** Un compte gardé qui demande à se reconnecter : il ne reste que le mot de passe à saisir. */
  function signInAgain(a: KeptAccount, message?: string) {
    jfUrl = a.url;
    jfUser = a.user ?? "";
    jfPassword = "";
    server = a.emby ? "emby" : "jellyfin";
    error = message ?? null;
  }

  /** Jellyfin (ou Emby), avec un autre compte. L'adresse est proposée s'il n'y a qu'un serveur connu. */
  function addAccount(kind: Brand) {
    const urls = new Set(kept(kind).map((a) => a.url));
    jfUrl = urls.size === 1 ? [...urls][0] : "";
    jfUser = jfPassword = "";
    error = null;
    server = kind;
  }

  /** Un compte a été retiré, ou son nom est arrivé. À un seul, il n'y a plus de choix à faire. */
  function accountsChanged(list: KeptAccount[]) {
    if (!remembered) return;
    remembered = { ...remembered, accounts: list };
    if (current && !list.some((a) => a.key === current)) leave();
    if (picking && kept(picking).length < 2) void toServices();
  }

  /** L'écran des services. Un compte encore ouvert est quitté d'abord, et reste gardé. */
  async function toServices() {
    if (current) {
      if (remote.target) release();
      else stop();
      try {
        await api.forgetServer();
      } catch (e) {
        error = errorText(e);
      }
      leave();
    }
    picking = null;
  }

  // --- Jellyfin : adresse du serveur, identifiant, mot de passe ---
  let jfUrl = $state("");
  let jfUser = $state("");
  let jfPassword = $state("");
  let jfBusy = $state(false);

  async function loginJellyfin(e?: SubmitEvent) {
    e?.preventDefault();
    jfBusy = true;
    error = null;
    try {
      await api.jellyfinLogin(jfUrl, jfUser, jfPassword, server === "emby");
      return true;
    } catch (err) {
      error = errorText(err);
      return false;
    } finally {
      jfBusy = false;
    }
  }

  async function submitJellyfin(e: SubmitEvent) {
    if (await loginJellyfin(e)) onDone(true);
  }

  // Téléviseur : un QR code ouvre sur le téléphone une page où saisir l'adresse, l'identifiant et le mot
  // de passe (relais sur le réseau local, voir relay.rs), plutôt qu'au clavier de la télécommande.
  let relayUrl = $state<string | null>(null);
  $effect(() => {
    const brand = server === "emby" ? "Emby" : server === "jellyfin" ? "Jellyfin" : null;
    if (!device.tv || !brand || quickCode) return;
    let closed = false;
    let unlisten: (() => void) | undefined;
    // Adresse déjà saisie sur la télé : lue une fois, sans relancer le relais à chaque touche.
    api.relayStart(brand, untrack(() => jfUrl.trim())).then(
      (url) => {
        if (!closed) relayUrl = url;
      },
      () => {},
    );
    listen<string>("relay-login", async (e) => {
      let form: { url?: string; username?: string; password?: string };
      try {
        form = JSON.parse(e.payload);
      } catch {
        return;
      }
      jfUrl = form.url ?? "";
      jfUser = form.username ?? "";
      jfPassword = form.password ?? "";
      api.relayStatus({ step: "connecting" }).catch(() => {});
      const ok = await loginJellyfin();
      await api.relayStatus(ok ? { step: "done" } : { step: "error", error }).catch(() => {});
      if (ok) {
        jfPassword = "";
        onDone(true);
      }
    }).then((f) => (closed ? f() : (unlisten = f)));
    return () => {
      closed = true;
      unlisten?.();
      api.relayStop().catch(() => {});
      relayUrl = null;
    };
  });

  // Quick Connect : un code à valider dans Jellyfin (Profil → Quick Connect), sans mot de passe.
  let quickCode = $state<string | null>(null);

  async function quickConnect() {
    error = null;
    stopWatching();
    try {
      const qc = await api.jellyfinQuickStart(jfUrl);
      quickCode = qc.code;
      watch(() => api.jellyfinQuickPoll(jfUrl, qc.secret, qc.device));
    } catch (e) {
      error = errorText(e);
    }
  }

  function back() {
    stopWatching();
    quickCode = null;
    server = null;
    pin = null;
    error = null;
  }


  onDestroy(stopWatching);
</script>

{#snippet code(value: string)}
  <div class="code">{#each value.split("") as c, i (i)}<span>{c}</span>{/each}</div>
{/snippet}

{#if picking && server === null}
  {@const kind = picking}
  <AccountPicker
    accounts={kept(kind)}
    brand={BRANDS[kind]}
    {onDone}
    onAdd={() => addAccount(kind)}
    onSignIn={signInAgain}
    {current}
    {cancel}
    onServices={toServices}
    onChange={accountsChanged}
  />
{:else}
<div class="login" class:sheet={device.phone} class:filling={server !== null} class:wide={device.tv && (server === "jellyfin" || server === "emby") && !quickCode}>
  {#if !device.phone}
    <PosterWall />
    <div class="veil" aria-hidden="true"></div>
  {/if}
  <div class="scroll">
    <div class="brand">
      <h1 class="name" aria-label="Maku"><Logo size={device.phone ? 72 : 116} bare /><Wordmark size={device.phone ? 92 : 148} /></h1>
      {#if !device.phone}<p>{t("login.tagline")}</p>{/if}
    </div>

    <div class="panel">
      {#if server === null}
        <!-- Le serveur de médias : Plex, Jellyfin ou Emby. -->
        <!-- Un mot d'accueil la première fois seulement : ensuite, les comptes gardés parlent d'eux-mêmes. -->
        {#if remembered && !known}<h2 class="intro">{t("login.welcome")}</h2>{/if}
        <div class="servers">
          {#each choices as c (c.kind)}
            <div class="line">
              <button
                class="server-btn {c.kind}"
                class:known={c.kind === known}
                data-nav-default={c.kind === (known ?? "plex") ? "" : undefined}
                disabled={!!resuming}
                onclick={() => (c.kind === "plex" ? choosePlex() : chooseJellyfin(c.kind))}
              >
                <ServerMark kind={c.kind} size={44} />
                <span class="server-name">{c.name}</span>
                <span class="hint">{resuming === c.kind ? t("login.connecting") : c.hint}</span>
                <Icon name="chevronRight" size={18} />
              </button>
              <!-- À plusieurs comptes, « Ajouter » est avec eux, sur l'écran de choix. -->
              {#if c.kind !== "plex" && kept(c.kind).length === 1}
                <button class="other" onclick={() => addAccount(c.kind as Brand)} aria-label="{t("login.otherAccount")} · {c.name}" title="{t("login.otherAccount")} · {c.name}">
                  <Icon name="userPlus" size={20} />
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {:else}
        <div class="step">
          <button class="btn round" onclick={back} aria-label={t("login.back")}><Icon name="back" /></button>
          <ServerMark kind={server} size={40} />
          <h2>{BRANDS[server]}</h2>
        </div>
        {#if server === "jellyfin" && quickCode}
          <p>{t("login.quickConnectHint")}</p>
          {@render code(quickCode)}
          <p class="muted small">{t("login.autoConnect")}</p>
        {:else if server === "jellyfin" || server === "emby"}
          <div class="jf-wrap" class:with-qr={device.tv}>
            <form class="jf" onsubmit={submitJellyfin}>
              <label>{server === "emby" ? t("login.embyUrl") : t("login.jellyfinUrl")} <input bind:value={jfUrl} placeholder="http://192.168.1.10:8096" autocomplete="url" autocapitalize="off" spellcheck="false" required /></label>
              <label>{t("login.username")} <input bind:value={jfUser} autocomplete="username" autocapitalize="off" spellcheck="false" /></label>
              <label>{t("login.password")} <PasswordInput bind:value={jfPassword} /></label>
              <div class="actions">
                <button type="submit" class="btn primary" disabled={jfBusy}>{jfBusy ? t("login.connecting") : t("login.connect")}</button>
                {#if server === "jellyfin"}
                  <button type="button" class="btn" disabled={!jfUrl.trim()} onclick={quickConnect}>{t("login.quickConnect")}</button>
                {/if}
              </div>
            </form>
            {#if device.tv}
              <div class="phone-qr">
                {#if relayUrl}<QrCode text={relayUrl} size={220} />{:else}<div class="qr-wait skeleton"></div>{/if}
                <p class="muted small">{t("login.phoneQr")}</p>
              </div>
            {/if}
          </div>
        {:else if pin && mode === "link"}
          <p>{t("login.goTo")} <span class="site">plex.tv/link</span> {t("login.enterCode")}</p>
          {@render code(pin.code)}
          <p class="muted small">{t("login.autoConnect")}</p>
          <div class="actions">
            <button class="btn" onclick={() => login("link")} data-nav-default>{t("login.newCode")}</button>
            {#if !device.tv}<button class="btn" onclick={() => login("browser")}>{t("login.useBrowser")}</button>{/if}
          </div>
        {:else if pin}
          <p>{t("login.validateInBrowser")}</p>
          <div class="actions">
            <button class="btn" onclick={() => login("browser")}>{t("login.restart")}</button>
            <button class="btn" onclick={() => login("link")}>{t("login.useCode")}</button>
          </div>
        {:else}
          <div class="actions">
            <button class="btn primary" onclick={() => login("browser")}>{t("login.signIn")}</button>
            <button class="btn" onclick={() => login("link")}>{t("login.withCode", { site: "plex.tv/link" })}</button>
          </div>
        {/if}
      {/if}
      {#if error}<ErrorCard message={error} />{/if}
    </div>
  </div>
</div>
{/if}

<style>
  .login {
    --panel: 390px;
    position: relative;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
  }

  .login.wide {
    --panel: 660px;
  }

  /* Le mur s'éteint au milieu, derrière le nom de Maku et le panneau, et un peu sur les bords. */
  .veil {
    position: absolute;
    inset: 0;
    background:
      radial-gradient(
        ellipse max(58vw, 520px) 82vh at 50% 52%,
        color-mix(in srgb, var(--bg) 97%, transparent) 30%,
        color-mix(in srgb, var(--bg) 78%, transparent) 62%,
        color-mix(in srgb, var(--bg) 38%, transparent)
      ),
      linear-gradient(transparent 70%, var(--bg));
  }

  /* La page ne défile pas (body) : un panneau plus haut que l'écran défile ici. */
  .scroll {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, var(--panel));
    align-content: safe center;
    justify-content: center;
    gap: 68px;
    height: 100%;
    padding: calc(24px + var(--safe-top)) 24px calc(24px + var(--safe-bottom));
    overflow-y: auto;
  }

  /* Plus large que le panneau : il en déborde autant des deux côtés, pour rester au milieu. */
  .brand {
    display: grid;
    justify-self: center;
    width: max-content;
    justify-items: center;
    text-align: center;
  }

  .name {
    display: flex;
    align-items: center;
    gap: 28px;
  }

  .brand p {
    margin: 16px 0 0;
    font-size: 23px;
  }

  .panel {
    display: grid;
    gap: 18px;
    min-width: 0;
  }

  h1,
  h2 {
    margin: 0;
  }

  h2 {
    font-size: 30px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }

  .panel p {
    margin: 0;
  }

  .intro {
    text-align: center;
  }

  .servers {
    display: grid;
    gap: 12px;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .server-btn {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 14px;
    min-width: 0;
    height: 64px;
    padding: 0 20px 0 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: #ffffff12;
    text-align: left;
    transition: background 0.15s, transform 0.15s;
  }

  .server-btn:hover:not(:disabled) {
    background: #ffffff21;
  }

  .server-btn:active:not(:disabled) {
    transform: scale(0.98);
  }

  .server-btn:disabled {
    opacity: 0.6;
  }

  /* Le dernier serveur quitté, aux couleurs de sa marque (assombries pour que le texte blanc reste lisible). */
  .server-btn.known {
    border-color: transparent;
    background: var(--brand);
    color: #fff;
  }

  .server-btn.known:hover:not(:disabled) {
    background: var(--brand);
    filter: brightness(1.1);
  }

  .server-btn.plex {
    --brand: #e5a00d;
  }

  .server-btn.known.plex {
    color: #1a1300;
  }

  .server-btn.jellyfin {
    --brand: linear-gradient(100deg, #8a45a8, #0b78ad);
  }

  .server-btn.emby {
    --brand: #2a8235;
  }

  .server-name {
    flex: none;
    font-size: 18px;
    font-weight: 700;
  }

  .hint {
    flex: 1;
    overflow: hidden;
    color: var(--text-dim);
    font-size: 13px;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .known .hint {
    color: inherit;
  }

  /* La pastille se détache du bouton, de la même couleur. */
  .known :global(.mark) {
    box-shadow: 0 0 0 2px #ffffff8c;
  }

  .other {
    display: grid;
    flex: none;
    place-items: center;
    width: 48px;
    height: 48px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 50%;
    background: #ffffff12;
    color: var(--text);
  }

  .other:hover {
    background: #ffffff21;
  }

  .step {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .site {
    color: var(--accent);
    font-weight: 800;
  }

  .code {
    display: flex;
    gap: 10px;
  }

  .code span {
    display: grid;
    flex: 1;
    place-items: center;
    min-width: 0;
    max-width: 78px;
    height: 84px;
    border: 1px solid #ffffff26;
    border-radius: 22px;
    background: var(--bg-elev);
    font-size: 38px;
    font-weight: 800;
  }

  .actions {
    display: grid;
    gap: 10px;
  }

  .actions .btn {
    height: 50px;
    font-size: 15px;
  }

  .small {
    font-size: 13px;
  }

  .jf {
    display: grid;
    gap: 14px;
  }

  .jf .actions {
    margin-top: 4px;
  }

  .jf label {
    display: grid;
    gap: 6px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .jf :global(input) {
    height: 48px;
    padding-left: 20px;
    font-size: 16px;
  }

  /* Téléviseur : le formulaire et, à côté, le QR code pour tout saisir sur le téléphone. */
  .with-qr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 240px;
    align-items: center;
    gap: 36px;
  }

  .phone-qr {
    display: grid;
    justify-items: center;
    gap: 10px;
    text-align: center;
  }

  .qr-wait {
    width: 220px;
    height: 220px;
    border-radius: 12px;
  }

  /* Écran bas : le nom rend sa place au formulaire (télé, petite fenêtre), sinon il faudrait défiler. */
  @media (max-height: 860px) {
    .filling:not(.sheet) .scroll {
      gap: 32px;
    }

    .filling:not(.sheet) .brand {
      zoom: 0.62;
    }
  }

  @media (max-height: 620px), (max-width: 520px) {
    .login:not(.sheet) .scroll {
      gap: 28px;
    }

    .login:not(.sheet) .brand {
      zoom: 0.55;
    }
  }

  /* Téléphone : une seule carte, très arrondie, sur deux lueurs. */
  .sheet {
    background:
      radial-gradient(90% 45% at 10% 8%, color-mix(in srgb, var(--accent) 28%, transparent), transparent),
      radial-gradient(90% 45% at 95% 95%, #1f6f8a4d, transparent),
      var(--bg);
  }

  /* La carte au milieu de l'écran, le nom à mi-chemin entre elle et le haut. Formulaire plus haut que la place
     restante : la rangée du bas cède la sienne d'abord. */
  .sheet .scroll {
    grid-template-rows: minmax(auto, 1fr) auto minmax(0, 1fr);
    grid-template-columns: minmax(0, 420px);
    align-content: stretch;
    gap: 20px;
    padding: calc(20px + var(--safe-top)) 16px calc(20px + var(--safe-bottom));
  }

  .sheet .brand {
    align-self: center;
  }

  .sheet .name {
    gap: 18px;
  }

  .sheet .panel {
    padding: 26px 18px 20px;
    border: 1px solid #ffffff1a;
    border-radius: 36px;
    background: color-mix(in srgb, var(--bg-elev) 88%, transparent);
    box-shadow: 0 24px 60px #0008;
  }

  .sheet h2 {
    font-size: 24px;
  }

  /* Le compte sous le nom, plutôt qu'à droite où il manquerait de place. */
  .sheet .server-btn {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-content: center;
    gap: 0 14px;
    padding-right: 16px;
  }

  .sheet .server-btn :global(.mark),
  .sheet .server-btn :global(svg:last-child) {
    grid-row: 1 / span 2;
  }

  .sheet .server-btn :global(svg:last-child) {
    grid-column: 3;
  }

  .sheet .server-name {
    align-self: end;
    font-size: 16px;
    line-height: 1.25;
  }

  .sheet .hint {
    grid-column: 2;
    align-self: start;
    text-align: left;
    line-height: 1.3;
  }

  .sheet .code {
    gap: 6px;
  }

  .sheet .code span {
    height: 66px;
    border-radius: 18px;
    font-size: 28px;
  }
</style>
