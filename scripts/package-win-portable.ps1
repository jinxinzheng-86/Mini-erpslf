param(
  [string]$OutputDirectory = (Join-Path $PSScriptRoot '../dist/StockFlow-0.1.0-win-x64')
)
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$runtime = Join-Path $project 'node_modules/electron/dist'
$output = [System.IO.Path]::GetFullPath($OutputDirectory)
$dist = [System.IO.Path]::GetFullPath((Join-Path $project 'dist'))
if (-not $output.StartsWith($dist + [System.IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
  throw '发行目录必须位于项目 dist 目录内。'
}
if (Test-Path -LiteralPath $output) { throw "发行目录已存在，请先检查：$output" }
if (-not (Test-Path -LiteralPath (Join-Path $project 'out/main/index.js'))) { throw '请先运行项目构建。' }
New-Item -ItemType Directory -Path $output | Out-Null
Get-ChildItem -LiteralPath $runtime -Force | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination $output -Recurse
}
Move-Item -LiteralPath (Join-Path $output 'electron.exe') -Destination (Join-Path $output 'StockFlow.exe')
$app = Join-Path $output 'resources/app'
New-Item -ItemType Directory -Path $app -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $project 'out') -Destination $app -Recurse
$toolkit = Join-Path $app 'node_modules/@electron-toolkit'
New-Item -ItemType Directory -Path $toolkit -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $project 'node_modules/@electron-toolkit/utils') -Destination $toolkit -Recurse
Copy-Item -LiteralPath (Join-Path $project 'WINDOWS-使用说明.md') -Destination $output
@{ name = 'stockflow'; productName = 'StockFlow'; version = '0.1.0'; main = 'out/main/index.js' } |
  ConvertTo-Json | Set-Content -LiteralPath (Join-Path $app 'package.json') -Encoding UTF8
Write-Output "发行目录：$output"
