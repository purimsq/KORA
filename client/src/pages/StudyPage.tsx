import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams, useSearch } from "wouter";
import {
  ArrowLeft,
  Brain,
  ChevronDown,
  Compass,
  Flag,
  Flame,
  Keyboard,
  Layers,
  Menu,
  RotateCcw,
  Search as SearchIcon,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trophy,
  Wrench,
  Clock,
  X,
} from "lucide-react";
import { queryClient } from "@/lib/queryClient";
import { ANATOMY_LANGS, ANATOMY_MODULES, getAnatomyModule, type AnatomyModuleMeta } from "@/anatomy/modules";
import { openModuleStore, type SyncStore } from "@/anatomy/koraProgress";
import { KoraLoader } from "@/components/KoraLoader";
import { AiTutorDrawer } from "@/components/AiTutorDrawer";
import { OnlineStatus } from "@/components/OnlineStatus";
import { TestResultsPanel } from "@/components/TestResultsPanel";
import {
  useBackCloseLayer,
  useSwipeGesture,
  useVisualViewportMetrics,
} from "@/hooks/useMobileViewport";
import { usePreferences } from "@/hooks/usePreferences";
import type { AiModelAction, StudioAiContext, TestResultRecord } from "@shared/schema";
import { startAtlas } from "@/anatomy/engine/atlas.js";
import "@/anatomy/engine/sound.js";
import "@/anatomy/engine/language.js";
import "@/anatomy/kora-studio.css";

declare global {
  interface Window {
    SiteLanguage?: {
      start: (cfg: Record<string, unknown>) => string;
      resetPage?: () => void;
    };
    SiteSound?: {
      on: boolean;
      setOn: (on: boolean) => void;
    };
    __atlas?: unknown;
    __atlasStarted?: boolean;
    __atlasFatal?: boolean;
  }
}

function getLayerButtons(count: number) {
  if (count === 2) {
    return [
      { v: "1", i18n: "layer_1", i18nTitle: "layer_1_title", label: "All" },
      { v: "2", i18n: "layer_2", i18nTitle: "layer_2_title", label: "Deep" },
    ];
  }
  if (count === 3) {
    return [
      { v: "1", i18n: "layer_1", i18nTitle: "layer_1_title", label: "All" },
      { v: "2", i18n: "layer_2", i18nTitle: "layer_2_title", label: "Middle" },
      { v: "3", i18n: "layer_3", i18nTitle: "layer_3_title", label: "Deep" },
    ];
  }
  return [
    { v: "1", i18n: "layer_1", i18nTitle: "layer_1_title", label: "All" },
    { v: "2", i18n: "layer_2", i18nTitle: "layer_2_title", label: "Middle" },
    { v: "3", i18n: "layer_3", i18nTitle: "layer_3_title", label: "Deep" },
    { v: "4", i18n: "layer_4", i18nTitle: "layer_4_title", label: "Deepest" },
  ];
}

