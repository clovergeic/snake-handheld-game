/**
 * Home.tsx — 复古掌机外壳（DOM）+ 游戏挂载。
 *
 * React 只负责外壳：机身、十字键、A/B、START/SELECT、HUD 条与操作提示。
 * 游戏本体（canvas 渲染、主循环、输入）在 src/game/，通过 startGame / getController 交互；
 * HUD 采用直接写 textContent 的方式更新，不触发 React 重渲染。
 */

import { useEffect, useRef, type ReactElement } from "react";
import { startGame, stopGame, getController } from "@/game/boot";
import type { Hud } from "@/game/snake";

type DpadDir = "up" | "down" | "left" | "right";

const ARROWS: Record<DpadDir, ReactElement> = {
  up: (
    <svg viewBox="0 0 12 8" aria-hidden="true">
      <path d="M1 7 L6 1 L11 7 Z" fill="currentColor" />
    </svg>
  ),
  down: (
    <svg viewBox="0 0 12 8" aria-hidden="true">
      <path d="M1 1 L6 7 L11 1 Z" fill="currentColor" />
    </svg>
  ),
  left: (
    <svg viewBox="0 0 8 12" aria-hidden="true">
      <path d="M7 1 L1 6 L7 11 Z" fill="currentColor" />
    </svg>
  ),
  right: (
    <svg viewBox="0 0 8 12" aria-hidden="true">
      <path d="M1 1 L7 6 L1 11 Z" fill="currentColor" />
    </svg>
  ),
};

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const bestRef = useRef<HTMLSpanElement>(null);
  const muteRef = useRef<HTMLSpanElement>(null);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    startGame(canvas);

    // HUD：直接写 DOM，避开 React 渲染开销
    const last = { score: -1, best: -1 };
    const hud: Hud = {
      setScore(n: number) {
        if (scoreRef.current && last.score !== n) {
          last.score = n;
          scoreRef.current.textContent = String(n).padStart(4, "0");
        }
      },
      setBest(n: number) {
        if (bestRef.current && last.best !== n) {
          last.best = n;
          bestRef.current.textContent = String(n).padStart(4, "0");
        }
      },
      setMuted(m: boolean) {
        if (muteRef.current) muteRef.current.style.visibility = m ? "visible" : "hidden";
      },
    };
    getController()?.attachHud(hud);

    return () => stopGame();
  }, []);

  const dpad = (dir: DpadDir) => (e: React.PointerEvent) => {
    e.preventDefault();
    getController()?.pressDpad(dir);
  };
  const btn = (fn: "pressA" | "pressB" | "pressStart" | "pressSelect") => (e: React.PointerEvent) => {
    e.preventDefault();
    getController()?.[fn]();
  };

  // SELECT：短按 = 切换排行榜 / 返回；长按（≥0.7s）= 进入管理模式
  const selectTimer = useRef<number | null>(null);
  const selectDown = (e: React.PointerEvent) => {
    e.preventDefault();
    selectTimer.current = window.setTimeout(() => {
      selectTimer.current = null;
      getController()?.pressSelectLong();
    }, 700);
  };
  const selectUp = (e: React.PointerEvent) => {
    e.preventDefault();
    if (selectTimer.current !== null) {
      window.clearTimeout(selectTimer.current);
      selectTimer.current = null;
      getController()?.pressSelect();
    }
  };
  useEffect(() => () => {
    if (selectTimer.current !== null) window.clearTimeout(selectTimer.current);
  }, []);

  // 屏幕上滑动 = 方向输入（触屏）
  const onSwipeStart = (e: React.PointerEvent) => {
    swipeRef.current = { x: e.clientX, y: e.clientY };
  };
  const onSwipeEnd = (e: React.PointerEvent) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    getController()?.pressDpad(
      Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"),
    );
  };

  return (
    <div className="room">
      <main className="console" aria-label="复古掌上游戏机">
        <div className="c-top">
          <span className="c-led" aria-hidden="true" />
          <span className="c-power">POWER</span>
          <span className="c-brand">
            SNAKE BOY<span className="c-brand-cn"> 复古掌机</span>
          </span>
        </div>

        <div className="c-bezel">
          <div className="c-bezel-strip" aria-hidden="true" />
          <div className="c-screen" onPointerDown={onSwipeStart} onPointerUp={onSwipeEnd}>
            <canvas id="game-canvas" ref={canvasRef} width={320} height={288} />
            <div className="c-hud">
              <span className="c-hud-label">
                SCORE&nbsp;<span ref={scoreRef} className="c-hud-num">0000</span>
              </span>
              <span className="c-hud-mid">
                <span ref={muteRef} className="c-hud-mute" style={{ visibility: "hidden" }}>
                  ● MUTE
                </span>
              </span>
              <span className="c-hud-label">
                HI&nbsp;<span ref={bestRef} className="c-hud-num">0000</span>
              </span>
            </div>
            <div className="c-glass" aria-hidden="true" />
          </div>
          <div className="c-bezel-cap">DOT MATRIX WITH STEREO SOUND</div>
        </div>

        <div className="c-controls">
          <div className="c-dpad" role="group" aria-label="方向键">
            <button type="button" className="c-db c-db-up" aria-label="向上" onPointerDown={dpad("up")}>
              {ARROWS.up}
            </button>
            <button type="button" className="c-db c-db-left" aria-label="向左" onPointerDown={dpad("left")}>
              {ARROWS.left}
            </button>
            <span className="c-dpad-center" aria-hidden="true" />
            <button type="button" className="c-db c-db-right" aria-label="向右" onPointerDown={dpad("right")}>
              {ARROWS.right}
            </button>
            <button type="button" className="c-db c-db-down" aria-label="向下" onPointerDown={dpad("down")}>
              {ARROWS.down}
            </button>
          </div>
          <div className="c-ab">
            <button type="button" className="c-round" aria-label="B 键：返回或暂停" onPointerDown={btn("pressB")}>
              B
            </button>
            <button
              type="button"
              className="c-round c-round-a"
              aria-label="A 键：确认"
              onPointerDown={btn("pressA")}
            >
              A
            </button>
          </div>
        </div>

        <div className="c-meta">
          <button type="button" className="c-pill" onPointerDown={selectDown} onPointerUp={selectUp} onPointerLeave={selectUp} aria-label="SELECT 键，长按进入管理模式">
            SELECT
          </button>
          <button type="button" className="c-pill" onPointerDown={btn("pressStart")}>
            START
          </button>
        </div>

        <div className="c-bottom" aria-hidden="true">
          <span className="c-groove" />
          <span className="c-groove" />
          <span className="c-speaker">
            <i /><i /><i /><i /><i /><i />
          </span>
        </div>
      </main>

      <footer className="hints">
        <p>
          <strong>键盘</strong>　方向键 / WASD 移动 · 空格 / 回车 开始 · Esc 暂停 · M 静音
        </p>
        <p>
          <strong>触屏</strong>　十字键移动，或在屏幕上滑动 · A 确认 · B 返回 / 暂停 · SELECT 看排行
        </p>
        <p className="hints-dim">云端排行榜与本机最高分会自动保存。</p>
      </footer>
    </div>
  );
}
