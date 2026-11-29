# 捞小智 · Office / WPS 连接（Windows PowerShell 5.1，单线程 STA）
#   捞小智（core/office.js）开一个常驻的 PowerShell 跑这个文件：一行一个 JSON 请求进来，一行「@@R {json}」回去
#   直接接到老师电脑上「正开着」的 Word / Excel / PowerPoint（或者 WPS 文字 / 表格 / 演示）：改的就是老师眼前这份，改完马上看得到
#   · 读：段落 / 表格、单元格的值和公式、每页幻灯片上的形状和文字
#   · 改：一组「操作」（替换文字、改段落、插表格、写单元格、加图表、加幻灯片……）按顺序做；Word 的改动合成一步，Ctrl+Z 一次撤回
#   · 第一次改某个文档前，先在 backupDir 里存一份副本（Excel、PPT 的改动没法 Ctrl+Z 撤回，靠它找回）
#   · run：执行一段 PowerShell（$app、$doc / $wb / $ws / $pres 都准备好了），给复杂的活用；捞小智那边会先问老师
#   所有输出都走 @@R 那一行；别的输出（COM 的返回值等）一律丢掉，免得把协议弄乱
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
# 不走控制台的编码（中文 Windows 默认是 GBK，没有控制台时设编码还会报错）：直接按 UTF-8 读写标准输入输出
$OUT = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput(), $utf8)
$OUT.AutoFlush = $true
$IN = New-Object System.IO.StreamReader ([Console]::OpenStandardInput(), $utf8)

$PROG = @{
  word  = @{ office = @('Word.Application');       wps = @('KWPS.Application', 'WPS.Application') }
  excel = @{ office = @('Excel.Application');      wps = @('KET.Application', 'ET.Application') }
  ppt   = @{ office = @('PowerPoint.Application'); wps = @('KWPP.Application', 'WPP.Application') }
}
$NAMES = @{ word = 'Word'; excel = 'Excel'; ppt = 'PowerPoint' }
$WPSNAMES = @{ word = 'WPS 文字'; excel = 'WPS 表格'; ppt = 'WPS 演示' }
$backedUp = @{}

function Send($obj) {
  $s = ConvertTo-Json -InputObject $obj -Depth 10 -Compress
  $OUT.WriteLine('@@R ' + $s)
}

function L { return New-Object System.Collections.ArrayList }
function Add($list, $x) { [void]$list.Add($x) }
function Cut($s, $n) { if ($null -eq $s) { return '' }; $t = [string]$s; if ($t.Length -gt $n) { return $t.Substring(0, $n) + '…' }; return $t }
function HasKey($o, $k) { return ($null -ne $o) -and ($o.PSObject.Properties.Name -contains $k) -and ($null -ne $o.$k) }
function Get($o, $k, $d) { if (HasKey $o $k) { return $o.$k }; return $d }

