param([ValidateRange(1, 600)][int]$Seconds = 90)

$ErrorActionPreference = 'Stop'
$composeFile = Join-Path $PSScriptRoot '..\deploy\telemetry-compose.yml'

docker compose -f $composeFile stop otel-collector
if ($LASTEXITCODE -ne 0) { throw 'Could not stop the local OpenTelemetry Collector.' }

try {
    Write-Host "Collector outage injection active for $Seconds seconds."
    Start-Sleep -Seconds $Seconds
}
finally {
    docker compose -f $composeFile start otel-collector
    if ($LASTEXITCODE -ne 0) { throw 'Could not restart the local OpenTelemetry Collector.' }
    Write-Host 'Collector restarted.'
}
