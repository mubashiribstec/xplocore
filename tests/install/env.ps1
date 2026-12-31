# The same check as env.sh for the Windows installer: what it writes into .env
# must be read back exactly, by itself and by docker compose. install.ps1 loads
# this file when XPLOCORE_TEST names it.
$folder = Join-Path ([IO.Path]::GetTempPath()) "xplocore-env-$PID"
New-Item -ItemType Directory -Path $folder | Out-Null
Push-Location $folder
function Test-Value($what, $got, $wanted) { if ($got -cne $wanted) { Write-Host "FAILED ${what}: got [$got], wanted [$wanted]"; exit 1 } }
$q = [string][char]34
[IO.File]::WriteAllText((Join-Path $folder '.env'), "# remark`nPLAIN=abc # why`nSINGLE='with # hash'`nDOUBLE=${q}quote \$q dollar \`$ back \\$q`nEMPTY=`n")
Test-Value 'PLAIN' (Val 'PLAIN') 'abc'
Test-Value 'SINGLE' (Val 'SINGLE') 'with # hash'
Test-Value 'DOUBLE' (Val 'DOUBLE') "quote $q dollar `$ back \"
Test-Value 'EMPTY' (Val 'EMPTY') ''
[IO.File]::WriteAllText((Join-Path $folder 'docker-compose.yml'), "services:`n  a:`n    image: x`n    environment:`n      V: `${KEY}`n")
$compose = Get-Command docker -ErrorAction SilentlyContinue
foreach ($v in 'simple123', 'with space', 'hash#inside #and after', "it's", 'dollar$HOME ${X}', "quote${q}s", "all ' $q `$ \ # of them", 'back\slash', "$([char]252)n$([char]239)code=&%") {
  Put 'KEY' $v; Put 'OTHER' 1
  Test-Value "[$v]" (Val 'KEY') $v
  if ($compose -and $v -notmatch '[^\x00-\x7F]') { Test-Value "compose [$v]" ((Dock compose config --format json) -join "`n" | ConvertFrom-Json).services.a.environment.V.Replace('$$', '$') $v }
}
Test-Value 'number of lines' ([string]@([IO.File]::ReadAllLines((Join-Path $folder '.env')) | Where-Object { $_ -like 'KEY=*' }).Count) '1'
Test-Value 'length of a secret' ([string](New-Secret).Length) '64'
Pop-Location
Remove-Item -Recurse -Force $folder
Write-Host "The .env file is written and read correctly (PowerShell $($PSVersionTable.PSVersion))."
