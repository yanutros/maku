<!-- Page qui n'a rien à montrer pour l'instant : un dessin, un titre au besoin, et quoi faire. -->
<script lang="ts">
  import Figure from "./Figure.svelte";
  import Icon, { type IconName } from "./Icon.svelte";

  let { figure, icon, title, text }: { figure: "drawer" | "loupe"; /** Au téléviseur, à la place du dessin. */ icon: IconName; title?: string; text: string } = $props();
</script>

<div class="empty">
  <Figure name={figure}><Icon name={icon} size={40} /></Figure>
  {#if title}<h2>{title}</h2>{/if}
  <p>{text}</p>
</div>

<style>
  .empty {
    display: grid;
    justify-items: center;
    gap: 12px;
    margin-top: clamp(24px, 10vh, 80px);
    color: var(--text-dim);
    text-align: center;
  }

  h2 {
    margin: 0;
    color: var(--text);
    font-size: 26px;
    line-height: 1.2;
  }

  p {
    max-width: 420px;
    margin: 0;
    line-height: 1.5;
    text-wrap: balance;
  }
</style>
