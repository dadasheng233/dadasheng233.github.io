$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$key = Join-Path $env:USERPROFILE '.ssh\wanfeng_blog'
$hostName = 'root@8.155.140.228'
$known = Join-Path $root '.known_hosts'
$stage = Join-Path $root '_sync'
$localTar = Join-Path $stage 'upload.tgz'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

if (-not (Test-Path $key)) { throw "找不到密钥：$key" }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

$opts = @('-i', $key, '-o', 'StrictHostKeyChecking=accept-new', '-o', "UserKnownHostsFile=$known", '-o', 'IdentitiesOnly=yes')

# 本地先编译后端，保证改 Java 后上传的是新 jar
$serverDir = Join-Path $root 'server'
if (Test-Path (Join-Path $serverDir 'pom.xml')) {
  Write-Host '正在本地编译后端...'
  $jdk = 'C:\Program Files\Java\jdk-21'
  $oldJavaHome = $env:JAVA_HOME
  if (Test-Path $jdk) { $env:JAVA_HOME = $jdk }
  Push-Location $serverDir
  try {
    & mvn -q -DskipTests package
    if ($LASTEXITCODE -ne 0) { throw 'Maven 编译失败，已停止上传' }
  } finally {
    Pop-Location
    $env:JAVA_HOME = $oldJavaHome
  }
}

Write-Host '正在打包本地副本...'
& tar -czf $localTar --exclude='content/backups' --exclude='theme/assets/papers' --exclude='theme/assets/audio' -C $root content theme build.mjs package.json README.md DEPLOY.md vendor live2d tools .github server/src server/pom.xml server/target/blog-server.jar server/README.md server/start.cmd

Write-Host '正在上传...'
& scp @opts $localTar "${hostName}:/tmp/wanfeng-upload.tgz"

$remoteCmd = "set -e; cd /opt/wanfeng-blog/app; mkdir -p /opt/wanfeng-blog/backups; tar -czf /opt/wanfeng-blog/backups/sync-$stamp.tgz --ignore-failed-read --exclude='theme/assets/papers' --exclude='theme/assets/audio' content theme build.mjs package.json README.md DEPLOY.md vendor live2d tools .github server/src server/pom.xml server/target/blog-server.jar server/README.md server/start.cmd 2>/dev/null || true; tar -xzf /tmp/wanfeng-upload.tgz; rm -f /tmp/wanfeng-upload.tgz; chown -R wanfeng:wanfeng /opt/wanfeng-blog/app; /opt/wanfeng-blog/runtime/node/bin/node build.mjs; chown -R wanfeng:wanfeng /opt/wanfeng-blog/app/public; systemctl restart wanfeng-blog; echo UPLOAD_OK"

Write-Host '正在服务器解压、构建、重启...'
& ssh @opts $hostName $remoteCmd

Write-Host ''
Write-Host '上传完成，服务器已重新构建并重启。'
Write-Host "服务器备份：/opt/wanfeng-blog/backups/sync-$stamp.tgz"
Write-Host '打开：http://8.155.140.228:18080/'
