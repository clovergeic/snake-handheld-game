/**
 * localLeaderboard.ts — 离线（APK 内）排行榜：存 localStorage，前 10 名。
 * 与云端接口同一 LeaderboardPort 形状，游戏代码零改动切换。
 * 本地存储不跨设备同步、清除应用数据会丢失 —— 与 web 版的云端榜不同，APK 版榜单纯机保存。
 */

import type { LeaderboardPort, RankEntry } from "./snake";

const KEY = "game.localRank";
const MAX = 10;

interface StoredRow {
  name: string;
  score: number;
  length: number;
}

function load(): StoredRow[] {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? (JSON.parse(raw) as StoredRow[]) : [];
    if (!Array.isArray(arr)) return [];
    return arr.filter((r) => typeof r?.name === "string" && typeof r?.score === "number");
  } catch {
    return [];
  }
}

function save(rows: StoredRow[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(rows.slice(0, MAX)));
  } catch {
    /* 存储不可用不阻断游戏 */
  }
}

function toEntries(rows: StoredRow[], mine?: StoredRow): RankEntry[] {
  return rows.slice(0, MAX).map((r, i) => ({
    id: i + 1,
    rank: i + 1,
    name: r.name,
    score: r.score,
    length: r.length,
    mine: mine !== undefined && r === mine,
  }));
}

export const localLeaderboard: LeaderboardPort = {
  async top(): Promise<RankEntry[]> {
    return toEntries(load());
  },
  async submit(entry: { name: string; score: number; length: number }): Promise<RankEntry[]> {
    const rows = load();
    const row: StoredRow = { name: entry.name, score: entry.score, length: entry.length };
    rows.push(row);
    rows.sort((a, b) => b.score - a.score);
    save(rows);
    return toEntries(rows, row);
  },
  async verifyAdmin(): Promise<boolean> {
    return false; // 离线榜不提供删除管理
  },
  async remove(): Promise<RankEntry[]> {
    throw new Error("offline rank has no admin");
  },
};
