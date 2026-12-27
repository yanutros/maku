<!-- Réglages → Compte, « Mode unifié » : l'interrupteur, puis les serveurs réunis, du préféré au dernier. Désactivé tant
     que l'utilisateur ne l'a pas demandé. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import { listen } from "@tauri-apps/api/event";
  import { device } from "../../lib/device";
  import ActionButton from "./ActionButton.svelte";
  import Icon from "../../components/Icon.svelte";
  import { api, errorText, type Session, type UnifiedServer, type UnifiedStatus } from "../../lib/api";
  import { scopeChanged, toast } from "../../lib/nav.svelte";
  import { t } from "../../lib/i18n";

  let { session, onChange }: { session: Session; onChange: () => void } = $props();

  const BRANDS = { plex: "Plex", jellyfin: "Jellyfin", emby: "Emby" };

  let status = $state<UnifiedStatus | null>(null);
  // svelte-ignore state_referenced_locally
  let on = $state(!!session.unified);
  let busy = $state(false);
  let checking = $state(false);
  const servers = $derived(status?.servers ?? []);
  /** Le premier serveur retenu : celui où l'on lit un titre présent partout. */
  const preferred = $derived(servers.find((s) => s.on)?.key);

  /** Une demande à la fois ; ce qui était gardé des listes d'avant est oublié, et la page relit ses bibliothèques. */
  async function change(run: () => Promise<UnifiedStatus>) {
    busy = true;
    try {
      status = await run();
      scopeChanged();
      onChange();
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      on = status?.enabled ?? false;
      busy = false;
    }
  }

  async function check() {
    checking = true;
    try {
      status = await api.unifiedStatus(true);
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      checking = false;
    }
  }

  let list = $state<HTMLElement>();

  async function move(server: UnifiedServer, by: number) {
    const keys = servers.map((s) => s.key);
    const at = keys.indexOf(server.key);
    keys.splice(at, 1);
    keys.splice(at + by, 0, server.key);
    await change(() => api.unifiedOrder(keys));
    // Les flèches étaient inactives pendant l'envoi : la sélection revient sur la ligne déplacée.
    await tick();
    const [up, down] = list?.children[servers.findIndex((s) => s.key === server.key)]?.querySelectorAll<HTMLButtonElement>(".tools button") ?? [];
    const [own, other] = by < 0 ? [up, down] : [down, up];
    (own?.disabled ? other : own)?.focus();
  }

  const condition = (s: UnifiedServer) => (!s.on ? "off" : s.refused ? "refused" : s.up ? "up" : "down");

  // Ajout d'un serveur Jellyfin ou Emby : il rejoint les autres, le serveur principal ne change pas.
  let adding = $state(false);
  let url = $state("");
  let username = $state("");
  let password = $state("");

  async function add(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    try {
      const name = await api.jellyfinLogin(url.trim(), username, password);
      toast(t("settings.unified.added", { name }));
      adding = false;
      url = username = "";
      await change(() => api.unifiedStatus(false));
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      password = "";
      busy = false;
    }
  }

  onMount(() => {
    const read = () => api.unifiedStatus(false).then((s) => ((status = s), (on = s.enabled)), () => {});
    read().then(() => {
      if (status?.enabled) void check();
    });
    // Un serveur est revenu, ou a changé d'adresse.
    const unlisten = listen("unified-changed", read);
    return () => void unlisten.then((f) => f());
  });
</script>

