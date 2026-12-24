<!-- Bandeau d'une rubrique (Réglages, administration), façon Netflix : grande icône dans la couleur du thème, titre et
     une phrase, et les onglets de la page au pied (`tabs`, voir BannerTabs.svelte). Au téléphone et à la tablette, plus
     petit et sans la phrase : la place est pour la page. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { device } from "../lib/device";
  import Icon, { type IconName } from "./Icon.svelte";

  let { icon, title, text, aside, tabs }: { icon: IconName; title: string; text: string; aside?: Snippet; tabs?: Snippet } = $props();
  const compact = device.phone || device.mobile;
</script>

<header class="banner" class:compact>
  <div class="banner-head">
    <span class="banner-icon"><Icon name={icon} size={compact ? 22 : 30} /></span>
    <div class="banner-text">
      <h2>{title}</h2>
      {#if !compact}<p>{text}</p>{/if}
    </div>
    {@render aside?.()}
  </div>
  {@render tabs?.()}
</header>

<style>
  .banner {
    /* Les onglets vont d'un bord à l'autre (voir BannerTabs.svelte). */
    --banner-pad: 30px;
    margin-bottom: 24px;
    padding: 0 var(--banner-pad);
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 18px;
    background:
      radial-gradient(60% 160% at 0% 0%, color-mix(in srgb, var(--accent) 32%, transparent), transparent 70%),
      linear-gradient(120deg, color-mix(in srgb, var(--accent) 14%, transparent), transparent 60%),
      #ffffff05;
    /* Les dégradés couvrent aussi la bordure : sans cela, ils se répètent dedans et le bord opposé y laisse un liseré. */
    background-origin: border-box;
  }

  .banner-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 20px;
    padding: 28px 0;
  }

  /* Les onglets ont déjà leur propre marge. */
  .banner-head:not(:last-child) {
    padding-bottom: 14px;
  }

  .banner-icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
    box-shadow: 0 10px 30px color-mix(in srgb, var(--accent) 35%, transparent);
  }

  .banner-text {
    flex: 1;
    min-width: 260px;
  }

  /* Une phrase sur deux lignes tient dans la marge du bandeau : d'un onglet à l'autre, sa hauteur ne change pas. */
  .banner-head:not(:last-child) .banner-text {
    margin: -11px 0;
  }

  .compact {
    --banner-pad: 20px;
    margin-bottom: 18px;
  }

  .compact .banner-head {
    flex-wrap: nowrap;
    gap: 14px;
    min-height: 44px;
    padding: 14px 0;
  }

  .compact .banner-head:not(:last-child) {
    padding-bottom: 2px;
  }

  .compact .banner-icon {
    width: 44px;
    height: 44px;
  }

  .compact .banner-text {
    min-width: 0;
    margin: 0;
  }

  .compact h2 {
    margin: 0;
    font-size: 20px;
  }

  h2 {
    margin: 0 0 4px;
    font-size: 26px;
    font-weight: 800;
  }

  p {
    margin: 0;
    color: var(--text-dim);
  }
</style>
