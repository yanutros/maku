<script lang="ts">
  // Pastille ronde d'un service, sur l'écran de connexion. Les logos de Plex et d'Emby sont des marques déposées :
  // ce sont des pictogrammes neutres (un triangle de lecture, un cercle et sa lecture), dans leurs couleurs. Logo
  // Jellyfin : CC BY-SA 4.0, projet Jellyfin, en blanc sur son dégradé.
  let { kind, size = 40 }: { kind: "plex" | "jellyfin" | "emby"; size?: number } = $props();
</script>

<span class="mark {kind}" style:width="{size}px" style:height="{size}px" aria-hidden="true">
  {#if kind === "plex"}
    <svg viewBox="0 0 100 100"><path d="M40 31v38l31-19z" fill="#1a1300" stroke="#1a1300" stroke-width="11" stroke-linejoin="round" /></svg>
  {:else if kind === "jellyfin"}
    <svg viewBox="0 0 512 512">
      <g fill="#fff" transform="translate(116 104) scale(0.55)">
        <path d="M256 201.62c-20.44 0-86.23 119.29-76.2 139.43s142.48 19.92 152.4 0-55.73-139.42-76.2-139.43z" />
        <path d="M256 23.3c-61.56 0-259.82 359.48-229.63 420.1s429.63 60 459.26 0S317.56 23.3 256 23.3zm150.51 367.46c-19.4 38.9-281.15 39.37-300.79 0S215.71 115.48 256.12 115.48s169.79 236.38 150.39 275.28z" />
      </g>
    </svg>
  {:else}
    <svg viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="25" fill="none" stroke="#fff" stroke-width="6" />
      <path d="M46 42v16l13-8z" fill="#fff" stroke="#fff" stroke-width="4" stroke-linejoin="round" />
    </svg>
  {/if}
</span>

<style>
  .mark {
    display: block;
    flex: none;
    border-radius: 50%;
  }

  .mark svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .plex {
    background: linear-gradient(145deg, #ffcb45, #e5a00d);
  }

  .jellyfin {
    background: linear-gradient(145deg, #aa5cc3, #00a4dc);
  }

  .emby {
    background: linear-gradient(145deg, #6fd067, #2f8f3a);
  }
</style>
