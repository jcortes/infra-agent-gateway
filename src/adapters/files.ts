import { appendFile, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AuditEntry, AuditLog, PlanRecord, PlanStore } from "../ports.js";
import { newestApplied } from "./memory.js";

/** Plans persist on disk because `pnpm approve` runs in a separate process. */
export function createFilePlanStore(dir: string): PlanStore {
  const base = (id: string) => path.join(dir, id.replace(/[^a-z0-9-]/gi, ""));
  const file = (id: string) => `${base(id)}.json`;
  return {
    async save(record) {
      await mkdir(dir, { recursive: true });
      const tmp = `${file(record.planId)}.tmp`;
      await writeFile(tmp, JSON.stringify(record, null, 2));
      await rename(tmp, file(record.planId));
    },
    async get(planId) {
      try {
        return JSON.parse(await readFile(file(planId), "utf8")) as PlanRecord;
      } catch {
        return undefined;
      }
    },
    async claim(planId, step) {
      try {
        // "wx" fails if the file exists: the OS picks one winner, even between processes.
        await writeFile(`${base(planId)}.${step}.claim`, "", { flag: "wx" });
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
        throw error;
      }
    },
    async latestApplied(name) {
      const files = await readdir(dir).catch(() => [] as string[]);
      const records = await Promise.all(
        files.filter((f) => f.endsWith(".json")).map(async (f) => JSON.parse(await readFile(path.join(dir, f), "utf8")) as PlanRecord),
      );
      return newestApplied(records, name);
    },
  };
}

/** Append-only JSONL: one line per event, never rewritten. */
export function createJsonlAuditLog(file: string): AuditLog {
  return {
    async append(entry) {
      await mkdir(path.dirname(file), { recursive: true });
      await appendFile(file, JSON.stringify(entry) + "\n");
    },
    async list(limit) {
      let lines: string[];
      try {
        lines = (await readFile(file, "utf8")).split("\n").filter(Boolean);
      } catch {
        return [];
      }
      return (limit ? lines.slice(-limit) : lines).map((l) => JSON.parse(l) as AuditEntry);
    },
  };
}
