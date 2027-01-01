#!/usr/bin/env node
import { resolve } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  addDependency,
  initProject,
  installAll,
  removeDependency,
} from "./pkg.ts";

const VERSION = "1.10.0";

const USAGE = `Usage: lav <command> [options]
       lavender <command> [options]

Commands:
  init [dir] [--web] [--json] [--force]   Scaffold a TRAGScript project
  add <spec> [--npm]                       Add a dependency (GitHub/local path/npm)
  install, i                               Install dependencies from trag.config.tgs/.json
  remove <name>, rm <name>                 Remove a dependency

Options:
  -h, --help                     Show this help
  -v, --version                  Show version

Examples:
  lav init
  lav init my-app --web
  lav init --json
  lav add owner/repo
  lav add owner/repo#v1.0.0
  lav add file:../my-lib
  lav add lodash --npm
  lav install
  lav remove my-lib
`;

type Io = { stdout?: (t: string) => void; stderr?: (t: string) => void; cwd?: string };

export function main(argv: string[], io: Io = {}): number {
  const stdout = io.stdout ?? ((t: string) => process.stdout.write(t));
  const stderr = io.stderr ?? ((t: string) => process.stderr.write(t));
  const cwd = io.cwd ?? process.cwd();

  const args = [...argv];
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h" || args[0] === "help") {
    stdout(USAGE);
    return 0;
  }
  if (args[0] === "--version" || args[0] === "-v" || args[0] === "version") {
    stdout(`lav ${VERSION}\n`);
    return 0;
  }

  const cmd = args.shift()!;

  try {
    switch (cmd) {
      case "init": {
        let dir: string | undefined;
        let web = false;
        let force = false;
        let json = false;
        for (const a of args) {
          if (a === "--web") web = true;
          else if (a === "--force" || a === "-f") force = true;
          else if (a === "--json") json = true;
          else if (a === "--help" || a === "-h") { stdout(USAGE); return 0; }
          else if (a.startsWith("-")) { stderr(`lav: unknown option '${a}'\n`); return 1; }
          else if (!dir) dir = a;
          else { stderr(`lav: unexpected argument '${a}'\n`); return 1; }
        }
        const created = initProject(cwd, { dir, web, force, json });
        if (created.length === 0) {
          stdout("Nothing to do (files already exist, use --force to overwrite).\n");
        } else {
          for (const f of created) stdout(`created ${f}\n`);
        }
        return 0;
      }
      case "add": {
        let spec: string | undefined;
        let npm = false;
        for (const a of args) {
          if (a === "--npm") npm = true;
          else if (a === "--help" || a === "-h") { stdout(USAGE); return 0; }
          else if (a.startsWith("-")) { stderr(`lav: unknown option '${a}'\n`); return 1; }
          else if (!spec) spec = a;
          else { stderr(`lav: unexpected argument '${a}'\n`); return 1; }
        }
        if (!spec) { stderr("lav: missing package spec\n"); return 1; }
        const result = addDependency(cwd, spec, { npm });
        stdout(`added ${result.name} (${result.kind})\n`);
        return 0;
      }
      case "install":
      case "i": {
        if (args.includes("--help") || args.includes("-h")) { stdout(USAGE); return 0; }
        const spec = args.find((a) => !a.startsWith("-"));
        if (spec) {
          // lav install <spec> behaves like add
          const npm = args.includes("--npm");
          const result = addDependency(cwd, spec, { npm });
          stdout(`added ${result.name} (${result.kind})\n`);
          return 0;
        }
        const installed = installAll(cwd);
        if (installed.length === 0) stdout("No dependencies to install.\n");
        else stdout(`installed ${installed.length} dependenc${installed.length === 1 ? "y" : "ies"}\n`);
        return 0;
      }
      case "remove":
      case "rm":
      case "uninstall": {
        const name = args.find((a) => !a.startsWith("-"));
        if (!name) { stderr("lav: missing package name\n"); return 1; }
        removeDependency(cwd, name);
        stdout(`removed ${name}\n`);
        return 0;
      }
      default:
        stderr(`lav: unknown command '${cmd}'\n${USAGE}`);
        return 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`lav: ${message}\n`);
    return 1;
  }
}

function isMainModule(): boolean {
  const meta = import.meta as ImportMeta & { main?: boolean };
  if (typeof meta.main === "boolean") return meta.main;
  const entry = process.argv[1];
  if (entry === undefined) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(selfPath);
  } catch {
    return resolve(entry) === resolve(selfPath);
  }
}

if (isMainModule()) {
  process.exitCode = main(process.argv.slice(2));
}
