// macOS : prépare la bibliothèque de mpv embarquée dans Maku (src-tauri/mpv-mac/libmpv.dylib), pour que le film
// se lise dans la fenêtre de Maku sans rien installer d'autre (voir src-tauri/src/libmpv_mac.rs).
//
// mpv ne publie pas sa bibliothèque pour macOS. Elle vient de MPVKit (https://github.com/mpvkit/MPVKit), dans sa
// variante LGPL : des archives statiques (mpv, FFmpeg et leurs dépendances), en versions épinglées, vérifiées par
// leur empreinte SHA-256 (celles du Package.swift de MPVKit). Elles sont liées ici en une seule bibliothèque
// dynamique, pour Apple Silicon et Intel, qui ne dépend que de macOS et n'expose que l'API de mpv.
//
// Ne fait rien ailleurs que sous macOS. MAKU_MPVKIT_CACHE : dossier où garder les archives téléchargées.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Change avec la liste ci-dessous : une bibliothèque déjà construite pour une autre version est refaite.
const VERSION = "mpvkit-1.1.0-n9.0.2";
const BASE = "https://github.com/mpvkit/";
// [nom, adresse sous BASE, SHA-256]. Libmpv en dernier : elle est liée en entier, les autres à la demande.
const PACKAGES = [
  ["Libcrypto", "openssl-build/releases/download/3.3.5/Libcrypto.xcframework.zip", "593283be2a90f7fd66f6e6ed331b2f099cf403e0926fe3b4ac09a7062b793965"],
  ["Libssl", "openssl-build/releases/download/3.3.5/Libssl.xcframework.zip", "ff5ffd43d015d7285fd37e4a3145b25cbd8d2842740bd629a711c299a20e226a"],
  ["gmp", "gnutls-build/releases/download/3.8.11/gmp.xcframework.zip", "ad33c7a08f4cdcb9924c8f0e6d9a054dad33d7794b97667bf8b6fb2b236ae585"],
  ["nettle", "gnutls-build/releases/download/3.8.11/nettle.xcframework.zip", "0fdf3ebf8bd7b8bc8eee837cf27261cb4c52ae520b6576a2f468656aa1691e02"],
  ["hogweed", "gnutls-build/releases/download/3.8.11/hogweed.xcframework.zip", "25727c9fa67287fa0a4f4722f88bb8be669b23cd7e837e2d00870eb8a25d3f27"],
  ["gnutls", "gnutls-build/releases/download/3.8.11/gnutls.xcframework.zip", "3dbec5809339189bf9679e218c6cff387ebf8fb72745927835afc2678f5c9f4d"],
  ["Libunibreak", "libass-build/releases/download/0.17.5/Libunibreak.xcframework.zip", "940d9833cf4477d0a260d9f2b4066125bc0ff7bbc111ac3c90e774765b77a559"],
  ["Libfreetype", "libass-build/releases/download/0.17.5/Libfreetype.xcframework.zip", "496ca62488530e14b1e4624d20ee2b237c0bd675cd70c19da578a5768302d02d"],
  ["Libfribidi", "libass-build/releases/download/0.17.5/Libfribidi.xcframework.zip", "bc15e097b892f2f90424e4a27ba287070cc2f98a74a4da10e6d2481d15cf5ff9"],
  ["Libharfbuzz", "libass-build/releases/download/0.17.5/Libharfbuzz.xcframework.zip", "aa8e0b9ca0387dac74e3e93c86e34d11982bb013b28022d0e6966a8427a35b2e"],
  ["Libass", "libass-build/releases/download/0.17.5/Libass.xcframework.zip", "3f4c576d2818ceb4544aa2a20e1f55846511c5e706fd19adc3ea9fd842270498"],
  ["Libbluray", "libbluray-build/releases/download/1.4.0/Libbluray.xcframework.zip", "bc037d34e2b0b5ab7f202fb371f5fb298136cc66fdf406c2172185d06f53f18d"],
  ["Libuavs3d", "libuavs3d-build/releases/download/1.2.1-fix/Libuavs3d.xcframework.zip", "bd5256081486d16c51c868d755bf70266c424b54c895269580de44ec6707f789"],
  ["Libdovi", "libdovi-build/releases/download/3.3.2/Libdovi.xcframework.zip", "e693e239808350868e79c5448ef9f02e2716bc822dd8632a41a368a1eae5ca7d"],
  ["MoltenVK", "moltenvk-build/releases/download/1.4.2/MoltenVK.xcframework.zip", "aee189c54ad7c62bf734a3dc51eb4cfad5685d1d63b0ec519ecd1b437c332418"],
  ["Libshaderc_combined", "libshaderc-build/releases/download/2025.5.0/Libshaderc_combined.xcframework.zip", "758047b615708575b580eb960a2d083f760a29dc462d6eaa360416c946ce433b"],
  ["lcms2", "lcms2-build/releases/download/2.17.0/lcms2.xcframework.zip", "dc0dce0606f6ab6841a8ec5a6bd4448e2f3ef00661a050460f806c9393dc6982"],
  ["Libplacebo", "libplacebo-build/releases/download/7.360.1/Libplacebo.xcframework.zip", "2fa3d54cb81f302d6f11c7b2f509af30944381c3b11ee9d35096eb4637a6e2dd"],
  ["Libdav1d", "libdav1d-build/releases/download/1.5.3/Libdav1d.xcframework.zip", "d1a32ae6a1f0193e9f05c44c9176844af7f6d2a58cb33843f6f1b8dfd9224083"],
  ["Libavcodec", "MPVKit/releases/download/1.1.0-n9.0.2/Libavcodec.xcframework.zip", "d516e904490c711c2875dd238d7d8d9f4f46e335829cb8ee7e0e1623e952e372"],
  ["Libavdevice", "MPVKit/releases/download/1.1.0-n9.0.2/Libavdevice.xcframework.zip", "f29bde9d8f788337996f8b2759645a6e22e9056e4bc1e3494458193405f50a5d"],
  ["Libavformat", "MPVKit/releases/download/1.1.0-n9.0.2/Libavformat.xcframework.zip", "0a840424d7a2d971687d6e96d995e21420cce1b27dae74687ff4f5f31dc36e73"],
  ["Libavfilter", "MPVKit/releases/download/1.1.0-n9.0.2/Libavfilter.xcframework.zip", "e764dc3b3d36abb26d6d0ae2f0c6a1de0b80a453f3ca4bf2bb6596c0f6464b19"],
  ["Libavutil", "MPVKit/releases/download/1.1.0-n9.0.2/Libavutil.xcframework.zip", "0ca518d2a3eab22763310d8bcdc977494ddb3daf3dc3b73a2ed84c5eefc13f75"],
  ["Libswresample", "MPVKit/releases/download/1.1.0-n9.0.2/Libswresample.xcframework.zip", "49edabb3c2e7fb97e6458f2e6a2fea66ab567b55258141e598fecfcd29cd9eeb"],
  ["Libswscale", "MPVKit/releases/download/1.1.0-n9.0.2/Libswscale.xcframework.zip", "5aebc8107219d518d8e89f0af97365ff9758f91b3096a7d5c1a16e092745de39"],
  ["Libuchardet", "libuchardet-build/releases/download/0.0.8/Libuchardet.xcframework.zip", "ea4f548a230a755e059144657cc9e2ff563c1cdeae03974c38f8b6e1a40303fb"],
  ["Libluajit", "libluajit-build/releases/download/2.1.0-fix/Libluajit.xcframework.zip", "3a171ef1627fb88260893dc452f989bd93dd8510814771ba3aff7753470d3f3e"],
  ["Libmpv", "MPVKit/releases/download/1.1.0-n9.0.2/Libmpv.xcframework.zip", "1d8651bebfe467bd5408751647de692cdacb1d19ba825e11785d770bc88c3225"],
];
// Ce que les archives attendent de macOS (repris du Package.swift de MPVKit, complété pour mpv lui-même).
const FRAMEWORKS = ["AVFoundation", "CoreAudio", "AudioToolbox", "AudioUnit", "CoreVideo", "CoreFoundation", "CoreMedia", "Metal", "VideoToolbox", "Cocoa", "IOKit", "QuartzCore", "IOSurface", "Security", "CoreText", "CoreGraphics", "OpenGL", "MediaPlayer", "Carbon", "SystemConfiguration", "CoreImage"];
const SYSTEM_LIBS = ["bz2", "iconv", "expat", "resolv", "xml2", "z", "c++"];
const ARCHS = ["arm64", "x86_64"];
// Version de macOS la plus ancienne acceptée par les archives.
const MIN_MACOS = "12.0";

