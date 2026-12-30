param([string]$Destination = "E:\project\app-organizer", [switch]$BuildDebug)
$ErrorActionPreference = "Stop"
$Source = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (Test-Path $Destination) { throw "대상 폴더가 이미 있습니다. 다른 경로를 지정하세요. $Destination" }
New-Item -ItemType Directory -Path $Destination -Force | Out-Null
Get-ChildItem -Force $Source | Where-Object { $_.Name -notin @(".git","node_modules","dist",".gradle") } | Copy-Item -Destination $Destination -Recurse -Force
Push-Location $Destination
try {
  & git init -b feature/android-mvp
  if ($LASTEXITCODE -ne 0) { throw "git init 실패" }
  & npm.cmd ci
  if ($LASTEXITCODE -ne 0) { throw "npm ci 실패" }
  & npm.cmd run android:setup
  if ($LASTEXITCODE -ne 0) { throw "Android 설정 실패" }
  if ($BuildDebug) { & npm.cmd run build:internal } else { & npm.cmd run build }
  if ($LASTEXITCODE -ne 0) { throw "웹 빌드 실패" }
  & npm.cmd run android:sync
  if ($LASTEXITCODE -ne 0) { throw "동기화 실패" }
  if ($BuildDebug) {
    Push-Location android
    try { & .\gradlew.bat :app:assembleDebug; if ($LASTEXITCODE -ne 0) { throw "Android 빌드 실패" } }
    finally { Pop-Location }
  }
  Write-Host "프로젝트 준비 완료 $Destination"
} finally { Pop-Location }
