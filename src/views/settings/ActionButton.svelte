<!-- Bouton d'action des Réglages : son texte à l'ordinateur, à la tablette et au téléviseur ; au téléphone, une icône
     ronde (`label` devient son nom), pour tenir sur la ligne de ce qu'il règle. Avec `round`, une icône ronde partout. -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon, { type IconName } from "../../components/Icon.svelte";
  import { device } from "../../lib/device";

  let {
    icon,
    label,
    onclick,
    iconed = false,
    round: always = false,
    filled = false,
    primary = false,
    busy = false,
    disabled = false,
    confirm = false,
    class: extra = "",
  }: {
    icon: IconName;
    label: string;
    onclick: () => unknown;
    /** L'icône accompagne aussi le texte, hors du téléphone. */
    iconed?: boolean;
    /** Une icône ronde sur tous les appareils. */
    round?: boolean;
    filled?: boolean;
    primary?: boolean;
    /** En cours : l'icône du téléphone tourne. */
    busy?: boolean;
    disabled?: boolean;
    /** Une icône touchée par mégarde ne suffit pas : elle montre d'abord son texte, à toucher à son tour. */
    confirm?: boolean;
    class?: string;
  } = $props();

  let asking = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(timer));

  const round = $derived((device.phone || always) && !asking);

  function press() {
    clearTimeout(timer);
    if (confirm && round) {
      asking = true;
      timer = setTimeout(() => (asking = false), 4000);
      return;
    }
    asking = false;
    onclick();
  }
</script>

<button type="button" class="btn {extra}" class:primary class:round class:asking disabled={disabled || busy} aria-label={round ? label : undefined} title={round ? label : undefined} onclick={press}>
  {#if round}
    <span class="icon" class:busy><Icon name={busy ? "restart" : icon} size={18} {filled} /></span>
  {:else}
    {#if iconed || asking}<Icon name={icon} size={16} />{/if}
    {label}
  {/if}
</button>

<style>
  .btn {
    flex: none;
    white-space: nowrap;
  }

  .asking {
    border-color: var(--danger);
    color: var(--danger);
  }

  .icon {
    display: grid;
  }

  .busy {
    animation: turn 1s linear infinite;
  }

  @keyframes turn {
    to {
      transform: rotate(-360deg);
    }
  }
</style>
