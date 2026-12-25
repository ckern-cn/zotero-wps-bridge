# 部署到阿里云服务器（生产 B）

目标域名：`https://zw.ckern.cn/`  
当前 DNS：`zw.ckern.cn -> 8.160.184.108`

## 当前部署状态

2026-12-25 起服务器 SSH 端口改为 `9928`。

已迁移到服务器 B：

- SSH：`ssh -p 9928 -l root ckern.cn`（或 `ssh -p 9928 root@8.160.184.108`）
- Web 根目录：`/webapps/zw.ckern.cn`
- Nginx 配置：`/etc/nginx/apps/zw.ckern.cn.conf`
- 启动链接：`/etc/nginx/apps.enabled/zw.ckern.cn.conf`
- 证书：`/etc/nginx/ssl/ckern.cn/cert.pem`（SAN 包含 `*.ckern.cn`）
- `https://zw.ckern.cn/`、`/en/`、`/updates.json` 和安装包均已验证返回 200
- HTTP/2 正常，80/443 已在安全组和 nginx 放行

站点通过 `https://ats.ckern.cn/rv.js/298511030001733` 统计访问量。该统计依赖浏览器发送 `Referer`，因此 `Referrer-Policy` 不能设为 `no-referrer`；当前 Nginx 使用 `strict-origin-when-cross-origin`，会向统计域名发送站点来源。

## 一键部署

```bash
npm run deploy:site
```

脚本默认使用：

```text
DEPLOY_HOST=8.160.184.108
DEPLOY_PORT=9928
DEPLOY_PATH=/webapps/zw.ckern.cn
```

需要覆盖时：

```bash
DEPLOY_HOST=8.160.184.108 \
DEPLOY_USER=root \
DEPLOY_PORT=9928 \
DEPLOY_PATH=/webapps/zw.ckern.cn \
npm run deploy:site
```

脚本会：

1. 使用真实 `UPDATE_URL` / `UPDATE_LINK_BASE` 构建 XPI
2. 执行 `npm run build:site`
3. 用 `rsync` 上传 `site/`（包含 `downloads/`）
4. 在服务器执行 `nginx -t && systemctl reload nginx`

如果不使用 root：

```bash
DEPLOY_USER=deploy \
DEPLOY_RELOAD='sudo nginx -t && sudo systemctl reload nginx' \
npm run deploy:site
```

## Nginx

示例配置：`deploy/nginx-zw.ckern.cn.conf`

```bash
sudo cp deploy/nginx-zw.ckern.cn.conf /etc/nginx/apps/zw.ckern.cn.conf
sudo ln -sf ../apps/zw.ckern.cn.conf /etc/nginx/apps.enabled/zw.ckern.cn.conf
sudo mkdir -p /webapps/zw.ckern.cn
sudo nginx -t
sudo systemctl reload nginx
```

如果使用宝塔面板，把 `site/` 上传到站点根目录，并确保：

- `.xpi` 返回 `application/x-xpinstall`
- `.zip` 返回 `application/zip`
- `/updates.json` 和 `/version.json` 不缓存
- `/downloads/` 可直接访问
- 不要开启目录列表

## 验证

```bash
curl -I https://zw.ckern.cn/
curl -I https://zw.ckern.cn/en/
curl -I https://zw.ckern.cn/updates.json
curl -I https://zw.ckern.cn/downloads/zotero-wps-bridge-latest.xpi
```

然后检查：

- `https://zw.ckern.cn/` 中文页正常
- `https://zw.ckern.cn/en/` 英文页正常
- 语言切换链接正确
- `updates.json` 的 `update_link` 和 `update_hash` 正确
- 从旧版本安装一次，确认 Zotero 能检测到更新
