Add-Type -AssemblyName System.Drawing

$outIco = Join-Path $PSScriptRoot "komadeck.ico"
$sizes = @(16, 32, 48, 256)
$pngDatas = New-Object System.Collections.Generic.List[byte[]]

foreach ($sz in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [float]($sz * 0.06)
    $span = [float]($sz - 2 * $pad)
    $rect = New-Object System.Drawing.RectangleF($pad, $pad, $span, $span)
    $r = [float]($sz * 0.22)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc($rect.X, $rect.Y, $r * 2, $r * 2, 180, 90)
    $path.AddArc($rect.Right - $r * 2, $rect.Y, $r * 2, $r * 2, 270, 90)
    $path.AddArc($rect.Right - $r * 2, $rect.Bottom - $r * 2, $r * 2, $r * 2, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $r * 2, $r * 2, $r * 2, 90, 90)
    $path.CloseFigure()

    $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 9, 9, 11))
    $g.FillPath($bgBrush, $path)
    $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 255, 255, 255), [math]::Max(1.0, $sz * 0.06))
    $g.DrawPath($borderPen, $path)

    # KomaDeck frame + white play square accent
    $fx = [float]($sz * 0.23)
    $fy = [float]($sz * 0.29)
    $fw = [float]($sz * 0.54)
    $fh = [float]($sz * 0.42)
    $framePen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, [math]::Max(1.0, $sz * 0.07))
    $g.DrawRectangle($framePen, $fx, $fy, $fw, $fh)
    $sqBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $g.FillRectangle($sqBrush, $fx + $fw * 0.14, $fy + $fh * 0.24, $fw * 0.34, $fh * 0.52)

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngDatas.Add($ms.ToArray())
    $ms.Dispose()
    $g.Dispose()
    $bmp.Dispose()
}

$fs = [System.IO.File]::Create($outIco)
$bw = New-Object System.IO.BinaryWriter($fs)
# ICONDIR header
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$sizes.Count)

$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $sz = $sizes[$i]
    $data = $pngDatas[$i]
    $bw.Write([byte]($(if ($sz -eq 256) { 0 } else { $sz })))
    $bw.Write([byte]($(if ($sz -eq 256) { 0 } else { $sz })))
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]32)
    $bw.Write([uint32]$data.Length)
    $bw.Write([uint32]$offset)
    $offset += $data.Length
}
foreach ($d in $pngDatas) { $bw.Write($d) }
$bw.Close()
$fs.Close()
Write-Output "Generated $outIco"
