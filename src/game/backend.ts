/**
 * backend.ts — 排行榜后端客户端（vanilla tRPC，游戏逻辑在 React 树之外，不能用 hooks）。
 * 模块级单例；只在「打开排行榜」与「游戏结束提交」两个离散事件触发请求，结果缓存进模块状态。
 * 请求失败由 snake.ts 自行处理（离线提示 / 重试），这里不抛出未处理异常。
 */

import { createTRPCClient, httpBatchLink } from "@trpc/client";
import type { CreateTRPCReact } from "@trpc/react-query";
import superjson from "superjson";
import { trpc } from "@/providers/trpc";
import type { LeaderboardPort, RankEntry } from "./snake";

// 从 graft 生成的 React client 上推导 router 类型 —— 游戏代码永不 import api/。
type AppRouter = typeof trpc extends CreateTRPCReact<infer R, any> ? R : never;

const client = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      fetch: (input, init) => globalThis.fetch(input, { ...(init ?? {}), credentials: "include" }),
    }),
  ],
});

export const leaderboardPort: LeaderboardPort = {
  async top(): Promise<RankEntry[]> {
    return client.leaderboard.top.query();
  },
  async verifyAdmin(adminCode: string): Promise<boolean> {
    return client.leaderboard.verify.query({ adminCode });
  },
  async remove(entry: { adminCode: string; id: number }): Promise<RankEntry[]> {
    return client.leaderboard.remove.mutate(entry);
  },
  async submit(entry: { name: string; score: number; length: number }): Promise<RankEntry[]> {
    const rows: RankEntry[] = await client.leaderboard.submit.mutate(entry);
    // 后端返回的最新榜单里标记「我」的那一条（分数 + 名字匹配最后一条提交）
    let marked = false;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (!marked && rows[i].name === entry.name && rows[i].score === entry.score) {
        rows[i] = { ...rows[i], mine: true };
        marked = true;
      }
    }
    return rows;
  },
};
