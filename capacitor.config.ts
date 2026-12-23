import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.kimi.snakeboy",
  appName: "贪吃蛇掌机",
  webDir: "dist/public",
  android: {
    // 纯前端游戏，无需服务端；WebView 本地加载
  },
};

export default config;
