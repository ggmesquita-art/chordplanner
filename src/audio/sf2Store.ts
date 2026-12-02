import { SoundBankLoader } from "spessasynth_core";
import { registerDynamicInstrumentLookup, type InstrumentDef } from "./instruments";

export interface Sf2PresetMeta {
  bank: number;
  program: number;
  name: string;
  isDrum: boolean;
}

export interface Sf2BankMeta {
  id: string;
  name: string;
  filename: string;
  sizeBytes: number;
  source: "local" | "musical-artifacts";
  artifactId?: number;
  author?: string;
  license?: string;
  presets: Sf2PresetMeta[];
  installedAt: number;
}

export interface Sf2ElectronDownloadResult {
  buffer: ArrayBuffer | Uint8Array;
  filename: string;
  name?: string;
  author?: string;
  license?: string;
}

export interface Sf2ElectronSearchItem {
  id: number;
  name: string;
  author: string;
  description: string;
  license: string;
  tags: string[];
  formats: string[];
  favoriteCount: number;
  downloadCount?: number;
  fileUrl?: string;
}

export interface Sf2ElectronBridge {
  search: (query: string, page?: number) => Promise<Sf2ElectronSearchItem[]>;
  download: (artifactId: number) => Promise<Sf2ElectronDownloadResult>;
  list: () => Promise<Sf2BankMeta[]>;
  read: (bankId: string) => Promise<ArrayBuffer | Uint8Array | null>;
  saveLocal: (meta: Sf2BankMeta, buffer: ArrayBuffer) => Promise<Sf2BankMeta>;
  remove: (bankId: string) => Promise<void>;
}

export const SF2_PREFIX = "sf2:";
const MAX_SF2_BYTES = 250 * 1024 * 1024;
const DB_NAME = "chordplanner-sf2";
const DB_VERSION = 1;
const STORE_NAME = "banks";
const SF2_ID_RE = /^sf2:([^:]+):(\d+):(\d+)$/;

export function getSf2Bridge(): Sf2ElectronBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { chordplannerSF2?: Sf2ElectronBridge }).chordplannerSF2;
  if (
    candidate &&
    typeof candidate.list === "function" &&
    typeof candidate.read === "function" &&
    typeof candidate.saveLocal === "function" &&
    typeof candidate.remove === "function"
  ) {
    return candidate;
  }
  return null;
}

function toArrayBuffer(data: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  const copy = new Uint8Array(data.byteLength);
  copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return copy.buffer;
}

function sanitizeBankIdSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return (cleaned || "bank").slice(0, 32);
}

export function makeSf2InstrumentId(bankId: string, bank: number, program: number): string {
  const safeBankId = bankId.replace(/:/g, "-");
  return `${SF2_PREFIX}${safeBankId}:${bank}:${program}`;
}

export function parseSf2InstrumentId(id: string): { bankId: string; bank: number; program: number } | null {
  if (typeof id !== "string" || id.length > 160 || !id.startsWith(SF2_PREFIX)) return null;
  const match = SF2_ID_RE.exec(id);
  if (!match) return null;
  const bankId = match[1];
  const bank = Number(match[2]);
  const program = Number(match[3]);
  if (!bankId || !Number.isInteger(bank) || bank < 0 || bank > 16383) return null;
  if (!Number.isInteger(program) || program < 0 || program > 127) return null;
  return { bankId, bank, program };
}

export function isSf2InstrumentId(id: string): boolean {
  return parseSf2InstrumentId(id) !== null;
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

export function validateSf2Buffer(buf: ArrayBuffer): { ok: true; format: "sf2" | "dls" } | { ok: false; error: string } {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength <= 12) {
    return { ok: false, error: "Arquivo vazio ou inválido: tamanho insuficiente para cabeçalho RIFF." };
  }
  if (buf.byteLength > MAX_SF2_BYTES) {
    return { ok: false, error: "Arquivo excede o limite máximo de 250 MB." };
  }
  const bytes = new Uint8Array(buf, 0, 12);
  if (readFourCC(bytes, 0) !== "RIFF") {
    return { ok: false, error: "Formato inválido: cabeçalho RIFF ausente." };
  }
  const form = readFourCC(bytes, 8);
  if (form === "sfbk") return { ok: true, format: "sf2" };
  if (form === "DLS ") return { ok: true, format: "dls" };
  return { ok: false, error: `Tipo RIFF não suportado (${form}): esperado sfbk (SF2/SF3) ou DLS .` };
}

