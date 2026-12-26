<!-- Groupe d'une page des Réglages. Au téléphone, un panneau replié sous son nom : la page tient dans l'écran, et en
     ouvrir un referme l'autre. Ailleurs, le titre puis son contenu (`bare` : sans titre). -->
<script module lang="ts">
  // Le panneau ouvert, retenu tant que Maku tourne : on le retrouve en revenant sur la page.
  let opened = $state("");

  /** Avant d'aller aux Réglages pour un service précis : son panneau y sera déjà ouvert. */
  export function openFold(id: string) {
    opened = id;
  }
</script>

<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import Icon, { type IconName } from "../../components/Icon.svelte";
  import { device } from "../../lib/device";
  import { smooth } from "../../lib/motion";

  let { id, icon, title, bare = false, status, action, children }: { id: string; icon: IconName; title: string; bare?: boolean; /** Relié, prêt : ce qu'en dit une pastille à côté du nom. */ status?: string | false | null; action?: Snippet; children: Snippet } = $props();

  /** Durée du dépliage (voir la feuille de style). */
  const UNFOLD = 220;
  let fold = $state<HTMLElement>();
  const open = $derived(opened === id);

  async function toggle() {
    opened = open ? "" : id;
    if (!open) return;
    await tick();
    // Le panneau du dessus se referme : celui-ci remonte, parfois jusque hors de l'écran.
    const above = [...fold!.parentElement!.querySelectorAll<HTMLElement>(":scope > .fold > .body")]
      .filter((b) => b.compareDocumentPosition(fold!) & Node.DOCUMENT_POSITION_FOLLOWING)
      .reduce((sum, b) => sum + b.getBoundingClientRect().height, 0);
    const scroller = scrollerOf(fold!);
    const top = fold!.getBoundingClientRect().top - scroller.getBoundingClientRect().top - above;
    if (top < 12) scroller.scrollBy({ top: top - 12, behavior: smooth() });
    // Une fois déplié, il se montre en entier au-dessus de la barre de navigation, ou depuis son nom s'il est trop haut.
    else setTimeout(() => {
      if (!open || !fold) return;
      const box = fold.getBoundingClientRect();
      const floor = document.querySelector(".phone-bar.tabs")?.getBoundingClientRect().top ?? innerHeight;
      const by = Math.min(box.bottom + 12 - floor, box.top - scroller.getBoundingClientRect().top - 12);
      if (by > 0) scroller.scrollBy({ top: by, behavior: smooth() });
    }, UNFOLD + 20);
  }

  function scrollerOf(el: HTMLElement): HTMLElement {
    for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    return document.documentElement;
  }
</script>

{#if device.phone}
  <section class="fold" class:open bind:this={fold}>
    <h2>
      <button type="button" class="head" class:with={open && action} aria-expanded={open} aria-controls="fold-{id}" onclick={toggle}>
        <Icon name={icon} size={20} />
        <span class="name">{title}</span>
        <!-- Une coche : le mot, lu par les lecteurs d'écran, n'a pas la place à côté des noms longs. -->
        {#if status}<span class="state" title={status}><Icon name="checkCircle" size={18} /><span class="said">{status}</span></span>{/if}
        <span class="chevron"><Icon name="chevronDown" size={18} /></span>
      </button>
      {#if open && action}<span class="action">{@render action()}</span>{/if}
    </h2>
    <!-- Replié, le contenu reste en place : un réglage commencé s'y retrouve. -->
    <div class="body" id="fold-{id}" inert={!open}><div class="inner">{@render children()}</div></div>
  </section>
{:else if bare}
  {@render children()}
{:else}
  <div class="tile">
    <h2 class="group-title">{title} {#if status}<span class="ok">● {status}</span>{/if} {@render action?.()}</h2>
    {@render children()}
  </div>
{/if}

<style>
  .fold {
    margin-bottom: 10px;
    border: 1px solid var(--border);
    /* La moitié de la hauteur de l'en-tête : une pilule, replié. */
    border-radius: 28px;
    background: #ffffff05;
  }

  h2 {
    position: relative;
    margin: 0;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    height: 54px;
    padding: 0 16px 0 18px;
    border: none;
    border-radius: 27px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 15.5px;
    font-weight: 600;
    text-align: left;
  }

  .head > :global(svg) {
    flex: none;
    color: var(--muted);
  }

  .open .head > :global(svg) {
    color: var(--accent);
  }

  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .state {
    display: grid;
    flex: none;
    /* Serrée contre la flèche : la place va au nom. */
    margin: 0 -8px 0 -6px;
    color: var(--ok);
  }

  .said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .chevron {
    display: grid;
    flex: none;
    width: 28px;
    place-items: center;
    color: var(--muted);
    transition: transform 0.2s var(--ease);
  }

  .open .chevron {
    transform: rotate(180deg);
  }

  /* À gauche de la flèche, qui garde sa place. */
  .action {
    position: absolute;
    top: 50%;
    right: 52px;
    display: flex;
    translate: 0 -50%;
  }

  .head.with .name {
    margin-right: 44px;
  }

  .body {
    display: grid;
    grid-template-rows: 0fr;
    visibility: hidden;
    transition:
      grid-template-rows 0.22s var(--ease),
      visibility 0.22s;
  }

  .open .body {
    grid-template-rows: 1fr;
    visibility: visible;
  }

  .inner {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  /* Le panneau est déjà un cadre : la carte n'en ajoute pas un second. */
  .inner > :global(.card) {
    margin: 0;
    padding-top: 0;
    border: none;
    background: none;
  }

  .inner > :global(.card.list) {
    margin-top: -8px;
  }
</style>
