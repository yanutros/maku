<script lang="ts">
  // Choix de l'appareil qui joue la musique : celui-ci, un autre où Maku est ouvert (avec Maku Server), ou une enceinte /
  // un téléviseur Chromecast du réseau. Sur iPad et iPhone sans autre appareil, le bouton ouvre le sélecteur AirPlay.
  import Icon from "./Icon.svelte";
  import { errorText } from "../lib/api";
  import { t } from "../lib/i18n";
  import { closeOnBack, toast } from "../lib/nav.svelte";
  import { airPlayAvailable, cast, castAvailable, castTo, findCastDevices, remote, remoteName, showAirPlay, type Kind } from "../lib/player.svelte";
  import { kind, listenHere, listenOn } from "../lib/remoteLink.svelte";

  /** `label` : une pilule avec le nom de l'appareil qui joue, au lieu de l'icône seule. */
  let { size = 19, up = true, big = false, label = "" }: { size?: number; up?: boolean; big?: boolean; label?: string } = $props();

  let open = $state(false);
  // Retour et Échap ferment la liste des appareils.
  $effect(() => (open ? closeOnBack(() => (open = false)) : undefined));
  let root = $state<HTMLElement>();
  let menu = $state<HTMLElement>();
  // Position du menu à l'écran : la barre coupe ce qui la dépasse, le menu est donc rattaché à la page.
  let pos = $state({ right: 0, top: 0, bottom: 0 });
  const linked = $derived(remote.devices.length > 0);
  // Chromecast : seulement pour la musique d'ici.
  const casting = $derived(castAvailable() && !remote.target);
  const name = $derived(linked ? t("remote.title") : airPlayAvailable() ? t("cast.airplay") : t("cast.title"));
  const playingOn = $derived(remote.target ? remoteName(remote.target) : (cast.device?.name ?? ""));

  function place() {
    const r = root?.getBoundingClientRect();
    if (!r) return;
    pos = { right: Math.max(8, Math.min(window.innerWidth - r.right, window.innerWidth - 270)), top: r.bottom + 8, bottom: window.innerHeight - r.top + 10 };
  }

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  function toggle() {
    if (airPlayAvailable() && !linked) return showAirPlay();
    open = !open;
    if (open) place();
    if (open && casting) findCastDevices().catch((e) => toast(errorText(e), true));
  }

  function choose(change: () => Promise<void> | void) {
    open = false;
    Promise.resolve(change()).catch((e) => toast(errorText(e), true));
  }

  const iconOf = (k: Kind) => (k === "phone" || k === "tablet" ? k : "screen");
  const here = () => (remote.target ? listenHere() : castTo(null));

  function outside(e: PointerEvent) {
    const t = e.target as Node;
    if (open && root && !root.contains(t) && !menu?.contains(t)) open = false;
  }
</script>

<svelte:window onpointerdown={outside} onresize={() => (open = false)} />

{#if castAvailable() || airPlayAvailable() || linked}
  <div class="cast" bind:this={root}>
    <button
      class="ctl"
      class:big
      class:label={!!label}
      class:on={!!playingOn}
      class:busy={cast.connecting}
      onclick={toggle}
      aria-label={label ? `${label} · ${name}` : name}
      title={playingOn ? t("cast.on", { name: playingOn }) : name}
      aria-expanded={open}
    >
      <Icon name={linked ? "devices" : "cast"} {size} />
      {#if label}<span>{label}</span>{/if}
    </button>
    {#if open}
      <div
        class="menu"
        class:up
        role="menu"
        bind:this={menu}
        use:portal
        style:right="{pos.right}px"
        style:top={up ? null : `${pos.top}px`}
        style:bottom={up ? `${pos.bottom}px` : null}
      >
        <div class="head">{name}</div>
        <button role="menuitemradio" aria-checked={!playingOn} class:on={!playingOn} onclick={() => choose(here)}>
          <Icon name={linked ? iconOf(kind()) : "music"} size={16} />
          <span>{linked ? t(`remote.thisDevice.${kind()}`) : t("cast.thisDevice")}</span>
          {#if !playingOn}<Icon name="check" size={16} />{:else if remote.target}<em>{t("remote.listenHere")}</em>{/if}
        </button>
        {#each remote.devices as d (d.id)}
          {@const on = remote.target === d.id}
          <button role="menuitemradio" aria-checked={on} class:on onclick={() => choose(() => listenOn(d.id))}>
            <Icon name={iconOf(d.kind)} size={16} />
            <span class="kind">{remoteName(d.id)}</span>
            {#if on}<em>{t(d.playing?.paused ? "remote.paused" : "remote.playing")}</em>{/if}
          </button>
        {/each}
        {#if casting}
          {#each cast.devices as d (d.id)}
            <button role="menuitemradio" aria-checked={cast.device?.id === d.id} class:on={cast.device?.id === d.id} onclick={() => choose(() => castTo(d))}>
              <Icon name="cast" size={16} />
              <span>{d.name}</span>
              {#if cast.device?.id === d.id}<Icon name="check" size={16} />{/if}
            </button>
          {/each}
          {#if cast.searching}
            <div class="note">{t("cast.searching")}</div>
          {:else if !cast.devices.length && !linked}
            <div class="note">{t("cast.none")}</div>
          {/if}
        {:else if airPlayAvailable() && !remote.target}
          <button role="menuitem" onclick={() => choose(showAirPlay)}><Icon name="cast" size={16} /><span>{t("cast.airplay")}</span></button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .cast {
    position: relative;
  }

  .ctl {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: #ffffffb0;
    transition: background 0.15s, color 0.15s;
  }

  .ctl.big {
    width: 48px;
    height: 48px;
    color: #fff;
  }

  /* « Sur PC » : l'appareil qui joue, en toutes lettres. */
  .ctl.label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    width: auto;
    height: 34px;
    padding: 0 14px;
    border-radius: 999px;
    background: #ffffff14;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
  }

  .ctl:hover {
    background: #ffffff1a;
    color: #fff;
  }

  .ctl.on {
    color: var(--accent);
  }

  .busy {
    animation: pulse 1s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.4;
    }
  }

  .menu {
    position: fixed;
    z-index: 200;
    display: grid;
    min-width: 250px;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: 20px;
    background: var(--bg-elev, var(--bg-mid));
    box-shadow: 0 18px 40px #0009;
  }

  .head {
    padding: 6px 10px 8px;
    color: var(--text-dim);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .menu button {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    padding: 9px 10px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 14px;
    text-align: left;
  }

  .menu button span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu em {
    color: var(--text-dim);
    font-size: 12px;
    font-style: normal;
  }

  .menu .on em {
    color: inherit;
  }

  .kind::first-letter {
    text-transform: uppercase;
  }

  /* Un nom coupé garde sa première lettre en capitale : `::first-letter` demande un bloc. */
  .menu .kind {
    display: block;
  }

  :global(html.touch) .menu button {
    min-height: 46px;
  }

  .menu button:hover {
    background: #ffffff10;
  }

  .menu button.on {
    color: var(--accent);
  }

  .note {
    padding: 8px 10px;
    color: var(--text-dim);
    font-size: 12px;
  }
</style>
