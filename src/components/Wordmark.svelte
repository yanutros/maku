<script lang="ts">
  // Le nom de Maku en logotype : majuscules condensées dans la couleur du thème, comme une affiche de cinéma.
  // Sur téléphone, le nom de la page ouverte (une bibliothèque, les téléchargements) prend sa place, dans la même
  // écriture : `text`.
  import "@fontsource/bebas-neue/400.css";

  let { size = 30, text = "MAKU" }: { size?: number; text?: string } = $props();
</script>

<span class="wordmark" style:font-size="{size}px">{text}</span>

<style>
  .wordmark {
    display: inline-block;
    color: var(--accent);
    font-family: "Bebas Neue", "Impact", sans-serif;
    font-weight: 400;
    line-height: 0.9;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    /* Un nom trop long pour l'en-tête se termine par « … » au lieu de passer à la ligne. La coupe se fait 16 px
       plus loin que le texte (marge intérieure, reprise par une marge négative) : sinon elle rognait les accents
       des majuscules et le halo. */
    box-sizing: border-box;
    max-width: calc(100% + 32px);
    margin: -16px;
    padding: 16px;
    /* Cette marge déborde sur ses voisins (la loupe du téléphone) : elle ne prend pas leurs appuis. */
    pointer-events: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    /* La police est haute et étroite : un léger relief la détache du fond. */
    text-shadow: 0 2px 12px color-mix(in srgb, var(--accent) 30%, transparent);
    transform: translateY(0.06em);
  }
</style>
