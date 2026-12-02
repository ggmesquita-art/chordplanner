import { getSf2Bridge, installSf2Bank, type Sf2BankMeta } from "./sf2Store";

export interface MusicalArtifactItem {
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

export const SF2_QUICK_QUERIES: readonly { label: string; query: string }[] = [
  { label: "Piano", query: "piano" },
  { label: "Synth", query: "synth" },
  { label: "Baixo", query: "bass" },
  { label: "Bateria", query: "drum" },
  { label: "Cordas", query: "strings" },
  { label: "Órgão", query: "organ" },
  { label: "Guitarra", query: "guitar" },
  { label: "GM Completo", query: "general midi" },
];

const FREE_LICENSE_RE = /(cc0|cc-by|cc\b|gpl|lgpl|mit\b|public\s*domain|pd\b|free|libre|apache|bsd|wtfpl|unlicense|zlib)/i;
const BLOCKED_LICENSE_RE = /\b(copyright|gray|proprietary|all rights reserved)\b/i;

const STATIC_PROXY_ERROR =
  "Catálogo online indisponível neste ambiente web estático. Use o app Desktop (Electron) ou baixe o arquivo .sf2/.sf3 manualmente e importe na aba 'Meus Bancos SF2'.";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function extractStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
    else if (isObj(item) && typeof item.name === "string" && item.name.trim()) out.push(item.name.trim());
  }
  return out;
}

function normalizeArtifactItem(raw: unknown): MusicalArtifactItem | null {
  if (!isObj(raw)) return null;
  if (raw.planned === true) return null;
  const id = Number(raw.id);
  if (!Number.isInteger(id) || id <= 0) return null;

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return null;

  let author = "";
  if (typeof raw.author === "string") author = raw.author.trim();
  else if (isObj(raw.user) && typeof raw.user.username === "string") author = raw.user.username.trim();
  else if (isObj(raw.user) && typeof raw.user.name === "string") author = raw.user.name.trim();

  let license = "";
  if (typeof raw.license === "string") license = raw.license.trim();
  else if (isObj(raw.license)) {
    const rawLic = raw.license.short_name ?? raw.license.name ?? raw.license.title;
    if (typeof rawLic === "string") license = rawLic.trim();
  }

  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  const tags = extractStringList(raw.tags);
  const formats = extractStringList(raw.formats);

  const favRaw = raw.favoriteCount ?? raw.favorite_count ?? raw.favorites_count ?? 0;
  const favoriteCount = typeof favRaw === "number" && Number.isFinite(favRaw) ? favRaw : 0;

  const dlRaw = raw.downloadCount ?? raw.download_count ?? raw.downloads_count;
  const downloadCount = typeof dlRaw === "number" && Number.isFinite(dlRaw) ? dlRaw : undefined;

  const urlRaw = raw.fileUrl ?? raw.file ?? raw.download_url;
  const fileUrl = typeof urlRaw === "string" && urlRaw.trim() ? urlRaw.trim() : undefined;

  // Itens planejados sem arquivo nem formato definido são ignorados quando o JSON traz `file: null` explícito.
  if (raw.file === null && !fileUrl && formats.length === 0) return null;

  return {
    id,
    name,
    author,
    description,
    license,
    tags,
    formats,
    favoriteCount,
    ...(downloadCount !== undefined ? { downloadCount } : {}),
    ...(fileUrl ? { fileUrl } : {}),
  };
}

function isFreeLicense(license: string): boolean {
  if (!license.trim()) return false;
  if (BLOCKED_LICENSE_RE.test(license)) return false;
  return FREE_LICENSE_RE.test(license);
}

function filterItems(items: MusicalArtifactItem[], freeOnly?: boolean): MusicalArtifactItem[] {
  return items.filter((item) => {
    if (freeOnly && !isFreeLicense(item.license)) return false;
    return true;
  });
}

function toArrayBuffer(data: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  const copy = new Uint8Array(data.byteLength);
  copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return copy.buffer;
}

function inferFilename(fileUrl: string, fallbackName: string): string {
  try {
    const parsed = new URL(fileUrl, "https://musical-artifacts.com");
    const last = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? "");
    if (last && /\.(sf2|sf3|dls)$/i.test(last)) return last;
    if (last) return `${last}.sf2`;
  } catch {
    // fallback abaixo
  }
  const safe = fallbackName.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-|-$/g, "") || "soundfont";
  return `${safe}.sf2`;
}