function parsePhdrFallback(buf: ArrayBuffer): Sf2PresetMeta[] {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  const decoder = new TextDecoder("ascii");

  const scanChunks = (start: number, end: number): Sf2PresetMeta[] | null => {
    let offset = start;
    while (offset + 8 <= end) {
      const id = readFourCC(bytes, offset);
      const size = view.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      const dataEnd = Math.min(end, dataStart + size);
      if (id === "LIST" && dataStart + 4 <= dataEnd) {
        const found = scanChunks(dataStart + 4, dataEnd);
        if (found) return found;
      } else if (id === "phdr" && size >= 38) {
        const recordSize = 38;
        const count = Math.floor((dataEnd - dataStart) / recordSize);
        const presets: Sf2PresetMeta[] = [];
        for (let i = 0; i < count; i++) {
          const rec = dataStart + i * recordSize;
          const rawName = decoder.decode(bytes.subarray(rec, rec + 20));
          const nul = rawName.indexOf("\0");
          const name = (nul >= 0 ? rawName.slice(0, nul) : rawName).trim();
          const program = view.getUint16(rec + 20, true);
          const bank = view.getUint16(rec + 22, true);
          if (i === count - 1 && (name === "EOP" || name === "")) continue;
          if (program > 127) continue;
          presets.push({
            bank,
            program,
            name: name || `Preset ${program}`,
            isDrum: bank === 128,
          });
        }
        return presets;
      }
      offset = dataStart + size + (size % 2);
      if (offset <= dataStart) break;
    }
    return null;
  };

  return scanChunks(12, bytes.byteLength) ?? [];
}

