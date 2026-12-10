param([string]$ServiceHost = '')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

function New-FrameRoninConfigWindow {
    param([string]$ConfigPath, [string]$HostOverride = '')

    $configured = $false
    $savedHost = ''
    if (Test-Path -LiteralPath $ConfigPath) {
        try {
            $existing = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
            $configured = -not [string]::IsNullOrWhiteSpace($existing.apiKey)
            $savedHost = [string]$existing.host
            $existing = $null
        } catch { }
    }
    $service = if ($HostOverride) { $HostOverride } elseif ($savedHost) { $savedHost } else { 'https://api.geminironin.com' }
    $uri = $null
    if (-not [Uri]::TryCreate($service, [UriKind]::Absolute, [ref]$uri) -or
        ($uri.Scheme -ne 'https' -and -not ($uri.Scheme -eq 'http' -and $uri.Host -in @('localhost', '127.0.0.1', '[::1]'))) -or
        $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') {
        throw 'Invalid service origin'
    }
    $service = $service.TrimEnd('/')

    $form = New-Object System.Windows.Forms.Form
    $form.Text = 'FrameRonin · 连接代充 API'
    $form.ClientSize = New-Object System.Drawing.Size(560, 340)
    $form.StartPosition = 'CenterScreen'
    $form.FormBorderStyle = 'FixedDialog'
    $form.MaximizeBox = $false
    $form.MinimizeBox = $false
    $form.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 10)
    $form.AutoScaleMode = 'Dpi'
    $form.BackColor = [System.Drawing.Color]::FromArgb(250, 248, 245)
    $form.Tag = @{ configured = $configured; saved = $false; saving = $false; host = $service; path = $ConfigPath }

    $title = New-Object System.Windows.Forms.Label
    $title.Text = '粘贴代充 API Key，即可开始创作'
    $title.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 15, [System.Drawing.FontStyle]::Bold)
    $title.SetBounds(24, 22, 512, 36)
    $form.Controls.Add($title)

    $hint = New-Object System.Windows.Forms.Label
    $hint.Text = '填入你购买的代充 API Key，支持 Ctrl+V 粘贴。'
    $hint.SetBounds(24, 72, 512, 26)
    $form.Controls.Add($hint)

    $key = New-Object System.Windows.Forms.TextBox
    $key.Name = 'ApiKey'
    $key.AccessibleName = '代充 API Key'
    $key.UseSystemPasswordChar = $true
    $key.MaxLength = 4096
    $key.SetBounds(24, 106, 416, 32)
    $form.Controls.Add($key)

    $paste = New-Object System.Windows.Forms.Button
    $paste.Text = '粘贴'
    $paste.SetBounds(452, 105, 84, 34)
    $form.Controls.Add($paste)

    $show = New-Object System.Windows.Forms.CheckBox
    $show.Name = 'ShowKey'
    $show.Text = '显示 Key'
    $show.SetBounds(24, 150, 150, 28)
    $form.Controls.Add($show)

    $endpoint = New-Object System.Windows.Forms.Label
    $endpoint.Text = "连接服务：$service"
    $endpoint.SetBounds(24, 190, 512, 24)
    $form.Controls.Add($endpoint)

    $status = New-Object System.Windows.Forms.Label
    $status.Name = 'Status'
    $status.Text = if ($configured) { '已配置。需要更换时重新粘贴；留空关闭会保留原配置。' } else { '仅保存到本机。保存不会发起生成或扣费。' }
    $status.SetBounds(24, 224, 512, 44)
    $form.Controls.Add($status)

    $save = New-Object System.Windows.Forms.Button
    $save.Name = 'Save'
    $save.Text = '保存并继续'
    $save.Enabled = $false
    $save.SetBounds(350, 284, 186, 36)
    $form.Controls.Add($save)
    $close = New-Object System.Windows.Forms.Button
    $close.Text = '取消'
    $close.SetBounds(24, 284, 186, 36)
    $close.DialogResult = 'Cancel'
    $form.Controls.Add($close)
    $form.AcceptButton = $save
    $form.CancelButton = $close

    $show.Add_CheckedChanged({ $key.UseSystemPasswordChar = -not $show.Checked }.GetNewClosure())
    $key.Add_TextChanged({ $save.Enabled = -not $form.Tag.saving -and -not $form.Tag.saved -and -not [string]::IsNullOrWhiteSpace($key.Text) }.GetNewClosure())
    $paste.Add_Click({
        try {
            if ([System.Windows.Forms.Clipboard]::ContainsText()) {
                $key.Text = [System.Windows.Forms.Clipboard]::GetText().Trim()
                $key.Focus()
                $key.SelectionStart = $key.TextLength
            } else { $status.Text = '剪贴板中没有文字，请复制 API Key 后再粘贴。' }
        } catch { $status.Text = '暂时无法读取剪贴板，请使用 Ctrl+V 粘贴。' }
    }.GetNewClosure())
    $save.Add_Click({
        if ($form.Tag.saving -or $form.Tag.saved) { return }
        $secret = $key.Text.Trim()
        if ([string]::IsNullOrWhiteSpace($secret) -or $secret -match '\s') {
            $status.Text = 'Key 不能为空或包含空白字符，请检查后再保存。'
            return
        }
        $form.Tag.saving = $true
        $save.Enabled = $false
        $save.Text = '正在保存…'
        try {
            $folder = Split-Path -Parent $ConfigPath
            [void][System.IO.Directory]::CreateDirectory($folder)
            $temporary = Join-Path $folder ([Guid]::NewGuid().ToString() + '.tmp')
            $content = @{ host = $service; apiKey = $secret } | ConvertTo-Json -Compress
            [System.IO.File]::WriteAllText($temporary, $content, (New-Object System.Text.UTF8Encoding($false)))
            Move-Item -LiteralPath $temporary -Destination $ConfigPath -Force
            $form.Tag.configured = $true
            $form.Tag.saved = $true
            $key.Clear()
            $show.Checked = $false
            $form.DialogResult = [System.Windows.Forms.DialogResult]::OK
            $form.Close()
        } catch {
            $status.Text = '保存失败，请检查用户目录是否可写，然后重试。'
        } finally {
            $secret = $null; $content = $null
            $form.Tag.saving = $false
            if (-not $form.Tag.saved) {
                $save.Text = '保存并继续'
                $save.Enabled = -not [string]::IsNullOrWhiteSpace($key.Text)
            }
        }
    }.GetNewClosure())
    $form.Add_Shown({ $form.Activate(); $key.Focus() }.GetNewClosure())
    return $form
}

if ($MyInvocation.InvocationName -ne '.') {
    try {
        $configPath = Join-Path $env:USERPROFILE '.config\frameronin\credentials.json'
        $window = New-FrameRoninConfigWindow -ConfigPath $configPath -HostOverride $ServiceHost
        [void]$window.ShowDialog()
        $result = @{ configured = $window.Tag.configured; saved = $window.Tag.saved; host = $window.Tag.host }
        $window.Dispose()
        $result | ConvertTo-Json -Compress
    } catch {
        [void][System.Windows.Forms.MessageBox]::Show('无法打开配置窗口，请让 Codex 检查运行环境。', 'FrameRonin')
        exit 1
    }
}
