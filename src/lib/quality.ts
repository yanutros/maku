// La qualité audio d'un fichier, notée de 1 à 10 d'après son format. Elle ne juge pas le son lui-même : un fichier sans
// perte tiré d'un mauvais MP3 garde une bonne note.
import type { AudioFormat } from "./api";

// WAV et AIFF arrivent sous le nom de leur contenu, « pcm » ; le PCM de la téléphonie (A-law, µ-law), lui, perd du son.
const LOSSLESS = /^(flac|alac|wav|aiff|pcm(?!_(alaw|mulaw|vidc))|ape|monkey|wavpack|wv|tta|tak|shorten|shn|als|mp4als|dsd|dsf|dff|mlp|truehd|wma_?lossless|dca-ma|dts-hd ma)/;

/** Ce que vaut un kilobit de chaque codec, à côté du MP3 : les plus récents gardent mieux le son à débit égal. */
const WORTH: [RegExp, number][] = [
  [/^opus/, 1.67],
  [/^vorbis/, 1.3],
  [/^aac/, 1.25],
  [/^(ac3|mp2|dca|dts)/, 0.8],
  [/^(adpcm|pcm)/, 0.3],
];

/** Débit (celui d'un MP3 équivalent, en kb/s) à partir duquel la note est donnée. */
const STEPS = [[312, 8], [210, 7], [180, 6], [150, 5], [120, 4], [90, 3], [60, 2]];

/** Bits par échantillon : ceux que dit le serveur, sinon ceux du PCM, que son nom ou son débit révèlent. */
function depth(f: AudioFormat, codec: string): number {
  if (f.bitDepth) return f.bitDepth;
  const named = codec.match(/^pcm_[a-z](\d+)/);
  if (named) return Number(named[1]);
  if (/^(pcm|wav|aiff)/.test(codec) && f.bitrateKbps && f.samplingRate && f.channels) return Math.round((f.bitrateKbps * 1000) / (f.samplingRate * f.channels));
  return 16;
}

/** Note de 1 à 10 ; rien quand le serveur n'en dit pas assez. */
export function score(f: AudioFormat): number | null {
  const codec = (f.codec ?? "").toLowerCase();
  if (!codec) return null;
  let note: number;
  if (LOSSLESS.test(codec)) {
    const bits = depth(f, codec);
    // Le DSD n'a qu'un bit, à une cadence immense ; un vrai son sur 8 bits, lui, souffle.
    note = bits >= 24 || /^(dsd|dsf|dff)/.test(codec) ? 10 : bits < 16 ? 5 : 9;
  } else {
    if (!f.bitrateKbps) return null;
    // Le mono concentre son débit sur une voie : il n'est pas pénalisé. Au-delà de deux, le débit se partage.
    const voices = f.channels === 1 ? 1.6 : f.channels && f.channels > 2 ? 3 / f.channels : 1;
    const kbps = f.bitrateKbps * (WORTH.find(([c]) => c.test(codec))?.[1] ?? 1) * voices;
    note = STEPS.find(([from]) => kbps >= from)?.[1] ?? 1;
  }
  // En dessous de la qualité CD, les aigus sont coupés.
  if (f.samplingRate && f.samplingRate < 44100) note -= f.samplingRate < 32000 ? 3 : 1;
  return Math.max(1, note);
}

/** La couleur : verte dès 8, orange dès 5, rouge en dessous. */
export const tone = (note: number) => (note >= 8 ? "good" : note >= 5 ? "fair" : "poor");
