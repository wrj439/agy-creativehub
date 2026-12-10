param(
  [string]$VenvPath = (Join-Path $HOME '.art-studio\venv'),
  [string]$PythonExe = 'python'
)

$ErrorActionPreference = 'Stop'
$PluginRoot = Split-Path -Parent $PSScriptRoot
$DataRoot = if ($env:AGY_ART_STUDIO_DATA) { $env:AGY_ART_STUDIO_DATA } else { Join-Path $HOME '.art-studio' }
$OutRoot = if ($env:AGY_ART_STUDIO_OUTPUT_DIR) { $env:AGY_ART_STUDIO_OUTPUT_DIR } else { Join-Path $HOME 'Pictures\art-studio' }

Write-Host "[agy-creativehub] Plugin root: $PluginRoot"
Write-Host "[agy-creativehub] Data root  : $DataRoot"
Write-Host "[agy-creativehub] Output root: $OutRoot"

foreach ($d in @($DataRoot, $OutRoot, (Join-Path $OutRoot 'drawai'), (Join-Path $OutRoot 'pixel'), (Join-Path $OutRoot 'gemini'), (Join-Path $OutRoot 'comfyui'))) {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Warning 'Node.js (>=20) was not found on PATH. Install Node.js before launching MCP servers.'
} else {
  Write-Host "[ok] node: $(node -v)"
  foreach ($pkgDir in @($PluginRoot, (Join-Path $PluginRoot 'vendor\dsh-drawai'))) {
    if ((Test-Path (Join-Path $pkgDir 'package.json')) -and -not (Test-Path (Join-Path $pkgDir 'node_modules'))) {
      Write-Host "[setup] Installing Node dependencies in $pkgDir ..."
      Push-Location $pkgDir
      npm install --omit=dev
      Pop-Location
    }
  }
}

if (Get-Command $PythonExe -ErrorAction SilentlyContinue) {
  if (-not (Test-Path (Join-Path $VenvPath 'Scripts\python.exe'))) {
    Write-Host "[setup] Creating Python venv at $VenvPath ..."
    & $PythonExe -m venv $VenvPath
  }
  $VenvPy = Join-Path $VenvPath 'Scripts\python.exe'
  Write-Host '[setup] Installing pillow, numpy, and optional vtracer...'
  & $VenvPy -m pip install --upgrade pip
  & $VenvPy -m pip install pillow numpy
  try {
    & $VenvPy -m pip install vtracer
  } catch {
    Write-Warning 'vtracer wheel unavailable for this Python version (Python 3.12 recommended for vtracer). CPU vectorization remains optional.'
  }
} else {
  Write-Warning "Python executable '$PythonExe' not found. Install Python 3.12+ to use Pixel Art, GIF Factory, and VTracer."
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Warning 'ffmpeg not found on PATH. Install ffmpeg (e.g. winget install Gyan.FFmpeg) for DrawAI motion/audio export.'
} else {
  Write-Host "[ok] ffmpeg found."
}

Write-Host '[done] Portable setup finished.'
