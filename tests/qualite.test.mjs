// La note de qualité audio (src/lib/quality.ts).
//   node --test tests/qualite.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { score, tone } from "../src/lib/quality.ts";

const f = (codec, bitrateKbps = null, more = {}) => score({ codec, bitrateKbps, channels: 2, samplingRate: 44100, bitDepth: null, ...more });

test("sans perte : 10 en 24 bits, 9 en qualité CD, débit connu ou non", () => {
  assert.equal(f("flac", 2400, { bitDepth: 24, samplingRate: 96000 }), 10);
  assert.equal(f("flac", 900, { bitDepth: 16 }), 9);
  assert.equal(f("ALAC"), 9);
  assert.equal(f("pcm_s24le", 2116, { bitDepth: 24 }), 10);
  assert.equal(f("dsd_lsbf", 5600), 10);
});

test("tous les formats sans perte, sous les noms que leur donnent les serveurs", () => {
  for (const codec of ["flac", "alac", "pcm", "pcm_s16le", "pcm_s16be", "wav", "aiff", "ape", "wavpack", "tta", "tak", "shorten", "als", "wmalossless", "truehd", "dca-ma"]) assert.equal(f(codec, 900, { bitDepth: 16 }), 9, codec);
  assert.equal(f("dsd_lsbf", 5600, { bitDepth: 1, samplingRate: 2822400 }), 10);
  assert.equal(f("pcm_u8", 705, { bitDepth: 8 }), 5);
});

test("WAV et AIFF : la résolution se retrouve quand le serveur ne la dit pas", () => {
  assert.equal(f("pcm_s24be"), 10);
  assert.equal(f("pcm", 2116), 10);
  assert.equal(f("pcm", 1411), 9);
  assert.equal(f("pcm", 4608, { samplingRate: 96000 }), 10);
});

test("les autres formats avec perte", () => {
  assert.deepEqual([["wmav2", 192], ["vorbis", 256], ["mp2", 256], ["eac3", 256], ["mpc7", 192]].map(([c, k]) => f(c, k)), [6, 8, 6, 7, 6]);
  assert.equal(f("pcm_mulaw", 64, { samplingRate: 8000, channels: 1 }), 1);
  assert.ok(f("adpcm_ima_wav", 352) < 5);
});

test("avec perte : le débit, jugé selon le codec", () => {
  assert.deepEqual([320, 256, 192, 160, 128, 96, 64, 32].map((k) => f("mp3", k)), [8, 7, 6, 5, 4, 3, 2, 1]);
  assert.deepEqual([256, 192, 128].map((k) => f("aac", k)), [8, 7, 5]);
  assert.deepEqual([192, 138, 128, 96].map((k) => f("opus", k, { samplingRate: 48000 })), [8, 7, 7, 5]);
});

test("moins de 44,1 kHz fait baisser la note, le mono non", () => {
  assert.equal(f("mp3", 320, { samplingRate: 32000 }), 7);
  assert.equal(f("mp3", 320, { samplingRate: 22050 }), 5);
  assert.equal(f("mp3", 32, { samplingRate: 22050 }), 1);
  assert.ok(f("mp3", 128, { channels: 1 }) > f("mp3", 128));
  assert.ok(f("ac3", 384, { channels: 6 }) < f("ac3", 384));
});

test("pas de note sans codec, ni sans débit pour un format avec perte", () => {
  assert.equal(f(null, 320), null);
  assert.equal(f("mp3"), null);
});

test("vert dès 8, orange dès 5, rouge en dessous", () => {
  assert.deepEqual([10, 8, 7.9, 5, 4.9, 1].map(tone), ["good", "good", "fair", "fair", "poor", "poor"]);
});
