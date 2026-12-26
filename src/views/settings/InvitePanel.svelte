<!-- Administrateur : en tête de Services, les adresses de son serveur à donner aux autres, puis l'invitation (code et QR
     code) qui les leur règle. Partagée ou réduite, elle tient en une ligne, jusqu'à ce que ses adresses changent. -->
<script lang="ts">
  import { errorText, type RelayFound, type Session } from "../../lib/api";
  import { device } from "../../lib/device";
  import { t } from "../../lib/i18n";
  import { encodeInvite, type Invite } from "../../lib/invite";
  import { toast } from "../../lib/nav.svelte";
  import Icon from "../../components/Icon.svelte";
  import QrCode from "../../components/QrCode.svelte";
  import ActionButton from "./ActionButton.svelte";
  import Fold from "./Fold.svelte";

  let { session, relay }: { session: Session; relay: RelayFound | null } = $props();

  /** Invitations déjà partagées, sur cet appareil : par serveur et adresses de départ. */
  const KEY = "maku.invites";
  type Addresses = Required<Invite>;
  function read(): Record<string, Addresses> {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  }

  // Au départ, les adresses de l'administrateur, ou celles de Maku Server ; modifiables, car il n'a pas besoin de s'être
  // connecté lui-même pour inviter.
  const initial = $derived<Addresses>({
    seerr: session.seerrUrl || (relay?.seerr ? relay.url + "/seerr" : ""),
    tracearr: session.tracearrUrl || (relay?.tracearr ? relay.url + "/tracearr" : ""),
  });
  const id = $derived(JSON.stringify([session.serverName, initial.seerr, initial.tracearr]));
  let shared = $state(read());
  let edited = $state<Addresses | null>(null);
  const addresses = $derived(edited ?? shared[id] ?? initial);

  const url = (v: unknown) => (typeof v === "string" && /^https?:\/\/[^\s]+$/.test(v.trim()) ? v.trim().replace(/\/+$/, "") : undefined);
  const code = $derived.by(() => {
    const invite = { seerr: url(addresses.seerr), tracearr: url(addresses.tracearr) };
    return invite.seerr || invite.tracearr ? encodeInvite(invite) : "";
  });

  /** Choix fait pendant cette visite ; sinon, une invitation déjà partagée est réduite. */
  let chosen = $state<boolean | null>(null);
  // Au téléphone, elle est entière dans son panneau, qui se replie comme les autres.
  const open = $derived(device.phone || !code || (chosen ?? !shared[id]));

  /** Partagée : l'encart reste comme il est, et sera réduit à la prochaine visite. */
  function remember() {
    chosen ??= open;
    shared = { ...read(), [id]: { ...addresses } };
    localStorage.setItem(KEY, JSON.stringify(shared));
  }
  function toggle() {
    if (open) remember();
    chosen = !open;
  }
  function edit(part: Partial<Addresses>) {
    chosen = true;
    edited = { ...addresses, ...part };
  }

  async function copyCode() {
    await navigator.clipboard.writeText(code);
    remember();
    toast(t("settings.invite.codeCopied"));
  }

  // Android : le presse-papiers de la page n'y garde pas d'image (« copiée », mais rien à coller) ; l'image passe
  // par le partage d'Android, qui propose aussi de la copier.
  const shareBridge = (window as { PlexrDevice?: { shareImage?(base64: string, name: string): void } }).PlexrDevice;
  const canShareImage = !!shareBridge?.shareImage;
  let qr = $state<HTMLElement>();

  // Le QR code en image PNG, à coller dans un message (ou, sur Android, à partager).
  async function copyImage() {
    const svg = qr?.querySelector("svg");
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
        remember();
        return;
      }
      const blob = await new Promise<Blob>((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error("image"))), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      remember();
      toast(t("settings.invite.imageCopied"));
    } catch (e) {
      toast(errorText(e), true);
    }
  }
</script>

