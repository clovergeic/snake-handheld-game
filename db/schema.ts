import {
  mysqlTable,
  serial,
  varchar,
  int,
  timestamp,
} from "drizzle-orm/mysql-core";

/** 贪吃蛇云端排行榜：只保留前 50 名，提交时自动裁剪。 */
export const snakeScores = mysqlTable("snake_scores", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 12 }).notNull(),
  score: int("score").notNull(),
  length: int("length").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
