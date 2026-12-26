import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  Database,
  Globe,
  RotateCcw,
  Scale,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { usePreferences, useUpdatePreferences } from "@/hooks/usePreferences";
import { useBackCloseLayer } from "@/hooks/useMobileViewport";
import { queryClient } from "@/lib/queryClient";
import { ANATOMY_LANGS, ANATOMY_MODULES } from "@/anatomy/modules";
import { computeMasteryAndDue, openModuleStore } from "@/anatomy/koraProgress";
import type { AiMemoryRecord, ModuleSummaryRecord, TestResultRecord } from "@shared/schema";

const LANGUAGE_LABELS: Record<string, string> = {
  en: "English",
  la: "Latin (Anatomical Names Only)",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  pt: "Português",
  it: "Italiano",
  nl: "Nederlands",
  sv: "Svenska",
  pl: "Polski",
  hu: "Magyar",
  el: "Ελληνικά",
  ru: "Русский",
  uk: "Українська",
  tr: "Türkçe",
  ar: "العربية",
  fa: "فارسی",
  he: "עברית",
  ur: "اردو",
  hi: "हिन्दी",
  bn: "বাংলা",
  id: "Bahasa Indonesia",
  vi: "Tiếng Việt",
  ja: "日本語",
  ko: "한국어",
  zh: "简体中文",
  zht: "繁體中文",
};

type SectionId = "studio" | "audio" | "memory" | "data" | "licenses";

type PendingConfirmation =
  | { kind: "reset_label_scale" }
  | { kind: "forget_memory"; memory: AiMemoryRecord }
  | { kind: "clear_all_memory" }
  | { kind: "clear_tests" }
  | { kind: "reset_progress" };

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: "studio", label: "3D Studio" },
  { id: "audio", label: "Audio" },
  { id: "memory", label: "Kora Memory" },
  { id: "data", label: "Study Data" },
  { id: "licenses", label: "Open Licenses" },
];

function readDisplaySetting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem("kora.progress.kora-display");
    if (!raw) return fallback;
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return obj && key in obj ? (obj[key] as T) : fallback;
  } catch {
    return fallback;
  }
}

async function persistDisplaySetting(key: string, value: unknown) {
  const store = await openModuleStore("kora-display");
  store.set(key, value);
  await store.flush();
}

