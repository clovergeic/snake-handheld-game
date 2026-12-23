/**
 * snake.ts — 复古掌机贪吃蛇核心。
 *
 * 画面规格：320×288 逻辑像素（2 倍 GB 分辨率），上方 32px 为 HUD 保留条，
 * 下方 20×16 网格为战场。渲染为 Game Boy 四阶绿调色板 + 棋盘格底纹。
 * 屏幕状态机：title ⇄ rank / title → ready → playing ⇄ paused → over → entername → rank。
 */

import { GameLoop } from "./engine";
import { AudioSystem } from "./audio";
import { highScore } from "./storage";

export type Dir = "up" | "down" | "left" | "right";
export type Screen = "title" | "rank" | "ready" | "playing" | "paused" | "over" | "entername" | "admincode" | "rankmanage";

export interface RankEntry {
  id: number;
  rank: number;
  name: string;
  score: number;
  length: number;
  mine?: boolean;
}

/** 排行榜后端端口：boot.ts 注入真实实现；缺省时游戏以离线模式运行。 */
export interface LeaderboardPort {
  top(): Promise<RankEntry[]>;
  submit(entry: { name: string; score: number; length: number }): Promise<RankEntry[]>;
  verifyAdmin(adminCode: string): Promise<boolean>;
  remove(entry: { adminCode: string; id: number }): Promise<RankEntry[]>;
}

/** HUD 由 DOM 层（React 外壳）提供，游戏只写入文本，不触发 React 重渲染。 */
export interface Hud {
  setScore(n: number): void;
  setBest(n: number): void;
  setMuted(m: boolean): void;
}

const COLS = 20;
const ROWS = 16;
const CELL = 16;
const HUD_H = 32;
const W = COLS * CELL;          // 320
const H = HUD_H + ROWS * CELL;  // 288
const Y_OFF = HUD_H;

/** Game Boy 四阶绿。 */
const PAL = {
  darkest: "#0f380f",
  dark: "#306230",
  mid: "#8bac0f",
  light: "#9bbc0f",
} as const;

const DIR_VEC: Record<Dir, { x: number; y: number }> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const OPPOSITE: Record<Dir, Dir> = { up: "down", down: "up", left: "right", right: "left" };

/** 姓名录入字符集（街机风格大写字母 + 数字 + 少量符号）。 */
const NAME_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.!?-";
const NAME_MAX = 8;
/** 每吃 5 个普通食物出现一个奖励。 */
const BONUS_EVERY = 5;
const BONUS_MS = 8000;
const BASE_TICK_MS = 150;
const MIN_TICK_MS = 75;
const READY_SEC = 0.35;

interface Cell {
  x: number;
  y: number;
}

export class SnakeGame {
  private ctx: CanvasRenderingContext2D;
  private loop: GameLoop;
  private audio = new AudioSystem();
  private hud: Hud | null = null;

  // —— 屏幕状态 ——
  screen: Screen = "title";
  private tGlobal = 0;        // 全局时钟（秒），驱动标题动画与闪烁
  private readyT = 0;
  private overT = 0;

  // —— 一局的数据 ——
  private body: Cell[] = [];
  private prevBody: Cell[] = [];
  private dir: Dir = "right";
  private dirQueue: Dir[] = [];
  private tickMs = BASE_TICK_MS;
  private acc = 0;
  private gameMs = 0;
  private food: Cell = { x: 12, y: 8 };
  private bonus: (Cell & { expireAt: number }) | null = null;
  private growRemain = 0;
  private foodsEaten = 0;
  private score = 0;
  private length = 3;
  private best = highScore.get();

  // —— 排行榜 ——
  private port: LeaderboardPort | null = null;
  private rankEntries: RankEntry[] | null = null;
  private rankOffline = false;
  private rankLoadedAt = -Infinity;
  private rankFrom: "title" | "over" = "title";
  private pendingName = false;   // over → 等待后端确认是否上榜
  private submitting = false;
  private submitFailed = false;

  // —— 姓名录入 ——
  private nameChars: string[] = ["A", "C", "E"];
  private cursor = 0;

  // —— 排行榜管理（删除成绩） ——
  private adminAuthed = false;       // 本次会话已通过密码验证
  private adminCode = "";            // 已验证的密码（会话内复用）
  private codeDigits = ["0", "0", "0", "0"];
  private codeCursor = 0;
  private manageCursor = 0;          // 管理模式下选中的榜单行
  private manageBusy = false;
  private manageErr = "";            // 密码错误 / 网络错误提示
  private manageErrUntil = 0;

  // —— 标题界面巡场蛇路径（沿战场内圈顺时针爬行的矩形环） ——
  private attractPath: Cell[] = [];

  private keyHandler: (e: KeyboardEvent) => void;
  private visHandler: () => void;
  private disposed = false;

