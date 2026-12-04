<script lang="ts">
  // Utilisateurs d'un serveur Jellyfin ou Emby (administrateur) : chaque compte et son droit de télécharger
  // pour la lecture hors ligne (« Autoriser le téléchargement de médias » du serveur), changé aussitôt.
  // Les bibliothèques et les autres droits restent dans le tableau de bord du serveur.
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { invoke } from "@tauri-apps/api/core";
  import ErrorCard from "./ErrorCard.svelte";
  import { errorText } from "../lib/api";
  import { t } from "../lib/i18n";
  import { toast } from "../lib/nav.svelte";

  type User = { id: string; name: string; thumb: string | null; admin: boolean; disabled: boolean; canDownload: boolean };

  let users = $state<User[] | null>(null);
  let error = $state<string | null>(null);
  const busy = new SvelteSet<string>();

  async function load() {
    try {
      users = await invoke<User[]>("jellyfin_users");
      error = null;
    } catch (e) {
      error = errorText(e);
    }
  }
  onMount(load);

  async function setDownload(u: User, input: HTMLInputElement) {
    const allowed = input.checked;
    busy.add(u.id);
    try {
      await invoke("jellyfin_user_download", { userId: u.id, allowed });
      u.canDownload = allowed;
      toast(t("settings.users.saved"));
    } catch (e) {
      // Refusé : l'interrupteur revient où il était.
      input.checked = u.canDownload;
      toast(errorText(e), true);
    } finally {
      busy.delete(u.id);
    }
  }
</script>

{#if error}
  <ErrorCard message={error} onretry={() => ((error = null), load())} />
{:else if !users}
  <div class="skeleton" style:height="320px"></div>
{:else}
  <div class="card">
    <div class="head muted small">
      <span>{t("settings.users.count", { count: users.length })}</span>
      <span>{t("settings.users.allowSync")}</span>
    </div>
    <div class="lines">
      {#each users as u (u.id)}
        <label class="line">
          {#if u.thumb}<img class="avatar" src={u.thumb} alt="" />{:else}<span class="avatar ph">{u.name.charAt(0).toUpperCase()}</span>{/if}
          <span class="who">
            <strong>{u.name}</strong>
            <span class="muted small">
              {u.admin ? t("settings.users.administrator") : t("settings.users.member")}{#if u.disabled}{" · "}{t("settings.users.disabled")}{/if}
            </span>
          </span>
          <input
            type="checkbox"
            class="switch"
            aria-label={`${t("settings.users.allowSync")} : ${u.name}`}
            checked={u.canDownload}
            disabled={busy.has(u.id)}
            onchange={(e) => setDownload(u, e.currentTarget)}
          />
        </label>
      {/each}
    </div>
    <p class="muted small note">{t("settings.users.jellyfinHint")}</p>
  </div>
{/if}

<style>
  /* Même allure que Dashboard › Utilisateurs de Plex (ServerUsers.svelte). */
  .card {
    display: grid;
    gap: 10px;
    max-width: 760px;
    padding: 18px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #ffffff05;
  }

  .lines {
    display: grid;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 0;
    border-top: 1px solid var(--border);
    color: var(--text);
    font-size: 14px;
  }

  .line:first-child {
    border-top: none;
  }

  .who {
    display: grid;
    flex: 1;
    gap: 2px;
    min-width: 0;
  }

  .who strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .head {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }

  .avatar {
    display: grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    object-fit: cover;
  }

  .avatar.ph {
    background: var(--bg-hover);
    color: var(--text-dim);
    font-weight: 700;
  }

  .note {
    margin-top: 4px;
  }
</style>
