import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AI_GENRES,
  AI_MODELS,
  AI_MODEL_LABELS,
  AIServerError,
  DEFAULT_AI_SERVER_URL,
  buildGenerationRequest,
  createMusicAIClient,
  generationResultToBlockPatch,
  getDesktopAIBridge,
  installedModelNames,
  planToChords,
  type AIGenModelName,
  type AIGenerationOptions,
  type AIHealthStatus,
  type DesktopAIServerStatus,
  type GenerationMode,
  type GenerationResult,
  type HarmonicStrictness,
  type TheoreticalPlan,
  type TrackRole,
  type ValidationReport,
} from "../../ai/client";
import { buildOfflineSkillPlan, generateOfflineSkillPatch } from "../../ai/skillFallback";
import { camelotNeighbors, fromCamelotCode, toCamelotCode, type CamelotCode } from "../../core/camelot";
import { isRest } from "../../core/chords";
import { scaleContext } from "../../core/diatonic";
import { blockBeats } from "../../core/song";
import { gridBeats } from "../../core/timeline";
import { keyLabel } from "../../core/view";
import { blockKey, selectBlock, selectEditBassline, selectEditChords, selectEditDrums, selectEditMelody, useStore } from "../../state/store";

type Props = {
  onClose: () => void;
  serverUrl?: string;
  fetchImpl?: typeof fetch;
};

type GenerationScope = "block" | "inpaint";

type TargetRoleId = "chords" | "melody" | "bass" | "drums";

const ROLE_OPTIONS: { id: TargetRoleId; label: string; shortLabel: string }[] = [
  { id: "chords", label: "Harmonia / Acordes", shortLabel: "Harmonia" },
  { id: "melody", label: "Melodia", shortLabel: "Melodia" },
  { id: "bass", label: "Bassline", shortLabel: "Bassline" },
  { id: "drums", label: "Bateria", shortLabel: "Bateria" },
];

const ROLE_SHORT_LABELS: Record<string, string> = {
  chords: "Harmonia",
  melody: "Melodia",
  bass: "Bassline",
  drums: "Bateria",
  pad: "Pad",
};

const ROLE_PRESETS: { id: string; label: string; roles: TargetRoleId[] }[] = [
  { id: "only-chords", label: "Só Harmonia", roles: ["chords"] },
  { id: "only-melody", label: "Só Melodia", roles: ["melody"] },
  { id: "only-bass", label: "Só Bassline", roles: ["bass"] },
  { id: "only-drums", label: "Só Bateria", roles: ["drums"] },
  { id: "all", label: "Todas", roles: ["chords", "melody", "bass", "drums"] },
];

const STRICTNESS_OPTIONS: { id: HarmonicStrictness; label: string; hint: string }[] = [
  { id: "strict", label: "Estrito", hint: "100% diatônico na escala ativa" },
  { id: "balanced", label: "Equilibrado", hint: "Escala ativa + tensões dos acordes" },
  { id: "creative", label: "Criativo", hint: "Permite notas de passagem e cromatismos" },
];

function formatScorePct(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return val <= 1 ? Math.round(val * 100) : Math.round(val);
}

function nextVariationSeed(previousSeed: number): number {
  let candidate = Math.floor(Math.random() * 900000) + 100000;
  if (candidate === previousSeed) candidate += 1;
  return candidate;
}

function resolveGenerationMode(scope: GenerationScope, roles: readonly TrackRole[]): GenerationMode {
  if (scope === "inpaint") return "inpaint";
  if (roles.length === 1) {
    const only = roles[0];
    if (only === "chords") return "harmonize";
    if (only === "melody") return "melody";
    if (only === "bass") return "bass";
    if (only === "drums") return "drums";
  }
  if (
    roles.length === 4 &&
    roles.includes("chords") &&
    roles.includes("melody") &&
    roles.includes("bass") &&
    roles.includes("drums")
  ) {
    return "full";
  }
  return "custom";
}

