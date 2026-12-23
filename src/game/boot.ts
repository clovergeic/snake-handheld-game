/**
 * boot.ts — 游戏引导：把 SnakeGame 挂载到 <canvas>，并注入排行榜后端端口。
 * 与 React 外壳（src/pages/Home.tsx）的契约：
 *   startGame(canvas)  创建并启动游戏（重复调用安全，会先停掉旧会话）
 *   stopGame()         销毁循环 / 输入 / 音频
 *   getController()    供掌机 DOM 按键（十字键、A/B、START、SELECT）调用
 */

import { SnakeGame } from "./snake";
import { leaderboardPort } from "./backend";
import { localLeaderboard } from "./localLeaderboard";

/** 原生（Capacitor APK）环境 = 离线运行：无云端后端，排行榜用本机存储。 */
function isNative(): boolean {
  try {
    return (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
      ?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

let game: SnakeGame | null = null;

export function startGame(canvas: HTMLCanvasElement): void {
  stopGame();
  game = new SnakeGame(canvas, isNative() ? localLeaderboard : leaderboardPort);
  game.start();

  window.__gameProbe = () => game!.probe();
  window.__snakeState = () => game!.debugState();

  const onResize = () => game?.resize();
  window.addEventListener("resize", onResize);
  const disposeRef = game;
  const origDispose = disposeRef.dispose.bind(disposeRef);
  disposeRef.dispose = () => {
    window.removeEventListener("resize", onResize);
    window.__GAME_READY__ = false;
    delete window.__gameProbe;
    origDispose();
  };
}

export function stopGame(): void {
  game?.dispose();
  game = null;
}

/** 掌机外壳按键 / HUD 的入口；游戏未启动时为空操作。 */
export function getController(): SnakeGame | null {
  return game;
}
