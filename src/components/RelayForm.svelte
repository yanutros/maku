<!-- « Maku Server est déjà installé » : son adresse, quand Maku ne l'a pas trouvé tout seul (autre machine, autre port,
     proxy inverse). Maku vérifie que c'est bien celui de ce serveur, puis remplit Seerr et Tracearr. -->
<script lang="ts">
  import { api, errorText } from "../lib/api";
  import { t } from "../lib/i18n";
  import { setup } from "../lib/setup.svelte";
  import ErrorCard from "./ErrorCard.svelte";

  /** `centered` : dans une page centrée (Découvrir, Mes statistiques), et non dans la fenêtre d'accueil. */
  let { onback, ondone, onother, centered = false }: { onback: () => void; ondone: () => unknown; onother: () => void; centered?: boolean } = $props();

  let url = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = null;
    try {
      setup.relay = await api.relayUse(url);
      await ondone();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<form class:centered onsubmit={submit}>
  <label>
    {t("setup.address")}
    <input bind:value={url} placeholder="https://maku.mondomaine.fr" autocomplete="url" autocapitalize="off" spellcheck="false" {@attach (i) => i.focus()} />
  </label>
  <p class="muted">{t("setup.addressHint")}</p>
  {#if error}<ErrorCard message={error} />{/if}
  <div class="actions">
    <button type="submit" class="btn primary" disabled={busy || !url.trim()}>{busy ? t("login.connecting") : t("setup.link")}</button>
    <button type="button" class="btn" onclick={onback}>{t("setup.back")}</button>
  </div>
  <button type="button" class="other" onclick={onother}>{t("setup.otherAddress")}</button>
</form>

<style>
  form {
    display: grid;
    gap: 12px;
    width: 100%;
    text-align: left;
  }

  label {
    display: grid;
    gap: 8px;
    font-weight: 600;
  }

  input {
    box-sizing: border-box;
    width: 100%;
    height: 48px;
    padding: 0 20px;
    border-radius: 999px;
  }

  p {
    margin: 0;
    line-height: 1.45;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .centered,
  .centered input,
  .centered .other {
    text-align: center;
  }

  .centered .actions {
    justify-content: center;
  }

  .centered .other {
    justify-self: center;
  }

  .other {
    justify-self: start;
    padding: 4px 0;
    border: none;
    background: none;
    color: var(--accent);
    text-align: left;
    /* Souligné en permanence : au doigt, il n'y a pas de survol pour dire que c'est un lien. */
    text-decoration: underline color-mix(in srgb, currentColor 40%, transparent);
    text-underline-offset: 4px;
    transition: color 0.15s;
  }

  .other:hover,
  .other:focus-visible {
    color: color-mix(in srgb, var(--accent-light) 65%, white);
    text-decoration-color: currentColor;
  }

  .other:active {
    color: var(--accent-hover);
  }
</style>