function dedupeAndSortPresets(raw: Sf2PresetMeta[]): Sf2PresetMeta[] {
  const seen = new Set<string>();
  const out: Sf2PresetMeta[] = [];
  for (const p of raw) {
    const key = `${p.bank}:${p.program}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  out.sort((a, b) => {
    if (a.isDrum !== b.isDrum) return a.isDrum ? 1 : -1;
    if (a.bank !== b.bank) return a.bank - b.bank;
    return a.program - b.program;
  });
  return out;
}

export function parseSf2Presets(buf: ArrayBuffer): Sf2PresetMeta[] {
  if (!validateSf2Buffer(buf).ok) return [];
  try {
    const bank = SoundBankLoader.fromArrayBuffer(buf, { sampleData: false, copySampleData: false });
    const mapped: Sf2PresetMeta[] = bank.presets.map((p) => {
      const isDrum = Boolean(p.isGMGSDrum || p.bankMSB === 128);
      const bankNumber = p.isGMGSDrum
        ? p.bankMSB > 0 && p.bankMSB < 128
          ? 128 + p.bankMSB
          : 128
        : p.bankMSB;
      return {
        bank: bankNumber,
        program: p.program,
        name: p.name.trim() || `Preset ${p.program}`,
        isDrum,
      };
    });
    return dedupeAndSortPresets(mapped);
  } catch {
    return dedupeAndSortPresets(parsePhdrFallback(buf));
  }
}

// ——— Estado e Assinantes ————————————————————————————————————————————————

interface StoredRecord {
  meta: Sf2BankMeta;
  buffer: ArrayBuffer;
}

const memoryFallback = new Map<string, StoredRecord>();
let installedBanks: Sf2BankMeta[] = [];
let cachedInstruments: InstrumentDef[] = [];
const instrumentById = new Map<string, InstrumentDef>();
const listeners = new Set<() => void>();
let initPromise: Promise<void> | null = null;
let initialized = false;

function toInstrumentDef(bankMeta: Sf2BankMeta, preset: Sf2PresetMeta): InstrumentDef {
  return {
    id: makeSf2InstrumentId(bankMeta.id, preset.bank, preset.program),
    name: `${preset.name} (${bankMeta.name})`,
    category: preset.isDrum ? "drums" : "sf2",
    engine: "sampler",
    source: { sf2: { bankId: bankMeta.id, bank: preset.bank, program: preset.program } },
    range: preset.isDrum ? [35, 81] : [21, 108],
    polyphony: "poly",
    envelope: preset.isDrum ? "decay" : "sustain",
    isDrum: preset.isDrum,
    isBass: !preset.isDrum && /bass/i.test(preset.name),
  };
}

function rebuildCache(banks: Sf2BankMeta[]) {
  installedBanks = [...banks].sort((a, b) => b.installedAt - a.installedAt);
  const defs: InstrumentDef[] = [];
  instrumentById.clear();
  for (const bank of installedBanks) {
    for (const preset of bank.presets) {
      const def = toInstrumentDef(bank, preset);
      defs.push(def);
      instrumentById.set(def.id, def);
    }
  }
  cachedInstruments = defs;
}

function notify() {
  for (const cb of listeners) cb();
}

registerDynamicInstrumentLookup((id) => instrumentById.get(id));

export function getInstalledSf2Banks(): Sf2BankMeta[] {
  return installedBanks;
}

export function getSf2Instruments(): InstrumentDef[] {
  return cachedInstruments;
}

export function subscribeSf2Store(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// ——— Persistência IndexedDB (browser) com fallback em memória ——————————

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "meta.id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Falha ao abrir IndexedDB."));
  });
}

async function idbList(): Promise<Sf2BankMeta[]> {
  if (!hasIndexedDb()) return [...memoryFallback.values()].map((r) => r.meta);
  const db = await openDb();
  try {
    return await new Promise<Sf2BankMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const records = (req.result ?? []) as StoredRecord[];
        resolve(records.map((r) => r.meta));
      };
      req.onerror = () => reject(req.error ?? new Error("Falha ao listar bancos SF2."));
    });
  } finally {
    db.close();
  }
}

async function idbPut(record: StoredRecord): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.set(record.meta.id, record);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao salvar banco SF2."));
    });
  } finally {
    db.close();
  }
}

async function idbGet(bankId: string): Promise<ArrayBuffer | null> {
  if (!hasIndexedDb()) return memoryFallback.get(bankId)?.buffer ?? null;
  const db = await openDb();
  try {
    return await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(bankId);
      req.onsuccess = () => {
        const rec = req.result as StoredRecord | undefined;
        resolve(rec ? toArrayBuffer(rec.buffer) : null);
      };
      req.onerror = () => reject(req.error ?? new Error("Falha ao ler banco SF2."));
    });
  } finally {
    db.close();
  }
}

async function idbDelete(bankId: string): Promise<void> {
  if (!hasIndexedDb()) {
    memoryFallback.delete(bankId);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(bankId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Falha ao remover banco SF2."));
    });
  } finally {
    db.close();
  }
}

export async function initSf2Store(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const bridge = getSf2Bridge();
      const banks = bridge ? await bridge.list() : await idbList();
      rebuildCache(banks);
      initialized = true;
      notify();
    } catch (err) {
      initPromise = null;
      throw err;
    }
  })();
  return initPromise;
}

export async function installSf2Bank(input: {
  name: string;
  filename: string;
  buffer: ArrayBuffer;
  source: "local" | "musical-artifacts";
  artifactId?: number;
  author?: string;
  license?: string;
}): Promise<Sf2BankMeta> {
  const valid = validateSf2Buffer(input.buffer);
  if (!valid.ok) {
    throw new Error(valid.error);
  }
  const presets = parseSf2Presets(input.buffer);
  const bankId =
    input.source === "musical-artifacts" && input.artifactId !== undefined
      ? `ma-${Math.trunc(input.artifactId)}`
      : `local-${sanitizeBankIdSegment(input.name || input.filename)}-${Date.now().toString(36)}`;

  const meta: Sf2BankMeta = {
    id: bankId,
    name: input.name.trim() || input.filename || bankId,
    filename: input.filename,
    sizeBytes: input.buffer.byteLength,
    source: input.source,
    ...(input.artifactId !== undefined ? { artifactId: input.artifactId } : {}),
    ...(input.author ? { author: input.author } : {}),
    ...(input.license ? { license: input.license } : {}),
    presets,
    installedAt: Date.now(),
  };

  const bridge = getSf2Bridge();
  const savedMeta = bridge ? await bridge.saveLocal(meta, input.buffer) : (await idbPut({ meta, buffer: input.buffer }), meta);
  const next = installedBanks.filter((b) => b.id !== savedMeta.id);
  next.push(savedMeta);
  rebuildCache(next);
  initialized = true;
  notify();
  return savedMeta;
}

export async function loadSf2BankBuffer(bankId: string): Promise<ArrayBuffer | null> {
  const bridge = getSf2Bridge();
  const raw = bridge ? await bridge.read(bankId) : await idbGet(bankId);
  return raw ? toArrayBuffer(raw) : null;
}

export async function removeSf2Bank(bankId: string): Promise<void> {
  const bridge = getSf2Bridge();
  if (bridge) await bridge.remove(bankId);
  else await idbDelete(bankId);
  rebuildCache(installedBanks.filter((b) => b.id !== bankId));
  notify();
}
