<#
  XploCore for Windows: install it, update it, or continue an earlier installation.

    Double click install.cmd in the downloaded folder, or in PowerShell:
    irm https://raw.githubusercontent.com/mubashiribstec/xplocore/main/install.ps1 | iex

    -Check           only look: what is installed, and is it all right?
    -Update          get the newest version first (same as update.cmd)
    -Yes             ask nothing
    -Port NUMBER     port for the browser (default 3000, or the next free one)
    -Domain NAME     open it as https://NAME with a certificate of its own; the
                     name must lead to this computer ("off" goes back to http)
    -Dir FOLDER      where to install when there is no earlier installation
    -From FOLDER     folder of the earlier installation, if it is not found
    -Project NAME    which one to continue, if there are several
    -Branch NAME     version to get (default main)

  It does the same as install.sh: it looks for an earlier installation first and
  goes on with its data and its passwords. A backup is made before anything
  changes, no data is ever deleted, and if the new version does not start, the
  previous one is put back.
#>
param([switch]$Check, [switch]$Update, [switch]$Yes, [int]$Port, [string]$Domain, [string]$Dir, [string]$From, [string]$Project, [string]$Branch = 'main')

# In a block of its own, so that nothing is left behind in the window of the user.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $Repo = 'mubashiribstec/xplocore'
  $Utf8 = New-Object Text.UTF8Encoding $false
  $Here = ''
  if ($PSScriptRoot -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'docker-compose.yml')) -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'package.json'))) { $Here = $PSScriptRoot }

  # ---------------------------------------------------------------- talking
  function Say($text = '') { Write-Host $text }
  function Tell($text = '') { if (-not $env:XPLOCORE_AGAIN) { Write-Host $text } }     # only once, not again after fetching a newer version
  function Step($text) { Write-Host ''; Write-Host $text -ForegroundColor Cyan }
  function Quit($text) { throw (New-Object OperationCanceledException $text) }
  function Ask($text) {
    if ($Yes) { return $true }
    if ([Console]::IsInputRedirected) { Quit "Nobody can answer here: $text  Run it again with -Yes to agree." }
    return ((Read-Host "$text [Y/n]") -match '^\s*(y.*)?$')
  }

  function Get-FullPath($path) { if ($path) { return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path) } }

  # ---------------------------------------------------------------- .env
  # Value of a key in a file, without quotes and remarks.
  function Val($key, $file = '.env') {
    $file = Get-FullPath $file
    if (-not $file -or -not [IO.File]::Exists($file)) { return '' }
    $v = ''
    foreach ($line in [IO.File]::ReadAllLines($file)) { if ($line -cmatch "^\s*$key=(.*)`$") { $v = $Matches[1].Trim() } }
    if ($v -match "^'(.*)'`$") { return $Matches[1] }
    if ($v -match '^"(.*)"$') { return ($Matches[1] -replace '\\([\\"$])', '$1') }
    return ($v -replace '\s+#.*$', '')
  }
  # Writes KEY=VALUE into .env, in place of the line that is there.
  function Put($key, $value) {
    $v = [string]$value
    if ($v.Contains("'")) { $v = '"' + ($v -replace '([\\"$])', '\$1') + '"' }
    elseif ($v -cmatch '[^A-Za-z0-9_./:@%+,-]') { $v = "'$v'" }
    $file = Join-Path (Get-Location).ProviderPath '.env'
    $out = New-Object Collections.Generic.List[string]
    $done = $false
    foreach ($line in [IO.File]::ReadAllLines($file)) {
      if (-not $line.StartsWith("$key=")) { $out.Add($line) } elseif (-not $done) { $out.Add("$key=$v"); $done = $true }
    }
    if (-not $done) { $out.Add("$key=$v") }
    [IO.File]::WriteAllText($file, (($out -join "`n") + "`n"), $Utf8)
  }
  function New-Secret {
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return (-join ($bytes | ForEach-Object { $_.ToString('x2') }))
  }

  # ---------------------------------------------------------------- Docker
  # Runs docker and gives back its lines. What it writes to the error channel is
  # no error for PowerShell; only the exit code counts.
  function Dock { $ErrorActionPreference = 'Continue'; & docker @args 2>$null }
  function Worked { return ($LASTEXITCODE -eq 0) }
  function Test-Docker { Dock info --format '{{.ServerVersion}}' | Out-Null; return (Worked) }
  function Need-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
      if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Ask 'Docker Desktop is needed and not installed here. Install it now?')) {
        & winget install --exact --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
        Quit 'Docker Desktop is installed. Restart the computer, start Docker Desktop once, and then run this again.'
      }
      Quit 'Docker Desktop is needed: https://www.docker.com/products/docker-desktop/  Install it, start it, and run this again.'
    }
    if (-not (Test-Docker)) {
      $app = if ($env:ProgramFiles) { Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe' }
      if ($app -and (Test-Path -LiteralPath $app)) {
        Say 'Starting Docker Desktop (this can take a minute)'
        Start-Process $app
        for ($i = 0; $i -lt 60 -and -not (Test-Docker); $i++) { Start-Sleep 3 }
      }
      if (-not (Test-Docker)) { Quit 'Docker is not running. Start Docker Desktop, wait until it says "running", and run this again.' }
    }
    if ((Dock info --format '{{.OSType}}') -ne 'linux') { Quit 'Docker is set to Windows containers. Click the Docker icon near the clock with the right button, choose "Switch to Linux containers", and run this again.' }
    Dock compose version | Out-Null
    if (-not (Worked)) { Quit 'This Docker is too old. Update Docker Desktop and run this again.' }
  }
  function Look($name) {
    if (-not $name) { return $null }
    $json = Dock inspect $name
    if (Worked) { return (($json -join "`n") | ConvertFrom-Json) | Select-Object -First 1 }
  }
  function Get-Label($info, $key) { if ($info -and $info.Config.Labels) { return $info.Config.Labels."com.docker.compose.$key" } }
  function Get-Env($info, $key) { if ($info) { foreach ($e in $info.Config.Env) { if ($e.StartsWith("$key=")) { return $e.Substring($key.Length + 1) } } } }
  # Container of a service (db, app ...) in a compose project.
  function Find-Container($name, $service) {
    if ($name) { return Dock ps -a --filter "label=com.docker.compose.project=$name" --filter "label=com.docker.compose.service=$service" --format '{{.Names}}' | Select-Object -First 1 }
  }
  function Test-Running($name) { $i = Look $name; return [bool]($i -and $i.State.Running) }

  # ---------------------------------------------------------------- what is there already?
  # The compose project that belongs to a folder: what .env says, else the name of the folder.
  function Get-ProjectName($folder) {
    $name = Val 'COMPOSE_PROJECT_NAME' (Join-Path $folder '.env')
    if (-not $name) { $name = ((Split-Path $folder -Leaf).ToLowerInvariant() -replace '[^a-z0-9_-]', '').TrimStart('_', '-') }
    return $name
  }
  # Every installation on this computer: names of the compose projects.
  function Get-Projects {
    foreach ($v in (Dock volume ls -q --filter label=com.docker.compose.volume=mariadb_data)) {
      $info = ((Dock volume inspect $v) -join "`n" | ConvertFrom-Json) | Select-Object -First 1
      $name = $info.Labels.'com.docker.compose.project'
      $db = Find-Container $name 'db'
      # Other software may use the same names, so look closely.
      if ($db -match '^(xplocore|smartstock)-' -or (Dock run --rm --network none --entrypoint ls -v "${v}:/data:ro" mariadb:lts /data) -contains 'smartstock') { $name }
    }
  }
  function Get-Folder($name) {
    $c = Find-Container $name 'app'
    if (-not $c) { $c = Find-Container $name 'db' }
    if ($c) { return Get-Label (Look $c) 'project.working_dir' }
  }
  function Get-Version($app) {
    if (-not $app) { return '' }
    $file = Join-Path $Tmp 'package.json'
    Dock cp "${app}:/app/package.json" $file | Out-Null
    if (Worked) { return ([IO.File]::ReadAllText($file) | ConvertFrom-Json).version }
  }
  function Get-Description($name) {
    $app = Find-Container $name 'app'; $folder = Get-Folder $name; $version = Get-Version $app
    $state = if (Test-Running $app) { 'running' } elseif ($app) { 'not running' } else { 'only its data is left' }
    return '  ' + $(if ($version) { "version $version, " }) + $state + $(if ($folder) { ", in $folder" }) + " (Docker project $name)"
  }
  function Test-Same($a, $b) { return ($a -and $b -and $a.TrimEnd('\', '/') -eq $b.TrimEnd('\', '/')) }

  # ---------------------------------------------------------------- the code
  function Get-PackageVersion($folder) { return ([IO.File]::ReadAllText((Join-Path $folder 'package.json')) | ConvertFrom-Json).version }
  # Brings the code in a folder to the newest version, or gets it.
  function Get-Newest($folder) {
    if (-not $Repo) { Quit 'Files are missing next to install.ps1. Unpack the whole ZIP file, and start install.cmd in the new folder.' }
    Step 'Getting the newest version'
    if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder | Out-Null }
    Set-Location -LiteralPath $folder
    $isSource = (Test-Path 'docker-compose.yml') -and (Test-Path 'package.json')
    if ((Test-Path '.git') -and (Get-Command git -ErrorAction SilentlyContinue)) {
      if (& git status --porcelain --untracked-files=no) {
        & git -c user.name=installer -c user.email=installer@localhost stash push -q -m "Own changes before the update of $(Get-Date -Format yyyy-MM-dd)"
        Say '  Program files that you had changed were put aside. To see them:  git stash show -p'
      }
      & git fetch -q origin $Branch
      if (Worked) { & git merge -q --ff-only FETCH_HEAD }
      if (-not (Worked)) { Quit "The newest version could not be fetched into $folder. If you have made commits of your own there, merge by hand: git pull" }
    } else {
      if (-not $isSource -and (Get-ChildItem -Force)) { Quit "$folder holds something else. Choose another folder with -Dir" }
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -UseBasicParsing "https://github.com/$Repo/archive/refs/heads/$Branch.zip" -OutFile (Join-Path $Tmp 'code.zip')
      Expand-Archive -LiteralPath (Join-Path $Tmp 'code.zip') -DestinationPath (Join-Path $Tmp 'code')
      $code = (Get-ChildItem -LiteralPath (Join-Path $Tmp 'code') -Directory | Select-Object -First 1).FullName
      if (-not (Test-Path -LiteralPath (Join-Path $code 'docker-compose.yml'))) { Quit 'The download did not work.' }
      if ($isSource) {                                     # left-over program files of the old version must not mix with the new ones
        $aside = "old-program-$(Get-Date -Format yyyyMMdd-HHmmss)"
        New-Item -ItemType Directory -Path $aside | Out-Null
        foreach ($f in 'server', 'src', 'public', 'tests', 'tools', 'docs', 'server.js') { if (Test-Path $f) { Move-Item $f $aside } }
        Say "  The program files of the old version are in $folder\$aside"
      }
      Get-ChildItem -LiteralPath $code -Force | Copy-Item -Destination $folder -Recurse -Force
    }
    Say "  Version $(Get-PackageVersion $folder), in $folder"
  }

  # ---------------------------------------------------------------- settings of the installation
  function Test-Port($n) { $c = New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', $n); return $true } catch { return $false } finally { $c.Close() } }
  function Test-Secret($s) { return ($s.Length -ge 16 -and $s -notin 'smartstock_jwt_2025_default', 'smartstock_enterprise_master_key_2025') }
  # What the earlier installation uses: the containers know it best, else its .env.
  function Get-Old($key) {
    $app = Look $OldApp; $db = Look $OldDb; $v = ''
    if ($key -eq 'DB_ROOT_PASSWORD') { $v = Get-Env $db 'MARIADB_ROOT_PASSWORD' }
    elseif ($key -eq 'APP_PORT') {
      $b = if ($app -and $app.HostConfig.PortBindings) { $app.HostConfig.PortBindings.PSObject.Properties | ForEach-Object { $_.Value } | Select-Object -First 1 }
      if ($b) { $v = $(if ($b.HostIp -and $b.HostIp -ne '0.0.0.0') { "$($b.HostIp):" }) + $b.HostPort }
    } else { $v = Get-Env $app $key }
    if (-not $v -and $key -eq 'DB_PASSWORD') { $v = Get-Env $db 'MARIADB_PASSWORD' }
    if (-not $v -and $OldDir) { $v = Val $key (Join-Path $OldDir '.env') }
    return $v
  }
  function Set-Settings {
    $moved = $Old -and -not (Test-Same $OldDir (Get-Location).ProviderPath)
    if ($moved -and (Test-Path '.env')) { Move-Item '.env' ".env.replaced-$(Get-Date -Format yyyyMMdd-HHmmss)" }       # the data needs the passwords it was made with
    if (-not (Test-Path '.env')) {
      if ($moved -and $OldDir -and (Test-Path -LiteralPath (Join-Path $OldDir '.env'))) { Copy-Item -LiteralPath (Join-Path $OldDir '.env') '.env' } else { Copy-Item '.env.example' '.env' }
    }
    foreach ($k in 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'DB_ROOT_PASSWORD', 'JWT_SECRET', 'LICENSE_SECRET', 'APP_PORT', 'PUBLIC_URL', 'TRUST_PROXY', 'CORS_ORIGIN') {
      if ((Val $k) -and -not $moved) { continue }
      if ($Old) { $v = Get-Old $k; if ($v) { Put $k $v } }
    }
    if (-not (Val 'DB_NAME')) { Put 'DB_NAME' 'smartstock' }
    if (-not (Val 'DB_USER')) { Put 'DB_USER' 'inventory_user' }
    # Volumes left by a version that had no .env: it used this fixed password.
    if ($Old -and -not (Val 'DB_PASSWORD')) { Put 'DB_PASSWORD' 'inventory_password' }
    foreach ($k in 'DB_PASSWORD', 'DB_ROOT_PASSWORD') { if (-not (Val $k)) { Put $k (New-Secret) } }
    if (-not (Test-Secret (Val 'JWT_SECRET'))) { Put 'JWT_SECRET' (New-Secret) }
    if (-not (Test-Secret (Val 'LICENSE_SECRET'))) { Put 'LICENSE_SECRET' "own-$(New-Secret)" }        # "own": made here, so nobody else can issue the key
    Put 'COMPOSE_PROJECT_NAME' $(if ($Old) { $Old } else { Get-ProjectName (Get-Location).ProviderPath })

    $p = (Val 'APP_PORT') -replace '^.*:', ''
    if (-not $p) { $p = '3000' }
    if ($Domain -eq 'off') {
      foreach ($k in 'DOMAIN', 'COMPOSE_PROFILES', 'PUBLIC_URL', 'TRUST_PROXY') { Put $k '' }
      Put 'APP_PORT' $(if ($Port) { $Port } else { $p })
      $c = Find-Container $Old 'https'
      if ($c) { Dock rm -f $c | Out-Null }
    } elseif ($Domain) {
      $name = $Domain -replace '^https?://', '' -replace '/.*$', ''
      Put 'DOMAIN' $name; Put 'COMPOSE_PROFILES' 'https'; Put 'PUBLIC_URL' "https://$name"; Put 'TRUST_PROXY' '1'
      Put 'APP_PORT' "127.0.0.1:$(if ($Port) { $Port } else { $p })"
    } elseif ($Port) { Put 'APP_PORT' $Port }

    $full = Val 'APP_PORT'
    if (-not $full) { $full = '3000' }
    $p = [int]($full -replace '^.*:', '')
    if (-not $OldApp -and (Test-Port $p)) {
      if ($Port) { Quit "Port $Port is used by another program." }
      $free = $p + 1
      while (Test-Port $free) { $free++ }
      Say "  Port $p is used by another program, so XploCore takes $free."
      Put 'APP_PORT' ($full -replace '\d+$', $free)
    }
  }

  # ---------------------------------------------------------------- database
  # mariadb and mariadb-dump in the database container. The password travels in the environment, so it is in no list of programs.
  function In-Db {
    $env:MYSQL_PWD = Val 'DB_PASSWORD'
    try { $ErrorActionPreference = 'Continue'; & docker exec -e MYSQL_PWD $Db @args 2>&1 | ForEach-Object { "$_" } } finally { Remove-Item Env:MYSQL_PWD }
  }
  function Open-Db {
    if ($OldDb) { Dock start $OldDb | Out-Null; $script:Db = $OldDb } else { Dock compose up -d db | Out-Null; $script:Db = Find-Container $Old 'db' }
    for ($i = 0; $i -lt 60; $i++) {
      $said = In-Db mariadb "-u$(Val 'DB_USER')" -e 'SELECT 1'
      if (Worked) { return }
      if ("$said" -match 'Access denied') { Quit "The database does not accept the password in $((Get-Location).ProviderPath)\.env (DB_USER, DB_PASSWORD). Put the right one there; if the earlier installation was in another folder, its .env has it:  -From FOLDER" }
      Start-Sleep 2
    }
    Quit "The database of the earlier installation does not start. See:  docker logs $Db"
  }
  function Save-Db {
    New-Item -ItemType Directory -Force -Path 'before-update' | Out-Null
    $file = Join-Path 'before-update' "database-$(Get-Date -Format yyyyMMdd-HHmmss).sql.gz"
    $said = In-Db mariadb-dump --single-transaction "-u$(Val 'DB_USER')" --result-file=/tmp/xplocore.sql --databases (Val 'DB_NAME')
    if (-not (Worked)) { Say "$said"; Quit 'The backup of the database did not work, so nothing was changed.' }
    In-Db gzip -f /tmp/xplocore.sql | Out-Null
    Dock cp "${Db}:/tmp/xplocore.sql.gz" $file | Out-Null
    if (-not (Worked) -or (Get-Item $file).Length -lt 100) { Quit 'The backup of the database could not be saved, so nothing was changed.' }
    In-Db rm -f /tmp/xplocore.sql.gz | Out-Null
    Get-ChildItem 'before-update' -Filter 'database-*.sql.gz' | Sort-Object Name -Descending | Select-Object -Skip 5 | Remove-Item
    $script:Saved = Join-Path (Get-Location).ProviderPath $file
  }

  # ---------------------------------------------------------------- start
  function Test-App {
    Dock exec (Find-Container $P 'app') node -e "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))" | Out-Null
    return (Worked)
  }
  function Wait-App {
    for ($i = 0; $i -lt 300; $i++) {                       # a large database can take minutes
      if (Test-App) { return $true }
      $info = Look (Find-Container $P 'app')
      if (-not $info -or $info.RestartCount -ge 3) { return $false }
      Start-Sleep 2
    }
    return $false
  }
  function Undo-Update {
    Dock compose logs --no-color --tail 200 app | Set-Content 'failed-update.log'
    Say; Say 'The new version does not start. Going back to the previous one.'
    Dock compose stop app | Out-Null
    $script:Db = Find-Container $P 'db'                    # it may have got a new name
    $user = "-u$(Val 'DB_USER')"; $name = Val 'DB_NAME'
    Dock cp $Saved "${Db}:/tmp/xplocore.sql.gz" | Out-Null
    $said = In-Db gzip -df /tmp/xplocore.sql.gz
    if (Worked) { $said = In-Db mariadb $user -e "DROP DATABASE IF EXISTS ``$name``" }
    if (Worked) { $said = In-Db mariadb $user -e 'source /tmp/xplocore.sql' }
    if (-not (Worked)) { Say "$said"; Quit "The database could not be put back. Its copy is safe: $Saved" }
    In-Db rm -f /tmp/xplocore.sql | Out-Null
    Dock tag xplocore:previous xplocore:latest
    Dock compose up -d --no-build --force-recreate app | Out-Null
    if (-not (Worked)) { Quit "The previous version could not be started either. The copy of the database: $Saved" }
    Quit "The previous version runs again, with all its data. What went wrong is written in $((Get-Location).ProviderPath)\failed-update.log"
  }
  function Show-Report {
    $app = Find-Container $Old 'app'
    if (-not (Test-Running $app)) { Say; Quit "XploCore is not running. Run install.cmd in $(if ($OldDir) { $OldDir } elseif ($Here) { $Here } else { 'its folder' }) to start it." }
    Say
    Dock exec $app test -f server/cli.js
    if (Worked) { Dock exec $app node server/cli.js status; if (-not (Worked)) { Quit 'Something is not right, see above.' } }
    else { $script:P = $Old; if (Test-App) { Say 'It answers.' } else { Quit "It does not answer. See:  docker logs $app" } }
  }
  function Show-Result {
    $app = Find-Container $P 'app'; $folder = (Get-Location).ProviderPath
    $port = Val 'APP_PORT'; $n = $port -replace '^.*:', ''; $name = Val 'DOMAIN'
    $first = if (-not $Old) { Dock exec $app node server/cli.js password admin | Where-Object { $_ -match '^(Username|Password):' } }
    $licence = Dock exec $app node server/cli.js licence
    if (-not (Worked) -and (Val 'LICENSE_SECRET').StartsWith('own-')) { $null = Dock exec $app node server/cli.js licence --create; $licence = Dock exec $app node server/cli.js licence }
    $active = Worked
    $address = if ($name) { "https://$name" } else { "http://localhost:$n" }

    Step "XploCore $(Get-Version $app) is running."
    Say
    if ($name) { Say "  Address:            $address   (the certificate can take a minute)" }
    else {
      Say "  On this computer:   $address"
      try { $s = New-Object Net.Sockets.Socket 'InterNetwork', 'Dgram', 'Udp'; $s.Connect('192.0.2.1', 9); $ip = $s.LocalEndPoint.Address.ToString(); $s.Close() } catch { $ip = '' }      # sends nothing, only asks which way out
      if ($ip -and -not $port.StartsWith('127.')) { Say "  In your network:    http://${ip}:$n" }
    }
    if ($first) { Say; $first | ForEach-Object { Say "  $_" }; Say '  Works once: you choose your own password after signing in.' }
    if ($Saved) { Say; Say "  Everything is still there$(if ($OldVersion) { " (before: version $OldVersion)" }). A copy of the database from before: $Saved" }
    if (-not $active -or ($licence -match '^Licence: *trial')) {
      Say; $licence | ForEach-Object { Say "  $_" }
    }
    Say
    Say "  Folder:   $folder   (.env holds the passwords: keep a copy in a safe place)"
    Say "  Backups:  every day, in $folder\backups"
    Say "  Update:   double click update.cmd in that folder"
    Say '  After a restart of the computer it comes back as soon as Docker Desktop runs:'
    Say '  switch on "Start Docker Desktop when you sign in" in the settings of Docker Desktop.'
    if (-not $Yes) { try { Start-Process $address } catch { Say "  Open $address in your browser." } }
  }

  # ----------------------------------------------------------------
  function Start-Install {
    if ($Update -and -not $Repo) {
      Say 'To update XploCore:'
      Say '  1. Get the new ZIP file from your vendor and unpack it into a new folder.'
      Say '  2. Double click install.cmd in that folder. It finds this installation, makes a'
      Say '     backup, and goes on with all data, files, passwords and the licence.'
      Quit ''
    }
    Tell; Tell 'Looking for an earlier installation'
    if ($Check -and -not (Get-Command docker -ErrorAction SilentlyContinue)) { Say '  None found: there is no Docker here.'; return }
    Need-Docker

    $own = if ($Here) { Get-ProjectName $Here }
    $all = @(Get-Projects)
    $Old = ''
    if ($own -and $all -contains $own) {
      $folder = Get-Folder $own
      # It was started in this folder; or its containers are gone, and it can only be this one.
      if ((Test-Same $folder $Here) -or (-not $folder -and ($all.Count -eq 1 -or (Test-Path -LiteralPath (Join-Path $Here '.env'))))) { $Old = $own }
    }
    if ($Project) {
      if ($all -notcontains $Project) { Quit "There is no installation ""$Project"" here. There is: $all" }
      $Old = $Project
    } elseif (-not $Old -and $all.Count -gt 1) {
      Say 'There are several installations on this computer:'
      foreach ($n in $all) { Say (Get-Description $n) }
      if ($Check) { return }
      if ($Yes) { Quit "Say which one to continue, for example:  -Project $($all[0])" }
      foreach ($n in $all) { if (Ask "Continue ""$n""?") { $Old = $n; break } }
      if (-not $Old) { Quit 'Nothing was changed.' }
    } elseif (-not $Old -and $all.Count) { $Old = $all[0] }

    $OldApp = Find-Container $Old 'app'; $OldDb = Find-Container $Old 'db'; $OldVersion = Get-Version $OldApp
    $OldDir = if ($From) { Get-FullPath $From } elseif ($Old) { $d = Get-Folder $Old; if ($d) { $d } elseif ($Old -eq $own) { $Here } }
    if ($Old) { Tell 'Found:'; Tell (Get-Description $Old) } else { Tell '  None found.' }
    foreach ($n in $all) { if ($Old -and $n -ne $Old) { Tell 'Another installation, which is left alone:'; Tell (Get-Description $n) } }
    if ($Check) { if ($Old) { Show-Report }; return }

    # Where the program is, or goes to.
    $target = if ($Here) { $Here } elseif ($OldDir -and (Test-Path -LiteralPath (Join-Path $OldDir 'docker-compose.yml'))) { $OldDir } elseif ($Dir) { Get-FullPath $Dir } else { Join-Path $HOME 'xplocore' }
    Tell
    if ($Old) {
      Tell "It is brought up to date$(if ($OldVersion) { " from version $OldVersion" }). All data, files and passwords stay; a backup is made first."
      if (-not (Test-Same $OldDir $target)) { Tell "From now on the program is in $target$(if ($OldDir) { "; the old folder $OldDir is no longer used" })." }
    } else { Tell "XploCore is installed in $target" }
    if (-not (Ask 'Go on?')) { return }

    if ($Update -or -not $Here) {
      Get-Newest $target
      $more = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $target 'install.ps1'))
      if ($Yes) { $more += '-Yes' }
      if ($Port) { $more += '-Port', $Port }
      if ($Domain) { $more += '-Domain', $Domain }
      if ($Old) { $more += '-Project', $Old }
      if ($OldDir) { $more += '-From', $OldDir }
      $env:XPLOCORE_AGAIN = '1'
      try { & (Get-Process -Id $PID).Path @more } finally { Remove-Item Env:XPLOCORE_AGAIN }
      if (-not (Worked)) { Quit '' }
      return
    }
    Set-Location -LiteralPath $target

    if ($Domain -and $Domain -ne 'off' -and -not (Test-Running (Find-Container $Old 'https'))) {
      foreach ($n in 80, 443) { if (Test-Port $n) { Quit "-Domain needs port $n, and another program uses it (a web server?). Stop that one, or let it pass requests on to XploCore: see INSTALL.md" } }
    }
    Set-Settings
    $script:P = Val 'COMPOSE_PROJECT_NAME'
    foreach ($c in 'xplocore-app', 'xplocore-db') {
      $info = Look $c; $other = Get-Label $info 'project'
      if (-not $other -or $other -eq $P) { continue }
      if ($info.State.Running) { Quit "Another installation, ""$other"" in $(Get-Label $info 'project.working_dir'), is running under the same names. Stop it first, or continue that one with  -Project $other" }
      if (-not (Ask "The stopped installation ""$other"" holds the name $c. Remove this container? Its data stays.")) { Quit 'Nothing was changed.' }
      Dock rm $c | Out-Null
    }

    Step 'Building the program (a few minutes)'
    if ($OldApp) { Dock tag (Look $OldApp).Image xplocore:previous }
    Dock pull -q mariadb:lts | Out-Null
    & docker compose build --pull app
    if (-not (Worked)) { & docker compose build app }
    if (-not (Worked)) { Quit "The program could not be built.$(if ($OldApp) { ' The earlier version is still running and unchanged.' })" }

    if ($Old) {
      Step 'Making a backup'
      Open-Db
      if (Test-Running $OldApp) {
        Dock exec $OldApp test -f server/cli.js
        if (Worked) { Dock exec $OldApp node server/cli.js backup update | Out-Null }
        Dock stop $OldApp | Out-Null                       # nothing may be saved between the copy and the change
        $script:Stopped = $OldApp
      }
      # When the folder changes: the backups of the old one, together with the one the program has just made there.
      if ($OldDir -and -not (Test-Same $OldDir (Get-Location).ProviderPath) -and (Test-Path -LiteralPath (Join-Path $OldDir 'backups'))) {
        # A container copies them: where the files belong to the program's own user, nobody else may read them.
        New-Item -ItemType Directory -Force -Path 'backups' | Out-Null
        Dock run --rm --network none --entrypoint sh -v "$(Join-Path $OldDir 'backups'):/from" -v "$(Join-Path (Get-Location).ProviderPath 'backups'):/to" xplocore:latest -c 'for f in /from/*.gz; do [ ! -e $f ] || cp -p $f /to/ || exit 1; done' | Out-Null
        if (-not (Worked)) { Say "  The earlier backups stay in $(Join-Path $OldDir 'backups')" }
      }
      Save-Db
      Say "  $Saved"
    }

    Step 'Starting'
    $script:Stopped = ''
    $said = & { $ErrorActionPreference = 'Continue'; & docker compose up -d 2>&1 | ForEach-Object { "$_" } }
    if (-not (Worked) -or -not (Wait-App)) {
      $said | Select-Object -Last 20 | ForEach-Object { Say $_ }
      if ($OldApp) { Undo-Update }
      Dock compose logs --no-color --tail 40 | ForEach-Object { Say $_ }
      Quit 'XploCore does not start. The lines above say why.'
    }
    # Early versions left a database browser open to the whole network, signed in as root.
    if ((Find-Container $P 'phpmyadmin') -eq 'smartstock-phpmyadmin') { Dock rm -f smartstock-phpmyadmin | Out-Null; Say '  The database browser of the old version was open to everybody in the network; it was removed.' }
    Show-Result
  }

  $Tmp = Join-Path ([IO.Path]::GetTempPath()) "xplocore-$PID"
  $script:Saved = ''; $script:Stopped = ''; $script:Db = ''; $script:P = ''
  if ($env:XPLOCORE_TEST) { . $env:XPLOCORE_TEST; return }
  $before = Get-Location; $failed = $false
  New-Item -ItemType Directory -Force -Path $Tmp | Out-Null
  try { Start-Install } catch {
    $failed = $true
    if ($_.Exception -is [OperationCanceledException]) { if ($_.Exception.Message) { Write-Host ''; Write-Host "Stopped. $($_.Exception.Message)" -ForegroundColor Red } }
    else { Write-Host ''; Write-Host "Stopped by an error: $_" -ForegroundColor Red; Write-Host $_.ScriptStackTrace }
    if ($Stopped) { Dock start $Stopped | Out-Null; Write-Host 'The earlier version was started again.' }      # however it ends: it is not left switched off
  } finally {
    Set-Location $before
    Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($failed -and $PSCommandPath) { exit 1 }
}
