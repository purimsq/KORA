import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Search, ArrowRight, ArrowUpRight, Sparkles } from "lucide-react";
import { ANATOMY_MODULES, type AnatomyModuleMeta } from "@/anatomy/modules";
import { computeMasteryAndDue } from "@/anatomy/koraProgress";
import { SpecimenPreview } from "@/components/SpecimenPreview";
import { AiTutorDrawer } from "@/components/AiTutorDrawer";
import { navigateOverBackLayers } from "@/hooks/useMobileViewport";
import type { AiModelAction, ModuleSummaryRecord } from "@shared/schema";

export default function HomePage() {
  const [, setLocation] = useLocation();
  const [filter, setFilter] = useState("");
  const [activeId, setActiveId] = useState<string>(ANATOMY_MODULES[0].id);
  const [aiOpen, setAiOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const { data } = useQuery<{ summaries: Record<string, ModuleSummaryRecord> }>({
    queryKey: ["/api/progress/summary"],
    staleTime: 10_000,
  });

  const summaries = data?.summaries || {};

  const enriched = useMemo(() => {
    const now = Date.now();
    return ANATOMY_MODULES.map((mod, index) => {
      const rec = summaries[mod.id];
      const { mastered, due } = computeMasteryAndDue(rec?.stats, rec?.memory, now);
      return { mod, index: String(index + 1).padStart(2, "0"), mastered, due };
    });
  }, [summaries]);

  const totals = useMemo(() => {
    return enriched.reduce(
      (acc, item) => ({
        mastered: acc.mastered + item.mastered,
        structures: acc.structures + item.mod.totalStructures,
        due: acc.due + item.due,
      }),
      { mastered: 0, structures: 0, due: 0 }
    );
  }, [enriched]);

  const visibleModules = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return enriched;
    return enriched.filter(
      ({ mod }) =>
        mod.title.toLowerCase().includes(q) ||
        mod.focus.toLowerCase().includes(q) ||
        mod.regionsSummary.toLowerCase().includes(q) ||
        mod.keywords.toLowerCase().includes(q)
    );
  }, [enriched, filter]);

  useEffect(() => {
    if (visibleModules.length > 0 && !visibleModules.some((x) => x.mod.id === activeId)) {
      setActiveId(visibleModules[0].mod.id);
    }
  }, [visibleModules, activeId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const spotlight = useMemo(() => {
    return (
      visibleModules.find((x) => x.mod.id === activeId) ||
      visibleModules[0] ||
      enriched[0]
    );
  }, [visibleModules, enriched, activeId]);

  const nextDueModule = useMemo(() => {
    return enriched.find((x) => x.due > 0) || null;
  }, [enriched]);

  const openModule = (mod: AnatomyModuleMeta) => {
    setLocation(`/study/${mod.slug}`);
  };

  return (
    <main className="kora-home-enter min-h-[calc(100vh-3.5rem)] md:h-[calc(100vh-4rem)] md:overflow-hidden bg-background text-foreground relative">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(55%_65%_at_72%_18%,hsl(var(--primary)/0.075),transparent)]"
      />

      <div className="relative h-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 pt-4 sm:pt-5 lg:pt-7 pb-5 lg:pb-6 flex flex-col">
        {/* Top Editorial Row */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-4 sm:gap-5 pb-4 sm:pb-5 shrink-0">
          <div className="space-y-1 sm:space-y-1.5 max-w-xl">
            <h1 className="text-2xl sm:text-3xl xl:text-[38px] font-semibold tracking-[-0.035em] leading-[1.1] text-foreground">
              Human anatomy, in 3D.
            </h1>
            <p className="text-[13px] sm:text-[14px] text-muted-foreground leading-relaxed">
              Interactive 3D anatomical systems with active recall and spaced repetition.
            </p>
          </div>

          <div className="flex flex-col md:items-end gap-2 sm:gap-2.5 shrink-0 w-full md:w-auto">
            {/* Subtle inline mastery & review summary */}
            <div className="flex flex-wrap items-center gap-2.5 text-[12px] text-muted-foreground px-1">
              <span className="tabular-nums">
                <strong className="font-semibold text-foreground">{totals.mastered}</strong>
                <span className="text-muted-foreground/75">
                  /{totals.structures.toLocaleString()}
                </span>{" "}
                known
              </span>
              {totals.due > 0 && nextDueModule && (
                <>
                  <span aria-hidden="true" className="text-border">•</span>
                  <button
                    type="button"
                    onClick={() => openModule(nextDueModule.mod)}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline underline-offset-2 group"
                  >
                    <span className="tabular-nums">
                      {totals.due} due in {nextDueModule.mod.shortTitle}
                    </span>
                    <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                </>
              )}
            </div>

            {/* Aligned Search + Ask Kora Bar */}
            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <form
                className="flex-1 sm:w-72 md:w-80"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (visibleModules.length > 0) {
                    openModule(visibleModules[0].mod);
                  }
                }}
              >
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 pointer-events-none" />
                  <input
                    ref={searchRef}
                    id="system-filter"
                    name="systemFilter"
                    type="search"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Search systems or structures…"
                    aria-label="Filter body systems"
                    className="w-full h-10 pl-10 pr-4 sm:pr-12 rounded-full bg-card border border-border/80 shadow-xs hover:border-border focus:shadow-sm focus:outline-none focus:border-primary/70 text-[16px] sm:text-[13.5px] text-foreground placeholder:text-muted-foreground/75 transition-all"
                  />
                  <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-muted/70 border border-border/60 font-mono text-[10px] text-muted-foreground absolute right-3 pointer-events-none">
                    ⌘K
                  </kbd>
                </div>
              </form>

              <button
                type="button"
                onClick={() => setAiOpen(true)}
                className="h-10 inline-flex items-center gap-1.5 px-4 rounded-full bg-primary/10 text-primary hover:bg-primary/15 text-[13px] font-semibold transition-colors shrink-0"
                data-testid="button-home-ai"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ask Kora</span>
              </button>
            </div>
          </div>
        </section>

        {/* Main Split: Independently Scrollable Left System Menu (hidden scrollbar) + Fixed Compact Right 3D Specimen Stage */}
        <section
          aria-label="Anatomy systems"
          className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 md:grid-rows-[minmax(0,1fr)] gap-6 md:gap-8 lg:gap-12 border-t border-border/60 pt-2"
        >
          {/* Left Independently Scrollable Directory */}
          <div className="md:col-span-7 md:h-full md:overflow-y-auto md:pr-2 divide-y divide-border/50 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {visibleModules.map(({ mod, index, mastered, due }) => {
              const isSelected = spotlight?.mod.id === mod.id;
              const pct = Math.min(100, Math.round((mastered / mod.totalStructures) * 100));

              return (
                <button
                  key={mod.id}
                  type="button"
                  onMouseEnter={() => setActiveId(mod.id)}
                  onFocus={() => setActiveId(mod.id)}
                  onClick={() => openModule(mod)}
                  data-testid={`module-${mod.slug}`}
                  className="group relative w-full text-left py-2.5 pl-4 pr-2 transition-colors flex items-center gap-4 focus-visible:outline-none"
                >
                  <span
                    aria-hidden="true"
                    className={`absolute left-0 top-3 bottom-3 w-[2px] rounded-full transition-all duration-200 ${
                      isSelected
                        ? "bg-primary opacity-100"
                        : "bg-transparent opacity-0 group-hover:opacity-40 group-hover:bg-primary"
                    }`}
                  />

                  <span
                    className={`font-mono text-[11.5px] tabular-nums w-6 shrink-0 transition-colors ${
                      isSelected
                        ? "text-primary font-semibold"
                        : "text-muted-foreground/65 group-hover:text-foreground"
                    }`}
                  >
                    {index}
                  </span>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <span
                        className={`text-[15.5px] font-medium tracking-[-0.01em] truncate transition-colors ${
                          isSelected
                            ? "text-foreground"
                            : "text-foreground/85 group-hover:text-foreground"
                        }`}
                      >
                        {mod.title}
                      </span>

                      <div className="flex items-center gap-3 shrink-0 font-mono text-[11.5px] tabular-nums">
                        {due > 0 && (
                          <span className="text-primary font-medium">{due} due</span>
                        )}
                        <span className="text-muted-foreground">
                          {mastered > 0
                            ? `${mastered} / ${mod.totalStructures}`
                            : mod.totalStructures}
                        </span>
                      </div>
                    </div>

                    <p className="text-[12.5px] text-muted-foreground truncate mt-0.5">
                      {mod.focus}
                    </p>

                    {mastered > 0 && (
                      <div className="mt-2 h-[1.5px] w-full bg-border/60 overflow-hidden">
                        <div
                          className="h-full bg-primary transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <ArrowUpRight
                    className={`w-4 h-4 shrink-0 transition-all duration-200 ${
                      isSelected
                        ? "text-primary opacity-100 translate-x-0"
                        : "text-muted-foreground/40 opacity-0 group-hover:opacity-100"
                    }`}
                  />
                </button>
              );
            })}

            {visibleModules.length === 0 && (
              <div className="py-16 text-center space-y-2">
                <p className="text-sm text-muted-foreground">
                  No systems matched “{filter}”.
                </p>
                <button
                  type="button"
                  onClick={() => setFilter("")}
                  className="text-xs text-primary font-medium hover:underline"
                >
                  Clear filter
                </button>
              </div>
            )}
          </div>

          {/* Right Fixed 3D Specimen Preview Stage */}
          {spotlight && (
            <aside className="hidden md:flex md:col-span-5 h-full min-h-0 flex-col justify-between pt-2 pb-1">
              <div className="flex items-center justify-between gap-3 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground px-1 shrink-0">
                <span className="truncate">
                  {spotlight.index} · {spotlight.mod.title}
                </span>
                <span className="shrink-0 text-right">{spotlight.mod.totalStructures} structures</span>
              </div>

              <div className="flex-1 min-h-0 flex items-center justify-center py-2">
                <SpecimenPreview mod={spotlight.mod} />
              </div>

              <div className="flex items-end justify-between gap-5 border-t border-border/60 pt-3.5 px-1 shrink-0">
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-medium text-foreground">
                    Included regions
                  </div>
                  <p className="text-[12.5px] text-muted-foreground leading-relaxed line-clamp-2">
                    {spotlight.mod.regionsSummary}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => openModule(spotlight.mod)}
                  className="shrink-0 inline-flex items-center gap-2 rounded-full bg-primary text-primary-foreground px-5 py-2 text-sm font-medium shadow-sm hover:opacity-90 transition-opacity"
                >
                  <span>Open studio</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </aside>
          )}
        </section>
      </div>

      <AiTutorDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        scopeKey="kora-main"
        getContext={() => ({
          route: "home",
          moduleId: spotlight?.mod.id,
          moduleTitle: spotlight?.mod.title,
        })}
        onExecuteAction={(action: AiModelAction) => {
          setAiOpen(false);
          const url = `/study/${action.moduleSlug}${action.structureKey ? `?focus=${encodeURIComponent(action.structureKey)}` : ""}`;
          navigateOverBackLayers((replace) => setLocation(url, { replace }));
        }}
      />
    </main>
  );
}
