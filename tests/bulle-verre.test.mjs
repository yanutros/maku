// Bulle de verre de la barre du téléphone : son trajet, calculé d'avance, est celui du ressort suivi image par image.
import assert from "node:assert/strict";
import { test } from "node:test";
import { advance, flight, TICK } from "../src/lib/glassMotion.ts";

const pose = (x) => ({ x, vx: 0, lift: 0 });

test("le trajet part de la bulle, dépasse un peu l'onglet, s'y pose et rentre", () => {
  const { path, lands } = flight(pose(40), 340);
  assert.deepEqual(path[0], pose(40));
  assert.deepEqual(path.at(-1), pose(340));
  const loin = Math.max(...path.map((m) => m.x));
  assert.ok(loin > 341 && loin < 350, `dépasse de ${loin - 340} px`);
  assert.ok(Math.max(...path.map((m) => m.lift)) > 0.6, "la bulle se soulève");
  // Pas de saut : ni entre deux points, ni au dernier.
  assert.ok(Math.max(...path.slice(1).map((m, i) => Math.abs(m.x - path[i].x))) < 25);
  // D'un bout à l'autre, sur un écran à 60 images par seconde : jamais plus d'un demi-bouton d'une image à la suivante.
  assert.ok(Math.max(...path.slice(2).map((m, i) => Math.abs(m.x - path[i].x))) < 34);
  assert.ok(lands * TICK < 0.33, `posée en ${lands * TICK} s`);
  assert.ok(Math.abs(path.at(-2).x - 340) < 0.5 && path.at(-2).lift < 0.05);
  // Elle rentre près de l'onglet, avant la fin du trajet.
  assert.ok(lands > 0 && lands < path.length - 1);
  assert.ok(path.slice(lands).every((m) => Math.abs(m.x - 340) <= 4));
  assert.ok(path.length * TICK < 1.2, "moins d'une seconde et des poussières");
});

test("repartir en plein vol garde la vitesse ; sur place, rien ne se soulève", () => {
  const vol = flight(pose(40), 340).path[10];
  assert.ok(vol.vx > 500);
  assert.deepEqual(flight(vol, 40).path[0], vol);
  assert.ok(flight(vol, 40).path[1].x > vol.x, "l'élan la porte encore");
  assert.equal(flight(pose(40), 40).lands, 0);
});

test("sous le doigt, la bulle reste soulevée ; une image en retard ne la fait pas s'emballer", () => {
  // Elle colle au doigt : plus vive que lâchée.
  const apres = (tenue) => { let b = pose(100); for (let i = 0; i < 18; i++) b = advance(b, 300, tenue, TICK); return b.x; };
  assert.ok(apres(true) > apres(false) + 20, `${apres(true)} contre ${apres(false)}`);
  // Quatre images manquées : la bulle est où elle aurait été.
  const tard = advance(pose(100), 300, true, 4 * TICK);
  let suivie = pose(100);
  for (let i = 0; i < 4; i++) suivie = advance(suivie, 300, true, TICK);
  assert.ok(Math.abs(tard.x - suivie.x) < 0.5, `${tard.x} au lieu de ${suivie.x}`);
  let m = pose(100);
  for (let i = 0; i < 60; i++) m = advance(m, 100, true, TICK);
  assert.ok(m.lift > 0.95);
  for (let i = 0; i < 40; i++) m = advance(m, 300, true, 0.032);
  assert.ok(Math.abs(m.x - 300) < 1);
});
