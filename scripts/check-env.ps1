# Read-only environment check. Installs and changes nothing.
$ErrorActionPreference = 'Continue'
foreach ($c in 'node -v','npm -v','git --version','code --version','javac -version','ollama --version','ollama list','rg --version') {
  Write-Host "`n== $c"
  $parts = @($c -split ' ')
  $exe = $parts[0]
  $rest = @($parts | Select-Object -Skip 1)   # must stay an array, even with one item
  if (Get-Command $exe -ErrorAction SilentlyContinue) { & $exe @rest 2>&1 } else { Write-Host 'NOT FOUND' }
}
Write-Host "`n== GPU"
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  nvidia-smi --query-gpu=name,memory.total,memory.used,driver_version --format=csv
} else { Write-Host 'nvidia-smi NOT FOUND' }

Write-Host "`n== Ollama structured output test (qwen2.5-coder:3b)"
$body = @{
  model = 'qwen2.5-coder:3b'
  stream = $false
  messages = @(@{ role = 'user'; content = 'Choose the action to read the file Main.java. Reply in JSON.' })
  format = @{
    type = 'object'
    properties = @{ action = @{ type = 'string'; enum = @('read_file','list_files') }; path = @{ type = 'string' } }
    required = @('action','path')
  }
  options = @{ num_ctx = 4096; temperature = 0 }
} | ConvertTo-Json -Depth 8
try {
  $r = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/chat' -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 180
  Write-Host $r.message.content
  Write-Host "prompt tokens: $($r.prompt_eval_count)  output tokens: $($r.eval_count)"
  if ($r.eval_duration) { Write-Host ("tokens/sec: {0:N1}" -f ($r.eval_count / ($r.eval_duration / 1e9))) }
  Write-Host "`n== ollama ps"; ollama ps
} catch { Write-Host "Request failed: $($_.Exception.Message)" }
