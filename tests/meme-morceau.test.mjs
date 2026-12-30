// Reconnaître un morceau dans un autre fichier (src/lib/sameTrack.ts), pour le proposer à la place de celui qu'on supprime.
//   node --test tests/meme-morceau.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { sameTrack } from "../src/lib/sameTrack.ts";

const m = (title, subtitle = "Les Nuits Pastel", s = 200, showTitle = subtitle) => ({ title, subtitle, showTitle, durationMs: s && s * 1000 });
const avec = (a, b) => [sameTrack(a, b), sameTrack(b, a)];
const pareil = (a, b, attendu) => assert.deepEqual(avec(a, b), [attendu, attendu], `${a.title} / ${b.title}`);

test("le même, malgré les accents, la ponctuation et les mentions sans importance", () => {
  for (const autre of ["Sur la Route", "Sur la route (Remastered 2011)", "Sur la route - 2011 Remaster", "Sur la route (feat. Héron)", "Sur la route feat. Héron", "Sur la route [Explicit]", "Sur la route (Album Version)"])
    pareil(m("Sur la route"), m(autre), "sure");
  pareil(m("L'Été d'après"), m("L’ete d’apres", "les nuits pastel", 203), "sure");
});

test("presque le même : une faute de frappe, une durée différente ou inconnue", () => {
  pareil(m("Lumières de juin"), m("Lumiere de juin"), "close");
  pareil(m("Sur la route"), m("Sur la route", undefined, 215), "close");
  pareil(m("Sur la route"), m("Sur la route", undefined, null), "close");
});

test("une autre version, une autre partie ou un autre morceau n'est pas proposé", () => {
  for (const autre of ["Sur la route (Live)", "Sur la route - Live au Phare", "Sur la route (Héron Remix)", "Sur la route (Acoustic)", "Sur la rive nord"]) pareil(m("Sur la route"), m(autre), null);
  pareil(m("Grande traversée, partie 1"), m("Grande traversée, partie 2"), null);
  pareil(m("Bleu"), m("Bleus"), null);
  pareil(m("Sur la route"), m("Sur la route", undefined, 260), null);
});

test("il faut un artiste en commun, invité ou artiste de l'album compris", () => {
  pareil(m("Sur la route"), m("Sur la route", "Héron"), null);
  pareil(m("Sur la route"), m("Sur la route", "Les Nuits Pastel feat. Héron"), "sure");
  pareil(m("Sur la route"), m("Sur la route", "Héron & Les Nuits Pastel", 200, "Compilation"), "sure");
  pareil(m("Sur la route", null), m("Sur la route", null), null);
});