async function fetchJsonChecked(url: string, fetchImpl: typeof fetch): Promise<unknown> {
  const res = await fetchImpl(url);
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    throw new Error(STATIC_PROXY_ERROR);
  }
  if (!res.ok) {
    if (res.status === 404) throw new Error(STATIC_PROXY_ERROR);
    throw new Error(`Erro ao consultar Musical Artifacts (HTTP ${res.status}).`);
  }
  return res.json();
}

export function canBrowseOnlineSf2(): boolean {
  if (getSf2Bridge()) return true;
  return Boolean(import.meta.env?.DEV);
}

export async function searchMusicalArtifacts(
  query: string,
  opts?: { freeOnly?: boolean; page?: number; fetchImpl?: typeof fetch },
): Promise<MusicalArtifactItem[]> {
  const page = Math.max(1, Math.trunc(opts?.page ?? 1));
  const bridge = opts?.fetchImpl ? null : getSf2Bridge();
  if (bridge && typeof bridge.search === "function") {
    const rawItems = await bridge.search(query, page);
    const normalized = rawItems.map(normalizeArtifactItem).filter((x): x is MusicalArtifactItem => x !== null);
    return filterItems(normalized, opts?.freeOnly);
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const params = new URLSearchParams({ formats: "sf2", q: query.trim(), page: String(page) });
  const data = await fetchJsonChecked(`/api/musical-artifacts/artifacts.json?${params.toString()}`, fetchImpl);
  const list = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.artifacts) ? data.artifacts : [];
  const normalized = list.map(normalizeArtifactItem).filter((x): x is MusicalArtifactItem => x !== null);
  return filterItems(normalized, opts?.freeOnly);
}

export async function downloadAndInstallArtifact(
  item: MusicalArtifactItem,
  opts?: { onStatus?: (msg: string) => void; fetchImpl?: typeof fetch },
): Promise<Sf2BankMeta> {
  const onStatus = opts?.onStatus;
  const bridge = opts?.fetchImpl ? null : getSf2Bridge();

  if (bridge && typeof bridge.download === "function") {
    onStatus?.("Baixando SoundFont via Desktop...");
    const result = await bridge.download(item.id);
    onStatus?.("Analisando presets do SoundFont...");
    return installSf2Bank({
      name: item.name || result.name || result.filename,
      filename: result.filename || `${item.name}.sf2`,
      buffer: toArrayBuffer(result.buffer),
      source: "musical-artifacts",
      artifactId: item.id,
      author: item.author || result.author,
      license: item.license || result.license,
    });
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  let fileUrl = item.fileUrl;
  if (!fileUrl) {
    onStatus?.("Obtendo link do arquivo...");
    const detail = await fetchJsonChecked(`/api/musical-artifacts/artifacts/${item.id}.json`, fetchImpl);
    if (isObj(detail)) {
      const candidate = detail.file ?? detail.download_url;
      if (typeof candidate === "string" && candidate.trim()) fileUrl = candidate.trim();
    }
  }
  if (!fileUrl) {
    throw new Error("Este item não possui arquivo para download no Musical Artifacts.");
  }

  const downloadEndpoint = fileUrl.startsWith("/api/")
    ? fileUrl
    : `/api/musical-artifacts-file?url=${encodeURIComponent(fileUrl)}`;

  onStatus?.("Baixando arquivo SoundFont...");
  const fileRes = await fetchImpl(downloadEndpoint);
  const ct = fileRes.headers.get("content-type") ?? "";
  if (ct.includes("text/html")) {
    throw new Error(STATIC_PROXY_ERROR);
  }
  if (!fileRes.ok) {
    throw new Error(`Falha ao baixar arquivo (HTTP ${fileRes.status}).`);
  }
  const buffer = await fileRes.arrayBuffer();
  onStatus?.("Instalando e indexando presets...");
  return installSf2Bank({
    name: item.name,
    filename: inferFilename(fileUrl, item.name),
    buffer,
    source: "musical-artifacts",
    artifactId: item.id,
    author: item.author,
    license: item.license,
  });
}
