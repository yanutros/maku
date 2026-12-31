<!-- À la place de Découvrir ou des Statistiques, quand Seerr ou Tracearr n'est pas encore relié : à quoi sert la page,
     et quoi faire. L'administrateur est guidé vers l'installation ; les autres savent à qui s'adresser. -->
<script lang="ts">
  import type { Session } from "../lib/api";
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";
  import { go } from "../lib/nav.svelte";
  import { guideUrl, openGuide, serviceState, usesPlugin, type Service } from "../lib/setup.svelte";
  import Figure from "./Figure.svelte";
  import Icon from "./Icon.svelte";
  import QrCode from "./QrCode.svelte";
  import RelayForm from "./RelayForm.svelte";
  import { openFold } from "../views/settings/Fold.svelte";

  let { service, session, onChange }: { service: Service; session: Session; onChange: () => unknown } = $props();

  /** L'administrateur donne l'adresse de Maku Server. */
  let typing = $state(false);

  const step = $derived(serviceState(service, session));
  const guided = $derived(step === "add" || step === "install");
  const names = $derived({ service: service === "seerr" ? "Seerr" : "Tracearr", tool: t(usesPlugin() ? "setup.plugin" : "setup.relay") });
  function settings() {
    openFold(service);
    go({ name: "settings", page: "services" });
  }
</script>

<div class="setup" data-step={step}>
  {#if service === "seerr"}
    <span class="badge"><Icon name="compass" size={34} /></span>
  {:else}
    <Figure name="plot"><span class="badge"><Icon name="stats" size={34} /></span></Figure>
  {/if}
  <h2>{t(`setup.${service}.title`)}</h2>
  <p>{t(`setup.${service}.text`)}</p>
  {#if step === "search"}
    <p class="state muted">{t("setup.searching")}</p>
  {:else if typing && step === "install"}
    <RelayForm centered onback={() => (typing = false)} ondone={onChange} onother={settings} />
  {:else}
    <p class="state">{t(`setup.${step}.text`, names)}</p>
    {#if guided && device.tv}
      <!-- Pas de navigateur au téléviseur : le guide se lit sur le téléphone. -->
      <QrCode text={guideUrl()} size={200} />
      <p class="muted">{t("setup.scan")}</p>
    {/if}
    <div class="actions">
      {#if guided}
        {#if !device.tv}<button class="btn primary" onclick={openGuide}><Icon name="external" size={18} /> {t("setup.guide")}</button>{/if}
        <button class="btn" data-nav-default={device.tv ? "" : undefined} onclick={() => (step === "install" ? (typing = true) : settings())}>
          {t(step === "install" ? "setup.installed" : "setup.haveAddress")}
        </button>
      {:else}
        <button class="btn primary" data-nav-default onclick={settings}>{t(`setup.${step}.button`)}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .setup {
    display: grid;
    justify-items: center;
    gap: 12px;
    max-width: 520px;
    margin: clamp(12px, 9vh, 96px) auto 24px;
    text-align: center;
  }

  .badge {
    display: grid;
    place-items: center;
    width: 76px;
    height: 76px;
    margin-bottom: 6px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--accent);
  }

  h2,
  p {
    margin: 0;
  }

  h2 {
    font-size: 26px;
    line-height: 1.2;
  }

  p {
    line-height: 1.5;
  }

  .state:not(.muted) {
    padding: 14px 22px;
    border: 1px solid var(--border);
    border-radius: 24px;
    background: #ffffff0a;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 8px;
  }
</style>
