# Start StaffDesk on Windows. Run start.cmd from the project folder.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
docker info *> $null
if ($LASTEXITCODE -ne 0) { Write-Host 'Docker is not running. Open Docker Desktop, wait until it says it is running, then try again.' -ForegroundColor Yellow; exit 1 }

# Export the root certificate Windows already trusts for PyPI. Certificate checks stay on.
# It only matters when antivirus or an office proxy re-signs web traffic; otherwise it is a public root.
try {
    $tcp = New-Object Net.Sockets.TcpClient('pypi.org', 443)
    $tls = New-Object Net.Security.SslStream($tcp.GetStream())
    $tls.AuthenticateAsClient('pypi.org')   # fails if Windows itself does not trust the connection
    $chain = New-Object Security.Cryptography.X509Certificates.X509Chain
    [void]$chain.Build([Security.Cryptography.X509Certificates.X509Certificate2]$tls.RemoteCertificate)
    $root = $chain.ChainElements[$chain.ChainElements.Count - 1].Certificate
    $pem = "-----BEGIN CERTIFICATE-----`n" + [Convert]::ToBase64String($root.RawData, 'InsertLineBreaks').Replace("`r", '') + "`n-----END CERTIFICATE-----`n"
    [IO.File]::WriteAllText((Join-Path (Get-Location) 'certs\computer-root.crt'), $pem)
    Write-Host "Using root certificate: $($root.Subject)"
    $tcp.Close()
} catch { Write-Host 'No internet check possible; continuing with what is already built.' }

docker compose up --build --detach --wait
if ($LASTEXITCODE -ne 0) { Write-Host 'Start failed. See: docker compose logs' -ForegroundColor Yellow; exit 1 }
$address = 'http://' + (docker compose port app 8000)
Write-Host "StaffDesk is ready at $address" -ForegroundColor Green
if (-not $env:STAFFDESK_NO_BROWSER) { Start-Process $address }
