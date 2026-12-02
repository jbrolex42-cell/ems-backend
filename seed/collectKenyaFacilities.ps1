
$ErrorActionPreference = "Stop"

$uri = "https://nhfr.dha.go.ke/api/"

$query = @'
query SearchFacilities($filters: FacilityFilterInput!) {
  searchFacilities(filters: $filters) {
    page
    pageSize
    totalMatches
    data {
      registrationNumber
      fidCode
      frCode
      officialName
      facilityOwnership
      regulatoryOperationalStatus {
        operationalStatus
        operationalStatusReason
      }
      address {
        county
        subCounty
        town
      }
      kephLevel
      facilityType
    }
  }
}
'@

$headers = @{
    Accept = "application/json"
    "apollo-require-preflight" = "true"
    "x-apollo-operation-name" = "true"
}

$pageSize = 500
$page = 0
$totalMatches = 0
$allRecords = [System.Collections.Generic.List[object]]::new()

while ($true) {

    Write-Host "Downloading page $($page + 1)..." -ForegroundColor Cyan

    $payload = @{
        operationName = "SearchFacilities"
        variables = @{
            filters = @{
                page = "$page"
                pageSize = "$pageSize"
            }
        }
        query = $query
    }

    $response = Invoke-RestMethod `
        -Uri $uri `
        -Method POST `
        -Headers $headers `
        -ContentType "application/json" `
        -Body ($payload | ConvertTo-Json -Depth 20) `
        -TimeoutSec 90

    $result = $response.data.searchFacilities

    if (!$result) {
        throw "Registry returned no facility data on page $page"
    }

    $totalMatches = [int]$result.totalMatches

    foreach ($record in $result.data) {
        $allRecords.Add($record)
    }

    Write-Host "Downloaded $($allRecords.Count) of $totalMatches"

    if ($allRecords.Count -ge $totalMatches -or
        $result.data.Count -eq 0) {
        break
    }

    $page++
    Start-Sleep -Milliseconds 400
}

# Classify the healthcare facility types.
$selected = foreach ($record in $allRecords) {

    $facilityType = [string]$record.facilityType

    $category = switch -Regex ($facilityType) {
        'HOSPITAL' {
            'hospital'
            break
        }
        'NURSING HOME' {
            'nursing_home'
            break
        }
        'MATERNITY HOME' {
            'maternity'
            break
        }
        'MEDICAL CENT(RE|ER)' {
            'medical_centre'
            break
        }
        'HEALTH CENT(RE|ER)|COMPREHENSIVE CENT(RE|ER)' {
            'health_centre'
            break
        }
        'DISPENSARY' {
            'dispensary'
            break
        }
        'CLINIC' {
            'clinic'
            break
        }
        default {
            $null
        }
    }

    if ($category) {
        [PSCustomObject]@{
            registrationNumber = $record.registrationNumber
            fidCode = $record.fidCode
            frCode = $record.frCode
            officialName = $record.officialName
            facilityOwnership = $record.facilityOwnership
            kephLevel = $record.kephLevel
            facilityType = $record.facilityType
            facilityCategory = $category
            regulatoryOperationalStatus = $record.regulatoryOperationalStatus
            address = $record.address
        }
    }
}

# Remove duplicate registration numbers without deleting any
# existing records from your database.
$selected = @(
    $selected |
    Group-Object registrationNumber |
    ForEach-Object { $_.Group[0] }
)

$dataDirectory = Join-Path (Get-Location) "data"

New-Item -ItemType Directory -Force $dataDirectory | Out-Null

$jsonPath = Join-Path $dataDirectory "kenya-healthcare-facilities.json"
$csvPath = Join-Path $dataDirectory "kenya-healthcare-facilities.csv"

$selected |
    ConvertTo-Json -Depth 20 |
    Set-Content -Path $jsonPath -Encoding UTF8

$selected |
    Select-Object registrationNumber, officialName, facilityCategory,
        facilityType, kephLevel, facilityOwnership,
        @{Name="county";Expression={$_.address.county}},
        @{Name="status";Expression={$_.regulatoryOperationalStatus.operationalStatus}} |
    Export-Csv -Path $csvPath -NoTypeInformation -Encoding UTF8

Write-Host "`nCOLLECTION COMPLETE" -ForegroundColor Green
Write-Host "Registry records: $($allRecords.Count)"
Write-Host "Selected healthcare facilities: $($selected.Count)"
Write-Host "JSON: $jsonPath"
Write-Host "CSV: $csvPath"

Write-Host "`nFACILITY CATEGORY COUNTS" -ForegroundColor Cyan

$selected |
    Group-Object facilityCategory |
    Sort-Object Name |
    Select-Object Name, Count |
    Format-Table -AutoSize

Write-Host "`nOPERATIONAL STATUS COUNTS" -ForegroundColor Cyan

$selected |
    Group-Object {
        if ($_.regulatoryOperationalStatus.operationalStatus) {
            $_.regulatoryOperationalStatus.operationalStatus
        } else {
            "UNKNOWN"
        }
    } |
    Select-Object Name, Count |
    Format-Table -AutoSize
