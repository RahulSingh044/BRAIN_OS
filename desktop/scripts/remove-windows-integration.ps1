param(
    [switch] $DeleteData,
    [string] $DataDirectory = $(Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'brain-os'),
    [string] $DocumentsDirectory = [Environment]::GetFolderPath('MyDocuments'),
    [string] $StartupKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
)

$ErrorActionPreference = 'Stop'
$failed = $false
$start = '^# BrainOS command capture[^\r\n]*\r?\n'
$body = '(?:(?!^# BrainOS command capture)[\s\S])*?'
$bounded = '(?m)' + $start + $body + '^# End BrainOS command capture\r?$(?:\n|\z)'
$legacy = '(?m)' + $start + $body + '^function prompt \{\r?\n[ \t]+__BrainOS-Capture\r?\n' + $body + '^\}\r?$(?:\n|\z)'

foreach ($folder in @('PowerShell', 'WindowsPowerShell')) {
    $profilePath = Join-Path (Join-Path $DocumentsDirectory $folder) 'Microsoft.PowerShell_profile.ps1'
    try {
        if (!(Test-Path -LiteralPath $profilePath -PathType Leaf)) { continue }
        $reader = [IO.StreamReader]::new($profilePath, [Text.UTF8Encoding]::new($false), $true)
        try {
            $content = $reader.ReadToEnd()
            $encoding = $reader.CurrentEncoding
        } finally {
            $reader.Dispose()
        }
        $clean = [regex]::Replace($content, $bounded, '')
        $clean = [regex]::Replace($clean, $legacy, '')
        if ($clean -match ('(?m)' + $start)) {
            throw "Unrecognized BrainOS hook in $profilePath"
        }
        if ($clean -cne $content) {
            [IO.File]::WriteAllText($profilePath, $clean, $encoding)
        }
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        $failed = $true
    }
}

try {
    if ($StartupKey -and (Test-Path -LiteralPath $StartupKey)) {
        $run = Get-Item -LiteralPath $StartupKey
        if ($run.GetValue('BrainOS') -like '*--background-startup*') {
            Remove-ItemProperty -LiteralPath $StartupKey -Name 'BrainOS'
        }
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    $failed = $true
}

try {
    $directories = @($DataDirectory)
    if ($env:BRAINOS_USER_DATA -and $env:BRAINOS_USER_DATA -ne $DataDirectory) {
        $directories += $env:BRAINOS_USER_DATA
    }
    foreach ($directory in $directories) {
        $marker = Join-Path $directory '.terminal-hook-enabled'
        if (Test-Path -LiteralPath $marker -PathType Leaf) {
            Remove-Item -LiteralPath $marker -Force
        }
        $policyState = Join-Path $directory '.terminal-policy-before'
        if (Test-Path -LiteralPath $policyState -PathType Leaf) {
            $previous = [IO.File]::ReadAllText($policyState)
            if ($previous -in @('Undefined', 'Restricted') -and (Get-ExecutionPolicy -Scope CurrentUser) -eq 'RemoteSigned') {
                Set-ExecutionPolicy -Scope CurrentUser $previous -Force
            }
            Remove-Item -LiteralPath $policyState -Force
        }
    }
    if ($DeleteData -and !$failed -and (Test-Path -LiteralPath $DataDirectory)) {
        $data = Get-Item -LiteralPath $DataDirectory -Force
        if ($data.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "BrainOS data folder is a link. Remove the data manually from its storage location."
        }
        Remove-Item -LiteralPath $DataDirectory -Recurse -Force
        if ($directories.Count -gt 1) {
            throw "BrainOS also uses a custom data folder. Remove its data manually at $env:BRAINOS_USER_DATA."
        }
    } elseif ($DeleteData -and !$failed -and $directories.Count -gt 1) {
        throw "BrainOS uses a custom data folder. Remove its data manually at $env:BRAINOS_USER_DATA."
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    $failed = $true
}

if ($failed) { exit 1 }
