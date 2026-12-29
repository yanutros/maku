#!/bin/bash
# Construit le cœur Rust pour l'Apple TV : lancé par Xcode avant chaque compilation (voir project.yml), ou à la main :
#   PLATFORM_NAME=appletvsimulator ARCHS=x86_64 ./build-core.sh
# Résultat : build/lib/<plateforme>/libmaku_tv_core.a
#
# Rust stable suffit. Seul le simulateur d'un Mac Intel n'a pas de bibliothèque standard toute prête : elle est alors
# compilée ici (`rustup component add rust-src`), ce que RUSTC_BOOTSTRAP permet sans installer Rust nightly.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
export TVOS_DEPLOYMENT_TARGET="${TVOS_DEPLOYMENT_TARGET:-17.4}"
export CARGO_TARGET_DIR="$PWD/build/core"
platform="${PLATFORM_NAME:-appletvos}"
# Réglages d'Xcode pour la cible tvOS : les scripts de construction Rust, eux, tournent sur le Mac.
unset SDKROOT IPHONEOS_DEPLOYMENT_TARGET MACOSX_DEPLOYMENT_TARGET LIBRARY_PATH CPATH

libs=()
for arch in ${ARCHS:-arm64}; do
  options=()
  case "$platform-$arch" in
    appletvos-arm64) target=aarch64-apple-tvos ;;
    appletvsimulator-arm64) target=aarch64-apple-tvos-sim ;;
    appletvsimulator-x86_64)
      target=x86_64-apple-tvos
      options=(-Z build-std=std,panic_unwind)
      export RUSTC_BOOTSTRAP=1
      ;;
    *) echo "error: $platform-$arch n'est pas une Apple TV" >&2; exit 1 ;;
  esac
  cargo build --release --locked --lib --manifest-path core/Cargo.toml --target "$target" ${options[@]+"${options[@]}"}
  unset RUSTC_BOOTSTRAP
  libs+=("build/core/$target/release/libmaku_tv_core.a")
done
mkdir -p "build/lib/$platform"
lipo -create "${libs[@]}" -output "build/lib/$platform/libmaku_tv_core.a"
