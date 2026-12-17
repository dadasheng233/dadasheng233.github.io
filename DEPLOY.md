# 阿里云 ECS 部署

博客已经部署到：

```text
http://8.155.140.228:18080
```

> 阿里云安全组默认没有放行 18080。需要在控制台加一条入方向规则：
> 协议 `TCP`，端口 `18080/18080`，授权对象 `0.0.0.0/0`（或你自己的公网 IP）。
> 服务器本机 `curl http://127.0.0.1:18080/` 已经正常。

## 隔离方式

服务器上已经有别的项目，所以博客完全独立：

| 项目 | 值 |
| --- | --- |
| 系统用户 | `wanfeng`（不能登录 shell） |
| 根目录 | `/opt/wanfeng-blog` |
| 代码 | `/opt/wanfeng-blog/app` |
| 数据 | `/opt/wanfeng-blog/data/blog.mv.db` |
| 日志 | `/opt/wanfeng-blog/logs/app.log` |
| 端口 | `18080` |
| 服务 | `wanfeng-blog.service` |
| Node | `/opt/wanfeng-blog/runtime/node/bin/node` |
| Java | `/usr/lib/jvm/java-17-openjdk-amd64/bin/java` |

没有修改现有的 Docker（8088）、frps（7000）、payload（9100）和任何系统 Nginx 配置。

## 常用命令

```bash
systemctl status wanfeng-blog
systemctl restart wanfeng-blog
journalctl -u wanfeng-blog -n 100 --no-pager
tail -f /opt/wanfeng-blog/logs/app.log
```

## 配置

`/etc/wanfeng-blog.env`（权限 600）：

```text
SERVER_PORT=18080
BLOG_ADMIN_USERNAME=admin
BLOG_ADMIN_PASSWORD=******
SPRING_DATASOURCE_URL=jdbc:h2:file:/opt/wanfeng-blog/data/blog
APP_PUBLIC_DIR=/opt/wanfeng-blog/app/public
APP_CONTENT_DIR=/opt/wanfeng-blog/app/content
APP_SITE_DIR=/opt/wanfeng-blog/app
APP_NODE_COMMAND=/opt/wanfeng-blog/runtime/node/bin/node
```

后台写作入口：

```text
http://8.155.140.228:18080/admin.html
```

## 更新

服务器上是 `git clone --depth 1` 的仓库，可以直接拉：

```bash
cd /opt/wanfeng-blog/app
git pull
/opt/wanfeng-blog/runtime/node/bin/node build.mjs
systemctl restart wanfeng-blog
```

如果只改后端代码，重新上传 `server/target/blog-server.jar` 到：

```text
/opt/wanfeng-blog/app/server/target/blog-server.jar
```

再 `systemctl restart wanfeng-blog`。

## 备份

```bash
cp /opt/wanfeng-blog/data/blog.mv.db /opt/wanfeng-blog/data/blog-$(date +%F).mv.db
```

整站备份：

```bash
tar -czf /opt/wanfeng-blog/backup-$(date +%F).tar.gz /opt/wanfeng-blog/app/content /opt/wanfeng-blog/app/theme
```