if (process.platform !== "darwin") process.exit(0);

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "src-tauri", "mpv-mac");
const dylib = join(out, "libmpv.dylib");
const stamp = join(out, "VERSION");

if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === VERSION && existsSync(dylib)) process.exit(0);

const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20 });

// GitHub renvoie parfois une erreur passagère (504) sur ses téléchargements : jusqu'à 10 essais, espacés de 20 s.
async function download(link) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(link).catch((e) => ({ ok: false, status: String(e) }));
    if (r.ok || attempt >= 10) return r;
    console.warn(`libmpv : essai ${attempt} échoué (${r.status}), nouvel essai dans 20 s`);
    await new Promise((done) => setTimeout(done, 20000));
  }
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

const work = mkdtempSync(join(tmpdir(), "maku-libmpv-"));
const cache = process.env.MAKU_MPVKIT_CACHE || join(work, "zips");
mkdirSync(cache, { recursive: true });
try {
  console.log(`libmpv (${VERSION}) : ${PACKAGES.length} archives…`);
  const archives = [];
  for (const [name, path, sum] of PACKAGES) {
    const zip = join(cache, `${name}.zip`);
    if (!existsSync(zip) || sha256(readFileSync(zip)) !== sum) {
      const r = await download(BASE + path);
      if (!r.ok) throw new Error(`téléchargement de ${name} impossible (${r.status})`);
      const data = Buffer.from(await r.arrayBuffer());
      if (sha256(data) !== sum) throw new Error(`empreinte inattendue pour ${name} : archive refusée`);
      writeFileSync(zip, data);
    }
    const dir = join(work, "xc", name);
    mkdirSync(dir, { recursive: true });
    run("/usr/bin/unzip", ["-q", "-o", zip, "-d", dir]);
    archives.push([name, staticLibrary(join(dir, `${name}.xcframework`), name)]);
  }

  const mpv = archives.find(([name]) => name === "Libmpv")[1];
  const others = archives.filter(([name]) => name !== "Libmpv").map(([, file]) => file);
  const sdk = run("/usr/bin/xcrun", ["--show-sdk-path"]).trim();
  const toolchain = dirname(dirname(run("/usr/bin/xcrun", ["-f", "clang"]).trim()));
  const slices = [];
  for (const arch of ARCHS) {
    // Seules les fonctions de l'API de mpv sortent de la bibliothèque : le reste (FFmpeg, OpenSSL…) ne peut pas se
    // mêler aux bibliothèques de Maku.
    const symbols = run("/usr/bin/nm", ["-arch", arch, "-gU", mpv]).split("\n").map((line) => line.trim().split(/\s+/)[2]).filter((s) => s?.startsWith("_mpv_"));
    const exported = [...new Set(symbols)].sort();
    if (exported.length < 20 || !exported.includes("_mpv_create")) throw new Error(`API de mpv introuvable dans l'archive (${arch})`);
    const list = join(work, `exports-${arch}.txt`);
    writeFileSync(list, exported.join("\n") + "\n");
    const slice = join(work, `libmpv-${arch}.dylib`);
    run("/usr/bin/xcrun", [
      "clang", "-arch", arch, "-dynamiclib", `-mmacosx-version-min=${MIN_MACOS}`, "-isysroot", sdk,
      "-o", slice, "-install_name", "@rpath/libmpv.dylib",
      `-Wl,-force_load,${mpv}`, ...others,
      ...FRAMEWORKS.flatMap((f) => ["-framework", f]), ...SYSTEM_LIBS.map((l) => `-l${l}`),
      `-Wl,-exported_symbols_list,${list}`, "-Wl,-dead_strip", "-Wl,-w",
      `-L${join(toolchain, "lib", "swift", "macosx")}`, "-L/usr/lib/swift",
    ]);
    slices.push(slice);
  }
  mkdirSync(out, { recursive: true });
  run("/usr/bin/lipo", ["-create", ...slices, "-output", dylib]);
  writeFileSync(stamp, VERSION + "\n");
  console.log(`libmpv : prête (${Math.round(statSync(dylib).size / 1e6)} Mo, ${ARCHS.join(" et ")}).`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

// L'archive statique pour macOS d'un .xcframework : dans un .framework (MPVKit) ou un .a (MoltenVK).
function staticLibrary(xcframework, name) {
  const slice = readdirSync(xcframework).find((d) => d.startsWith("macos-"));
  if (!slice) throw new Error(`${name} : pas de version macOS`);
  const dir = join(xcframework, slice);
  const candidates = [join(dir, `${name}.framework`, "Versions", "A", name), join(dir, `${name}.framework`, name), ...readdirSync(dir).filter((f) => f.endsWith(".a")).map((f) => join(dir, f))];
  const file = candidates.find((f) => existsSync(f));
  if (!file) throw new Error(`${name} : archive statique introuvable`);
  return file;
}
