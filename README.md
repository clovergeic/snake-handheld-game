# 贪吃蛇掌机 · SNAKE BOY

一台运行在浏览器里的复古掌上游戏机，内置经典贪吃蛇。

## 玩法

- 操纵小蛇吃到像素苹果得分并变长，每吃 5 个苹果会出现限时的奖励方块（+50 分）
- 撞墙或咬到自己即游戏结束；随得分增加蛇速逐渐提升
- 创纪录后可输入名字（街机式光标录入，也可直接键盘打字）进入云端排行榜

## 操作

| 操作 | 键盘 | 掌机按键 |
| --- | --- | --- |
| 移动 | 方向键 / WASD | 十字键 / 屏幕上滑动 |
| 开始 / 确认 | 空格 / 回车 | A / START |
| 暂停 / 返回 | Esc / Backspace | B / START |
| 排行榜 | 标题或结束画面按 SELECT | SELECT 药丸键（短按） |
| 排行榜管理 | 排行榜界面按 X | 排行榜界面长按 SELECT（≥0.7s） |
| 静音 | M | — |

## 排行榜管理（删除成绩）

排行榜界面进入管理模式后，上下键选择条目、A 删除、B 退出。删除需管理密码，默认 `0000`，
可用环境变量 `SNAKE_ADMIN_CODE` 覆盖。密码校验在服务端执行（tRPC mutation），会话内验证一次后记住。

## 运行

```bash
npm run dev      # 开发（Hono + Vite，http://localhost:3000）
npm run build    # 构建（前端 dist/public + 服务端 dist/boot.js）
npm start        # 生产服务器
npm run check    # 类型检查
node scripts/verify-game.mjs   # 渲染/方向/控制台自检（需先 build）
```

## 打包 Android APK（离线版）

网页版依赖云端排行榜；APK 版为纯离线运行——游戏运行时检测 Capacitor 原生环境，
自动把排行榜切换到本机存储（localStorage，前 10 名），无需网络。

```bash
npm run build
npx cap sync android           # 把 dist/public 同步进 android 工程
cd android && ./gradlew assembleDebug   # 需要本机 JDK 21 + Android SDK 35
# 产物：android/app/build/outputs/apk/debug/app-debug.apk（调试签名）
```

发布版需自行配置签名（`signingConfigs` release）。离线版不提供排行榜删除管理
（无云端密码校验），本机榜随应用数据清除而重置。

## 结构

- `src/game/snake.ts` — 游戏核心：20×16 网格逻辑、GB 四阶绿 LCD 渲染、标题巡场动画、姓名录入、状态机
- `src/game/audio.ts` — Web Audio 合成音效（转向 / 吃食 / 奖励 / 撞击 / 号角 / 终曲）与 16 步琶音背景音乐
- `src/game/boot.ts` — 挂载 / 销毁契约，掌机 DOM 按键入口与自检探针
- `src/game/backend.ts` — 排行榜 tRPC 客户端（vanilla，非 hooks）
- `src/pages/Home.tsx` — 掌机外壳 DOM（十字键、A/B、START/SELECT、HUD、喇叭孔）
- `api/` + `db/` — Hono + tRPC + Drizzle 排行榜接口（保留前 50 名自动裁剪）

## 技术要点

- 机身按容器查询单位（cqw）等比缩放，375px 手机到桌面大屏免断点适配
- 固定步长主循环 + 蛇身插值渲染，移动平滑且逻辑帧率无关
- 云端排行榜（MySQL）+ 本机最高分（localStorage，含旧格式降级）双轨存储
- 音效全部运行时合成，无音频资源文件；像素字体本地打包（Press Start 2P，SIL OFL 1.1）
