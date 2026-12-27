// Always create a new, isolated database. No project connection strings are used.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

const pg =
  "postgres:17-alpine@sha256:d3244e8ce3f165ee3c93d9c4a4b1d0fe48b3a89e2287b717fdcbbde92d405065";
const rest =
  "postgrest/postgrest@sha256:69ce4e101755c94fd8381ba9a1fc69793a1853fb53dc3482a0771da98205dcaa";
const token = randomBytes(10).toString("hex");
const database = "boomer_test_" + token;
const password = randomBytes(22).toString("hex");
const network = "boomer-test-" + token;
const containers = [];
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
function start(port, options) {
  const id = docker(
    "run",
    "--rm",
    "-d",
    "--network",
    network,
    "-p",
    "127.0.0.1::" + port,
    ...options,
  );
  containers.push(id);
  const host = docker("port", id, port + "/tcp");
  if (!/^127\.0\.0\.1:\d+$/.test(host)) throw Error("Test database did not bind to loopback");
  return { host, id };
}
async function ready(check) {
  for (let n = 0; n < 100; n++) {
    try {
      if (await check()) return;
    } catch {
      /* A process may still be booting. */
    }
    await wait(250);
  }
  throw Error("The isolated test services did not start.");
}

docker("network", "create", network);
try {
  const db = start(5432, [
    "--network-alias",
    "pg",
    "-e",
    "POSTGRES_DB=" + database,
    "-e",
    "POSTGRES_PASSWORD=" + password,
    pg,
  ]);
  await ready(() =>
    docker(
      "exec",
      db.id,
      "pg_isready",
      "-h",
      "127.0.0.1",
      "-U",
      "postgres",
      "-d",
      database,
    ).includes("accepting connections"),
  );
  const url = (host) => "postgres://postgres:" + password + "@" + host + "/" + database;
  const gateway = start(3000, [
    "-e",
    "PGRST_DB_URI=" + url("pg:5432"),
    "-e",
    "PGRST_DB_ANON_ROLE=service_role",
    "-e",
    "PGRST_DB_MAX_ROWS=1000",
    "-e",
    "PGRST_DB_AGGREGATES_ENABLED=true",
    rest,
  ]);
  const base = "http://" + gateway.host;
  await ready(async () => {
    const res = await fetch(base, { signal: AbortSignal.timeout(1000) });
    await res.text();
    return true;
  });
  execFileSync(
    process.execPath,
    ["node_modules/vitest/vitest.mjs", "run", "src/test/roasts-db.live.test.ts"],
    {
      env: {
        ...process.env,
        ROASTS_TEST_DB_URL: url(db.host),
        ROASTS_TEST_REST_URL: base,
        BOOMER_TEST_INSTANCE: token,
      },
      stdio: "inherit",
    },
  );
} finally {
  for (const id of containers.reverse()) {
    try {
      docker("rm", "-f", id);
    } catch {
      console.warn("Check test container", id);
    }
  }
  docker("network", "rm", network);
}