function sameRoleSet(a: readonly TrackRole[], b: readonly TrackRole[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((r) => setA.has(r));
}

const GENRE_LABELS: Record<string, string> = {
  pop: "Pop",
  jazz: "Jazz",
  rock: "Rock",
  "hip-hop": "Hip-Hop",
  latin: "Latino / Bossa",
  blues: "Blues",
  classical: "Clássico",
  "dance-electronic": "Eletrônica / Dance",
  soundtrack: "Trilha Sonora",
  folk: "Folk / Acústico",
};

function isValidAIModel(name: string): name is AIGenModelName {
  return (AI_MODELS as readonly string[]).includes(name);
}

function pickAutoInstalledModel(h: AIHealthStatus, current: AIGenModelName): AIGenModelName {
  const installedSet = new Set(installedModelNames(h));
  const installedKnown = AI_MODELS.filter((m) => installedSet.has(m));
  if (installedKnown.length === 0) return current;
  if (installedSet.has(current)) return current;
  if (h.default_model && isValidAIModel(h.default_model) && installedSet.has(h.default_model)) {
    return h.default_model;
  }
  if (h.device?.toLowerCase() === "cpu" && installedSet.has("yellow_small")) {
    return "yellow_small";
  }
  return installedKnown[0];
}

export function AIPanel({ onClose, serverUrl = DEFAULT_AI_SERVER_URL, fetchImpl }: Props) {
  const song = useStore((s) => s.song);
  const block = useStore((s) => selectBlock(s));
  const tonic = useStore((s) => s.tonic);
  const scaleId = useStore((s) => s.scaleId);
  const accidentals = useStore((s) => s.accidentals);
  const melodyGrid = useStore((s) => s.melodyGrid);
  const drumsGrid = useStore((s) => s.drumsGrid);
  const basslineGrid = useStore((s) => s.basslineGrid);
  const editChords = useStore((s) => selectEditChords(s));
  const editMelody = useStore((s) => selectEditMelody(s));
  const editDrums = useStore((s) => selectEditDrums(s));
  const editBassline = useStore((s) => selectEditBassline(s));
  const canUndo = useStore((s) => s.past.length > 0);
  const applyAIGeneration = useStore((s) => s.applyAIGeneration);
  const setDrumsVisible = useStore((s) => s.setDrumsVisible);
  const setBasslineVisible = useStore((s) => s.setBasslineVisible);
  const snapBlockMelodyToScale = useStore((s) => s.snapBlockMelodyToScale);
  const snapBlockBasslineToScale = useStore((s) => s.snapBlockBasslineToScale);
  const setKey = useStore((s) => s.setKey);
  const setBlockProps = useStore((s) => s.setBlockProps);
  const undo = useStore((s) => s.undo);

  const effectiveKey = blockKey({ tonic, scaleId }, block);
  const effectiveTonic = effectiveKey?.tonic ?? 0;
  const effectiveScale = effectiveKey?.scaleId ?? scaleId;
  const activeCamelot = toCamelotCode(effectiveTonic, effectiveScale);
  const neighbors = camelotNeighbors(activeCamelot);
  const meter = block?.meter ?? song.meter;
  const blockBars = block ? Math.max(4, Math.ceil(blockBeats(block) / Math.max(1, meter[0])) || 4) : 4;

  const [scope, setScope] = useState<GenerationScope>("block");
  const [selectedRoles, setSelectedRoles] = useState<TargetRoleId[]>(["chords", "melody", "bass", "drums"]);
  const [modelName, setModelName] = useState<AIGenModelName>("expressive_medium");
  const [genre, setGenre] = useState<string>("pop");
  const [stylePrompt, setStylePrompt] = useState<string>("Modern Pop Ballad, emotional, piano driven");
  const [bars, setBars] = useState<number>(blockBars);
  const [density, setDensity] = useState<number>(5);
  const [polyphony, setPolyphony] = useState<number>(4);
  const [noteDuration, setNoteDuration] = useState<number>(0.6);
  const [temperature, setTemperature] = useState<number>(1.0);
  const [useVelocity, setUseVelocity] = useState<boolean>(true);
  const [useMicrotiming, setUseMicrotiming] = useState<boolean>(true);

  const [harmonicStrictness, setHarmonicStrictness] = useState<HarmonicStrictness>("balanced");
  const [autoRepair, setAutoRepair] = useState<boolean>(true);
  const [usePerTrackDensity, setUsePerTrackDensity] = useState<boolean>(false);
  const [perTrackDensity, setPerTrackDensity] = useState<Record<TargetRoleId, number>>({
    chords: 5,
    melody: 5,
    bass: 4,
    drums: 6,
  });
  const [topP, setTopP] = useState<number>(0.92);
  const [numCandidates, setNumCandidates] = useState<number>(1);
  const [useRemix, setUseRemix] = useState<boolean>(false);
  const [remixStrength, setRemixStrength] = useState<number>(0.5);
  const [seedInput, setSeedInput] = useState<string>("");

  const [inpaintStartBar, setInpaintStartBar] = useState<number>(1);
  const [inpaintEndBar, setInpaintEndBar] = useState<number>(Math.min(2, blockBars));

  const [activeServerUrl, setActiveServerUrl] = useState<string>(serverUrl);
  const [health, setHealth] = useState<AIHealthStatus | null>(null);
  const [healthState, setHealthState] = useState<"checking" | "online" | "offline">("checking");
  const [healthError, setHealthError] = useState<string | null>(null);
  const [serverAction, setServerAction] = useState<"starting" | "stopping" | null>(null);
  const [desktopStatus, setDesktopStatus] = useState<DesktopAIServerStatus | null>(null);

  const [hfToken, setHfToken] = useState<string>("");
  const [saveHfToken, setSaveHfToken] = useState<boolean>(false);
  const [downloadAuthRequired, setDownloadAuthRequired] = useState<boolean>(false);

  const [loadingAction, setLoadingAction] = useState<"plan" | "generate" | "download" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [plan, setPlan] = useState<TheoreticalPlan | null>(null);
  const [result, setResult] = useState<GenerationResult | null>(null);
  const [offlineReport, setOfflineReport] = useState<ValidationReport | null>(null);
  const [appliedCount, setAppliedCount] = useState<number>(0);

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const mountedRef = useRef(true);
  const healthSeqRef = useRef(0);
  const skillSeedRef = useRef(1);
  const lastVariationSeedRef = useRef(100);
  const modelManuallyChosenRef = useRef(false);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const applyOnlineHealth = useCallback((h: AIHealthStatus) => {
    setHealth(h);
    setHealthState("online");
    setHealthError(null);
    if (!modelManuallyChosenRef.current) {
      setModelName((current) => pickAutoInstalledModel(h, current));
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      mountedRef.current = false;
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const seq = ++healthSeqRef.current;
    const isCurrent = () => !cancelled && mountedRef.current && healthSeqRef.current === seq;
    const bridge = getDesktopAIBridge();

    const init = async () => {
      let currentUrl = serverUrl;
      if (bridge) {
        try {
          const initialStatus = await bridge.getServerStatus();
          if (!isCurrent()) return;
          setDesktopStatus(initialStatus);
          if (initialStatus.url) {
            currentUrl = initialStatus.url;
            setActiveServerUrl(initialStatus.url);
          }
        } catch {
          // segue tentando health na URL padrão
        }
      }

      const client = createMusicAIClient(currentUrl, fetchImpl);
      try {
        const h = await client.checkHealth();
        if (!isCurrent()) return;
        applyOnlineHealth(h);
      } catch (err: unknown) {
        if (!isCurrent()) return;
        if (bridge) {
          setServerAction("starting");
          setHealthError(null);
          try {
            const startRes = await bridge.startServer();
            if (!isCurrent()) return;
            setDesktopStatus(startRes);
            const targetUrl = startRes.url || currentUrl;
            if (startRes.url) setActiveServerUrl(startRes.url);
            if (startRes.ok) {
              try {
                const h = await createMusicAIClient(targetUrl, fetchImpl).checkHealth();
                if (!isCurrent()) return;
                applyOnlineHealth(h);
              } catch (healthErr: unknown) {
                if (!isCurrent()) return;
                setHealth(null);
                setHealthState("offline");
                setHealthError(
                  healthErr instanceof Error
                    ? healthErr.message
                    : startRes.message || "Servidor IA offline",
                );
              }
            } else {
              setHealth(null);
              setHealthState("offline");
              setHealthError(startRes.message || "Não foi possível iniciar o servidor IA.");
            }
          } catch (startErr: unknown) {
            if (!isCurrent()) return;
            setHealth(null);
            setHealthState("offline");
            setHealthError(
              startErr instanceof Error ? startErr.message : "Falha ao iniciar servidor IA.",
            );
          } finally {
            if (isCurrent()) setServerAction(null);
          }
        } else {
          setHealth(null);
          setHealthState("offline");
          setHealthError(err instanceof Error ? err.message : "Servidor IA offline");
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [serverUrl, fetchImpl, applyOnlineHealth]);

  const refreshHealth = async (urlOverride?: string) => {
    const seq = ++healthSeqRef.current;
    const isCurrent = () => mountedRef.current && healthSeqRef.current === seq;
    setHealthState("checking");
    setHealthError(null);
    const bridge = getDesktopAIBridge();
    let targetUrl = urlOverride ?? activeServerUrl;
    if (bridge && !urlOverride) {
      try {
        const s = await bridge.getServerStatus();
        if (!isCurrent()) return;
        setDesktopStatus(s);
        if (s.url) {
          targetUrl = s.url;
          setActiveServerUrl(s.url);
        }
      } catch {
        // segue com activeServerUrl
      }
    }
    try {
      const h = await createMusicAIClient(targetUrl, fetchImpl).checkHealth();
      if (!isCurrent()) return;
      applyOnlineHealth(h);
    } catch (err) {
      if (!isCurrent()) return;
      setHealth(null);
      setHealthState("offline");
      setHealthError(err instanceof Error ? err.message : "Servidor IA offline");
    }
  };

  const handleStartServer = async () => {
    const bridge = getDesktopAIBridge();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!bridge) {
      await refreshHealth();
      return;
    }
    const seq = ++healthSeqRef.current;
    const isCurrent = () => mountedRef.current && healthSeqRef.current === seq;
    setServerAction("starting");
    setHealthError(null);
    try {
      const res = await bridge.startServer();
      if (!isCurrent()) return;
      setDesktopStatus(res);
      const targetUrl = res.url || activeServerUrl;
      if (res.url) setActiveServerUrl(res.url);
      if (res.ok) {
        const h = await createMusicAIClient(targetUrl, fetchImpl).checkHealth();
        if (!isCurrent()) return;
        applyOnlineHealth(h);
        setStatusMsg(res.message || "Servidor IA iniciado e conectado.");
      } else {
        setHealth(null);
        setHealthState("offline");
        setHealthError(res.message || "Não foi possível iniciar o servidor IA.");
      }
    } catch (err) {
      if (!isCurrent()) return;
      setHealth(null);
      setHealthState("offline");
      setHealthError(err instanceof Error ? err.message : "Falha ao iniciar o servidor IA.");
    } finally {
      if (isCurrent()) setServerAction(null);
    }
  };

  const handleStopServer = async () => {
    const bridge = getDesktopAIBridge();
    if (!bridge) return;
    const seq = ++healthSeqRef.current;
    const isCurrent = () => mountedRef.current && healthSeqRef.current === seq;
    setErrorMsg(null);
    setStatusMsg(null);
    setServerAction("stopping");
    try {
      const res = await bridge.stopServer();
      if (!isCurrent()) return;
      setDesktopStatus(res);
      if (res.running) {
        setStatusMsg(res.message || "Servidor IA externo continua em execução.");
        await refreshHealth();
      } else {
        setHealth(null);
        setHealthState("offline");
        setHealthError(null);
        setStatusMsg(res.message || "Servidor IA parado.");
      }
    } catch (err) {
      if (!isCurrent()) return;
      setErrorMsg(err instanceof Error ? err.message : "Falha ao parar o servidor IA.");
    } finally {
      if (mountedRef.current) setServerAction(null);
    }
  };

  const handleDownloadWeights = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setDownloadAuthRequired(false);
    setLoadingAction("download");
    try {
      const res = await createMusicAIClient(activeServerUrl, fetchImpl).downloadModel({
        model_name: modelName,
        hf_token: hfToken.trim() || null,
        save_token: saveHfToken,
      });
      if (!mountedRef.current) return;
      if (res.success) {
        setHfToken("");
        await refreshHealth();
        if (!mountedRef.current) return;
        setStatusMsg(
          res.message || `Pesos de ${AI_MODEL_LABELS[modelName].name} baixados com sucesso.`,
        );
      } else {
        if (res.auth_required) {
          setDownloadAuthRequired(true);
        }
        setErrorMsg(res.message || "Falha ao baixar os pesos do Hugging Face.");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(
        err instanceof Error ? err.message : "Erro ao baixar pesos do Hugging Face.",
      );
    } finally {
      if (mountedRef.current) setLoadingAction(null);
    }
  };

  const handleSelectCamelot = (code: CamelotCode) => {
    const decoded = fromCamelotCode(code);
    if (block?.key) {
      setBlockProps(block.id, { key: { tonic: decoded.tonic, scaleId: decoded.scaleId } });
    } else {
      setKey(decoded.tonic, decoded.scaleId);
    }
  };

  type GenerateOverrides = {
    scopeOverride?: GenerationScope;
    rolesOverride?: TargetRoleId[];
    inpaintStartOverride?: number;
    inpaintEndOverride?: number;
    seedOverride?: number;
  };

  const toggleRole = (role: TargetRoleId) => {
    setSelectedRoles((prev) => {
      const next = new Set(prev);
      if (next.has(role)) next.delete(role);
      else next.add(role);
      return ROLE_OPTIONS.map((r) => r.id).filter((id) => next.has(id));
    });
  };

  const applyRolePreset = (roles: readonly TargetRoleId[]) => {
    setSelectedRoles([...roles]);
  };

  const parsedUserSeed = (): number | null => {
    const raw = seedInput.trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  };

  const buildSkillOptions = (overrides?: GenerateOverrides): AIGenerationOptions => {
    const effectiveScope = overrides?.scopeOverride ?? scope;
    const effectiveRoles = overrides?.rolesOverride ?? selectedRoles;
    const effectiveMode = resolveGenerationMode(effectiveScope, effectiveRoles);
    const startBar1 = overrides?.inpaintStartOverride ?? inpaintStartBar;
    const endBar1 = overrides?.inpaintEndOverride ?? inpaintEndBar;
    const startBar0 = Math.max(0, startBar1 - 1);
    const endBar0 = Math.max(startBar0 + 1, Math.min(bars, endBar1));
    const seed =
      overrides?.seedOverride !== undefined ? overrides.seedOverride : parsedUserSeed();

    return {
      mode: effectiveMode,
      modelName,
      genre,
      stylePrompt,
      bars,
      density,
      polyphony,
      noteDuration,
      temperature,
      useVelocity,
      useMicrotiming,
      seed,
      targetRoles: [...effectiveRoles],
      includeDrums: effectiveRoles.includes("drums"),
      includeBass: effectiveRoles.includes("bass"),
      harmonicStrictness,
      topP,
      numCandidates,
      autoRepair,
      remixStrength: useRemix ? remixStrength : null,
      perTrackDensity: usePerTrackDensity ? { ...perTrackDensity } : undefined,
      inpaintRange:
        effectiveScope === "inpaint"
          ? {
              startBar: startBar0,
              endBar: endBar0,
              roles: [...effectiveRoles],
            }
          : undefined,
    };
  };

  const blockWithEditTracks = () => {
    if (!block) throw new Error("Nenhum bloco selecionado.");
    return {
      ...block,
      chords: editChords,
      melody: editMelody,
      drums: editDrums,
      bassline: editBassline,
    };
  };

  const buildCurrentRequest = (overrides?: GenerateOverrides) => {
    return buildGenerationRequest({
      block: blockWithEditTracks(),
      song,
      tonic,
      scaleId,
      options: buildSkillOptions(overrides),
    });
  };

  const handleFetchPlan = async () => {
    if (!block) {
      setErrorMsg("Nenhum bloco selecionado.");
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    if (healthState === "offline") {
      const theoreticalPlan = buildOfflineSkillPlan({
        block: blockWithEditTracks(),
        song,
        tonic,
        scaleId,
        options: buildSkillOptions(),
      });
      setPlan(theoreticalPlan);
      setStatusMsg("Plano teórico consultado via Skill music-composition (sem IA).");
      return;
    }

    setLoadingAction("plan");
    try {
      const req = buildCurrentRequest();
      const theoreticalPlan = await createMusicAIClient(activeServerUrl, fetchImpl).createPlan(req);
      if (!mountedRef.current) return;
      setPlan(theoreticalPlan);
      setStatusMsg("Plano teórico consultado via Skill music-composition.");
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof AIServerError && err.status === 0) {
        const theoreticalPlan = buildOfflineSkillPlan({
          block: blockWithEditTracks(),
          song,
          tonic,
          scaleId,
          options: buildSkillOptions(),
        });
        setPlan(theoreticalPlan);
        setHealthState("offline");
        setHealth(null);
        setHealthError(err.message);
        setStatusMsg("Servidor inacessível; plano teórico gerado via Skill music-composition (sem IA).");
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Falha ao consultar plano teórico.");
      }
    } finally {
      if (mountedRef.current) setLoadingAction(null);
    }
  };

  const formatPatchSummary = (patch: {
    chords?: unknown[];
    melody?: unknown[];
    drums?: unknown[];
    bassline?: unknown[];
    bassInstrument?: string;
  }) => {
    const parts: string[] = [];
    if (patch.chords) parts.push(`${patch.chords.length} acorde(s)`);
    if (patch.melody) parts.push(`${patch.melody.length} nota(s) de melodia`);
    if (patch.drums) parts.push(`${patch.drums.length} hit(s) de bateria`);
    if (patch.bassline) parts.push(`${patch.bassline.length} nota(s) de bassline`);
    else if (patch.bassInstrument) parts.push("camada de baixo");
    return parts;
  };

  const handleSkillGenerate = (overrides?: GenerateOverrides) => {
    if (!block) return;
    const effectiveRoles = overrides?.rolesOverride ?? selectedRoles;
    if (effectiveRoles.length === 0) {
      setErrorMsg("Selecione ao menos uma faixa para gerar.");
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setLoadingAction("generate");
    try {
      const opts = buildSkillOptions(overrides);
      const seed = opts.seed ?? skillSeedRef.current++;
      const { plan: skillPlan, patch, validationReport } = generateOfflineSkillPatch({
        block: blockWithEditTracks(),
        song,
        tonic,
        scaleId,
        options: { ...opts, seed },
        melodyGridBeats: gridBeats(melodyGrid, meter),
      });

      setResult(null);
      setOfflineReport(validationReport);
      setPlan(skillPlan);
      applyAIGeneration(patch);
      if (patch.drums?.length) setDrumsVisible(true);
      if (patch.bassline?.length) setBasslineVisible(true);
      setAppliedCount((c) => c + 1);

      const parts = formatPatchSummary(patch);
      setStatusMsg(
        parts.length
          ? `Aplicado ao bloco "${block.name}" via Skill music-composition (sem IA): ${parts.join(", ")}.`
          : "Geração simbólica concluída.",
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro na geração simbólica via Skill.");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleGenerate = async (overrides?: GenerateOverrides) => {
    if (!block) return;
    const effectiveScope = overrides?.scopeOverride ?? scope;
    const effectiveRoles = overrides?.rolesOverride ?? selectedRoles;
    if (effectiveRoles.length === 0) {
      setErrorMsg("Selecione ao menos uma faixa para gerar.");
      return;
    }
    const effectiveMode = resolveGenerationMode(effectiveScope, effectiveRoles);
    const startBar1 = overrides?.inpaintStartOverride ?? inpaintStartBar;
    const endBar1 = overrides?.inpaintEndOverride ?? inpaintEndBar;
    const targetBlockId = block.id;
    const targetBlockName = block.name;
    setErrorMsg(null);
    setStatusMsg(null);
    setLoadingAction("generate");
    try {
      const req = buildCurrentRequest(overrides);
      const client = createMusicAIClient(activeServerUrl, fetchImpl);
      const res = effectiveScope === "inpaint" ? await client.inpaint(req) : await client.generate(req);
      if (!mountedRef.current) return;
      if (!res.success) {
        setErrorMsg(res.message || "Falha na geração MIDI-GPT.");
        setOfflineReport(null);
        setResult(res);
        return;
      }

      setOfflineReport(null);
      setResult(res);
      if (res.theoretical_plan) setPlan(res.theoretical_plan);

      if (selectBlock(useStore.getState())?.id !== targetBlockId) {
        setErrorMsg(`O bloco ativo mudou durante a geração; resultado de "${targetBlockName}" não foi aplicado.`);
        return;
      }

      const ctx = effectiveKey ? scaleContext(effectiveKey.tonic, effectiveKey.scaleId) : null;
      const startBar0 = Math.max(0, startBar1 - 1);
      const endBar0 = Math.max(startBar0 + 1, Math.min(bars, endBar1));
      const patch = generationResultToBlockPatch(res, {
        mode: effectiveMode,
        meter,
        scaleCtx: ctx,
        melodyGrid: gridBeats(melodyGrid, meter),
        drumsGrid: gridBeats(drumsGrid, meter),
        bassGrid: gridBeats(basslineGrid, meter),
        currentBassInstrument: block.bassInstrument,
        currentDrumsInstrument: block.drumsInstrument,
        requestedRoles: [...effectiveRoles],
        targetRoles: [...effectiveRoles],
        includeDrums: effectiveRoles.includes("drums"),
        includeBass: effectiveRoles.includes("bass"),
        inpaintRoles: effectiveScope === "inpaint" ? [...effectiveRoles] : undefined,
        inpaintRange:
          effectiveScope === "inpaint"
            ? {
                startBar: startBar0,
                endBar: endBar0,
                roles: [...effectiveRoles],
              }
            : undefined,
        existingBassline: editBassline,
        existingDrums: editDrums,
        syncKey: tonic === null && !block.key,
      });

      applyAIGeneration(patch);
      if (patch.drums?.length) setDrumsVisible(true);
      if (patch.bassline?.length) setBasslineVisible(true);
      setAppliedCount((c) => c + 1);

      const parts = formatPatchSummary(patch);
      setStatusMsg(
        parts.length
          ? `Aplicado ao bloco "${targetBlockName}": ${parts.join(", ")} (${res.generation_time_sec.toFixed(2)}s).`
          : "Geração concluída.",
      );
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : "Erro ao gerar com MIDI-GPT.");
    } finally {
      if (mountedRef.current) setLoadingAction(null);
    }
  };

  const handleRedoWeakBars = () => {
    const report = result?.validation_report ?? offlineReport;
    if (!report) return;
    const weakBars0 = Array.from(
      new Set([...(report.failed_bars ?? []), ...(report.out_of_scale_bars ?? [])]),
    ).sort((a, b) => a - b);
    if (weakBars0.length === 0) return;

    const minBar1 = Math.max(1, Math.min(bars, weakBars0[0] + 1));
    const maxBar1 = Math.max(minBar1, Math.min(bars, weakBars0[weakBars0.length - 1] + 1));
    const failedTargets = (report.failed_roles ?? []).filter(
      (r): r is TargetRoleId => r === "chords" || r === "melody" || r === "bass" || r === "drums",
    );
    const intersectedTargets =
      selectedRoles.length > 0
        ? failedTargets.filter((r) => selectedRoles.includes(r))
        : failedTargets;
    const rolesToRedo: TargetRoleId[] =
      intersectedTargets.length > 0
        ? intersectedTargets
        : selectedRoles.length > 0
          ? selectedRoles
          : ["melody"];

    setScope("inpaint");
    setInpaintStartBar(minBar1);
    setInpaintEndBar(maxBar1);
    if (selectedRoles.length === 0) setSelectedRoles(rolesToRedo);

    const overrides: GenerateOverrides = {
      scopeOverride: "inpaint",
      rolesOverride: rolesToRedo,
      inpaintStartOverride: minBar1,
      inpaintEndOverride: maxBar1,
    };

    if (healthState === "online" && installedModelNames(health).includes(modelName)) {
      void handleGenerate(overrides);
    } else {
      handleSkillGenerate(overrides);
    }
  };

  const handleNewVariation = () => {
    if (selectedRoles.length === 0) return;
    const currentSeed = parsedUserSeed() ?? lastVariationSeedRef.current;
    const nextSeed = nextVariationSeed(currentSeed);
    lastVariationSeedRef.current = nextSeed;
    if (seedInput.trim() !== "") {
      setSeedInput(String(nextSeed));
    }

    if (healthState === "online" && installedModelNames(health).includes(modelName)) {
      void handleGenerate({ seedOverride: nextSeed });
    } else {
      handleSkillGenerate({ seedOverride: nextSeed });
    }
  };

  const handleSnapToScale = () => {
    if (!block) return;
    const hadMelody = editMelody.length > 0;
    const hadBass = editBassline.length > 0;
    if (!hadMelody && !hadBass) return;
    if (hadMelody) snapBlockMelodyToScale();
    if (hadBass) snapBlockBasslineToScale();
    setStatusMsg("Notas ajustadas à escala ativa (Ctrl+Z para desfazer).");
  };

  const handleApplyPlanChords = () => {
    if (!plan || !block) return;
    const chords = planToChords(plan, meter);
    if (!chords.length) return;
    applyAIGeneration({
      chords,
      ...(tonic === null && !block.key ? { tonic: plan.tonic_pc, scaleId: plan.scale_id } : {}),
    });
    setAppliedCount((c) => c + 1);
    setStatusMsg(`Progressão do plano (${chords.length} acordes) aplicada ao bloco "${block.name}".`);
  };

  const handleUndo = () => {
    if (!canUndo) return;
    undo();
    setStatusMsg("Última alteração de IA desfeita (Ctrl+Z).");
  };

  const bridge = getDesktopAIBridge();
  const installedModels = installedModelNames(health);
  const isSelectedModelInstalled = healthState === "online" && installedModels.includes(modelName);
  const hfRepoUrl =
    health?.hf_repo && /^https?:\/\//.test(health.hf_repo)
      ? health.hf_repo
      : health?.hf_repo
        ? `https://huggingface.co/${health.hf_repo}`
        : "https://huggingface.co/Metacreation/MIDI-GPT";

  const nonRestChordCount = editChords.filter((c) => !isRest(c)).length;
  const barOptions = Array.from(new Set([4, 8, 12, 16, blockBars])).sort((a, b) => a - b);
  const noRolesSelected = selectedRoles.length === 0;
  const activeValidationReport = result?.validation_report ?? offlineReport;
  const activeModelUsed = result?.model_used ?? (offlineReport ? "skill-music-composition" : "");
  const weakBars0 = activeValidationReport
    ? Array.from(
        new Set([
          ...(activeValidationReport.failed_bars ?? []),
          ...(activeValidationReport.out_of_scale_bars ?? []),
        ]),
      ).sort((a, b) => a - b)
    : [];
  const metricEntries = activeValidationReport?.metrics_by_role
    ? Object.entries(activeValidationReport.metrics_by_role)
    : [];
  const canSnapToScale = Boolean(block && (editMelody.length > 0 || editBassline.length > 0));

  return createPortal(
    <div className="modal-backdrop" data-popover-owner="topbar" onClick={onClose}>
      <div
        className="modal ai-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-panel-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ai-head">
          <div>
            <h3 id="ai-panel-title">✨ IA Musical (MIDI-GPT + Music-Composition)</h3>
            <p className="muted small ai-subtitle">
              Bloco ativo: <strong>{block?.name ?? "—"}</strong> ·{" "}
              {tonic === null && !block?.key
                ? "Sem tônica (padrão 8B / C Maior)"
                : keyLabel(effectiveTonic, effectiveScale, accidentals)}{" "}
              · {nonRestChordCount} acorde(s) · {editMelody.length} mel. · {editDrums.length} bat. · {editBassline.length} baixo
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Fechar painel IA"
          >
            ✕
          </button>
        </div>

        <div className="ai-status-bar">
          <div className={`ai-health-pill ${serverAction === "starting" ? "starting" : healthState}`}>
            <span className="ai-health-dot" aria-hidden="true" />
            {serverAction === "starting" && "Iniciando servidor IA..."}
            {serverAction === "stopping" && "Parando servidor IA..."}
            {serverAction === null && healthState === "checking" && "Verificando motor MIDI-GPT..."}
            {serverAction === null &&
              healthState === "online" &&
              `Online · ${health?.device?.toUpperCase() ?? "CPU"} · Skill ${
                health?.skill_loaded ? "carregada" : "padrão"
              }`}
            {serverAction === null &&
              healthState === "offline" &&
              `Servidor IA offline (${activeServerUrl.replace(/^https?:\/\//, "")})`}
          </div>
          <div className="ai-status-actions">
            {(healthState === "offline" || serverAction === "starting") && (
              <button
                type="button"
                className="btn small"
                onClick={() => void handleStartServer()}
                disabled={loadingAction !== null || serverAction !== null}
              >
                {serverAction === "starting" ? "Iniciando..." : "▶ Iniciar servidor"}
              </button>
            )}
            {healthState === "online" && desktopStatus?.managed && (
              <button
                type="button"
                className="btn small"
                onClick={() => void handleStopServer()}
                disabled={loadingAction !== null || serverAction !== null}
              >
                {serverAction === "stopping" ? "Parando..." : "⏹ Parar servidor"}
              </button>
            )}
            <button
              type="button"
              className="btn small"
              onClick={() => void refreshHealth()}
              disabled={loadingAction !== null || serverAction !== null}
            >
              ↻ Atualizar
            </button>
          </div>
        </div>

        {healthState === "offline" && serverAction !== "starting" && (
          <>
            {(desktopStatus?.missingPython || desktopStatus?.missingDeps) ? (
              <div className="ai-alert warn-box small" role="status">
                <strong>Python / dependências do MIDI-GPT não encontrados:</strong>{" "}
                {desktopStatus.message} O <strong>Modo Skill (sem IA)</strong> está disponível abaixo
                para gerar acordes, melodia e planos teóricos sem Python.
              </div>
            ) : (
              healthError && (
                <div className="ai-alert warn-box small" role="status">
                  {healthError}
                  {!bridge && (
                    <>
                      {" "}
                      Inicie localmente com <code className="mono">python -m music_ai_module.server</code> ou
                      use o <strong>Modo Skill (sem IA)</strong> abaixo.
                    </>
                  )}
                  {desktopStatus?.recentLogs && desktopStatus.recentLogs.length > 0 && (
                    <details className="ai-logs-details">
                      <summary>Ver detalhes do log do servidor</summary>
                      <pre className="mono">{desktopStatus.recentLogs.slice(-8).join("\n")}</pre>
                    </details>
                  )}
                </div>
              )
            )}
            <div className="ai-skill-fallback-box small" role="region" aria-label="Modo Skill sem IA">
              <strong>Modo Skill music-composition (sem IA / sem Python):</strong> consulte o plano
              teórico e gere acordes, melodia, baixo ou inpainting no bloco atual com suporte a{" "}
              <kbd>Ctrl+Z</kbd> mesmo sem servidor Python.
            </div>
          </>
        )}

        {healthState === "online" && !isSelectedModelInstalled && (
          <section className="ai-weights-box" aria-label="Download de pesos do Hugging Face">
            <div className="ai-weights-head">
              <strong>
                Pesos do modelo {AI_MODEL_LABELS[modelName].name} não instalados localmente
              </strong>
              <span className="small muted">
                Baixe os checkpoints oficiais de{" "}
                <a href={hfRepoUrl} target="_blank" rel="noopener noreferrer">
                  {hfRepoUrl}
                </a>
                .
              </span>
            </div>
            {downloadAuthRequired && (
              <div className="ai-alert warn-box small" role="status">
                Repositório gated (401/403): acesse{" "}
                <a href={hfRepoUrl} target="_blank" rel="noopener noreferrer">
                  Metacreation/MIDI-GPT
                </a>
                , aceite os termos/licença e informe um Access Token (<code className="mono">read</code>)
                abaixo.
              </div>
            )}
            <div className="ai-weights-form">
              <input
                type="password"
                aria-label="Token Hugging Face"
                placeholder="Token HF opcional (hf_...)"
                value={hfToken}
                onChange={(e) => setHfToken(e.target.value)}
              />
              <label className="check small">
                <input
                  type="checkbox"
                  checked={saveHfToken}
                  onChange={(e) => setSaveHfToken(e.target.checked)}
                />
                Salvar token no Hugging Face
              </label>
              <button
                type="button"
                className="btn primary small"
                onClick={() => void handleDownloadWeights()}
                disabled={loadingAction !== null || serverAction !== null}
              >
                {loadingAction === "download"
                  ? "Baixando pesos..."
                  : "⬇ Baixar pesos do Hugging Face"}
              </button>
            </div>
          </section>
        )}

        <section className="ai-camelot-bar" aria-label="Chave Camelot">
          <div className="ai-camelot-active">
            <span className="ai-camelot-label">Roda Camelot</span>
            <strong className="ai-camelot-badge" data-testid="camelot-badge">
              {activeCamelot}
            </strong>
            <span className="small muted">
              {keyLabel(effectiveTonic, effectiveScale, accidentals)}
            </span>
          </div>
          <div className="ai-camelot-neighbors" aria-label="Vizinhos harmônicos Camelot">
            <button
              type="button"
              className="btn small"
              onClick={() => handleSelectCamelot(neighbors.relative)}
              title="Relativa (mesmo número A/B)"
            >
              Rel {neighbors.relative}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => handleSelectCamelot(neighbors.dominant)}
              title="Dominante (+1 no relógio)"
            >
              +1 {neighbors.dominant}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => handleSelectCamelot(neighbors.subdominant)}
              title="Subdominante (-1 no relógio)"
            >
              −1 {neighbors.subdominant}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => handleSelectCamelot(neighbors.parallel)}
              title="Homônima paralela"
            >
              Par {neighbors.parallel}
            </button>
          </div>
        </section>

        <section className="ai-section ai-target-section" aria-label="O que gerar">
          <div className="ai-target-header">
            <span className="small muted">O que gerar:</span>
            <div className="ai-role-shortcuts" role="group" aria-label="Atalhos de faixas">
              {ROLE_PRESETS.map((preset) => {
                const isActive = sameRoleSet(selectedRoles, preset.roles);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`chip ${isActive ? "active" : ""}`}
                    aria-pressed={isActive}
                    onClick={() => applyRolePreset(preset.roles)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="ai-role-checkboxes" role="group" aria-label="Faixas alvo">
            {ROLE_OPTIONS.map((r) => (
              <label key={r.id} className="check small ai-role-check">
                <input
                  type="checkbox"
                  checked={selectedRoles.includes(r.id)}
                  onChange={() => toggleRole(r.id)}
                />
                {r.label}
              </label>
            ))}
          </div>

          <div className="ai-scope-row">
            <span className="small muted">Escopo:</span>
            <div className="segmented small" role="radiogroup" aria-label="Escopo da geração">
              <button
                type="button"
                role="radio"
                aria-checked={scope === "block"}
                className={scope === "block" ? "on" : ""}
                onClick={() => setScope("block")}
              >
                Bloco inteiro
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={scope === "inpaint"}
                className={scope === "inpaint" ? "on" : ""}
                onClick={() => setScope("inpaint")}
              >
                Compassos específicos (Inpainting)
              </button>
            </div>
          </div>

          {noRolesSelected && (
            <div className="ai-alert warn-box small" role="status">
              Selecione ao menos uma faixa (Harmonia, Melodia, Bassline ou Bateria) para gerar.
            </div>
          )}
        </section>

        {scope === "inpaint" && (
          <section className="ai-inpaint-box" aria-label="Intervalo de inpainting">
            <label className="field small">
              <span>Compasso inicial</span>
              <input
                type="number"
                aria-label="Compasso inicial"
                min={1}
                max={bars}
                value={inpaintStartBar}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(bars, Number(e.target.value) || 1));
                  setInpaintStartBar(v);
                  if (inpaintEndBar < v) setInpaintEndBar(v);
                }}
              />
            </label>
            <label className="field small">
              <span>Compasso final</span>
              <input
                type="number"
                aria-label="Compasso final"
                min={inpaintStartBar}
                max={bars}
                value={inpaintEndBar}
                onChange={(e) =>
                  setInpaintEndBar(
                    Math.max(inpaintStartBar, Math.min(bars, Number(e.target.value) || inpaintStartBar)),
                  )
                }
              />
            </label>
            <span className="small muted">
              Aplicando inpainting nas faixas marcadas acima ({selectedRoles.length}).
            </span>
          </section>
        )}

        <section className="ai-quality-bar" aria-label="Controles de qualidade harmônica">
          <div className="ai-strictness-wrap">
            <span className="small muted">Rigor Harmônico:</span>
            <div className="segmented small" role="group" aria-label="Rigor Harmônico">
              {STRICTNESS_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={harmonicStrictness === opt.id}
                  className={harmonicStrictness === opt.id ? "on" : ""}
                  title={opt.hint}
                  onClick={() => setHarmonicStrictness(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="check small">
            <input
              type="checkbox"
              checked={autoRepair}
              onChange={(e) => setAutoRepair(e.target.checked)}
            />
            Auto-verificar e corrigir com Skill music-composition
          </label>
        </section>

        <section className="ai-controls-grid" aria-label="Parâmetros do MIDI-GPT">
          <label className="field small">
            <span>Modelo</span>
            <select
              aria-label="Modelo"
              value={modelName}
              onChange={(e) => {
                modelManuallyChosenRef.current = true;
                setModelName(e.target.value as AIGenModelName);
                setDownloadAuthRequired(false);
              }}
            >
              {AI_MODELS.map((m) => {
                const installed = installedModels.includes(m);
                return (
                  <option key={m} value={m}>
                    {AI_MODEL_LABELS[m].name}
                    {health ? (installed ? " ✓" : " (não baixado)") : ""}
                  </option>
                );
              })}
            </select>
          </label>

          <label className="field small">
            <span>Gênero</span>
            <select
              aria-label="Gênero"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
            >
              {AI_GENRES.map((g) => (
                <option key={g} value={g}>
                  {GENRE_LABELS[g] ?? g}
                </option>
              ))}
            </select>
          </label>

          <label className="field small">
            <span>Compassos</span>
            <select
              aria-label="Compassos"
              value={bars}
              onChange={(e) => {
                const nextBars = Number(e.target.value) || 4;
                setBars(nextBars);
                setInpaintStartBar((s) => Math.min(s, nextBars));
                setInpaintEndBar((end) => Math.min(end, nextBars));
              }}
            >
              {barOptions.map((n) => (
                <option key={n} value={n}>
                  {n} compassos
                </option>
              ))}
            </select>
          </label>

          <label className="field small ai-span-full">
            <span>Estilo / Prompt</span>
            <input
              type="text"
              aria-label="Estilo / Prompt"
              value={stylePrompt}
              onChange={(e) => setStylePrompt(e.target.value)}
              placeholder="Ex.: Neo-Soul, jazzy Rhodes voicings, warm groove"
            />
          </label>

          <label className="ai-slider small">
            <span className="ai-slider-head">
              <span>Densidade</span>
              <strong className="mono">{density}</strong>
            </span>
            <input
              type="range"
              aria-label="Densidade"
              min={1}
              max={10}
              step={1}
              value={density}
              onChange={(e) => setDensity(Number(e.target.value))}
            />
          </label>

          <label className="ai-slider small">
            <span className="ai-slider-head">
              <span>Polifonia</span>
              <strong className="mono">{polyphony}</strong>
            </span>
            <input
              type="range"
              aria-label="Polifonia"
              min={1}
              max={10}
              step={1}
              value={polyphony}
              onChange={(e) => setPolyphony(Number(e.target.value))}
            />
          </label>

          <label className="ai-slider small">
            <span className="ai-slider-head">
              <span>Duração (Staccato ↔ Legato)</span>
              <strong className="mono">{noteDuration.toFixed(2)}</strong>
            </span>
            <input
              type="range"
              aria-label="Duração relativa"
              min={0.1}
              max={1.0}
              step={0.05}
              value={noteDuration}
              onChange={(e) => setNoteDuration(Number(e.target.value))}
            />
          </label>

          <label className="ai-slider small">
            <span className="ai-slider-head">
              <span>Temperatura</span>
              <strong className="mono">{temperature.toFixed(2)}</strong>
            </span>
            <input
              type="range"
              aria-label="Temperatura"
              min={0.5}
              max={1.5}
              step={0.05}
              value={temperature}
              onChange={(e) => setTemperature(Number(e.target.value))}
            />
          </label>
        </section>

        <div className="ai-toggles">
          <label className="check small">
            <input
              type="checkbox"
              checked={useVelocity}
              onChange={(e) => setUseVelocity(e.target.checked)}
            />
            Velocity Humano
          </label>
          <label className="check small">
            <input
              type="checkbox"
              checked={useMicrotiming}
              onChange={(e) => setUseMicrotiming(e.target.checked)}
            />
            Microtiming Humano
          </label>
          <span className="muted small ai-model-hint">{AI_MODEL_LABELS[modelName].hint}</span>
        </div>

        <details className="ai-advanced">
          <summary className="small">Avançado / Por Pista</summary>
          <div className="ai-advanced-body">
            <div className="ai-per-track-header">
              <label className="check small">
                <input
                  type="checkbox"
                  checked={usePerTrackDensity}
                  onChange={(e) => setUsePerTrackDensity(e.target.checked)}
                />
                Usar densidade por pista
              </label>
            </div>

            <div className="ai-per-track-grid">
              {ROLE_OPTIONS.map((r) => (
                <label key={r.id} className="ai-slider small">
                  <span className="ai-slider-head">
                    <span>Densidade {r.shortLabel}</span>
                    <strong className="mono">{perTrackDensity[r.id]}</strong>
                  </span>
                  <input
                    type="range"
                    aria-label={`Densidade ${r.shortLabel}`}
                    min={1}
                    max={10}
                    step={1}
                    disabled={!usePerTrackDensity}
                    value={perTrackDensity[r.id]}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setPerTrackDensity((prev) => ({ ...prev, [r.id]: val }));
                    }}
                  />
                </label>
              ))}
            </div>

            <div className="ai-advanced-params">
              <label className="ai-slider small">
                <span className="ai-slider-head">
                  <span>Top-P</span>
                  <strong className="mono">{topP.toFixed(2)}</strong>
                </span>
                <input
                  type="range"
                  aria-label="Top-P"
                  min={0.5}
                  max={1.0}
                  step={0.02}
                  value={topP}
                  onChange={(e) => setTopP(Number(e.target.value))}
                />
              </label>

              <label className="field small">
                <span>Candidatos (Best-of-N)</span>
                <select
                  aria-label="Candidatos (Best-of-N)"
                  value={numCandidates}
                  onChange={(e) => setNumCandidates(Number(e.target.value) || 1)}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "candidato" : "candidatos"}
                    </option>
                  ))}
                </select>
              </label>

              <div className="ai-remix-box">
                <label className="check small">
                  <input
                    type="checkbox"
                    checked={useRemix}
                    onChange={(e) => setUseRemix(e.target.checked)}
                  />
                  Força do Remix
                </label>
                <div className="ai-remix-slider">
                  <input
                    type="range"
                    aria-label="Força do Remix"
                    min={0}
                    max={1}
                    step={0.05}
                    disabled={!useRemix}
                    value={remixStrength}
                    onChange={(e) => setRemixStrength(Number(e.target.value))}
                  />
                  <span className="mono small">{useRemix ? remixStrength.toFixed(2) : "Desativado"}</span>
                </div>
              </div>

              <label className="field small">
                <span>Seed opcional</span>
                <input
                  type="number"
                  aria-label="Seed"
                  placeholder="Aleatória"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                />
              </label>
            </div>
          </div>
        </details>

        <div className="ai-actions">
          <button
            type="button"
            className="btn"
            onClick={() => void handleFetchPlan()}
            disabled={loadingAction !== null || serverAction !== null || !block}
          >
            {loadingAction === "plan" ? "Consultando..." : "📐 Consultar Plano Teórico"}
          </button>
          {healthState === "offline" ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => handleSkillGenerate()}
              disabled={loadingAction !== null || serverAction !== null || !block || noRolesSelected}
            >
              {loadingAction === "generate" ? "Gerando..." : "🎼 Gerar via Skill (sem IA)"}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn primary"
                onClick={() => void handleGenerate()}
                disabled={
                  loadingAction !== null ||
                  serverAction !== null ||
                  !block ||
                  noRolesSelected ||
                  healthState !== "online" ||
                  !isSelectedModelInstalled
                }
                title={
                  noRolesSelected
                    ? "Selecione ao menos uma faixa para gerar"
                    : healthState === "online" && !isSelectedModelInstalled
                      ? "Baixe os pesos do modelo no Hugging Face para habilitar o MIDI-GPT"
                      : undefined
                }
              >
                {loadingAction === "generate" ? "Gerando..." : "✨ Gerar com MIDI-GPT"}
              </button>
              {healthState === "online" && !isSelectedModelInstalled && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleSkillGenerate()}
                  disabled={loadingAction !== null || serverAction !== null || !block || noRolesSelected}
                >
                  🎼 Gerar via Skill (sem IA)
                </button>
              )}
            </>
          )}
          {appliedCount > 0 && (
            <button
              type="button"
              className="btn"
              onClick={handleUndo}
              disabled={!canUndo || loadingAction !== null}
              title="Desfazer última aplicação de IA (Ctrl+Z)"
            >
              ↩ Desfazer (Ctrl+Z)
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="ai-alert error-box small" role="alert">
            {errorMsg}
          </div>
        )}
        {statusMsg && !errorMsg && (
          <div className="ai-alert ok-box small" role="status">
            {statusMsg}
          </div>
        )}

        {(plan || activeValidationReport) && (
          <section className="ai-result-card" aria-label="Plano teórico e validação">
            {plan && (
              <div className="ai-plan-block">
                <div className="ai-plan-head">
                  <strong>
                    Plano Teórico ({plan.camelot_key} · {plan.tonic_name} {plan.scale_id})
                  </strong>
                  <span className="muted small">
                    Voice-leading: {plan.voice_leading_style} · Groove: {plan.groove_style}
                  </span>
                </div>
                <div className="ai-chord-chips">
                  {plan.chord_progression_per_bar.map((sym, idx) => (
                    <span key={`${sym}-${idx}`} className="ai-chord-chip mono">
                      <span className="muted">{idx + 1}.</span> {sym}
                    </span>
                  ))}
                </div>
                {plan.theoretical_explanation && (
                  <p className="small muted ai-plan-text">{plan.theoretical_explanation}</p>
                )}
                <div className="ai-plan-footer">
                  <button
                    type="button"
                    className="btn small"
                    onClick={handleApplyPlanChords}
                    disabled={!block || loadingAction !== null}
                  >
                    ✓ Aplicar cifras do plano ao bloco
                  </button>
                </div>
              </div>
            )}

            {activeValidationReport && (
              <div className="ai-validation-card" aria-label="Diagnóstico pós-geração">
                <div className="ai-validation-row small">
                  <span className={activeValidationReport.is_valid ? "ok-text" : "warn"}>
                    {activeValidationReport.is_valid
                      ? "✓ Validação harmônica aprovada"
                      : "⚠ Atenção na validação"}
                  </span>
                  {activeValidationReport.overall_score !== undefined && (
                    <span className="mono">
                      Score: {formatScorePct(activeValidationReport.overall_score)}%
                    </span>
                  )}
                  <span className="mono muted">
                    Escala: {formatScorePct(activeValidationReport.scale_adherence)}%
                  </span>
                  <span className="mono muted">
                    Voice-leading: {formatScorePct(activeValidationReport.voice_leading_score)}%
                  </span>
                  {activeModelUsed && <span className="mono muted">Modelo: {activeModelUsed}</span>}
                  {activeValidationReport.candidates_evaluated !== undefined &&
                    activeValidationReport.candidates_evaluated > 1 && (
                      <span className="mono muted">
                        Best-of-{activeValidationReport.candidates_evaluated}
                      </span>
                    )}
                </div>

                {activeValidationReport.repair_applied && (
                  <div className="ai-repair-badge small">
                    ✓ Auto-reparo aplicado
                    {activeValidationReport.repair_summary
                      ? `: ${activeValidationReport.repair_summary}`
                      : ""}
                  </div>
                )}

                {metricEntries.length > 0 && (
                  <div className="ai-role-metrics" aria-label="Métricas por pista">
                    {metricEntries.map(([role, score]) => (
                      <span key={role} className="ai-role-metric-badge mono">
                        {ROLE_SHORT_LABELS[role] ?? role}: {formatScorePct(score)}%
                      </span>
                    ))}
                  </div>
                )}

                {weakBars0.length > 0 && (
                  <div className="ai-weak-bars small" role="status">
                    <span>
                      Compassos fracos: <strong className="mono">{weakBars0.map((b) => b + 1).join(", ")}</strong>
                    </span>
                  </div>
                )}

                {activeValidationReport.warnings.length > 0 && (
                  <ul className="ai-report-list warn small" aria-label="Avisos da validação">
                    {activeValidationReport.warnings.map((w, idx) => (
                      <li key={`warn-${idx}`}>{w}</li>
                    ))}
                  </ul>
                )}

                {(activeValidationReport.suggestions?.length ?? 0) > 0 && (
                  <ul className="ai-report-list suggestions small" aria-label="Sugestões da skill">
                    {activeValidationReport.suggestions!.map((s, idx) => (
                      <li key={`sug-${idx}`}>{s}</li>
                    ))}
                  </ul>
                )}

                <div className="ai-post-actions">
                  {weakBars0.length > 0 && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={handleRedoWeakBars}
                      disabled={loadingAction !== null || serverAction !== null || !block}
                    >
                      🔧 Refazer compassos fracos
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn small"
                    onClick={handleNewVariation}
                    disabled={loadingAction !== null || serverAction !== null || !block || noRolesSelected}
                  >
                    ✨ Nova variação
                  </button>
                  {canSnapToScale && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={handleSnapToScale}
                      disabled={loadingAction !== null}
                    >
                      ⚠ Ajustar notas à escala
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>,
    document.body,
  );
}
