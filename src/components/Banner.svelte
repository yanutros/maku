<!-- Bandeau d'une rubrique (Réglages, administration), façon Netflix : grande icône dans la couleur du thème, titre et
     une phrase, et à l'ordinateur les onglets de la page au pied (`tabs`, voir BannerTabs.svelte). -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon, { type IconName } from "./Icon.svelte";

  let { icon, title, text, aside, tabs }: { icon: IconName; title: string; text: string; aside?: Snippet; tabs?: Snippet } = $props();
</script>

<header class="banner">
  <div class="banner-head">
    <span class="banner-icon"><Icon name={icon} size={30} /></span>
    <div class="banner-text">
      <h2>{title}</h2>
      <p>{text}</p>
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
