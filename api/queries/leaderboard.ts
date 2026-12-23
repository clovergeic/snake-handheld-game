/**
 * leaderboard.ts — 排行榜查询：前 N 名 / 提交并裁剪。
 * 始终使用 Drizzle 类型安全查询，不写裸 SQL。
 */

import { desc, eq, notInArray } from "drizzle-orm";
import { getDb } from "./connection";
import { snakeScores } from "@db/schema";

export interface RankRow {
  id: number;
  rank: number;
  name: string;
  score: number;
  length: number;
}

const KEEP_TOP = 50;

/** 管理密码：可用环境变量覆盖，默认 0000（无登录体系的轻量保护，防随手乱删）。 */
export function adminCodeOk(code: string): boolean {
  return code === (process.env.SNAKE_ADMIN_CODE ?? "0000");
}

export async function getTopScores(limit = 10): Promise<RankRow[]> {
  const db = getDb();
  const rows = await db
    .select({ id: snakeScores.id, name: snakeScores.name, score: snakeScores.score, length: snakeScores.length })
    .from(snakeScores)
    .orderBy(desc(snakeScores.score), desc(snakeScores.id))
    .limit(limit);
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

/** 删除单条成绩（需管理密码）；返回删除后的最新前 10 名。 */
export async function removeScore(input: { adminCode: string; id: number }): Promise<RankRow[]> {
  if (!adminCodeOk(input.adminCode)) {
    const err = new Error("Invalid admin code") as Error & { code: string };
    err.code = "FORBIDDEN";
    throw err;
  }
  const db = getDb();
  await db.delete(snakeScores).where(eq(snakeScores.id, input.id));
  return getTopScores(10);
}

export async function addScore(input: {
  name: string;
  score: number;
  length: number;
}): Promise<RankRow[]> {
  const db = getDb();
  await db.insert(snakeScores).values({
    name: input.name,
    score: input.score,
    length: input.length,
  });
  // 裁剪：只保留前 KEEP_TOP 名，防止表无限增长。
  // 按排名取前 KEEP_TOP 的 id，其余删除（并发提交下的轻微竞态对游戏排行榜可接受）。
  const keepRows = await db
    .select({ id: snakeScores.id })
    .from(snakeScores)
    .orderBy(desc(snakeScores.score), desc(snakeScores.id))
    .limit(KEEP_TOP);
  if (keepRows.length > 0) {
    await db.delete(snakeScores).where(notInArray(snakeScores.id, keepRows.map((r) => r.id)));
  }
  return getTopScores(10);
}
