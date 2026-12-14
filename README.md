# 开机 · 一部电影的十次选择

毛概理论研学课堂互动网站。学生给电影起名、选故事（或让 AI 按片名生成故事），做 10 次创作/发行/分账选择，最后进入讲评：用“内容、曝光度、收益”三条线，对照“三个代表”重要思想和十六大报告中关于先进文化、社会效益的原文。

## 这版有什么

- 10 个内置故事，每个故事都提前写好完整故事样本，每个故事 10 道**与故事内容相关**的专属题（不是通用题）；看完故事可以直接开始。
- AI 按片名定制：输入片名和一组设定（类型、基调、主角、第二主角、发生地、想法、细节），先生成一个完整故事；可以反复提修改建议，满意后再让 AI 根据这个故事生成 10 道题。游戏进行中每道题下方都能给 AI 反馈，AI 只重写当前题、不影响进度；结局后可以写整体电影故事反馈，再进入讲评。
- 讲评环节：剧情式结尾、原文引用、你这一局的结果、三个问题、延伸讨论、十步路径。
- 手机、电脑都能打开；每个选择都有即时后果和三项数值变化。
- 没有 AI Key 时，10 个内置故事仍然可以完整游玩。

## 本地运行（Windows）

1. 双击 `start.bat`。
2. 浏览器会打开 `http://localhost:3000`。
3. 关闭启动窗口即可停止本地服务。

> 如果电脑提示找不到 Node.js，到 https://nodejs.org/ 安装 Node.js 18 或更高版本即可。  
> 也可以手动打开终端，在本文件夹执行 `npm start`。

### 配置 AI（可选）

1. 打开 https://platform.deepseek.com/ ，申请一个 API Key。
2. 把 `.env.example` 复制成 `.env`，填写：

```dotenv
DEEPSEEK_API_KEY=你的Key
```

3. 重启本地服务，页面上的“AI 定制未配置”会变成“AI 定制已就绪”。

注意：**API Key 只放在服务器端**（本地 `.env` 或云平台环境变量），不要写进 `public/` 里的前端代码，也不要把 `.env` 发给别人或提交到公开仓库。

## 放到公网，让大家都能玩

> 关键区别：  
> - 用你自己的电脑开“临时链接”：电脑关机或断网，链接就失效。  
> - 部署到云平台：网站运行在云上，你的电脑关机也能访问。

### 方式 A：Netlify（当前优先尝试）

> 说明：Vercel 已部署过完整版（`kaiji-online.vercel.app`），但默认域名在本地网络无法打开；Render 的页面曾出现登录困难。Netlify 目前从本地网络可以访问，因此优先尝试。

本项目已经包含 `netlify.toml` 和 `netlify/functions/`（`health`、`generate-story-draft`、`generate-questions`、`generate-story`），不需要再改前端代码。步骤：

1. 把更新后的 `netlify.toml` 和整个 `netlify/` 文件夹上传到你的 GitHub 仓库 `Sugar307/Sugar307.github.io`（和之前的文件同一层；不要上传 `.env`）。
2. 打开 https://app.netlify.com/ ，用 **GitHub** 登录/注册。
3. 选择 **Add new site → Import an existing project → GitHub**，授权后选择 `Sugar307/Sugar307.github.io`。
4. 构建设置一般会被 `netlify.toml` 自动识别：分支 `main`、构建命令留空、发布目录 `public`。点击 **Deploy**。
5. 部署完成会得到一个 `https://xxx.netlify.app` 链接；手机和电脑都能打开，你的电脑关机不影响。
6. 如需 AI：在 Netlify 的 **Site configuration → Environment variables** 添加 `DEEPSEEK_API_KEY`，然后触发一次重新部署。
7. 打开链接确认首页能看到“故事讲什么？”的 10 个故事；把真实链接发给我，我再生成新二维码。

### 方式 A-备选：免费云平台 Render（如能正常登录）

本项目带了 `render.yaml`，可以直接作为 Render Blueprint 部署。大致步骤：

1. 把 `开机在线版` 文件夹里的内容上传到一个 GitHub 仓库（不要上传 `.env`）。
2. 注册/登录 https://render.com/ 。
3. 选择 **New → Blueprint**，连接刚才的 GitHub 仓库；或者在 Render 新建 Web Service，手动填写：
   - Runtime：Node
   - Build Command：`npm install`
   - Start Command：`npm start`
4. 如果要用 AI：在 Render 服务的 **Environment** 里添加环境变量 `DEEPSEEK_API_KEY`；没有 Key 可以先不填。
5. 部署完成后得到一个 `https://...onrender.com` 的链接，手机和电脑都能打开，你的电脑关机不影响。

免费实例在长时间无人访问后可能进入休眠，上课前先打开链接“唤醒”一下即可。

如果学校网络打不开 Render，可以改用国内的云服务器（方式 B），或者联系我改国内云平台的部署配置。

### 方式 B：自己的服务器 / 云服务器

可以有自己的服务器，但这个小项目的重点不在买服务器。如果你们已经有学校/实验室的服务器，或愿意买一台便宜的云服务器：

1. 服务器安装 Node.js 18+。
2. 把 `开机在线版` 文件夹放上去。
3. 在服务器上配置环境变量 `DEEPSEEK_API_KEY=...`（或创建 `.env` 文件）。
4. 运行 `npm start`（正式使用请用 systemd/pm2 等工具保持常驻）。
5. 公网访问需要开放端口，建议用 Nginx 反向代理并配置 HTTPS；如果面向公众发布并绑定域名，国内服务器可能需要备案。

服务器必须一直开着；这和“部署到 Render 后电脑可以关机”是两回事。

### 方式 C：临时链接（适合课堂当天快速测试）

如果只是临时试一下，可以在本地服务启动后，用 `cloudflared tunnel --url http://localhost:3000` 之类的工具生成临时公网链接。  
**这只是把链接转发到你的电脑，电脑关机/断网/关闭服务，链接就会失效。** 不建议作为“大家课后还能玩”的正式方案。

## 目录结构

```
开机在线版/
├─ public/              前端页面、样式、10 个内置故事数据
│  ├─ index.html
│  ├─ styles.css
│  ├─ data.js
│  └─ app.js
├─ lib/ai.js            AI 提示词、输出校验、缓存、重试
├─ api/                 Vercel 风格 Serverless 适配（/api/health、/api/generate-story-draft、/api/generate-questions、/api/generate-story、/api/regenerate-question）
├─ netlify.toml         Netlify 构建、路由配置
├─ netlify/functions/   Netlify 函数（health、generate-story-draft、generate-questions、generate-story、regenerate-question）
├─ server.js            本地 / 普通 Node 服务器
├─ package.json
├─ start.bat            Windows 本地启动脚本
├─ render.yaml          Render 部署蓝图
└─ .env.example         环境变量示例
```

要修改内置故事、默认理论讲评内容，编辑 `public/data.js` 即可。

## 课堂使用建议

- 内置故事更稳定，适合全班同时玩；AI 定制适合作为展示或“加餐”环节。
- AI 生成故事、再生成题目通常各需要 5—20 秒，按人数错峰使用，避免所有人同时点。
- 讲评页可以直接投屏，按“原文 → 你这一局 → 三个问题 → 延伸讨论”的顺序带学生讨论。
- 如果担心上课时网络不稳，可以提前在教室电脑上打开要用的故事，或者先用内置故事演示。
