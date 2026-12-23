/**
 * storage.ts — localStorage 持久化（本机最高分 / 静音设置）。
 * 浏览器本地存储：不跨设备同步，清除浏览器数据会丢失（排行榜在云端，不受影响）。
 * 读取带校验与旧格式降级，存储不可用时静默失败。
 */

const PREFIX = "game.";

export const storage = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set<T>(key: string, value: T): void {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      // 存储满 / 隐私模式下静默失败，不影响游戏
    }
  },
  remove(key: string): void {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {
      // 同上
    }
  },
};

export interface BestScore {
  score: number;
  length: number;
}

export const highScore = {
  /** 读取最高分；兼容旧版本的纯数字格式。 */
  get(): BestScore {
    const v = storage.get<BestScore | number>("highScore", { score: 0, length: 0 });
    if (typeof v === "number") return { score: v, length: 0 };
    if (typeof v?.score !== "number") return { score: 0, length: 0 };
    return { score: v.score, length: typeof v.length === "number" ? v.length : 0 };
  },
  set(v: BestScore): void {
    storage.set("highScore", v);
  },
};
