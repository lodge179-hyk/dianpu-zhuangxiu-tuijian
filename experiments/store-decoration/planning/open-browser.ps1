param([Parameter(Mandatory=$true)][ValidatePattern('^http://127\.0\.0\.1:[0-9]{4,5}/?(#connect=[a-f0-9]{64})?$')][string]$Url)
$ErrorActionPreference = 'Stop'
try {
    # Open an installed browser directly; do not rely on a silent URL-handler helper.
    $choice = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice' -ErrorAction SilentlyContinue).ProgId
    $names = if ($choice -like '*Edge*') { @('msedge.exe','chrome.exe','firefox.exe') } elseif ($choice -like '*Firefox*') { @('firefox.exe','chrome.exe','msedge.exe') } else { @('chrome.exe','msedge.exe','firefox.exe') }
    foreach ($name in $names) {
        foreach ($hive in @('HKEY_CURRENT_USER','HKEY_LOCAL_MACHINE')) {
            $key = "Registry::$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$name"
            if (Test-Path -LiteralPath $key) {
                $browserPath = (Get-Item -LiteralPath $key).GetValue('')
                if ($browserPath -and (Test-Path -LiteralPath $browserPath -PathType Leaf)) {
                    # The browser is the visible result requested by the user.
                    Start-Process -FilePath $browserPath -ArgumentList @($Url) -ErrorAction Stop
                    Write-Output $name
                    exit 0
                }
            }
        }
    }
    throw 'No supported browser found. Install Chrome, Edge or Firefox and run the launcher again.'
} catch {
    Write-Error $_.Exception.Message
    exit 1
}
