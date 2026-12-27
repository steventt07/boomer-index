// Compare a PR with its base commit, plus local changes and untracked files.
// Skip generated sources and managed schema files even in write mode.
import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync, existsSync } from "node:fs";
import { format, getFileInfo, resolveConfig } from "prettier";
import { writeFileSync } from "node:fs";

const base = process.env.FORMAT_BASE;
const edit = process.argv.slice(2).includes("--write");
const changed = new Set();
function add(...args) {
  const paths = execFileSync("git", args, { encoding: "utf8", maxBuffer: 8_000_000 });
  for (const path of paths.split("\0")) if (path) changed.add(path);
}
if (base && !/^0+$/.test(base)) {
  if (!/^[a-f0-9]{40,64}$/.test(base)) throw Error("FORMAT_BASE must be a full Git SHA");
  add("diff", "--name-only", "--diff-filter=ACMR", "-z", base + "...HEAD");
}
add("diff", "--name-only", "--diff-filter=ACMR", "-z", "HEAD");
add("ls-files", "--others", "--exclude-standard", "-z");
let count = 0,
  needsFormat = 0;
for (const file of [...changed].sort()) {
  if (
    /^(drizzle|supabase\/migrations|src\/generated)\//.test(file) ||
    !existsSync(file) ||
    !lstatSync(file).isFile()
  )
    continue;
  const { ignored, inferredParser } = await getFileInfo(file, { ignorePath: ".prettierignore" });
  if (ignored || !inferredParser) continue;
  const before = readFileSync(file, "utf8");
  if (
    /(auto[- ]?generated|automatically generated|do not edit (?:this file|it directly)|@generated)/i.test(
      before.slice(0, 360),
    )
  )
    continue;
  count++;
  const options = await resolveConfig(file);
  const after = await format(before, { ...options, filepath: file });
  if (before === after) continue;
  needsFormat++;
  if (edit) writeFileSync(file, after);
  else console.error("Needs formatting", file);
}
console.log(
  "Checked",
  count,
  "hand-maintained files.",
  edit ? "Formatted" : "Would format",
  needsFormat,
);
if (!edit && needsFormat) process.exitCode = 1;
