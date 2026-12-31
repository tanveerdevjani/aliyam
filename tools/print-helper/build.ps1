# Builds the print helper with the C# compiler that ships with Windows. No installs needed.
# The result goes into the POS web app, which offers it as a download and ships it in the EXE/MSI.
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$outDir = Join-Path $root "apps\web-pos\public\downloads"
New-Item -ItemType Directory -Force $outDir | Out-Null
$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:winexe /optimize+ /platform:anycpu "/out:$outDir\AliyamPrintHelper.exe" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll `
  (Join-Path $PSScriptRoot "AliyamPrintHelper.cs")
if ($LASTEXITCODE -ne 0) { throw "Build failed" }
Write-Host "Built $outDir\AliyamPrintHelper.exe"
