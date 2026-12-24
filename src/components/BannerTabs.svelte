<!-- Onglets d'une page au pied de son bandeau (Banner.svelte, ou le profil de la page Compte) : un trait de
     la couleur du thème sous celui qui est ouvert. `--banner-pad` : la marge du bandeau, qu'ils recouvrent.
     Au téléphone et à la tablette, une seule ligne, qui défile au doigt. -->
<script lang="ts">
  import { device } from "../lib/device";

  let { tabs, current, onselect }: { tabs: { id: string; label: string }[]; current: string; onselect: (id: string) => void } = $props();

  let bar = $state<HTMLElement>();
  // L'onglet ouvert reste visible dans la ligne qui défile.
  $effect(() => {
    void tabs.length;
    const open = bar?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(current)}"]`);
    if (!bar || !open) return;
    const [b, o] = [bar.getBoundingClientRect(), open.getBoundingClientRect()];
    bar.scrollTo({ left: bar.scrollLeft + o.left + o.width / 2 - b.left - b.width / 2, behavior: "smooth" });
  });
</script>

<div class="banner-tabs" class:scrolls={device.phone || device.mobile} role="tablist" bind:this={bar}>
  {#each tabs as tb (tb.id)}
    <button role="tab" data-tab={tb.id} aria-selected={current === tb.id} onclick={() => onselect(tb.id)}>{tb.label}</button>
  {/each}
</div>

<style>
  .banner-tabs {
    display: flex;
    flex-wrap: wrap;
    margin: 0 calc(var(--banner-pad) * -1);
    padding: 0 calc(var(--banner-pad) - 14px);
  }

  .banner-tabs.scrolls {
    flex-wrap: nowrap;
    /* D'un bord à l'autre du bandeau : plus large que lui sans ses marges (app.css borne les autres barres). */
    max-width: none;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .scrolls::-webkit-scrollbar {
    display: none;
  }

  button {
    position: relative;
    flex: none;
    height: 48px;
    padding: 0 14px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text-dim);
    font-weight: 600;
    white-space: nowrap;
    transition: color 0.15s;
  }

  button:hover,
  button[aria-selected="true"] {
    color: var(--text);
  }

  button::after {
    content: "";
    position: absolute;
    right: 14px;
    bottom: 0;
    left: 14px;
    height: 3px;
    border-radius: 999px;
    background: transparent;
    transition: background 0.15s;
  }

  button:hover::after {
    background: #ffffff2e;
  }

  button[aria-selected="true"]::after {
    background: var(--accent);
  }

  /* Le contour du clavier dans le bandeau, qui rogne ce qui en sort. */
  button:focus-visible {
    outline-offset: -6px;
  }
</style>
