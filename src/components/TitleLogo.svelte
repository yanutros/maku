<script lang="ts">
  import { imageMissing } from "../lib/imageRescue";
  import { remoteLogo } from "../lib/logos";

  /**
   * Titre d'un film, d'une série ou d'un livre, comme dans Jellyfin : son logo officiel (« clear logo »), celui du
   * serveur ou, à défaut, celui du service en ligne de Plex (`guid`) ; sans logo nulle part, le titre en texte, dans la
   * police de l'application. `--logo-h` et `--logo-w` règlent la taille maximale du logo, `--title-lines` le nombre de
   * lignes du texte (deux par défaut).
   */
  let { logo, title, guid = null }: { logo: string | null; title: string; guid?: string | null } = $props();

  let fetched = $state<string | null>(null);
  let failed = $state(false);
  // Un logo que le serveur annonce sans l'avoir compte comme absent : celui du service en ligne le remplace.
  const own = $derived(imageMissing(logo) ? null : logo);

  // Avec un logo du serveur, on cherche seulement sa version traduite (sauf s'il l'est déjà, ou a été choisi) ; sans, n'importe lequel.
  $effect(() => {
    fetched = null;
    failed = false;
    if (!guid) return;
    let current = true;
    remoteLogo(guid, own).then((url) => current && (fetched = url));
    return () => (current = false);
  });

  const src = $derived(fetched ?? own);
</script>

{#if src && !failed}
  <img class="title-logo" {src} alt={title} title={title} onerror={() => (failed = true)} />
{:else}
  <span class="title-text">{title}</span>
{/if}

<style>
  .title-logo {
    display: block;
    max-width: var(--logo-w, min(440px, 80%));
    max-height: var(--logo-h, 120px);
    margin: var(--logo-margin, 0);
    object-fit: contain;
    object-position: var(--logo-pos, left bottom);
    filter: drop-shadow(0 2px 14px #000b);
  }

  /* Sans logo : le titre dans la police du titre qui le contient. L'interligne et la marge du bas laissent leur place
     aux jambages (p, q, g), que la limite de lignes couperait. L'ombre est un filtre, comme celle du logo : rognée à la
     limite de lignes, celle du texte dessinait un rectangle sombre autour de lui. */
  .title-text {
    display: -webkit-box;
    overflow: hidden;
    padding-bottom: 0.14em;
    line-height: 1.15;
    text-shadow: none;
    filter: var(--title-shadow, drop-shadow(0 2px 14px #000b));
    white-space: normal;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--title-lines, 2);
    line-clamp: var(--title-lines, 2);
  }
</style>
