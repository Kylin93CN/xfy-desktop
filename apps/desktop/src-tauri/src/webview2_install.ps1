$ErrorActionPreference = 'Stop'
$installer = Join-Path ([IO.Path]::GetTempPath()) ('MicrosoftEdgeWebview2Setup-' + [guid]::NewGuid().ToString('N') + '.exe')
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' `
        -OutFile $installer -UseBasicParsing -TimeoutSec 90
    $signature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)CN=Microsoft Corporation(?:,|$)') {
        throw 'The installer does not carry a valid Microsoft signature.'
    }
    $setup = Start-Process -FilePath $installer -ArgumentList '/install' -Wait -PassThru
    exit $setup.ExitCode
} finally {
    Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue
}
