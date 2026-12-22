# =====================================================================================================
#  Maku : versions Android pour les magasins d'applications (Google Play, Amazon Appstore / Fire TV)
# =====================================================================================================
#
#  Google Play (par défaut) : un .aab (Android App Bundle)
#     powershell -ExecutionPolicy Bypass -File scripts/build-play.ps1
#
#  Amazon Appstore / Fire TV : un .apk universel (ARM 64 et 32 bits), qu'Amazon accepte directement
#     powershell -ExecutionPolicy Bypass -File scripts/build-play.ps1 -Apk
#
#  Les deux sont signés avec la clé d'importation (celle de l'APK, voir
#  src-tauri/gen/android/keystore.properties). Google comme Amazon re-signent ensuite l'app eux-mêmes.
#
#  Les magasins interdisent qu'une app se mette à jour en dehors d'eux : ces versions sont construites
#  avec MAKU_PLAY (la mise à jour intégrée se tait, voir from_store() dans src-tauri/src/update.rs) et
#  sans la permission REQUEST_INSTALL_PACKAGES, retirée du manifeste le temps de la construction.
#  L'APK publié sur GitHub garde les deux.
# =====================================================================================================

param(
  # -Apk : produit un .apk pour l'Amazon Appstore au lieu du .aab de Google Play.
  [switch]$Apk
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

# -----------------------------------------------------------------------------------------------------
#  0. Outils Android : SDK, NDK et Java trouvés tout seuls quand le terminal ne les définit pas
# -----------------------------------------------------------------------------------------------------
# SDK : emplacement par défaut d'Android Studio sous Windows. Installé depuis une application empaquetée
# (l'application Claude, par exemple), il a pu atterrir dans son dossier virtualisé
# (%LOCALAPPDATA%\Packages\<application>\LocalCache\Local\Android\Sdk) : le dossier habituel existe alors,
# mais vide pour un terminal ordinaire. On garde le premier SDK qui contient vraiment un NDK.
function Test-Sdk([string]$path) {
  $path -and (Test-Path (Join-Path $path "ndk")) -and
    @(Get-ChildItem (Join-Path $path "ndk") -Directory -ErrorAction SilentlyContinue).Count -gt 0
}
if (-not (Test-Sdk $env:ANDROID_HOME)) {
  $candidates = @(Join-Path $env:LOCALAPPDATA "Android\Sdk") +
    @(Get-ChildItem (Join-Path $env:LOCALAPPDATA "Packages") -Directory -ErrorAction SilentlyContinue |
      ForEach-Object { Join-Path $_.FullName "LocalCache\Local\Android\Sdk" })
  $sdk = $candidates | Where-Object { Test-Sdk $_ } | Select-Object -First 1
  if (-not $sdk) { throw "SDK Android (avec son NDK) introuvable : installe-le avec Android Studio" }
  $env:ANDROID_HOME = $sdk
}
# NDK : la version installée la plus récente.
if (-not $env:NDK_HOME -or -not (Test-Path $env:NDK_HOME)) {
  $ndk = Get-ChildItem (Join-Path $env:ANDROID_HOME "ndk") -Directory -ErrorAction SilentlyContinue |
    Sort-Object { [version]$_.Name } | Select-Object -Last 1
  $env:NDK_HOME = $ndk.FullName
}
# Java : celui fourni avec Android Studio, si aucun n'est défini.
if (-not $env:JAVA_HOME -or -not (Test-Path $env:JAVA_HOME)) {
  $jbr = @(
    "$env:ProgramFiles\Android\Android Studio\jbr",
    "$env:LOCALAPPDATA\Programs\Android Studio\jbr"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($jbr) { $env:JAVA_HOME = $jbr }
}
Write-Host "SDK Android : $env:ANDROID_HOME"
Write-Host "NDK Android : $env:NDK_HOME"
if ($env:JAVA_HOME) { Write-Host "Java        : $env:JAVA_HOME" }

# -----------------------------------------------------------------------------------------------------
#  1. Lecture du manifeste et de la version
# -----------------------------------------------------------------------------------------------------
$manifest = "src-tauri/gen/android/app/src/main/AndroidManifest.xml"
# Lu et réécrit en UTF-8 tel quel (Windows PowerShell lirait sinon le fichier dans le codage du système).
$utf8 = New-Object System.Text.UTF8Encoding $false
$original = [IO.File]::ReadAllText((Resolve-Path $manifest), $utf8)
$version = (Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version

# Format demandé : paramètre passé à « tauri android build », dossier de sortie de Gradle,
# extension cherchée et nom du fichier final.
if ($Apk) {
  $format    = "--apk"
  $outputDir = "src-tauri/gen/android/app/build/outputs/apk"
  $filter    = "*.apk"
  $out       = "src-tauri/target/Maku_${version}_amazon.apk"
  $label     = "Amazon Appstore (Fire TV)"
} else {
  $format    = "--aab"
  $outputDir = "src-tauri/gen/android/app/build/outputs/bundle"
  $filter    = "*.aab"
  $out       = "src-tauri/target/Maku_${version}_play.aab"
  $label     = "Google Play"
}

# -----------------------------------------------------------------------------------------------------
#  2. Construction « magasin » : manifeste sans REQUEST_INSTALL_PACKAGES, MAKU_PLAY activé
# -----------------------------------------------------------------------------------------------------
try {
  # Retire la ligne de permission et le commentaire qui la précède.
  $store = [regex]::Replace($original, '\s*<!--[^\r\n]*-->\s*<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />', '')
  if ($store -eq $original) { throw "Permission REQUEST_INSTALL_PACKAGES introuvable dans le manifeste" }
  [IO.File]::WriteAllText((Resolve-Path $manifest), $store, $utf8)

  # Lu à la compilation par option_env!("MAKU_PLAY") : la mise à jour intégrée est coupée.
  $env:MAKU_PLAY = "1"

  # Supprime les anciens paquets pour ne pas reprendre par erreur une version précédente.
  if (Test-Path $outputDir) {
    Get-ChildItem $outputDir -Recurse -Filter $filter | Remove-Item -Force
  }

  npx tauri android build $format --target aarch64 --target armv7
  if ($LASTEXITCODE) { throw "La construction a échoué ($LASTEXITCODE)" }
}
finally {
  # -----------------------------------------------------------------------------------------------------
  #  3. Remise en état : manifeste de l'APK GitHub, variable d'environnement retirée
  # -----------------------------------------------------------------------------------------------------
  [IO.File]::WriteAllText((Resolve-Path $manifest), $original, $utf8)
  Remove-Item Env:MAKU_PLAY -ErrorAction SilentlyContinue
}

# -----------------------------------------------------------------------------------------------------
#  4. Copie du paquet produit dans src-tauri/target, sous un nom explicite
# -----------------------------------------------------------------------------------------------------
# Pour l'APK, on prend la version « release » (universelle si plusieurs cibles), jamais une version debug.
$built = Get-ChildItem $outputDir -Recurse -Filter $filter |
  Where-Object { $_.FullName -notmatch "debug" } |
  Sort-Object LastWriteTime | Select-Object -Last 1
if (-not $built) { throw "Aucun paquet $filter produit" }

# Un APK non signé ne serait pas accepté : vérifie que keystore.properties a bien été pris en compte.
if ($Apk -and $built.Name -match "unsigned") {
  throw "APK non signé ($($built.Name)) : vérifie src-tauri/gen/android/keystore.properties"
}

Copy-Item $built.FullName $out -Force
Write-Host "Paquet $label : $out"
