$ErrorActionPreference='Stop'
$root=Join-Path $env:TEMP ("jojo-fargo-test-"+[guid]::NewGuid().ToString("N"))
$inputRoot=Join-Path $root 'input'
$worker=Join-Path $PSScriptRoot '../scripts/jojo-fargo-review.ps1'
New-Item -ItemType Directory -Path $inputRoot -Force | Out-Null
& $worker -Root $root
if((Get-Content "$root/status.json" -Raw | ConvertFrom-Json).state -ne 'waiting_for_authorized_inputs'){throw 'Missing-input behavior failed'}
$today=(Get-Date).ToString('yyyy-MM-dd')
$rows=@(); $maps=[ordered]@{}; $players=@()
for($i=1;$i -le 25;$i++){
    $id=[string]$i; $key=[guid]::NewGuid().ToString(); $name="Synthetic Player $i"
    $rows += [pscustomobject]@{provider_id=$id;name=$name;state='WA';rating='510';robustness='1500';observed_at=$today}
    $maps[$id]=@{reviewed=$true;name=$name;state='WA';fargo_id=$key}
    $players += @{name=$name;fargo_id=$key;fargo=500;fargo_robustness='1000';fargo_updated_at=(Get-Date).AddDays( -100 + $i ).ToString('yyyy-MM-dd')}
}
$rows[22].state='OK'
$rows[23].robustness='999'
$maps['25'].reviewed=$false
$rows | Export-Csv -NoTypeInformation -LiteralPath "$inputRoot/authorized-export.csv"
$maps | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 "$inputRoot/reviewed-crosswalk.json"
@{players=$players} | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 "$inputRoot/players-index.json"
& $worker -Root $root
$report=Get-ChildItem "$root/reports/*.json" | Get-Content -Raw | ConvertFrom-Json
if($report.selected.Count -ne 20 -or $report.held.Count -ne 3 -or $report.deferred -ne 2 -or $report.selected[0].player.name -ne 'Synthetic Player 1'){throw 'Unexpected batch'}
if(($report.held.reason -join ',') -ne 'identity_mismatch,robustness_decreased_review,crosswalk_not_reviewed'){throw 'Unexpected hold reasons'}
if($report.selected[0].player.fargo_id -ne $players[0].fargo_id){throw 'UUID not preserved'}
& $worker -Root $root
if((Get-Content "$root/status.json" -Raw | ConvertFrom-Json).state -ne 'unchanged'){throw 'Identical input not deduplicated'}
if(@(Get-ChildItem "$root/reports/*.json").Count -ne 1){throw 'Duplicate report'}
'PASS: no-input, 20 proposals, 3 holds, 2 deferred, UUID, repeat'
