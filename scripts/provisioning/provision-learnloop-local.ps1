[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$scriptRoot = $PSScriptRoot
$projectRoot = (Resolve-Path (Join-Path $scriptRoot '..\..')).Path
$helperPath = Join-Path $scriptRoot 'provision-learnloop-local.mjs'
$manifestPath = Join-Path $scriptRoot 'learnloop-grant-matrix.json'
$nodeCommand = Get-Command node.exe -ErrorAction Stop

foreach ($requiredPath in @(
    (Join-Path $projectRoot 'backend\node_modules\mysql2\promise.js'),
    (Join-Path $projectRoot 'backend\src\db\migrator.js'),
    (Join-Path $projectRoot 'db\migrations'),
    $helperPath,
    $manifestPath
)) {
    if (-not (Test-Path -LiteralPath $requiredPath)) {
        throw "Required local LearnLoop provisioning component is missing: $requiredPath"
    }
}

if ([string]::IsNullOrWhiteSpace($env:MYSQL_SSL_CA)) {
    throw 'Set MYSQL_SSL_CA to the local MySQL CA PEM path before running the operator bundle.'
}
if (-not (Test-Path -LiteralPath $env:MYSQL_SSL_CA -PathType Leaf)) {
    throw 'MYSQL_SSL_CA does not point to an existing CA PEM file.'
}
if ([string]::IsNullOrWhiteSpace($env:MYSQL_TLS_SERVER_NAME)) {
    throw 'Set MYSQL_TLS_SERVER_NAME to a DNS name present in the MySQL server certificate SAN.'
}

$secureRootPassword = Read-Host 'MySQL root password for MySQL80_2 at 127.0.0.1:3307' -AsSecureString
$bstr = [IntPtr]::Zero
$chars = $null
$passwordBytes = $null
$process = $null

try {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($secureRootPassword)
    $charCount = $secureRootPassword.Length
    $chars = New-Object char[] $charCount

    if ($charCount -gt 0) {
        [Runtime.InteropServices.Marshal]::Copy($bstr, $chars, 0, $charCount)
    }

    $passwordBytes = [Text.Encoding]::UTF8.GetBytes($chars)

    if ($passwordBytes.Length -lt 1 -or $passwordBytes.Length -gt 4096) {
        throw 'Root password length is outside the accepted 1..4096 byte range.'
    }

    $startInfo = New-Object Diagnostics.ProcessStartInfo
    $startInfo.FileName = $nodeCommand.Source

    $quotedHelper = '"' + $helperPath.Replace('"', '\"') + '"'
    $startInfo.Arguments = "$quotedHelper --operator"

    $startInfo.WorkingDirectory = $projectRoot
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true

    $process = New-Object Diagnostics.Process
    $process.StartInfo = $startInfo

    if (-not $process.Start()) {
        throw 'Could not start the local Node.js helper.'
    }

    $metadata = [Text.Encoding]::UTF8.GetBytes('{"rootUser":"root"}' + "`n")
    $lengthBytes = [BitConverter]::GetBytes([UInt32]$passwordBytes.Length)
    $inputStream = $process.StandardInput.BaseStream

    $inputStream.Write($metadata, 0, $metadata.Length)
    $inputStream.Write($lengthBytes, 0, $lengthBytes.Length)
    $inputStream.Write($passwordBytes, 0, $passwordBytes.Length)
    $inputStream.Flush()

    [Array]::Clear($metadata, 0, $metadata.Length)
    [Array]::Clear($lengthBytes, 0, $lengthBytes.Length)

    $planLine = $process.StandardOutput.ReadLine()

    if (-not $planLine) {
        $errorText = $process.StandardError.ReadToEnd()
        $process.WaitForExit()

        throw "Provisioning helper stopped before producing a preflight plan. Exit code: $($process.ExitCode). $errorText"
    }

    $planMessage = $planLine | ConvertFrom-Json

    if ($planMessage.type -ne 'provisioning-plan') {
        Write-Output $planLine

        $remainder = $process.StandardOutput.ReadToEnd()

        if ($remainder) {
            Write-Output $remainder
        }

        $process.WaitForExit()

        $errorText = $process.StandardError.ReadToEnd()

        if ($errorText) {
            Write-Output $errorText
        }

        if ($process.ExitCode -ne 0) {
            exit $process.ExitCode
        }

        return
    }

    $plan = $planMessage.plan

    Write-Host ''
    Write-Host 'Verified target:'
    Write-Host "  MySQL version : $($plan.target.observed.version)"
    Write-Host "  Host / port   : $($plan.target.observed.hostname) / $($plan.target.observed.port)"
    Write-Host "  TLS identity  : $env:MYSQL_TLS_SERVER_NAME (certificate SAN verification required)"
    Write-Host "  CA bundle     : $env:MYSQL_SSL_CA (verification required)"
    Write-Host "  Operator      : $($plan.target.observed.currentUser)"
    Write-Host "  Account host  : $($plan.target.observed.accountHost) (skip_name_resolve=$($plan.target.observed.skipNameResolve))"

    Write-Host 'Schemas:'

    foreach ($schemaItem in $plan.schemas) {
        Write-Host (
            '  {0} - charset {1}, collation {2}, existing={3}' -f
            $schemaItem.name,
            $schemaItem.charset,
            $schemaItem.collation,
            $schemaItem.existed
        )
    }

    Write-Host 'Accounts:'

    foreach ($accountItem in $plan.accounts) {
        Write-Host (
            '  {0}@{1} - existing={2}' -f
            $accountItem.name,
            $accountItem.host,
            $accountItem.existed
        )
    }

    Write-Host 'Migrator schema grants: CREATE, REFERENCES on both LearnLoop schemas.'

    $testMigratorProfileGrants = @($plan.grants.migrator | Where-Object { $_.schema -eq 'learnloop_test' -and $_.PSObject.Properties['table'] })
    $devMigratorProfileGrants = @($plan.grants.migrator | Where-Object { $_.schema -eq 'learnloop_dev' -and $_.PSObject.Properties['table'] })
    Write-Host "Migrator profile table grants: Test APPLY=$(@($testMigratorProfileGrants | Where-Object status -eq 'APPLY').Count), Dev PENDING=$(@($devMigratorProfileGrants | Where-Object status -eq 'PENDING').Count); Dev is held behind all Test gates."

    Write-Host "Test app table scopes: APPLY=$(@($plan.grants.app | Where-Object { $_.schema -eq 'learnloop_test' -and $_.status -eq 'APPLY' }).Count), PENDING=$(@($plan.grants.app | Where-Object { $_.schema -eq 'learnloop_test' -and $_.status -eq 'PENDING' }).Count). App grants require the exact approved G5 ledger and schema postflight metadata."
    Write-Host "Dev app table scopes: PENDING=$(@($plan.grants.app | Where-Object { $_.schema -eq 'learnloop_dev' -and $_.status -eq 'PENDING' }).Count); no exact Dev table-level package is approved."

    foreach ($group in $plan.grants.app | Group-Object { $_.privileges -join ', ' }) {
        Write-Host "  App table privileges [$($group.Name)]: $($group.Count) candidate table-scope entries"
    }

    Write-Host "Migration runner allows execution: $($plan.migrationPlan.runnerAllowsExecution); this bundle executes no migrations."

    if ($plan.migrationPlan.blocked.Count -gt 0) {
        Write-Host "Migration markers retained: $($plan.migrationPlan.blocked -join ', ')"
    }

    Write-Host "Local files: $($plan.localFiles -join ', ')"
    Write-Host 'No credentials or generated secrets are displayed.'

    $confirmation = Read-Host "Type exactly $($plan.confirmationRequired) to continue"

    $process.StandardInput.WriteLine($confirmation)
    $process.StandardInput.Close()

    $resultLines = $process.StandardOutput.ReadToEnd()
    $process.WaitForExit()

    if ($resultLines) {
        Write-Output $resultLines.TrimEnd()
    }

    $errorText = $process.StandardError.ReadToEnd()

    if ($errorText) {
        Write-Output $errorText.TrimEnd()
    }

    if ($process.ExitCode -ne 0) {
        exit $process.ExitCode
    }
}
finally {
    if ($process -and -not $process.HasExited) {
        try {
            $process.StandardInput.Close()
        }
        catch {
        }

        try {
            $process.Kill()
        }
        catch {
        }

        $process.WaitForExit()
    }

    if ($process) {
        $process.Dispose()
    }

    if ($passwordBytes) {
        [Array]::Clear($passwordBytes, 0, $passwordBytes.Length)
    }

    if ($chars) {
        [Array]::Clear($chars, 0, $chars.Length)
    }

    if ($bstr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeGlobalAllocUnicode($bstr)
    }

    if ($secureRootPassword) {
        $secureRootPassword.Dispose()
    }
}
