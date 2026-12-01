import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { canonicalHash, sha256 } from "../schema/canonical.mjs";

export const root = resolve(import.meta.dirname, "../../..");
export const state = join(root, "bench/ref/.state");
const exec = promisify(execFile);
async function git(args, cwd = root) {
  return (await exec("git", args, { cwd, maxBuffer: 4 * 1024 * 1024 })).stdout.trimEnd();
}
export const resolveRef = (ref) =>
  git(["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]);
const json = async (path) => JSON.parse(await readFile(path, "utf8"));

async function wirePackages(tree) {
  const local = join(tree, "node_modules");
  await mkdir(local);
  const links = new Map();
  for (const name of await readdir(join(tree, "packages"))) {
    const path = join(tree, "packages", name);
    const pkg = await json(join(path, "package.json")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (pkg) links.set(pkg.name, path);
  }
  async function linkDir(prefix = "") {
    const from = join(root, "node_modules", prefix);
    for (const entry of await readdir(from)) {
      const name = prefix + entry,
        dest = join(local, name);
      if (entry.startsWith("@") && !prefix) {
        await mkdir(dest);
        await linkDir(entry + "/");
        continue;
      }
      const source = links.get(name) ?? (await realpath(join(from, entry)));
      await symlink(source, dest);
    }
  }
  await linkDir();
}
async function hashDist(dir) {
  const paths = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = paths
    .filter((f) => f.isFile())
    .map((f) => relative(dir, join(f.parentPath, f.name)))
    .sort();
  if (!files.includes("prod/index.js"))
    throw new Error("Production entry missing after revision build");
  return canonicalHash(
    "distribution",
    await Promise.all(
      files.map(async (path) => ({ path, sha256: sha256(await readFile(join(dir, path))) })),
    ),
  );
}

// A private git directory keeps the active repository's worktree registrations read-only.
// mkdir owns the SHA lock, so a failed concurrent attempt can never remove another run's checkout.
export async function withRevision(requestedRef, callback) {
  const commit = await resolveRef(requestedRef);
  await mkdir(state, { recursive: true });
  const tree = join(state, "wt-" + commit);
  const lock = tree + ".lock";
  await mkdir(lock);
  let privateDir,
    registered = false;
  try {
    privateDir = await mkdtemp(join(state, "repo-"));
    const bare = join(privateDir, "objects.git");
    await git(["clone", "--bare", "--shared", "--quiet", root, bare]);
    await git(["--git-dir", bare, "worktree", "add", "--quiet", "--detach", tree, commit]);
    registered = true;
    await wirePackages(tree);
    const lockfile = await json(join(tree, "package-lock.json"));
    for (const name of ["esbuild", "typescript"]) {
      const installed = await json(join(tree, "node_modules", name, "package.json"));
      if (lockfile.packages["node_modules/" + name]?.version !== installed.version)
        throw new Error("Historical build tool mismatch: " + name);
    }
    await exec(process.execPath, ["scripts/build.mjs"], {
      cwd: tree,
      timeout: 180000,
      env: {
        ...process.env,
        TMPDIR: privateDir,
        npm_config_cache: join(privateDir, "npm"),
        npm_config_offline: "true",
      },
    });
    const pkgDir = join(tree, "packages/axylo"),
      manifest = await json(join(pkgDir, "package.json"));
    const date = await git(["show", "-s", "--format=%cI", commit]);
    const subject = await git(["show", "-s", "--format=%s", commit]);
    return await callback({
      pkgDir,
      manifest,
      axylo: {
        requestedRef,
        commit,
        date,
        subject,
        version: manifest.version,
        distSha256: await hashDist(join(pkgDir, "dist")),
      },
    });
  } finally {
    try {
      if (registered)
        await git([
          "--git-dir",
          join(privateDir, "objects.git"),
          "worktree",
          "remove",
          "--force",
          tree,
        ]);
    } finally {
      if (privateDir) await rm(privateDir, { recursive: true, force: true });
      await rm(lock, { recursive: true });
    }
  }
}
