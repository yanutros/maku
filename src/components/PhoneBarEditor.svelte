<!-- Réglages → Interface, téléphone : les boutons de la barre de navigation. Un aperçu de la barre, où l'on touche un
     bouton pour le remplacer et où on le glisse pour le déplacer ; rien ne change dans la vraie barre avant
     « Enregistrer ». -->
<script lang="ts">
  import "./phoneBar.css";
  import type { Section } from "../lib/api";
  import { t } from "../lib/i18n";
  import { navBar } from "../lib/navBar.svelte";
  import { toast } from "../lib/nav.svelte";
  import { DEFAULT_BAR, FIXED, phoneBar, phoneTabs, savePhoneBar, widestName, type PhoneTab } from "../lib/phoneBar.svelte";
  import { reorder } from "../lib/reorder";
  import ActionButton from "../views/settings/ActionButton.svelte";
  import Fold from "../views/settings/Fold.svelte";
  import Icon from "./Icon.svelte";

  let { sections }: { sections: Section[] } = $props();

  const widest = widestName();
  const bar = $derived(phoneBar(sections));
  /** L'essai en cours ; aucun : l'aperçu montre la vraie barre. */
  let draft = $state<PhoneTab[] | null>(null);
  const shown = $derived(draft ?? bar);
  const changed = $derived(shown.some((x, i) => x.id !== bar[i].id));

  /** Le bouton choisi dans l'aperçu : au départ, le premier qui peut être remplacé. */
  let picked = $state<string | null>(null);
  const at = $derived(Math.max(0, shown.findIndex((x) => (picked ? x.id === picked : !FIXED.includes(x.id)))));
  const current = $derived(shown[at]);
  const fixed = $derived(FIXED.includes(current.id));

  const all = $derived(phoneTabs(sections));
  const others = $derived(all.filter((x) => !shown.some((s) => s.id === x.id)));

  function move(from: number, to: number) {
    const next = [...shown];
    const [tab] = next.splice(from, 1);
    next.splice(to, 0, tab);
    draft = next;
    picked = tab.id;
  }

  function replace(tab: PhoneTab) {
    draft = shown.map((x, i) => (i === at ? tab : x));
    picked = tab.id;
  }

  function cancel() {
    draft = null;
    picked = null;
  }

  function save() {
    savePhoneBar(shown);
    cancel();
    toast(t("phone.bar.saved"));
  }

  function reset() {
    draft = DEFAULT_BAR.map((id) => all.find((x) => x.id === id)!);
    picked = null;
  }
</script>

<Fold id="bar" icon="menu" title={t("phone.bar.title")}>
  {#snippet action()}<ActionButton icon="restart" label={t("phone.bar.reset")} onclick={reset} />{/snippet}
  <section class="card editor">
    <p class="muted">{t("phone.bar.hint")}</p>
    <div class="phone-bar preview" class:glass={navBar.style !== "classic"} class:tinted={navBar.style === "tinted"} style:--n={shown.length} style:--widest={widest} role="group" aria-label={t("phone.bar.preview")} use:reorder={{ hold: 180, onmove: move }}>
      {#each shown as tab, i (tab.id)}
        <button type="button" data-index={i} class:active={i === at} aria-pressed={i === at} onclick={() => (picked = tab.id)}>
          <Icon name={tab.icon} size={22} />
          <span>{tab.label}</span>
        </button>
      {/each}
    </div>
    <div class="current">
      <button type="button" class="btn round" disabled={at === 0} onclick={() => move(at, at - 1)} aria-label={t("phone.bar.left", { title: current.name })}><Icon name="chevronLeft" size={18} /></button>
      <span class="what" aria-live="polite"><strong>{current.name}</strong><small class="muted">{t(fixed ? "phone.bar.fixed" : "phone.bar.replace")}</small></span>
      <button type="button" class="btn round" disabled={at === shown.length - 1} onclick={() => move(at, at + 1)} aria-label={t("phone.bar.right", { title: current.name })}><Icon name="chevronRight" size={18} /></button>
    </div>
    <div class="choices" class:off={fixed}>
      {#each others as tab (tab.id)}
        <button type="button" class="choice" disabled={fixed} onclick={() => replace(tab)}><Icon name={tab.icon} size={16} /><span>{tab.name}</span></button>
      {/each}
    </div>
    <div class="actions">
      <button type="button" class="btn" disabled={!changed} onclick={cancel}>{t("phone.bar.cancel")}</button>
      <button type="button" class="btn primary" disabled={!changed} onclick={save}>{t("phone.bar.save")}</button>
    </div>
  </section>
</Fold>

<style>
  .editor {
    display: grid;
    gap: 14px;
  }

  .editor p {
    margin: 0;
  }

  /* Le bouton glissé suit le doigt : la page ne défile pas dessous. */
  .preview {
    /* Presque la largeur de la vraie barre : les noms y tiennent de même. */
    margin: 0 -13px;
    touch-action: pan-y;
    user-select: none;
  }

  /* Liquid Glass : le même reflet que la vraie barre, sans rien à courber derrière. */
  .preview.glass {
    border-color: #fff6;
    background: color-mix(in srgb, var(--bg-elev) 60%, #0008);
    box-shadow:
      inset 0 1px 6px #ffffff29,
      inset 0 -3px 8px #ffffff12;
  }

  .preview.glass button {
    color: #fff;
  }

  .preview.glass button:global(.active) {
    background: linear-gradient(170deg, #ffffff38, #ffffff14 55%, #ffffff24);
    box-shadow:
      inset 0 0 0 1px #ffffff40,
      inset 0 1px 5px #ffffff3d;
    color: var(--accent-light);
  }

  .preview.glass.tinted button:global(.active) {
    background: linear-gradient(170deg, color-mix(in srgb, var(--accent) 34%, transparent), color-mix(in srgb, var(--accent) 12%, transparent) 55%, color-mix(in srgb, var(--accent) 22%, transparent));
  }

  .preview button:global(.reorder-lifted) {
    z-index: 1;
    background: color-mix(in srgb, var(--accent) 30%, var(--bg-elev));
    color: var(--accent);
  }

  .current {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .what {
    display: grid;
    flex: 1;
    min-width: 0;
    text-align: center;
  }

  .what strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    transition: opacity 0.16s;
  }

  .choices.off {
    opacity: 0.35;
  }

  .choice {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: 100%;
    min-height: 38px;
    padding: 0 14px 0 11px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
  }

  .choice span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .choice :global(svg) {
    flex: none;
    color: var(--accent);
  }

  .actions {
    display: flex;
    gap: 10px;
  }

  .actions .btn {
    flex: 1;
    justify-content: center;
  }
</style>
