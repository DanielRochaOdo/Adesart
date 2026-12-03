param(
    [string]$Repository = 'DanielRochaOdo/Adesart',

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$VersionName,

    [Parameter(Mandatory = $true)]
    [ValidateRange(1, 2147483647)]
    [int]$VersionCode,

    [string]$OutputDirectory = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-Command {
    param([Parameter(Mandatory = $true)][string]$Name)
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Comando '$Name' nao encontrado."
    }
}

Assert-Command git
Assert-Command gh

& gh auth status | Out-Host
if ($LASTEXITCODE -ne 0) {
    throw 'GitHub CLI nao autenticado. Execute: gh auth login'
}

$repoRoot = (& git rev-parse --show-toplevel).Trim()
if (-not $repoRoot) {
    throw 'Execute o comando dentro do repositorio Adesart.'
}

Push-Location $repoRoot
try {
    $branch = (& git branch --show-current).Trim()
    if (-not $branch) {
        throw 'Nao foi possivel identificar a branch atual.'
    }

    $head = (& git rev-parse HEAD).Trim()
    $remoteLine = (& git ls-remote origin "refs/heads/$branch").Trim()
    if (-not $remoteLine) {
        throw "A branch '$branch' ainda nao existe no origin."
    }

    $remoteHead = ($remoteLine -split '\s+')[0]
    if ($remoteHead -ne $head) {
        throw 'Seu HEAD local ainda nao esta no origin. Execute git push antes de publicar.'
    }

    $changes = @(& git status --porcelain)
    $unexpected = @(
        $changes | Where-Object {
            $_ -and ($_ -notmatch 'android-app[/\\]version\.properties$')
        }
    )
    if ($unexpected.Count -gt 0) {
        Write-Host 'Existem alteracoes locais que nao entrariam no GitHub Actions:' -ForegroundColor Yellow
        $unexpected | ForEach-Object { Write-Host "  $_" }
        throw 'Commit/push essas alteracoes antes da publicacao.'
    }

    $timestamp = Get-Date -Format 'yyyyMMddHHmmss'
    $tag = "ios-store-v$VersionName-b$VersionCode-$timestamp"

    Write-Host "Publicacao iOS $VersionName ($VersionCode)" -ForegroundColor Cyan
    Write-Host "Branch: $branch"
    Write-Host "Tag:    $tag"
    Write-Host "Destino: App Store Connect"

    & git tag -a $tag -m "Venda+ iOS Store $VersionName ($VersionCode)" $head
    if ($LASTEXITCODE -ne 0) {
        throw 'Falha ao criar a tag iOS Store.'
    }

    try {
        & git push origin $tag
        if ($LASTEXITCODE -ne 0) {
            throw 'Falha ao enviar a tag iOS Store.'
        }
    }
    catch {
        & git tag -d $tag | Out-Null
        throw
    }

    $runTitle = "iOS Store Release $tag"
    $runId = $null

    Write-Host 'Aguardando o GitHub Actions iniciar...' -ForegroundColor Cyan
    for ($attempt = 0; $attempt -lt 40 -and -not $runId; $attempt++) {
        Start-Sleep -Seconds 3
        $runsJson = & gh run list -R $Repository --workflow ios-store-release.yml --limit 30 --json databaseId,displayTitle,headSha
        if ($LASTEXITCODE -ne 0) { continue }

        $runs = $runsJson | ConvertFrom-Json
        $match = $runs |
            Where-Object { $_.displayTitle -eq $runTitle -and $_.headSha -eq $head } |
            Select-Object -First 1

        if ($match) {
            $runId = [string]$match.databaseId
        }
    }

    if (-not $runId) {
        throw "Workflow iOS Store nao localizado. Confira a tag '$tag'."
    }

    Write-Host "GitHub Actions run: $runId" -ForegroundColor Green
    & gh run watch $runId -R $Repository --exit-status
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Detalhes e anotacoes do GitHub Actions:' -ForegroundColor Yellow
        & gh run view $runId -R $Repository
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Nao foi possivel consultar as anotacoes da execucao $runId."
        }
        throw "Publicacao iOS falhou. Consulte: https://github.com/$Repository/actions/runs/$runId . Se houve etapas executadas, consulte os logs: gh run view $runId -R $Repository --log-failed"
    }

    if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
        $OutputDirectory = Join-Path $repoRoot "android-app\release-downloads\app-store\v$VersionName-b$VersionCode"
    }
    New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

    & gh run download $runId -R $Repository -n "vendamais-ios-store-v$VersionName" -D $OutputDirectory
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Envio ao App Store Connect concluido, mas houve falha ao baixar a copia local do IPA.' -ForegroundColor Yellow
    }

    Write-Host ''
    Write-Host "iOS $VersionName ($VersionCode) enviado ao App Store Connect." -ForegroundColor Green
    Write-Host 'A Apple ainda precisa processar e aprovar a versao antes da publicacao publica.'
    Write-Host "Run: $runId"
}
finally {
    Pop-Location
}
