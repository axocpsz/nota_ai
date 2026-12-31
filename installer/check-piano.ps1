# Invoke the transfer method in the actual .NET Framework executable under Windows PowerShell.
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:RUNNER_TEMP ("Nota piano " + [guid]::NewGuid())
$online = Join-Path $root 'piano_transcription.onnx'
$offline = Join-Path $root 'import.onnx'
$hash = '0e451a3dc04c4eba1b7ba980264ccaeafe45b115252d3d5892bbc5764c45356e'
$binary = (Resolve-Path 'weights\Nota-Piano-CRNN-Setup-x64.exe').Path
$type = [Reflection.Assembly]::LoadFrom($binary).GetType('WeightInstaller', $true)
$transfer = $type.GetMethod('Transfer', [Reflection.BindingFlags]'Static,NonPublic')
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::SystemDefault
$timeout = [Threading.CancellationTokenSource]::new([TimeSpan]::FromMinutes(4))
$progress = [System.Progress[int]]::new()
New-Item -ItemType Directory $root | Out-Null
try {
    foreach ($target in @($online, $offline)) {
        $source = $null
        if ($target -eq $offline) { $source = $online.PSObject.BaseObject }
        $task = $transfer.Invoke($null, [object[]]@($source, [string]$target, $progress, $timeout.Token))
        $null = $task.GetAwaiter().GetResult()
        if ((Get-FileHash -LiteralPath $target).Hash -ne $hash) { throw 'Incorrect checkpoint hash' }
        Write-Host "Verified $target"
    }
    if ((Get-ChildItem $root).Count -ne 2) { throw 'Unexpected temporary files' }
} finally {
    $timeout.Dispose()
    Remove-Item -LiteralPath $root -Recurse -Force
}

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$window = [Activator]::CreateInstance($type, $true)
try {
    $window.Show()
    $image = [Drawing.Bitmap]::new($window.Width, $window.Height)
    $window.DrawToBitmap($image, [Drawing.Rectangle]::new(0, 0, $image.Width, $image.Height))
    $image.Save((Join-Path $PWD 'piano-installer.png'), [Drawing.Imaging.ImageFormat]::Png)
    $image.Dispose()
} finally {
    $window.Dispose()
}
