<!-- Réglages → Lecteur : son, sous-titres, épisode suivant et paroles, puis ce qu'on ne règle qu'en cas de besoin (mpv, journal).
     Un bandeau par groupe ; au téléviseur, une ligne qui ouvre sa page. -->
<script lang="ts">
  import ErrorCard from "../../components/ErrorCard.svelte";
  import { invoke } from "@tauri-apps/api/core";
  import QrCode from "../../components/QrCode.svelte";
  import ActionButton from "./ActionButton.svelte";
  import Fold from "./Fold.svelte";
  import QrButton from "./QrButton.svelte";
  import { revealQr } from "./qr";
  import { lyricsPrefs, setLyricsEnabled } from "../../lib/lyrics.svelte";
  import { NEXT_DELAYS, autoNext, setNextDelay, diagAvailable, diagShare, diagText, passthroughAvailable, passthroughFormats, passthroughMode, player, setPassthroughMode } from "../../lib/player.svelte";
  import { api, errorText, type Session } from "../../lib/api";
  import { toast } from "../../lib/nav.svelte";
  import { device } from "../../lib/device";
  import { locale, t } from "../../lib/i18n";
  import { linuxEmbed, setLinuxEmbed } from "../../lib/linuxEmbed";
  import TrackSelect from "../../components/TrackSelect.svelte";
  import { SUBTITLE_COLORS, SUBTITLE_POSITIONS, SUBTITLE_SIZES, saveSubtitleSize, setSubtitleColor, setSubtitlePosition, subStyle, type SubtitlePosition } from "../../lib/player/subtitles.svelte";
  import { SERVER, TRACK_LANGUAGES, audioLanguage, languageName, setAudioLanguage, setSubtitlePreference, subtitlePreference } from "../../lib/trackPrefs";

  let { session, onChange }: { session: Session; onChange: () => void } = $props();

  /** QR code déplié sous sa ligne : un seul à la fois. */
  let qr = $state<string | null>(null);
  function toggleQr(id: string) {
    qr = qr === id ? null : id;
    if (qr) revealQr();
  }

  let mpvPath = $state("");
  $effect.pre(() => {
    mpvPath = session.mpvPath ?? "";
  });

  // Android : son vers l'ampli (automatique) ou décodé sur l'appareil.
  let passthrough = $state(passthroughMode());
  const audioOut = passthroughAvailable ? passthroughFormats() : null;
  function choosePassthrough(mode: "auto" | "off") {
    passthrough = mode;
    setPassthroughMode(mode);
  }

  // Journal de diagnostic, sur tablette et téléviseur : le téléphone le télécharge par le relais (QR code).
  let diagUrl = $state<string | null>(null);
  let diagError = $state<string | null>(null);
  $effect(() => {
    if (!diagAvailable || device.phone) return;
    let closed = false;
    api.relayStart().then(
      async (url) => {
        if (closed) return;
        const header = `Serveur : ${session.serverBrand} · interface ${device.tv ? "TV" : "tablette"}\n`;
        await invoke("relay_journal", { text: header + diagText() });
        if (!closed) diagUrl = url + "/journal";
      },
      (e) => (diagError = errorText(e)),
    );
    return () => {
      closed = true;
      api.relayStop().catch(() => {});
      diagUrl = null;
    };
  });

  // Son et sous-titres préférés, à la place du choix du serveur.
  let audioLang = $state(audioLanguage());
  let subtitles = $state(subtitlePreference());
  const languages = TRACK_LANGUAGES.map((code) => ({ value: code, label: languageName(code, locale) }));
  const audioOptions = [{ value: SERVER, label: t("settings.player.tracksServer") }, ...languages];
  const subtitleOptions = [
    { value: SERVER, label: t("settings.player.tracksServer") },
    { value: "off", label: t("settings.player.subtitlesOff") },
    { value: "auto", label: t("settings.player.subtitlesAuto") },
    ...languages,
  ];

  // Apparence des sous-titres, la même que dans le lecteur. iPhone et iPad : le serveur les incruste dans l'image, seule
  // leur taille se règle.
  const burned = player.web && !passthroughAvailable;
  const colorOptions = SUBTITLE_COLORS.map((value, i) => ({ value: value as string, label: t(`subtitleStyle.colors.${i}`) }));
  const positionOptions = SUBTITLE_POSITIONS.map((value) => ({ value: value as string, label: t(`subtitleStyle.${value}`) }));
  const sizeOptions = SUBTITLE_SIZES.map((value, i) => ({ value: value as number, label: t(`subtitleStyle.sizes.${i}`) }));

  // Linux : la vidéo dans la fenêtre de Maku (expérimental). Pris en compte au prochain démarrage.
  let embed = $state(linuxEmbed());
  function chooseEmbed(on: boolean) {
    embed = on;
    setLinuxEmbed(on);
    toast(t("settings.player.linuxEmbedRestart"));
  }

  /** Au téléviseur, seul le journal reste ici : sans lui, pas de ligne vers une page vide. */
  const hasAdvanced = !device.tv || diagAvailable || device.os === "linux";

  async function saveMpv() {
    try {
      await api.setMpvPath(mpvPath || null);
      toast(t("settings.player.saved"));
      onChange();
    } catch (e) {
      toast(errorText(e), true);
    }
  }
