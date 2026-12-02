// Catálogo de instrumentos (DESIGN §5.2). Dados, não código.

export type InstrumentCategory = "synth" | "keys" | "plucked" | "bowed" | "wind" | "mallet" | "world" | "drums" | "sf2";

export const CATEGORY_NAMES: Record<InstrumentCategory, string> = {
  synth: "Synth",
  keys: "Teclas",
  plucked: "Cordas dedilhadas",
  bowed: "Cordas friccionadas",
  wind: "Sopros",
  mallet: "Percussão melódica",
  world: "Mundo",
  drums: "Bateria",
  sf2: "SoundFont2 (SF2)",
};

export type SynthPreset =
  | "poly"
  | "pad"
  | "pluck"
  | "lead"
  | "bell"
  | "stab"
  | "fmkeys"
  | "supersaw"
  | "gamelan"
  | "synth-bass"
  | "reese-bass"
  | "acid-bass"
  | "sub-808"
  | "lofi-keys"
  | "dream-pad"
  | "warm-brass"
  | "drawbar-organ"
  | "arp-pluck"
  | "chiptune"
  | "cinematic-strings"
  | "drum-kit";

/** Fonte de samples no smplr (DESIGN §5.2). */
export type SmplrSource =
  | { kind: "grand-piano" }
  | { kind: "electric-piano"; name: "CP80" | "PianetT" | "WurlitzerEP200" | "TX81Z" }
  | { kind: "mallet"; name: string }
  | { kind: "smolken"; name: "Arco" | "Pizzicato" }
  | { kind: "versilian"; name: string }
  | { kind: "soundfont"; name: string }
  | { kind: "mellotron"; name: string }
  | { kind: "drum-machine"; name: "TR-808" | "LM-2" | "Casio-RZ1" | "MFB-512" | "Roland CR-8000" }
  | { kind: "drum-abuse"; name: string };

export type InstrumentDef = {
  id: string;
  name: string;
  category: InstrumentCategory;
  engine: "synth" | "sampler";
  /** `smplr` é a fonte principal; `gm` (FluidR3 via Tone.Sampler) é o plano B se o smplr falhar; `sf2` usa SoundFont2/SF3. */
  source: { preset?: SynthPreset; gm?: string; smplr?: SmplrSource; sf2?: { bankId: string; bank: number; program: number } };
  /** Tessitura em MIDI. */
  range: [number, number];
  polyphony: "poly" | "mono";
  envelope: "sustain" | "decay";
  drone?: boolean;
  isDrum?: boolean;
  isBass?: boolean;
  /** Instrumento real que este timbre aproxima (marcado com ≈ na UI). */
  approximates?: string;
};

type Def = Omit<InstrumentDef, "engine" | "source" | "polyphony" | "envelope"> &
  Partial<Pick<InstrumentDef, "polyphony" | "envelope">>;

const synth = (preset: SynthPreset, d: Def): InstrumentDef => ({
  polyphony: "poly",
  envelope: "sustain",
  ...d,
  engine: "synth",
  source: { preset },
});

/** Instrumento GM: MusyngKite pelo smplr, com FluidR3 como plano B. */
const gm = (name: string, d: Def, smplr?: SmplrSource): InstrumentDef => ({
  polyphony: "poly",
  envelope: "sustain",
  ...d,
  engine: "sampler",
  source: { gm: name, smplr: smplr ?? { kind: "soundfont", name } },
});

const VCSL = (path: string): SmplrSource => ({ kind: "versilian", name: path });

const mellotron = (
  id: string,
  name: string,
  bank: string,
  gmFallback: string,
  category: InstrumentCategory,
  envelope: "sustain" | "decay" = "sustain",
): InstrumentDef => ({
  id,
  name,
  category,
  engine: "sampler",
  source: { gm: gmFallback, smplr: { kind: "mellotron", name: bank } },
  range: [36, 77],
  polyphony: "poly",
  envelope,
});

const drumMachine = (
  id: string,
  name: string,
  machine: "TR-808" | "LM-2" | "Casio-RZ1" | "MFB-512" | "Roland CR-8000",
): InstrumentDef => ({
  id,
  name,
  category: "drums",
  engine: "sampler",
  source: { gm: "synth_drum", smplr: { kind: "drum-machine", name: machine } },
  range: [35, 81],
  polyphony: "poly",
  envelope: "decay",
  isDrum: true,
});

