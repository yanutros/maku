<script lang="ts">
  // Mur d'affiches de l'écran de connexion. Elles sont dessinées ici : avant la connexion, Maku n'a accès à aucune
  // bibliothèque, et rien n'est chargé d'Internet.
  const COLORS = [
    ["#2b7a91", "#0c1a24", "#bfe9f2"],
    ["#a33a63", "#220d1f", "#ffc2d4"],
    ["#b98212", "#251806", "#ffe3a1"],
    ["#3a5fb8", "#0d1430", "#c5d6ff"],
    ["#7347b5", "#180e2c", "#dcc6ff"],
    ["#238565", "#08201a", "#b9f2dc"],
    ["#c0512f", "#2a0f08", "#ffd0b8"],
    ["#4a4f63", "#12141c", "#dfe3f2"],
  ];
  // 7 colonnes, 5 rangées ; les couleurs et les dessins avancent à des pas différents, sans voisins identiques.
  const posters = Array.from({ length: 35 }, (_, i) => {
    const row = Math.floor(i / 7);
    const [top, bottom, light] = COLORS[(i * 3 + row) % COLORS.length];
    return { top, bottom, light, art: (i * 2 + row * 3) % 5 };
  });
</script>

<div class="wall" aria-hidden="true">
  <div class="grid">
    {#each posters as p, i (i)}
      <svg viewBox="0 0 100 150" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="wall-{i}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color={p.top} />
            <stop offset="1" stop-color={p.bottom} />
          </linearGradient>
        </defs>
        <rect width="100" height="150" fill="url(#wall-{i})" />
        {#if p.art === 0}
          <circle cx="64" cy="48" r="17" fill={p.light} opacity="0.85" />
          <path d="M0 104 28 70l20 24 18-18 34 34v40H0z" fill={p.bottom} />
          <path d="M0 124 34 98l26 20 40-16v48H0z" fill="#000" opacity="0.35" />
        {:else if p.art === 1}
          <g fill={p.light} opacity="0.8">
            <path d="M22 74a28 28 0 0 1 56 0z" />
            <path d="M23 79h54l-2 5H25zM28 89h44l-4 5H32zM38 99h24q-12 6-24 0z" />
          </g>
        {:else if p.art === 2}
          <circle cx="50" cy="62" r="20" fill={p.light} opacity="0.75" />
          <ellipse cx="50" cy="62" rx="38" ry="9" fill="none" stroke={p.light} stroke-width="2.5" transform="rotate(-18 50 62)" />
          <g fill="#fff" opacity="0.7"><circle cx="18" cy="24" r="1" /><circle cx="80" cy="20" r="1.3" /><circle cx="70" cy="106" r="1" /><circle cx="24" cy="112" r="1.2" /></g>
        {:else if p.art === 3}
          <circle cx="50" cy="34" r="10" fill={p.light} opacity="0.7" />
          <path d="M8 150V88h16v-18h14v34h10V58h16v40h12V78h16v72z" fill={p.bottom} />
          <g fill={p.light} opacity="0.55"><path d="M12 96h3v4h-3zM28 78h3v4h-3zM52 68h3v4h-3zM58 80h3v4h-3zM80 88h3v4h-3zM86 100h3v4h-3z" /></g>
        {:else}
          <path d="M50 150 44 70h12z" fill={p.light} opacity="0.35" />
          <circle cx="50" cy="60" r="13" fill="none" stroke={p.light} stroke-width="3" opacity="0.85" />
          <circle cx="50" cy="60" r="5" fill={p.light} />
          <path d="M0 118q25-14 50 0t50 0v32H0z" fill="#000" opacity="0.4" />
        {/if}
        <!-- Titre et mention, réduits à deux traits. -->
        <rect x="24" y="126" width="52" height="5" rx="2.5" fill="#fff" opacity="0.8" />
        <rect x="36" y="135" width="28" height="2.6" rx="1.3" fill="#fff" opacity="0.4" />
      </svg>
    {/each}
  </div>
</div>

<style>
  .wall {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }

  .grid {
    position: absolute;
    top: -18vh;
    /* Centré, et plus large que l'écran : penché, il en couvre encore les coins. */
    left: 50%;
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 18px);
    width: max(122vw, 150vh);
    transform: translateX(-50%) rotate(-8deg);
    transform-origin: 50% 40%;
    animation: drift 60s ease-in-out infinite alternate;
  }

  .grid svg {
    display: block;
    width: 100%;
    aspect-ratio: 2 / 3;
    border-radius: clamp(10px, 1.1vw, 20px);
  }

  /* Une colonne sur deux est décalée. */
  .grid svg:nth-child(7n + 2),
  .grid svg:nth-child(7n + 4),
  .grid svg:nth-child(7n + 6) {
    transform: translateY(-22%);
  }

  @keyframes drift {
    to {
      transform: translateX(-50%) rotate(-8deg) translateY(-6vh);
    }
  }

  /* Téléviseur : image fixe, pour ménager son processeur graphique. */
  :global(html.tv) .grid {
    animation: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .grid {
      animation: none;
    }
  }
</style>
