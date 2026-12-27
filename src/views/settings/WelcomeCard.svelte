<!-- Première connexion d'un administrateur dont le serveur a déjà Maku Server ou le plugin : Maku ouvre Réglages ›
     Interface, avec cette carte qui dit ce qui est relié et ce qui reste à faire. -->
<script lang="ts">
  import { onMount } from "svelte";
  import type { Session } from "../../lib/api";
  import { t } from "../../lib/i18n";
  import { go } from "../../lib/nav.svelte";
  import { setup, usesPlugin } from "../../lib/setup.svelte";
  import Icon from "../../components/Icon.svelte";
  import { openFold } from "./Fold.svelte";
  import { device } from "../../lib/device";

  let { session }: { session: Session } = $props();

  const services = $derived([
    { id: "seerr", name: "Seerr", what: t("setup.ready.requests"), on: !!session.seerrUrl && !session.seerrPending, offered: !!setup.relay?.seerr },
    { id: "tracearr", name: "Tracearr", what: t("setup.ready.stats"), on: session.tracearrConnected, offered: !!setup.relay?.tracearr },
  ]);
  const status = (s: { on: boolean; offered: boolean }) => (s.on ? "on" : s.offered ? "signin" : "off");

  // Au téléphone, les panneaux sont repliés : les couleurs dont parle la carte sont ouvertes.
  onMount(() => {
    if (device.phone) openFold("look");
  });

  function finish() {
    openFold(services.find((s) => !s.on)!.id);
    go({ name: "settings", page: "services" });
  }
</script>

<section class="card welcome">
  <div class="head">
    <span class="badge"><Icon name="check" size={22} /></span>
    <div>
      <strong>{t("setup.ready.title")}</strong>
      <p class="muted">{t("setup.ready.text", { tool: t(usesPlugin() ? "setup.plugin" : "setup.relay") })}</p>
    </div>
  </div>
  <ul>
    {#each services as s (s.name)}
      <li class={status(s)}><span>{s.what} <small>{s.name}</small></span><b>{t(`setup.ready.${status(s)}`)}</b></li>
    {/each}
  </ul>
  <div class="actions">
    {#if services.some((s) => !s.on)}
      <button class="btn primary" onclick={finish}>{t("setup.ready.finish")}</button>
    {/if}
    <button class="btn" onclick={() => (setup.welcome = null)}>{t("setup.ready.done")}</button>
  </div>
</section>

<style>
  .welcome {
    display: grid;
    gap: 14px;
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }

  .head {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .head strong {
    font-size: 18px;
  }

  p {
    margin: 2px 0 0;
    line-height: 1.45;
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

  ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 18px;
    border-radius: 999px;
    background: #ffffff0a;
  }

  small {
    margin-left: 4px;
    color: var(--text-dim);
  }

  b {
    color: var(--text-dim);
    font-weight: 600;
    text-align: right;
  }

  .on b {
    color: var(--ok);
  }

  .signin b {
    color: var(--accent);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
</style>
