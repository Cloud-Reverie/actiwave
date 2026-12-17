/**
 * 内容迁移的命令行入口(ADR-079),给部署切换脚本用:它用新镜像起一个一次性容器调用这里。
 * 开发和测试不用它,用 db:migrate(migrate.mjs --content)。读 dist/,本地跑前先 build。
 *
 *   gate      打印闸门状态,一个词:open / pending / sealed / unknown(只读)
 *   journal   SQL 迁移记录和迁移日志是否对得上(P-42),对不上退出码 1(只读)
 *   dry-run   只读试转:待跑的内容迁移在只读事务里转换并严格校验,不写库;不过退出码 1。停服之前跑
 *   run       正式迁移:待跑的全部在一个事务里转完、校验、写完成记录,不写开放标记;失败整体回滚,退出码 1。
 *             只在旧服务停掉之后跑
 *   open      写开放标记(切换脚本确认新服务正常之后)
 *   wait-in-flight <秒>  等在途的生成跑完(P-87;停服之前、停掉 server 之后各一次),到上限还没完退出码 1(只读)
 * 退出码:0 成功;1 没通过或出错;2 用法不对。只输出状态、计数和名字,不输出连接串。
 */
import { join } from "node:path";
import postgres from "postgres";
import contentMigrationModule from "../dist/content-migration/index.js";

const {
  contentGate,
  dryRunContentMigrations,
  runContentMigrations,
  openContentMigrations,
  checkMigrationJournal,
  waitForGenerationsInFlight,
} = contentMigrationModule;

try {
  process.loadEnvFile?.(join(import.meta.dirname, "..", ".env"));
} catch {
  // 无 .env 时依赖环境变量(容器场景)
}

const ACTIONS = ["gate", "journal", "dry-run", "run", "open", "wait-in-flight"];
const args = process.argv.slice(2);
const action = args[0];
const usageOk =
  ACTIONS.includes(action) &&
  (action === "wait-in-flight" ? args.length === 2 && /^[0-9]{1,6}$/.test(args[1]) : args.length === 1);
if (!usageOk) {
  console.error(`[content-migrate] 用法:content-migrate.mjs <${ACTIONS.join(" | ")}>(wait-in-flight 后面跟等待上限的秒数)`);
  process.exit(2);
}
const url = process.env.DATABASE_URL ?? "postgres://actiwave:actiwave@localhost:5432/actiwave";
const log = (line) => console.log(`[content-migrate] ${line}`);
const journalPath = join(import.meta.dirname, "..", "..", "..", "packages", "db", "drizzle", "meta", "_journal.json");

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  switch (action) {
    case "gate": {
      const gate = await contentGate(sql);
      console.log(gate.state);
      break;
    }
    case "journal": {
      const r = await checkMigrationJournal(sql, journalPath);
      log(`SQL 迁移记录 ${r.applied} 行,迁移日志 ${r.expected} 条${r.missing.length ? `;没有记录的:${r.missing.join("、")}` : ""}`);
      if (!r.ok) {
        log("对不上:有 SQL 迁移被跳过了(P-42),不往下走");
        process.exitCode = 1;
      }
      break;
    }
    case "dry-run": {
      const r = await dryRunContentMigrations(sql, log);
      if (!r.ok) {
        log(`试转没通过(${r.failures.length} 处),库没有动过`);
        process.exitCode = 1;
      } else if (r.ids.length) log(`试转通过:${r.ids.join("、")}`);
      break;
    }
    case "run": {
      const r = await runContentMigrations(sql, { open: false, log });
      log(r.ran.length ? `内容迁移已提交(未开放):${r.ran.join("、")}` : "没有待跑的内容迁移");
      break;
    }
    case "wait-in-flight": {
      const done = await waitForGenerationsInFlight(sql, { limitMs: Number(args[1]) * 1000, log });
      if (!done) process.exitCode = 1;
      break;
    }
    case "open": {
      const ids = await openContentMigrations(sql);
      log(ids.length ? `已写开放标记:${ids.join("、")}` : "都已开放,没有要写的");
      break;
    }
  }
} catch (error) {
  log(`失败:${error instanceof Error ? error.message : String(error)}`);
  for (const f of error?.failures ?? []) log(`  ${f}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
