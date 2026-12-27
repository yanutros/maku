<script lang="ts" module>
  import { onBack } from "../lib/nav.svelte";

  /** Liste ouverte (une seule à la fois) : le bouton Retour la referme sans rien changer. */
  let closeOpen: (() => void) | null = null;
  onBack(() => {
    if (!closeOpen) return false;
    closeOpen();
    return true;
  });
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { device } from "../lib/device";
  import { reveal } from "../lib/spatial";
  import { holdOk, onTop } from "../lib/tvPanel";

  type Value = string | number;
  type Option = { value: Value; label: string };
  let {
    value = $bindable(),
    options,
    label,
    onchange,
    panel = false,
  }: { value: Value | null; options: Option[]; label: string; onchange?: (value: Value) => void; /** Téléviseur : les choix dans le panneau de droite, pas sous le champ. */ panel?: boolean } = $props();

  // Téléviseur : la liste s'ouvre sous le champ, à sa largeur, comme sur Apple TV (au lieu de la grande
  // fenêtre d'Android au milieu de l'écran). Ailleurs, la liste déroulante du système.
  let open = $state(false);
  let index = $state(0);
  let trigger = $state<HTMLButtonElement>();
  let list = $state<HTMLElement>();
  const current = $derived(options.find((o) => o.value === value) ?? options[0]);

  function focusOption(i: number) {
    index = Math.max(0, Math.min(options.length - 1, i));
    const el = list?.querySelectorAll<HTMLElement>("[role=option]")[index];
    if (!el) return;
    el.focus({ preventScroll: true });
    reveal(el);
  }

  let held = () => false;

  async function show() {
    held = holdOk();
    open = true;
    closeOpen = close;
    await tick();
    focusOption(Math.max(0, options.findIndex((o) => o.value === value)));
    // Toute la liste à l'écran, si elle tient.
    if (list && !panel) reveal(list);
  }

  function close() {
    open = false;
    if (closeOpen === close) closeOpen = null;
    trigger?.focus({ preventScroll: true });
  }

  function choose(o: Option) {
    value = o.value;
    onchange?.(o.value);
    close();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Enter" && held()) e.preventDefault();
    const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
    if (e.key in moves) focusOption(index + moves[e.key]);
    else if (e.key === "Escape") close();
    else if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    // Gauche / droite ne quittent pas la liste.
    e.preventDefault();
    e.stopPropagation();
  }
</script>

{#if device.tv}
  <div class="tv-select">
    <button bind:this={trigger} class="field" class:open aria-haspopup="listbox" aria-expanded={open} aria-label={label} onclick={() => (open ? close() : show())}>
      <span class="text">{current?.label ?? ""}</span>
      <Icon name={open ? "chevronUp" : "chevronDown"} size={16} />
    </button>
    {#if open}
      <!-- `data-nav-grid` : la liste gère elle-même ses flèches (la navigation ordinaire la quitterait). -->
      {#if panel}<div class="tv-menu-shade" use:onTop></div>{/if}
      <div class={panel ? "tv-menu" : "list"} use:onTop={panel} bind:this={list} role="listbox" aria-label={label} data-nav-grid tabindex="-1" onkeydown={onKey} onfocusout={(e) => !list?.contains(e.relatedTarget as Node) && e.relatedTarget !== trigger && close()}>
        {#if panel}<h2>{label}</h2>{/if}
        {#each options as o (o.value)}
          <button role="option" class:option={!panel} class:on={o.value === value} aria-selected={o.value === value} onclick={() => choose(o)}>
            <span class="text">{o.label}</span>
            {#if o.value === value}<Icon name="check" size={16} />{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
{:else}
  <select
    value={String(value)}
    aria-label={label}
    onchange={(e) => {
      const o = options[(e.target as HTMLSelectElement).selectedIndex];
      if (!o) return;
      value = o.value;
      onchange?.(o.value);
    }}
  >
    {#each options as o (o.value)}<option value={String(o.value)}>{o.label}</option>{/each}
  </select>
{/if}

<style>
  select {
    flex: 1;
    min-width: 0;
    padding: 8px 14px;
    color: var(--text);
    font-weight: 500;
  }

  .tv-select {
    flex: 1;
    min-width: 0;
  }

  .field,
  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 9px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    color: var(--text);
    font: inherit;
    font-weight: 500;
    text-align: left;
  }

  /* Le champ fermé est rond comme les autres listes ; les choix de la liste ouverte restent des lignes. */
  .field {
    padding-inline: 16px;
    border-radius: 999px;
  }

  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Une longue liste (les langues des sous-titres) défile en elle-même, et suit la sélection : dans un panneau
     qui ne défile pas, elle sortait de l'écran sous la sélection. */
  .list {
    display: grid;
    gap: 2px;
    max-height: 50vh;
    overflow-y: auto;
    overscroll-behavior: contain;
    margin-top: 6px;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 20px;
    background: var(--bg-elev);
  }

  .option {
    border-color: transparent;
    background: none;
  }

  .option.on {
    color: var(--accent);
  }

  /* La piste sous la sélection se remplit de la couleur du thème, comme les boutons. */
  .option:focus {
    outline: none;
    background: var(--accent);
    color: var(--accent-text);
  }
</style>