  constructor(
    private canvas: HTMLCanvasElement,
    port?: LeaderboardPort,
  ) {
    this.port = port ?? null;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    this.ctx = ctx;
    this.resize();
    this.buildAttractPath();
    void document.fonts?.load('8px "Press Start 2P"').catch(() => {
      /* 字体加载失败时退回等宽字体，不影响游戏 */
    });

    this.keyHandler = (e) => this.onKey(e);
    window.addEventListener("keydown", this.keyHandler);
    this.visHandler = () => {
      if (document.hidden && this.screen === "playing") this.pause();
    };
    document.addEventListener("visibilitychange", this.visHandler);

    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      render: () => this.render(),
    });
  }

  // ——————————————————————— 生命周期 ———————————————————————

  start(): void {
    this.loop.start();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop();
    window.removeEventListener("keydown", this.keyHandler);
    document.removeEventListener("visibilitychange", this.visHandler);
    this.audio.dispose();
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = W * dpr;
    this.canvas.height = H * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  attachHud(hud: Hud): void {
    this.hud = hud;
    hud.setScore(this.score);
    hud.setBest(this.best.score);
    hud.setMuted(this.audio.muted);
  }

  // ——————————————————————— 外部输入（键盘 + 掌机按键共用） ———————————————————————

  /** 十字键 / 方向键。 */
  pressDpad(dir: Dir): void {
    if (this.screen === "entername") {
      this.nameNav(dir);
      return;
    }
    if (this.screen === "admincode") {
      this.codeNav(dir);
      return;
    }
    if (this.screen === "rankmanage") {
      const n = this.rankEntries?.length ?? 0;
      if (dir === "up") this.manageCursor = Math.max(0, this.manageCursor - 1);
      else if (dir === "down") this.manageCursor = Math.min(Math.max(0, n - 1), this.manageCursor + 1);
      else return;
      this.audio.sfx("ui");
      return;
    }
    this.steer(dir);
  }

  /** A 键：确认（开始 / 重开 / 提交姓名 / 返回 / 删除选中成绩）。 */
  pressA(): void {
    switch (this.screen) {
      case "title": this.startRun(); break;
      case "ready": this.readyT = 0; break;
      case "over": this.startRun(); break;
      case "rank": this.toTitle(); break;
      case "entername": void this.submitName(); break;
      case "admincode": void this.confirmAdminCode(); break;
      case "rankmanage": void this.deleteSelected(); break;
      default: break;
    }
  }

  /** B 键：返回 / 暂停切换。 */
  pressB(): void {
    switch (this.screen) {
      case "playing": this.pause(); break;
      case "paused": this.resume(); break;
      case "rank": this.toTitle(); break;
      case "over": this.toTitle(); break;
      case "admincode":
        this.audio.sfx("ui");
        this.screen = "rank";
        break;
      case "rankmanage":
        this.audio.sfx("ui");
        this.screen = "rank";
        break;
      case "entername":
        if (this.submitting) break;
        this.audio.sfx("ui");
        this.screen = "over";
        break;
      default: break;
    }
  }

  /** START 键：开始；游戏中 = 暂停/继续。 */
  pressStart(): void {
    if (this.screen === "playing") this.pause();
    else if (this.screen === "paused") this.resume();
    else this.pressA();
  }

  /** SELECT 键：在标题/结束画面查看排行榜。 */
  pressSelect(): void {
    if (this.screen === "title" || this.screen === "over") {
      this.audio.sfx("ui");
      this.rankFrom = this.screen;
      this.screen = "rank";
      void this.loadRank();
    } else if (this.screen === "rank") {
      this.toTitle();
    }
  }

  /** 长按 SELECT / 键盘 X：进入排行榜管理模式（需密码）。 */
  pressSelectLong(): void {
    if (this.screen !== "rank") return;
    if (!this.port) return; // 离线无管理可言
    this.audio.sfx("ui");
    if (this.adminAuthed) {
      this.manageCursor = 0;
      this.screen = "rankmanage";
      void this.loadRank();
      return;
    }
    this.codeDigits = ["0", "0", "0", "0"];
    this.codeCursor = 0;
    this.manageErr = "";
    this.screen = "admincode";
  }

  toggleMute(): boolean {
    const m = this.audio.toggleMute();
    this.hud?.setMuted(m);
    return m;
  }

  // ——————————————————————— 键盘 ———————————————————————

  private onKey(e: KeyboardEvent): void {
    const code = e.code;
    // 姓名录入界面：WASD 是字母输入，只有方向键用于移动光标
    const dir =
      code === "ArrowUp" ? "up"
      : code === "ArrowDown" ? "down"
      : code === "ArrowLeft" ? "left"
      : code === "ArrowRight" ? "right"
      : this.screen !== "entername" && code === "KeyW" ? "up"
      : this.screen !== "entername" && code === "KeyS" ? "down"
      : this.screen !== "entername" && code === "KeyA" ? "left"
      : this.screen !== "entername" && code === "KeyD" ? "right"
      : null;
    if (dir) {
      e.preventDefault();
      this.pressDpad(dir);
      return;
    }
    switch (code) {
      case "Space":
      case "Enter":
      case "NumpadEnter":
        e.preventDefault();
        this.pressStart();
        break;
      case "Escape":
        e.preventDefault();
        this.pressB();
        break;
      case "Backspace":
        if (this.screen === "entername") {
          e.preventDefault();
          this.nameBackspace();
        } else {
          this.pressB();
        }
        break;
      case "KeyM":
        // 姓名录入界面 M 是字母输入；其余界面才是静音开关
        if (this.screen === "entername") this.nameType(code);
        else this.toggleMute();
        break;
      case "KeyX":
        // 排行榜界面按 X 进入管理模式（等效长按 SELECT）
        if (this.screen === "rank") this.pressSelectLong();
        break;
      default:
        if (this.screen === "entername") this.nameType(code);
        break;
    }
  }

  // ——————————————————————— 方向与移动 ———————————————————————

  private steer(dir: Dir): void {
    if (this.screen !== "playing") return;
    const last = this.dirQueue.length ? this.dirQueue[this.dirQueue.length - 1] : this.dir;
    if (dir === last || dir === OPPOSITE[last]) return;
    if (this.dirQueue.length >= 2) return;
    this.dirQueue.push(dir);
    this.audio.sfx("turn");
  }

  private tick(): void {
    if (this.dirQueue.length) this.dir = this.dirQueue.shift()!;
    const v = DIR_VEC[this.dir];
    const head = this.body[0];
    const nh = { x: head.x + v.x, y: head.y + v.y };

    // 撞墙
    if (nh.x < 0 || nh.x >= COLS || nh.y < 0 || nh.y >= ROWS) {
      this.die();
      return;
    }
    // 咬到自己：不增长的回合尾巴会移走，因此最后一节不算障碍
    const checkLen = this.growRemain > 0 ? this.body.length : this.body.length - 1;
    for (let i = 0; i < checkLen; i++) {
      if (this.body[i].x === nh.x && this.body[i].y === nh.y) {
        this.die();
        return;
      }
    }

    this.prevBody = this.body;
    this.body = [nh, ...this.body];

    if (nh.x === this.food.x && nh.y === this.food.y) {
      this.eatFood();
    } else if (this.bonus && nh.x === this.bonus.x && nh.y === this.bonus.y) {
      this.eatBonus();
    }

    if (this.growRemain > 0) {
      this.growRemain--;
    } else {
      this.body.pop();
    }
    this.length = this.body.length;

    if (this.bonus && this.gameMs >= this.bonus.expireAt) this.bonus = null;
  }

  private eatFood(): void {
    this.foodsEaten++;
    this.score += 10;
    this.growRemain += 1;
    this.tickMs = Math.max(MIN_TICK_MS, BASE_TICK_MS - this.foodsEaten * 4);
    this.audio.sfx("eat");
    this.spawnFood();
    if (this.foodsEaten % BONUS_EVERY === 0) this.spawnBonus();
    this.hud?.setScore(this.score);
  }

  private eatBonus(): void {
    this.score += 50;
    this.growRemain += 2;
    this.bonus = null;
    this.audio.sfx("bonus");
    this.hud?.setScore(this.score);
  }

  private spawnFood(): void {
    this.food = this.randomFreeCell();
  }

  private spawnBonus(): void {
    const c = this.randomFreeCell();
    this.bonus = { ...c, expireAt: this.gameMs + BONUS_MS };
  }

  private randomFreeCell(): Cell {
    for (let tries = 0; tries < 500; tries++) {
      const c = {
        x: Math.floor(Math.random() * COLS),
        y: Math.floor(Math.random() * ROWS),
      };
      if (this.body.some((s) => s.x === c.x && s.y === c.y)) continue;
      if (this.food.x === c.x && this.food.y === c.y) continue;
      if (this.bonus && this.bonus.x === c.x && this.bonus.y === c.y) continue;
      return c;
    }
      // 极端情况下（蛇几乎占满屏幕）顺序扫描兜底
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (!this.body.some((s) => s.x === x && s.y === y)) return { x, y };
      }
    }
    return { x: 0, y: 0 };
  }

  // ——————————————————————— 状态流转 ———————————————————————

  private startRun(): void {
    this.audio.sfx("start");
    this.body = [
      { x: 6, y: 8 },
      { x: 5, y: 8 },
      { x: 4, y: 8 },
    ];
    this.prevBody = this.body;
    this.dir = "right";
    this.dirQueue = [];
    this.tickMs = BASE_TICK_MS;
    this.acc = 0;
    this.gameMs = 0;
    this.growRemain = 0;
    this.foodsEaten = 0;
    this.score = 0;
    this.length = 3;
    this.bonus = null;
    this.spawnFood();
    this.submitting = false;
    this.submitFailed = false;
    this.pendingName = false;
    this.hud?.setScore(0);
    this.screen = "ready";
    this.readyT = READY_SEC;
  }

  private pause(): void {
    if (this.screen !== "playing") return;
    this.screen = "paused";
    this.audio.stopMusic();
    this.audio.sfx("ui");
  }

  private resume(): void {
    if (this.screen !== "paused") return;
    this.screen = "playing";
    this.audio.startMusic();
    this.audio.sfx("ui");
  }

  private die(): void {
    this.screen = "over";
    this.overT = 0;
    this.audio.stopMusic();
    this.audio.sfx("crash");
    window.setTimeout(() => this.audio.sfx("over"), 260);
    try {
      navigator.vibrate?.(120);
    } catch {
      /* 不支持震动的环境直接忽略 */
    }
    // 本机最高分（浏览器本地存储）
    if (this.score > this.best.score) {
      this.best = { score: this.score, length: this.length };
      highScore.set(this.best);
      this.hud?.setBest(this.best.score);
    }
    // 云端排行榜资格检查（异步；失败静默，玩家仍可在排行榜页看到离线提示）
    this.pendingName = this.score > 0;
    if (this.pendingName && this.port) {
      void this.loadRank().then(() => {
        if (this.screen !== "over" || !this.pendingName) return;
        const top = this.rankEntries;
        const qualifies = !this.rankOffline && top !== null &&
          (top.length < 10 || this.score > top[top.length - 1].score);
        if (qualifies) {
          this.nameChars = ["A", "C", "E"];
          this.cursor = 0;
          this.submitFailed = false;
          this.screen = "entername";
        }
      });
    }
  }

  private toTitle(): void {
    this.audio.sfx("ui");
    this.screen = "title";
  }

  // ——————————————————————— 排行榜 ———————————————————————

  private async loadRank(): Promise<void> {
    if (!this.port) {
      this.rankOffline = true;
      this.rankEntries = null;
      return;
    }
    if (this.tGlobal - this.rankLoadedAt < 30 && this.rankEntries !== null) return;
    try {
      this.rankEntries = await this.port.top();
      this.rankOffline = false;
      this.rankLoadedAt = this.tGlobal;
    } catch {
      this.rankOffline = true;
    }
  }

  private async submitName(): Promise<void> {
    if (this.screen !== "entername" || this.submitting) return;
    const name = this.nameChars.join("").trim() || "NO NAME";
    this.submitting = true;
    this.submitFailed = false;
    this.audio.sfx("ui");
    if (!this.port) {
      // 离线：只回到标题，不阻断游戏
      this.submitting = false;
      this.toTitle();
      return;
    }
    try {
      const entries = await this.port.submit({ name: name.slice(0, NAME_MAX), score: this.score, length: this.length });
      this.rankEntries = entries;
      this.rankLoadedAt = this.tGlobal;
      this.rankOffline = false;
      this.rankFrom = "over";
      this.submitting = false;
      this.screen = "rank";
    } catch {
      this.submitting = false;
      this.submitFailed = true;
    }
  }

  // ——————————————————————— 排行榜管理 ———————————————————————

  /** 密码录入界面：上下调数字，左右移动光标。 */
  private codeNav(dir: Dir): void {
    this.audio.sfx("ui");
    if (dir === "left") {
      this.codeCursor = Math.max(0, this.codeCursor - 1);
      return;
    }
    if (dir === "right") {
      this.codeCursor = Math.min(this.codeDigits.length - 1, this.codeCursor + 1);
      return;
    }
    const d = dir === "up" ? 1 : -1;
    this.codeDigits[this.codeCursor] = String((Number(this.codeDigits[this.codeCursor]) + d + 10) % 10);
  }

  private async confirmAdminCode(): Promise<void> {
    if (!this.port) return;
    const code = this.codeDigits.join("");
    this.audio.sfx("ui");
    try {
      const ok = await this.port.verifyAdmin(code);
      if (!ok) {
        this.manageErr = "WRONG CODE";
        this.manageErrUntil = this.tGlobal + 2;
        this.audio.sfx("crash");
        return;
      }
      this.adminAuthed = true;
      this.adminCode = code;
      this.manageCursor = 0;
      this.manageErr = "";
      this.screen = "rankmanage";
    } catch {
      this.manageErr = "NETWORK ERR";
      this.manageErrUntil = this.tGlobal + 2;
      this.audio.sfx("crash");
    }
  }

  /** 删除管理光标所在的榜单行。 */
  private async deleteSelected(): Promise<void> {
    if (!this.port || this.manageBusy) return;
    const rows = this.rankEntries ?? [];
    const target = rows[this.manageCursor];
    if (!target) return;
    this.manageBusy = true;
    this.audio.sfx("ui");
    try {
      this.rankEntries = await this.port.remove({ adminCode: this.adminCode, id: target.id });
      this.rankLoadedAt = this.tGlobal;
      this.manageErr = "DELETED";
      this.manageErrUntil = this.tGlobal + 1.2;
      this.manageCursor = Math.min(this.manageCursor, Math.max(0, (this.rankEntries?.length ?? 1) - 1));
    } catch (e) {
      // 密码失效（服务端改码等）需重新验证
      const msg = (e as { message?: string })?.message ?? "";
      this.manageErr = msg.includes("FORBIDDEN") || msg.includes("Invalid admin") ? "NO PERMISSION" : "NETWORK ERR";
      this.manageErrUntil = this.tGlobal + 2;
      this.audio.sfx("crash");
      if (this.manageErr === "NO PERMISSION") this.adminAuthed = false;
    } finally {
      this.manageBusy = false;
    }
  }

  // ——————————————————————— 姓名录入 ———————————————————————

  private nameNav(dir: Dir): void {
    if (this.submitting) return;
    this.audio.sfx("ui");
    if (dir === "left") {
      this.cursor = Math.max(0, this.cursor - 1);
    } else if (dir === "right") {
      this.cursor = Math.min(this.nameChars.length, this.cursor + 1);
    } else if (dir === "up" || dir === "down") {
      const delta = dir === "up" ? 1 : -1;
      if (this.cursor === this.nameChars.length) {
        if (this.nameChars.length < NAME_MAX) this.nameChars.push("A");
      }
      const idx = NAME_CHARS.indexOf(this.nameChars[this.cursor]);
      const next = (idx + delta + NAME_CHARS.length) % NAME_CHARS.length;
      this.nameChars[this.cursor] = NAME_CHARS[next];
    }
  }

  private nameBackspace(): void {
    if (this.submitting || this.cursor === 0) return;
    this.nameChars.splice(this.cursor - 1, 1);
    this.cursor--;
    this.audio.sfx("ui");
  }

  private nameType(code: string): void {
    if (this.submitting) return;
    let ch: string | null = null;
    const letter = /^Key([A-Z])$/.exec(code);
    const digit = /^Digit([0-9])$/.exec(code);
    if (letter) ch = letter[1];
    else if (digit) ch = digit[1];
    if (!ch) return;
    if (this.cursor === this.nameChars.length) {
      if (this.nameChars.length >= NAME_MAX) return;
      this.nameChars.push(ch);
    } else {
      this.nameChars[this.cursor] = ch;
    }
    this.cursor = Math.min(this.nameChars.length, this.cursor + 1);
  }

  // ——————————————————————— 主循环 ———————————————————————

  private update(dt: number): void {
    this.tGlobal += dt;
    switch (this.screen) {
      case "ready":
        this.readyT -= dt;
        if (this.readyT <= 0) {
          this.screen = "playing";
          this.audio.startMusic();
        }
        break;
      case "playing": {
        this.gameMs += dt * 1000;
        this.acc += dt * 1000;
        let guard = 0;
        while (this.acc >= this.tickMs && guard++ < 8) {
          this.acc -= this.tickMs;
          this.tick();
          if (this.screen !== "playing") break; // 死亡瞬间保留 acc，结束画面定格在撞死位置
        }
        this.audio.musicTick();
        break;
      }
      case "over":
        this.overT += dt;
        break;
      default:
        break;
    }
  }

  // ——————————————————————— 渲染 ———————————————————————

  private render(): void {
    const c = this.ctx;
    c.fillStyle = PAL.light;
    c.fillRect(0, 0, W, H);

    switch (this.screen) {
      case "title": this.renderTitle(); break;
      case "rank": this.renderRank(); break;
      case "ready": this.renderPlayfield(); this.centerText("READY!", 130, PAL.darkest); break;
      case "playing": this.renderPlayfield(); break;
      case "paused":
        this.renderPlayfield();
        c.fillStyle = "rgba(15, 56, 15, 0.55)";
        c.fillRect(0, Y_OFF, W, ROWS * CELL);
        this.centerText("PAUSE", 130, PAL.light);
        this.centerText("B: RESUME", 168, PAL.mid);
        break;
      case "over": this.renderPlayfield(); this.renderOver(); break;
      case "entername": this.renderPlayfield(); this.renderEnterName(); break;
      case "admincode": this.renderAdminCode(); break;
      case "rankmanage": this.renderRankManage(); break;
    }
    window.__GAME_READY__ = true;
  }

  /**
   * 蛇身移动的插值因子：距离上一次逻辑步进的毫秒数 ÷ 步进间隔。
   * 不能用渲染循环传来的帧级 alpha（16.7ms 进度），否则蛇在一格内会反复
   * 前进又跳回，视觉上就是颤抖。
   */
  private moveAlpha(): number {
    return this.tickMs > 0 ? Math.min(1, this.acc / this.tickMs) : 1;
  }

  private renderTitle(): void {
    // 巡场蛇（在文字下层爬行，路径见 buildAttractPath，避开所有文字）
    this.renderAttractSnake();
    // 标题字（像素字 + 错位投影）
    this.text("SNAKE", W / 2 + 3, 53, 26, PAL.mid, "center");
    this.text("SNAKE", W / 2, 50, 26, PAL.darkest, "center");
    this.text("RETRO POCKET EDITION", W / 2, 83, 8, PAL.dark, "center");
    // 闪烁的开始提示
    if (this.tGlobal % 1.1 < 0.72) {
      this.text("PRESS START", W / 2, 150, 10, PAL.darkest, "center");
    }
    if (this.best.score > 0) {
      this.text(`HI-SCORE ${pad(this.best.score, 5)}`, W / 2, 178, 8, PAL.dark, "center");
    }
    this.text("A: PLAY   SELECT: RANK", W / 2, 256, 8, PAL.dark, "center");
    // 装饰苹果（挨着标题浮动）
    const bob = Math.sin(this.tGlobal * 3) * 2;
    this.pixelApple(W / 2 + 88, 66 + bob);
  }

  private renderAttractSnake(): void {
    const c = this.ctx;
    const L = this.attractPath.length;
    const headIdx = this.tGlobal * 5;
    const N = 11;
    for (let i = N - 1; i >= 0; i--) {
      const p = headIdx - i;
      const i0 = Math.floor(p);
      const f = p - i0;
      const a = this.attractPath[((i0 % L) + L) % L];
      const b = this.attractPath[(((i0 + 1) % L) + L) % L];
      const x = (a.x + (b.x - a.x) * f) * CELL + CELL / 2;
      const y = Y_OFF + (a.y + (b.y - a.y) * f) * CELL + CELL / 2;
      const s = i === 0 ? 13 : 12;
      c.fillStyle = i === 0 ? PAL.darkest : PAL.dark;
      c.fillRect(x - s / 2, y - s / 2, s, s);
    }
  }

  private buildAttractPath(): void {
    // 标题界面文字布局：SNAKE(50-76) / 副标题(88) / PRESS START(150) / HI(178) / 底注(256)
    // 矩形环保持在 y=96..224 带区，左右贴边，不压任何文字。
    const path: Cell[] = [];
    const x0 = 2, y0 = 4, x1 = COLS - 3, y1 = ROWS - 7;
    for (let x = x0; x <= x1; x++) path.push({ x, y: y0 });
    for (let y = y0 + 1; y <= y1; y++) path.push({ x: x1, y });
    for (let x = x1 - 1; x >= x0; x--) path.push({ x, y: y1 });
    for (let y = y1 - 1; y > y0; y--) path.push({ x: x0, y });
    this.attractPath = path;
  }

  private renderRank(): void {
    const c = this.ctx;
    this.text("RANKING", W / 2 + 2, 41, 16, PAL.mid, "center");
    this.text("RANKING", W / 2, 39, 16, PAL.darkest, "center");

    if (this.rankOffline) {
      this.centerText("OFFLINE", 120, PAL.dark);
      this.centerText("CAN NOT LOAD RANK", 148, PAL.dark);
    } else if (this.rankEntries === null) {
      this.centerText("LOADING...", 130, PAL.dark);
    } else if (this.rankEntries.length === 0) {
      this.centerText("NO DATA YET", 120, PAL.dark);
      this.centerText("BE THE FIRST!", 148, PAL.dark);
    } else {
      const rows = this.rankEntries.slice(0, 10);
      rows.forEach((r, i) => {
        const y = 76 + i * 18;
        const mine = !!r.mine;
        if (mine) {
          c.fillStyle = PAL.darkest;
          c.fillRect(38, y - 3, W - 76, 16);
        }
        const color = mine ? PAL.light : PAL.dark;
        const rankTxt = `${r.rank ?? i + 1}`.padEnd(2, " ");
        const name = r.name.toUpperCase().slice(0, 8).padEnd(8, " ");
        this.text(`${rankTxt} ${name} ${pad(r.score, 5)}`, 44, y, 8, color, "left");
        if (mine) this.text("◀", W - 52, y, 8, PAL.mid, "left");
      });
    }

    const blink = this.tGlobal % 1.1 < 0.72;
    if (blink) {
      const footer = this.rankFrom === "over" ? "A: TITLE   B: AGAIN" : "A / B: BACK";
      this.text(footer, W / 2, 246, 8, PAL.dark, "center");
      if (this.port) this.text("X / HOLD SELECT: ADMIN", W / 2, 262, 8, PAL.dark, "center");
    }
  }

  /** 管理模式：密码输入。 */
  private renderAdminCode(): void {
    const c = this.ctx;
    this.text("ADMIN MODE", W / 2 + 2, 41, 16, PAL.mid, "center");
    this.text("ADMIN MODE", W / 2, 39, 16, PAL.darkest, "center");
    this.text("ENTER ADMIN CODE", W / 2, 92, 8, PAL.dark, "center");

    const chW = 22;
    const x0 = W / 2 - (this.codeDigits.length * chW) / 2;
    for (let i = 0; i < this.codeDigits.length; i++) {
      const x = x0 + i * chW;
      if (i === this.codeCursor) {
        c.fillStyle = PAL.darkest;
        c.fillRect(x + 2, 118, chW - 4, 22);
        this.text("▲", x + chW / 2, 108, 8, PAL.dark, "center");
      }
      this.text(this.codeDigits[i], x + chW / 2, 124, 10, i === this.codeCursor ? PAL.light : PAL.darkest, "center");
    }

    if (this.manageErr && this.tGlobal < this.manageErrUntil) {
      this.text(this.manageErr, W / 2, 168, 8, PAL.darkest, "center");
    }
    this.text("↑↓: DIGIT ←→: MOVE", W / 2, 206, 8, PAL.dark, "center");
    this.text("A: OK   B: BACK", W / 2, 222, 8, PAL.dark, "center");
  }

  /** 管理模式：光标选择榜单行，A 删除。 */
  private renderRankManage(): void {
    const c = this.ctx;
    this.text("RANKING -ADMIN-", W / 2 + 2, 41, 12, PAL.mid, "center");
    this.text("RANKING -ADMIN-", W / 2, 39, 12, PAL.darkest, "center");

    const rows = this.rankEntries ?? [];
    if (this.rankOffline) {
      this.centerText("OFFLINE", 120, PAL.dark);
      this.centerText("CAN NOT LOAD RANK", 148, PAL.dark);
    } else if (rows.length === 0) {
      this.centerText("NO DATA YET", 130, PAL.dark);
    } else {
      rows.slice(0, 10).forEach((r, i) => {
        const y = 76 + i * 18;
        const selected = i === this.manageCursor;
        if (selected) {
          c.fillStyle = PAL.darkest;
          c.fillRect(34, y - 3, W - 68, 16);
        }
        const color = selected ? PAL.light : PAL.dark;
        const rankTxt = `${r.rank ?? i + 1}`.padEnd(2, " ");
        const name = r.name.toUpperCase().slice(0, 8).padEnd(8, " ");
        this.text(`${rankTxt} ${name} ${pad(r.score, 5)}`, 44, y, 8, color, "left");
        this.text("DEL", W - 62, y, 8, selected ? PAL.mid : PAL.dark, "left");
      });
    }

    if (this.manageErr && this.tGlobal < this.manageErrUntil) {
      this.text(this.manageErr, W / 2, 234, 8, PAL.darkest, "center");
    }
    if (this.tGlobal % 1.1 < 0.72) {
      this.text("↑↓: MOVE  A: DELETE  B: EXIT", W / 2, 254, 8, PAL.dark, "center");
    }
    if (this.manageBusy) this.text("WORKING...", W / 2, 206, 8, PAL.dark, "center");
  }

  private renderOver(): void {
    const c = this.ctx;
    c.fillStyle = "rgba(155, 188, 15, 0.65)";
    c.fillRect(0, Y_OFF, W, ROWS * CELL);
    this.text("GAME OVER", W / 2 + 2, 73, 16, PAL.mid, "center");
    this.text("GAME OVER", W / 2, 71, 16, PAL.darkest, "center");
    this.text(`SCORE ${pad(this.score, 5)}`, W / 2, 108, 10, PAL.dark, "center");
    this.text(`BEST  ${pad(this.best.score, 5)}`, W / 2, 128, 10, PAL.dark, "center");
    if (this.pendingName && this.port) {
      if (this.tGlobal % 1 < 0.66) {
        this.text("CHECKING RANK...", W / 2, 164, 8, PAL.dark, "center");
      }
    } else if (this.tGlobal % 1.1 < 0.72) {
      this.text("A: RETRY   B: TITLE", W / 2, 164, 8, PAL.dark, "center");
      this.text("SELECT: RANK", W / 2, 182, 8, PAL.dark, "center");
    }
  }

  private renderEnterName(): void {
    const c = this.ctx;
    c.fillStyle = "rgba(155, 188, 15, 0.72)";
    c.fillRect(0, Y_OFF, W, ROWS * CELL);
    this.text("NEW RECORD!", W / 2, 62, 14, PAL.darkest, "center");
    this.text(`SCORE ${pad(this.score, 5)}`, W / 2, 92, 10, PAL.dark, "center");
    this.text("ENTER YOUR NAME", W / 2, 122, 8, PAL.dark, "center");

    // 名字行：光标字符反白
    const chW = 16;
    const total = this.nameChars.length;
    const x0 = W / 2 - (total * chW) / 2;
    for (let i = 0; i <= total; i++) {
      const x = x0 + i * chW;
      if (i === this.cursor) {
        c.fillStyle = PAL.darkest;
        c.fillRect(x + 1, 140, chW - 2, 16);
        this.text("▲", x + chW / 2, 132, 8, PAL.dark, "center");
      }
      if (i < total) {
        this.text(this.nameChars[i], x + chW / 2, 144, 8, i === this.cursor ? PAL.light : PAL.darkest, "center");
      }
    }
    // 下划线槽
    c.fillStyle = PAL.dark;
    for (let i = 0; i < NAME_MAX; i++) {
      c.fillRect(x0 + i * chW + 2, 160, chW - 4, 1);
    }

    if (this.submitting) {
      this.text("SENDING...", W / 2, 190, 8, PAL.dark, "center");
    } else if (this.submitFailed) {
      this.text("NETWORK ERROR", W / 2, 184, 8, PAL.dark, "center");
      this.text("A: RETRY   B: SKIP", W / 2, 200, 8, PAL.dark, "center");
    } else {
      this.text("↑↓: CHAR ←→: MOVE", W / 2, 184, 8, PAL.dark, "center");
      this.text("A: OK   B: CANCEL", W / 2, 200, 8, PAL.dark, "center");
    }
  }

  private renderPlayfield(): void {
    const alpha = this.moveAlpha();
    const c = this.ctx;
    // HUD 保留条
    c.fillStyle = PAL.mid;
    c.fillRect(0, 0, W, HUD_H);
    c.fillStyle = PAL.dark;
    c.fillRect(0, HUD_H - 1, W, 1);

    // 棋盘格底纹
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if ((x + y) % 2 === 0) {
          c.fillStyle = PAL.mid;
          c.fillRect(x * CELL, Y_OFF + y * CELL, CELL, CELL);
        }
      }
    }

    // 食物（像素苹果，轻微脉动）
    const pulse = 1 + Math.sin(this.tGlobal * 6) * 0.08;
    this.pixelApple(this.food.x * CELL + CELL / 2, Y_OFF + this.food.y * CELL + CELL / 2, pulse);

    // 奖励（闪烁菱形 + 倒计时环）
    if (this.bonus) {
      const bx = this.bonus.x * CELL + CELL / 2;
      const by = Y_OFF + this.bonus.y * CELL + CELL / 2;
      const blink = Math.floor(this.tGlobal * 8) % 2 === 0;
      const remain = Math.max(0, this.bonus.expireAt - this.gameMs) / BONUS_MS;
      c.fillStyle = blink ? PAL.darkest : PAL.dark;
      c.beginPath();
      c.moveTo(bx, by - 6);
      c.lineTo(bx + 6, by);
      c.lineTo(bx, by + 6);
      c.lineTo(bx - 6, by);
      c.closePath();
      c.fill();
      c.strokeStyle = PAL.dark;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(bx, by, 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remain);
      c.stroke();
      c.lineWidth = 1;
    }

    // 蛇（插值平滑移动）
    const n = this.body.length;
    for (let i = n - 1; i >= 0; i--) {
      const cur = this.body[i];
      const prev = this.prevBody[Math.min(i, this.prevBody.length - 1)] ?? cur;
      const px = (prev.x + (cur.x - prev.x) * alpha) * CELL;
      const py = Y_OFF + (prev.y + (cur.y - prev.y) * alpha) * CELL;
      const inset = i === 0 ? 1 : 2;
      c.fillStyle = i === 0 ? PAL.darkest : PAL.dark;
      c.fillRect(px + inset, py + inset, CELL - inset * 2, CELL - inset * 2);
      if (i === 0) {
        // 眼睛朝向
        const v = DIR_VEC[this.dir];
        const ex = px + CELL / 2 + v.x * 3;
        const ey = py + CELL / 2 + v.y * 3;
        c.fillStyle = PAL.light;
        const ox = v.y !== 0 ? 3 : 0;
        const oy = v.x !== 0 ? 3 : 0;
        c.fillRect(ex - 2 + ox, ey - 2 + oy, 3, 3);
        c.fillRect(ex - 2 - ox, ey - 2 - oy, 3, 3);
      }
    }
  }

  /** 像素苹果（上下两块 + 叶子），中心坐标。 */
  private pixelApple(cx: number, cy: number, scale = 1): void {
    const c = this.ctx;
    const s = 4.2 * scale;
    c.fillStyle = PAL.darkest;
    c.fillRect(cx - s, cy - s * 0.45, s * 2, s * 1.55);        // 果身
    c.fillRect(cx - s * 0.62, cy - s * 0.95, s * 1.24, s * 0.55); // 顶部收口
    c.fillStyle = PAL.dark;
    c.fillRect(cx + s * 0.15, cy - s * 1.45, s * 0.55, s * 0.6);  // 叶子
    c.fillStyle = PAL.mid;
    c.fillRect(cx - s * 0.65, cy - s * 0.15, s * 0.42, s * 0.42); // 高光
  }

  private text(
    str: string,
    x: number,
    y: number,
    size: number,
    color: string,
    align: CanvasTextAlign = "left",
  ): void {
    const c = this.ctx;
    c.font = `${size}px "Press Start 2P", "Courier New", monospace`;
    c.textAlign = align;
    c.textBaseline = "top";
    c.fillStyle = color;
    c.fillText(str, x, y);
  }

  private centerText(str: string, y: number, color: string): void {
    this.text(str, W / 2, y, 10, color, "center");
  }

  /** 自检探针：scripts/verify-game.mjs 用它断言方向映射（W 上行 z 减小，D 右行 x 增大）。 */
  probe(): { x: number; y: number; z: number } {
    const head = this.body[0] ?? { x: 0, y: 0 };
    return { x: head.x, y: 0, z: head.y };
  }

  /** 只读状态探针：自动化验证用（屏幕状态 / 分数 / 蛇头逻辑格与插值渲染位置）。 */
  debugState(): {
    screen: Screen;
    score: number;
    head: Cell;
    headPx: Cell;
    food: Cell;
    bonus: Cell | null;
    length: number;
  } {
    const head = this.body[0] ?? { x: 0, y: 0 };
    const prev = this.prevBody[0] ?? head;
    const a = this.moveAlpha();
    return {
      screen: this.screen,
      score: this.score,
      head,
      headPx: {
        x: (prev.x + (head.x - prev.x) * a) * CELL,
        y: (prev.y + (head.y - prev.y) * a) * CELL,
      },
      food: this.food,
      bonus: this.bonus ? { x: this.bonus.x, y: this.bonus.y } : null,
      length: this.length,
    };
  }
}

function pad(n: number, len: number): string {
  return String(Math.floor(n)).padStart(len, "0");
}

declare global {
  interface Window {
    /** scripts/verify-game.mjs 依赖这两个钩子，勿删。 */
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
    /** 只读调试状态（自动化验证用）。 */
    __snakeState?: () => {
      screen: Screen;
      score: number;
      head: { x: number; y: number };
      headPx: { x: number; y: number };
      food: { x: number; y: number };
      bonus: { x: number; y: number } | null;
      length: number;
    };
  }
}