<div class="line line-stack" class:open={status?.enabled}>
  <label class="top">
    <div class="line-text">
      <strong>{t("settings.unified.title")}</strong>
      <span class="muted small">{t("settings.unified.hint")}</span>
    </div>
    <input type="checkbox" class="switch" bind:checked={on} disabled={busy} onchange={() => change(() => api.unifiedSet(on))} />
  </label>

  {#if status?.enabled}
    <div class="unified">
      <div class="head">
        <span class="muted small">{t("settings.unified.orderHint")}</span>
        <ActionButton icon="restart" iconed busy={checking} label={checking ? t("settings.unified.checking") : t("settings.unified.check")} onclick={check} />
        {#if device.phone && !adding}<ActionButton icon="plus" label={t("settings.unified.add")} onclick={() => (adding = true)} />{/if}
      </div>
      <ol bind:this={list}>
        {#each servers as s, i (s.key)}
          <li class:off={!s.on}>
            <span class="rank">{i + 1}</span>
            <div class="who">
              <strong>
                <span class="name">{s.name}</span>
                {#if s.key === preferred}<span class="badge pass">{t("settings.unified.preferred")}</span>{/if}
              </strong>
              <span class="muted small">
                {[BRANDS[s.brand], s.owner ? t("settings.unified.sharedBy", { name: s.owner }) : s.owned ? t("settings.unified.yours") : null].filter(Boolean).join(" · ")}
                · <span class="state {condition(s)}">{t(`settings.unified.state.${condition(s)}`)}</span>
              </span>
            </div>
            <div class="tools">
              <button class="btn round" disabled={busy || i === 0} onclick={() => move(s, -1)} title={t("settings.unified.up")} aria-label={t("settings.unified.upOf", { name: s.name })}>
                <Icon name="chevronUp" size={16} />
              </button>
              <button class="btn round" disabled={busy || i === servers.length - 1} onclick={() => move(s, 1)} title={t("settings.unified.down")} aria-label={t("settings.unified.downOf", { name: s.name })}>
                <Icon name="chevronDown" size={16} />
              </button>
              <input
                type="checkbox"
                class="switch"
                checked={s.on}
                disabled={busy || (s.on && s.key === preferred && servers.filter((x) => x.on).length === 1)}
                aria-label={t("settings.unified.include", { name: s.name })}
                onchange={(e) => change(() => api.unifiedInclude(s.key, e.currentTarget.checked))}
              />
            </div>
          </li>
        {/each}
      </ol>
      <p class="muted small">{t("settings.unified.mainHint", { name: session.serverName ?? "" })}</p>
      {#if adding}
        <form onsubmit={add}>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="field" bind:value={url} required autofocus autocapitalize="off" spellcheck="false" placeholder={t("settings.unified.address")} aria-label={t("settings.unified.address")} />
          <input class="field" bind:value={username} required autocapitalize="off" spellcheck="false" autocomplete="username" placeholder={t("settings.unified.username")} aria-label={t("settings.unified.username")} />
          <input class="field" type="password" bind:value={password} autocomplete="current-password" placeholder={t("settings.unified.password")} aria-label={t("settings.unified.password")} />
          <div class="row">
            <button type="button" class="btn" onclick={() => (adding = false)}>{t("settings.unified.cancel")}</button>
            <button class="btn primary" disabled={busy || !url.trim() || !username}>{t("settings.unified.connect")}</button>
          </div>
        </form>
      {:else if !device.phone}
        <button class="btn add" onclick={() => (adding = true)}><Icon name="plus" size={16} /> {t("settings.unified.add")}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* Ordinateur : la carte ouverte prend toute la largeur (les autres vont par deux). */
  .open {
    grid-column: 1 / -1;
  }

  .top {
    display: flex;
    align-items: center;
    gap: 12px 20px;
    color: inherit;
  }

  .top .line-text {
    min-width: 0;
  }

  .top strong {
    color: var(--text);
  }

  .unified {
    display: grid;
    gap: 12px;
    padding-top: 4px;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
  }

  .head span {
    flex: 1 1 240px;
  }

  :global(html.phone) .head {
    flex-wrap: nowrap;
    gap: 8px;
  }

  :global(html.phone) .head span {
    flex: 1;
    min-width: 0;
  }

  ol {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    padding: 10px 14px;
    border: 1px solid #ffffff14;
    border-radius: var(--radius);
    background: #ffffff08;
  }

  li.off .who,
  li.off .rank {
    opacity: 0.5;
  }

  .rank {
    width: 18px;
    color: var(--text-dim);
    font-weight: 700;
    text-align: center;
  }

  .who {
    display: grid;
    flex: 1 1 160px;
    gap: 3px;
    min-width: 0;
  }

  .who strong {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .state.up {
    color: var(--ok);
  }

  .state.down,
  .state.refused {
    color: var(--danger);
  }

  .tools {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }

  p {
    margin: 0;
  }

  form {
    display: grid;
    gap: 10px;
    max-width: 420px;
  }

  .row {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }

  .add {
    justify-self: start;
  }
</style>
