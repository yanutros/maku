// Icône et bannière de l'Apple TV : rend docs/tv-icon.html dans apple-tv/App/Assets.xcassets, avec le navigateur des
// tests (Playwright). À relancer après un changement du dessin : node scripts/tv-icons.mjs
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const page = pathToFileURL(join(root, "docs/tv-icon.html")).href;
const assets = join(root, "apple-tv/App/Assets.xcassets");
const brand = join(assets, "Icone.brandassets");
const info = { author: "xcode", version: 1 };

const browser = await chromium.launch();

async function draw(layer, width, height, scale, file) {
  const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await tab.goto(`${page}?layer=${layer}`);
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: file, omitBackground: layer === "front" });
  await tab.close();
}

function json(folder, content) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "Contents.json"), `${JSON.stringify({ ...content, info }, null, 2)}\n`);
}

/** Une image et ses densités. */
async function imageset(folder, layer, [width, height], scales) {
  json(folder, { images: scales.map((s) => ({ filename: `${layer}@${s}x.png`, idiom: "tv", scale: `${s}x` })) });
  for (const s of scales) await draw(layer, width, height, s, join(folder, `${layer}@${s}x.png`));
}

/** Une icône en deux calques, le premier devant. */
async function stack(name, size, scales) {
  const folder = join(brand, `${name}.imagestack`);
  const layers = { Soleil: "front", Fond: "back" };
  json(folder, { layers: Object.keys(layers).map((l) => ({ filename: `${l}.imagestacklayer` })) });
  for (const [title, layer] of Object.entries(layers)) {
    const place = join(folder, `${title}.imagestacklayer`);
    json(place, {});
    await imageset(join(place, "Content.imageset"), layer, size, scales);
  }
}

rmSync(brand, { recursive: true, force: true });
json(assets, {});
await stack("Accueil", [400, 240], [1, 2]);
await stack("Boutique", [1280, 768], [1]);
await imageset(join(brand, "Banniere.imageset"), "shelf", [1920, 720], [1, 2]);
await imageset(join(brand, "Banniere large.imageset"), "shelf", [2320, 720], [1, 2]);
json(brand, {
  assets: [
    { filename: "Boutique.imagestack", idiom: "tv", role: "primary-app-icon", size: "1280x768" },
    { filename: "Accueil.imagestack", idiom: "tv", role: "primary-app-icon", size: "400x240" },
    { filename: "Banniere large.imageset", idiom: "tv", role: "top-shelf-image-wide", size: "2320x720" },
    { filename: "Banniere.imageset", idiom: "tv", role: "top-shelf-image", size: "1920x720" },
  ],
});
await browser.close();
