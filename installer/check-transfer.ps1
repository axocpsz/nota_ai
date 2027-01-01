param([string]$Name = 'Piano-CRNN')
# Invoke the transfer method in the actual .NET Framework executable under Windows PowerShell.
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:RUNNER_TEMP ("Nota test " + [guid]::NewGuid())
$online = Join-Path $root 'online'
$offline = Join-Path $root 'offline'
$binary = (Resolve-Path "weights\Nota-$Name-Setup-x64.exe").Path
$type = [Reflection.Assembly]::LoadFrom($binary).GetType('WeightInstaller', $true)
$hash = $type.GetField('Hash', [Reflection.BindingFlags]'Static,NonPublic').GetRawConstantValue()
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
    $image.Save((Join-Path $PWD "$Name-installer.png"), [Drawing.Imaging.ImageFormat]::Png)
    $image.Dispose()
} finally {
    $window.Dispose()
}
