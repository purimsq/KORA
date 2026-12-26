import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Box,
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  HelpCircle,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { queryClient } from "@/lib/queryClient";
import { useBackCloseLayer } from "@/hooks/useMobileViewport";
import type { TestResultDetailItem, TestResultRecord } from "@shared/schema";

interface TestResultsPanelProps {
  moduleId?: string;
  compact?: boolean;
  onFocusStructure?: (moduleSlug: string, structureKey: string) => void;
  onAskKoraReview?: (test: TestResultRecord) => void;
}

type AnswerFilter = "all" | "missed" | "correct" | "unreached";

function formatDuration(ms: number): string {
  if (!ms || ms < 1000) return "";
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${String(secs).padStart(2, "0")}s` : `${secs}s`;
}

function formatWhen(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function scoreTone(pct: number) {
  if (pct >= 80) {
    return {
      text: "text-emerald-700 dark:text-emerald-400",
      bar: "bg-emerald-500",
    };
  }
  if (pct >= 50) {
    return {
      text: "text-amber-700 dark:text-amber-400",
      bar: "bg-amber-500",
    };
  }
  return {
    text: "text-rose-700 dark:text-rose-400",
    bar: "bg-rose-500",
  };
}

function statusMeta(status: TestResultDetailItem["status"]) {
  if (status === "correct") {
    return {
      label: "Correct",
      textCls: "text-emerald-700 dark:text-emerald-400",
      icon: CheckCircle2,
    };
  }
  if (status === "partial") {
    return {
      label: "Partial",
      textCls: "text-amber-700 dark:text-amber-400",
      icon: HelpCircle,
    };
  }
  if (status === "unreached") {
    return {
      label: "Skipped",
      textCls: "text-slate-500 dark:text-slate-400",
      icon: Clock,
    };
  }
  return {
    label: "Missed",
    textCls: "text-rose-700 dark:text-rose-400",
    icon: XCircle,
  };
}

export function TestResultsPanel({
  moduleId,
  compact = false,
  onFocusStructure,
  onAskKoraReview,
}: TestResultsPanelProps) {
  const [filterScope, setFilterScope] = useState<"all" | "module">(moduleId ? "module" : "all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [answerFilter, setAnswerFilter] = useState<AnswerFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data, isLoading } = useQuery<{ results: TestResultRecord[] }>({
    queryKey: ["/api/tests/results"],
    staleTime: 10_000,
  });

  const allResults = data?.results || [];
  const results =
    moduleId && filterScope === "module"
      ? allResults.filter((r) => r.moduleId === moduleId)
      : allResults;

  const selected = useMemo(
    () => (selectedId ? allResults.find((r) => r.id === selectedId) ?? null : null),
    [allResults, selectedId]
  );

  useBackCloseLayer(Boolean(selected), () => setSelectedId(null), "kora-test-results-modal");

  // Reset modal transient controls when switching/closing records
  useEffect(() => {
    setAnswerFilter("all");
    setSearchQuery("");
    setConfirmDelete(false);
  }, [selectedId]);

  // Close modal cleanly with Escape before underlying panes handle it
  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selected]);

  const handleDelete = async (id: string) => {
    try {
      await fetch(`/api/tests/results/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (selectedId === id) setSelectedId(null);
      await queryClient.invalidateQueries({ queryKey: ["/api/tests/results"] });
    } catch {
      // ignore offline delete error cleanly
    }
  };

  if (isLoading) {
    return (
      <div className="py-8 flex items-center justify-center text-xs text-muted-foreground">
        Loading your results…
      </div>
    );
  }

  // Precompute modal counts & filtered answers
  const modalCounts = selected
    ? {
        all: selected.details.length,
        missed: selected.details.filter(
          (d) => d.status === "incorrect" || d.status === "partial"
        ).length,
        correct: selected.details.filter((d) => d.status === "correct").length,
        unreached: selected.details.filter((d) => d.status === "unreached").length,
      }
    : null;

  const filteredDetails = selected
    ? selected.details.filter((d) => {
        if (answerFilter === "missed" && d.status !== "incorrect" && d.status !== "partial") {
          return false;
        }
        if (answerFilter === "correct" && d.status !== "correct") return false;
        if (answerFilter === "unreached" && d.status !== "unreached") return false;
        const q = searchQuery.trim().toLowerCase();
        if (!q) return true;
        return (
          d.question.toLowerCase().includes(q) ||
          d.userAnswer.toLowerCase().includes(q) ||
          d.correctAnswer.toLowerCase().includes(q) ||
          (d.explanation || "").toLowerCase().includes(q)
        );
      })
    : [];

  return (
    <div className="flex flex-col gap-3 min-h-0">
      {moduleId && allResults.length > 0 && (
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-full bg-muted/65 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setFilterScope("module")}
              className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                filterScope === "module"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              This system
            </button>
            <button
              type="button"
              onClick={() => setFilterScope("all")}
              className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                filterScope === "all"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All ({allResults.length})
            </button>
          </div>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {results.length} {results.length === 1 ? "result" : "results"}
          </span>
        </div>
      )}

      {results.length === 0 ? (
        <div className="p-4 rounded-2xl border border-border/60 bg-muted/25 text-xs text-muted-foreground space-y-1.5">
          <p className="font-medium text-foreground">No tests completed yet</p>
          <p className="leading-relaxed">
            Complete a 3D <strong>Test</strong> or submit a <strong>KORA Quiz</strong> to review your scores and answers here.
          </p>
        </div>
      ) : (
        <div
          className={`space-y-2 ${
            compact
              ? "max-h-[38vh] sm:max-h-[42vh] overflow-y-auto overscroll-contain touch-pan-y [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              : "lg:max-h-[calc(100vh-210px)] lg:overflow-y-auto lg:[scrollbar-width:none] lg:[&::-webkit-scrollbar]:hidden"
          }`}
        >
          {results.map((r) => {
            const missedCount = r.details.filter(
              (d) => d.status === "incorrect" || d.status === "partial"
            ).length;
            const tone = scoreTone(r.percentage);
            const dur = formatDuration(r.durationMs);
            const when = formatWhen(r.updatedAt);

            const metaParts = [
              r.mode || (r.source === "3d_test" ? "3D Test" : "AI Quiz"),
              dur || when,
              missedCount > 0 ? `${missedCount} missed` : "All right",
            ].filter(Boolean);

            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedId(r.id)}
                className="group w-full text-left rounded-xl sm:rounded-2xl border border-border/70 bg-background/90 hover:bg-muted/35 hover:border-border transition-all px-3 py-2.5 sm:px-3.5 sm:py-3 space-y-1.5 sm:space-y-2"
              >
                <div className="flex items-baseline justify-between gap-2.5 sm:gap-3">
                  <span className="text-[12.5px] sm:text-[13px] font-medium text-foreground truncate leading-snug">
                    {r.title}
                  </span>
                  <div className="flex items-baseline gap-1 sm:gap-1.5 shrink-0 tabular-nums">
                    <span className={`text-[12.5px] sm:text-[13px] font-semibold ${tone.text}`}>
                      {r.percentage}%
                    </span>
                    <span className="text-[10.5px] sm:text-[11px] text-muted-foreground">
                      {r.score}/{r.total}
                    </span>
                  </div>
                </div>

                <div className="h-1 w-full rounded-full bg-muted/80 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${tone.bar}`}
                    style={{ width: `${Math.max(4, Math.min(100, r.percentage))}%` }}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[10.5px] sm:text-[11px] text-muted-foreground">
                  <span className="truncate">
                    {metaParts.join(" · ")}
                    {r.attempts > 1 ? ` · Try ${r.attempts}` : ""}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground/60 group-hover:translate-x-0.5 group-hover:text-foreground transition-all" />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selected &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/35 backdrop-blur-[2px] p-2.5 sm:p-6 animate-in fade-in duration-150"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSelectedId(null);
            }}
            role="dialog"
            aria-modal="true"
            aria-label={`${selected.title} results`}
          >
            <div className="w-full max-w-2xl max-h-[90dvh] sm:max-h-[86vh] flex flex-col rounded-2xl sm:rounded-3xl bg-white dark:bg-card border border-slate-200/90 dark:border-border shadow-2xl overflow-hidden">
              {/* Modal Header */}
              <div className="px-4 pt-3.5 pb-3 sm:px-6 sm:pt-5 sm:pb-4 border-b border-border/60 space-y-2 sm:space-y-3 shrink-0">
                <div className="flex items-start justify-between gap-3 sm:gap-4">
                  <div className="min-w-0 space-y-0.5 sm:space-y-1">
                    <p className="text-[10.5px] sm:text-[11.5px] font-medium text-muted-foreground truncate">
                      {selected.source === "3d_test" ? "3D Test" : "AI Quiz"}
                      {selected.mode ? ` · ${selected.mode}` : ""}
                      {selected.attempts > 1 ? ` · Try ${selected.attempts}` : ""}
                      {formatWhen(selected.updatedAt) ? ` · ${formatWhen(selected.updatedAt)}` : ""}
                    </p>
                    <h2 className="text-[15px] sm:text-[18px] font-semibold text-foreground tracking-tight leading-snug line-clamp-2">
                      {selected.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors shrink-0"
                    aria-label="Close results"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Clean Google-style Score Overview */}
                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 pt-0.5">
                  <div className="flex items-baseline gap-2 tabular-nums">
                    <span className={`text-xl sm:text-2xl font-semibold ${scoreTone(selected.percentage).text}`}>
                      {selected.percentage}%
                    </span>
                    <span className="text-xs sm:text-sm text-muted-foreground font-medium">
                      {selected.score} of {selected.total} correct
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-[11px] sm:text-xs text-muted-foreground tabular-nums">
                    {formatDuration(selected.durationMs) && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        {formatDuration(selected.durationMs)}
                      </span>
                    )}
                    {selected.bestStreak > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Flame className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-500" />
                        {selected.bestStreak} streak
                      </span>
                    )}
                  </div>
                </div>

                <div className="h-1 sm:h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full rounded-full ${scoreTone(selected.percentage).bar}`}
                    style={{ width: `${Math.max(3, Math.min(100, selected.percentage))}%` }}
                  />
                </div>
              </div>

              {/* Filter Tabs + Search */}
              {modalCounts && modalCounts.all > 0 && (
                <div className="px-4 py-2 sm:px-6 sm:py-2.5 border-b border-border/50 bg-slate-50/75 dark:bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {(
                      [
                        { id: "all", label: `All (${modalCounts.all})`, show: true },
                        { id: "missed", label: `Missed (${modalCounts.missed})`, show: modalCounts.missed > 0 },
                        { id: "correct", label: `Correct (${modalCounts.correct})`, show: modalCounts.correct > 0 },
                        { id: "unreached", label: `Skipped (${modalCounts.unreached})`, show: modalCounts.unreached > 0 },
                      ] as const
                    )
                      .filter((tab) => tab.show)
                      .map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setAnswerFilter(tab.id)}
                          className={`whitespace-nowrap px-2.5 py-1 sm:px-3 rounded-full text-[11px] sm:text-xs font-medium transition-colors shrink-0 ${
                            answerFilter === tab.id
                              ? "bg-foreground text-background"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted/70"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                  </div>

                  {selected.details.length > 6 && (
                    <div className="relative w-full sm:flex-1 sm:min-w-[170px] sm:max-w-[230px]">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter answers…"
                        className="w-full h-8 pl-8 pr-3 rounded-full border border-border/70 bg-background text-[16px] sm:text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Spacious Scrollable Answer List */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-3.5 py-3 sm:px-6 sm:py-4 space-y-2 sm:space-y-3 [scrollbar-width:thin]">
                {selected.details.length === 0 ? (
                  <p className="py-8 text-center text-xs sm:text-sm text-muted-foreground">
                    No individual answers were saved for this session.
                  </p>
                ) : filteredDetails.length === 0 ? (
                  <p className="py-8 text-center text-xs sm:text-sm text-muted-foreground">
                    No answers match that filter.
                  </p>
                ) : (
                  filteredDetails.map((d, idx) => {
                    const meta = statusMeta(d.status);
                    const StatusIcon = meta.icon;
                    const originalNumber = selected.details.indexOf(d) + 1;

                    return (
                      <div
                        key={`${d.id}-${idx}`}
                        className="rounded-xl sm:rounded-2xl border border-border/65 bg-background p-3 sm:p-4 space-y-1.5 sm:space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2 sm:gap-3">
                          <div className="flex items-start gap-2 sm:gap-2.5 min-w-0">
                            <StatusIcon className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 mt-0.5 ${meta.textCls}`} />
                            <div className="min-w-0 space-y-0.5">
                              <span className="text-[10px] sm:text-[11px] font-medium text-muted-foreground tabular-nums">
                                Q{originalNumber > 0 ? originalNumber : idx + 1} · {meta.label}
                              </span>
                              <p className="text-[12.5px] sm:text-[13.5px] font-medium text-foreground leading-snug">
                                {d.question}
                              </p>
                            </div>
                          </div>

                          {d.moduleSlug && d.structureKey && onFocusStructure && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(null);
                                onFocusStructure(d.moduleSlug!, d.structureKey!);
                              }}
                              className="shrink-0 inline-flex items-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[10.5px] sm:text-[11.5px] font-medium text-primary bg-primary/10 hover:bg-primary/15 transition-colors"
                            >
                              <Box className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                              <span className="sm:hidden">3D</span>
                              <span className="hidden sm:inline">View in 3D</span>
                            </button>
                          )}
                        </div>

                        {d.status === "correct" ? (
                          <div className="pl-0 sm:pl-6 text-[11.5px] sm:text-[12.5px] text-foreground/85">
                            <span className="text-muted-foreground">Answered: </span>
                            <span className="font-medium text-emerald-700 dark:text-emerald-400">
                              {d.userAnswer}
                            </span>
                          </div>
                        ) : d.status === "unreached" ? (
                          <div className="pl-0 sm:pl-6 grid grid-cols-2 gap-1.5 sm:gap-2.5 text-[11.5px] sm:text-[12.5px]">
                            <div className="rounded-lg sm:rounded-xl bg-muted/45 px-2.5 py-1.5 sm:px-3 sm:py-2 min-w-0">
                              <span className="block text-[9.5px] sm:text-[10.5px] font-medium text-muted-foreground mb-0.5">
                                Status
                              </span>
                              <span className="text-muted-foreground break-words">Skipped on exit</span>
                            </div>
                            <div className="rounded-lg sm:rounded-xl bg-emerald-500/10 px-2.5 py-1.5 sm:px-3 sm:py-2 min-w-0">
                              <span className="block text-[9.5px] sm:text-[10.5px] font-medium text-emerald-700/80 dark:text-emerald-400/80 mb-0.5">
                                Expected
                              </span>
                              <span className="font-medium text-emerald-800 dark:text-emerald-300 break-words">
                                {d.correctAnswer}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="pl-0 sm:pl-6 grid grid-cols-2 gap-1.5 sm:gap-2.5 text-[11.5px] sm:text-[12.5px]">
                            <div className="rounded-lg sm:rounded-xl bg-rose-500/10 px-2.5 py-1.5 sm:px-3 sm:py-2 min-w-0">
                              <span className="block text-[9.5px] sm:text-[10.5px] font-medium text-rose-700/80 dark:text-rose-400/80 mb-0.5">
                                Your answer
                              </span>
                              <span className="font-medium text-rose-800 dark:text-rose-300 break-words">
                                {d.userAnswer || "—"}
                              </span>
                            </div>
                            <div className="rounded-lg sm:rounded-xl bg-emerald-500/10 px-2.5 py-1.5 sm:px-3 sm:py-2 min-w-0">
                              <span className="block text-[9.5px] sm:text-[10.5px] font-medium text-emerald-700/80 dark:text-emerald-400/80 mb-0.5">
                                Correct
                              </span>
                              <span className="font-medium text-emerald-800 dark:text-emerald-300 break-words">
                                {d.correctAnswer}
                              </span>
                            </div>
                          </div>
                        )}

                        {(d.feedback || d.explanation) && (
                          <p className="pl-0 sm:pl-6 text-[11px] sm:text-[12px] leading-snug sm:leading-relaxed text-muted-foreground">
                            {d.feedback || d.explanation}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Modal Footer */}
              <div className="px-4 py-2.5 sm:px-6 sm:py-3.5 border-t border-border/60 bg-slate-50/60 dark:bg-muted/15 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
                <div>
                  {confirmDelete ? (
                    <div className="inline-flex items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDelete(selected.id)}
                        className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-medium bg-destructive text-destructive-foreground hover:opacity-90 transition-opacity"
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] sm:text-xs font-medium text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="px-3 py-1.5 sm:px-4 sm:py-2 rounded-full text-[11.5px] sm:text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors"
                  >
                    Close
                  </button>
                  {onAskKoraReview && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selected;
                        setSelectedId(null);
                        onAskKoraReview(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-full text-[11.5px] sm:text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 transition-opacity shadow-xs"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span className="sm:hidden">Ask Kora</span>
                      <span className="hidden sm:inline">Ask Kora to review</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
