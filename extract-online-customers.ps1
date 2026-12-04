param(
    [Parameter(Mandatory = $true)]
    [string]$Token
)

$phones = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
$pages = 1

for ($page = 1; $page -le $pages; $page++) {
    $uri = "https://tajanapi.sarakhs.ir/api/users?perpage=100&page=$page"
    $response = Invoke-RestMethod -Uri $uri -Headers @{ token = $Token }
    $pages = [int]$response.countOfPage

    foreach ($user in $response.data) {
        if ($user.role -eq 'user') {
            $phone = if ($user.phoneNumber) { [string]$user.phoneNumber } elseif ($user.username) { [string]$user.username } else { $null }
            if ($phone) {
                [void]$phones.Add($phone.Trim())
            }
        }
    }
}

$list = @($phones | Where-Object { $_ } | Sort-Object)
$list | Set-Content -Encoding UTF8 'a:\Nodejs\Pasmand\customer-phone-numbers.txt'
Write-Output "Saved=$($list.Count) Pages=$pages"
