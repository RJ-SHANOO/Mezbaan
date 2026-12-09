// P4-24: the "kill the database primary" scenario deliberately does NOT run
// against the real dev database (native Windows Postgres, the one every other
// task this session verified against) -- there is no replica for it at all, so
// killing it would just be an outage with no failover to observe, and it's
// shared state every other task depends on. It runs against P4-19's own
// purpose-built Patroni/etcd/HAProxy cluster instead (infra/docker-compose.yml,
// ports 5434 write / 5435 read via HAProxy) -- that cluster already has
// verified automatic failover, but until now nothing had ever pointed a real
// app process at it. This script brings up a throwaway `mezbaan` database +
// role on that cluster (idempotent -- safe to re-run) and migrates/seeds it
// exactly like a fresh real deployment would, via the project's own existing
// migrate/seed scripts, pointed at the cluster through HAProxy's write port.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// infra/fault-test has no node_modules of its own (pnpm's strict linking) --
// reuse packages/db's own already-built `createPool`, which re-exports `pg`'s
// Pool, instead of adding a new dependency just for this script.
const dbIndex = pathToFileURL("E:/mezbaan/packages/db/dist/index.js").href;
const { createPool } = await import(dbIndex);

const SUPERUSER_URL = "postgres://postgres:mezbaan_dev_password@localhost:5434/postgres";
const ADMIN_URL = "postgres://mezbaan:mezbaan_dev_password@localhost:5434/mezbaan";

async function ensureRoleAndDatabase() {
  const pool = createPool(SUPERUSER_URL);
  try {
    const role = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = 'mezbaan'");
    if (role.rows.length === 0) {
      await pool.query("CREATE ROLE mezbaan LOGIN PASSWORD 'mezbaan_dev_password' CREATEDB CREATEROLE");
      console.log("Created role mezbaan");
    } else {
      console.log("Role mezbaan already exists");
    }

    const db = await pool.query("SELECT 1 FROM pg_database WHERE datname = 'mezbaan'");
    if (db.rows.length === 0) {
      await pool.query("CREATE DATABASE mezbaan OWNER mezbaan");
      console.log("Created database mezbaan");
    } else {
      console.log("Database mezbaan already exists");
    }
  } finally {
    await pool.end();
  }
}

const DB_PACKAGE_DIR = new URL("../../packages/db", import.meta.url).pathname.replace(/^\/([A-Za-z]):/, "$1:");

function run(command, args, env) {
  const result = spawnSync(command, args, { stdio: "inherit", cwd: DB_PACKAGE_DIR, env: { ...process.env, ...env }, shell: true });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with status ${result.status}`);
}

async function main() {
  await ensureRoleAndDatabase();
  run("node", ["dist/migrate.js"], { DATABASE_URL: ADMIN_URL });
  run("node", ["dist/seed-cli.js"], { DATABASE_URL: ADMIN_URL });
  console.log("Patroni-cluster test database ready");
}

main().catch((err) => {
  console.error("SETUP FAILED:", err);
  process.exitCode = 1;
});
