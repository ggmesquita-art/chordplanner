import { afterEach, describe, expect, it } from "vitest";
import { makeSong } from "../core/song";
import { sanitizeContent } from "../export/json";
import { getInstrument, getInstrumentDef, hasInstrument, isBassInstrument, isDrumInstrument } from "./instruments";
import { downloadAndInstallArtifact, searchMusicalArtifacts } from "./sf2Catalog";
import {
  getInstalledSf2Banks,
  getSf2Instruments,
  initSf2Store,
  isSf2InstrumentId,
  loadSf2BankBuffer,
  makeSf2InstrumentId,
  parseSf2InstrumentId,
  parseSf2Presets,
  removeSf2Bank,
  validateSf2Buffer,
} from "./sf2Store";

function makeRiffHeader(form: string, totalSize = 32): ArrayBuffer {
  const buf = new ArrayBuffer(totalSize);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, totalSize - 8, true);
  for (let i = 0; i < 4; i++) bytes[8 + i] = form.charCodeAt(i);
  return buf;
}

function writeAscii(bytes: Uint8Array, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    bytes[offset + i] = text.charCodeAt(i);
  }
}

function makeSyntheticSf2WithPhdr(presets: { name: string; program: number; bank: number }[]): ArrayBuffer {
  const recordSize = 38;
  const totalRecords = presets.length + 1; // + EOP
  const phdrSize = totalRecords * recordSize;
  const pdtaListSize = 4 + 8 + phdrSize;
  const totalSize = 12 + 8 + pdtaListSize;
  const buf = new ArrayBuffer(totalSize);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  writeAscii(bytes, 0, "RIFF");
  view.setUint32(4, totalSize - 8, true);
  writeAscii(bytes, 8, "sfbk");

  writeAscii(bytes, 12, "LIST");
  view.setUint32(16, pdtaListSize, true);
  writeAscii(bytes, 20, "pdta");

  writeAscii(bytes, 24, "phdr");
  view.setUint32(28, phdrSize, true);

  const all = [...presets, { name: "EOP", program: 0, bank: 0 }];
  all.forEach((p, idx) => {
    const off = 32 + idx * recordSize;
    writeAscii(bytes, off, p.name.slice(0, 20));
    view.setUint16(off + 20, p.program, true);
    view.setUint16(off + 22, p.bank, true);
  });

  return buf;
}

const installedToCleanup: string[] = [];

afterEach(async () => {
  while (installedToCleanup.length > 0) {
    const id = installedToCleanup.pop()!;
    await removeSf2Bank(id);
  }
});

describe("sf2Store e ids SF2", () => {
  it("valida buffers RIFF sfbk, RIFF DLS e rejeita buffers corrompidos", () => {
    expect(validateSf2Buffer(makeRiffHeader("sfbk"))).toEqual({ ok: true, format: "sf2" });
    expect(validateSf2Buffer(makeRiffHeader("DLS "))).toEqual({ ok: true, format: "dls" });

    expect(validateSf2Buffer(new ArrayBuffer(8)).ok).toBe(false);
    expect(validateSf2Buffer(makeRiffHeader("WAVE")).ok).toBe(false);

    const invalidMagic = new ArrayBuffer(20);
    new Uint8Array(invalidMagic).set([0x00, 0x01, 0x02, 0x03], 0);
    expect(validateSf2Buffer(invalidMagic).ok).toBe(false);
  });

  it("gera, reconhece e analisa IDs de instrumentos sf2:", () => {
    const melodicId = makeSf2InstrumentId("ma-42", 0, 12);
    expect(melodicId).toBe("sf2:ma-42:0:12");
    expect(isSf2InstrumentId(melodicId)).toBe(true);
    expect(parseSf2InstrumentId(melodicId)).toEqual({ bankId: "ma-42", bank: 0, program: 12 });

    const drumId = makeSf2InstrumentId("local-kit", 128, 0);
    expect(isSf2InstrumentId(drumId)).toBe(true);
    expect(parseSf2InstrumentId(drumId)).toEqual({ bankId: "local-kit", bank: 128, program: 0 });

    expect(isSf2InstrumentId("piano")).toBe(false);
    expect(isSf2InstrumentId("sf2:bad")).toBe(false);
    expect(isSf2InstrumentId("sf2:bank:0:200")).toBe(false);
    expect(parseSf2InstrumentId("sf2::0:0")).toBeNull();
  });

  it("extrai presets e bateria via parseSf2Presets", () => {
    const buf = makeSyntheticSf2WithPhdr([
      { name: "Finger Bass", program: 33, bank: 0 },
      { name: "Standard Kit", program: 0, bank: 128 },
    ]);
    const presets = parseSf2Presets(buf);
    expect(presets).toEqual([
      { bank: 0, program: 33, name: "Finger Bass", isDrum: false },
      { bank: 128, program: 0, name: "Standard Kit", isDrum: true },
    ]);
  });

  it("preserva IDs sf2: na sanitização de projeto JSON mesmo sem banco instalado", () => {
    const song = makeSong();
    song.instrument = "sf2:ma-99:0:5";
    song.melodyInstrument = "sf2:ma-99:0:11";
    song.drumsInstrument = "sf2:ma-99:128:0";
    song.bassInstrument = "sf2:ma-99:0:33";

    const sanitized = sanitizeContent({ scaleId: "major", tonic: 0, song });
    expect(sanitized).not.toBeNull();
    expect(sanitized!.song.instrument).toBe("sf2:ma-99:0:5");
    expect(sanitized!.song.melodyInstrument).toBe("sf2:ma-99:0:11");
    expect(sanitized!.song.drumsInstrument).toBe("sf2:ma-99:128:0");
    expect(sanitized!.song.bassInstrument).toBe("sf2:ma-99:0:33");
  });
});