const drumAbuse = (id: string, name: string, machine: string): InstrumentDef => ({
  id,
  name,
  category: "drums",
  engine: "sampler",
  source: { gm: "synth_drum", smplr: { kind: "drum-abuse", name: machine } },
  range: [35, 81],
  polyphony: "poly",
  envelope: "decay",
  isDrum: true,
});

export const INSTRUMENTS: InstrumentDef[] = [
  // ——— Synths (Tone.js offline + GM Synth) ———
  synth("poly", { id: "synth-poly", name: "Poly analógico", category: "synth", range: [24, 108] }),
  synth("pad", { id: "synth-pad", name: "Pad", category: "synth", range: [24, 108] }),
  synth("pluck", { id: "synth-pluck", name: "Pluck", category: "synth", range: [24, 108], envelope: "decay" }),
  synth("lead", { id: "synth-lead", name: "Lead serra", category: "synth", range: [36, 96] }),
  synth("bell", { id: "synth-bell", name: "FM Bell", category: "synth", range: [36, 108], envelope: "decay" }),
  synth("stab", { id: "synth-stab", name: "Chord stab", category: "synth", range: [36, 96], envelope: "decay" }),
  synth("fmkeys", { id: "synth-fmkeys", name: "FM Keys", category: "synth", range: [28, 103], envelope: "decay" }),
  synth("supersaw", { id: "synth-supersaw", name: "Supersaw", category: "synth", range: [36, 96] }),
  synth("synth-bass", { id: "synth-bass", name: "Synth bass", category: "synth", range: [24, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  synth("reese-bass", { id: "reese-bass", name: "Baixo Reese", category: "synth", range: [24, 60], polyphony: "mono", isBass: true }),
  synth("acid-bass", { id: "acid-bass", name: "Baixo Acid 303", category: "synth", range: [24, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  synth("sub-808", { id: "sub-808", name: "Sub Bass 808", category: "synth", range: [24, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  synth("lofi-keys", { id: "lofi-keys", name: "Teclas Lo-Fi", category: "synth", range: [36, 96], envelope: "decay" }),
  synth("dream-pad", { id: "dream-pad", name: "Dream Pad", category: "synth", range: [24, 108] }),
  synth("warm-brass", { id: "warm-brass", name: "Metais Synth Quentes", category: "synth", range: [36, 96] }),
  synth("drawbar-organ", { id: "drawbar-organ", name: "Órgão Drawbar Synth", category: "synth", range: [36, 96] }),
  synth("arp-pluck", { id: "arp-pluck", name: "Arp Pluck", category: "synth", range: [24, 108], envelope: "decay" }),
  synth("chiptune", { id: "chiptune", name: "Chiptune 8-bit", category: "synth", range: [36, 108], envelope: "decay" }),
  synth("cinematic-strings", { id: "cinematic-strings", name: "Cordas Synth", category: "synth", range: [28, 96] }),
  gm("synth_bass_1", { id: "synth-bass-1", name: "Synth bass (GM)", category: "synth", range: [24, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  gm("synth_bass_2", { id: "synth-bass-2", name: "Synth bass 2 (GM)", category: "synth", range: [24, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  gm("lead_1_square", { id: "lead-square", name: "Lead Square (GM)", category: "synth", range: [36, 96] }),
  gm("lead_2_sawtooth", { id: "lead-sawtooth", name: "Lead Sawtooth (GM)", category: "synth", range: [36, 96] }),
  gm("lead_3_calliope", { id: "lead-calliope", name: "Lead Calliope", category: "synth", range: [36, 96] }),
  gm("lead_4_chiff", { id: "lead-chiff", name: "Lead Chiff", category: "synth", range: [36, 96] }),
  gm("lead_5_charang", { id: "lead-charang", name: "Lead Charang", category: "synth", range: [36, 96] }),
  gm("lead_6_voice", { id: "lead-voice", name: "Lead Voice", category: "synth", range: [36, 96] }),
  gm("lead_7_fifths", { id: "lead-fifths", name: "Lead Fifths", category: "synth", range: [36, 96] }),
  gm("lead_8_bass__lead", { id: "lead-bass-lead", name: "Lead Bass + Lead", category: "synth", range: [24, 96] }),
  gm("pad_1_new_age", { id: "pad-new-age", name: "Pad New Age", category: "synth", range: [24, 108] }),
  gm("pad_2_warm", { id: "pad-warm", name: "Pad Warm", category: "synth", range: [24, 108] }),
  gm("pad_3_polysynth", { id: "pad-polysynth", name: "Pad Polysynth", category: "synth", range: [24, 108] }),
  gm("pad_4_choir", { id: "pad-choir", name: "Pad Choir", category: "synth", range: [36, 96] }),
  gm("pad_5_bowed", { id: "pad-bowed", name: "Pad Bowed", category: "synth", range: [24, 108] }),
  gm("pad_6_metallic", { id: "pad-metallic", name: "Pad Metallic", category: "synth", range: [24, 108] }),
  gm("pad_7_halo", { id: "pad-halo", name: "Pad Halo", category: "synth", range: [24, 108] }),
  gm("pad_8_sweep", { id: "pad-sweep", name: "Pad Sweep", category: "synth", range: [24, 108] }),
  gm("synth_strings_1", { id: "synth-strings-1", name: "Cordas synth 1 (GM)", category: "synth", range: [28, 96] }),
  gm("synth_strings_2", { id: "synth-strings-2", name: "Cordas synth 2 (GM)", category: "synth", range: [28, 96] }),
  gm("synth_choir", { id: "synth-choir", name: "Coro synth", category: "synth", range: [48, 84] }),
  gm("synth_brass_1", { id: "synth-brass-1", name: "Metais synth 1 (GM)", category: "synth", range: [40, 84] }),
  gm("synth_brass_2", { id: "synth-brass-2", name: "Metais synth 2 (GM)", category: "synth", range: [40, 84] }),
  gm("orchestra_hit", { id: "orchestra-hit", name: "Orchestra Hit", category: "synth", range: [36, 84], envelope: "decay" }),
  gm("fx_1_rain", { id: "fx-rain", name: "FX Chuva", category: "synth", range: [24, 108] }),
  gm("fx_2_soundtrack", { id: "fx-soundtrack", name: "FX Trilha sonora", category: "synth", range: [24, 108] }),
  gm("fx_3_crystal", { id: "fx-crystal", name: "FX Cristal", category: "synth", range: [36, 108], envelope: "decay" }),
  gm("fx_4_atmosphere", { id: "fx-atmosphere", name: "FX Atmosfera", category: "synth", range: [24, 108] }),
  gm("fx_5_brightness", { id: "fx-brightness", name: "FX Brilho", category: "synth", range: [36, 108] }),
  gm("fx_6_goblins", { id: "fx-goblins", name: "FX Goblins", category: "synth", range: [24, 96] }),
  gm("fx_7_echoes", { id: "fx-echoes", name: "FX Ecos", category: "synth", range: [24, 108] }),
  gm("fx_8_scifi", { id: "fx-scifi", name: "FX Sci-Fi", category: "synth", range: [24, 108] }),

  // ——— Teclas (Keys) ———
  gm("acoustic_grand_piano", { id: "piano", name: "Piano de cauda (Steinway)", category: "keys", range: [21, 108], envelope: "decay" }, { kind: "grand-piano" }),
  gm("bright_acoustic_piano", { id: "bright-piano", name: "Piano brilhante (GM)", category: "keys", range: [21, 108], envelope: "decay" }),
  gm("electric_grand_piano", { id: "electric-grand-piano", name: "Piano elétrico de cauda (GM)", category: "keys", range: [21, 108], envelope: "decay" }),
  gm("honkytonk_piano", { id: "honkytonk-piano", name: "Piano Honky-Tonk", category: "keys", range: [21, 108], envelope: "decay" }),
  gm("electric_piano_1", { id: "epiano", name: "Piano elétrico (Wurlitzer)", category: "keys", range: [28, 103], envelope: "decay" }, { kind: "electric-piano", name: "WurlitzerEP200" }),
  gm("electric_piano_2", { id: "cp80", name: "Piano elétrico (Yamaha CP80)", category: "keys", range: [28, 103], envelope: "decay" }, { kind: "electric-piano", name: "CP80" }),
  gm("electric_piano_1", { id: "pianet-t", name: "Hohner Pianet T", category: "keys", range: [28, 103], envelope: "decay" }, { kind: "electric-piano", name: "PianetT" }),
  gm("electric_piano_2", { id: "tx81z", name: "Yamaha TX81Z (FM)", category: "keys", range: [28, 103], envelope: "decay" }, { kind: "electric-piano", name: "TX81Z" }),
  gm("harpsichord", { id: "harpsichord", name: "Cravo (flamengo)", category: "keys", range: [29, 89], envelope: "decay" }, VCSL("Chordophones/Zithers/Harpsichord, Flemish - 8'")),
  gm("clavinet", { id: "clavinet", name: "Clavinet", category: "keys", range: [29, 89], envelope: "decay" }),
  gm("celesta", { id: "celesta", name: "Celesta", category: "keys", range: [60, 108], envelope: "decay" }),
  gm("drawbar_organ", { id: "organ", name: "Órgão Hammond", category: "keys", range: [36, 96] }),
  gm("percussive_organ", { id: "percussive-organ", name: "Órgão percussivo", category: "keys", range: [36, 96] }),
  gm("rock_organ", { id: "rock-organ", name: "Órgão rock", category: "keys", range: [36, 96] }),
  gm("church_organ", { id: "pipe-organ", name: "Órgão de tubos", category: "keys", range: [36, 96] }, VCSL("Aerophones/Edge-blown Aerophones/Pipe Organ - Loud")),
  gm("reed_organ", { id: "reed-organ", name: "Harmônio (Reed Organ)", category: "keys", range: [36, 96] }),
  mellotron("mellotron-mkii-organ", "Mellotron MkII Organ", "MKII ORGAN", "drawbar_organ", "keys"),

  // ——— Cordas dedilhadas (Plucked) ———
  gm("acoustic_guitar_nylon", { id: "guitar-nylon", name: "Violão nylon", category: "plucked", range: [40, 84], envelope: "decay" }),
  gm("acoustic_guitar_steel", { id: "guitar-steel", name: "Violão aço", category: "plucked", range: [40, 84], envelope: "decay" }),
  gm("electric_guitar_jazz", { id: "guitar-jazz", name: "Guitarra jazz", category: "plucked", range: [40, 86], envelope: "decay" }),
  gm("electric_guitar_clean", { id: "guitar-clean", name: "Guitarra limpa", category: "plucked", range: [40, 86], envelope: "decay" }),
  gm("electric_guitar_muted", { id: "guitar-muted", name: "Guitarra abafada", category: "plucked", range: [40, 86], envelope: "decay" }),
  gm("overdriven_guitar", { id: "guitar-od", name: "Guitarra overdrive", category: "plucked", range: [40, 86] }),
  gm("distortion_guitar", { id: "guitar-dist", name: "Guitarra distorção", category: "plucked", range: [40, 86] }),
  gm("guitar_harmonics", { id: "guitar-harmonics", name: "Harmônicos de guitarra", category: "plucked", range: [40, 96], envelope: "decay" }),
  gm("guitar_fret_noise", { id: "guitar-fret-noise", name: "Ruído de traste (Guitarra)", category: "plucked", range: [36, 84], envelope: "decay" }),
  gm("orchestral_harp", { id: "harp", name: "Harpa de concerto", category: "plucked", range: [24, 103], envelope: "decay" }, VCSL("Chordophones/Composite Chordophones/Concert Harp")),
  gm("pizzicato_strings", { id: "pizzicato-strings", name: "Cordas pizzicato", category: "plucked", range: [28, 96], envelope: "decay" }),
  gm("banjo", { id: "banjo", name: "Banjo", category: "plucked", range: [48, 84], envelope: "decay" }),
  mellotron("mellotron-mkii-guitar", "Mellotron MkII Guitar", "MKII GUITAR", "electric_guitar_clean", "plucked", "decay"),
  gm("acoustic_bass", { id: "contrabass-pizz", name: "Contrabaixo (pizzicato)", category: "plucked", range: [28, 60], polyphony: "mono", envelope: "decay", isBass: true }, { kind: "smolken", name: "Pizzicato" }),
  gm("electric_bass_finger", { id: "electric-bass-finger", name: "Baixo elétrico (dedo)", category: "plucked", range: [28, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  gm("electric_bass_pick", { id: "electric-bass-pick", name: "Baixo elétrico (palheta)", category: "plucked", range: [28, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  gm("fretless_bass", { id: "fretless-bass", name: "Baixo fretless", category: "plucked", range: [28, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  gm("slap_bass_1", { id: "slap-bass", name: "Slap bass", category: "plucked", range: [28, 60], polyphony: "mono", envelope: "decay", isBass: true }),
  gm("slap_bass_2", { id: "slap-bass-2", name: "Slap bass 2", category: "plucked", range: [28, 60], polyphony: "mono", envelope: "decay", isBass: true }),

  // ——— Cordas friccionadas (Bowed & Choir & Mellotron Strings) ———
  gm("string_ensemble_1", { id: "strings", name: "Ensemble de cordas", category: "bowed", range: [28, 96] }),
  gm("string_ensemble_2", { id: "strings-2", name: "Ensemble de cordas 2", category: "bowed", range: [28, 96] }),
  gm("tremolo_strings", { id: "tremolo-strings", name: "Cordas tremolo", category: "bowed", range: [28, 96] }),
  gm("violin", { id: "violin", name: "Violino", category: "bowed", range: [55, 103] }),
  gm("viola", { id: "viola", name: "Viola", category: "bowed", range: [48, 91] }),
  gm("cello", { id: "cello", name: "Violoncelo", category: "bowed", range: [36, 76] }),
  gm("contrabass", { id: "contrabass", name: "Contrabaixo (arco)", category: "bowed", range: [28, 60], polyphony: "mono", isBass: true }, { kind: "smolken", name: "Arco" }),
  gm("fiddle", { id: "fiddle", name: "Fiddle (Violino folk)", category: "bowed", range: [55, 103] }),
  gm("choir_aahs", { id: "choir-aahs", name: "Coro (Aahs)", category: "bowed", range: [48, 84] }),
  gm("voice_oohs", { id: "voice-oohs", name: "Voz (Oohs)", category: "bowed", range: [48, 84] }),
  mellotron("mellotron-mkii-violins", "Mellotron MkII Violinos", "MKII VIOLINS", "string_ensemble_1", "bowed"),
  mellotron("mellotron-16-violins", "Mellotron 16 Violinos", "TRON 16VLNS", "string_ensemble_1", "bowed"),
  mellotron("mellotron-mixed-strings", "Mellotron Cordas Mistas", "MIXED STRGS", "string_ensemble_1", "bowed"),
  mellotron("mellotron-strings-brass", "Mellotron Cordas + Metais", "STRGS+BRASS", "string_ensemble_1", "bowed"),
  mellotron("mellotron-tron-cello", "Mellotron Cello", "TRON CELLO", "cello", "bowed"),
  mellotron("mellotron-tron-viola", "Mellotron Viola", "TRON VIOLA", "viola", "bowed"),
  mellotron("mellotron-300-cello", "Mellotron 300 Cello", "300 STRINGS CELLO", "cello", "bowed"),
  mellotron("mellotron-300-viola", "Mellotron 300 Viola", "300 STRINGS VIOLA", "viola", "bowed"),
  mellotron("mellotron-8voice-choir", "Mellotron Coro 8 Vozes", "8VOICE CHOIR", "choir_aahs", "bowed"),
  mellotron("mellotron-boys-choir", "Mellotron Boys Choir", "BOYS CHOIR", "choir_aahs", "bowed"),
  mellotron("mellotron-chmb-violins", "Chamberlin 3 Violinos", "CHMB 3 VLNS", "string_ensemble_1", "bowed"),
  mellotron("mellotron-chmbln-cello", "Chamberlin Cello", "CHMBLN CELLO", "cello", "bowed"),
  mellotron("mellotron-chmb-female", "Chamberlin Voz Feminina", "CHMB FEMALE", "voice_oohs", "bowed"),
  mellotron("mellotron-chmb-male", "Chamberlin Voz Masculina", "CHMB MALE VC", "choir_aahs", "bowed"),

  // ——— Sopros (Wind) ———
  gm("soprano_sax", { id: "soprano-sax", name: "Sax soprano", category: "wind", range: [56, 88], polyphony: "mono" }),
  gm("alto_sax", { id: "alto-sax", name: "Sax alto", category: "wind", range: [49, 81], polyphony: "mono" }),
  gm("tenor_sax", { id: "tenor-sax", name: "Sax tenor", category: "wind", range: [44, 76], polyphony: "mono" }, VCSL("Aerophones/Reed Aerophones/Tenor Saxophone - Vibrato")),
  gm("baritone_sax", { id: "baritone-sax", name: "Sax barítono", category: "wind", range: [36, 69], polyphony: "mono" }),
  gm("clarinet", { id: "clarinet", name: "Clarinete", category: "wind", range: [50, 91], polyphony: "mono" }),
  gm("oboe", { id: "oboe", name: "Oboé", category: "wind", range: [58, 91], polyphony: "mono" }),
  gm("english_horn", { id: "english-horn", name: "Corne inglês", category: "wind", range: [52, 81], polyphony: "mono" }),
  gm("bassoon", { id: "bassoon", name: "Fagote", category: "wind", range: [34, 72], polyphony: "mono" }),
  gm("piccolo", { id: "piccolo", name: "Flautim (Piccolo)", category: "wind", range: [74, 108], polyphony: "mono" }),
  gm("flute", { id: "flute", name: "Flauta", category: "wind", range: [60, 96], polyphony: "mono" }),
  gm("recorder", { id: "recorder", name: "Flauta doce", category: "wind", range: [60, 91], polyphony: "mono" }),
  gm("ocarina", { id: "ocarina", name: "Ocarina", category: "wind", range: [60, 89], polyphony: "mono" }),
  gm("blown_bottle", { id: "blown-bottle", name: "Garrafa soprada", category: "wind", range: [60, 96] }),
  gm("whistle", { id: "whistle", name: "Assobio", category: "wind", range: [60, 96], polyphony: "mono" }),
  gm("breath_noise", { id: "breath-noise", name: "Sopro / Respiração", category: "wind", range: [36, 84], envelope: "decay" }),
  gm("trumpet", { id: "trumpet", name: "Trompete", category: "wind", range: [54, 86], polyphony: "mono" }),
  gm("muted_trumpet", { id: "muted-trumpet", name: "Trompete com surdina", category: "wind", range: [54, 86], polyphony: "mono" }),
  gm("trombone", { id: "trombone", name: "Trombone", category: "wind", range: [40, 75], polyphony: "mono" }),
  gm("french_horn", { id: "french-horn", name: "Trompa", category: "wind", range: [41, 77], polyphony: "mono" }),
  gm("tuba", { id: "tuba", name: "Tuba", category: "wind", range: [29, 58], polyphony: "mono" }),
  gm("brass_section", { id: "brass", name: "Naipe de metais", category: "wind", range: [40, 84] }),
  gm("harmonica", { id: "harmonica", name: "Gaita cromática", category: "wind", range: [48, 86] }, VCSL("Aerophones/Free Aerophones/Harmonica-Hohner-Super64 - Normal")),
  gm("accordion", { id: "accordion", name: "Acordeão", category: "wind", range: [41, 89] }),
  gm("tango_accordion", { id: "tango-accordion", name: "Bandoneón (Tango)", category: "wind", range: [41, 89] }),
  mellotron("mellotron-tron-flute", "Mellotron Flauta (Strawberry)", "TRON FLUTE", "flute", "wind"),
  mellotron("mellotron-mkii-brass", "Mellotron MkII Brass", "MKII BRASS", "brass_section", "wind"),
  mellotron("mellotron-halfspeed-brass", "Mellotron Half-Speed Brass", "HALFSP.BRASS", "brass_section", "wind"),
  mellotron("mellotron-mkii-sax", "Mellotron MkII Sax", "MKII SAX", "tenor_sax", "wind"),
  mellotron("mellotron-trombone-trumpet", "Mellotron Trombone + Trompete", "TROMB+TRMPT", "brass_section", "wind"),
  mellotron("mellotron-chmb-flute", "Chamberlin Flauta", "CHMBLN FLUTE", "flute", "wind"),
  mellotron("mellotron-chmb-clarinet", "Chamberlin Clarinete", "CHM CLARINET", "clarinet", "wind"),
  mellotron("mellotron-chmb-oboe", "Chamberlin Oboé", "CHMBLN OBOE", "oboe", "wind"),
  mellotron("mellotron-chmb-alto-sax", "Chamberlin Sax Alto", "CHMB ALTOSAX", "alto_sax", "wind"),
  mellotron("mellotron-chmb-tenor-sax", "Chamberlin Sax Tenor", "CHMB TNR SAX", "tenor_sax", "wind"),
  mellotron("mellotron-chmb-trombone", "Chamberlin Trombone", "CHMB TRMBONE", "trombone", "wind"),
  mellotron("mellotron-chmb-trumpet", "Chamberlin Trompete", "CHMB TRUMPET", "trumpet", "wind"),

  // ——— Percussão melódica (Mallet) ———
  gm("vibraphone", { id: "vibraphone", name: "Vibrafone", category: "mallet", range: [53, 89], envelope: "decay" }, { kind: "mallet", name: "Vibraphone - Soft Mallets" }),
  gm("vibraphone", { id: "vibraphone-bowed", name: "Vibrafone com arco", category: "mallet", range: [53, 89] }, { kind: "mallet", name: "Vibraphone - Bowed" }),
  gm("marimba", { id: "marimba", name: "Marimba", category: "mallet", range: [45, 96], envelope: "decay" }, VCSL("Idiophones/Struck Idiophones/Marimba")),
  gm("marimba", { id: "balafon", name: "Balafon (baqueta tradicional)", category: "mallet", range: [48, 84], envelope: "decay" }, { kind: "mallet", name: "Balafon - Traditional Mallet" }),
  gm("xylophone", { id: "xylophone", name: "Xilofone", category: "mallet", range: [65, 108], envelope: "decay" }, { kind: "mallet", name: "Xylophone - Medium Mallets" }),
  gm("glockenspiel", { id: "glockenspiel", name: "Glockenspiel", category: "mallet", range: [79, 108], envelope: "decay" }, VCSL("Idiophones/Struck Idiophones/Glockenspiel")),
  gm("kalimba", { id: "kalimba", name: "Kalimba (Quênia)", category: "mallet", range: [60, 88], envelope: "decay" }, VCSL("Idiophones/Plucked Idiophones/Kalimba, Kenya")),
  gm("steel_drums", { id: "steel-drum", name: "Steel drum", category: "mallet", range: [52, 88], envelope: "decay" }),
  gm("tubular_bells", { id: "tubular-bells", name: "Sinos tubulares", category: "mallet", range: [60, 77], envelope: "decay" }, { kind: "mallet", name: "Tubular Bells 1" }),
  gm("music_box", { id: "music-box", name: "Caixinha de música", category: "mallet", range: [60, 108], envelope: "decay" }),
  gm("tinkle_bell", { id: "tinkle-bell", name: "Sino agudo (Tinkle Bell)", category: "mallet", range: [60, 108], envelope: "decay" }),
  gm("agogo", { id: "agogo", name: "Agogô", category: "mallet", range: [48, 84], envelope: "decay" }),
  gm("woodblock", { id: "woodblock", name: "Woodblock", category: "mallet", range: [48, 84], envelope: "decay" }),
  gm("timpani", { id: "timpani", name: "Tímpanos", category: "mallet", range: [36, 65], envelope: "decay" }),
  gm("taiko_drum", { id: "taiko-drum", name: "Taiko", category: "mallet", range: [36, 72], envelope: "decay" }),
  gm("melodic_tom", { id: "melodic-tom", name: "Tom melódico", category: "mallet", range: [36, 72], envelope: "decay" }),
  gm("synth_drum", { id: "synth-drum", name: "Tambor synth (GM)", category: "mallet", range: [36, 84], envelope: "decay" }),
  gm("reverse_cymbal", { id: "reverse-cymbal", name: "Prato reverso", category: "mallet", range: [36, 84], envelope: "decay" }),
  mellotron("mellotron-mkii-vibes", "Mellotron MkII Vibes", "MKII VIBES", "vibraphone", "mallet", "decay"),
  synth("gamelan", { id: "gamelan", name: "Gamelan", category: "mallet", range: [48, 96], envelope: "decay", approximates: "FM metálico" }),

  // ——— Mundo (World & GM SFX) ———
  gm("sitar", { id: "sitar", name: "Sitar", category: "world", range: [48, 84], envelope: "decay", drone: true }),
  gm("koto", { id: "koto", name: "Koto", category: "world", range: [48, 91], envelope: "decay" }),
  gm("shamisen", { id: "shamisen", name: "Shamisen", category: "world", range: [50, 84], envelope: "decay" }),
  gm("shakuhachi", { id: "shakuhachi", name: "Shakuhachi", category: "world", range: [55, 84], polyphony: "mono" }),
  gm("bagpipe", { id: "bagpipe", name: "Gaita de foles", category: "world", range: [55, 81], polyphony: "mono", drone: true }),
  gm("shanai", { id: "shehnai", name: "Shehnai", category: "world", range: [60, 84], polyphony: "mono" }),
  gm("dulcimer", { id: "dulcimer", name: "Dulcimer", category: "world", range: [48, 91], envelope: "decay" }),
  gm("pan_flute", { id: "pan-flute", name: "Flauta de pã", category: "world", range: [60, 96], polyphony: "mono" }),
  gm("seashore", { id: "seashore", name: "Ondas do mar (FX)", category: "world", range: [36, 84] }),
  gm("bird_tweet", { id: "bird-tweet", name: "Canto de pássaro (FX)", category: "world", range: [48, 96], envelope: "decay" }),
  gm("telephone_ring", { id: "telephone-ring", name: "Telefone (FX)", category: "world", range: [48, 84], envelope: "decay" }),
  gm("helicopter", { id: "helicopter", name: "Helicóptero (FX)", category: "world", range: [36, 84] }),
  gm("applause", { id: "applause", name: "Aplausos (FX)", category: "world", range: [36, 84] }),
  gm("gunshot", { id: "gunshot", name: "Disparo (FX)", category: "world", range: [36, 84], envelope: "decay" }),

  // Aproximações (≈): não existem no banco GM.
  gm("acoustic_guitar_nylon", { id: "oud", name: "Oud", category: "world", range: [40, 76], envelope: "decay", approximates: "Violão nylon" }),
  gm("koto", { id: "qanun", name: "Qanun", category: "world", range: [48, 91], envelope: "decay", approximates: "Koto" }),
  gm("dulcimer", { id: "santur", name: "Santur", category: "world", range: [48, 91], envelope: "decay", approximates: "Dulcimer" }),
  gm("dulcimer", { id: "cimbalom", name: "Címbalo", category: "world", range: [40, 91], envelope: "decay", approximates: "Dulcimer" }),
  gm("koto", { id: "guzheng", name: "Guzheng", category: "world", range: [43, 91], envelope: "decay", approximates: "Đàn tranh (cítara vietnamita, prima do guzheng)" }, VCSL("Chordophones/Zithers/Dan Tranh - Normal")),
  gm("fiddle", { id: "erhu", name: "Erhu", category: "world", range: [62, 93], polyphony: "mono", approximates: "Fiddle" }),
  gm("shakuhachi", { id: "ney", name: "Ney", category: "world", range: [55, 84], polyphony: "mono", approximates: "Shakuhachi" }),

  // ——— Bateria (Drums) ———
  { id: "drum-kit-studio", name: "Bateria Studio (Synth)", category: "drums", engine: "synth", source: { preset: "drum-kit" }, range: [35, 81], polyphony: "poly", envelope: "decay", isDrum: true },
  drumMachine("drum-808", "TR-808 (Drum Machine)", "TR-808"),
  drumMachine("drum-lm2", "LinnDrum LM-2", "LM-2"),
  drumMachine("drum-rz1", "Casio RZ-1", "Casio-RZ1"),
  drumMachine("drum-mfb512", "MFB-512", "MFB-512"),
  drumMachine("drum-cr8000", "Roland CR-8000", "Roland CR-8000"),
  drumAbuse("drum-tr909", "Roland TR-909", "roland-tr-909"),
  drumAbuse("drum-tr707", "Roland TR-707", "roland-tr-707"),
  drumAbuse("drum-tr606", "Roland TR-606", "roland-tr-606"),
  drumAbuse("drum-tr727", "Roland TR-727 (Latin)", "roland-tr-727"),
  drumAbuse("drum-cr78", "Roland CR-78", "roland-cr-78"),
  drumAbuse("drum-dmx", "Oberheim DMX", "oberheim-dmx"),
  drumAbuse("drum-dx", "Oberheim DX", "oberheim-dx"),
  drumAbuse("drum-lm1", "Linn LM-1", "linn-lm-1"),
  drumAbuse("drum-linn9000", "Linn 9000", "linn-9000"),
  drumAbuse("drum-drumulator", "E-mu Drumulator", "emu-drumulator"),
  drumAbuse("drum-drumtraks", "Sequential Drumtraks", "sequential-circuits-drumtraks"),
  drumAbuse("drum-studio440", "Sequential Studio 440", "sequential-circuits-studio-440"),
  drumAbuse("drum-sds5", "Simmons SDS-5", "simmons-sds-5"),
  drumAbuse("drum-ddd1", "Korg DDD-1", "korg-ddd-1"),
  drumAbuse("drum-rx5", "Yamaha RX-5", "yamaha-rx-5"),
  drumAbuse("drum-dr110", "Boss DR-110", "boss-dr-110"),
];

const BY_ID = new Map(INSTRUMENTS.map((i) => [i.id, i]));

type DynamicInstrumentLookup = (id: string) => InstrumentDef | undefined;
let dynamicLookup: DynamicInstrumentLookup | null = null;

export function registerDynamicInstrumentLookup(lookup: DynamicInstrumentLookup) {
  dynamicLookup = lookup;
}

const findDef = (id: string): InstrumentDef | undefined => BY_ID.get(id) ?? dynamicLookup?.(id);

export const DRUM_INSTRUMENT_IDS: readonly string[] = INSTRUMENTS.filter((i) => i.isDrum).map((i) => i.id);
export const BASS_INSTRUMENT_IDS: readonly string[] = INSTRUMENTS.filter((i) => i.isBass).map((i) => i.id);

export const getInstrumentDef = (id: string): InstrumentDef => findDef(id) ?? BY_ID.get("piano")!;
export const getInstrument = getInstrumentDef;
export const hasInstrument = (id: string) => BY_ID.has(id) || dynamicLookup?.(id) !== undefined;
export const isDrumInstrument = (id: string): boolean => findDef(id)?.isDrum === true;
export const isBassInstrument = (id: string): boolean => findDef(id)?.isBass === true;