function StudyViewport({ mod }: { mod: AnatomyModuleMeta }) {
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const focusKey = useMemo(() => {
    const sp = new URLSearchParams(searchString);
    return sp.get("focus") || "";
  }, [searchString]);

  const [fatalError, setFatalError] = useState<string | null>(null);
  const [loaderPhase, setLoaderPhase] = useState<"spinning" | "forming" | "fading" | "done">("spinning");
  const [aiOpen, setAiOpen] = useState(false);
  const [pendingAiPrompt, setPendingAiPrompt] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<"regions" | "view">("regions");
  const [rightTab, setRightTab] = useState<"study" | "results" | "options">("study");
  const [aiFabExpanded, setAiFabExpanded] = useState(true);
  const [exitingHome, setExitingHome] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileRegionsOpen, setMobileRegionsOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [studioHud, setStudioHud] = useState({
    mode: "study" as "study" | "practice" | "test",
    modeLabel: "Explore",
    regionLabel: "Regions",
    sessionActive: false,
    toolsActiveCount: 0,
    sheetOpen: false,
    viewOpen: false,
    cleanMode: false,
    dialogOpen: false,
  });
  const studioRootRef = useRef<HTMLDivElement>(null);
  const vv = useVisualViewportMetrics(true);
  const studioRevealed = loaderPhase === "done";

  useEffect(() => {
    setAiFabExpanded(true);
    if (!studioRevealed) return;
    const t = window.setTimeout(() => setAiFabExpanded(false), 5000);
    return () => window.clearTimeout(t);
  }, [mod.id, studioRevealed]);

  const promptSwipe = useSwipeGesture({
    direction: "horizontal",
    threshold: 52,
    onSwipeLeft: () => {
      const promptEl = document.getElementById("prompt");
      if (promptEl?.classList.contains("stepping")) {
        document.getElementById("nextBtn")?.click();
      }
    },
    onSwipeRight: () => {
      const promptEl = document.getElementById("prompt");
      if (promptEl?.classList.contains("stepping")) {
        document.getElementById("prevBtn")?.click();
      }
    },
  });
  const viewSheetSwipe = useSwipeGesture({
    direction: "down",
    threshold: 58,
    onDismiss: () => {
      if (window.innerWidth <= 1080) document.getElementById("closeView")?.click();
    },
  });
  const panelSheetSwipe = useSwipeGesture({
    direction: "down",
    threshold: 58,
    onDismiss: () => {
      if (window.innerWidth <= 1080) document.getElementById("closeSheet")?.click();
    },
  });
  const railSwipe = useSwipeGesture({
    direction: "down",
    threshold: 58,
    onDismiss: () => setMobileRegionsOpen(false),
  });
  const drawerSwipe = useSwipeGesture({
    direction: "left",
    threshold: 56,
    onDismiss: () => setMobileMenuOpen(false),
  });
  const { data: prefData } = usePreferences();
  const storesRef = useRef<{ modStore?: SyncStore; sharedStore?: SyncStore }>({});
  const instanceRef = useRef<{
    destroy: () => void;
    focusStructure?: (key: string) => void;
    getAiContext?: () => StudioAiContext;
    captureSnapshot?: () => string | undefined;
  } | null>(null);

  useEffect(() => {
    if (focusKey && instanceRef.current?.focusStructure) {
      instanceRef.current.focusStructure(focusKey);
    }
  }, [focusKey]);

  useEffect(() => {
    let cancelled = false;
    const ac = new AbortController();
    let instance: {
      destroy: () => void;
      focusStructure?: (key: string) => void;
      getAiContext?: () => StudioAiContext;
      captureSnapshot?: () => string | undefined;
    } | null = null;
    setLoaderPhase("spinning");

    if (prefData?.preferences && window.SiteSound) {
      const wantSound = prefData.preferences.soundEnabled !== 0;
      if (window.SiteSound.on !== wantSound) {
        window.SiteSound.setOn(wantSound);
      }
    }

    async function boot() {
      try {
        window.__atlasStarted = false;
        window.__atlasFatal = false;

        if (window.SiteLanguage) {
          window.SiteLanguage.start({
            tool: mod.id,
            langs: ANATOMY_LANGS,
            namesOnly: ["la"],
            boot: {
              en: {
                loading: `Loading ${mod.title}…`,
                start_fail: `${mod.title} couldn’t start ({err}). Please try reloading.`,
                engine_fail: "The 3D engine didn’t load cleanly. Please reload KORA.",
                webgl_fail: "WebGL 3D graphics are unavailable in this environment.",
                model_fail: "The 3D model couldn’t be loaded. Please reload and try again.",
                unknown: "unknown error",
              },
            },
          });
        }

        const baseUrl = new URL(`/anatomy/modules/${mod.slug}/`, window.location.origin).href;
        const [dataMod, alsoMod, extendMod, modStore, sharedStore] = await Promise.all([
          import(/* @vite-ignore */ `${baseUrl}data.js`),
          import(/* @vite-ignore */ `${baseUrl}also.js`),
          mod.slug === "brain"
            ? import(/* @vite-ignore */ `${baseUrl}views.js`)
            : Promise.resolve(null),
          openModuleStore(mod.id),
          openModuleStore("kora-display"),
        ]);

        if (cancelled) return;
        storesRef.current = { modStore, sharedStore };

        const config = mod.buildConfig({
          data: dataMod.default,
          also: alsoMod.default,
          extend: extendMod?.views,
          store: modStore,
          sharedStore,
        });

        instance = await startAtlas({
          ...config,
          signal: ac.signal,
          initialFocus: focusKey || undefined,
          onBeforeReveal: () =>
            new Promise<void>((resolve) => {
              if (cancelled || ac.signal.aborted) return resolve();
              setLoaderPhase("forming");
              const t1 = window.setTimeout(() => {
                if (!cancelled) setLoaderPhase("fading");
              }, 2730);
              const t2 = window.setTimeout(() => {
                if (!cancelled) setLoaderPhase("done");
                resolve();
              }, 3380);
              ac.signal.addEventListener(
                "abort",
                () => {
                  window.clearTimeout(t1);
                  window.clearTimeout(t2);
                  resolve();
                },
                { once: true }
              );
            }),
          onOpenAi: () => {
            setMobileMenuOpen(false);
            setMobileRegionsOpen(false);
            setMobileSearchOpen(false);
            setMobileToolsOpen(false);
            if (document.body.classList.contains("sheet-open")) document.getElementById("closeSheet")?.click();
            if (document.body.classList.contains("view-open")) document.getElementById("closeView")?.click();
            setAiOpen(true);
          },
          onTestComplete: (payload: Record<string, unknown>) => {
            void fetch("/api/tests/results", {
              method: "POST",
              keepalive: true,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            })
              .then(() => queryClient.invalidateQueries({ queryKey: ["/api/tests/results"] }))
              .catch(() => {});
          },
          onExit: () => {
            if (cancelled) return;
            setExitingHome(true);
            const fadeTimer = new Promise<void>((resolve) => {
              const id = window.setTimeout(resolve, 260);
              ac.signal.addEventListener(
                "abort",
                () => {
                  window.clearTimeout(id);
                  resolve();
                },
                { once: true }
              );
            });
            void Promise.all([
              storesRef.current.modStore?.flush(),
              storesRef.current.sharedStore?.flush(),
              fadeTimer,
            ]).finally(() => {
              void queryClient.invalidateQueries({ queryKey: ["/api/progress/summary"] });
              if (!cancelled) setLocation("/");
            });
          },
        });
        instanceRef.current = instance;
        if (cancelled) {
          instance.destroy();
          instance = null;
          instanceRef.current = null;
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to start KORA 3D study session:", err);
          setFatalError(err instanceof Error ? err.message : "Failed to initialize 3D view");
        }
      }
    }

    void boot();

    const handlePageHide = () => {
      void storesRef.current.modStore?.flush();
      void storesRef.current.sharedStore?.flush();
    };
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      cancelled = true;
      ac.abort();
      instanceRef.current = null;
      window.removeEventListener("pagehide", handlePageHide);
      if (instance) {
        instance.destroy();
      } else {
        window.SiteLanguage?.resetPage?.();
      }
      void storesRef.current.modStore?.flush();
      void storesRef.current.sharedStore?.flush();
      void queryClient.invalidateQueries({ queryKey: ["/api/progress/summary"] });
    };
  }, [mod]);

  useEffect(() => {
    const root = studioRootRef.current;
    if (!root) return;

    const readActiveButtonText = (btn: Element | null) => {
      if (!btn) return "";
      const clone = btn.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("em, kbd").forEach((el) => el.remove());
      return clone.textContent?.trim() || "";
    };

    const syncHud = () => {
      const activeModeBtn = root.querySelector<HTMLButtonElement>('#modeSeg button[aria-pressed="true"]');
      const modeVal = (activeModeBtn?.dataset.v as "study" | "practice" | "test") || "study";
      const modeLabel = activeModeBtn?.textContent?.trim() || "Explore";
      const pressedRegion = root.querySelector('#rail button[aria-pressed="true"]');
      const regionLabel = readActiveButtonText(pressedRegion) || "Regions";
      const endBtn = root.querySelector<HTMLElement>("#endPanelBtn");
      const xrayOn = root.querySelector("#xrayBtn")?.getAttribute("aria-pressed") === "true";
      const peelOn = root.querySelector("#peelBtn")?.getAttribute("aria-pressed") === "true";
      const bonesEl = root.querySelector("#bonesBtn");
      const bonesHidden = bonesEl ? bonesEl.getAttribute("aria-pressed") === "false" : false;
      const unhideEl = root.querySelector<HTMLElement>("#unhideBtn");
      const hasHidden = Boolean(unhideEl && !unhideEl.hidden);
      const toolsActiveCount =
        (xrayOn ? 1 : 0) + (peelOn ? 1 : 0) + (bonesHidden ? 1 : 0) + (hasHidden ? 1 : 0);
      const dialogOpen = ["prefs", "keys", "start", "ready", "confirm"].some((id) => {
        const el = document.getElementById(id);
        return Boolean(el && !el.hidden);
      });

      setStudioHud({
        mode: modeVal,
        modeLabel,
        regionLabel,
        sessionActive: Boolean(endBtn && !endBtn.hidden),
        toolsActiveCount,
        sheetOpen: document.body.classList.contains("sheet-open"),
        viewOpen: document.body.classList.contains("view-open"),
        cleanMode: document.body.classList.contains("clean"),
        dialogOpen,
      });
    };

    syncHud();
    const mo = new MutationObserver(() => syncHud());
    mo.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-pressed", "hidden", "class"],
    });
    const bodyMo = new MutationObserver(() => syncHud());
    bodyMo.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => {
      mo.disconnect();
      bodyMo.disconnect();
    };
  }, [mod.id]);

  // Hardware back button / mobile swipe-back support across every studio sheet, drawer, dialog & clean view
  useBackCloseLayer(
    studioHud.cleanMode,
    () => document.getElementById("cleanExit")?.click(),
    "kora-clean-view"
  );
  useBackCloseLayer(
    studioHud.sheetOpen,
    () => document.getElementById("closeSheet")?.click(),
    "kora-study-sheet"
  );
  useBackCloseLayer(
    studioHud.viewOpen,
    () => document.getElementById("closeView")?.click(),
    "kora-camera-sheet"
  );
  useBackCloseLayer(
    studioHud.dialogOpen,
    () => {
      const pair: Array<[string, string]> = [
        ["confirm", "confirmNo"],
        ["ready", "readyClose"],
        ["prefs", "prefsClose"],
        ["keys", "keysClose"],
        ["start", "startClose"],
      ];
      for (const [dlgId, closeId] of pair) {
        const el = document.getElementById(dlgId);
        if (el && !el.hidden) {
          document.getElementById(closeId)?.click();
          return;
        }
      }
    },
    "kora-studio-dialog"
  );
  useBackCloseLayer(mobileToolsOpen, () => setMobileToolsOpen(false), "kora-tools-popover");
  useBackCloseLayer(mobileRegionsOpen, () => setMobileRegionsOpen(false), "kora-regions-popover");
  useBackCloseLayer(mobileSearchOpen, () => setMobileSearchOpen(false), "kora-search-popover");
  useBackCloseLayer(mobileMenuOpen, () => setMobileMenuOpen(false), "kora-nav-drawer");

  useEffect(() => {
    const closeAllCompactPopovers = () => {
      setMobileMenuOpen(false);
      setMobileRegionsOpen(false);
      setMobileSearchOpen(false);
      setMobileToolsOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth > 1080) closeAllCompactPopovers();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (mobileMenuOpen || mobileRegionsOpen || mobileSearchOpen || mobileToolsOpen)) {
        closeAllCompactPopovers();
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileMenuOpen, mobileRegionsOpen, mobileSearchOpen, mobileToolsOpen]);

  const closeCompactPopovers = () => {
    setMobileMenuOpen(false);
    setMobileRegionsOpen(false);
    setMobileSearchOpen(false);
    setMobileToolsOpen(false);
  };

  useEffect(() => {
    if (!aiOpen) return;
    setMobileMenuOpen(false);
    setMobileRegionsOpen(false);
    setMobileSearchOpen(false);
    setMobileToolsOpen(false);
    if (document.body.classList.contains("sheet-open")) document.getElementById("closeSheet")?.click();
    if (document.body.classList.contains("view-open")) document.getElementById("closeView")?.click();
  }, [aiOpen]);

  const openPanelTabOnCompact = (tab: "study" | "results" | "options") => {
    setRightTab(tab);
    closeCompactPopovers();
    if (document.body.classList.contains("view-open")) {
      document.getElementById("closeView")?.click();
    }
    if (!document.body.classList.contains("sheet-open")) {
      document.getElementById("settingsBtn")?.click();
    }
  };

  const hasCompactScrim =
    mobileMenuOpen || mobileRegionsOpen || mobileSearchOpen || mobileToolsOpen;

  return (
    <div
      ref={studioRootRef}
      style={
        {
          "--vv-top": `${vv.offsetTop}px`,
          "--vv-h": `${vv.height}px`,
        } as React.CSSProperties
      }
      className={`kora-studio ${loaderPhase === "spinning" || loaderPhase === "forming" ? "is-entering" : ""} ${
        exitingHome ? "is-exiting" : ""
      } ${hasCompactScrim ? "kora-mob-scrim-on" : ""} ${vv.keyboardOpen ? "kora-kbd-open" : ""} ${aiOpen ? "kora-ai-open" : ""}`}
      data-module={mod.slug}
    >
      <div
        id="stage"
        onPointerDown={() => {
          if (hasCompactScrim) closeCompactPopovers();
        }}
      >
        <canvas
          id="c"
          tabIndex={0}
          aria-label={`Interactive 3D ${mod.title}. Drag to rotate, scroll or pinch to zoom, click a structure to select it.`}
          data-i18n-aria="canvas_aria"
        />
      </div>

      <svg id="leader" aria-hidden="true">
        <line id="leaderLine" x1="0" y1="0" x2="0" y2="0" />
        <circle id="leaderDot" r="3.5" cx="0" cy="0" />
      </svg>
      <div className="callout" id="callout" hidden />

      <div className="ui">
        {/* Top-Left Brand + Home Control (Desktop) / Compact Google App Bar (Mobile & Tablet) */}
        <div className="brand">
          <div className="kora-top-nav-pills">
            <button
              type="button"
              className="compact-only kora-mob-icon-btn"
              aria-label="Open menu"
              aria-expanded={mobileMenuOpen}
              onClick={() => {
                setMobileRegionsOpen(false);
                setMobileSearchOpen(false);
                setMobileToolsOpen(false);
                if (document.body.classList.contains("sheet-open")) document.getElementById("closeSheet")?.click();
                if (document.body.classList.contains("view-open")) document.getElementById("closeView")?.click();
                setMobileMenuOpen((v) => !v);
              }}
            >
              <Menu className="w-4 h-4" />
            </button>
            <a
              id="homeLink"
              href="/"
              className="kora-back-btn"
              aria-label="Back to Home"
              data-i18n-aria="home_aria"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-muted-foreground" />
              <span className="w-6 h-6 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                <Brain className="w-3.5 h-3.5" />
              </span>
              <span className="kora-home-label">Home</span>
            </a>
            <OnlineStatus compact showWhenOnline={false} />
          </div>

          <div className="kora-module-title">
            <div className="mark" id="toolName">
              {mod.title}
            </div>
            <div className="sub wide-only" data-i18n="sub">
              {mod.focus}
            </div>
          </div>

          <div className="compact-only kora-mob-actions">
            <button
              type="button"
              className={`kora-mob-pill ${mobileRegionsOpen ? "is-active" : ""}`}
              aria-expanded={mobileRegionsOpen}
              onClick={() => {
                setMobileMenuOpen(false);
                setMobileSearchOpen(false);
                setMobileToolsOpen(false);
                if (document.body.classList.contains("sheet-open")) document.getElementById("closeSheet")?.click();
                if (document.body.classList.contains("view-open")) document.getElementById("closeView")?.click();
                setMobileRegionsOpen((v) => !v);
              }}
              title="Filter body region"
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[92px] sm:max-w-[140px]">{studioHud.regionLabel}</span>
              <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${mobileRegionsOpen ? "rotate-180" : ""}`} />
            </button>

            <button
              type="button"
              className={`kora-mob-icon-btn ${mobileSearchOpen ? "is-active" : ""}`}
              aria-label="Search structures"
              aria-expanded={mobileSearchOpen}
              onClick={() => {
                const next = !mobileSearchOpen;
                setMobileMenuOpen(false);
                setMobileRegionsOpen(false);
                setMobileToolsOpen(false);
                if (document.body.classList.contains("sheet-open")) document.getElementById("closeSheet")?.click();
                if (document.body.classList.contains("view-open")) document.getElementById("closeView")?.click();
                setMobileSearchOpen(next);
                if (next) {
                  window.setTimeout(() => document.getElementById("search")?.focus(), 40);
                }
              }}
            >
              <SearchIcon className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Top-Center Google Material Prompt HUD with Inline Accuracy, Time & Flame Streak */}
        <div
          className="prompt"
          id="prompt"
          aria-live="polite"
          onTouchStart={promptSwipe.onTouchStart}
          onTouchEnd={promptSwipe.onTouchEnd}
        >
          <button className="flank prev" id="prevBtn" type="button" aria-label="Previous" data-i18n-aria="prev">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <button className="flank next" id="nextBtn" type="button" aria-label="Next" data-i18n-aria="next">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>

          <div className="prompt-head">
            <div className="eyebrow" id="pEyebrow" data-i18n="loading_eyebrow">
              Loading
            </div>

            <div className="stats" id="stats" data-lit="false">
              <span className="stat-item" title="Accuracy">
                <Target className="kora-stat-ico" aria-hidden="true" />
                <b id="sAcc">–</b>
              </span>
              <span className="stat-sep" aria-hidden="true" />
              <span className="stat-item" title="Elapsed time">
                <Clock className="kora-stat-ico" aria-hidden="true" />
                <b id="sTime">0:00</b>
              </span>
              <span className="stat-sep" aria-hidden="true" />
              <span className="stat-item kora-streak" title="Current streak">
                <Flame className="kora-flame" aria-hidden="true" />
                <b id="sStreak">0</b>
              </span>
            </div>
          </div>

          <div className="pname" id="pName" data-i18n="loading_name">
            {mod.shortTitle}
          </div>
          <div className="phint" id="pHint" hidden />

          <form className="answer" id="answer" hidden>
            <div className="answer-line" id="answerLine">
              <div className="slots" id="answerSlots" aria-hidden="true" />
              <input
                id="answerBox"
                type="text"
                aria-label="Your answer"
                data-i18n-aria="answer_aria"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                onFocus={(e) => {
                  const el = e.currentTarget;
                  window.setTimeout(() => {
                    el.closest("#prompt")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                  }, 150);
                }}
              />
            </div>
            <div className="answer-gloss" id="answerGloss" hidden />
            <button className="btn answer-help" id="answerHelp" type="button" data-i18n="clue">
              Clue
            </button>
          </form>

          <div className="ptip" id="pTip" hidden />
          <div className="pfoot">
            <div className="pbar" id="pBarWrap">
              <i id="pBar" />
            </div>
            <div className="pmeta" id="pMeta">
              &nbsp;
            </div>
          </div>

          <span className="pill" id="rBest" data-i18n="result_best" hidden>
            New best
          </span>

          <div className="review" id="review" hidden>
            <div className="res-hero">
              <div className="res-score-wrap">
                <div className="res-score">
                  <b id="rScore">0</b>
                  <span id="rTotal">/ 0</span>
                </div>
                <span className="res-pct-pill" id="rAccHero">0%</span>
              </div>
              <p className="res-verdict" id="rVerdict" />
            </div>

            <div className="res-tiles">
              <div>
                <span data-i18n="stat_acc">Accuracy</span>
                <b id="rAcc">0%</b>
              </div>
              <div>
                <span data-i18n="stat_time">Time</span>
                <b id="rTime">0:00</b>
              </div>
              <div>
                <span data-i18n="stat_streak">Best streak</span>
                <b id="rStreak">0</b>
              </div>
            </div>

            <div className="res-breakdown">
              <div className="res-bar-track" aria-hidden="true">
                <i className="ok" id="rBarOk" />
              </div>
              <div className="res-foot">
                <span className="key ok">
                  <i />
                  <b id="rOk">0</b> <span id="rOkLabel">correct</span>
                </span>
                <span className="key bad">
                  <i />
                  <b id="rBad">0</b> <span id="rBadLabel">missed</span>
                </span>
                <span className="rhint" data-i18n="review_hint">
                  Click any highlighted structure to inspect.
                </span>
              </div>
            </div>

            <div className="res-actions">
              <button className="btn primary" id="rAgain" type="button">
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span data-i18n="go_again">Go again</span>
              </button>
              <button className="btn" id="rPractice" type="button" data-i18n="practise_misses">
                Practise misses
              </button>
              <button className="btn" id="rExplore" type="button">
                <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Explore</span>
              </button>
            </div>
          </div>
        </div>

        {/* Left Drawer: Persistent Google Search Bar + Regions / Camera Tabs */}
        <div className="leftcol">
          <div className={`kora-search-box ${mobileSearchOpen ? "is-mob-open" : ""}`} id="searchBox">
            <div className="kora-search-wrap">
              <SearchIcon className="kora-search-icon" aria-hidden="true" />
              <input
                id="search"
                type="search"
                placeholder="Search structures..."
                data-i18n-ph="search_ph"
                autoComplete="off"
              />
              <button
                type="button"
                className="compact-only kora-search-close"
                aria-label="Close search"
                onClick={() => setMobileSearchOpen(false)}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul
              className="results-list"
              id="searchList"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("button")) {
                  setMobileSearchOpen(false);
                }
              }}
            />
          </div>

          <div className="sheet-tabs wide-only" role="tablist" aria-label="Left workspace views">
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === "regions"}
              onClick={() => setLeftTab("regions")}
            >
              Regions
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === "view"}
              onClick={() => setLeftTab("view")}
            >
              Camera
            </button>
          </div>

          <nav
            className={`rail ${leftTab !== "regions" ? "kora-tab-hidden" : ""} ${mobileRegionsOpen ? "is-mob-open" : ""}`}
            id="rail"
            aria-label="Body regions"
            data-i18n-aria="rail_aria"
            onTouchStart={railSwipe.onTouchStart}
            onTouchEnd={railSwipe.onTouchEnd}
            onClick={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest("button") && !target.closest(".rtog")) {
                setMobileRegionsOpen(false);
              }
            }}
          />

          <section
            className={`viewcard ${leftTab !== "view" ? "kora-tab-hidden" : ""}`}
            id="viewCard"
            aria-label="View"
            data-i18n-aria="view"
            onTouchStart={viewSheetSwipe.onTouchStart}
            onTouchEnd={viewSheetSwipe.onTouchEnd}
          >
            <div className="kora-sheet-handle compact-only" aria-hidden="true" />
            <div className="vc-head">
              <h3 data-i18n="view">Camera</h3>
              <button className="btn close-sheet" id="closeView" type="button" data-i18n="done">
                Done
              </button>
            </div>

            <div className="vc-sec">
              <h4 data-i18n="zoom_to">Zoom to</h4>
              <div className="zp-grid" id="zoomGrid" />
            </div>

            {mod.hasLayers && (
              <div className="vc-sec">
                <h4 data-i18n="layers">Layers</h4>
                <div className="seg" id="layerSeg">
                  {getLayerButtons(mod.layerCount || 3).map((b) => (
                    <button
                      key={b.v}
                      type="button"
                      data-v={b.v}
                      data-i18n={b.i18n}
                      data-i18n-title={b.i18nTitle}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {mod.hasBodyToggle && (
              <div className="vc-sec">
                <h4 data-i18n="body">Body</h4>
                <div className="seg" id="sexSeg">
                  <button type="button" data-v="M" data-i18n="body_m" data-i18n-title="body_m_title">
                    Male
                  </button>
                  <button type="button" data-v="F" data-i18n="body_f" data-i18n-title="body_f_title">
                    Female
                  </button>
                </div>
              </div>
            )}

            <div className="vc-sec">
              <h4 data-i18n="side">Side</h4>
              <div className="seg" id="viewSideSeg">
                <button type="button" data-v="both" data-i18n="both">
                  Both
                </button>
                <button type="button" data-v="left" data-i18n="left" data-i18n-title="left_title">
                  Left
                </button>
                <button type="button" data-v="right" data-i18n="right" data-i18n-title="right_title">
                  Right
                </button>
              </div>
            </div>

            {mod.hasLookFrom && (
              <div className="vc-sec">
                <h4 data-i18n="look_from">Look from</h4>
                <div className="views">
                  <button className="btn" type="button" data-view="top" data-i18n="look_top">
                    Top
                  </button>
                  <button className="btn" type="button" data-view="below" data-i18n="look_below">
                    Below
                  </button>
                </div>
              </div>
            )}

            <p className="hint narrow-only" data-i18n="view_hint_narrow">
              Zoom only moves the camera; the quiz continues. X-ray lets you tap structures underneath. Peel hides what you tap.
            </p>
          </section>
        </div>

        {/* Right Panel: Study Controls + Options Tabs + Always-Visible Display/Shortcuts Footer */}
        <aside
          className="panel"
          id="panel"
          aria-label="Settings"
          data-i18n-aria="panel_aria"
          onTouchStart={panelSheetSwipe.onTouchStart}
          onTouchEnd={panelSheetSwipe.onTouchEnd}
        >
          <div className="kora-sheet-handle compact-only" aria-hidden="true" />
          <div className="kora-sheet-head compact-only">
            <span className="kora-sheet-title">{studioHud.modeLabel}</span>
            <button className="btn close-sheet" id="closeSheet" type="button" data-i18n="done">
              Done
            </button>
          </div>

          <div className="sheet-tabs kora-tabs-3" role="tablist" aria-label="Study, results, and options">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "study"}
              onClick={() => setRightTab("study")}
            >
              Study
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "results"}
              onClick={() => setRightTab("results")}
            >
              Results
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "options"}
              onClick={() => setRightTab("options")}
            >
              Options
            </button>
          </div>

          <div className={`panel-pane ${rightTab !== "study" ? "kora-tab-hidden" : ""}`}>
            <section className="kora-mode-sec">
              <div className="sec-h">
                <h3 data-i18n="mode">Mode</h3>
                <button className="help" type="button" data-help="mode" aria-label="What this does" data-i18n-aria="help_aria">
                  i
                </button>
              </div>
              <div className="seg kora-mode-seg" id="modeSeg">
                <button type="button" data-v="study" data-i18n="mode_study">
                  Explore
                </button>
                <button type="button" data-v="practice" data-i18n="mode_practice">
                  Learn
                </button>
                <button type="button" data-v="test" data-i18n="mode_test">
                  Test
                </button>
              </div>
            </section>

            <section className="kora-setting-row" id="quizBox">
              <div className="sec-h">
                <h3 data-i18n="quiz">Questions</h3>
                <button className="help" type="button" data-help="quiz" aria-label="What this does" data-i18n-aria="help_aria">
                  i
                </button>
              </div>
              <div className="seg kora-compact-seg" id="quizSeg">
                <button type="button" data-v="find" data-i18n="quiz_find">
                  Find it
                </button>
                <button type="button" data-v="name" data-i18n="quiz_name">
                  Name it
                </button>
              </div>
            </section>

            <section className="kora-setting-row">
              <div className="sec-h">
                <h3 data-i18n="bones">Structures</h3>
                <button className="help" type="button" data-help="set" aria-label="What this does" data-i18n-aria="help_aria">
                  i
                </button>
              </div>
              <div className="seg kora-compact-seg" id="setSeg">
                <button type="button" data-v="names" data-i18n="set_names">
                  Core
                </button>
                <button type="button" data-v="all" data-i18n="set_all">
                  All
                </button>
              </div>
            </section>

            <section id="showBox">
              <div className="sec-h">
                <h3 data-i18n="show_title">Under the name</h3>
                <button className="help" type="button" data-help="show" aria-label="What this does" data-i18n-aria="help_aria">
                  i
                </button>
              </div>
              <div className="seg multi kora-filter-chips" id="showChips">
                <button type="button" data-v="words" data-i18n="words_title">
                  Meanings
                </button>
                <button type="button" data-v="hints" data-i18n="hints">
                  Hints
                </button>
                <button type="button" data-v="notes" data-i18n="notes_title">
                  Notes
                </button>
              </div>
            </section>

            <section className="panel-summary">
              <div className="summary-metrics">
                <div className="best" id="best" />
                <div className="know" id="know" />
              </div>
              <div className="row kora-summary-actions">
                <button className="btn primary flex-1 kora-restart-btn" id="restartBtn" type="button">
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span data-i18n="restart">Restart</span>
                </button>
                <button className="btn danger kora-end-panel-btn" id="endPanelBtn" type="button" hidden>
                  <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>End test</span>
                </button>
              </div>
            </section>
          </div>

          <div className={`panel-pane ${rightTab !== "results" ? "kora-tab-hidden" : ""}`}>
            <TestResultsPanel
              moduleId={mod.id}
              onFocusStructure={(targetSlug, targetKey) => {
                if (window.innerWidth <= 1080) {
                  document.getElementById("closeSheet")?.click();
                }
                if (targetSlug === mod.slug) {
                  instanceRef.current?.focusStructure?.(targetKey);
                } else {
                  setLocation(`/study/${targetSlug}?focus=${encodeURIComponent(targetKey)}`);
                }
              }}
              onAskKoraReview={(test: TestResultRecord) => {
                if (window.innerWidth <= 1080) {
                  document.getElementById("closeSheet")?.click();
                }
                const missed = test.details
                  .filter((d) => d.status === "incorrect" || d.status === "partial")
                  .slice(0, 6)
                  .map((d) => `${d.question} (my answer: "${d.userAnswer}", expected: "${d.correctAnswer}")`)
                  .join("; ");
                const prompt = missed
                  ? `Review my test "${test.title}" (${test.score}/${test.total}, ${test.percentage}%) and walk me through the ones I missed: ${missed}`
                  : `Review my test "${test.title}" (${test.score}/${test.total}, ${test.percentage}%) and suggest what high-yield topics or harder drill I should do next.`;
                setPendingAiPrompt(prompt);
                setAiOpen(true);
              }}
            />
          </div>

          <div className={`panel-pane ${rightTab !== "options" ? "kora-tab-hidden" : ""}`}>
            <section id="langBox">
              <div className="sec-h">
                <h3>
                  <label htmlFor="langSel" data-i18n="lang_title">
                    Language
                  </label>
                </h3>
              </div>
              <span className="lang-pick">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M3 12h18M12 3c2.6 2.7 2.6 15.3 0 18M12 3c-2.6 2.7-2.6 15.3 0 18" />
                </svg>
                <select id="langSel" />
              </span>
              <p className="hint" id="langNote" style={{ marginTop: 7 }} hidden />
            </section>

            <p className="credit" id="credit" data-i18n-html="credit">
              3D models: <a data-i18n-link="za" href="https://github.com/Z-Anatomy/The-blend" target="_blank" rel="noopener">Z-Anatomy</a>, based on{" "}
              <a data-i18n-link="bp" href="https://dbarchive.biosciencedbc.jp/en/bodyparts3d/desc.html" target="_blank" rel="noopener">BodyParts3D</a> © DBCLS,{" "}
              <a data-i18n-link="cc" href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>
              {mod.slug === "organs" && (
                <>
                  ; <a data-i18n-link="hra" href="https://humanatlas.io/3d-reference-library" target="_blank" rel="noopener">HuBMAP</a>,{" "}
                  <a data-i18n-link="ccby" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>
                </>
              )}
              .
            </p>
          </div>

          <div className="panel-foot">
            <button className="foot-btn" id="prefsBtn" type="button">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span data-i18n="prefs">Preferences</span>
            </button>
            <button className="foot-btn wide-only" id="keysBtn" type="button">
              <Keyboard className="w-3.5 h-3.5" />
              <span data-i18n="keys_title">Keys</span>
            </button>
          </div>
        </aside>

        {/* Bottom Floating Google Pill Dock + Always-Visible Live Voice Banner */}
        <div className="dock">
          <p className="voice-heard" id="voiceHeard" aria-live="polite" hidden />
          <div className="dock-row">
            <button className="btn dock-accent" id="skipBtn" type="button">
              Show me
            </button>
            {studioHud.sessionActive && (
              <button
                type="button"
                className="compact-only btn danger kora-mob-end-btn"
                onClick={() => document.getElementById("endPanelBtn")?.click()}
                title="End test & view report"
              >
                <Flag className="w-3 h-3" aria-hidden="true" />
                <span>End</span>
              </button>
            )}
            <span className="dock-sep" aria-hidden="true" />
            <div
              className={`kora-dock-tools ${mobileToolsOpen ? "is-open" : ""}`}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("#cleanBtn, #resetBtn")) {
                  setMobileToolsOpen(false);
                }
              }}
            >
              <button className="btn" id="xrayBtn" type="button" aria-pressed="false" data-i18n="xray" data-i18n-title="xray_title">
                X-ray
              </button>
              <button className="btn" id="peelBtn" type="button" aria-pressed="false" data-i18n="peel" data-i18n-title="peel_title">
                Peel
              </button>
              {mod.hasBonesToggle && (
                <button className="btn" id="bonesBtn" type="button" aria-pressed="true" data-i18n="bones_btn" data-i18n-title="bones_title">
                  {mod.bonesDefaultLabel || "Bones"}
                </button>
              )}
              <button className="btn" id="resetBtn" type="button" data-i18n="reset" data-i18n-title="reset_title">
                Reset
              </button>
              <button className="btn" id="unhideBtn" type="button" hidden>
                Show hidden
              </button>
              <button className="btn" id="cleanBtn" type="button" data-i18n="clean">
                Clean view
              </button>
            </div>
            <button
              type="button"
              className={`kora-tools-toggle btn ${mobileToolsOpen || studioHud.toolsActiveCount > 0 ? "is-lit" : ""}`}
              aria-expanded={mobileToolsOpen}
              onClick={() => setMobileToolsOpen((v) => !v)}
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Tools</span>
              {studioHud.toolsActiveCount > 0 && (
                <em className="kora-tools-badge">{studioHud.toolsActiveCount}</em>
              )}
            </button>
            <button
              className="voice-btn"
              id="voiceBtn"
              type="button"
              aria-pressed="false"
              title="Voice commands (V)"
              data-i18n-title="voice_title"
            >
              <i />
              <span data-i18n="voice">Voice</span>
            </button>
            <button className="btn" id="viewBtn" type="button" aria-controls="viewCard" data-i18n="view">
              View
            </button>
            <button className="btn" id="settingsBtn" type="button" aria-controls="panel">
              <SlidersHorizontal className="w-3.5 h-3.5 compact-only" aria-hidden="true" />
              <span data-i18n="settings">Study</span>
            </button>
            <button className="btn" id="cleanExit" type="button" data-i18n="exit_clean">
              Exit clean view
            </button>
          </div>
        </div>

        {/* Floating Bottom-Right KORA AI Button inside 3D Viewer */}
        <button
          className={`kora-floating-ai ${!aiFabExpanded ? "is-compact" : ""} ${
            studioRevealed && aiFabExpanded ? "is-intro-lap" : ""
          }`}
          id="aiBtn"
          type="button"
          hidden
          title="Ask Kora"
          aria-label="Ask Kora"
        >
          <Sparkles className="w-4 h-4 shrink-0 relative z-[1]" aria-hidden="true" />
          <span className="kora-floating-ai-label relative z-[1]">Ask Kora</span>
        </button>

        {/* Scrim for Mobile & Tablet Bottom Sheets / Dropdowns */}
        <div
          className="kora-sheet-scrim"
          aria-hidden="true"
          onClick={() => {
            closeCompactPopovers();
            if (document.body.classList.contains("sheet-open")) document.getElementById("closeSheet")?.click();
            if (document.body.classList.contains("view-open")) document.getElementById("closeView")?.click();
          }}
        />

        {/* Slide-over Google Navigation Drawer (Mobile & Tablet Hamburger Menu) */}
        {mobileMenuOpen && (
          <aside
            className="kora-mob-drawer compact-only"
            aria-label="Navigation menu"
            onTouchStart={drawerSwipe.onTouchStart}
            onTouchEnd={drawerSwipe.onTouchEnd}
          >
            <div className="kora-mob-drawer-head">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <Brain className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold tracking-tight text-foreground leading-none">KORA</div>
                  <div className="text-[11px] text-muted-foreground truncate mt-0.5">{mod.title}</div>
                </div>
              </div>
              <button
                type="button"
                className="kora-mob-icon-btn"
                aria-label="Close menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="kora-mob-drawer-body">
              <div className="kora-drawer-section">
                <span className="kora-drawer-label">Study Mode</span>
                <div className="kora-drawer-mode-pills">
                  {(
                    [
                      { v: "study", label: "Explore" },
                      { v: "practice", label: "Learn" },
                      { v: "test", label: "Test" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.v}
                      type="button"
                      className={`kora-drawer-mode-btn ${studioHud.mode === item.v ? "is-active" : ""}`}
                      onClick={() => {
                        setMobileMenuOpen(false);
                        document.querySelector<HTMLButtonElement>(`#modeSeg button[data-v="${item.v}"]`)?.click();
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="kora-drawer-section">
                <span className="kora-drawer-label">Workspace</span>
                <button
                  type="button"
                  className="kora-drawer-item"
                  onClick={() => {
                    closeCompactPopovers();
                    document.getElementById("homeLink")?.click();
                  }}
                >
                  <ArrowLeft className="w-4 h-4 text-muted-foreground" />
                  <span>All Anatomy Systems (Home)</span>
                </button>
                <button
                  type="button"
                  className="kora-drawer-item"
                  onClick={() => openPanelTabOnCompact("results")}
                >
                  <Trophy className="w-4 h-4 text-muted-foreground" />
                  <span>Test & Quiz Results</span>
                </button>
                <button
                  type="button"
                  className="kora-drawer-item"
                  onClick={() => openPanelTabOnCompact("options")}
                >
                  <Layers className="w-4 h-4 text-muted-foreground" />
                  <span>Language & Credits</span>
                </button>
                <button
                  type="button"
                  className="kora-drawer-item"
                  onClick={() => {
                    closeCompactPopovers();
                    document.getElementById("prefsBtn")?.click();
                  }}
                >
                  <SlidersHorizontal className="w-4 h-4 text-muted-foreground" />
                  <span>Display & Sound Preferences</span>
                </button>
                <button
                  type="button"
                  className="kora-drawer-item"
                  onClick={() => {
                    closeCompactPopovers();
                    document.getElementById("cleanBtn")?.click();
                  }}
                >
                  <Compass className="w-4 h-4 text-muted-foreground" />
                  <span>Clean Focus View</span>
                </button>
              </div>

              <div className="kora-drawer-section">
                <span className="kora-drawer-label">Switch System</span>
                <div className="kora-drawer-systems">
                  {ANATOMY_MODULES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`kora-drawer-sys ${m.id === mod.id ? "is-current" : ""}`}
                      onClick={() => {
                        closeCompactPopovers();
                        if (m.id === mod.id) return;
                        void Promise.all([
                          storesRef.current.modStore?.flush(),
                          storesRef.current.sharedStore?.flush(),
                        ]).finally(() => setLocation(`/study/${m.slug}`));
                      }}
                    >
                      <span className="truncate">{m.title}</span>
                      <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                        {m.totalStructures}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>

      <div className="toast" id="toast" role="status" />

      <div className="overlay" id="confirm" hidden role="dialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmMsg">
        <div className="card">
          <h2 id="confirmTitle" data-i18n="confirm_title">
            End this test?
          </h2>
          <p id="confirmMsg" />
          <div className="row confirm-actions">
            <button className="btn danger" id="confirmYes" type="button" data-i18n="confirm_yes">
              End test
            </button>
            <button className="btn primary" id="confirmNo" type="button" data-i18n="confirm_no">
              Keep going
            </button>
          </div>
        </div>
      </div>

      <div className="overlay" id="prefs" hidden role="dialog" aria-modal="true" aria-labelledby="prefsTitle">
        <div className="card dlg">
          <div className="dlg-head">
            <h2 id="prefsTitle" data-i18n="prefs">
              Preferences
            </h2>
            <button className="card-x" id="prefsClose" type="button" aria-label="Close" data-i18n-aria="card_close">
              ×
            </button>
          </div>
          <section>
            <h3 data-i18n="card_title">Name card</h3>
            <label className="card-row">
              <span data-i18n="card_size">Size</span>
              <input id="cardSize" type="range" min="60" max="200" step="5" defaultValue="100" />
              <output id="cardSizeOut">100%</output>
            </label>
            <div className="card-row wide-only" id="placeRow">
              <span data-i18n="card_place">Place</span>
              <div className="seg" id="placeSeg">
                <button type="button" data-v="top" data-i18n="card_top">
                  Top
                </button>
                <button type="button" data-v="bottom" data-i18n="card_bottom">
                  Bottom
                </button>
              </div>
            </div>
            <div className="card-row" id="styleRow">
              <span data-i18n="card_style">Style</span>
              <div className="seg" id="styleSeg">
                <button type="button" data-v="card" data-i18n="card_card">
                  Card
                </button>
                <button type="button" data-v="flat" data-i18n="card_flat">
                  Gradient
                </button>
              </div>
            </div>
          </section>
          <section id="soundBox">
            <div className="card-row">
              <span data-i18n="sound_title">Sound</span>
              <div className="seg" id="soundSeg">
                <button type="button" data-v="on" data-i18n="on">
                  On
                </button>
                <button type="button" data-v="off" data-i18n="off">
                  Off
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>

      <div className="overlay" id="keys" hidden role="dialog" aria-modal="true" aria-labelledby="keysTitle">
        <div className="card dlg">
          <div className="dlg-head">
            <h2 id="keysTitle" data-i18n="keys_title">
              Keys
            </h2>
            <button className="card-x" id="keysClose" type="button" aria-label="Close" data-i18n-aria="card_close">
              ×
            </button>
          </div>
          <ul className="keys-list" id="keysList" />
        </div>
      </div>

      <div className="overlay" id="start" hidden role="dialog" aria-modal="true" aria-labelledby="startTitle">
        <div className="card dlg start">
          <div className="dlg-head">
            <div className="eyebrow" id="startName" />
            <button className="card-x" id="startClose" type="button" aria-label="Close" data-i18n-aria="card_close">
              ×
            </button>
          </div>
          <h2 id="startTitle" data-i18n="start_q">
            What would you like to do?
          </h2>
          <div className="start-modes" id="startModes">
            <button type="button" data-mode="study">
              <b data-i18n="mode_study">Explore</b>
              <span />
            </button>
            <button type="button" data-mode="practice">
              <b data-i18n="mode_practice">Learn</b>
              <span />
            </button>
            <button type="button" data-mode="test">
              <b data-i18n="mode_test">Test</b>
              <span />
            </button>
          </div>
          <p className="hint" data-i18n="start_foot">
            You can switch at any time.
          </p>
        </div>
      </div>

      {/* Compact Test Confirmation Dialog (with Find it / Name it selector) */}
      <div className="overlay" id="ready" hidden role="dialog" aria-modal="true" aria-labelledby="readyTitle">
        <div className="card dlg kora-ready-card">
          <div className="dlg-head">
            <span className="kora-ready-badge" id="readyBadge">Test Mode</span>
            <button className="card-x" id="readyClose" type="button" aria-label="Close">
              ×
            </button>
          </div>
          <div className="kora-ready-head">
            <h2 id="readyTitle">Ready for your test?</h2>
            <p id="readySub" />
          </div>

          <div className="kora-ready-quiz" id="readyQuizWrap">
            <span className="kora-ready-label">Question style</span>
            <div className="seg" id="readyQuizSeg">
              <button type="button" data-v="find">
                Find it (3D click)
              </button>
              <button type="button" data-v="name">
                Name it (Type)
              </button>
            </div>
          </div>

          <ul className="kora-ready-notes">
            <li>
              <Clock className="w-3.5 h-3.5 kora-ready-ico" aria-hidden="true" />
              <span>Timer stays at 0:00 until you press Start Test.</span>
            </li>
            <li>
              <Target className="w-3.5 h-3.5 kora-ready-ico" aria-hidden="true" />
              <span id="readyRuleText">First answer counts; full 3D color review appears when finished.</span>
            </li>
          </ul>

          <div className="kora-ready-meta" id="readyMeta" />
          <div className="kora-ready-actions">
            <button className="btn" id="readyCancel" type="button">
              Back to Explore
            </button>
            <button className="btn primary" id="readyStart" type="button">
              Start Test
            </button>
          </div>
        </div>
      </div>

      <AiTutorDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        scopeKey="kora-main"
        pendingPrompt={pendingAiPrompt}
        onPendingPromptConsumed={() => setPendingAiPrompt(null)}
        getContext={() =>
          instanceRef.current?.getAiContext?.() || {
            route: "study",
            moduleId: mod.id,
            moduleTitle: mod.title,
          }
        }
        onExecuteAction={(action: AiModelAction) => {
          if (action.moduleSlug === mod.slug) {
            if (action.structureKey && instanceRef.current?.focusStructure) {
              instanceRef.current.focusStructure(action.structureKey);
            }
          } else {
            const url = `/study/${action.moduleSlug}${action.structureKey ? `?focus=${encodeURIComponent(action.structureKey)}` : ""}`;
            void Promise.all([
              storesRef.current.modStore?.flush(),
              storesRef.current.sharedStore?.flush(),
            ]).finally(() => {
              setAiOpen(false);
              setLocation(url);
            });
          }
        }}
      />

      <div
        className={`kora-loading-screen ${loaderPhase === "fading" ? "is-fading" : ""}`}
        id="loading"
        hidden={loaderPhase === "done"}
      >
        {!fatalError && <KoraLoader size={124} phase={loaderPhase === "done" ? "fading" : loaderPhase} />}
        <p id="loadMsg" data-i18n-boot="loading" className={fatalError ? "kora-load-error" : "sr-only"}>
          {fatalError || `Loading ${mod.title}…`}
        </p>
        <progress id="loadBar" max="1" value="0" className="sr-only" />
        {fatalError && (
          <button className="btn primary" type="button" onClick={() => setLocation("/")}>
            Back to Home
          </button>
        )}
      </div>
    </div>
  );
}

export default function StudyPage() {
  const { moduleId } = useParams<{ moduleId: string }>();
  const [, setLocation] = useLocation();
  const mod = getAnatomyModule(moduleId);

  if (!mod) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-bold">System Not Found</h1>
          <p className="text-sm text-muted-foreground">
            The requested anatomy module does not exist.
          </p>
          <button
            type="button"
            onClick={() => setLocation("/")}
            className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium"
          >
            Return Home
          </button>
        </div>
      </main>
    );
  }

  return <StudyViewport key={mod.id} mod={mod} />;
}