export default function SettingsPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { data, isLoading } = usePreferences();
  const updatePreferences = useUpdatePreferences();

  const { data: summaryData } = useQuery<{ summaries: Record<string, ModuleSummaryRecord> }>({
    queryKey: ["/api/progress/summary"],
    staleTime: 10_000,
  });

  const { data: memoryData } = useQuery<{ memories: AiMemoryRecord[] }>({
    queryKey: ["/api/ai/memory"],
    staleTime: 10_000,
  });

  const { data: testData } = useQuery<{ results: TestResultRecord[] }>({
    queryKey: ["/api/tests/results"],
    staleTime: 10_000,
  });

  const [activeSection, setActiveSection] = useState<SectionId>("studio");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [preferredLanguage, setPreferredLanguage] = useState("en");
  const [cardScale, setCardScale] = useState<number>(() => {
    const saved = Number(readDisplaySetting("cardScale", 1));
    return Number.isFinite(saved) ? Math.min(200, Math.max(60, Math.round(saved * 100))) : 100;
  });
  const [cardPlace, setCardPlace] = useState<"top" | "bottom">(() =>
    readDisplaySetting<string>("cardPlace", "top") === "bottom" ? "bottom" : "top"
  );
  const [cardStyle, setCardStyle] = useState<"card" | "flat">(() =>
    readDisplaySetting<string>("cardStyle", "card") === "flat" ? "flat" : "card"
  );
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useBackCloseLayer(
    Boolean(pendingConfirm),
    () => {
      if (!confirmBusy) setPendingConfirm(null);
    },
    "kora-settings-confirm"
  );

  useEffect(() => {
    if (!pendingConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmBusy) {
        setPendingConfirm(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingConfirm, confirmBusy]);

  useEffect(() => {
    if (data?.preferences) {
      setSoundEnabled(data.preferences.soundEnabled !== 0);
      setPreferredLanguage(data.preferences.preferredLanguage || "en");
    }
  }, [data]);

  useEffect(() => {
    let active = true;
    void openModuleStore("kora-display").then((store) => {
      if (!active) return;
      const scale = Number(store.get("cardScale", 1));
      if (Number.isFinite(scale)) {
        setCardScale(Math.min(200, Math.max(60, Math.round(scale * 100))));
      }
      setCardPlace(store.get<string>("cardPlace", "top") === "bottom" ? "bottom" : "top");
      setCardStyle(store.get<string>("cardStyle", "card") === "flat" ? "flat" : "card");
    });
    return () => {
      active = false;
    };
  }, []);

  const studyTotals = useMemo(() => {
    const summaries = summaryData?.summaries || {};
    const now = Date.now();
    return ANATOMY_MODULES.reduce(
      (acc, mod) => {
        const rec = summaries[mod.id];
        const { mastered, due } = computeMasteryAndDue(rec?.stats, rec?.memory, now);
        return {
          mastered: acc.mastered + mastered,
          total: acc.total + mod.totalStructures,
          due: acc.due + due,
        };
      },
      { mastered: 0, total: 0, due: 0 }
    );
  }, [summaryData]);

  const memories = memoryData?.memories || [];
  const savedTests = testData?.results || [];

  const jumpTo = (id: SectionId) => {
    setActiveSection(id);
    document.getElementById(`pref-sec-${id}`)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const handleLanguageChange = (code: string) => {
    setPreferredLanguage(code);
    try {
      localStorage.setItem("kora.site.lang", JSON.stringify(code));
      const existing = JSON.parse(localStorage.getItem("kora.site.langs") || "[]");
      const list = Array.isArray(existing) ? existing.filter((x) => x !== code) : [];
      localStorage.setItem("kora.site.langs", JSON.stringify([code, ...list].slice(0, 8)));
    } catch {
      // ignore storage errors
    }
    updatePreferences.mutate(
      { preferredLanguage: code },
      {
        onSuccess: () => {
          toast({
            title: "Language Updated",
            description: `3D anatomy labels will open in ${LANGUAGE_LABELS[code] || code}.`,
          });
        },
      }
    );
  };

  const handleCardScaleCommit = async (pct: number) => {
    const clamped = Math.min(200, Math.max(60, pct));
    setCardScale(clamped);
    await persistDisplaySetting("cardScale", clamped / 100);
    toast({ title: "Label Size Saved", description: `Prompt scale set to ${clamped}%.` });
  };

  const handleCardPlaceChange = async (place: "top" | "bottom") => {
    setCardPlace(place);
    await persistDisplaySetting("cardPlace", place);
    toast({
      title: "Card Placement Updated",
      description: `Desktop name card set to ${place === "bottom" ? "Bottom" : "Top"}.`,
    });
  };

  const handleCardStyleChange = async (style: "card" | "flat") => {
    setCardStyle(style);
    await persistDisplaySetting("cardStyle", style);
    toast({
      title: "Prompt Style Updated",
      description: style === "flat" ? "Using clean gradient overlay." : "Using elevated card style.",
    });
  };

  const handleSoundToggle = (checked: boolean) => {
    setSoundEnabled(checked);
    try {
      localStorage.setItem("kora.sound.on", JSON.stringify(checked));
    } catch {
      // ignore
    }
    updatePreferences.mutate(
      { soundEnabled: checked ? 1 : 0 },
      {
        onSuccess: () => {
          toast({
            title: checked ? "Study Sounds Enabled" : "Study Sounds Muted",
          });
        },
      }
    );
  };

  const executeConfirmedAction = async () => {
    if (!pendingConfirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      if (pendingConfirm.kind === "reset_label_scale") {
        setCardScale(100);
        await persistDisplaySetting("cardScale", 1);
        toast({ title: "Label Size Reset", description: "Prompt scale restored to 100%." });
      } else if (pendingConfirm.kind === "forget_memory") {
        const res = await fetch(`/api/ai/memory/${encodeURIComponent(pendingConfirm.memory.id)}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error("Failed");
        await queryClient.invalidateQueries({ queryKey: ["/api/ai/memory"] });
        toast({ title: "Memory removed" });
      } else if (pendingConfirm.kind === "clear_all_memory") {
        await Promise.all(
          memories.map((m) =>
            fetch(`/api/ai/memory/${encodeURIComponent(m.id)}`, { method: "DELETE" })
          )
        );
        await queryClient.invalidateQueries({ queryKey: ["/api/ai/memory"] });
        toast({ title: "All Kora AI memory cleared" });
      } else if (pendingConfirm.kind === "clear_tests") {
        await Promise.all(
          savedTests.map((t) =>
            fetch(`/api/tests/results/${encodeURIComponent(t.id)}`, { method: "DELETE" })
          )
        );
        await queryClient.invalidateQueries({ queryKey: ["/api/tests/results"] });
        toast({ title: "Saved test results cleared" });
      } else if (pendingConfirm.kind === "reset_progress") {
        await Promise.all(
          ANATOMY_MODULES.map((m) =>
            fetch(`/api/progress/${encodeURIComponent(m.id)}`, { method: "DELETE" })
          )
        );
        for (const m of ANATOMY_MODULES) {
          try {
            localStorage.removeItem(`kora.progress.${m.id}`);
            for (let i = localStorage.length - 1; i >= 0; i--) {
              const k = localStorage.key(i);
              if (k && k.startsWith(`kora.progress.${m.id}.`)) {
                localStorage.removeItem(k);
              }
            }
          } catch {
            // ignore
          }
        }
        await queryClient.invalidateQueries({ queryKey: ["/api/progress/summary"] });
        toast({
          title: "3D Learning Progress Reset",
          description: "All spaced-repetition intervals and system streaks have been cleared.",
        });
      }
      setPendingConfirm(null);
    } catch {
      toast({
        title: "Action Failed",
        description: "Unable to update stored data right now.",
        variant: "destructive",
      });
    } finally {
      setConfirmBusy(false);
    }
  };

  const confirmDialogMeta = (() => {
    if (!pendingConfirm) return null;
    switch (pendingConfirm.kind) {
      case "reset_label_scale":
        return {
          title: "Reset prompt label size?",
          description: `Restore structure label scaling from ${cardScale}% back to the default 100%.`,
          confirmLabel: "Reset to 100%",
          destructive: false,
        };
      case "forget_memory":
        return {
          title: "Forget this study detail?",
          description: `Kora will remove "${pendingConfirm.memory.fact}" (${pendingConfirm.memory.category}) from your saved memory.`,
          confirmLabel: "Forget detail",
          destructive: true,
        };
      case "clear_all_memory":
        return {
          title: "Clear all Kora AI memory?",
          description: `All ${memories.length} remembered study details for this browser profile will be permanently deleted.`,
          confirmLabel: "Clear all memory",
          destructive: true,
        };
      case "clear_tests":
        return {
          title: "Clear saved test & quiz results?",
          description: `All ${savedTests.length} completed test grades, attempt counts, and question breakdowns will be permanently deleted.`,
          confirmLabel: "Clear all results",
          destructive: true,
        };
      case "reset_progress":
        return {
          title: "Reset all 3D learning progress?",
          description:
            "This permanently clears all spaced-repetition intervals, known structure counts, and personal best scores across all 9 anatomical systems.",
          confirmLabel: "Reset all progress",
          destructive: true,
        };
    }
  })();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <main className="kora-home-enter min-h-[calc(100vh-3.5rem)] bg-background text-foreground">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 lg:py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-12 items-start">
          {/* Left Sticky Rail (PC) / Header + Jump Strip (Tablet & Mobile) */}
          <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-5">
            <div className="space-y-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setLocation("/")}
                className="-ml-2.5 gap-1.5 text-muted-foreground hover:text-foreground rounded-full h-8 px-3"
                data-testid="button-back"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Systems</span>
              </Button>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-foreground">
                Preferences
              </h1>
              <p className="text-[13.5px] text-muted-foreground leading-relaxed">
                Configure 3D terminology, label scaling, study feedback, Kora memory, and open licenses.
              </p>
            </div>

            <nav
              aria-label="Preference sections"
              className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {SECTIONS.map((sec) => {
                const isCurrent = activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => jumpTo(sec.id)}
                    className={`shrink-0 text-left px-3.5 py-2 rounded-full lg:rounded-xl text-xs sm:text-[13px] font-medium transition-colors ${
                      isCurrent
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/70"
                    }`}
                  >
                    {sec.label}
                  </button>
                );
              })}
            </nav>

            <div className="hidden sm:grid grid-cols-3 lg:grid-cols-2 gap-3 p-4 rounded-2xl border border-border/70 bg-card/80">
              <div>
                <div className="text-[11px] font-medium text-muted-foreground">Known</div>
                <div className="text-base font-semibold tabular-nums text-foreground mt-0.5">
                  {studyTotals.mastered}
                  <span className="text-xs font-normal text-muted-foreground">/{studyTotals.total}</span>
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-muted-foreground">Due today</div>
                <div className="text-base font-semibold tabular-nums text-primary mt-0.5">
                  {studyTotals.due}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-muted-foreground">Saved tests</div>
                <div className="text-base font-semibold tabular-nums text-foreground mt-0.5">
                  {savedTests.length}
                </div>
              </div>
              <div className="hidden lg:block">
                <div className="text-[11px] font-medium text-muted-foreground">AI memory</div>
                <div className="text-base font-semibold tabular-nums text-foreground mt-0.5">
                  {memories.length} {memories.length === 1 ? "fact" : "facts"}
                </div>
              </div>
            </div>
          </aside>

          {/* Right Grouped Google Material 3 Setting Cards */}
          <div className="lg:col-span-8 space-y-6 pb-10">
            {/* 1. 3D Studio & Terminology */}
            <section
              id="pref-sec-studio"
              className="scroll-mt-24 rounded-3xl border border-border/75 bg-card/85 shadow-2xs overflow-hidden divide-y divide-border/55"
            >
              <div className="px-5 sm:px-6 py-4 flex items-center gap-2.5 bg-muted/20">
                <SlidersHorizontal className="w-4 h-4 text-primary shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-foreground">3D Studio & Terminology</h2>
                  <p className="text-xs text-muted-foreground">
                    Applied across all 9 interactive anatomical modules.
                  </p>
                </div>
              </div>

              <div className="px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <label
                    htmlFor="pref-lang"
                    className="text-sm font-medium text-foreground inline-flex items-center gap-2"
                  >
                    <Globe className="w-4 h-4 text-muted-foreground" />
                    <span>Anatomy Language</span>
                  </label>
                  <p className="text-xs text-muted-foreground">
                    Choose standard terminology (including Latin anatomical names) and studio UI text.
                  </p>
                </div>
                <select
                  id="pref-lang"
                  value={preferredLanguage}
                  onChange={(e) => handleLanguageChange(e.target.value)}
                  className="h-9 rounded-full border border-border bg-background px-3.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/25 sm:w-64 shrink-0"
                >
                  {ANATOMY_LANGS.map((code) => (
                    <option key={code} value={code}>
                      {LANGUAGE_LABELS[code] || code.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>

              <div className="px-5 sm:px-6 py-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-sm font-medium text-foreground">Prompt Label Size</div>
                    <p className="text-xs text-muted-foreground">
                      Scale structure titles and typed recall boxes inside the 3D viewport.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="px-2.5 py-1 rounded-full bg-muted/70 text-xs font-mono font-semibold tabular-nums text-foreground">
                      {cardScale}%
                    </span>
                    {cardScale !== 100 && (
                      <button
                        type="button"
                        onClick={() => setPendingConfirm({ kind: "reset_label_scale" })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                        title="Reset label size to 100%"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  min={60}
                  max={200}
                  step={5}
                  value={cardScale}
                  onChange={(e) => setCardScale(Number(e.target.value))}
                  onMouseUp={(e) => void handleCardScaleCommit(Number((e.target as HTMLInputElement).value))}
                  onTouchEnd={(e) => void handleCardScaleCommit(Number((e.target as HTMLInputElement).value))}
                  aria-label="Prompt label size percentage"
                  className="w-full accent-primary cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border/55">
                <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground">Desktop Card Anchor</div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Top or bottom HUD position on large screens.
                    </p>
                  </div>
                  <div className="inline-flex rounded-full bg-muted p-0.5 text-xs shrink-0">
                    {(["top", "bottom"] as const).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => void handleCardPlaceChange(pos)}
                        className={`px-3 py-1 rounded-full font-medium capitalize transition-colors ${
                          cardPlace === pos
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground">Prompt Appearance</div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Elevated floating card or gradient overlay.
                    </p>
                  </div>
                  <div className="inline-flex rounded-full bg-muted p-0.5 text-xs shrink-0">
                    {(
                      [
                        { id: "card", label: "Card" },
                        { id: "flat", label: "Gradient" },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => void handleCardStyleChange(st.id)}
                        className={`px-3 py-1 rounded-full font-medium transition-colors ${
                          cardStyle === st.id
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 2. Audio Feedback */}
            <section
              id="pref-sec-audio"
              className="scroll-mt-24 rounded-3xl border border-border/75 bg-card/85 shadow-2xs px-5 sm:px-6 py-4 flex items-center justify-between gap-4"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 font-medium text-sm text-foreground">
                  {soundEnabled ? (
                    <Volume2 className="w-4 h-4 text-primary shrink-0" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-muted-foreground shrink-0" />
                  )}
                  <span>Study Sound Effects</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Subtle audio cues on correct answers, camera transitions, streaks, and test completions.
                </p>
              </div>
              <Switch checked={soundEnabled} onCheckedChange={handleSoundToggle} />
            </section>

            {/* 3. Kora Personalization & Memory */}
            <section
              id="pref-sec-memory"
              className="scroll-mt-24 rounded-3xl border border-border/75 bg-card/85 shadow-2xs overflow-hidden divide-y divide-border/55"
            >
              <div className="px-5 sm:px-6 py-4 flex items-center justify-between gap-3 bg-muted/20">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Brain className="w-4 h-4 text-primary shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      Kora AI Memory
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Saved profile details Kora uses to tailor clinical explanations and quizzes.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-2.5 py-0.5 rounded-full bg-background border border-border/70 text-[11px] font-medium tabular-nums text-muted-foreground">
                    {memories.length} saved
                  </span>
                  {memories.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPendingConfirm({ kind: "clear_all_memory" })}
                      className="rounded-full h-7 px-2.5 text-[11px] text-destructive hover:text-destructive hover:bg-destructive/10"
                    >
                      Clear all
                    </Button>
                  )}
                </div>
              </div>

              <div className="px-5 sm:px-6 py-4">
                {memories.length === 0 ? (
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Nothing saved yet. Tell Kora your study year, program, preferred name, or target exams in chat to personalize your explanations.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {memories.map((mem) => (
                      <span
                        key={mem.id}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-border/75 bg-background text-xs text-foreground"
                      >
                        <span className="text-[10.5px] font-semibold uppercase text-primary">
                          {mem.category}
                        </span>
                        <span className="max-w-[300px] truncate">{mem.fact}</span>
                        <button
                          type="button"
                          onClick={() => setPendingConfirm({ kind: "forget_memory", memory: mem })}
                          className="p-0.5 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                          aria-label={`Forget ${mem.fact}`}
                          title="Forget"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* 4. Stored Study Data & Reset */}
            <section
              id="pref-sec-data"
              className="scroll-mt-24 rounded-3xl border border-border/75 bg-card/85 shadow-2xs overflow-hidden divide-y divide-border/55"
            >
              <div className="px-5 sm:px-6 py-4 flex items-center gap-2.5 bg-muted/20">
                <Database className="w-4 h-4 text-primary shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Study Data & Reset</h2>
                  <p className="text-xs text-muted-foreground">
                    Manage test records and spaced-repetition intervals stored for your browser profile.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border/55">
                <div className="px-5 sm:px-6 py-4 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-foreground">
                      Saved Test & Quiz Results ({savedTests.length})
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Recorded scores, question breakdowns, and attempt counts across 3D tests and AI quizzes.
                    </p>
                  </div>
                  <div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={savedTests.length === 0}
                      onClick={() => setPendingConfirm({ kind: "clear_tests" })}
                      className="gap-1.5 rounded-full text-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear Results</span>
                    </Button>
                  </div>
                </div>

                <div className="px-5 sm:px-6 py-4 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-foreground">
                      3D Spaced-Repetition Progress ({studyTotals.mastered}/{studyTotals.total})
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {studyTotals.due > 0
                        ? `${studyTotals.due} structures currently due across all anatomical systems.`
                        : "FSRS review intervals and personal best streaks across all 9 systems."}
                    </p>
                  </div>
                  <div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPendingConfirm({ kind: "reset_progress" })}
                      className="gap-1.5 rounded-full text-xs text-destructive border-destructive/30 hover:bg-destructive/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Reset Progress</span>
                    </Button>
                  </div>
                </div>
              </div>
            </section>

            {/* 5. Open Licenses & 3D Model Credits */}
            <section
              id="pref-sec-licenses"
              className="scroll-mt-24 rounded-3xl border border-border/65 bg-muted/25 px-5 sm:px-6 py-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-foreground">
                <Scale className="w-3.5 h-3.5 text-primary" />
                <span>Open Licenses & 3D Model Credits</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-muted-foreground leading-relaxed">
                <div className="space-y-1.5">
                  <div className="font-semibold text-foreground/90">Anatomical 3D Assets</div>
                  <p>
                    Interactive 3D models originate from{" "}
                    <a
                      href="https://github.com/Z-Anatomy/The-blend"
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      Z-Anatomy
                    </a>{" "}
                    based on{" "}
                    <a
                      href="https://dbarchive.biosciencedbc.jp/en/bodyparts3d/desc.html"
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      BodyParts3D
                    </a>{" "}
                    © DBCLS (CC BY-SA 4.0). Female pelvic organs in Visceral Organs originate from the{" "}
                    <a
                      href="https://humanatlas.io/3d-reference-library"
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      HuBMAP Human Reference Atlas 3D Reference Object Library
                    </a>{" "}
                    (CC BY 4.0).
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-foreground/90">Interactive Engine & Libraries</div>
                  <p>
                    Interactive 3D viewer and active-recall engine adapted under the MIT License (originally created by SampleSize_1), powered locally by Three.js (MIT), ts-fsrs spaced repetition (MIT), and KaTeX mathematical typesetting (MIT).
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog for Every Clear / Forget / Reset Action */}
      {pendingConfirm && confirmDialogMeta && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/35 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-confirm-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !confirmBusy) {
              setPendingConfirm(null);
            }
          }}
        >
          <div className="w-full max-w-md rounded-3xl bg-card border border-border shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                  confirmDialogMeta.destructive
                    ? "bg-destructive/10 text-destructive"
                    : "bg-primary/10 text-primary"
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2
                  id="settings-confirm-title"
                  className="text-base font-semibold text-foreground leading-snug"
                >
                  {confirmDialogMeta.title}
                </h2>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {confirmDialogMeta.description}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={confirmBusy}
                onClick={() => setPendingConfirm(null)}
                className="rounded-full px-4"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={confirmDialogMeta.destructive ? "destructive" : "default"}
                size="sm"
                disabled={confirmBusy}
                onClick={() => void executeConfirmedAction()}
                className="rounded-full px-4"
              >
                {confirmBusy ? "Working…" : confirmDialogMeta.confirmLabel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
