param(
    [Parameter(Mandatory)][string] $InputPbf,
    [string] $OutputDirectory = ".osrm/v26.11.0",
    [ValidateRange(1, 8)][int] $Threads = 2
)

$ErrorActionPreference = 'Stop'
$image = 'ghcr.io/project-osrm/osrm-backend:v26.11.0-debian@sha256:e1929ae2818226284d7ef007329098a30851c11528ab3712bc9c8d68da78278b'
$source = (Get-Item -LiteralPath $InputPbf).FullName
if ($source -notlike '*.osm.pbf' -or -not (Test-Path -LiteralPath $source -PathType Leaf)) {
    throw 'Fournissez un fichier .osm.pbf.'
}
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$graphDir = (Resolve-Path -LiteralPath $OutputDirectory).Path
if (Get-ChildItem -LiteralPath $graphDir -Force | Select-Object -First 1) {
    throw "Le dossier $graphDir doit être vide. Choisissez un nouveau dossier pour conserver le graphe existant."
}

$graph = 'tunisia'
Copy-Item -LiteralPath $source -Destination (Join-Path $graphDir "$graph.osm.pbf")
$mount = "type=bind,source=$graphDir,target=/data"
$commands = @(
    @{ Tool = 'osrm-extract'; Args = @('-p', '/opt/car.lua', "/data/$graph.osm.pbf") },
    @{ Tool = 'osrm-partition'; Args = @("/data/$graph.osrm") },
    @{ Tool = 'osrm-customize'; Args = @("/data/$graph.osrm") }
)
foreach ($command in $commands) {
    $toolArgs = $command.Args
    & docker run --rm --mount $mount $image $command.Tool --threads $Threads @toolArgs
    if ($LASTEXITCODE -ne 0) { throw "$($command.Tool) a échoué (code $LASTEXITCODE)." }
}
& docker run --rm --mount $mount $image sh -c 'chmod a+r /data/*.osrm.*'
if ($LASTEXITCODE -ne 0) { throw 'Impossible de rendre les fichiers lisibles par le routeur.' }
if (-not (Test-Path -LiteralPath (Join-Path $graphDir "$graph.osrm.cell_metrics") -PathType Leaf)) {
    throw 'Le graphe MLD est incomplet.'
}
Write-Output "Graphe prêt dans $graphDir."
