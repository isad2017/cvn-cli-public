param([Parameter(Mandatory = $true)][string]$RepoRoot)

$ErrorActionPreference = "Stop"
$hostName = "es.fecyt.cvn_cli"
$extensionId = "jckgglcpmcimpejcehjcookalildoeag"
$installDir = Join-Path $env:LOCALAPPDATA "cvn-cli\NativeMessagingHost"
New-Item -ItemType Directory -Force -Path $installDir | Out-Null

$nodePath = (Get-Command node.exe).Source
$hostScript = Join-Path $RepoRoot "native-host\cvn-cli-native-host.js"
$configPath = Join-Path $installDir "host-config.txt"
[System.IO.File]::WriteAllLines($configPath, @($nodePath, $hostScript))

$launcherSource = Get-Content -Raw (Join-Path $RepoRoot "native-host\windows-launcher.cs")
$launcherPath = Join-Path $installDir "cvn-cli-native-host.exe"
if (Test-Path $launcherPath) { Remove-Item $launcherPath }
Add-Type -TypeDefinition $launcherSource -OutputAssembly $launcherPath -OutputType ConsoleApplication

$manifestPath = Join-Path $installDir "$hostName.json"
$manifest = @{
  name = $hostName
  description = "CVN CLI authentication bridge"
  path = $launcherPath
  type = "stdio"
  allowed_origins = @("chrome-extension://$extensionId/")
} | ConvertTo-Json -Depth 3
[System.IO.File]::WriteAllText($manifestPath, $manifest)

$registryPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
New-Item -Force -Path $registryPath | Out-Null
Set-Item -Path $registryPath -Value $manifestPath
Write-Host "Installed native messaging host: $manifestPath"
Write-Host "Load the unpacked extension from: $(Join-Path $RepoRoot 'chrome-extension')"