</script>

{#snippet sound()}
  {#if passthroughAvailable}
    <!-- Android : son envoyé tel quel à l'ampli, ou décodé sur l'appareil. -->
    <div class="line">
      <div class="line-text">
        <strong>{t("settings.player.passthrough")}</strong>
        <span class="muted small">{t("settings.player.passthroughHint")}</span>
        {#if !device.phone && audioOut?.formats.length}<span class="muted small">{t("settings.player.passthroughDetected", { formats: audioOut.formats.join(", ") })}</span>{/if}
      </div>
      <div class="seg" role="radiogroup" aria-label={t("settings.player.passthrough")}>
        {#each [{ id: "auto", label: t("settings.player.passthroughAuto") }, { id: "off", label: t("settings.player.passthroughOff") }] as m (m.id)}
          <button role="radio" class:on={passthrough === m.id} aria-checked={passthrough === m.id} onclick={() => choosePassthrough(m.id as "auto" | "off")}>
            {m.label}
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <!-- Son et sous-titres préférés (src/lib/trackPrefs.ts). -->
  <div class="line" data-pref="audio">
    <div class="line-text">
      <strong>{t("settings.player.audioLanguage")}</strong>
    </div>
    <div class="pick"><TrackSelect bind:value={audioLang} options={audioOptions} label={t("settings.player.audioLanguage")} onchange={(v) => setAudioLanguage(String(v))} /></div>
  </div>
{/snippet}

{#snippet subtitleLines()}
  <div class="line" data-pref="subtitles">
    <div class="line-text">
      <strong>{t("settings.player.subtitles")}</strong>
    </div>
    <div class="pick"><TrackSelect bind:value={subtitles} options={subtitleOptions} label={t("settings.player.subtitles")} onchange={(v) => setSubtitlePreference(String(v))} /></div>
  </div>
  {#if !burned}
    <div class="line" data-pref="subtitle-color">
      <div class="line-text"><strong>{t("settings.player.subtitleColor")}</strong></div>
      <div class="pick"><TrackSelect value={subStyle.color} options={colorOptions} label={t("settings.player.subtitleColor")} onchange={(v) => setSubtitleColor(String(v))} /></div>
    </div>
    <div class="line" data-pref="subtitle-position">
      <div class="line-text"><strong>{t("settings.player.subtitlePosition")}</strong></div>
      <div class="pick"><TrackSelect value={subStyle.position} options={positionOptions} label={t("settings.player.subtitlePosition")} onchange={(v) => setSubtitlePosition(v as SubtitlePosition)} /></div>
    </div>
  {/if}
  <div class="line" data-pref="subtitle-size">
    <div class="line-text"><strong>{t("settings.player.subtitleSize")}</strong></div>
    <div class="pick"><TrackSelect value={subStyle.size} options={sizeOptions} label={t("settings.player.subtitleSize")} onchange={(v) => saveSubtitleSize(Number(v))} /></div>
  </div>
{/snippet}

{#snippet playback()}
  <!-- Épisode suivant au générique, après un compte à rebours (PlayerOverlay.svelte). -->
  <div class="line" data-pref="next">
    <div class="line-text">
      <strong>{t("settings.player.autoNext")}</strong>
      <span class="muted small">{t("settings.player.autoNextHint")}</span>
    </div>
    <div class="seg" role="radiogroup" aria-label={t("settings.player.autoNext")}>
      {#each NEXT_DELAYS as d (d)}
        <button role="radio" class:on={autoNext.delay === d} aria-checked={autoNext.delay === d} onclick={() => setNextDelay(d)}>
          {d ? `${d} s` : t("settings.player.autoNextOff")}
        </button>
      {/each}
    </div>
  </div>
  <label class="line">
    <span class="line-text">
      <strong>{t("settings.player.lyrics")}</strong>
      <span class="muted small">{t("settings.player.lyricsHint")}</span>
    </span>
    <input type="checkbox" class="switch" checked={lyricsPrefs.enabled} onchange={(e) => setLyricsEnabled(e.currentTarget.checked)} />
  </label>
{/snippet}

{#snippet advanced()}
  {#if !passthroughAvailable && !device.tv}
    <div class="line">
      <div class="line-text">
        <strong>{t("settings.player.mpvPath")}</strong>
        <span class="muted small">{t("settings.player.intro")}</span>
      </div>
      <div class="row grow-row">
        <input class="grow" bind:value={mpvPath} placeholder="C:\Program Files\mpv\mpv.exe" />
        <ActionButton icon="check" label={t("settings.player.save")} onclick={saveMpv} />
      </div>
    </div>
  {/if}
  {#if device.os === "linux"}
    <!-- Linux : mpv sous la fenêtre de Maku, qui garde les commandes (src-tauri/src/overlay.rs). -->
    <label class="line" data-pref="linux-embed">
      <span class="line-text">
        <strong>{t("settings.player.linuxEmbed")}</strong>
        <span class="muted small">{t("settings.player.linuxEmbedHint")}</span>
      </span>
      <input type="checkbox" class="switch" checked={embed} onchange={(e) => chooseEmbed(e.currentTarget.checked)} />
    </label>
  {/if}
  {#if diagAvailable}
    <!-- Android : journal à transmettre quand l'appareil se bloque ou qu'une lecture échoue (DiagLog.kt). -->
    <div class="line">
      <div class="line-text">
        <strong>{t("settings.player.diag")}</strong>
        <span class="muted small">{t("settings.player.diagHint")}</span>
      </div>
      <div class="row icons">
        {#if !device.tv}<ActionButton icon="share" label={t("settings.player.diagShare")} onclick={diagShare} />{/if}
        {#if !device.phone}<QrButton open={qr === "diag"} onclick={() => toggleQr("diag")} />{/if}
      </div>
    </div>
    {#if qr === "diag"}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="qr-open" tabindex="0">
        {#if diagUrl}<QrCode text={diagUrl} size={device.tv ? 240 : 160} />{:else}<div class="qr-wait skeleton"></div>{/if}
        <p class="muted">{t("settings.player.diagPhoneHint")}</p>
      </div>
      {#if diagError}<ErrorCard message={diagError} />{/if}
    {/if}
  {/if}
{/snippet}

<Fold id="sound" icon="volume" title={t("settings.player.groupSound")}><section class="card list">{@render sound()}</section></Fold>
<Fold id="subtitles" icon="subtitles" title={t("settings.player.groupSubtitles")}><section class="card list">{@render subtitleLines()}</section></Fold>
<Fold id="playback" icon="play" title={t("settings.player.groupPlayback")}><section class="card list">{@render playback()}</section></Fold>
{#if hasAdvanced}<Fold id="advanced" icon="settings" title={t("settings.player.groupAdvanced")}><section class="card list">{@render advanced()}</section></Fold>{/if}
