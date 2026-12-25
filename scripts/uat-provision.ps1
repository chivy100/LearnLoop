# Provisions the isolated LearnLoop UAT database on 127.0.0.1:3308. Run by the DBA (you).
# It asks for passwords, never prints them, and stores only the app, migrator and demo ones
# in %USERPROFILE%\LearnLoop-UAT\uat.env (outside the repository, so Git never sees it).
# It starts, stops and configures no server and no Windows service.
$ErrorActionPreference = 'Stop'
$uatHome = Join-Path $env:USERPROFILE 'LearnLoop-UAT'
$repo = Split-Path $PSScriptRoot -Parent
$mysql = 'C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe'
$allowed = '^[A-Za-z0-9!@%^*()_+=.,:?-]{15,64}$'
# server_uuid of the development instance on 3307: never a valid target.
$developmentUuid = '61b6431d-e1d0-11f1-a4be-1037e2c842f1'
$ca = (Join-Path $uatHome 'certs\ca.pem').Replace('\', '/')
$dataDir = Join-Path $uatHome 'data'

function Stop-Uat($reason) { throw "UAT refused: $reason. Nothing further was changed." }

# Local checks that need no password: who is really listening on 3308.
function Assert-UatProcess {
  $listeners = @(Get-NetTCPConnection -LocalPort 3308 -State Listen -ErrorAction SilentlyContinue)
  if ($listeners.Count -eq 0) { Stop-Uat 'nothing is listening on port 3308' }
  $serverPid = [int](Get-Content (Join-Path $uatHome 'logs\mysqld.pid') | Select-Object -First 1)
  foreach ($listener in $listeners) {
    if ($listener.LocalAddress -ne '127.0.0.1') { Stop-Uat 'port 3308 is not bound to 127.0.0.1 only' }
    if ($listener.OwningProcess -ne $serverPid) { Stop-Uat 'the process on 3308 is not the one in the UAT pid file' }
  }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$serverPid"
  if ($process.Name -ne 'mysqld.exe' -or $process.CommandLine -notlike '*LearnLoop-UAT*my.ini*') {
    Stop-Uat 'the process on 3308 was not started with the UAT my.ini'
  }
  # Windows services run in session 0; the UAT server is an ordinary user process.
  if ((Get-Process -Id $serverPid).SessionId -eq 0) { Stop-Uat 'the process on 3308 is a Windows service' }
}

# Every statement goes through here. VERIFY_CA means the password is only sent to a server
# holding a certificate signed by the UAT CA.
function Invoke-Root($sql, $password, $database) {
  Assert-UatProcess
  $arguments = @('--no-defaults', '--protocol=TCP', '--host=127.0.0.1', '--port=3308', '--user=root',
    '--ssl-mode=VERIFY_CA', "--ssl-ca=$ca", '--connect-expired-password', '--batch', '--raw', '--skip-column-names')
  if ($database) { $arguments += "--database=$database" }
  $env:MYSQL_PWD = $password
  try {
    $sql | & $mysql @arguments
    if ($LASTEXITCODE -ne 0) { throw 'mysql reported an error (see the message above).' }
  } finally { Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue }
}

# Asks the server itself who it is.
function Assert-UatServer($password, $database) {
  $row = Invoke-Root "SELECT CONCAT_WS('|', @@port, @@server_uuid, @@datadir, IFNULL(DATABASE(), 'NONE'));" $password $database |
    Select-Object -Last 1
  $port, $uuid, $serverDataDir, $currentDatabase = "$row".Trim().Split('|')
  if ($port -ne '3308') { Stop-Uat "@@port is '$port', not 3308" }
  if ($uuid -eq $developmentUuid) { Stop-Uat '@@server_uuid belongs to the development instance' }
  if ($uuid -ne $expectedUuid) { Stop-Uat '@@server_uuid does not match the UAT data directory' }
  if ([IO.Path]::GetFullPath($serverDataDir).TrimEnd('\') -ne [IO.Path]::GetFullPath($dataDir).TrimEnd('\')) {
    Stop-Uat "@@datadir is '$serverDataDir', not the UAT data directory"
  }
  $wanted = if ($database) { $database } else { 'NONE' }
  if ($currentDatabase -ne $wanted) { Stop-Uat "DATABASE() is '$currentDatabase', expected '$wanted'" }
}

function ConvertFrom-Secret($secure) {
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Read-NewPassword($label) {
  while ($true) {
    $first = ConvertFrom-Secret (Read-Host "$label (15-64, letters digits !@%^*()_+=.,:?-)" -AsSecureString)
    if ($first -notmatch $allowed) { Write-Host 'Does not match the allowed length or characters.'; continue }
    $again = ConvertFrom-Secret (Read-Host "Repeat $label" -AsSecureString)
    if ($first -ceq $again) { return $first }
    Write-Host 'The two entries differ.'
  }
}

# --- Preflight: nothing is asked or written until all of this passes. ---
foreach ($needed in @((Join-Path $dataDir 'auto.cnf'), $ca, (Join-Path $uatHome 'my.ini'), $mysql,
    (Join-Path $repo 'scripts\uat.mjs'), (Join-Path $repo 'db\provision\03_app_grants.sql'),
    (Join-Path $repo 'backend\node_modules\mysql2'))) {
  if (-not (Test-Path $needed)) { Stop-Uat "missing $needed" }
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Stop-Uat 'node is not on PATH' }
Assert-UatProcess
$expectedUuid = (@(Get-Content (Join-Path $dataDir 'auto.cnf')) -match '^server-uuid=')[0].Split('=')[1]
if ($expectedUuid -eq $developmentUuid) { Stop-Uat 'the UAT data directory carries the development server_uuid' }
Write-Host "Preflight passed: the UAT server process is listening on 127.0.0.1:3308 only."

$temporary = Select-String -Path (Join-Path $uatHome 'logs\mysqld.err') -Pattern 'temporary password is generated for root@localhost: (\S+)' | Select-Object -Last 1
$root = Read-NewPassword 'Root password for the UAT instance (new on the first run, the same one afterwards)'
if ($temporary) {
  # MySQL allows nothing but this statement on an expired temporary password, so it is the one
  # write made before the SQL identity check. The process and CA checks above protect it.
  try { Invoke-Root "ALTER USER 'root'@'localhost' IDENTIFIED BY '$root';" $temporary.Matches[0].Groups[1].Value }
  catch {
    if ("$_" -like 'UAT refused*') { throw }
    Write-Host 'The temporary password is no longer valid; using the password you entered.'
  }
}
Assert-UatServer $root $null

$migrator = Read-NewPassword 'Password for learnloop_migrator'
$app = Read-NewPassword 'Password for learnloop_app'
$demo = Read-NewPassword 'Password for the demo accounts'

Invoke-Root 'CREATE DATABASE IF NOT EXISTS learnloop_dev CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;' $root
Assert-UatServer $root 'learnloop_dev'

Invoke-Root @"
CREATE USER IF NOT EXISTS 'learnloop_migrator'@'localhost' IDENTIFIED BY '$migrator' REQUIRE SSL;
CREATE USER IF NOT EXISTS 'learnloop_app'@'localhost' IDENTIFIED BY '$app' REQUIRE SSL;
ALTER USER 'learnloop_migrator'@'localhost' IDENTIFIED BY '$migrator' REQUIRE SSL;
ALTER USER 'learnloop_app'@'localhost' IDENTIFIED BY '$app' REQUIRE SSL;
"@ $root 'learnloop_dev'

$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$jwt = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
$envFile = Join-Path $uatHome 'uat.env'
# Kept across runs: a new key would hide every sender's earlier feedback from them.
$senderKey = $null
if (Test-Path $envFile) {
  $existing = Select-String -Path $envFile -Pattern '^SUPPORT_SENDER_REF_KEY=([A-Za-z0-9_-]{43})$' | Select-Object -First 1
  if ($existing) { $senderKey = $existing.Matches[0].Groups[1].Value }
}
if (-not $senderKey) {
  $keyBytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($keyBytes)
  $senderKey = [Convert]::ToBase64String($keyBytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}
@"
NODE_ENV=development
APP_ENV=development
TRUST_PROXY=false
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3308
MYSQL_DATABASE=learnloop_dev
MYSQL_USER=learnloop_app
MYSQL_PASSWORD='$app'
MYSQL_MIGRATOR_USER=learnloop_migrator
MYSQL_MIGRATOR_PASSWORD='$migrator'
MYSQL_SSL_CA='$ca'
MYSQL_TLS_SERVER_NAME=learnloop-uat.local
JWT_SIGNING_SECRET=$jwt
SUPPORT_SENDER_REF_KEY=$senderKey
COOKIE_SECURE=false
MAIL_TRANSPORT_MODE=disabled
AI_PROVIDER_MODE=mock_deterministic
AI_UC_03_ENABLED=false
LEARNLOOP_DEMO_SEED_PASSWORD='$demo'
"@ | Set-Content -Path $envFile -Encoding ascii
# Readable by your Windows account only.
& icacls $envFile /inheritance:r /grant:r "$($env:USERDOMAIN)\$($env:USERNAME):(F)" | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host "Warning: could not restrict the permissions of $envFile." }

# The migrator gets exactly the grants of the profile being applied, and loses them afterwards,
# also when a step fails.
$revoke = "REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'learnloop_migrator'@'localhost';"
try {
  foreach ($migrationProfile in 'g5-foundation', 'g6-domain') {
    Invoke-Root $revoke $root 'learnloop_dev'
    $grants = (& node (Join-Path $repo 'scripts\uat.mjs') migrator-grants $migrationProfile) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw 'Could not compute migrator grants.' }
    Invoke-Root $grants $root 'learnloop_dev'
    & node (Join-Path $repo 'scripts\uat.mjs') migrate $migrationProfile
    if ($LASTEXITCODE -ne 0) { throw "Migration $migrationProfile failed. Stop and report the message above." }
  }
} finally { Invoke-Root $revoke $root 'learnloop_dev' }
Invoke-Root ((Get-Content (Join-Path $repo 'db\provision\03_app_grants.sql')) -join "`n") $root 'learnloop_dev'
Invoke-Root ((Get-Content (Join-Path $repo 'db\provision\04_support_identity_boundary.sql') -Encoding UTF8) -join "`n") $root 'learnloop_dev'
Write-Host 'UAT is ready: schema migrated, app grants applied. Tell Claude it is done.'
