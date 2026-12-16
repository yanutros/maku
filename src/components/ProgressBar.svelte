<script lang="ts">
  import { progressLabel, type Progress } from "../lib/progress.svelte";

  /** Barre d'avancement d'un téléchargement ; en bleu tant qu'il avance, en gris quand il attend. */
  let { progress }: { progress: Progress } = $props();
</script>

<div class="bar" class:idle={progress.state !== "downloading" && progress.state !== "importing"} role="progressbar" aria-valuenow={progress.percent} aria-valuemin="0" aria-valuemax="100" aria-label={progressLabel(progress)}>
  <div style:width="{progress.percent}%"></div>
</div>

<style>
  .bar {
    height: 5px;
    overflow: hidden;
    border-radius: 3px;
    background: #ffffff26;
  }

  .bar div {
    height: 100%;
    border-radius: inherit;
    background: var(--accent);
    transition: width 0.6s var(--ease);
  }

  .bar.idle div {
    background: var(--text-faint);
  }
</style>
