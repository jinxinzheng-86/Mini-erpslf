param([string]$Executable = (Join-Path $PSScriptRoot '../dist/StockFlow-0.1.0-win-x64/StockFlow.exe'))
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $Executable).Path
$env:STOCKFLOW_TEST_USER_DATA = Join-Path ([IO.Path]::GetTempPath()) ('stockflow-release-' + [guid]::NewGuid().ToString('N'))
$db = Join-Path $env:STOCKFLOW_TEST_USER_DATA 'data/stockflow.db'
function Start-And-Close-TestInstance {
  $process = Start-Process -FilePath $exe -PassThru
  try {
    for ($i = 0; $i -lt 45; $i++) {
      Start-Sleep -Seconds 1
      $process.Refresh()
      if ($process.HasExited) { throw "程序提前退出，退出码 $($process.ExitCode)" }
      if ((Test-Path -LiteralPath $db) -and $process.MainWindowHandle -ne 0) { break }
    }
    if (-not (Test-Path -LiteralPath $db)) { throw '未生成临时数据库' }
    if (-not $process.CloseMainWindow()) { throw '无法请求窗口正常关闭' }
    if (-not $process.WaitForExit(15000)) { throw '程序未在规定时间内退出' }
    if ($process.ExitCode -ne 0) { throw "退出码 $($process.ExitCode)" }
  } finally {
    if (-not $process.HasExited) { $process.Kill() }
    $process.Dispose()
  }
}
Start-And-Close-TestInstance
Write-Output "首次启动并退出成功。临时数据：$env:STOCKFLOW_TEST_USER_DATA"
$insertScript = @'
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.argv[1]);
db.exec("INSERT INTO items(id,code,name,type,opening_stock,reorder_level,created_at,updated_at) VALUES ('release-test','RELEASE-TEST','测试物料','RM',0,0,1,1)");
db.close();
'@
& node -e $insertScript $db
if ($LASTEXITCODE -ne 0) { throw '写入临时测试物料失败' }
Start-And-Close-TestInstance
$checkScript = @'
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.argv[1],{readOnly:true});
if(db.prepare('PRAGMA user_version').get().user_version!==6||!db.prepare("SELECT id FROM items WHERE id='release-test'").get())process.exit(1);
db.close();
'@
& node -e $checkScript $db
if ($LASTEXITCODE -ne 0) { throw '重启后数据库验证失败' }
Write-Output '重启、v6 版本及测试物料持久化验证成功。'
