-- 三端（vanilla / vue / react）的大屏与组件库数据隔离（ADR-0119 跨案例隔离扩展）。
--
-- 之前只有线上物料包按案例隔离，`Screen` / `ComponentDraft` / `ComponentFragment` 三端共享，
-- 于是 A 端创建、引用了 A 端独有物料的大屏会出现在 B 端，并在 B 端因物料缺失渲染报错。
-- 这里给三张表加 `caseName` 维度，并把历史数据清空重来（示例库，用户已确认可丢弃）。

-- 清空历史共享数据（之后由各案例的启动期播种重新生成大屏种子）。
DELETE FROM "Screen";
DELETE FROM "ComponentDraft";
DELETE FROM "ComponentFragment";

-- 大屏：加归属案例列并建索引。
ALTER TABLE "Screen" ADD COLUMN "caseName" TEXT NOT NULL DEFAULT 'vanilla';
CREATE INDEX "Screen_caseName_idx" ON "Screen"("caseName");

-- 原子组件草稿：唯一键从 (type) 改为 (caseName, type)，同一 type 可在三端各存一份。
DROP INDEX "ComponentDraft_type_key";
ALTER TABLE "ComponentDraft" ADD COLUMN "caseName" TEXT NOT NULL DEFAULT 'vanilla';
CREATE UNIQUE INDEX "ComponentDraft_caseName_type_key" ON "ComponentDraft"("caseName", "type");

-- 组件库组合：主键从 (id) 改为 (caseName, id)，同一分片 id 可在三端各存一份。
-- SQLite 不支持改主键，按当前 schema 重建表（数据已在上方清空）。
DROP TABLE "ComponentFragment";
CREATE TABLE "ComponentFragment" (
    "caseName" TEXT NOT NULL DEFAULT 'vanilla',
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "definition" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("caseName", "id")
);
CREATE INDEX "ComponentFragment_updatedAt_idx" ON "ComponentFragment"("updatedAt");
