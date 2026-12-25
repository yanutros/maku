<!-- Première connexion d'un administrateur, sans Maku Server ni plugin sur son serveur : ce qu'ils apportent, et le
     guide pour les installer. Une seule fois par serveur et par appareil. -->
<script lang="ts">
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";
  import { go } from "../lib/nav.svelte";
  import { guideUrl, openGuide, setup, usesPlugin } from "../lib/setup.svelte";
  import Icon from "./Icon.svelte";
  import QrCode from "./QrCode.svelte";
  import RelayForm from "./RelayForm.svelte";

  /** `onlinked` : Maku Server vient d'être relié, à l'adresse donnée ici. */
  let { serverName, onlinked }: { serverName: string; onlinked: () => unknown } = $props();

  let typing = $state(false);

  const tool = $derived(t(usesPlugin() ? "setup.plugin" : "setup.relay"));
  const close = () => (setup.welcome = null);
  const focus = (b: HTMLElement) => b.focus();

  function settings() {
    close();
    go({ name: "settings", page: "services" });
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

<div class="backdrop">
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
    <h2 id="welcome-title">{t("setup.welcome.title")}</h2>
    <p class="muted">{t("setup.welcome.text", { server: serverName })}</p>
    <ul>
      <li><span class="badge"><Icon name="compass" size={20} /></span><span><strong>{t("setup.seerr.title")}</strong><small>Seerr</small></span></li>
      <li><span class="badge"><Icon name="stats" size={20} /></span><span><strong>{t("setup.tracearr.title")}</strong><small>Tracearr</small></span></li>
    </ul>
    {#if typing}
      <RelayForm onback={() => (typing = false)} ondone={onlinked} onother={settings} />
    {:else}
      <p>{t("setup.welcome.missing", { tool })}</p>
      {#if device.tv}
        <div class="qr"><QrCode text={guideUrl()} size={170} /><p class="muted">{t("setup.scan")}</p></div>
      {/if}
      <div class="actions">
        {#if !device.tv}
          <button class="btn primary" {@attach focus} onclick={() => (openGuide(), close())}><Icon name="external" size={18} /> {t("setup.guide")}</button>
        {/if}
        <button class="btn" onclick={() => (typing = true)}>{t("setup.installed")}</button>
        {#if device.tv}
          <button class="btn primary" {@attach focus} onclick={close}>{t("setup.later")}</button>
        {:else}
          <button class="btn" onclick={close}>{t("setup.later")}</button>
        {/if}
      </div>
    {/if}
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
    backdrop-filter: blur(10px);
  }

  .dialog {
    display: grid;
    gap: 16px;
    box-sizing: border-box;
    width: min(520px, calc(100vw - 32px));
    max-height: calc(100vh - 32px - var(--safe-top) - var(--safe-bottom));
    padding: 28px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: 30px;
    background: var(--bg-elev);
  }

  h2,
  p {
    margin: 0;
  }

  p {
    line-height: 1.5;
  }

  ul {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  li strong,
  li small {
    display: block;
  }

  li small {
    color: var(--text-dim);
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 42px;
    height: 42px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--accent);
  }

  .qr {
    display: flex;
    align-items: center;
    gap: 20px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  :global(html.phone) .dialog {
    padding: 24px 20px;
  }

  :global(html.phone) .actions .btn {
    flex: 1 1 auto;
  }
</style>
