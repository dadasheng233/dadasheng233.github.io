$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$key = Join-Path $env:USERPROFILE '.ssh\wanfeng_blog'
$hostName = 'root@8.155.140.228'
$known = Join-Path $root '.known_hosts'
$stage = Join-Path $root '_sync'
$remote = '/tmp/wanfeng-sync.tgz'

if (-not (Test-Path $key)) { throw "找不到密钥：$key" }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

$opts = @('-i', $key, '-o', 'StrictHostKeyChecking=accept-new', '-o', "UserKnownHostsFile=$known", '-o', 'IdentitiesOnly=yes')

$tarCmd = "cd /opt/wanfeng-blog/app && tar -czf $remote --ignore-failed-read --exclude='content/backups' --exclude='theme/assets/papers' --exclude='theme/assets/audio' content theme build.mjs package.json README.md DEPLOY.md vendor live2d tools .github server/src server/pom.xml server/README.md server/start.cmd server/backups/db 2>/dev/null || true"
Write-Host '正在服务器打包...'
& ssh @opts $hostName $tarCmd

Write-Host '正在下载...'
& scp @opts "${hostName}:$remote" (Join-Path $stage 'download.tgz')

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $root "_backup\$stamp"
New-Item -ItemType Directory -Force -Path $backup | Out-Null
foreach ($item in 'content', 'theme', 'server', 'build.mjs', 'package.json', 'README.md', 'DEPLOY.md') {
  $src = Join-Path $root $item
  if (Test-Path $src) { Copy-Item -LiteralPath $src -Destination $backup -Recurse -Force }
}

Write-Host '正在解压到桌面副本...'
& tar -xzf (Join-Path $stage 'download.tgz') -C $root
& ssh @opts $hostName "rm -f $remote"

Write-Host ''
Write-Host '下载完成。'
Write-Host "本地备份：$backup"
Write-Host '注意：没有同步 theme/assets/papers、public、.git、server/target。'