describe("sf2Catalog e registro dinâmico", () => {
  it("busca no Musical Artifacts e filtra licenças livres", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      expect(url).toContain("/api/musical-artifacts/artifacts.json");
      return new Response(
        JSON.stringify([
          {
            id: 101,
            name: "Libre Synth",
            user: { username: "alice" },
            description: "Analog pack",
            license: { short_name: "CC-BY-4.0" },
            tags: ["synth", "sf2"],
            formats: ["sf2"],
            favorite_count: 15,
            download_count: 420,
          },
          {
            id: 102,
            name: "Proprietary Rip",
            author: "bob",
            description: "Locked",
            license: "Copyright",
            tags: ["piano"],
            formats: ["sf2"],
            favorite_count: 2,
          },
          {
            id: 103,
            name: "Planned Pack",
            author: "carol",
            description: "Not uploaded yet",
            license: "CC0",
            planned: true,
            formats: [],
            favorite_count: 0,
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const all = await searchMusicalArtifacts("synth", { freeOnly: false, fetchImpl: mockFetch });
    expect(all.map((i) => i.id)).toEqual([101, 102]);

    const free = await searchMusicalArtifacts("synth", { freeOnly: true, fetchImpl: mockFetch });
    expect(free.map((i) => i.id)).toEqual([101]);
    expect(free[0].author).toBe("alice");
    expect(free[0].license).toBe("CC-BY-4.0");
  });

  it("baixa, instala e registra dinamicamente presets SF2 em instruments.ts", async () => {
    await initSf2Store();
    const sf2Bytes = makeSyntheticSf2WithPhdr([
      { name: "Warm Pad", program: 89, bank: 0 },
      { name: "Sub Bass", program: 38, bank: 0 },
      { name: "Electro Kit", program: 0, bank: 128 },
    ]);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/artifacts/777.json")) {
        return new Response(
          JSON.stringify({ file: "https://musical-artifacts.com/artifacts/777/synth.sf2" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.startsWith("/api/musical-artifacts-file?url=")) {
        return new Response(sf2Bytes, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const meta = await downloadAndInstallArtifact(
      {
        id: 777,
        name: "MySynth777",
        author: "tester",
        description: "",
        license: "CC0",
        tags: ["synth"],
        formats: ["sf2"],
        favoriteCount: 5,
      },
      { fetchImpl: mockFetch },
    );
    installedToCleanup.push(meta.id);

    expect(meta.id).toBe("ma-777");
    expect(meta.presets).toHaveLength(3);
    expect(getInstalledSf2Banks().some((b) => b.id === "ma-777")).toBe(true);

    const padId = makeSf2InstrumentId(meta.id, 0, 89);
    const bassId = makeSf2InstrumentId(meta.id, 0, 38);
    const drumId = makeSf2InstrumentId(meta.id, 128, 0);

    expect(hasInstrument(padId)).toBe(true);
    expect(hasInstrument(bassId)).toBe(true);
    expect(hasInstrument(drumId)).toBe(true);

    expect(getInstrument(padId).name).toBe("Warm Pad (MySynth777)");
    expect(getInstrumentDef(padId).category).toBe("sf2");
    expect(isDrumInstrument(padId)).toBe(false);
    expect(isBassInstrument(bassId)).toBe(true);
    expect(isDrumInstrument(drumId)).toBe(true);
    expect(getInstrument(drumId).category).toBe("drums");

    expect(getSf2Instruments().some((i) => i.id === padId)).toBe(true);
    const loadedBuf = await loadSf2BankBuffer(meta.id);
    expect(loadedBuf?.byteLength).toBe(sf2Bytes.byteLength);

    await removeSf2Bank(meta.id);
    installedToCleanup.pop();
    expect(hasInstrument(padId)).toBe(false);
    expect(await loadSf2BankBuffer(meta.id)).toBeNull();
  });
});
