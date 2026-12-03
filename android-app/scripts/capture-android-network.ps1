param(
    [string]$DeviceSerial,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot "../build/network-diagnostics"),
    [string]$AdbPath = "adb"
)

$ErrorActionPreference = "Stop"
$adbCommand = (Get-Command $AdbPath -ErrorAction Stop).Source
[string[]]$deviceArguments = if ($DeviceSerial) { @("-s", $DeviceSerial) } else { @("-d") }
$packageName = "br.com.vendamais.mobile"

function Invoke-AdbChecked([string[]]$Command) {
    $result = & $adbCommand @deviceArguments @Command
    if ($LASTEXITCODE -ne 0) {
        throw "ADB falhou (codigo $LASTEXITCODE): $($Command -join ' '). Verifique conexao USB, autorizacao e se o app esta aberto."
    }
    return $result
}

# Nao instala, reinicia, limpa logs, troca rede ou envia qualquer cadastro.
$state = Invoke-AdbChecked @("get-state")
if (($state -join "").Trim() -ne "device") {
    throw "O aparelho precisa estar conectado e autorizado no ADB. Estado: $state"
}
$processIdText = (Invoke-AdbChecked @("shell", "pidof", $packageName) | Out-String).Trim()
if ($processIdText -notmatch '^\d+$') {
    throw "Nao foi encontrado um unico processo do app. Abra o VendaMais e mantenha-o aberto durante a coleta."
}

$captureName = "$(Get-Date -Format 'yyyyMMdd-HHmmss')-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
$captureDirectory = Join-Path ([IO.Path]::GetFullPath($OutputDirectory)) $captureName
New-Item -ItemType Directory -Path $captureDirectory -ErrorAction Stop | Out-Null

$metadata = @("captured_at=$([DateTimeOffset]::Now.ToString('o'))", "package=$packageName", "pid=$processIdText")
foreach ($property in @("ro.product.manufacturer", "ro.product.model", "ro.build.version.release", "ro.build.version.sdk")) {
    $value = Invoke-AdbChecked @("shell", "getprop", $property)
    $metadata += "$property=$($value -join '')"
}
$packageDump = Invoke-AdbChecked @("shell", "dumpsys", "package", $packageName)
$metadata += $packageDump | Select-String -Pattern 'versionCode=|versionName=|android.permission.ACCESS_NETWORK_STATE' | ForEach-Object { $_.Line.Trim() }
$metadata | Set-Content -LiteralPath (Join-Path $captureDirectory "device.txt") -Encoding UTF8

# Apenas o processo do app e suas tags de diagnostico; sem dumps globais do aparelho.
$logLines = @(Invoke-AdbChecked @(
    "logcat", "-d", "-v", "threadtime", "--pid=$processIdText",
    "VendaMaisNetwork:W", "VendaMaisApp:I", "CadastroWorkflowRepository:W", "CadastroDraftTrace:W", "*:S"
))
$logLines | Set-Content -LiteralPath (Join-Path $captureDirectory "network.log") -Encoding UTF8
if (-not ($logLines | Select-String -Pattern 'UnknownHostException|DnsResolutionException|SupabaseTransportException|SocketTimeout|Unable to resolve host')) {
    throw "Coleta salva em $captureDirectory, mas sem erro de transporte no buffer. Reproduza o aviso e execute novamente imediatamente, sem fechar o app."
}
Write-Host "Diagnostico salvo em: $captureDirectory"
Write-Host "A coleta inclui somente logs locais; nao foi enviada a nenhum servidor."
