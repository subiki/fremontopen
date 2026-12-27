# Register a daily user-only, offline review task on Jojo. No elevation or credentials.
[CmdletBinding()]
param([string]$Root = (Join-Path $env:LOCALAPPDATA 'FremontOpen\FargoReview'))
$ErrorActionPreference='Stop'
if ($env:COMPUTERNAME -ne 'JOJO' -or $env:USERNAME -ne 'jojo-operator') { throw 'Run on JOJO as jojo-operator only.' }
$existing=Get-ScheduledTask -TaskName 'FremontOpen-FargoReview' -ErrorAction SilentlyContinue
if ($existing) { throw 'Existing task needs review; refusing to overwrite.' }
New-Item -ItemType Directory -Path $Root -Force | Out-Null
$scriptPath=Join-Path $Root 'jojo-fargo-review.ps1'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'jojo-fargo-review.ps1') -Destination $scriptPath
# This local, reviewed script is created by the operator. No execution-policy override.
$action=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ('-NoProfile -NonInteractive -File "{0}" -Root "{1}"' -f $scriptPath,$Root)
$trigger=New-ScheduledTaskTrigger -Daily -At '06:15'
$principal=New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName 'FremontOpen-FargoReview' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Offline Dr. Cues candidate rating review only; never publishes or fetches provider data.'
