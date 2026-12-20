<script lang="ts" module>
  /** « # » puis A à Z, comme dans Plex. */
  export const LETTERS = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

  /** Lettre d'un titre dans le bandeau : accents retirés ; chiffres et signes sous « # ». */
  export function letterOf(title: string): string {
    const c = title.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().charAt(0).toUpperCase();
    return c >= "A" && c <= "Z" ? c : "#";
  }
</script>

<script lang="ts">
  // Bandeau des lettres, collé au bord droit : une lettre sans titre est éteinte, les autres mènent au premier titre
  // qui commence par elle. Les bibliothèques du serveur multimédia et celles de Kavita le partagent.
  // Téléviseur : on y entre par la droite de la grille (`enter`), haut / bas passent d'une lettre allumée à l'autre,
  // OK saute à la lettre, gauche revient à la grille (`onleave`). La navigation de la page ne le traverse pas : ses
  // lettres ne sont jamais choisies par les flèches depuis un autre élément.
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";

  // `active` : la lettre choisie, quand le bandeau filtre la liste au lieu d'y sauter (musique) ; elle reste allumée.
  let { has, jump, onleave, active }: { has: (letter: string) => boolean; jump: (letter: string) => void; onleave?: () => void; active?: string | null } = $props();

  let root = $state<HTMLElement>();

  function buttons(): HTMLButtonElement[] {
    return [...(root?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  }

  /** Sélectionne la lettre `letter`, sinon la lettre allumée la plus proche avant elle, sinon la première. */
  export function enter(letter: string | null) {
    const list = buttons();
    const at = letter ? LETTERS.indexOf(letter) : 0;
    const before = list.filter((b) => LETTERS.indexOf(b.textContent ?? "") <= at);
    const target = before[before.length - 1] ?? list[0];
    target?.focus({ preventScroll: true });
  }

  function onKey(e: KeyboardEvent) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "ArrowLeft") return onleave?.();
    if (e.key === "ArrowRight") return;
    const list = buttons();
    const i = list.indexOf(e.target as HTMLButtonElement);
    list[Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus({ preventScroll: true });
  }
</script>

<!-- `data-nav-grid` : la navigation de la page laisse les flèches au bandeau (voir spatial.ts). -->
<nav
  class="letters"
  aria-label={t("library.letters")}
  bind:this={root}
  data-nav-grid={device.tv ? "" : undefined}
  onkeydown={device.tv ? onKey : undefined}
>
  {#each LETTERS as l (l)}
    <button disabled={!has(l)} class:active={l === active} aria-pressed={active === undefined ? undefined : l === active} tabindex={device.tv ? -1 : undefined} onclick={() => jump(l)}>{l}</button>
  {/each}
</nav>

<style>
  /* Lettres collées au bord droit, sur toute la hauteur utile, comme dans Plex. */
  .letters {
    position: fixed;
    top: 50%;
    right: 10px;
    z-index: 5;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 6px 2px;
    border-radius: 999px;
    background: #0008;
    backdrop-filter: blur(10px);
    transform: translateY(-50%);
  }

  .letters button {
    width: 24px;
    height: min(22px, calc((100vh - 220px) / 27));
    padding: 0;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text-dim);
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
  }

  .letters button:hover:not(:disabled) {
    background: var(--accent);
    color: var(--accent-text);
  }

  .letters button.active {
    background: var(--accent);
    color: var(--accent-text);
  }

  .letters button:disabled {
    color: var(--text-faint);
    opacity: 0.4;
  }

  /* Téléviseur : lettres plus grandes, lisibles de loin, sur presque toute la hauteur (pas de flou, trop coûteux) ;
     la lettre sélectionnée se remplit de la couleur d'accent, comme les boutons. */
  :global(html.tv) .letters {
    right: 14px;
    padding: 6px 3px;
    background: #000b;
  }

  :global(html.tv) .letters button {
    width: 32px;
    height: min(26px, calc((100vh - 96px) / 27));
    font-size: 14px;
  }

  :global(html.tv) .letters button:focus {
    outline: none;
    background: var(--accent);
    color: var(--accent-text);
  }

  /* La lettre choisie est déjà remplie : un liseré dit que la sélection est dessus. */
  :global(html.tv) .letters button.active:focus {
    box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--text);
  }
</style>