function Installed($id) { return Test-Path ("Registry::HKEY_CLASSES_ROOT\" + $id + "\CLSID") }

function Ids($kind, $prefer) {
  $p = $PROG[$kind]
  if ($prefer -eq 'wps') { return @($p.wps + $p.office) }
  return @($p.office + $p.wps)
}

function Running($kind, $prefer) {
  foreach ($id in (Ids $kind $prefer)) {
    try { $a = [Runtime.InteropServices.Marshal]::GetActiveObject($id); if ($null -ne $a) { return @{ app = $a; id = $id } } } catch { }
  }
  return $null
}

function Brand($id, $kind) { if ($id -match '^(K?WPS|K?ET|K?WPP)\.') { return $WPSNAMES[$kind] }; return $NAMES[$kind] }

function App($kind, $prefer, $launch) {
  $r = Running $kind $prefer
  if ($null -ne $r) { return $r }
  if (-not $launch) { throw ($NAMES[$kind] + ' / ' + $WPSNAMES[$kind] + ' 都没开着：先打开文件，或者让我打开') }
  foreach ($id in (Ids $kind $prefer)) {
    if (-not (Installed $id)) { continue }
    try {
      $a = New-Object -ComObject $id
      if ($kind -eq 'ppt') { try { $a.Visible = -1 } catch { } } else { try { $a.Visible = $true } catch { } }
      return @{ app = $a; id = $id }
    } catch { }
  }
  throw ('这台电脑上没装 ' + $NAMES[$kind] + '，也没装 ' + $WPSNAMES[$kind])
}

function Doc($kind, $a) {
  $app = $a.app
  if ($kind -eq 'word') { if ($app.Documents.Count -lt 1) { throw ((Brand $a.id $kind) + ' 里没有打开的文档') }; return $app.ActiveDocument }
  if ($kind -eq 'excel') { if ($app.Workbooks.Count -lt 1) { throw ((Brand $a.id $kind) + ' 里没有打开的表格') }; return $app.ActiveWorkbook }
  if ($app.Presentations.Count -lt 1) { throw ((Brand $a.id $kind) + ' 里没有打开的演示文稿') }
  try { return $app.ActivePresentation } catch { return $app.Presentations.Item(1) }
}

# 按文件名找已经开着的那份（老师说「把 xx.docx 里……」）；找到就切到它
function PickDoc($kind, $a, $name) {
  if (-not $name) { return (Doc $kind $a) }
  $col = if ($kind -eq 'word') { $a.app.Documents } elseif ($kind -eq 'excel') { $a.app.Workbooks } else { $a.app.Presentations }
  for ($i = 1; $i -le $col.Count; $i++) {
    $d = $col.Item($i)
    if ($d.Name -eq $name -or $d.FullName -eq $name -or $d.Name -like ('*' + $name + '*')) {
      try { if ($kind -eq 'ppt') { $d.Windows.Item(1).Activate() } else { [void]$d.Activate() } } catch { }
      return $d
    }
  }
  throw ('没打开叫「' + $name + '」的文件')
}

function Color($hex) {
  # #RRGGBB → Office 的颜色数（BGR）
  $h = ([string]$hex).TrimStart('#')
  if ($h.Length -ne 6) { throw ('颜色要写成 #RRGGBB：' + $hex) }
  $r = [Convert]::ToInt32($h.Substring(0, 2), 16); $g = [Convert]::ToInt32($h.Substring(2, 2), 16); $b = [Convert]::ToInt32($h.Substring(4, 2), 16)
  return $r + 256 * $g + 65536 * $b
}

function Backup($kind, $d, $dir) {
  if (-not $dir) { return $null }
  $key = [string]$d.FullName
  if ($backedUp.ContainsKey($key)) { return $backedUp[$key] }
  try {
    if (-not (Test-Path $dir)) { [void](New-Item -ItemType Directory -Path $dir -Force) }
    $stamp = Get-Date -Format 'MMdd-HHmmss'
    $base = [IO.Path]::GetFileNameWithoutExtension([string]$d.Name)
    $ext = [IO.Path]::GetExtension([string]$d.Name)
    if (-not $ext) { $ext = @{ word = '.docx'; excel = '.xlsx'; ppt = '.pptx' }[$kind] }
    $f = Join-Path $dir ($base + '-改之前-' + $stamp + $ext)
    if ($kind -eq 'word') { [void]$d.Content.ExportFragment($f, 16) } else { [void]$d.SaveCopyAs($f) }
    $backedUp[$key] = $f
    return $f
  } catch { $backedUp[$key] = ''; return '' }
}

# ---------------------------------------------------------------- 看
function Status($req) {
  $out = @{}
  foreach ($k in @('word', 'excel', 'ppt')) {
    $inst = L
    foreach ($id in ($PROG[$k].office + $PROG[$k].wps)) { if (Installed $id) { Add $inst (Brand $id $k) } }
    $info = @{ installed = @($inst | Select-Object -Unique); running = $null; docs = (L) }
    $r = Running $k (Get $req.args 'prefer' 'office')
    if ($null -ne $r) {
      $info.running = Brand $r.id $k
      try {
        $col = if ($k -eq 'word') { $r.app.Documents } elseif ($k -eq 'excel') { $r.app.Workbooks } else { $r.app.Presentations }
        $act = ''
        try { $act = if ($k -eq 'word') { $r.app.ActiveDocument.FullName } elseif ($k -eq 'excel') { $r.app.ActiveWorkbook.FullName } else { $r.app.ActivePresentation.FullName } } catch { }
        for ($i = 1; $i -le [Math]::Min($col.Count, 20); $i++) { $d = $col.Item($i); Add $info.docs @{ name = [string]$d.Name; path = [string]$d.FullName; active = ([string]$d.FullName -eq $act); saved = [bool]$d.Saved } }
      } catch { }
    }
    $out[$k] = $info
  }
  return $out
}

function ReadWord($d, $a) {
  $from = [int](Get $a 'from' 1); $count = [int](Get $a 'count' 80)
  $n = $d.Paragraphs.Count
  $paras = L
  $to = [Math]::Min($n, $from + $count - 1)
  for ($i = $from; $i -le $to; $i++) {
    $p = $d.Paragraphs.Item($i)
    $st = ''; try { $st = [string]$p.Range.Style.NameLocal } catch { try { $st = [string]$p.Style } catch { } }
    $t = ([string]$p.Range.Text).TrimEnd("`r", "`n", [char]7)
    $row = @{ i = $i; text = (Cut $t 300) }
    if ($st -and $st -notmatch '^(正文|Normal)$') { $row.style = $st }
    try { if ($p.Range.Information(12)) { $row.in_table = $true } } catch { }
    Add $paras $row
  }
  $tables = L
  for ($t = 1; $t -le [Math]::Min($d.Tables.Count, 10); $t++) {
    $tb = $d.Tables.Item($t); $rows = L
    for ($r = 1; $r -le [Math]::Min($tb.Rows.Count, 12); $r++) {
      $cells = L
      for ($c = 1; $c -le [Math]::Min($tb.Columns.Count, 10); $c++) { try { Add $cells ((([string]$tb.Cell($r, $c).Range.Text).TrimEnd("`r", "`n", [char]7))) } catch { Add $cells '' } }
      Add $rows $cells
    }
    Add $tables @{ table = $t; rows = $tb.Rows.Count; cols = $tb.Columns.Count; first_rows = $rows }
  }
  $sel = ''; try { $sel = Cut ([string]$d.Application.Selection.Text) 300 } catch { }
  $pages = 0; try { $pages = $d.ComputeStatistics(2) } catch { }
  return @{ name = [string]$d.Name; path = [string]$d.FullName; paragraphs_total = $n; pages = $pages; shown = "$from-$to"; paragraphs = $paras; tables = $tables; selection = $sel }
}

function Sheet($wb, $name) {
  if ($name) { try { return $wb.Worksheets.Item([string]$name) } catch { throw ('没有叫「' + $name + '」的工作表') } }
  return $wb.ActiveSheet
}

function Grid($v, $rows, $cols) {
  # COM 的二维数组（下标从 1 开始）/ 单个值 → 一行一行的数组
  $out = L
  if ($v -is [System.Array]) {
    for ($r = 1; $r -le $rows; $r++) { $line = L; for ($c = 1; $c -le $cols; $c++) { Add $line $v[$r, $c] }; Add $out $line }
  } else { $line = L; Add $line $v; Add $out $line }
  return $out
}

function ReadExcel($wb, $a) {
  $ws = Sheet $wb (Get $a 'sheet' $null)
  $used = $ws.UsedRange
  $addr = Get $a 'range' $null
  if (-not $addr) {
    $r = [Math]::Min($used.Rows.Count, 60); $c = [Math]::Min($used.Columns.Count, 20)
    $rng = $ws.Range($used.Cells.Item(1, 1), $used.Cells.Item($r, $c))
  } else { $rng = $ws.Range([string]$addr) }
  $rows = $rng.Rows.Count; $cols = $rng.Columns.Count
  if ($rows * $cols -gt 2000) { throw ('一次最多看 2000 个格子，这个范围有 ' + ($rows * $cols) + ' 个：缩小范围') }
  $vals = Grid $rng.Value2 $rows $cols
  $fx = Grid $rng.Formula $rows $cols
  $formulas = L
  for ($r = 0; $r -lt $rows; $r++) { for ($c = 0; $c -lt $cols; $c++) { $f = [string]$fx[$r][$c]; if ($f.StartsWith('=')) { Add $formulas @{ cell = [string]$rng.Cells.Item($r + 1, $c + 1).Address($false, $false); formula = $f } } } }
  $sheets = L; for ($i = 1; $i -le $wb.Worksheets.Count; $i++) { Add $sheets ([string]$wb.Worksheets.Item($i).Name) }
  $sel = ''; try { $sel = [string]$wb.Application.Selection.Address($false, $false) } catch { }
  return @{ name = [string]$wb.Name; path = [string]$wb.FullName; sheets = $sheets; sheet = [string]$ws.Name; used = [string]$used.Address($false, $false); range = [string]$rng.Address($false, $false); values = $vals; formulas = $formulas; selection = $sel }
}

function ShapeInfo($sh, $idx) {
  $o = @{ i = $idx; name = [string]$sh.Name; left = [Math]::Round($sh.Left); top = [Math]::Round($sh.Top); width = [Math]::Round($sh.Width); height = [Math]::Round($sh.Height) }
  try { if ($sh.HasTextFrame -and $sh.TextFrame.HasText) { $o.text = Cut ([string]$sh.TextFrame.TextRange.Text).Replace("`r", "`n") 400 } } catch { }
  try { if ($sh.Type -eq 14) { $o.placeholder = [int]$sh.PlaceholderFormat.Type } } catch { }
  try { if ($sh.Type -eq 13) { $o.kind = 'picture' } elseif ($sh.HasTable) { $o.kind = 'table' } elseif ($sh.HasChart) { $o.kind = 'chart' } } catch { }
  return $o
}

function ReadPpt($p, $a) {
  $from = [int](Get $a 'from' 1); $count = [int](Get $a 'count' 30)
  $n = $p.Slides.Count; $to = [Math]::Min($n, $from + $count - 1)
  $slides = L
  for ($i = $from; $i -le $to; $i++) {
    $s = $p.Slides.Item($i); $shapes = L
    for ($k = 1; $k -le $s.Shapes.Count; $k++) { Add $shapes (ShapeInfo $s.Shapes.Item($k) $k) }
    $notes = ''; try { $notes = Cut ([string]$s.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text) 300 } catch { }
    Add $slides @{ slide = $i; layout = [int]$s.Layout; shapes = $shapes; notes = $notes }
  }
  $cur = 0; try { $cur = $p.Application.ActiveWindow.View.Slide.SlideIndex } catch { }
  return @{ name = [string]$p.Name; path = [string]$p.FullName; slides_total = $n; shown = "$from-$to"; width = $p.PageSetup.SlideWidth; height = $p.PageSetup.SlideHeight; slides = $slides; current_slide = $cur }
}

# ---------------------------------------------------------------- 改：Word
function WRange($d, $op) {
  if (HasKey $op 'find') {
    $r = $d.Content
    $f = $r.Find; $f.ClearFormatting()
    if (-not $f.Execute([string]$op.find)) { throw ('文档里没找到「' + $op.find + '」') }
    return $r
  }
  $a = [int](Get $op 'from' (Get $op 'index' 1)); $b = [int](Get $op 'to' $a)
  $n = $d.Paragraphs.Count
  if ($a -lt 1 -or $b -gt $n -or $b -lt $a) { throw ('段落编号不对：文档一共 ' + $n + ' 段') }
  return $d.Range($d.Paragraphs.Item($a).Range.Start, $d.Paragraphs.Item($b).Range.End)
}

function FontSet($font, $op) {
  # 真 = -1（Office 的 True / msoTrue），假 = 0；Word、Excel、PPT 都认
  if (HasKey $op 'bold') { $font.Bold = $(if ($op.bold) { -1 } else { 0 }) }
  if (HasKey $op 'italic') { $font.Italic = $(if ($op.italic) { -1 } else { 0 }) }
  if (HasKey $op 'underline') {
    # 下划线三家的数不一样：Word 单线 = 1、Excel 单线 = 2（没有 = -4142）、PPT = -1 / 0
    if ($op.underline) { try { $font.Underline = 1 } catch { try { $font.Underline = 2 } catch { $font.Underline = -1 } } }
    else { try { $font.Underline = 0 } catch { $font.Underline = -4142 } }
  }
  if (HasKey $op 'size') { $font.Size = [double]$op.size }
  if (HasKey $op 'font') { $font.Name = [string]$op.font; try { $font.NameFarEast = [string]$op.font } catch { } }
  if (HasKey $op 'color') { $font.Color = Color $op.color }
}

$ALIGN = @{ left = 0; center = 1; right = 2; justify = 3 }

function SetParaText($d, $i, $text) {
  $r = $d.Paragraphs.Item($i).Range
  $end = $r.End - 1; if ($end -lt $r.Start) { $end = $r.Start }
  $t = $d.Range($r.Start, $end)
  $t.Text = ([string]$text).Replace("`r`n", "`r").Replace("`n", "`r")
}

function WordOp($d, $op) {
  switch ([string]$op.op) {
    'replace' {
      $txt = [string]$d.Content.Text
      $cnt = ([regex]::Matches($txt, [regex]::Escape([string]$op.find))).Count
      if ($cnt -eq 0) { throw ('文档里没找到「' + $op.find + '」') }
      $f = $d.Content.Find; $f.ClearFormatting(); $f.Replacement.ClearFormatting()
      $all = if ((Get $op 'all' $true)) { 2 } else { 1 }
      [void]$f.Execute([string]$op.find, [bool](Get $op 'match_case' $false), $false, $false, $false, $false, $true, 1, $false, [string](Get $op 'replace' ''), $all)
      return ('替换了 ' + $(if ($all -eq 2) { $cnt } else { 1 }) + ' 处')
    }
    'set_paragraph' {
      $i = [int]$op.index
      if (HasKey $op 'text') { SetParaText $d $i $op.text }
      $p = $d.Paragraphs.Item($i)
      if (HasKey $op 'style') { $p.Range.Style = [string]$op.style }
      FontSet $p.Range.Font $op
      if (HasKey $op 'align') { $p.Alignment = $ALIGN[[string]$op.align] }
      return ('改了第 ' + $i + ' 段')
    }
    'insert_paragraph' {
      $after = [int](Get $op 'after' $d.Paragraphs.Count)
      $lines = @(([string]$op.text).Replace("`r`n", "`n").Split("`n"))
      $made = 0
      foreach ($ln in $lines) {
        if ($after -le 0) { $d.Range(0, 0).InsertBefore($ln + "`r"); $idx = 1 }
        else { $d.Paragraphs.Item($after).Range.InsertParagraphAfter(); $idx = $after + 1; SetParaText $d $idx $ln }
        $p = $d.Paragraphs.Item($idx)
        if (HasKey $op 'style') { $p.Range.Style = [string]$op.style } else { try { $p.Range.Style = -1 } catch { } }
        FontSet $p.Range.Font $op
        if (HasKey $op 'align') { $p.Alignment = $ALIGN[[string]$op.align] }
        $after = $idx; $made++
      }
      return ('加了 ' + $made + ' 段（到第 ' + $after + ' 段）')
    }
    'append' { return (WordOp $d ([pscustomobject]@{ op = 'insert_paragraph'; after = $d.Paragraphs.Count; text = $op.text; style = (Get $op 'style' $null); bold = (Get $op 'bold' $null); size = (Get $op 'size' $null); align = (Get $op 'align' $null) })) }
    'delete_paragraphs' { $r = WRange $d $op; $r.Delete() | Out-Null; return '删了' }
    'format' {
      $r = WRange $d $op
      FontSet $r.Font $op
      if (HasKey $op 'align') { $r.ParagraphFormat.Alignment = $ALIGN[[string]$op.align] }
      if (HasKey $op 'style') { $r.Style = [string]$op.style }
      if (HasKey $op 'line_spacing') { $r.ParagraphFormat.LineSpacingRule = 5; $r.ParagraphFormat.LineSpacing = 12 * [double]$op.line_spacing }
      if (HasKey $op 'highlight') { $r.HighlightColorIndex = $(if ($op.highlight) { 7 } else { 0 }) }
      return '改好格式'
    }
    'insert_table' {
      $rows = @($op.rows)
      if ($rows.Count -lt 1) { throw 'rows 是空的' }
      $nr = $rows.Count; $nc = (@($rows | ForEach-Object { @($_).Count }) | Measure-Object -Maximum).Maximum
      $after = [int](Get $op 'after' $d.Paragraphs.Count)
      $d.Paragraphs.Item([Math]::Max(1, $after)).Range.InsertParagraphAfter()
      $at = $d.Paragraphs.Item([Math]::Max(1, $after) + 1).Range
      $tb = $d.Tables.Add($at, $nr, $nc)
      try { $tb.Borders.Enable = $true } catch { }
      for ($r = 0; $r -lt $nr; $r++) { $cells = @($rows[$r]); for ($c = 0; $c -lt $cells.Count; $c++) { $tb.Cell($r + 1, $c + 1).Range.Text = [string]$cells[$c] } }
      if ((Get $op 'header' $true)) { $tb.Rows.Item(1).Range.Font.Bold = 1 }
      if (HasKey $op 'style') { try { $tb.Style = [string]$op.style } catch { } }
      return ('插了一个 ' + $nr + '×' + $nc + ' 的表格')
    }
    'table_cell' {
      $tb = $d.Tables.Item([int]$op.table)
      $tb.Cell([int]$op.row, [int]$op.col).Range.Text = [string]$op.text
      FontSet $tb.Cell([int]$op.row, [int]$op.col).Range.Font $op
      return '改了表格'
    }
    'page_break' { $d.Paragraphs.Item([int]$op.after).Range.InsertParagraphAfter(); $d.Paragraphs.Item([int]$op.after + 1).Range.InsertBreak(7); return '加了分页' }
    default { throw ('Word 不认这个操作：' + $op.op + '（能用：replace / set_paragraph / insert_paragraph / append / delete_paragraphs / format / insert_table / table_cell / page_break）') }
  }
}

# ---------------------------------------------------------------- 改：Excel
function Arr2($rows) {
  $rows = @($rows)
  $nr = $rows.Count; $nc = (@($rows | ForEach-Object { @($_).Count }) | Measure-Object -Maximum).Maximum
  $arr = New-Object 'object[,]' $nr, $nc
  for ($r = 0; $r -lt $nr; $r++) { $cells = @($rows[$r]); for ($c = 0; $c -lt $cells.Count; $c++) { $arr[$r, $c] = $cells[$c] } }
  return @{ arr = $arr; rows = $nr; cols = $nc }
}

$CHART = @{ column = 51; bar = 57; line = 4; pie = 5; scatter = -4169; area = 1; doughnut = -4120 }

function ExcelOp($wb, $op) {
  $ws = Sheet $wb (Get $op 'sheet' $null)
  switch ([string]$op.op) {
    'write' {
      $g = Arr2 $op.values
      $start = $ws.Range([string](Get $op 'cell' 'A1'))
      $rng = $ws.Range($start, $start.Offset($g.rows - 1, $g.cols - 1))
      $rng.Formula = $g.arr
      return ('写了 ' + [string]$rng.Address($false, $false))
    }
    'formula' { $rng = $ws.Range([string]$op.range); $rng.Formula = [string]$op.formula; return ('公式写进 ' + $op.range) }
    'clear' { [void]$ws.Range([string]$op.range).ClearContents(); return ('清空了 ' + $op.range) }
    'format' {
      $rng = $ws.Range([string]$op.range)
      FontSet $rng.Font $op
      if (HasKey $op 'fill') { $rng.Interior.Color = Color $op.fill }
      if (HasKey $op 'number_format') { $rng.NumberFormatLocal = [string]$op.number_format }
      if (HasKey $op 'align') { $rng.HorizontalAlignment = @{ left = -4131; center = -4108; right = -4152 }[[string]$op.align] }
      if (HasKey $op 'wrap') { $rng.WrapText = [bool]$op.wrap }
      if (HasKey $op 'border') { if ($op.border) { $rng.Borders.LineStyle = 1 } else { $rng.Borders.LineStyle = -4142 } }
      if (HasKey $op 'col_width') { $rng.ColumnWidth = [double]$op.col_width }
      if (HasKey $op 'row_height') { $rng.RowHeight = [double]$op.row_height }
      if ((Get $op 'autofit' $false)) { [void]$rng.Columns.AutoFit() }
      if (HasKey $op 'merge') { if ($op.merge) { [void]$rng.Merge() } else { [void]$rng.UnMerge() } }
      return ('改好格式 ' + $op.range)
    }
    'sheet' {
      switch ([string]$op.action) {
        'add' { $n = $wb.Worksheets.Add([Type]::Missing, $wb.Worksheets.Item($wb.Worksheets.Count)); if (HasKey $op 'name') { $n.Name = [string]$op.name }; return ('加了工作表 ' + $n.Name) }
        'rename' { $ws.Name = [string]$op.new_name; return ('改名为 ' + $op.new_name) }
        'delete' { $wb.Application.DisplayAlerts = $false; [void]$ws.Delete(); $wb.Application.DisplayAlerts = $true; return '删了工作表' }
        'activate' { [void]$ws.Activate(); return ('切到 ' + $ws.Name) }
        default { throw 'sheet 的 action 只能是 add / rename / delete / activate' }
      }
    }
    'sort' {
      $rng = $ws.Range([string]$op.range)
      $key = $rng.Columns.Item([int](Get $op 'column' 1))
      $order = if ((Get $op 'desc' $false)) { 2 } else { 1 }
      $hdr = if ((Get $op 'header' $true)) { 1 } else { 2 }
      [void]$rng.Sort($key, $order, [Type]::Missing, [Type]::Missing, [Type]::Missing, [Type]::Missing, [Type]::Missing, $hdr)
      return ('排好序 ' + $op.range)
    }
    'chart' {
      $src = $ws.Range([string]$op.range)
      $at = if (HasKey $op 'at') { $ws.Range([string]$op.at) } else { $src.Offset(0, $src.Columns.Count + 1) }
      $co = $ws.ChartObjects().Add($at.Left, $at.Top, [double](Get $op 'width' 420), [double](Get $op 'height' 260))
      $co.Chart.SetSourceData($src)
      $co.Chart.ChartType = $CHART[[string](Get $op 'type' 'column')]
      if (HasKey $op 'title') { $co.Chart.HasTitle = $true; $co.Chart.ChartTitle.Text = [string]$op.title }
      return ('加了图表 ' + $co.Name)
    }
    'autofit' { [void]$ws.UsedRange.Columns.AutoFit(); return '列宽调好了' }
    'freeze' { [void]$ws.Activate(); $w = $wb.Application.ActiveWindow; $w.FreezePanes = $false; [void]$ws.Range([string](Get $op 'cell' 'A2')).Select(); $w.FreezePanes = $true; return '冻结好了' }
    default { throw ('Excel 不认这个操作：' + $op.op + '（能用：write / formula / clear / format / sheet / sort / chart / autofit / freeze）') }
  }
}

# ---------------------------------------------------------------- 改：PowerPoint
$LAYOUT = @{ title = 1; title_content = 2; two_content = 3; title_only = 11; blank = 12; section = 33 }

function Slide($p, $i) {
  $n = $p.Slides.Count
  if ([int]$i -lt 1 -or [int]$i -gt $n) { throw ('没有第 ' + $i + ' 页（一共 ' + $n + ' 页）') }
  return $p.Slides.Item([int]$i)
}

function Shape($s, $key) {
  if ($key -is [int] -or ([string]$key -match '^\d+$')) { return $s.Shapes.Item([int]$key) }
  for ($k = 1; $k -le $s.Shapes.Count; $k++) { if ([string]$s.Shapes.Item($k).Name -eq [string]$key) { return $s.Shapes.Item($k) } }
  throw ('这一页没有叫「' + $key + '」的形状')
}

function TextOf($t) { return ([string](@($t) -join "`r")).Replace("`r`n", "`r").Replace("`n", "`r") }

function TextFmt($tr, $op) {
  FontSet $tr.Font $op
  if (HasKey $op 'align') { $tr.ParagraphFormat.Alignment = @{ left = 1; center = 2; right = 3; justify = 4 }[[string]$op.align] }
}

function PptOp($p, $op) {
  switch ([string]$op.op) {
    'set_text' { $sh = Shape (Slide $p $op.slide) $op.shape; $sh.TextFrame.TextRange.Text = TextOf $op.text; TextFmt $sh.TextFrame.TextRange $op; return ('改了第 ' + $op.slide + ' 页的「' + $sh.Name + '」') }
    'add_slide' {
      $at = [int](Get $op 'at' ($p.Slides.Count + 1))
      $s = $p.Slides.Add($at, $LAYOUT[[string](Get $op 'layout' 'title_content')])
      $ph = $s.Shapes.Placeholders
      if ((HasKey $op 'title') -and $ph.Count -ge 1) { $ph.Item(1).TextFrame.TextRange.Text = [string]$op.title }
      if ((HasKey $op 'body') -and $ph.Count -ge 2) { $ph.Item(2).TextFrame.TextRange.Text = TextOf $op.body }
      if (HasKey $op 'notes') { try { $s.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = [string]$op.notes } catch { } }
      return ('加了第 ' + $at + ' 页')
    }
    'duplicate_slide' { $r = (Slide $p $op.slide).Duplicate(); return ('复制成第 ' + $r.Item(1).SlideIndex + ' 页') }
    'delete_slide' { (Slide $p $op.slide).Delete(); return ('删了第 ' + $op.slide + ' 页') }
    'move_slide' { (Slide $p $op.slide).MoveTo([int]$op.to); return ('挪到第 ' + $op.to + ' 页') }
    'add_textbox' {
      $s = Slide $p $op.slide
      $sh = $s.Shapes.AddTextbox(1, [double](Get $op 'left' 60), [double](Get $op 'top' 60), [double](Get $op 'width' 400), [double](Get $op 'height' 60))
      $sh.TextFrame.TextRange.Text = TextOf $op.text
      TextFmt $sh.TextFrame.TextRange $op
      if (HasKey $op 'name') { $sh.Name = [string]$op.name }
      return ('加了文本框「' + $sh.Name + '」')
    }
    'format_text' { $sh = Shape (Slide $p $op.slide) $op.shape; TextFmt $sh.TextFrame.TextRange $op; return '改好格式' }
    'move_shape' {
      $sh = Shape (Slide $p $op.slide) $op.shape
      foreach ($k in @('left', 'top', 'width', 'height')) { if (HasKey $op $k) { $sh.$k = [double]$op.$k } }
      return ('挪好「' + $sh.Name + '」')
    }
    'delete_shape' { $sh = Shape (Slide $p $op.slide) $op.shape; $nm = $sh.Name; $sh.Delete(); return ('删了「' + $nm + '」') }
    'add_image' {
      if (-not (Test-Path ([string]$op.path))) { throw ('图片不存在：' + $op.path) }
      $s = Slide $p $op.slide
      $sh = $s.Shapes.AddPicture([string]$op.path, 0, -1, [double](Get $op 'left' 60), [double](Get $op 'top' 100), [double](Get $op 'width' -1), [double](Get $op 'height' -1))
      return ('放了图片「' + $sh.Name + '」')
    }
    'notes' { (Slide $p $op.slide).NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text = [string]$op.text; return '写好备注' }
    'replace' {
      $cnt = 0
      for ($i = 1; $i -le $p.Slides.Count; $i++) {
        $s = $p.Slides.Item($i)
        for ($k = 1; $k -le $s.Shapes.Count; $k++) {
          $sh = $s.Shapes.Item($k)
          try {
            if ($sh.HasTextFrame -and $sh.TextFrame.HasText) {
              $tr = $sh.TextFrame.TextRange
              while ($true) { $hit = $tr.Replace([string]$op.find, [string](Get $op 'replace' '')); if ($null -eq $hit) { break }; $cnt++; if ($cnt -gt 500) { break } }
            }
          } catch { }
        }
      }
      if ($cnt -eq 0) { throw ('幻灯片里没找到「' + $op.find + '」') }
      return ('替换了 ' + $cnt + ' 处')
    }
    'goto' { try { $p.Application.ActiveWindow.View.GotoSlide([int]$op.slide) } catch { }; return ('翻到第 ' + $op.slide + ' 页') }
    default { throw ('PowerPoint 不认这个操作：' + $op.op + '（能用：set_text / add_slide / duplicate_slide / delete_slide / move_slide / add_textbox / format_text / move_shape / delete_shape / add_image / notes / replace / goto）') }
  }
}

# ---------------------------------------------------------------- 请求
function Handle($req) {
  $kind = [string]$req.app
  $a = $req.args
  switch ([string]$req.cmd) {
    'ping' { return @{ pong = $true; ps = $PSVersionTable.PSVersion.ToString() } }
    'status' { return (Status $req) }
    'open' {
      $ap = App $kind (Get $a 'prefer' 'office') $true
      $app = $ap.app
      $path = Get $a 'path' $null
      if ($path) {
        if (-not (Test-Path $path)) { throw ('文件不存在：' + $path) }
        if ($kind -eq 'word') { $d = $app.Documents.Open($path) } elseif ($kind -eq 'excel') { $d = $app.Workbooks.Open($path) } else { $d = $app.Presentations.Open($path) }
      } elseif ((Get $a 'new' $false)) {
        if ($kind -eq 'word') { $d = $app.Documents.Add() } elseif ($kind -eq 'excel') { $d = $app.Workbooks.Add() } else { $d = $app.Presentations.Add(-1); [void]$d.Slides.Add(1, 1) }
      } else { $d = Doc $kind $ap }
      try { if ($kind -eq 'ppt') { $app.Visible = -1 } else { $app.Visible = $true } } catch { }
      return @{ app = (Brand $ap.id $kind); name = [string]$d.Name; path = [string]$d.FullName }
    }
    'read' {
      $ap = App $kind (Get $a 'prefer' 'office') $false
      $d = PickDoc $kind $ap (Get $a 'file' $null)
      $r = if ($kind -eq 'word') { ReadWord $d $a } elseif ($kind -eq 'excel') { ReadExcel $d $a } else { ReadPpt $d $a }
      $r.app = Brand $ap.id $kind
      return $r
    }
    'edit' {
      $ap = App $kind (Get $a 'prefer' 'office') $false
      $d = PickDoc $kind $ap (Get $a 'file' $null)
      $bk = Backup $kind $d (Get $a 'backupDir' $null)
      $done = L
      $ur = $null
      if ($kind -eq 'word') { try { $ur = $ap.app.UndoRecord; $ur.StartCustomRecord('捞小智的改动') } catch { $ur = $null } }
      try {
        $i = 0
        foreach ($op in @($a.ops)) {
          $i++
          try {
            $msg = if ($kind -eq 'word') { WordOp $d $op } elseif ($kind -eq 'excel') { ExcelOp $d $op } else { PptOp $d $op }
            Add $done @{ i = $i; op = [string]$op.op; ok = $true; msg = [string]$msg }
          } catch {
            Add $done @{ i = $i; op = [string]$op.op; ok = $false; error = $_.Exception.Message }
            break
          }
        }
      } finally { if ($null -ne $ur) { try { $ur.EndCustomRecord() } catch { } } }
      $bad = @($done | Where-Object { -not $_.ok })
      return @{ app = (Brand $ap.id $kind); doc = [string]$d.Name; results = $done; ok = ($bad.Count -eq 0); backup = $bk; undo = $(if ($kind -eq 'word') { 'Word 里按 Ctrl+Z 一次撤回这一组改动' } elseif ($bk) { '改之前的副本：' + $bk } else { '' }) }
    }
    'undo' {
      $ap = App $kind (Get $a 'prefer' 'office') $false
      $d = PickDoc $kind $ap (Get $a 'file' $null)
      if ($kind -ne 'word') { $bk = $backedUp[[string]$d.FullName]; throw ('Excel / PowerPoint 的改动没法自动撤回' + $(if ($bk) { '：改之前的副本在 ' + $bk } else { '' })) }
      [void]$d.Undo([int](Get $a 'times' 1))
      return '撤回了'
    }
    'save' {
      $ap = App $kind (Get $a 'prefer' 'office') $false
      $d = PickDoc $kind $ap (Get $a 'file' $null)
      $path = Get $a 'path' $null
      $fmt = [string](Get $a 'format' '')
      if ($fmt -eq 'pdf') {
        if (-not $path) { $path = [IO.Path]::ChangeExtension([string]$d.FullName, '.pdf') }
        if ($kind -eq 'word') { [void]$d.SaveAs2($path, 17) } elseif ($kind -eq 'excel') { [void]$d.ExportAsFixedFormat(0, $path) } else { [void]$d.SaveAs($path, 32) }
        return @{ saved = $path }
      }
      if ($path) { [void]$d.SaveAs($path); return @{ saved = $path } }
      [void]$d.Save()
      return @{ saved = [string]$d.FullName }
    }
    'run' {
      $ap = App $kind (Get $a 'prefer' 'office') $false
      $app = $ap.app
      $doc = $null; $wb = $null; $ws = $null; $pres = $null
      try { $d = PickDoc $kind $ap (Get $a 'file' $null); if ($kind -eq 'word') { $doc = $d } elseif ($kind -eq 'excel') { $wb = $d; $ws = $d.ActiveSheet } else { $pres = $d } } catch { }
      if ($null -ne $doc -or $null -ne $wb -or $null -ne $pres) { $bk = Backup $kind $(if ($doc) { $doc } elseif ($wb) { $wb } else { $pres }) (Get $a 'backupDir' $null) }
      $sb = [ScriptBlock]::Create([string]$a.code)
      $ur = $null
      if ($kind -eq 'word') { try { $ur = $app.UndoRecord; $ur.StartCustomRecord('捞小智的改动') } catch { $ur = $null } }
      try { $printed = (& $sb 2>&1 | Out-String -Width 200) } finally { if ($null -ne $ur) { try { $ur.EndCustomRecord() } catch { } } }
      return @{ printed = (Cut $printed 3000) }
    }
    default { throw ('不认识的命令：' + $req.cmd) }
  }
}

Send @{ ready = $true; ps = $PSVersionTable.PSVersion.ToString() }
while ($true) {
  $line = $IN.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    $data = Handle $req
    Send @{ id = $id; ok = $true; data = $data }
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $msg + '：' + $_.Exception.InnerException.Message }
    Send @{ id = $id; ok = $false; error = $msg; line = $_.InvocationInfo.ScriptLineNumber }
  }
}
