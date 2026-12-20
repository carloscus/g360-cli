# sync-rules.ps1 - Sincroniza la fuente canonica ~/.agents/AGENTS.md
# con las copias de Cline. Idempotente: crea los destinos si no existen
# y solo escribe cuando el hash difiere.

# Uso: pwsh -File $env:USERPROFILE\.agents\sync-rules.ps1

$ErrorActionPreference = "Stop"

$src = Join-Path $env:USERPROFILE ".agents\AGENTS.md"
$dests = @(
  (Join-Path $env:USERPROFILE ".cline\rules\10-autonomia.md"),
  (Join-Path $env:USERPROFILE "Documents\Cline\Rules\10-autonomia.md")
)

if (-not (Test-Path $src)) { throw "Fuente no encontrada: $src" }

$srcHash = (Get-FileHash $src -Algorithm SHA256).Hash

foreach ($dst in $dests) {
  $dir = Split-Path $dst
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  if ((Test-Path $dst) -and ((Get-FileHash $dst -Algorithm SHA256).Hash -eq $srcHash)) {
    Write-Host "[sync] igual: $dst"
  } else {
    Copy-Item $src $dst -Force
    Write-Host "[sync] actualizado: $dst"
  }
}

Write-Host "[sync] OK: copias sincronizadas con $src"
