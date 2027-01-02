<!-- Un choix en rond, façon sélection de profil : photo (ou initiale), nom, et une ligne dessous. Écrans de choix du
     serveur Plex et du compte Jellyfin ou Emby. -->
<script lang="ts">
  import Icon, { type IconName } from "./Icon.svelte";

  let {
    name,
    sub,
    thumb = null,
    icon,
    accent,
    busy = false,
    disabled = false,
    dimmed = false,
    removing = false,
    danger = false,
    first = false,
    onclick,
  }: {
    name: string;
    sub: string;
    thumb?: string | null;
    /** À la place de la photo ou de l'initiale. */
    icon?: IconName;
    /** Couleur du cercle quand on le vise. */
    accent?: string;
    busy?: boolean;
    disabled?: boolean;
    /** Ce compte demande à se reconnecter. */
    dimmed?: boolean;
    /** Mode « Gérer » : une croix sur la photo. */
    removing?: boolean;
    /** La ligne du dessous demande confirmation. */
    danger?: boolean;
    /** Télécommande : la sélection part d'ici. */
    first?: boolean;
    onclick: () => void;
  } = $props();

  let broken = $state<string | null>(null);

  // Sans photo : l'initiale sur une couleur tirée du nom, toujours la même.
  const hue = $derived([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0));
</script>

<button class="profile" class:busy class:dimmed style:--accent={accent} {disabled} data-nav-default={first ? "" : undefined} {onclick}>
  <span class="avatar" class:plain={icon} style:--hue={hue}>
    {#if icon}
      <Icon name={icon} size={44} />
    {:else if thumb && broken !== thumb}
      <img src={thumb} alt="" onerror={() => (broken = thumb)} />
    {:else}
      {name.charAt(0).toUpperCase()}
    {/if}
  </span>
  {#if removing}<span class="cross"><Icon name="x" size={18} /></span>{/if}
  <span class="name">{name}</span>
  <span class="sub" class:danger>{sub}</span>
</button>

<style>
  .profile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    width: 160px;
    padding: 0;
    border: none;
    background: none;
    color: var(--text-dim);
  }

  .profile:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .avatar {
    display: grid;
    place-items: center;
    width: 136px;
    height: 136px;
    margin-bottom: 10px;
    overflow: hidden;
    border-radius: 50%;
    background: linear-gradient(145deg, hsl(var(--hue) 55% 48%), hsl(var(--hue) 60% 30%));
    color: #fff;
    font-size: 54px;
    font-weight: 800;
    box-shadow:
      0 0 0 3px transparent,
      0 14px 34px #0009;
    transition:
      transform 0.18s var(--ease),
      box-shadow 0.18s;
  }

  .avatar.plain {
    border: 1px solid var(--border);
    background: #ffffff12;
    color: var(--text);
  }

  .dimmed .avatar {
    filter: grayscale(0.8) brightness(0.65);
  }

  .avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .profile:hover:not(:disabled) .avatar,
  .profile:focus-visible .avatar,
  .profile.busy .avatar {
    transform: scale(1.06);
    box-shadow:
      0 0 0 4px var(--accent),
      0 18px 40px #000b;
  }

  /* Le cercle doré suffit : pas de liseré autour du bouton (télécommande comprise). */
  .profile:focus {
    outline: none;
  }

  .profile.busy .avatar {
    animation: pulse 1s ease-in-out infinite alternate;
  }

  @keyframes pulse {
    to {
      opacity: 0.6;
    }
  }

  .cross {
    position: absolute;
    top: 2px;
    right: 14px;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: var(--danger);
    color: #fff;
  }

  .name {
    max-width: 100%;
    overflow: hidden;
    color: var(--text);
    font-size: 17px;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .profile:hover:not(:disabled) .name,
  .profile:focus-visible .name {
    color: #fff;
  }

  .sub {
    max-width: 100%;
    overflow: hidden;
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub.danger {
    color: var(--danger);
    font-weight: 700;
  }
</style>
