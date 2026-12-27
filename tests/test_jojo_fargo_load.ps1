$ErrorActionPreference='Stop'
$root=Join-Path $env:TEMP ("jojo-fargo-load-"+[guid]::NewGuid().ToString("N"))
$inputRoot=Join-Path $root input
New-Item -ItemType Directory -Path $inputRoot -Force | Out-Null
$rows=[System.Collections.Generic.List[object]]::new()
$players=[System.Collections.Generic.List[object]]::new()
$mappings=[ordered]@{}
$today=(Get-Date).ToString('yyyy-MM-dd')
for($i=1;$i -le 5000;$i++){
 $id=[string]$i; $uid=[guid]::NewGuid().ToString(); $name="Synthetic Player $i"
 $rows.Add([pscustomobject]@{provider_id=$id;name=$name;state='WA';rating='510';robustness='1500';observed_at=$today})
 $players.Add(@{name=$name;fargo_id=$uid;fargo=500;fargo_robustness='1000'})
 $mappings[$id]=@{reviewed=$true;name=$name;state='WA';fargo_id=$uid}
}
$rows | Export-Csv -NoTypeInformation -LiteralPath "$inputRoot/authorized-export.csv"
$mappings | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 "$inputRoot/reviewed-crosswalk.json"
@{players=$players.ToArray()} | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 "$inputRoot/players-index.json"
$elapsed=Measure-Command { & (Join-Path $PSScriptRoot '../scripts/jojo-fargo-review.ps1') -Root $root }
$report=Get-ChildItem "$root/reports/*.json" | Get-Content -Raw | ConvertFrom-Json
if($report.selected.Count -ne 20 -or $report.deferred -ne 4980 -or $report.held.Count -ne 0){throw 'Load test failed'}
if(-not $report.selected[0].player.fargo_numeric_id){throw 'Numeric ID missing'}
"PASS: 5000 local rows, 20 selected, 4980 deferred, no network, $([Math]::Round($elapsed.TotalSeconds,2)) seconds."
