# Clean install only. Never give the installer an existing user's installation to upgrade.
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_OS -cne 'Windows' -or
    $env:RUNNER_ARCH -cne 'X64' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -ne 'stefanoromang/parachute' -or $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or
    ![IO.Path]::IsPathFullyQualified([string]$env:RUNNER_TEMP)) {
  throw 'This install check requires a manual dispatch on the official GitHub-hosted Windows x64 runner.'
}

function Invoke-Nsis([string]$File, [string]$Arguments) {
  $p = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru
  if (!$p.WaitForExit(120000)) { throw "$File timed out. Check for a Windows policy prompt; do not bypass it." }
  if ($p.ExitCode -ne 0) { throw "$File exited with code $($p.ExitCode)." }
}

$setup = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot '../dist') -File -Filter 'Parachute-*-win-x64-Setup.exe')
if ($setup.Count -ne 1) { throw "Expected one built x64 Setup.exe, found $($setup.Count)." }
$status = (Get-AuthenticodeSignature -LiteralPath $setup[0].FullName).Status
if ($status -ne 'NotSigned') { throw "Expected the unsigned Installers build; Authenticode status: $status." }

# electron-builder's NSIS registration for ai.collectiviq.parachute.
$guid = '8a1986fb-858e-57ed-b34c-89298578ae03'
$entry = "Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid"
foreach ($hive in 'HKCU', 'HKLM') {
  if ((Test-Path -LiteralPath "${hive}:\Software\$guid") -or (Test-Path -LiteralPath "${hive}:\$entry")) {
    throw 'Existing Parachute installation; refusing an upgrade.'
  }
}
# NSIS owns these shortcuts and caches a copy of Setup outside /D. Do not replace existing files.
foreach ($folder in 'DesktopDirectory', 'Programs') {
  if (Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath($folder)) 'Parachute.lnk')) {
    throw "A Parachute shortcut already exists in $folder."
  }
}
if (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'parachute-updater')) { throw 'Existing Parachute installer cache.' }
if (Get-Process -Name Parachute -ErrorAction SilentlyContinue) { throw 'Existing Parachute process; refusing to install.' }

$work = (New-Item -ItemType Directory -Path $env:RUNNER_TEMP -Name "parachute-install-$([guid]::NewGuid())").FullName
$install = Join-Path $work 'app'
function Assert-InstallTarget {
  if ((Get-ItemPropertyValue -LiteralPath "HKCU:\Software\$guid" -Name InstallLocation) -ne $install -or
      !(Test-Path -LiteralPath "HKCU:\$entry")) {
    throw 'The registered per-user installation is not the disposable directory.'
  }
  if (((Get-Item -LiteralPath $work).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ((Get-Item -LiteralPath $install).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      (Get-ChildItem -LiteralPath $install -Force -Recurse -Attributes ReparsePoint | Select-Object -First 1)) {
    throw 'Unexpected link in the disposable installation; leaving it to runner disposal.'
  }
}

# /S suppresses one-click Run after finish. NSIS requires /D= last and unquoted, even with spaces.
Invoke-Nsis $setup[0].FullName "/S /currentuser /D=$install"
Assert-InstallTarget
try {
  $result = & (Join-Path $install 'resources/rust/parachute.exe') check-state checkbox checked true
  if ($LASTEXITCODE -ne 0 -or $result -cne 'Matched') { throw 'Installed Rust companion failed its offline control check.' }
  & (Join-Path $PSScriptRoot 'test-windows-launch.ps1') -Root $install
} catch {
  Write-Warning "Installed launch failed: $($_.Exception.Message)" # Keep the reason even if uninstall also fails.
  throw
} finally {
  Assert-InstallTarget
  # NSIS _?= waits in place. Copy outside its target so the installed directory can disappear.
  $uninstaller = Join-Path $work 'uninstall.exe'
  [IO.File]::Copy((Join-Path $install 'Uninstall Parachute.exe'), $uninstaller)
  Invoke-Nsis $uninstaller "/S /currentuser _?=$install"
  if ((Test-Path -LiteralPath $install) -or (Test-Path -LiteralPath "HKCU:\$entry") -or
      (Test-Path -LiteralPath "HKCU:\Software\$guid")) { throw 'NSIS left the install directory or its registration behind.' }
  [IO.File]::Delete($uninstaller)
  [IO.Directory]::Delete($work) # Empty only; never recursively clear a failed install.
  Write-Host "NSIS removed $install and its current-user registration."
}
