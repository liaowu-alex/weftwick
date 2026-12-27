# 织台内网试运行

员工从浏览器访问公司的 HTTPS 域名。公司服务器运行织台、文件生成工具和本机 Ollama。办公内容、来源、版本、协作者、评论及审计记录保存在服务器的 SQLite 库。内网模式下禁用 Hermes 和 OpenCode 网关。

本地试用继续使用回环地址和原有试用账号。请勿把试用实例直接转发给员工。内网实例单独初始化，不加载试用账号、样例数据和个人试用库。

## 1　准备专用实例

使用独立服务账号，在项目目录以外创建仅服务账号可读写的目录，权限设为 0700。准备 Node.js 24 或以上版本，在受控构建环境安装锁定依赖、构建前端。需要 AI 起草时，在同机准备 Ollama 和 qwen3:4b，确认服务只在 127.0.0.1 的 11434 端口提供本地推理。文件手写、协作与导出可以独立于模型运行。

```sh
npm ci
npm run build
```

通过服务管理器传入以下环境变量。应用不自动加载文件。示例域名和路径请按公司部署调整。

| 变量 | 使用方式 |
| --- | --- |
| WEFTWICK_INTRANET_ORIGIN | 如 `https://office.corp.example`，只支持单一规范源。非默认端口需要带上端口号。 |
| WEFTWICK_DATA_DIR | 如 `/srv/weftwick-private`。库名为 `weftwick.sqlite`。 |
| PORT | 默认为 4280，可改成专用回环端口。 |
| WEFTWICK_WORKSPACE_NAME | 仅初始化时提供，1 至 60 个字符。 |
| WEFTWICK_BOOTSTRAP_USER | 仅初始化时提供，3 至 32 位小写英文字母、数字、点、短横线或下划线。 |
| WEFTWICK_BOOTSTRAP_PASSWORD | 仅初始化时从密钥服务注入，使用独立的 12 至 128 字符密码。 |

在接入用户流量前执行 `npm start`。首次启动仅建立一个工作区、一名管理员及内置本地工具。密码在库中只保留带随机盐的 scrypt 派生值，不创建账号文本文件。首次成功后，撤下三个初始化变量并重启。重启保留已有账号，重复传入变量不会重设密码。若目录或来源配置不完整、数据目录存在试用账号文件、数据库模式不符，启动会报错。

## 2　由同机 HTTPS 入口代理

在公司内网 DNS、受信证书和网络访问控制就绪后，将下列示例放在对应的 Nginx HTTPS 虚拟主机。该主机应只对获准的公司网络开放，其它主机名由默认主机拒绝。应用仍仅监听 127.0.0.1，禁止直接暴露上游端口。确认代理保留浏览器实际的 Host 及 Origin。应用不根据转发头推断来源。

```nginx
location / {
    proxy_pass http://127.0.0.1:4280;
    proxy_set_header Host $http_host;
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-Host "";
    proxy_set_header X-Forwarded-Proto "";
    proxy_read_timeout 360s;
    proxy_cache off;
}
```

代理配置可核对 [Nginx 请求头转发说明](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)。不要重写访客的 Origin。所有 POST 必须有与配置完全相同的 Origin，Host 也必须匹配。浏览器会话使用 `__Host-weftwick`，带有 Secure、HttpOnly、SameSite=Strict 和根路径约束，详见 [MDN Cookie 前缀说明](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#cookie_prefixes)。

## 3　核对协作边界

1. 从内网域登录，确认只有本公司的工作区和初始管理员，任务及业务单为空。建立成员账号并分配部门。
2. 用一个成员建一份工作报告。另一个成员应看不见。明确加入协作者后，对方可查看来源、完整历史和评论，修改并另存下一版。
3. 撤销授权后验证对方无法再读取、修改或导出。旧版导出和协作变更可在审计中按文件编号核对。
4. 在独立环境验证备份恢复、失败处理、模型响应时间和真实公司网络边界，再决定试运行范围。

## 当前边界

这是单机内网运行方案。用户的浏览器会接收有权访问的正文，导出的文件会下载到员工设备。撤权不会消除已经下载或复制的内容。内网配置本身不能防止数据外泄。需由公司另行配置设备及网络管控、传输证书、服务账号权限、磁盘加密、日志留存和备份。不要在代理中记录请求正文、会话或密码。企业单点登录、高可用、硬件隔离、真实网络和恢复演练均未包含在本机测试中。
