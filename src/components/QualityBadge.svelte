<script lang="ts">
  // La qualité audio d'un titre : un point vert, orange ou rouge, et sa note sur 10. Demandée quand elle approche de
  // l'écran ; avec plusieurs titres (un album), leur moyenne. `full` : « 8/10 » ; `detailed` : le format à côté.
  import { locale, t } from "../lib/i18n";
  import { tone } from "../lib/quality";
  import { askQuality, qualityOf } from "../lib/quality.svelte";

  let { keys, detailed = false, full = false }: { keys: string | string[]; detailed?: boolean; full?: boolean } = $props();

  const list = $derived(Array.isArray(keys) ? keys : [keys]);
  let el = $state<HTMLElement>();
  let near = $state(false);
  $effect(() => {
    if (!el) return;
    const watch = new IntersectionObserver(([e]) => e.isIntersecting && (near = true), { rootMargin: "300px" });
    watch.observe(el);
    return () => watch.disconnect();
  });
  $effect(() => {
    if (near) askQuality(list);
  });

  const found = $derived(list.map((key) => qualityOf(key)));
  // La moyenne attend toutes les réponses ; un titre sans note n'y compte pas.
  const note = $derived.by(() => {
    if (!found.length || found.some((q) => !q)) return null;
    const notes = found.flatMap((q) => q!.note ?? []);
    return notes.length ? Math.round((notes.reduce((a, b) => a + b, 0) / notes.length) * 10) / 10 : null;
  });
  const shown = $derived(note?.toLocaleString(locale) ?? "");
  const detail = $derived(list.length === 1 ? (found[0]?.detail ?? "") : "");
  const label = $derived(t(Array.isArray(keys) ? "quality.average" : "quality.note", { note: shown }) + (detail ? ` · ${detail}` : ""));
</script>

<span class="audio-note {note === null ? 'none' : tone(note)}" bind:this={el} title={note === null ? undefined : label} role="img" aria-label={label} aria-hidden={note === null}>
  <span class="pill"><i></i>{shown}{full ? "/10" : ""}</span>
  {#if detailed && note !== null}<span class="detail">{detail}</span>{/if}
</span>

<style>
  .audio-note {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    white-space: nowrap;
  }

  /* Sa place est gardée tant que la note n'est pas là : la ligne ne bouge pas. */
  .none {
    visibility: hidden;
  }

  .good {
    --tone: var(--ok);
  }

  .fair {
    --tone: var(--warn);
  }

  .poor {
    --tone: var(--danger);
  }

  .pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    box-sizing: border-box;
    min-width: 44px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--tone) 16%, transparent);
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0;
  }

  i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--tone);
  }

  .detail {
    color: var(--text-dim);
    font-size: 13px;
  }
</style>
