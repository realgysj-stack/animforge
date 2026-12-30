// PowerShell 7 REST client generator for the AnimForge studio code panel.
// Emits a self-contained script built on Invoke-RestMethod so the output runs
// with `pwsh ./animforge_client.ps1` and needs no modules or install step.

const DEFAULT_BASE = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function pick(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value);
}

// Emit a single-quoted PowerShell literal. Single quotes are literal in
// PowerShell, so only the quote character itself needs doubling.
function psString(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

function options(opts) {
  const source = opts || {};
  return {
    base: psString(pick(source.baseUrl, DEFAULT_BASE)),
    scene: psString(pick(source.scenePath, DEFAULT_SCENE)),
    format: psString(pick(source.format, DEFAULT_FORMAT)),
    quality: psString(pick(source.quality, DEFAULT_QUALITY)),
    out: psString(pick(source.out, DEFAULT_OUT)),
  };
}

export default {
  id: 'powershell',
  label: 'PowerShell',
  ext: 'ps1',
  family: 'scripting',

  client(opts) {
    const o = options(opts);
    const lines = [
      '# AnimForge REST client for PowerShell 7. Renders a scene through POST /render.',
      '# Usage: pwsh ./animforge_client.ps1 [-ScenePath PATH] [-Quality Q] [-Format F] [-Out PATH]',
      '# Base URL: $env:ANIMFORGE_URL when set, otherwise the compiled default on $BaseUrl.',
      '',
      '[CmdletBinding()]',
      'param(',
      '    [string]$ScenePath = ' + o.scene + ',',
      '    [string]$Quality = ' + o.quality + ',',
      '    [string]$Format = ' + o.format + ',',
      '    [string]$Out = ' + o.out,
      ')',
      '',
      'Set-StrictMode -Version Latest',
      "$ErrorActionPreference = 'Stop'",
      '',
      '$BaseUrl = if ($env:ANIMFORGE_URL) { $env:ANIMFORGE_URL } else { ' + o.base + ' }',
      "$BaseUrl = $BaseUrl.TrimEnd('/')",
      '',
      'function Invoke-AnimForgeJson {',
      '    param(',
      '        [Parameter(Mandatory)][string]$Method,',
      '        [Parameter(Mandatory)][string]$Path,',
      '        [hashtable]$Body',
      '    )',
      '    $request = @{',
      '        Method      = $Method',
      '        Uri         = "$BaseUrl$Path"',
      '        TimeoutSec  = 600',
      "        ContentType = 'application/json'",
      '    }',
      '    if ($Body) {',
      "        $request['Body'] = ConvertTo-Json -InputObject $Body -Depth 20 -Compress",
      '    }',
      '    Invoke-RestMethod @request',
      '}',
      '',
      'try {',
      "    $health = Invoke-AnimForgeJson -Method Get -Path '/health'",
      '    Write-Host "server $($health.version) is online"',
      '',
      '    $body = @{',
      '        scene_path = $ScenePath',
      '        quality    = $Quality',
      '        format     = $Format',
      '        out        = $Out',
      '    }',
      "    $result = Invoke-AnimForgeJson -Method Post -Path '/render' -Body $body",
      '    Write-Host "wrote $($result.path) ($($result.bytes) bytes)"',
      '}',
      'catch {',
      '    Write-Host "render failed: $($_.Exception.Message)"',
      '    exit 1',
      '}',
    ];
    return lines.join('\n') + '\n';
  },

  snippet(opts) {
    const o = options(opts);
    const lines = [
      'Set-StrictMode -Version Latest',
      "$BaseUrl = ($env:ANIMFORGE_URL ?? " + o.base + ").TrimEnd('/')",
      '$body = @{',
      '    scene_path = ' + o.scene,
      '    quality    = ' + o.quality,
      '    format     = ' + o.format,
      '    out        = ' + o.out,
      '} | ConvertTo-Json -Depth 20 -Compress',
      '$result = Invoke-RestMethod -Method Post -Uri "$BaseUrl/render" `',
      "    -ContentType 'application/json' -Body $body -TimeoutSec 600",
      'Write-Host "wrote $($result.path) ($($result.bytes) bytes)"',
    ];
    return lines.join('\n') + '\n';
  },
};
