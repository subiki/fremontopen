# Offline Jojo review runner. No HTTP requests, credentials or publication.
[CmdletBinding()]
param([string]$Root = (Join-Path $env:LOCALAPPDATA 'FremontOpen\FargoReview'))
$ErrorActionPreference = 'Stop'
$inputRoot = Join-Path $Root 'input'
$reports = Join-Path $Root 'reports'
$statusFile = Join-Path $Root 'status.json'
$files = @('authorized-export.csv','reviewed-crosswalk.json','players-index.json')
function Write-Status([string]$State,[string]$Message) {
    [ordered]@{ state=$State; checked_at=[DateTime]::UtcNow.ToString('o'); message=$Message } |
        ConvertTo-Json | Set-Content -LiteralPath $statusFile -Encoding UTF8
}
function Name-Key($Value) { return (([string]$Value).Trim() -replace '\s+',' ').ToLowerInvariant() }
function Uuid-Key($Value) {
    $parsed=[Guid]::Empty
    if ([Guid]::TryParse([string]$Value,[ref]$parsed)) { return $parsed.ToString() }
    return ''
}
function Get-Day($Value) {
    $parsed=[datetime]::MinValue
    if ([datetime]::TryParseExact([string]$Value,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$parsed)) { return $parsed.Date }
    return $null
}
function Integer-Value($Value) {
    $number=0
    if ([string]$Value -match '^\d+$' -and [int]::TryParse([string]$Value,[ref]$number)) { return $number }
    return $null
}
New-Item -ItemType Directory -Path $Root,$reports,$inputRoot -Force | Out-Null
try {
    $paths = @($files | ForEach-Object {Join-Path $inputRoot $_})
    $missing = @($paths | Where-Object { -not (Test-Path -LiteralPath $_ -PathType Leaf) })
    if ($missing.Count) {
        Write-Status 'waiting_for_authorized_inputs' 'Awaiting authorized CSV, reviewed crosswalk and current player index. No provider calls.'
        return
    }
    $hash = (($paths | ForEach-Object { (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash }) -join '-')
    $sha=[Security.Cryptography.SHA256]::Create()
    try { $key = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($hash))).Replace('-','').ToLowerInvariant() } finally {$sha.Dispose()}
    $reportPath = Join-Path $reports ("review-$key.json")
    if (Test-Path -LiteralPath $reportPath) { Write-Status 'unchanged' 'Identical inputs already reviewed; no duplicate report.'; return }
    $rows = @(Import-Csv -LiteralPath $paths[0])
    $map = Get-Content -LiteralPath $paths[1] -Raw | ConvertFrom-Json
    $index = Get-Content -LiteralPath $paths[2] -Raw | ConvertFrom-Json
    if (-not $index.players -or $null -eq $map -or $rows.Count -eq 0) { throw 'Missing or empty input data' }
    foreach ($column in @('provider_id','name','state','rating','robustness','observed_at')) {
        if ($column -notin $rows[0].PSObject.Properties.Name) { throw "Missing required CSV column: $column" }
    }
    $mapped = @($map.PSObject.Properties | ForEach-Object { $_.Value })
    # Index once rather than scanning the roster for every source row.
    $rowCounts=@{}; $mapCounts=@{}; $localByUuid=@{}; $nameCounts=@{}; $numericOwners=@{}
    foreach($r in $rows){$id=[string]$r.provider_id; $rowCounts[$id]=1+[int]$rowCounts[$id]}
    foreach($entry in $mapped){$id=Uuid-Key $entry.fargo_id; if($id){$mapCounts[$id]=1+[int]$mapCounts[$id]}}
    foreach($p in $index.players){
        $id=Uuid-Key $p.fargo_id; $name=Name-Key $p.name
        $nameCounts[$name]=1+[int]$nameCounts[$name]
        if($id){
            if(-not $localByUuid.ContainsKey($id)){$localByUuid[$id]=[System.Collections.Generic.List[object]]::new()}
            $localByUuid[$id].Add($p)
        }
        if($p.fargo_numeric_id){
            $num=[string]$p.fargo_numeric_id
            if(-not $numericOwners.ContainsKey($num)){$numericOwners[$num]=[System.Collections.Generic.HashSet[string]]::new()}
            [void]$numericOwners[$num].Add($id)
        }
    }
    $selected = [System.Collections.Generic.List[object]]::new()
    $held = [System.Collections.Generic.List[object]]::new()
    foreach ($row in $rows) {
        $id = [string]$row.provider_id
        $entry = $map.PSObject.Properties[$id]
        $m = if ($entry) { $entry.Value } else { $null }
        $reason = $null
        if ($id -notmatch '^\d+$') { $reason='invalid_provider_id' }
        elseif ($rowCounts[$id] -ne 1) { $reason='duplicate_provider_id' }
        elseif (-not $m -or $m.reviewed -isnot [bool] -or -not $m.reviewed) { $reason='crosswalk_not_reviewed' }
        else {
            $uuid = Uuid-Key $m.fargo_id
            $local = $localByUuid[$uuid]
            $name = Name-Key $row.name
            $rating = Integer-Value $row.rating
            $robustness = Integer-Value $row.robustness
            $observed = Get-Day $row.observed_at
            if (-not $uuid -or $mapCounts[$uuid] -ne 1) { $reason='conflicting_crosswalk' }
            elseif ($local.Count -ne 1) { $reason='missing_or_duplicate_local_uuid' }
            elseif (-not $name -or $name -ne (Name-Key $m.name) -or $name -ne (Name-Key $local[0].name) -or
                $nameCounts[$name] -ne 1 -or
                -not ([string]$row.state).Trim() -or ([string]$row.state).Trim() -ne ([string]$m.state).Trim()) { $reason='identity_mismatch' }
            elseif (($local[0].fargo_numeric_id -and [string]$local[0].fargo_numeric_id -ne $id) -or ($numericOwners.ContainsKey($id) -and ($numericOwners[$id].Count -ne 1 -or -not $numericOwners[$id].Contains($uuid)))) { $reason='existing_numeric_id_conflict' }
            elseif ($null -eq $rating -or $rating -le 0 -or $rating -ge 1000 -or $null -eq $robustness) { $reason='invalid_rating_or_robustness' }
            else {
                $p = $local[0]
                $prev = [string]$p.fargo_updated_at
                $priorDay = if ($prev.Length -ge 10) {Get-Day $prev.Substring(0,10)} else { $null }
                $priorGames = Integer-Value $p.fargo_robustness
                if (-not $observed -or $observed -gt [datetime]::Today -or ($priorDay -and $observed -le $priorDay)) { $reason='missing_future_or_stale_observation' }
                elseif ($null -ne $priorGames -and $robustness -lt $priorGames) { $reason='robustness_decreased_review' }
                else {
                    $selected.Add([pscustomobject]@{ priority=if($priorDay){$priorDay}else{[datetime]::MinValue}; provider_id=$id; observed_at=$observed.ToString('yyyy-MM-dd'); previous_rating=$p.fargo; previous_robustness=$priorGames; player=[ordered]@{name=$p.name;fargo_id=$p.fargo_id;fargo_numeric_id=$id;rating=$rating;robustness=$robustness;observed_at=$observed.ToString('yyyy-MM-dd')} })
                }
            }
        }
        if ($reason) { $held.Add([ordered]@{provider_id=$id;reason=$reason}) }
    }
    $ordered = @($selected | Sort-Object priority,@{Expression={$_.player.name}})
    $batch = @($ordered | Select-Object -First 20 | Select-Object provider_id,observed_at,previous_rating,previous_robustness,player)
    $report = [ordered]@{mode='offline-review-only';source='Dr. Cues';input_sha256=$key;selected=@($batch);deferred=[Math]::Max(0,$ordered.Count-$batch.Count);held=$held.ToArray();import_rows=@($batch | ForEach-Object {$_.player})}
    $finalHash = (($paths | ForEach-Object { (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash }) -join '-')
    if ($finalHash -ne $hash) { throw 'Inputs changed during review; retry on the next run.' }
    $temp = "$reportPath.tmp"
    $report | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $temp -Encoding UTF8
    Move-Item -LiteralPath $temp -Destination $reportPath
    Write-Status 'review_ready' ("{0} proposed, {1} held, {2} deferred. No ratings changed." -f $batch.Count,$held.Count,$report.deferred)
} catch {
    Write-Status 'error' 'Input validation or local review failed; no ratings changed.'
    throw
}
