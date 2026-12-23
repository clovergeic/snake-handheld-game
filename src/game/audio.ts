/**
 * audio.ts — Web Audio 合成的复古芯片音效 + 8 步进琶音背景音乐 + 静音记忆。
 * 无任何音频资源文件，全部运行时合成；浏览器要求首次用户交互后才能出声，
 * 因此首次 pointerdown / keydown 时解锁 AudioContext。
 */

export type SfxId =
  | "turn"    // 转向：轻快的短促 tick
  | "eat"     // 吃到普通食物：上行滑音
  | "bonus"   // 吃到奖励：两音琶音
  | "crash"   // 撞墙 / 咬到自己：噪声爆点
  | "start"   // 开局号角：三音上行
  | "over"    // 游戏结束：下行哀鸣
  | "ui";     // 界面切换

const MUTE_KEY = "game.muted";

// localStorage 可能不可用（隐私模式、预览 iframe 内被禁用），绝不能因此让游戏起不来。
function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}
function writeMuted(v: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, v ? "1" : "0");
  } catch {
    // 本次会话内存标记仍然有效
  }
}

interface Tone {
  f: number;      // 频率 Hz
  d: number;      // 时值 秒
  t?: OscillatorType;
  g?: number;     // 音量
  slide?: number; // 滑音目标频率（可选）
}

/** 每个音效由若干音符组成，按偏移时间依次播放。 */
const SFX: Record<SfxId, { tones: Tone[]; gap?: number }> = {
  turn: { tones: [{ f: 620, d: 0.045, t: "square", g: 0.05, slide: 480 }] },
  eat: { tones: [{ f: 520, d: 0.07, t: "square", g: 0.12, slide: 1040 }] },
  bonus: { tones: [{ f: 880, d: 0.06, t: "square", g: 0.12 }, { f: 1320, d: 0.09, t: "square", g: 0.12 }], gap: 0.07 },
  crash: { tones: [{ f: 160, d: 0.22, t: "sawtooth", g: 0.28, slide: 40 }], gap: 0 },
  start: { tones: [{ f: 523, d: 0.08, t: "square", g: 0.1 }, { f: 659, d: 0.08, t: "square", g: 0.1 }, { f: 784, d: 0.12, t: "square", g: 0.1 }], gap: 0.09 },
  over: { tones: [{ f: 392, d: 0.14, t: "triangle", g: 0.14 }, { f: 330, d: 0.14, t: "triangle", g: 0.14 }, { f: 262, d: 0.14, t: "triangle", g: 0.14 }, { f: 196, d: 0.3, t: "triangle", g: 0.16 }], gap: 0.13 },
  ui: { tones: [{ f: 440, d: 0.05, t: "square", g: 0.07, slide: 560 }] },
};

/** 背景音乐：16 步琶音循环（A 小调），游戏进行中由 musicTick 驱动。 */
const MUSIC_STEPS: number[] = [
  220, 0, 330, 0, 262, 0, 392, 0, 220, 0, 330, 0, 440, 392, 330, 262,
];
const MUSIC_STEP_SEC = 0.115;

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private musicOn = false;
  private musicStep = 0;
  private musicNextAt = 0;
  private disposed = false;
  muted = false;

  // 浏览器要求首次用户交互后才能启动 AudioContext
  private readonly unlock = () => {
    this.ensureCtx();
    this.detachUnlock();
  };

  constructor() {
    this.muted = readMuted();
    window.addEventListener("pointerdown", this.unlock);
    window.addEventListener("keydown", this.unlock);
  }

  private detachUnlock(): void {
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
  }

  /** 释放全部资源；从 stopGame 的销毁路径调用，避免 StrictMode 双挂载泄漏 AudioContext。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachUnlock();
    this.musicOn = false;
    this.master?.disconnect();
    this.master = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") void ctx.close();
  }

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    writeMuted(this.muted);
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  /** 播放一个合成音效；静音时连 AudioContext 都不创建。 */
  sfx(id: SfxId): void {
    if (this.disposed || this.muted) return;
    const ctx = this.ensureCtx();
    if (!this.master) return;
    const spec = SFX[id];
    let at = ctx.currentTime + 0.01;
    for (const tone of spec.tones) {
      this.tone(ctx, tone, at);
      at += spec.gap ?? tone.d;
    }
    if (id === "crash") this.noise(ctx, at - (spec.gap ?? 0));
  }

  private tone(ctx: AudioContext, t: Tone, at: number): void {
    if (!this.master) return;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = t.t ?? "square";
    osc.frequency.setValueAtTime(t.f, at);
    if (t.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(1, t.slide), at + t.d);
    const g = t.g ?? 0.12;
    env.gain.setValueAtTime(g, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + t.d);
    osc.connect(env).connect(this.master);
    osc.start(at);
    osc.stop(at + t.d + 0.02);
  }

  /** 噪声爆点（撞击感）：一次性白噪声缓冲。 */
  private noise(ctx: AudioContext, at: number): void {
    if (!this.master) return;
    if (!this.noiseBuf) {
      const len = ctx.sampleRate * 0.25;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      let seed = 22222; // 固定种子，避免依赖 Math.random 也保证可复现
      for (let i = 0; i < len; i++) {
        seed = (seed * 16807) % 2147483647;
        data[i] = (seed / 2147483647) * 2 - 1;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.22, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
    src.connect(env).connect(this.master);
    src.start(at);
    src.stop(at + 0.26);
  }

  /** 背景音乐开关（游戏进行中调用 tick 驱动）。 */
  startMusic(): void {
    if (this.disposed) return;
    this.ensureCtx();
    this.musicOn = true;
    this.musicStep = 0;
    this.musicNextAt = 0;
  }

  stopMusic(): void {
    this.musicOn = false;
  }

  /**
   * 由游戏循环每帧调用：快到下一个步进点时排入音符。
   * 静音时直接跳过（不创建上下文）。
   */
  musicTick(): void {
    if (this.disposed || !this.musicOn || this.muted) return;
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    if (this.musicNextAt < now) this.musicNextAt = now + 0.02;
    while (this.musicNextAt < now + 0.18) {
      const f = MUSIC_STEPS[this.musicStep % MUSIC_STEPS.length];
      if (f > 0) {
        this.tone(ctx, { f, d: MUSIC_STEP_SEC * 0.9, t: "square", g: 0.035 }, this.musicNextAt);
      }
      this.musicStep++;
      this.musicNextAt += MUSIC_STEP_SEC;
    }
  }
}
