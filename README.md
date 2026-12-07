# Liberty

<div align="center">
  <img src="image/logo.png" alt="Liberty Logo" width="120">
  <br>
  <p><strong>自由观影，畅享精彩</strong></p>
  <p>专为 Cloudflare Pages + Workers 打造的在线视频搜索、Core V2 智能弹幕与一起看平台</p>
</div>

## 特性概览

- **多源并发检索**：支持内置苹果 CMS V10 采集源、自定义接口与 Cloudflare 环境变量 TVBox 订阅，单源返回即渐进渲染，支持取消旧搜索。
- **Liberty Core V2 弹幕引擎**：基于 TypeScript 构建的身份感知弹幕匹配核心（`src/core/`），避免错季、错集与盲目 fallback。
- **一起看同步房间**：基于 Cloudflare Durable Objects + WebSocket 的低延迟同步观影（详见 [WATCH_ROOM_DEPLOY.md](WATCH_ROOM_DEPLOY.md)）。
- **零密码泄露安全架构**：HttpOnly + SameSite=Strict 会话 Cookie，短时效 HMAC 代理能力令牌，支持批量签发减少 Functions 消耗。

## Cloudflare 部署指南

本项目采用「同仓双部署」模型：

1. **Cloudflare Pages（主站 + API Functions）**
   - 连接本仓库到 Cloudflare Pages；
   - **构建命令**：`npm run build`
   - **构建输出目录**：`.`（根目录）
2. **Cloudflare Workers（一起看 Durable Object，按需）**
   - 详见 [WATCH_ROOM_DEPLOY.md](WATCH_ROOM_DEPLOY.md)，并在 Pages 的 Bindings 中绑定 `WATCH_ROOM_DO`。

### 环境变量配置（Cloudflare Pages → Settings → Environment variables）

| 变量名 | 必填 | 说明 |
|---|---|---|
| `PASSWORD` | **是** | 访问密码（生产与预览环境建议均设置） |
| `DANMU_API_BASE` | 可选 | 弹幕上游基础地址（含路径 TOKEN，仅服务端读取） |
| `TVBOX_CONFIG_URLS` | 可选 | TVBox 订阅地址，多个用逗号或换行分隔（如 `http://www.饭太硬.com/tv/`） |
| `PROXY_ALLOWED_ORIGINS` | 可选 | 额外允许代理访问的源站域名（逗号或空格分隔） |
| `PROXY_SIGNING_SECRET` | 可选 | 代理能力令牌独立签名密钥（默认派生自 `PASSWORD`） |
| `SESSION_SIGNING_SECRET` | 可选 | 会话 Cookie 独立签名密钥（默认派生自 `PASSWORD`） |
| `TVBOX_CACHE_TTL_MS` | 可选 | TVBox 订阅服务端缓存时长（毫秒，默认 `600000`） |
| `PROXY_TIMEOUT_MS` | 可选 | 元数据代理超时时间（毫秒，默认 `12000`） |

### 关于 `TVBOX_CONFIG_URLS` 订阅支持边界

- 服务端（`GET /api/tvbox-sources`）会自动携带 `okhttp/3.15` 请求头拉取订阅，兼容标准 JSON、带注释 JSON、`Base64` 以及常见 `**` 图片隐写格式。
- **自动支持**：TVBox 中的 `type: 1`（苹果 CMS V10 JSON）与 `type: 4`（远程 HTTP 接口）会自动注入前端数据源列表，并将其域名动态加入服务端代理白名单。
- **自动跳过并提示**：TVBox 中的 `type: 3`（Android `.jar` / `csp_*` 爬虫）依赖 Android JVM 运行时，无法在 Cloudflare Workers V8 环境执行，系统会在设置面板中明确提示跳过数量。

## 本地开发与验证

```bash
# 安装开发依赖（TypeScript + esbuild）
npm install

# 类型检查
npm run typecheck

# 构建 Core V2 与版本清单
npm run build

# 运行完整自动化测试
npm test
```

## 键盘快捷键

- **Space / K**：播放 / 暂停
- **← / →**：快退 / 快进 5 秒
- **↑ / ↓**：音量调节
- **M**：静音
- **F**：全屏 / **W**：网页全屏
- **Alt + ↑ / ↓**：上一集 / 下一集
- **D**：显示 / 隐藏弹幕

## 免责声明

Liberty 仅作为视频搜索与播放工具，不存储、上传或分发任何视频内容。请勿用于商业用途或违反当地法律法规的场景。
