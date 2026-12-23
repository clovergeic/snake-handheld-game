import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery } from "./middleware";
import { getTopScores, addScore, removeScore, adminCodeOk } from "./queries/leaderboard";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),

  leaderboard: createRouter({
    /** 前 10 名 */
    top: publicQuery.query(() => getTopScores(10)),
    /** 提交成绩：返回提交后的最新前 10 名 */
    submit: publicQuery
      .input(
        z.object({
          name: z.string().trim().min(1).max(12),
          score: z.number().int().min(1).max(1_000_000),
          length: z.number().int().min(4).max(500),
        }),
      )
      .mutation(({ input }) => addScore(input)),
    /** 校验管理密码（不返回密码相关信息，仅布尔） */
    verify: publicQuery
      .input(z.object({ adminCode: z.string().min(1).max(32) }))
      .query(({ input }) => adminCodeOk(input.adminCode)),
    /** 删除单条成绩（需管理密码） */
    remove: publicQuery
      .input(
        z.object({
          adminCode: z.string().min(1).max(32),
          id: z.number().int().positive(),
        }),
      )
      .mutation(async ({ input }) => {
        try {
          return await removeScore(input);
        } catch (e) {
          if ((e as { code?: string }).code === "FORBIDDEN") {
            throw new TRPCError({ code: "FORBIDDEN", message: "Invalid admin code" });
          }
          throw e;
        }
      }),
  }),
});

export type AppRouter = typeof appRouter;
