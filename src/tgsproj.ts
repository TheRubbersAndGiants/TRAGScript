import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type StudioMode = "2d" | "3d";
export type ToolbarPosition = "top" | "left";

export interface StudioNode {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  color: string;
  text: string;
  script: string;
  extendsScript: string;
}

export interface StudioProject {
  name: string;
  mode: StudioMode;
  width: number;
  height: number;
  toolbarPosition: ToolbarPosition;
  version: string;
  nodes: StudioNode[];
  scripts: Record<string, string>;
}

export interface ProjectManifest {
  name: string;
  mode: StudioMode;
  width: number;
  height: number;
  toolbarPosition?: ToolbarPosition;
  version: string;
}

export interface WorldFile {
  nodes: StudioNode[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(n: number): Uint8Array {
  const b = new Uint8Array(2);
  b[0] = n & 0xff;
  b[1] = (n >>> 8) & 0xff;
  return b;
}
function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  b[0] = n & 0xff;
  b[1] = (n >>> 8) & 0xff;
  b[2] = (n >>> 16) & 0xff;
  b[3] = (n >>> 24) & 0xff;
  return b;
}
function readU16(buf: Uint8Array, off: number): number {
  return buf[off]! | (buf[off + 1]! << 8);
}
function readU32(buf: Uint8Array, off: number): number {
  return (
    (buf[off]! |
      (buf[off + 1]! << 8) |
      (buf[off + 2]! << 16) |
      (buf[off + 3]! << 24)) >>> 0
  );
}

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function dosDateTime(date = new Date()): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  const dt =
    ((year - 1980) << 9) |
    ((date.getMonth() + 1) << 5) |
    date.getDate();
  const tm =
    (date.getHours() << 11) |
    (date.getMinutes() << 5) |
    Math.floor(date.getSeconds() / 2);
  return { time: tm, date: dt };
}

export type ZipEntries = Record<string, Uint8Array>;

/** Create a standard ZIP (store mode, no compression). */
export function zipStore(entries: ZipEntries): Uint8Array {
  const names = Object.keys(entries).sort();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  const { time, date } = dosDateTime();

  for (const name of names) {
    const data = entries[name] ?? new Uint8Array();
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = concat([
      u32(0x04034b50),
      u16(20), // version needed
      u16(0), // flags
      u16(0), // method store
      u16(time),
      u16(date),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBytes.length),
      u16(0), // extra len
      nameBytes,
      data,
    ]);
    localParts.push(local);

    const central = concat([
      u32(0x02014b50),
      u16(20), // version made by
      u16(20), // version needed
      u16(0),
      u16(0),
      u16(time),
      u16(date),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBytes.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      nameBytes,
    ]);
    centralParts.push(central);
    offset += local.length;
  }

  const centralDir = concat(centralParts);
  const eocd = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(names.length),
    u16(names.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);

  return concat([...localParts, centralDir, eocd]);
}

/** Unpack a standard ZIP (store/deflate-stored? only store supported). */
export function unzipStore(buf: Uint8Array): ZipEntries {
  const out: ZipEntries = {};
  // Find EOCD
  let eocdOff = -1;
  for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
    if (readU32(buf, i) === 0x06054b50) eocdOff = i;
  }
  if (eocdOff === -1) throw new Error("Invalid zip: EOCD not found");
  const total = readU16(buf, eocdOff + 10);
  let cdOff = readU32(buf, eocdOff + 16);

  for (let i = 0; i < total; i++) {
    if (readU32(buf, cdOff) !== 0x02014b50) throw new Error("Invalid zip: bad central dir");
    const method = readU16(buf, cdOff + 10);
    const crc = readU32(buf, cdOff + 16);
    const compSize = readU32(buf, cdOff + 20);
    const uncompSize = readU32(buf, cdOff + 24);
    const nameLen = readU16(buf, cdOff + 28);
    const extraLen = readU16(buf, cdOff + 30);
    const commentLen = readU16(buf, cdOff + 32);
    const localOff = readU32(buf, cdOff + 42);
    const name = decoder.decode(buf.slice(cdOff + 46, cdOff + 46 + nameLen));
    cdOff += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue; // directory entry
    if (readU32(buf, localOff) !== 0x04034b50) throw new Error(`Invalid zip: bad local header for ${name}`);
    const lhNameLen = readU16(buf, localOff + 26);
    const lhExtraLen = readU16(buf, localOff + 28);
    const dataStart = localOff + 30 + lhNameLen + lhExtraLen;
    const data = buf.slice(dataStart, dataStart + compSize);
    if (method !== 0) {
      throw new Error(`Unsupported zip compression method ${method} for ${name} (expected store)`);
    }
    const actualCrc = crc32(data);
    if (actualCrc !== crc || data.length !== uncompSize) {
      throw new Error(`Zip CRC/size mismatch for ${name}`);
    }
    out[name] = data;
  }
  return out;
}

export function defaultMainScript(): string {
  return `// TRAGScript Studio entry script.
// This file is the run/app entry point for the project.
say("TRAGScript Studio project")
`;
}

