<script lang="ts">
  // Tâches planifiées d'un serveur Jellyfin ou Emby (administrateur) : rangées par catégorie, avec leur dernière
  // exécution, l'avancement de celles en cours, et un bouton pour en lancer une tout de suite.
  import { onDestroy, onMount } from "svelte";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";
  import { api, errorText, type ScheduledTask } from "../lib/api";
  import { toast } from "../lib/nav.svelte";
  import { ago } from "../lib/seerrAdmin.svelte";
  import { locale, t } from "../lib/i18n";

  let tasks = $state<ScheduledTask[] | null>(null);
  let error = $state<string | null>(null);
  /** Tâches dont le lancement vient d'être demandé (le serveur met un instant à les dire « en cours »). */
  let starting = $state<Record<string, boolean>>({});
  let timer: ReturnType<typeof setInterval> | undefined;

  async function load() {
    if (document.hidden) return;
    try {
      tasks = await api.scheduledTasks();
      error = null;
    } catch (e) {
      error = errorText(e);
    }
  }

  onMount(() => {
    load();
    // L'avancement des tâches en cours se suit en direct.
    timer = setInterval(load, 4000);
  });
  onDestroy(() => clearInterval(timer));

  async function run(task: ScheduledTask) {
    starting[task.id] = true;
    try {
      await api.runTask(task.id);
      toast(t("admin.tasks.started", { name: task.name }));
      await load();
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      starting[task.id] = false;
    }
  }

  const groups = $derived.by(() => {
    const out = new Map<string, ScheduledTask[]>();
    for (const task of tasks ?? []) out.set(task.category, [...(out.get(task.category) ?? []), task]);
    return [...out];
  });

  /** « Terminée il y a 3 heures », « Échec il y a 2 jours »… */
  function last(task: ScheduledTask): string {
    if (!task.lastEndMs) return t("admin.tasks.never");
    const when = ago(new Date(task.lastEndMs).toISOString(), locale);
    return t(task.lastStatus === "Failed" ? "admin.tasks.failed" : task.lastStatus === "Cancelled" || task.lastStatus === "Aborted" ? "admin.tasks.cancelled" : "admin.tasks.done", { when });
  }
</script>

{#if error}
  <ErrorCard message={error} onretry={() => ((error = null), load())} />
{:else if !tasks}
  <div class="skeleton" style:height="300px"></div>
{:else if !tasks.length}
  <p class="muted">{t("admin.tasks.none")}</p>
{:else}
  <div class="groups">
    {#each groups as [category, list] (category)}
      <section class="block">
        <h3 class="sub">{category}</h3>
        <ul class="tasks">
          {#each list as task (task.id)}
            <li class="task" class:running={task.running}>
              <span class="icon"><Icon name="clock" size={18} /></span>
              <div class="text">
                <span class="name">{task.name}</span>
                {#if task.description}<span class="muted small">{task.description}</span>{/if}
                {#if task.running}
                  <div class="progress" role="progressbar" aria-label={task.name} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(task.progress ?? 0)}>
                    <div style:width="{task.progress ?? 0}%"></div>
                  </div>
                  <span class="small state">{t("admin.tasks.running", { percent: Math.round(task.progress ?? 0) })}</span>
                {:else}
                  <span class="small" class:failed={task.lastStatus === "Failed"}>{last(task)}</span>
                {/if}
              </div>
              <button class="btn" disabled={task.running || starting[task.id]} onclick={() => run(task)} aria-label={t("admin.tasks.runLabel", { name: task.name })}>
                <Icon name="play" size={15} /> {t("admin.tasks.run")}
              </button>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
{/if}

<style>
  .groups {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(460px, 100%), 1fr));
    align-items: start;
    gap: 20px;
  }

  .block {
    min-width: 0;
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #ffffff05;
  }

  .sub {
    margin: 0 0 14px;
    font-size: 17px;
  }

  .tasks {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .task {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 12px;
  }

  .task.running {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: #ffffff0d;
    color: var(--text-dim);
  }

  .running .icon {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
    color: var(--accent);
  }

  .text {
    display: grid;
    flex: 1;
    gap: 2px;
    min-width: 0;
  }

  .name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .small {
    color: var(--text-faint);
    font-size: 12px;
  }

  .small.failed {
    color: var(--danger);
  }

  .small.state {
    color: var(--accent);
  }

  .progress {
    height: 4px;
    margin-top: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: #ffffff1a;
  }

  .progress div {
    height: 100%;
    background: var(--accent);
    transition: width 0.6s linear;
  }

  .task .btn {
    flex: none;
    height: 34px;
    padding: 0 12px;
    font-size: 13px;
  }
</style>