<Fold id="invite" icon="userPlus" title={t("settings.invite.readyTitle")} status={!!code && !!shared[id] && t("settings.invite.ready")} bare>
<section class="card invite-panel" class:open aria-labelledby={device.phone ? undefined : "invite-title"} aria-label={device.phone ? t("settings.invite.readyTitle") : undefined}>
  {#if device.phone}
  <p class="muted">{t("settings.invite.setupIntro")}</p>
  {:else}
  <div class="head">
    <span class="badge"><Icon name="userPlus" size={open ? 22 : 18} /></span>
    <div class="title">
      <div class="name">
        <h2 id="invite-title">{open ? t("settings.invite.setupTitle") : t("settings.invite.readyTitle")}</h2>
        {#if open}<span class="role">{t("settings.users.administrator")}</span>{:else}<span class="ok">● {t("settings.invite.ready")}</span>{/if}
      </div>
      {#if open}<p class="muted">{t("settings.invite.setupIntro")}</p>{/if}
    </div>
    {#if code}
      <div class="actions">
        {#if !open && !device.tv}<ActionButton icon="copy" iconed label={t("settings.invite.copyCode")} onclick={copyCode} />{/if}
        <ActionButton icon={open ? "chevronUp" : "edit"} iconed label={open ? t("settings.invite.collapse") : t("settings.invite.edit")} onclick={toggle} />
      </div>
    {/if}
  </div>
  {/if}

  {#if open}
    <div class="steps">
      <div class="step">
        <h3><span class="number">1</span>{t("settings.invite.stepAddresses")}</h3>
        <label>{t("settings.services.seerrAddress")} <input value={addresses.seerr} oninput={(e) => edit({ seerr: e.currentTarget.value })} placeholder="https://seerr.mondomaine.fr" spellcheck="false" /></label>
        <label>{t("settings.services.tracearrAddress")} <input value={addresses.tracearr} oninput={(e) => edit({ tracearr: e.currentTarget.value })} placeholder="https://tracearr.mondomaine.fr" spellcheck="false" /></label>
        {#if !device.phone && !relay}<p class="muted small">{t("settings.invite.relayHint")}</p>{/if}
      </div>
      <div class="step">
        <h3><span class="number">2</span>{t("settings.invite.stepShare")}</h3>
        <div class="share">
          {#if code}
            <!-- Téléviseur : un arrêt de la télécommande, pour descendre jusqu'au QR code. -->
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div class="qr" bind:this={qr} tabindex={device.tv ? 0 : undefined}><QrCode text={code} size={150} /></div>
            <div class="side">
              <p class="muted small">{t("settings.invite.shareHint")}</p>
              {#if !device.tv}
                <div class="row">
                  <ActionButton icon="copy" iconed primary label={t("settings.invite.copyCode")} onclick={copyCode} />
                  <ActionButton icon={canShareImage && device.phone ? "share" : "image"} iconed label={canShareImage ? t("settings.invite.shareImage") : t("settings.invite.copyImage")} onclick={copyImage} />
                </div>
              {/if}
            </div>
          {:else}
            <div class="empty"><Icon name="image" size={28} /></div>
            <p class="muted small side">{t("settings.invite.shareEmpty")}</p>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</section>
</Fold>

<style>
  .invite-panel {
    gap: 20px;
    max-width: none;
  }

  .open {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: color-mix(in srgb, var(--accent) 7%, transparent);
  }

  .invite-panel:not(.open) {
    padding-block: 12px;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--accent);
  }

  .invite-panel:not(.open) .badge {
    width: 36px;
    height: 36px;
  }

  .title {
    display: grid;
    flex: 1;
    gap: 4px;
    min-width: 0;
  }

  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
  }

  h2,
  h3 {
    margin: 0;
    font-size: 18px;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 15px;
  }

  .role {
    padding: 2px 10px;
    border: 1px solid color-mix(in srgb, var(--accent) 60%, transparent);
    border-radius: 999px;
    color: var(--accent);
    font-size: 12px;
    font-weight: 600;
  }

  .name .ok {
    margin: 0;
  }

  .actions,
  .row {
    display: flex;
    gap: 8px;
  }

  .actions {
    flex: none;
  }

  .row {
    flex-wrap: wrap;
  }

  .steps {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr));
    gap: 24px 32px;
  }

  .step {
    display: grid;
    align-content: start;
    gap: 12px;
    min-width: 0;
  }

  .step label {
    display: grid;
    gap: 4px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .step input {
    width: 100%;
    min-width: 0;
  }

  .number {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 14px;
  }

  .share {
    display: flex;
    align-items: center;
    gap: 20px;
  }

  .qr,
  .empty {
    flex: none;
    border-radius: 12px;
  }

  .qr:focus {
    outline: 3px solid var(--accent);
    outline-offset: 6px;
  }

  .empty {
    display: grid;
    place-items: center;
    width: 110px;
    height: 110px;
    border: 2px dashed var(--border);
    color: var(--text-faint);
  }

  .side {
    display: grid;
    flex: 1;
    gap: 12px;
    min-width: 0;
  }

  /* Téléphone : le QR code au milieu, la consigne et les deux boutons dessous. */
  :global(html.phone) .share:has(.qr) {
    flex-direction: column;
    gap: 14px;
  }

  :global(html.phone) .share:has(.qr) .side {
    justify-items: center;
    width: 100%;
    text-align: center;
  }
</style>
