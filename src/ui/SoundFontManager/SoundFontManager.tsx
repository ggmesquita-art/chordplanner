import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { previewNotes } from "../../audio/engine";
import {
  SF2_QUICK_QUERIES,
  canBrowseOnlineSf2,
  downloadAndInstallArtifact,
  searchMusicalArtifacts,
  type MusicalArtifactItem,
} from "../../audio/sf2Catalog";
import {
  getInstalledSf2Banks,
  initSf2Store,
  installSf2Bank,
  makeSf2InstrumentId,
  removeSf2Bank,
  subscribeSf2Store,
  type Sf2BankMeta,
} from "../../audio/sf2Store";

export type SoundFontManagerProps = {
  onClose: () => void;
  onSelectInstrument?: (instrumentId: string) => void;
  initialTab?: "online" | "installed";
  fetchImpl?: typeof fetch;
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function SoundFontManager({
  onClose,
  onSelectInstrument,
  initialTab = "online",
  fetchImpl,
}: SoundFontManagerProps) {
  const [tab, setTab] = useState<"online" | "installed">(initialTab);
  const [installedBanks, setInstalledBanks] = useState<Sf2BankMeta[]>(() => getInstalledSf2Banks());

  const [query, setQuery] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [results, setResults] = useState<MusicalArtifactItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);

  const [localError, setLocalError] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const mountedRef = useRef(true);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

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
    const unsub = subscribeSf2Store(() => {
      if (mountedRef.current) setInstalledBanks(getInstalledSf2Banks());
    });
    void initSf2Store().then(() => {
      if (mountedRef.current) setInstalledBanks(getInstalledSf2Banks());
    });
    return unsub;
  }, []);

  const runSearch = useCallback(
    async (q: string, onlyFree: boolean) => {
      setSearching(true);
      setOnlineError(null);
      setHasSearched(true);
      try {
        const items = await searchMusicalArtifacts(q, { freeOnly: onlyFree, fetchImpl });
        if (!mountedRef.current) return;
        setResults(items);
      } catch (err: unknown) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : "Erro ao buscar bancos no Musical Artifacts.";
        setOnlineError(
          `${msg} Verifique sua conexão ou importe um arquivo .sf2/.sf3 localmente na aba "Meus Bancos SF2".`,
        );
        setResults([]);
      } finally {
        if (mountedRef.current) setSearching(false);
      }
    },
    [fetchImpl],
  );

  const handleDownload = async (item: MusicalArtifactItem) => {
    setDownloadingId(item.id);
    setDownloadStatus("Iniciando download...");
    setOnlineError(null);
    try {
      await downloadAndInstallArtifact(item, {
        fetchImpl,
        onStatus: (msg) => {
          if (mountedRef.current) setDownloadStatus(msg);
        },
      });
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : "Falha ao baixar e instalar o SoundFont.";
      setOnlineError(
        `${msg} Você também pode baixar o arquivo manualmente e importar na aba "Meus Bancos SF2".`,
      );
    } finally {
      if (mountedRef.current) {
        setDownloadingId(null);
        setDownloadStatus(null);
      }
    }
  };

  const handleLocalImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    setLocalError(null);
    setLocalStatus(null);
    try {
      const buffer = await file.arrayBuffer();
      const name = file.name.replace(/\.(sf2|sf3|dls)$/i, "") || file.name;
      const meta = await installSf2Bank({
        name,
        filename: file.name,
        buffer,
        source: "local",
      });
      if (mountedRef.current) {
        setLocalStatus(`Banco "${meta.name}" importado com ${meta.presets.length} presets.`);
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setLocalError(err instanceof Error ? err.message : "Falha ao importar arquivo SoundFont.");
      }
    } finally {
      if (mountedRef.current) setImporting(false);
    }
  };

  const handleRemoveBank = async (bankId: string) => {
    setRemovingId(bankId);
    setLocalError(null);
    try {
      await removeSf2Bank(bankId);
    } catch (err: unknown) {
      if (mountedRef.current) {
        setLocalError(err instanceof Error ? err.message : "Falha ao remover banco SF2.");
      }
    } finally {
      if (mountedRef.current) setRemovingId(null);
    }
  };

  const onlineSupported = canBrowseOnlineSf2() || Boolean(fetchImpl);

  return createPortal(
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal sf2-modal" role="dialog" aria-modal="true" aria-labelledby="sf2-modal-title">
        <div className="sf2-head">
          <div>
            <h3 id="sf2-modal-title">🎹 Bancos SoundFont2 (SF2 / SF3)</h3>
            <p className="muted small">
              Instale bancos externos do Musical Artifacts ou importe arquivos .sf2/.sf3 do seu computador.
            </p>
          </div>
          <button ref={closeBtnRef} type="button" className="icon-btn" aria-label="Fechar gerenciador SF2" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="sf2-tabs" role="tablist" aria-label="Abas do gerenciador SF2">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "online"}
            className={`sf2-tab ${tab === "online" ? "active" : ""}`}
            onClick={() => setTab("online")}
          >
            Baixar Online (Musical Artifacts)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "installed"}
            className={`sf2-tab ${tab === "installed" ? "active" : ""}`}
            onClick={() => setTab("installed")}
          >
            Meus Bancos SF2 ({installedBanks.length})
          </button>
        </div>

        {tab === "online" && (
          <>
            {!onlineSupported && (
              <div className="sf2-notice">
                A navegação online do Musical Artifacts requer o app Desktop (Electron) ou proxy de desenvolvimento.
                Você pode importar arquivos <code>.sf2</code> / <code>.sf3</code> localmente na aba{" "}
                <strong>Meus Bancos SF2</strong>.
              </div>
            )}

            <form
              className="sf2-search-row"
              onSubmit={(e) => {
                e.preventDefault();
                void runSearch(query, freeOnly);
              }}
            >
              <input
                type="search"
                placeholder="Buscar synths, pianos, baixos, baterias (.sf2)..."
                aria-label="Buscar SoundFonts no Musical Artifacts"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button type="submit" className="btn" disabled={searching}>
                {searching ? "Buscando..." : "Buscar"}
              </button>
            </form>

            <div className="sf2-filter-row">
              <div className="sf2-chips" aria-label="Buscas rápidas">
                {SF2_QUICK_QUERIES.map((q) => (
                  <button
                    key={q.query}
                    type="button"
                    className="sf2-chip"
                    onClick={() => {
                      setQuery(q.query);
                      void runSearch(q.query, freeOnly);
                    }}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={freeOnly}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setFreeOnly(next);
                    if (hasSearched) void runSearch(query, next);
                  }}
                />
                Apenas licenças livres
              </label>
            </div>

            {onlineError && <div className="sf2-error" role="alert">{onlineError}</div>}

            <div className="sf2-list">
              {!hasSearched && !onlineError && (
                <div className="muted small">
                  Digite um termo ou clique em uma categoria rápida para buscar bancos SoundFont2 no Musical Artifacts.
                </div>
              )}
              {hasSearched && !searching && !onlineError && results.length === 0 && (
                <div className="muted small">Nenhum banco SoundFont2 encontrado para esta busca.</div>
              )}
              {results.map((item) => {
                const isInstalled = installedBanks.some((b) => b.artifactId === item.id);
                const isDownloading = downloadingId === item.id;
                return (
                  <div key={item.id} className="sf2-card">
                    <div className="sf2-card-top">
                      <div className="sf2-card-info">
                        <div className="sf2-card-title">{item.name}</div>
                        <div className="sf2-card-meta">
                          {item.author && <span>por {item.author}</span>}
                          <span className="sf2-license">{item.license || "Sem licença"}</span>
                          <span>★ {item.favoriteCount}</span>
                          {item.downloadCount !== undefined && <span>⬇ {item.downloadCount}</span>}
                        </div>
                        {item.tags.length > 0 && (
                          <div className="sf2-tags">
                            {item.tags.slice(0, 4).map((tag) => (
                              <span key={tag} className="sf2-tag">
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="sf2-card-actions">
                        {isInstalled ? (
                          <button type="button" className="btn" disabled>
                            ✓ Instalado
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn"
                            disabled={downloadingId !== null}
                            onClick={() => void handleDownload(item)}
                          >
                            {isDownloading ? downloadStatus || "Baixando..." : "⬇ Baixar e instalar"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === "installed" && (
          <>
            <div className="sf2-filter-row">
              <input
                ref={fileInputRef}
                type="file"
                accept=".sf2,.sf3,.dls"
                style={{ display: "none" }}
                onChange={(e) => void handleLocalImport(e)}
              />
              <button
                type="button"
                className="btn"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
              >
                {importing ? "Importando..." : "📂 Importar .sf2 / .sf3 local"}
              </button>
              <span className="muted small">
                {installedBanks.length} {installedBanks.length === 1 ? "banco instalado" : "bancos instalados"}
              </span>
            </div>

            {localStatus && <div className="sf2-notice">{localStatus}</div>}
            {localError && <div className="sf2-error" role="alert">{localError}</div>}

            <div className="sf2-list">
              {installedBanks.length === 0 ? (
                <div className="muted small">
                  Nenhum banco SF2 instalado ainda. Importe um arquivo local ou baixe na aba online.
                </div>
              ) : (
                installedBanks.map((bank) => (
                  <div key={bank.id} className="sf2-card">
                    <div className="sf2-card-top">
                      <div className="sf2-card-info">
                        <div className="sf2-card-title">{bank.name}</div>
                        <div className="sf2-card-meta">
                          <span>{formatBytes(bank.sizeBytes)}</span>
                          <span>{bank.source === "musical-artifacts" ? "Musical Artifacts" : "Local"}</span>
                          <span>
                            {bank.presets.length} {bank.presets.length === 1 ? "preset" : "presets"}
                          </span>
                          {bank.license && <span className="sf2-license">{bank.license}</span>}
                        </div>
                      </div>
                      <div className="sf2-card-actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={removingId === bank.id}
                          onClick={() => void handleRemoveBank(bank.id)}
                        >
                          {removingId === bank.id ? "Removendo..." : "🗑 Remover"}
                        </button>
                      </div>
                    </div>

                    {bank.presets.length > 0 && (
                      <details className="sf2-presets-details">
                        <summary>Presets ({bank.presets.length})</summary>
                        <div className="sf2-presets-list">
                          {bank.presets.map((preset) => {
                            const id = makeSf2InstrumentId(bank.id, preset.bank, preset.program);
                            return (
                              <div key={id} className="sf2-preset-row">
                                <button
                                  type="button"
                                  className="icon-btn"
                                  aria-label={`Ouvir ${preset.name}`}
                                  onClick={() =>
                                    void previewNotes([preset.isDrum ? 36 : 60], id, {
                                      seconds: 0.8,
                                      track: preset.isDrum ? "drums" : "chords",
                                    })
                                  }
                                >
                                  ▶
                                </button>
                                <span className="sf2-preset-name">{preset.name}</span>
                                <span className="sf2-preset-code">
                                  B{preset.bank}:P{preset.program}
                                  {preset.isDrum ? " · 🥁" : ""}
                                </span>
                                {onSelectInstrument && (
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() => onSelectInstrument(id)}
                                  >
                                    Usar
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </details>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
