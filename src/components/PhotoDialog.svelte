<script lang="ts">
  // Photo de profil : la choisir, la cadrer dans le rond (glisser, agrandir), l'envoyer ou la retirer. Plex la garde
  // sur le compte, Jellyfin et Emby sur leur serveur : la fenêtre dit où elle change.
  import { onDestroy } from "svelte";
  import { api, errorText, type Account, type Session } from "../lib/api";
  import { closeOnBack, toast } from "../lib/nav.svelte";
  import { cropped, keepInside, MAX_ZOOM, square } from "../lib/photo";
  import { t } from "../lib/i18n";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";

  let { account, session, onclose, onchange }: { account: Account; session: Session; onclose: () => void; onchange: (account: Account) => void } = $props();

  let picker = $state<HTMLInputElement>();
  let image = $state<HTMLImageElement | null>(null);
  let framing = $state({ x: 0.5, y: 0.5, zoom: 1 });
  let frame = $state(0);
  /** Dernier point du doigt ou de la souris pendant le déplacement. */
  let held: { x: number; y: number } | null = null;
  let busy = $state(false);
  let error = $state<string | null>(null);

  $effect(() => closeOnBack(onclose));
  onDestroy(() => image && URL.revokeObjectURL(image.src));

  function choose(file: File | undefined) {
    if (!file) return;
    error = null;
    const next = new Image();
    next.onload = () => {
      if (image) URL.revokeObjectURL(image.src);
      image = next;
      framing = { x: 0.5, y: 0.5, zoom: 1 };
    };
    next.onerror = () => {
      URL.revokeObjectURL(next.src);
      error = t("photo.unreadable");
    };
    next.src = URL.createObjectURL(file);
  }

  /** Place de l'image dans le rond. */
  const placed = $derived.by(() => {
    if (!image || !frame) return "";
    const s = square(image.naturalWidth, image.naturalHeight, framing);
    const k = frame / s.side;
    return `width:${image.naturalWidth * k}px;height:${image.naturalHeight * k}px;transform:translate(${-s.left * k}px,${-s.top * k}px)`;
  });

  function change(next: Partial<typeof framing>) {
    if (image && !busy) framing = keepInside(image.naturalWidth, image.naturalHeight, { ...framing, ...next });
  }

  /** Déplace l'image de tant de pixels à l'écran. */
  function move(dx: number, dy: number) {
    if (!image) return;
    const k = frame / square(image.naturalWidth, image.naturalHeight, framing).side;
    change({ x: framing.x - dx / k / image.naturalWidth, y: framing.y - dy / k / image.naturalHeight });
  }

  function drag(e: PointerEvent) {
    if (!held) return;
    move(e.clientX - held.x, e.clientY - held.y);
    held = { x: e.clientX, y: e.clientY };
  }

  function onkeydown(e: KeyboardEvent) {
    const by = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[e.key];
    if (!by) return;
    e.preventDefault();
    move(by[0], by[1]);
  }

  async function send(data: string | null) {
    busy = true;
    error = null;
    try {
      onchange(await api.setProfilePhoto(data));
      toast(t(data ? "photo.saved" : "photo.removed"));
      onclose();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}>
  <div class="dialog" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t("photo.change")} tabindex="-1">
    <h2>{t("photo.change")}</h2>
    <p class="muted">{session.serverKind === "plex" ? t("photo.plex") : t("photo.server", { server: session.serverName ?? session.serverBrand })}</p>

    {#if image}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="frame crop"
        role="group"
        aria-label={t("photo.move")}
        tabindex="0"
        bind:clientWidth={frame}
        {onkeydown}
        onpointerdown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), (held = { x: e.clientX, y: e.clientY }))}
        onpointermove={drag}
        onlostpointercapture={() => (held = null)}
        onwheel={(e) => (e.preventDefault(), change({ zoom: framing.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1) }))}
      >
        <img src={image.src} alt="" draggable="false" style={placed} />
      </div>
      <label class="zoom">
        <Icon name="image" size={14} />
        <input type="range" min="1" max={MAX_ZOOM} step="0.01" value={framing.zoom} aria-label={t("photo.zoom")} oninput={(e) => change({ zoom: Number(e.currentTarget.value) })} />
        <Icon name="image" size={22} />
      </label>
    {:else if account.thumb}
      <div class="frame"><img class="now" src={account.thumb} alt="" /></div>
    {:else}
      <div class="frame empty"><Icon name="user" size={84} /></div>
    {/if}

    {#if error}<ErrorCard message={error} />{/if}

    <div class="actions">
      {#if image}
        <button class="btn" disabled={busy} onclick={() => picker?.click()}>{t("photo.other")}</button>
        <button class="btn primary" disabled={busy} onclick={() => send(cropped(image!, framing))}>{busy ? t("photo.saving") : t("photo.save")}</button>
      {:else}
        {#if account.thumb}<button class="btn" disabled={busy} onclick={() => send(null)}><Icon name="trash" size={16} /> {t("photo.remove")}</button>{/if}
        <button class="btn primary" disabled={busy} onclick={() => picker?.click()}><Icon name="image" size={16} /> {t("photo.choose")}</button>
      {/if}
    </div>
    <input bind:this={picker} type="file" accept="image/jpeg,image/png,image/webp" hidden onchange={(e) => (choose(e.currentTarget.files?.[0]), (e.currentTarget.value = ""))} />
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: #000a;
  }

  .dialog {
    display: grid;
    justify-items: center;
    gap: 16px;
    width: min(400px, 92vw);
    max-height: 92vh;
    padding: 22px 24px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 28px;
    background: var(--bg-elev);
    text-align: center;
  }

  h2,
  p {
    margin: 0;
  }

  p {
    margin-top: -8px;
    font-size: 14px;
    text-wrap: balance;
  }

  .frame {
    position: relative;
    width: min(240px, 60vw);
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 50%;
    background: var(--bg-hover);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 60%, transparent);
  }

  .crop {
    cursor: grab;
    touch-action: none;
  }

  .crop:active {
    cursor: grabbing;
  }

  .crop img {
    position: absolute;
    top: 0;
    left: 0;
    max-width: none;
    user-select: none;
    pointer-events: none;
  }

  .now {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .empty {
    display: grid;
    place-items: center;
    color: var(--text-faint);
  }

  .zoom {
    display: flex;
    align-items: center;
    gap: 10px;
    width: min(240px, 60vw);
    color: var(--text-dim);
  }

  .zoom input {
    flex: 1;
    min-width: 0;
    accent-color: var(--accent);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
  }
</style>
