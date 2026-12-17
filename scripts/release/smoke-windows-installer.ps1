# Installs Ratspeak's Windows setup on a clean runner, optionally over a
# Ratspeak 1.x install, checks what it leaves, and uninstalls it.
#   -Scenario fresh | msi | nsis   -Production <1.x installer for msi/nsis>
param(
  [Parameter(Mandatory = $true)][string]$Setup,
  [Parameter(Mandatory = $true)][ValidateSet("fresh", "msi", "nsis")][string]$Scenario,
  [string]$Production = "",
  [Parameter(Mandatory = $true)][string]$ExpectedVersion
)
$ErrorActionPreference = "Stop"
$UpgradeCode = "{A3360DE7-B884-5F05-91C9-B14A55D17949}"
$Folder = Join-Path $env:LOCALAPPDATA "Ratspeak"
$DataDir = Join-Path $env:APPDATA "org.ratspeak.desktop"
$Marker = Join-Path $DataDir "upgrade-marker"
$Run = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"

function Fail($message) { Write-Error $message; exit 1 }
function Wait-Run($file, $arguments) {
  $process = Start-Process -FilePath $file -ArgumentList $arguments -Wait -PassThru
  if ($process.ExitCode -ne 0) { Fail "$file $arguments exited $($process.ExitCode)" }
}
function Msi-Products {
  Add-Type -Namespace Ratspeak -Name Msi -MemberDefinition @'
[DllImport("msi.dll", CharSet = CharSet.Unicode)]
public static extern uint MsiEnumRelatedProducts(string upgradeCode, uint reserved, uint index, System.Text.StringBuilder productCode);
'@ -ErrorAction SilentlyContinue
  $found = @()
  for ($i = 0; ; $i++) {
    $code = New-Object System.Text.StringBuilder 39
    if ([Ratspeak.Msi]::MsiEnumRelatedProducts($UpgradeCode, 0, $i, $code) -ne 0) { break }
    $found += $code.ToString()
  }
  return $found
}

switch ($Scenario) {
  "msi" {
    Wait-Run "msiexec.exe" "/i `"$Production`" /qn /norestart"
    if ((Msi-Products).Count -eq 0) { Fail "the 1.x MSI did not register" }
  }
  "nsis" {
    Wait-Run $Production "/S"
    if (-not (Test-Path (Join-Path $Folder "ratspeak.exe"))) { Fail "the 1.x setup did not install" }
  }
}
# Data Ratspeak 1.x left must survive the upgrade and the uninstall: Ratspeak Core takes it over.
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Set-Content -Path $Marker -Value "kept"

Wait-Run $Setup "/S"

if ((Msi-Products).Count -ne 0) { Fail "the 1.x MSI install is still registered" }
$app = Join-Path $Folder "ratspeak.exe"
if (-not (Test-Path $app)) { Fail "missing $app" }
foreach ($file in @("ratspeak-core.exe", "ratspeakd.exe")) {
  if (Test-Path (Join-Path $Folder $file)) { Fail "Ratspeak's setup installed ${file}: Ratspeak Core is its own download" }
}
$uninstall = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Ratspeak" -ErrorAction SilentlyContinue
if (-not $uninstall -or $uninstall.DisplayVersion -ne $ExpectedVersion) {
  Fail "Ratspeak's uninstall entry is not version $ExpectedVersion"
}
if (-not (Test-Path $Marker)) { Fail "the upgrade lost the profile" }

# Start at login's Run value; the uninstaller removes it.
New-ItemProperty -Path $Run -Name "Ratspeak" -Value "`"$app`" --background" -Force | Out-Null
# _?= runs the uninstaller in place, so Wait covers the whole uninstall.
Wait-Run (Join-Path $Folder "uninstall.exe") "/S _?=$Folder"
if (Test-Path $app) { Fail "uninstall left $app" }
if ((Get-ItemProperty -Path $Run -Name "Ratspeak" -ErrorAction SilentlyContinue)) { Fail "uninstall left the Run value" }
if (-not (Test-Path $Marker)) { Fail "the uninstaller deleted the profile" }
Remove-Item -Recurse -Force $DataDir
Write-Output "Ratspeak setup $($Scenario): installed, checked and uninstalled"