export function normalizeNode(raw: Partial<StudioNode> & { id: string; name: string; kind: string }): StudioNode {
  return {
    id: String(raw.id),
    name: String(raw.name),
    kind: String(raw.kind),
    x: Number(raw.x ?? 0),
    y: Number(raw.y ?? 0),
    z: Number(raw.z ?? 0),
    w: Number(raw.w ?? 120),
    h: Number(raw.h ?? 60),
    d: Number(raw.d ?? 60),
    rotY: Number(raw.rotY ?? 0),
    color: String(raw.color ?? "#4f8cff"),
    text: String(raw.text ?? raw.name ?? ""),
    script: String(raw.script ?? ""),
    extendsScript: String(raw.extendsScript ?? ""),
  };
}

export function createEmptyProject(name: string, mode: StudioMode): StudioProject {
  return {
    name,
    mode,
    width: 960,
    height: 600,
    toolbarPosition: "top",
    version: "1.7.0",
    nodes: [],
    scripts: {
      "scripts/main.trag": defaultMainScript(),
    },
  };
}

export function normalizeProject(input: Partial<StudioProject> & { name?: string; mode?: StudioMode }): StudioProject {
  const mode: StudioMode = input.mode === "3d" ? "3d" : "2d";
  const base = createEmptyProject(input.name ?? "Untitled", mode);
  const scripts: Record<string, string> = { ...base.scripts, ...(input.scripts ?? {}) };
  if (!scripts["scripts/main.trag"]) scripts["scripts/main.trag"] = defaultMainScript();
  const nodes = Array.isArray(input.nodes) ? input.nodes.map((n) => normalizeNode(n as any)) : [];
  return {
    name: String(input.name ?? base.name),
    mode,
    width: Number(input.width ?? base.width),
    height: Number(input.height ?? base.height),
    toolbarPosition: input.toolbarPosition === "left" ? "left" : "top",
    version: "1.7.0",
    nodes,
    scripts,
  };
}

export function projectToZipEntries(project: StudioProject): ZipEntries {
  const normalized = normalizeProject(project);
  const manifest: ProjectManifest = {
    name: normalized.name,
    mode: normalized.mode,
    width: normalized.width,
    height: normalized.height,
    toolbarPosition: normalized.toolbarPosition,
    version: "1.7.0",
  };
  const world: WorldFile = { nodes: normalized.nodes };
  const entries: ZipEntries = {
    "project.json": encoder.encode(JSON.stringify(manifest, null, 2) + "\n"),
    "world.json": encoder.encode(JSON.stringify(world, null, 2) + "\n"),
  };
  const scriptNames = Object.keys(normalized.scripts).sort();
  for (const name of scriptNames) {
    const normalizedName = name.startsWith("scripts/") ? name : `scripts/${name.replace(/^\/+/, "")}`;
    entries[normalizedName] = encoder.encode(normalized.scripts[name] ?? "");
  }
  if (!entries["scripts/main.trag"] && !entries["scripts/main.tgs"]) entries["scripts/main.trag"] = encoder.encode(defaultMainScript());
  return entries;
}

export function packProject(project: StudioProject): Uint8Array {
  return zipStore(projectToZipEntries(project));
}

export function unpackProject(buf: Uint8Array): StudioProject {
  const entries = unzipStore(buf);
  const manifestRaw = entries["project.json"];
  const worldRaw = entries["world.json"];
  if (!manifestRaw) throw new Error("Invalid .tgsproj: missing project.json");
  if (!worldRaw) throw new Error("Invalid .tgsproj: missing world.json");
  const manifest = JSON.parse(decoder.decode(manifestRaw)) as Partial<ProjectManifest>;
  const world = JSON.parse(decoder.decode(worldRaw)) as Partial<WorldFile>;
  const scripts: Record<string, string> = {};
  for (const [name, data] of Object.entries(entries)) {
    if (name.startsWith("scripts/") && (name.endsWith(".tgs") || name.endsWith(".trag") || name.endsWith(".tragscript"))) {
      scripts[name] = decoder.decode(data);
    }
  }
  return normalizeProject({
    name: manifest.name,
    mode: manifest.mode,
    width: manifest.width,
    height: manifest.height,
    toolbarPosition: manifest.toolbarPosition,
    version: manifest.version ?? "1.6.1",
    nodes: Array.isArray(world.nodes) ? (world.nodes as StudioNode[]) : [],
    scripts,
  });
}

export function writeProjectFile(filePath: string, project: StudioProject): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, packProject(project));
}

export function readProjectFile(filePath: string): StudioProject {
  const abs = resolve(filePath);
  const data = readFileSync(abs);
  return unpackProject(new Uint8Array(data));
}

export function unpackProjectToDir(filePath: string, outDir: string): StudioProject {
  const project = readProjectFile(filePath);
  mkdirSync(outDir, { recursive: true });
  const entries = projectToZipEntries(project);
  for (const [name, data] of Object.entries(entries)) {
    const full = join(outDir, name);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, data);
  }
  // also write scripts that may not have been in entries? they are.
  return project;
}
