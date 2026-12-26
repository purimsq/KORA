import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import {
  AlertCircle,
  ArrowUp,
  Box,
  Brain,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Globe,
  HelpCircle,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import { markOfflineInClient, useConnectivity } from "@/hooks/useConnectivity";
import {
  useBackCloseLayer,
  useSwipeGesture,
  useVisualViewportMetrics,
} from "@/hooks/useMobileViewport";
import { AiSportsBoard } from "@/components/AiSportsBoard";
import { TestResultsPanel } from "@/components/TestResultsPanel";
import { queryClient } from "@/lib/queryClient";
import type {
  AiChatMessageRecord,
  AiCitation,
  AiMemoryRecord,
  AiModelAction,
  AiQuizPayload,
  StudioAiContext,
  TestResultRecord,
} from "@shared/schema";

interface GroundingFavicon {
  domain: string;
  siteName?: string;
  iconUrl: string;
}

interface StatusEntry {
  label: string;
  favicons?: GroundingFavicon[];
}

function isClientNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  const msg = String((err as any)?.message || err || "");
  return /\b(failed to fetch|network\s*error|network request failed|load failed|err_internet_disconnected|err_name_not_resolved)\b/i.test(
    msg
  );
}

class ChatRequestError extends Error {
  code?: string;
  retryAfterSeconds?: number;
  resetsAt?: string;
  limitType?: "minute" | "daily" | "quota";
  constructor(
    message: string,
    code?: string,
    meta?: { retryAfterSeconds?: number; resetsAt?: string; limitType?: "minute" | "daily" | "quota" }
  ) {
    super(message);
    this.code = code;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
    this.resetsAt = meta?.resetsAt;
    this.limitType = meta?.limitType;
  }
}

function formatRefreshLabel(resetsAt?: string, retryAfterSeconds?: number, limitType?: string): string | null {
  if (!resetsAt) {
    if (typeof retryAfterSeconds === "number" && retryAfterSeconds > 0) {
      const target = new Date(Date.now() + retryAfterSeconds * 1000);
      const timeStr = target.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      return `Refreshes around ${timeStr}`;
    }
    return null;
  }
  const target = new Date(resetsAt);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const sameDay = target.toDateString() === now.toDateString();
  const timeStr = target.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayStr = sameDay
    ? "today"
    : target.getDate() === new Date(now.getTime() + 86400000).getDate()
      ? "tomorrow"
      : target.toLocaleDateString([], { month: "short", day: "numeric" });
  if (limitType === "quota") {
    return `Daily quota resets ${dayStr} at ${timeStr}`;
  }
  return sameDay ? `Refreshes at ${timeStr}` : `Refreshes ${dayStr} at ${timeStr}`;
}

function resolveCitationDomain(cit: AiCitation): string {
  if (cit.domain) return cit.domain;
  try {
    return new URL(cit.url).hostname.replace(/^www\./i, "");
  } catch {
    return "web";
  }
}

function resolveCitationSiteName(cit: AiCitation): string {
  if (cit.siteName && cit.siteName.trim()) return cit.siteName.trim();
  const domain = resolveCitationDomain(cit);
  return domain === "web" ? "Web" : domain;
}

function resolveCitationFavicon(cit: AiCitation): string {
  if (cit.faviconUrl) return cit.faviconUrl;
  const domain = resolveCitationDomain(cit);
  return domain && domain !== "web"
    ? `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(`https://${domain}`)}&sz=64`
    : "";
}

function FaviconBadge({
  src,
  domain,
  alt,
  className = "w-4 h-4",
}: {
  src?: string;
  domain?: string;
  alt: string;
  className?: string;
}) {
  const [stage, setStage] = useState<0 | 1 | 2>(src ? 0 : domain ? 1 : 2);
  const directIco = domain && domain.includes(".") ? `https://${domain}/favicon.ico` : "";
  const activeSrc = stage === 0 ? src : stage === 1 ? directIco : "";

  useEffect(() => {
    setStage(src ? 0 : directIco ? 1 : 2);
  }, [src, directIco]);

  if (!activeSrc || stage === 2) {
    return (
      <span
        className={`${className} rounded-full bg-muted border border-border flex items-center justify-center shrink-0`}
      >
        <Globe className="w-2.5 h-2.5 text-muted-foreground" />
      </span>
    );
  }
  return (
    <img
      src={activeSrc}
      alt={alt}
      onError={() => {
        if (stage === 0 && directIco && directIco !== src) {
          setStage(1);
        } else {
          setStage(2);
        }
      }}
      className={`${className} rounded-full bg-white border border-border/80 object-contain p-[1px] shrink-0`}
      loading="lazy"
    />
  );
}

function FaviconStack({ favicons }: { favicons: GroundingFavicon[] }) {
  if (!favicons.length) return null;
  return (
    <span className="inline-flex items-center shrink-0">
      {favicons.slice(0, 4).map((f, i) => (
        <span key={`${f.domain}-${i}`} className={i > 0 ? "-ml-1.5" : ""} title={f.siteName || f.domain}>
          <FaviconBadge src={f.iconUrl} domain={f.domain} alt={f.siteName || f.domain} className="w-4 h-4" />
        </span>
      ))}
    </span>
  );
}

function ChatGptSourcesPanel({ citations }: { citations: AiCitation[] }) {
  if (!citations.length) return null;
  return (
    <div className="mt-1.5 w-full rounded-2xl border border-border/80 bg-background/85 backdrop-blur-md divide-y divide-border/60 overflow-hidden shadow-xs">
      {citations.map((cit, idx) => {
        const domain = resolveCitationDomain(cit);
        const siteName = resolveCitationSiteName(cit);
        const favicon = resolveCitationFavicon(cit);
        return (
          <a
            key={`${cit.url}-${idx}`}
            href={cit.url}
            target="_blank"
            rel="noreferrer"
            className="flex items-start gap-3 px-3.5 py-2.5 hover:bg-muted/50 transition-colors group"
          >
            <FaviconBadge src={favicon} domain={domain} alt={siteName} className="w-4 h-4 mt-0.5" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground/85 truncate">{siteName}</span>
                {siteName.toLowerCase() !== domain.toLowerCase() && (
                  <span className="opacity-70 truncate">· {domain}</span>
                )}
                <ExternalLink className="w-2.5 h-2.5 opacity-0 group-hover:opacity-80 transition-opacity shrink-0" />
              </div>
              <p className="text-[12.5px] font-medium text-foreground leading-snug line-clamp-1 group-hover:text-primary transition-colors">
                {cit.title}
              </p>
              {cit.snippet && (
                <p className="text-[11.5px] text-muted-foreground leading-snug line-clamp-2">
                  {cit.snippet}
                </p>
              )}
            </div>
          </a>
        );
      })}
    </div>
  );
}

interface AiTutorDrawerProps {
  open: boolean;
  onClose: () => void;
  scopeKey: string;
  getContext: () => StudioAiContext;
  onExecuteAction: (action: AiModelAction) => void;
  pendingPrompt?: string | null;
  onPendingPromptConsumed?: () => void;
}

interface AiStatus {
  configured: boolean;
  model: string;
  source: "env" | "dotenv" | "missing";
  hosted?: boolean;
}

/**
 * Normalizes `\(...\)` and `\[...\]` LaTeX delimiters to `$...$` / `$$...$$`
 * outside fenced code blocks and inline code spans so KaTeX renders all formulas.
 */
function normalizeMathDelimiters(text: string): string {
  const segments = text.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // keep code spans/blocks untouched
      return seg
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner.trim()}$`);
    })
    .join("");
}

function stripIconsForSpeech(text: string): string {
  return text
    .replace(/\s*[→⇒➜➔]\s*/g, " to ")
    .replace(/\s*[↔⇔]\s*/g, " and ")
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
    .replace(/[\u200D\uFE0E\uFE0F\u2190-\u21FF\u2300-\u27BF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSpokenScript(msg: AiChatMessageRecord): string {
  const lines = msg.content.split("\n");
  const spokenParts: string[] = [];
  let inCode = false;
  let inMath = false;
  let inTable = false;
  let tableCount = 0;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      if (!inCode) spokenParts.push("You can view the code snippet in the conversation.");
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    if (trimmed.startsWith("$$") || trimmed.startsWith("\\[")) {
      if (trimmed.length > 4 && (trimmed.endsWith("$$") || trimmed.endsWith("\\]"))) {
        spokenParts.push("See the full equation in the conversation.");
      } else {
        if (!inMath) spokenParts.push("See the full equation in the conversation.");
        inMath = !inMath;
      }
      continue;
    }
    if (inMath) continue;

    // Detect Markdown table blocks
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      if (!inTable) {
        inTable = true;
        tableCount += 1;
        const headers = trimmed
          .split("|")
          .map((s) => stripIconsForSpeech(s.replace(/[*_`]/g, "")))
          .filter(Boolean);
        if (headers.length > 0 && tableCount === 1) {
          spokenParts.push(
            `I laid out a comparison table covering ${headers.slice(0, 4).join(", ")}, which you can see in the conversation history.`
          );
        } else if (tableCount > 1) {
          spokenParts.push("There is also an additional table in the conversation history.");
        }
      }
      continue;
    }
    inTable = false;

    if (!trimmed) continue;

    const clean = stripIconsForSpeech(
      trimmed
        .replace(/^#{1,6}\s+/, "")
        .replace(/^[-*•]\s+/, "")
        .replace(/^\d+\.\s+/, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/\$([^$]+)\$/g, (_m, eq) => (eq.length <= 18 ? eq.replace(/[\\{}^_]/g, " ") : "the equation shown"))
        .replace(/\\\(([^)]+)\\\)/g, (_m, eq) => (eq.length <= 18 ? eq.replace(/[\\{}^_]/g, " ") : "the equation shown"))
        .replace(/[*_`~>]/g, "")
    );

    if (clean) spokenParts.push(clean);
  }

  if (msg.sportsWidgets && msg.sportsWidgets.length > 0) {
    spokenParts.push(
      `You can see the ${msg.sportsWidgets[0].league} schedule, scores, and stats card in the conversation.`
    );
  }

  if (msg.quiz) {
    const cleanTitle = stripIconsForSpeech(msg.quiz.title);
    if (msg.quiz.submission) {
      spokenParts.push(
        `For the quiz ${cleanTitle}, you scored ${msg.quiz.submission.score} out of ${msg.quiz.submission.maxScore}, or ${msg.quiz.submission.percentage} percent.`
      );
    } else {
      spokenParts.push(
        `Your interactive quiz on ${cleanTitle} with ${msg.quiz.questions.length} questions is ready right below in the chat.`
      );
    }
  }

  return spokenParts.join(". ").replace(/\.{2,}/g, ".").trim();
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const langMatch = /language-([\w+-]+)/.exec(className || "");
  const language = langMatch?.[1] || "code";
  const rawCode = String(children || "").replace(/\n$/, "");

  const handleCopy = () => {
    void navigator.clipboard?.writeText(rawCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-2.5 rounded-xl border border-border overflow-hidden bg-zinc-950 text-zinc-100">
      <div className="flex items-center justify-between px-3 py-1.5 bg-zinc-900 border-b border-zinc-800 text-[11px] text-zinc-400">
        <span className="font-mono uppercase tracking-wider">{language}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-white transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[12px] leading-relaxed font-mono">
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}

function stripHeadingIcons(children: ReactNode): ReactNode {
  if (typeof children === "string") {
    return children
      .replace(/^[\uD800-\uDBFF][\uDC00-\uDFFF][\u200D\uFE0E\uFE0F\s]*/g, "")
      .replace(/^[\u200D\uFE0E\uFE0F\u2190-\u21FF\u2300-\u27BF]+\s*/g, "")
      .trimStart();
  }
  if (Array.isArray(children)) {
    return children.map((child, idx) => (idx === 0 ? stripHeadingIcons(child) : child));
  }
  return children;
}

function MarkdownRichContent({
  text,
  onNavigateKoraLink,
}: {
  text: string;
  onNavigateKoraLink?: (moduleSlug: string, structureKey?: string) => void;
}) {
  const normalized = normalizeMathDelimiters(text);

  return (
    <div className="kora-markdown text-[13.5px] leading-relaxed text-foreground/95 space-y-2 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          h1: ({ children }) => (
            <h3 className="text-[15px] font-bold text-foreground pt-1.5 pb-0.5">
              {stripHeadingIcons(children)}
            </h3>
          ),
          h2: ({ children }) => (
            <h4 className="text-[14px] font-bold text-foreground pt-1.5 pb-0.5">
              {stripHeadingIcons(children)}
            </h4>
          ),
          h3: ({ children }) => (
            <h5 className="text-[13.5px] font-semibold text-foreground pt-1">
              {stripHeadingIcons(children)}
            </h5>
          ),
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="list-disc pl-5 space-y-1 my-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1 my-1">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-primary/60 bg-primary/5 rounded-r-xl px-3 py-2 my-2 text-foreground/90">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="border-border/80 my-2.5" />,
          a: ({ href, children }) => {
            if (href?.startsWith("kora://") && onNavigateKoraLink) {
              const parts = href.replace("kora://", "").split("/").filter(Boolean);
              const slug = parts[0];
              const key = parts[1];
              return (
                <button
                  type="button"
                  onClick={() => slug && onNavigateKoraLink(slug, key)}
                  className="text-primary underline underline-offset-2 hover:opacity-80 font-medium inline"
                >
                  {children}
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-primary underline underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-xl border border-border bg-background/80">
              <table className="w-full border-collapse text-left text-[12.5px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-muted/80 border-b border-border text-foreground font-semibold">
              {children}
            </thead>
          ),
          th: ({ children }) => <th className="px-3 py-2 whitespace-nowrap font-semibold">{children}</th>,
          td: ({ children }) => (
            <td className="px-3 py-2 border-t border-border/60 align-top">{children}</td>
          ),
          tr: ({ children }) => (
            <tr className="hover:bg-muted/35 transition-colors">{children}</tr>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children, ...props }) => {
            const isBlock = Boolean(className) || String(children).includes("\n");
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code
                className="px-1.5 py-0.5 rounded bg-muted/90 border border-border/60 text-[12px] font-mono text-foreground"
                {...props}
              >
                {children}
              </code>
            );
          },
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}

function AiQuizCard({
  messageId,
  quiz,
  onQuizUpdated,
  onExecuteAction,
  onAskFollowup,
}: {
  messageId: string;
  quiz: AiQuizPayload;
  onQuizUpdated: (updatedMsg: AiChatMessageRecord) => void;
  onExecuteAction: (action: AiModelAction) => void;
  onAskFollowup: (prompt: string) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, { selectedIndex?: number; text?: string }>>(
    () => quiz.submission?.answers || {}
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [retaking, setRetaking] = useState(false);
  const [exitedBlank, setExitedBlank] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isGraded = Boolean(quiz.submission) && !retaking;
  const submission = quiz.submission;
  const totalQ = quiz.questions.length;
  const safeIdx = Math.min(activeIdx, Math.max(0, totalQ - 1));

  const isQuestionAnswered = (qId: string, qType: "mcq" | "text") => {
    const a = answers[qId];
    if (!a) return false;
    return qType === "mcq" ? typeof a.selectedIndex === "number" : Boolean(a.text?.trim());
  };

  const answeredCount = quiz.questions.filter((q) => isQuestionAnswered(q.id, q.type)).length;

  const handleSubmit = async (exitedEarly = false) => {
    if (submitting) return;
    if (exitedEarly && answeredCount === 0) {
      setExitedBlank(true);
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/ai/quiz/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId,
          exitedEarly,
          answers,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to grade quiz");
      }
      setRetaking(false);
      setActiveIdx(0);
      onQuizUpdated(json.assistantMessage as AiChatMessageRecord);
    } catch (err: any) {
      if (isClientNetworkFailure(err)) {
        markOfflineInClient("server-unreachable");
        setSubmitError("Could not submit quiz because the local KORA server could not be reached.");
      } else {
        setSubmitError(err?.message || "Could not submit quiz right now.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetake = () => {
    setAnswers({});
    setRetaking(true);
    setActiveIdx(0);
    setSubmitError(null);
  };

  const handleExplainMissed = () => {
    if (!submission) return;
    const missed = submission.results.filter((r) => r.status !== "correct");
    if (missed.length === 0) {
      onAskFollowup(`I scored 100% on "${quiz.title}". Give me a harder 8-question clinical drill!`);
      return;
    }
    const summaryList = missed
      .map((r) => `${r.questionId} (${r.status}; my answer: "${r.userAnswerDisplay}", correct: "${r.correctAnswerDisplay}")`)
      .join("; ");
    onAskFollowup(`Walk me through the questions I missed on "${quiz.title}": ${summaryList}`);
  };

  const scoreTone =
    !submission
      ? ""
      : submission.percentage >= 80
        ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-300"
        : submission.percentage >= 50
          ? "bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-300"
          : "bg-rose-500/10 border-rose-500/25 text-rose-800 dark:text-rose-300";

  const visibleIndices = showAll ? quiz.questions.map((_, i) => i) : [safeIdx];

  if (exitedBlank && !isGraded) {
    return (
      <div className="w-full rounded-2xl border border-border bg-card/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold truncate">{stripIconsForSpeech(quiz.title) || quiz.title}</p>
          <p className="text-[11px] text-muted-foreground">Exited before answering</p>
        </div>
        <button
          type="button"
          onClick={() => setExitedBlank(false)}
          className="px-2.5 py-1 rounded-full text-[11px] font-semibold border border-border bg-background hover:bg-muted transition-colors shrink-0"
        >
          Resume quiz
        </button>
      </div>
    );
  }

  return (
    <div className="w-full rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      {/* Compact Header */}
      <div className="px-3.5 py-2.5 border-b border-border bg-muted/35 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-bold truncate leading-tight">
            {stripIconsForSpeech(quiz.title) || quiz.title}
          </h3>
          {quiz.topic && (
            <p className="text-[11px] text-muted-foreground truncate leading-tight">{quiz.topic}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {totalQ > 1 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="px-2 py-0.5 rounded-full text-[10.5px] font-medium border border-border bg-background hover:bg-muted text-muted-foreground transition-colors"
            >
              {showAll ? "Focused view" : `View all (${totalQ})`}
            </button>
          )}
        </div>
      </div>

      {/* Graded Score Banner */}
      {isGraded && submission && (
        <div className={`px-3.5 py-2.5 border-b border-border space-y-1.5 ${scoreTone}`}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-bold">
                Score: {submission.score} / {submission.maxScore}
              </span>
              <span className="text-xs font-semibold opacity-90">({submission.percentage}%)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleRetake}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-background/85 text-foreground border border-border hover:bg-background transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retake</span>
              </button>
              <button
                type="button"
                onClick={handleExplainMissed}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-primary text-primary-foreground hover:opacity-95 transition-opacity"
              >
                <Sparkles className="w-3 h-3" />
                <span>Review mistakes</span>
              </button>
            </div>
          </div>
          <p className="text-[11.5px] leading-snug opacity-95">{submission.summary}</p>
          {submission.offlineNotice && (
            <p className="text-[11px] leading-snug flex items-start gap-1.5 text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5">
              <WifiOff className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submission.offlineNotice}</span>
            </p>
          )}
        </div>
      )}

      {/* Numbered Question Navigator Pills */}
      {totalQ > 1 && !showAll && (
        <div className="px-3.5 py-2 border-b border-border/60 bg-background/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 flex-wrap">
            {quiz.questions.map((q, idx) => {
              const isActive = idx === safeIdx;
              const answered = isQuestionAnswered(q.id, q.type);
              const res = isGraded
                ? submission?.results.find((r) => r.questionId === q.id)
                : undefined;

              let pillCls = "bg-muted/70 text-muted-foreground border-border/80 hover:border-primary/40";
              if (res) {
                pillCls =
                  res.status === "correct"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
                    : res.status === "partial"
                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40"
                      : res.status === "unreached"
                        ? "bg-muted text-muted-foreground border-border/80"
                        : "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40";
              } else if (answered) {
                pillCls = "bg-primary/15 text-primary border-primary/35";
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`w-6 h-6 rounded-full text-[11px] font-semibold border transition-all flex items-center justify-center ${pillCls} ${
                    isActive ? "ring-2 ring-primary/45 scale-105" : ""
                  }`}
                  title={`Question ${idx + 1}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-medium text-muted-foreground shrink-0">
            {safeIdx + 1} / {totalQ}
          </span>
        </div>
      )}

      {/* Question(s) Body */}
      <div className="divide-y divide-border/70">
        {visibleIndices.map((qIdx) => {
          const q = quiz.questions[qIdx];
          const currentAns = answers[q.id] || {};
          const res = isGraded
            ? submission?.results.find((r) => r.questionId === q.id)
            : undefined;

          return (
            <div key={q.id} className="px-3.5 py-3 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <span className="w-5 h-5 rounded-full bg-primary/10 text-primary text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {qIdx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <MarkdownRichContent text={q.question} />
                  </div>
                </div>
                {res && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0 ${
                      res.status === "correct"
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : res.status === "partial"
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    {res.status === "correct" ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : res.status === "partial" ? (
                      <HelpCircle className="w-3 h-3" />
                    ) : (
                      <XCircle className="w-3 h-3" />
                    )}
                    <span>
                      {res.status === "correct"
                        ? "Correct"
                        : res.status === "partial"
                          ? "Partial"
                          : "Incorrect"}
                    </span>
                  </span>
                )}
              </div>

              {/* Interactive Input State (MCQ or Typed) */}
              {!isGraded && q.type === "mcq" && q.options && (
                <div className="space-y-1.5 pl-4 sm:pl-7">
                  {q.options.map((opt, optIdx) => {
                    const selected = currentAns.selectedIndex === optIdx;
                    const letter = String.fromCharCode(65 + optIdx);
                    return (
                      <button
                        key={optIdx}
                        type="button"
                        onClick={() =>
                          setAnswers((prev) => ({
                            ...prev,
                            [q.id]: { ...prev[q.id], selectedIndex: optIdx },
                          }))
                        }
                        className={`w-full text-left px-2.5 py-1.5 rounded-xl border text-[12.5px] flex items-start gap-2 transition-all ${
                          selected
                            ? "border-primary bg-primary/10 text-foreground font-medium"
                            : "border-border/80 bg-background hover:border-primary/40 hover:bg-muted/40 text-foreground/90"
                        }`}
                      >
                        <span
                          className={`w-4.5 h-4.5 px-1 rounded text-[10.5px] font-bold flex items-center justify-center shrink-0 mt-0.5 border ${
                            selected
                              ? "bg-primary text-primary-foreground border-primary"
                              : "bg-muted/60 text-muted-foreground border-border"
                          }`}
                        >
                          {letter}
                        </span>
                        <span className="leading-snug flex-1">{opt}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!isGraded && q.type === "text" && (
                <div className="pl-4 sm:pl-7">
                  <textarea
                    rows={2}
                    value={currentAns.text || ""}
                    onFocus={(e) => {
                      const el = e.currentTarget;
                      window.setTimeout(() => {
                        el.scrollIntoView({ block: "center", behavior: "smooth" });
                      }, 180);
                    }}
                    onChange={(e) =>
                      setAnswers((prev) => ({
                        ...prev,
                        [q.id]: { ...prev[q.id], text: e.target.value },
                      }))
                    }
                    placeholder={q.placeholder || "Type your answer for Kora to mark…"}
                    className="w-full rounded-xl border border-border bg-muted/40 focus:bg-background focus:border-primary focus:outline-none px-3 py-2 text-[16px] sm:text-[12.5px] resize-y min-h-[54px] transition-colors"
                  />
                </div>
              )}

              {/* Graded Result Feedback & Explanation */}
              {isGraded && res && (
                <div className="pl-4 sm:pl-7 space-y-2">
                  <div className="rounded-xl bg-muted/45 border border-border/70 px-3 py-2 text-[12px] space-y-1">
                    <div className="flex flex-wrap gap-x-4 gap-y-0.5">
                      <span>
                        <strong className="text-muted-foreground font-medium">Yours: </strong>
                        <span
                          className={
                            res.status === "correct"
                              ? "text-emerald-700 dark:text-emerald-300 font-medium"
                              : "text-foreground font-medium"
                          }
                        >
                          {res.userAnswerDisplay}
                        </span>
                      </span>
                      {res.status !== "correct" && res.status !== "unreached" && (
                        <span>
                          <strong className="text-muted-foreground font-medium">Expected: </strong>
                          <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                            {res.correctAnswerDisplay}
                          </span>
                        </span>
                      )}
                    </div>
                    {res.feedback && (
                      <p className="text-foreground/90 font-medium leading-snug">{res.feedback}</p>
                    )}
                  </div>

                  {res.explanation && (
                    <div className="rounded-xl bg-primary/5 border border-primary/15 px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-primary mb-0.5">
                        Explanation
                      </p>
                      <MarkdownRichContent text={res.explanation} />
                    </div>
                  )}

                  {q.moduleSlug && (
                    <button
                      type="button"
                      onClick={() =>
                        onExecuteAction({
                          moduleSlug: q.moduleSlug!,
                          moduleTitle: q.moduleSlug!,
                          structureKey: q.structureKey,
                          structureName: q.structureName,
                          reason: `Inspect ${q.structureName || q.moduleSlug} in 3D`,
                          autoExecute: false,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-600 hover:text-white transition-colors"
                    >
                      <Box className="w-3 h-3" />
                      <span>View {q.structureName || q.moduleSlug} in 3D</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer Navigation + Submit Bar */}
      <div className="px-3.5 py-2.5 border-t border-border bg-muted/25 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          {totalQ > 1 && !showAll && (
            <>
              <button
                type="button"
                disabled={safeIdx === 0}
                onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
                className="px-2.5 py-1 rounded-full border border-border bg-background text-[11.5px] font-medium disabled:opacity-40 hover:bg-muted transition-colors"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={safeIdx >= totalQ - 1}
                onClick={() => setActiveIdx((i) => Math.min(totalQ - 1, i + 1))}
                className="px-2.5 py-1 rounded-full border border-border bg-background text-[11.5px] font-medium disabled:opacity-40 hover:bg-muted transition-colors"
              >
                Next
              </button>
            </>
          )}
          <span className="text-[11px] text-muted-foreground ml-1">
            {isGraded ? `${totalQ} reviewed` : `${answeredCount}/${totalQ} answered`}
          </span>
        </div>

        {!isGraded && (
          <div className="flex items-center gap-1.5">
            {answeredCount === 0 ? (
              <button
                type="button"
                onClick={() => void handleSubmit(true)}
                className="px-2.5 py-1 rounded-full border border-border bg-background text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                Exit quiz
              </button>
            ) : (
              <>
                {answeredCount < totalQ && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleSubmit(true)}
                    className="px-2.5 py-1 rounded-full border border-border bg-background text-[11px] font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-45"
                    title="Exit now and grade only the questions you answered"
                  >
                    Exit & grade ({answeredCount})
                  </button>
                )}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmit(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-primary text-primary-foreground text-[11.5px] font-semibold hover:opacity-95 disabled:opacity-45 transition-opacity"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Grading…</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Submit Quiz</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {submitError && (
        <div className="px-3.5 py-2 bg-destructive/10 border-t border-destructive/20 text-xs text-destructive">
          {submitError}
        </div>
      )}
    </div>
  );
}

const AI_HISTORY_PREFIX = "kora.ai.history.";
const AI_CLEARED_PREFIX = "kora.ai.clearedAt.";
const AI_SYNC_EVENT = "kora-ai-sync";

function readClearedAt(scopeKey: string): number {
  try {
    const raw = localStorage.getItem(AI_CLEARED_PREFIX + scopeKey);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeClearedAt(scopeKey: string, ts: number) {
  try {
    localStorage.setItem(AI_CLEARED_PREFIX + scopeKey, String(ts));
  } catch {
    // ignore
  }
}

function readCachedHistory(scopeKey: string): AiChatMessageRecord[] {
  try {
    const raw = localStorage.getItem(AI_HISTORY_PREFIX + scopeKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clearedAt = readClearedAt(scopeKey);
    return parsed.filter(
      (m): m is AiChatMessageRecord =>
        Boolean(m && typeof m.id === "string" && (m.role === "user" || m.role === "assistant")) &&
        (!clearedAt || Number(m.createdAt || 0) > clearedAt)
    );
  } catch {
    return [];
  }
}

function writeCachedHistory(scopeKey: string, list: AiChatMessageRecord[]) {
  try {
    const clean = list.filter((m) => !m.id.startsWith("tmp-")).slice(-60);
    localStorage.setItem(AI_HISTORY_PREFIX + scopeKey, JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
}

function mergeConversationMessages(
  localList: AiChatMessageRecord[],
  serverList: AiChatMessageRecord[],
  clearedAt: number
): AiChatMessageRecord[] {
  const map = new Map<string, AiChatMessageRecord>();
  for (const m of localList) {
    if (!m.id.startsWith("tmp-") && (!clearedAt || Number(m.createdAt || 0) > clearedAt)) {
      map.set(m.id, m);
    }
  }
  for (const m of serverList) {
    if (!clearedAt || Number(m.createdAt || 0) > clearedAt) {
      const prev = map.get(m.id);
      map.set(m.id, prev?.quiz?.submission && !m.quiz?.submission ? { ...m, quiz: prev.quiz } : m);
    }
  }
  return Array.from(map.values()).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
}

export function AiTutorDrawer({
  open,
  onClose,
  scopeKey,
  getContext,
  onExecuteAction,
  pendingPrompt,
  onPendingPromptConsumed,
}: AiTutorDrawerProps) {
  const connectivity = useConnectivity();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [messages, setMessages] = useState<AiChatMessageRecord[]>(() => readCachedHistory(scopeKey));
  const [historyLoading, setHistoryLoading] = useState(false);
  const [memories, setMemories] = useState<AiMemoryRecord[]>([]);
  const [showMemory, setShowMemory] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [liveStatus, setLiveStatus] = useState<StatusEntry | null>(null);
  const [activityLog, setActivityLog] = useState<StatusEntry[]>([]);
  const [openSourcesId, setOpenSourcesId] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failedTurn, setFailedTurn] = useState<{
    prompt: string;
    message: string;
    isOffline: boolean;
    isRateLimit?: boolean;
    refreshLabel?: string | null;
  } | null>(null);
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [ctxSnapshot, setCtxSnapshot] = useState<StudioAiContext>(() => getContext());
  const vv = useVisualViewportMetrics(open);
  useBackCloseLayer(open, onClose, "kora-ai-drawer");
  const drawerSwipe = useSwipeGesture({
    direction: "right",
    threshold: 72,
    onDismiss: () => {
      if (window.innerWidth <= 1080) onClose();
    },
  });
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamTargetRef = useRef("");
  const streamShownLenRef = useRef(0);
  const streamActiveRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const stoppedByUserRef = useRef(false);
  const statusQueueRef = useRef<StatusEntry[]>([]);
  const statusBusyRef = useRef(false);

  const enqueueStatus = (label: string, favicons?: GroundingFavicon[]) => {
    const entry: StatusEntry = { label, favicons };
    setActivityLog((prev) =>
      prev[prev.length - 1]?.label === label ? prev : [...prev, entry]
    );
    statusQueueRef.current.push(entry);
    if (statusBusyRef.current) return;

    const pump = () => {
      const next = statusQueueRef.current.shift();
      if (!next) {
        statusBusyRef.current = false;
        return;
      }
      statusBusyRef.current = true;
      setLiveStatus(next);
      window.setTimeout(pump, 320);
    };
    pump();
  };

  const checkStatus = async () => {
    try {
      const res = await fetch("/api/ai/status");
      if (res.ok) {
        setStatus((await res.json()) as AiStatus);
      }
    } catch {
      // ignore offline check
    }
  };

  const fetchMemories = async () => {
    try {
      const res = await fetch("/api/ai/memory");
      if (res.ok) {
        const d = await res.json();
        if (Array.isArray(d?.memories)) {
          setMemories(d.memories);
        }
      }
    } catch {
      // ignore offline check
    }
  };

  useEffect(() => {
    const syncFromLocal = () => {
      setMessages(readCachedHistory(scopeKey));
    };
    const onCustomSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ scopeKey?: string }>).detail;
      if (!detail?.scopeKey || detail.scopeKey === scopeKey) {
        syncFromLocal();
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (
        !ev.key ||
        ev.key === AI_HISTORY_PREFIX + scopeKey ||
        ev.key === AI_CLEARED_PREFIX + scopeKey
      ) {
        syncFromLocal();
      }
    };
    window.addEventListener(AI_SYNC_EVENT, onCustomSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(AI_SYNC_EVENT, onCustomSync);
      window.removeEventListener("storage", onStorage);
    };
  }, [scopeKey]);

  useEffect(() => {
    if (!open) {
      window.speechSynthesis?.cancel();
      setSpeakingId(null);
      return;
    }
    let cancelled = false;
    setCtxSnapshot(getContext());
    void checkStatus();
    void fetchMemories();
    void connectivity.recheck();

    const cached = readCachedHistory(scopeKey);
    const clearedAt = readClearedAt(scopeKey);
    setMessages(cached);
    setHistoryLoading(true);

    fetch(`/api/ai/history/${encodeURIComponent(scopeKey)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        if (Array.isArray(d?.messages)) {
          const latestCached = readCachedHistory(scopeKey);
          const latestCleared = Math.max(clearedAt, readClearedAt(scopeKey));
          const merged = mergeConversationMessages(latestCached, d.messages, latestCleared);
          writeCachedHistory(scopeKey, merged);
          setMessages(merged);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, scopeKey]);

  useEffect(() => {
    if (!open || !pendingPrompt) return;
    setShowResults(false);
    setShowMemory(false);
    const next = pendingPrompt;
    onPendingPromptConsumed?.();
    void handleSend(next);
  }, [open, pendingPrompt]);

  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, open, streamingText, liveStatus, failedTurn]);

  useEffect(() => {
    if (!open || !vv.keyboardOpen) return;
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement && active !== textareaRef.current) {
      const t = window.setTimeout(() => {
        active.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 140);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => {
      scrollEndRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    }, 110);
    return () => window.clearTimeout(t);
  }, [open, vv.keyboardOpen, vv.height]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 130)}px`;
  }, [input]);

  // Smooth 60fps typewriter catch-up loop so SSE chunks appear fluidly like ChatGPT
  useEffect(() => {
    if (!sending) {
      streamActiveRef.current = false;
      return;
    }
    streamActiveRef.current = true;
    let rafId = 0;

    const tick = () => {
      if (!streamActiveRef.current) return;
      const target = streamTargetRef.current;
      const cur = streamShownLenRef.current;
      if (cur < target.length) {
        const backlog = target.length - cur;
        const step = Math.max(2, Math.min(18, Math.ceil(backlog / 7)));
        const nextLen = Math.min(target.length, cur + step);
        streamShownLenRef.current = nextLen;
        setStreamingText(target.slice(0, nextLen));
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      streamActiveRef.current = false;
      cancelAnimationFrame(rafId);
    };
  }, [sending]);

  useEffect(() => {
    if (open) {
      setRendered(true);
      let raf1 = 0;
      let raf2 = 0;
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setVisible(false);
    const t = window.setTimeout(() => setRendered(false), 300);
    return () => window.clearTimeout(t);
  }, [open]);

  if (!rendered) return null;

  const liveCtx = ctxSnapshot;
  const quickPrompts = liveCtx.selectedName
    ? [
        `Quiz me (8 questions, MCQ + typed recall) on ${liveCtx.selectedName}`,
        `Build a high-yield comparison table for ${liveCtx.selectedName}`,
        `Give me the relevant physiology equations & clinical correlations for ${liveCtx.selectedName}`,
      ]
    : liveCtx.moduleTitle
      ? [
          `Give me an 8-question interactive MCQ + typed quiz on ${liveCtx.moduleTitle}`,
          `Summarize high-yield structures in ${liveCtx.moduleTitle} as a table`,
          `Bring up a related anatomy structure in 3D and quiz me on it`,
        ]
      : [
          "Give me an 8-question MCQ + typed short-answer quiz on cranial nerves",
          "Make a high-yield table comparing heart valves with hemodynamic equations",
          "Bring up the mitral valve in 3D and explain its clinical significance",
        ];

  const handleStopGenerating = () => {
    if (!sending) return;
    stoppedByUserRef.current = true;
    abortControllerRef.current?.abort();
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    const freshCtx = getContext();
    setCtxSnapshot(freshCtx);
    setError(null);
    setFailedTurn(null);
    stoppedByUserRef.current = false;

    if (!connectivity.internetOnline || !connectivity.serverReachable) {
      if (!overrideText) setInput("");
      setSending(true);
      setActivityLog([]);
      enqueueStatus("Checking internet connection…");
      const onlineNow = await connectivity.recheck();
      if (!onlineNow) {
        setSending(false);
        setLiveStatus(null);
        setActivityLog([]);
        const offlineMsg = !connectivity.serverReachable
          ? "Message failed because the local KORA server could not be reached. Please make sure KORA is running and retry."
          : connectivity.reason === "captive-portal"
            ? "Message failed because your network requires sign-in or is blocking internet access. 3D anatomy models, Explore/Learn/Test modes, notes, and saved chat history still work offline."
            : connectivity.browserOnline
              ? "Message failed because there is no internet connection (even though Wi-Fi or mobile data shows connected). 3D anatomy models, Explore/Learn/Test modes, notes, and saved chat history still work offline."
              : "Message failed because you are offline. 3D anatomy models, Explore/Learn/Test modes, notes, and saved chat history still work offline.";
        setFailedTurn({
          prompt: text,
          message: offlineMsg,
          isOffline: true,
        });
        return;
      }
    }

    const optimisticUser: AiChatMessageRecord = {
      id: `tmp-${Date.now()}`,
      scopeKey,
      role: "user",
      content: text,
      actions: [],
      createdAt: Date.now(),
    };

    setMessages((prev) => [...prev, optimisticUser]);
    if (!overrideText) setInput("");
    setError(null);
    setFailedTurn(null);
    streamTargetRef.current = "";
    streamShownLenRef.current = 0;
    statusQueueRef.current = [];
    statusBusyRef.current = false;
    setActivityLog([]);
    setSending(true);
    enqueueStatus("Thinking…");
    setStreamingText("");

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const clientHistory = messages
        .filter((m) => !m.id.startsWith("tmp-") && (m.role === "user" || m.role === "assistant"))
        .slice(-16)
        .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

      const res = await fetch("/api/ai/chat/stream", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopeKey,
          message: text,
          studioContext: freshCtx,
          clientHistory,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        if (errJson?.code === "MISSING_KEY" || errJson?.code === "INVALID_KEY") {
          void checkStatus();
        }
        throw new ChatRequestError(errJson?.error || "AI request failed", errJson?.code, errJson);
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new ChatRequestError("Streaming not supported by browser");
      }

      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const rawEv of events) {
          const dataLine = rawEv
            .split("\n")
            .find((l) => l.startsWith("data:"))
            ?.slice(5)
            .trim();
          if (!dataLine) continue;

          const ev = JSON.parse(dataLine) as
            | { type: "status"; label: string; favicons?: GroundingFavicon[] }
            | { type: "reset_text" }
            | { type: "delta"; text: string }
            | { type: "done"; userMessage: AiChatMessageRecord; assistantMessage: AiChatMessageRecord }
            | {
                type: "error";
                error: string;
                code?: string;
                retryAfterSeconds?: number;
                resetsAt?: string;
                limitType?: "minute" | "daily" | "quota";
              };

          if (ev.type === "status") {
            enqueueStatus(ev.label, ev.favicons);
          } else if (ev.type === "reset_text") {
            streamTargetRef.current = "";
            streamShownLenRef.current = 0;
            setStreamingText("");
          } else if (ev.type === "delta") {
            statusQueueRef.current = [];
            statusBusyRef.current = false;
            setLiveStatus(null);
            streamTargetRef.current += ev.text;
          } else if (ev.type === "error") {
            if (ev.code === "MISSING_KEY" || ev.code === "INVALID_KEY") {
              void checkStatus();
            }
            if (ev.code === "OFFLINE") {
              markOfflineInClient("no-internet", true);
            }
            throw new ChatRequestError(ev.error || "AI request failed", ev.code, ev);
          } else if (ev.type === "done") {
            finished = true;
            // Let buffered text stream smoothly to completion before locking in final structured message
            const startedDrain = performance.now();
            while (
              streamShownLenRef.current < streamTargetRef.current.length &&
              performance.now() - startedDrain < 1200
            ) {
              await new Promise((r) => setTimeout(r, 20));
            }
            streamTargetRef.current = "";
            streamShownLenRef.current = 0;
            statusQueueRef.current = [];
            statusBusyRef.current = false;
            setMessages((prev) => {
              const next = [
                ...prev.filter((m) => m.id !== optimisticUser.id),
                ev.userMessage,
                ev.assistantMessage,
              ];
              writeCachedHistory(scopeKey, next);
              return next;
            });
            setStreamingText("");
            setLiveStatus(null);
            setActivityLog([]);
            void fetchMemories();

            const autoAction = ev.assistantMessage.actions?.find((a) => a.autoExecute);
            if (autoAction) {
              onExecuteAction(autoAction);
            }
          }
        }
      }

      if (!finished) {
        const stillOnline = await connectivity.recheck();
        throw new ChatRequestError(
          stillOnline
            ? "Connection closed before KORA finished replying. Please retry."
            : "Connection lost — no internet connection detected. Please check your connection and retry.",
          stillOnline ? "UPSTREAM" : "OFFLINE"
        );
      }
    } catch (err: any) {
      const partialStream = streamTargetRef.current.trim();
      const wasAbortedByUser =
        stoppedByUserRef.current || err?.name === "AbortError" || controller.signal.aborted;

      streamTargetRef.current = "";
      streamShownLenRef.current = 0;
      statusQueueRef.current = [];
      statusBusyRef.current = false;
      setStreamingText("");
      setLiveStatus(null);
      setActivityLog([]);

      if (wasAbortedByUser) {
        if (partialStream) {
          const stoppedMsg: AiChatMessageRecord = {
            id: `stopped-${Date.now()}`,
            scopeKey,
            role: "assistant",
            content: `${partialStream}\n\n*(Stopped)*`,
            actions: [],
            createdAt: Date.now(),
          };
          setMessages((prev) => [...prev, stoppedMsg]);
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
          setInput(text);
        }
        return;
      }

      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));

      const netFail = err?.code === "OFFLINE" || isClientNetworkFailure(err);
      if (netFail) {
        markOfflineInClient(
          typeof navigator !== "undefined" && !navigator.onLine ? "browser-offline" : "no-internet"
        );
        void connectivity.recheck();
      }

      const isRateLimit = err?.code === "RATE_LIMIT";
      const refreshLabel = isRateLimit
        ? formatRefreshLabel(err?.resetsAt, err?.retryAfterSeconds, err?.limitType)
        : null;

      setFailedTurn({
        prompt: text,
        message:
          err?.code === "OFFLINE"
            ? err.message
            : netFail
              ? "Message failed because the internet connection is offline or dropped mid-request. Your 3D anatomy models, Explore/Learn/Test modes, notes, and saved chat history still work offline."
              : err?.message || "Could not reach KORA AI",
        isOffline: netFail,
        isRateLimit,
        refreshLabel,
      });
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setSending(false);
    }
  };

  const handleRegenerate = () => {
    if (sending) return;
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser) {
      void handleSend(lastUser.content);
    }
  };

  const handleCopyMessage = (msg: AiChatMessageRecord) => {
    void navigator.clipboard?.writeText(msg.content);
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1600);
  };

  const handleSpeakMessage = (msg: AiChatMessageRecord) => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") return;
    if (speakingId === msg.id) {
      synth.cancel();
      setSpeakingId(null);
      return;
    }
    synth.cancel();
    const script = buildSpokenScript(msg);
    if (!script) return;
    const utter = new SpeechSynthesisUtterance(script);
    const voices = synth.getVoices?.() || [];
    const preferredVoice = voices.find(
      (v) =>
        /^en/i.test(v.lang) &&
        /aria|jenny|samantha|google us english|natural/i.test(v.name)
    );
    if (preferredVoice) utter.voice = preferredVoice;
    utter.rate = 1.02;
    utter.onend = () => setSpeakingId((cur) => (cur === msg.id ? null : cur));
    utter.onerror = () => setSpeakingId((cur) => (cur === msg.id ? null : cur));
    setSpeakingId(msg.id);
    synth.speak(utter);
  };

  const handleQuizUpdated = (updatedMsg: AiChatMessageRecord) => {
    setMessages((prev) => {
      const next = prev.map((m) => (m.id === updatedMsg.id ? updatedMsg : m));
      writeCachedHistory(scopeKey, next);
      return next;
    });
    void queryClient.invalidateQueries({ queryKey: ["/api/tests/results"] });
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await fetch(`/api/ai/memory/${encodeURIComponent(id)}`, { method: "DELETE" });
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch {
      // ignore
    }
  };

  const handleClear = async () => {
    const now = Date.now();
    window.speechSynthesis?.cancel();
    setSpeakingId(null);
    writeClearedAt(scopeKey, now);
    writeCachedHistory(scopeKey, []);
    setMessages([]);
    setConfirmClear(false);
    window.dispatchEvent(new CustomEvent(AI_SYNC_EVENT, { detail: { scopeKey } }));
    try {
      await fetch(`/api/ai/history/${encodeURIComponent(scopeKey)}`, { method: "DELETE" });
    } catch {
      // ignore
    }
  };

  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className={`fixed inset-0 z-[90] ${open ? "" : "pointer-events-none"}`}>
      <div
        className={`fixed inset-0 bg-slate-950/25 backdrop-blur-[1px] transition-opacity duration-200 ease-out ${
          visible ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        style={
          vv.keyboardOpen
            ? {
                isolation: "isolate",
                top: `${vv.offsetTop}px`,
                height: `${vv.height}px`,
                transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
              }
            : {
                isolation: "isolate",
                transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
              }
        }
        onTouchStart={drawerSwipe.onTouchStart}
        onTouchEnd={drawerSwipe.onTouchEnd}
        className={`fixed right-0 z-[91] ${vv.keyboardOpen ? "" : "inset-y-0"} bg-card/95 sm:bg-card/90 backdrop-blur-2xl sm:border-l border-border/80 sm:rounded-l-2xl shadow-2xl flex flex-col text-foreground transition-[transform,opacity,width] duration-300 ${
          visible ? "translate-x-0 opacity-100" : "translate-x-full opacity-0"
        } ${
          expanded ? "w-full sm:w-[min(740px,96vw)]" : "w-full sm:w-[min(460px,92vw)]"
        }`}
        aria-label="KORA"
      >
      {/* Header */}
      <div className="px-3.5 sm:px-4 pt-[calc(env(safe-area-inset-top,0px)+12px)] pb-3 border-b border-border/70 bg-card/75 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-sm font-bold tracking-tight leading-tight">KORA</h2>
          <p className="text-[11.5px] text-muted-foreground truncate">
            {liveCtx.selectedName
              ? `${liveCtx.moduleTitle} · ${liveCtx.selectedName}`
              : liveCtx.moduleTitle
                ? `${liveCtx.moduleTitle} · ${liveCtx.sectionLabel || "Explore"}`
                : "Tables, equations, interactive quizzes & 3D control"}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowResults((v) => !v);
              setShowMemory(false);
              setConfirmClear(false);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium transition-colors ${
              showResults
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
            title="View your completed test & quiz results"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Results</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowMemory((v) => !v);
              setShowResults(false);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium transition-colors ${
              showMemory
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
            title="View what Kora remembers about you"
          >
            <Brain className="w-3.5 h-3.5" />
            <span>{memories.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="hidden sm:inline-flex p-2 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            title={expanded ? "Compact width" : "Expand width for tables & quizzes"}
            aria-label={expanded ? "Compact width" : "Expand width"}
          >
            {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setConfirmClear((v) => !v);
                setShowMemory(false);
                setShowResults(false);
              }}
              className={`p-2 rounded-full transition-colors ${
                confirmClear
                  ? "bg-destructive/15 text-destructive"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
              title="Clear conversation"
              aria-label="Clear conversation"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setConfirmClear(false);
              onClose();
            }}
            className="p-2 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            aria-label="Close KORA"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Delete Chat Confirmation Banner */}
      {confirmClear && (
        <div className="px-4 py-2.5 border-b border-destructive/25 bg-destructive/5 flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs font-medium text-foreground">
            Delete this chat history? This cannot be undone.
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-border bg-background hover:bg-muted transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleClear()}
              className="px-3 py-1 rounded-full text-[11px] font-semibold bg-destructive text-destructive-foreground hover:opacity-90 transition-opacity"
            >
              Delete Chat
            </button>
          </div>
        </div>
      )}

      {/* Completed Test & Quiz Results Panel */}
      {showResults && (
        <div className="px-4 py-3 border-b border-border bg-muted/35 space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Your Test & Quiz Results
            </span>
          </div>
          <TestResultsPanel
            compact
            moduleId={liveCtx.moduleId}
            onFocusStructure={(slug, key) =>
              onExecuteAction({
                moduleSlug: slug,
                moduleTitle: slug,
                structureKey: key,
                reason: `Inspect ${key} in 3D`,
                autoExecute: true,
              })
            }
            onAskKoraReview={(test: TestResultRecord) => {
              setShowResults(false);
              const missed = test.details
                .filter((d) => d.status === "incorrect" || d.status === "partial")
                .slice(0, 6)
                .map((d) => `${d.question} (my answer: "${d.userAnswer}", expected: "${d.correctAnswer}")`)
                .join("; ");
              const prompt = missed
                ? `Review my test "${test.title}" (${test.score}/${test.total}, ${test.percentage}%) and help me understand the items I missed: ${missed}`
                : `Review my test "${test.title}" (${test.score}/${test.total}, ${test.percentage}%) and suggest what to tackle next.`;
              void handleSend(prompt);
            }}
          />
        </div>
      )}

      {/* Saved Student Memory Panel */}
      {showMemory && (
        <div className="px-4 py-3 border-b border-border bg-muted/35 space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Kora Memory (Saved in kora.db)
            </span>
          </div>
          {memories.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nothing saved yet. Tell Kora your study year, target exam, or topics you find tricky and she’ll remember them across sessions.
            </p>
          ) : (
            <ul className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
              {memories.map((mem) => (
                <li
                  key={mem.id}
                  className="flex items-start justify-between gap-2 text-xs bg-background/80 border border-border/70 rounded-lg px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <span className="text-[10px] font-semibold uppercase text-primary mr-1.5">
                      {mem.category}
                    </span>
                    <span className="text-foreground/90">{mem.fact}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMemory(mem.id)}
                    className="text-muted-foreground hover:text-destructive shrink-0 p-0.5"
                    aria-label="Forget fact"
                    title="Forget"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Offline Connectivity Banner */}
      {(!connectivity.internetOnline || !connectivity.serverReachable) && (
        <div
          className={`mx-4 mt-3 p-3 rounded-xl border space-y-2 shrink-0 ${
            !connectivity.serverReachable
              ? "bg-destructive/10 border-destructive/25 text-destructive"
              : "bg-amber-50/90 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200"
          }`}
        >
          <div className="flex items-start gap-2 text-xs">
            <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1 flex-1 min-w-0">
              <p className="font-semibold">
                {!connectivity.serverReachable
                  ? "Local KORA Server Unreachable"
                  : connectivity.lieFi
                    ? "Connected to Network — No Internet"
                    : "You Are Offline"}
              </p>
              <p className="opacity-90 leading-relaxed">
                {!connectivity.serverReachable
                  ? "Saved chats and AI responses cannot load until the local KORA server reconnects."
                  : "KORA AI replies, typed-answer grading, and web search need an internet connection. Your 3D anatomy models, Explore/Learn/Test modes, notes, and saved chat history still work offline."}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={connectivity.checking}
            onClick={() => void connectivity.recheck()}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/5 hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15 text-xs font-semibold disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${connectivity.checking ? "animate-spin" : ""}`} />
            <span>{connectivity.checking ? "Checking…" : "Check connection"}</span>
          </button>
        </div>
      )}

      {/* Missing API Key Banner */}
      {status && !status.configured && (
        <div className="mx-4 mt-3 p-3.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2 shrink-0">
          <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">Gemini API Key Needed</p>
              {status.hosted ? (
                <p className="opacity-90 leading-relaxed">
                  Add <code className="px-1 py-0.5 rounded bg-black/5">GEMINI_API_KEY</code> in Vercel → Project Settings → Environment Variables (Production &amp; Preview), redeploy once, then click Check Key.
                </p>
              ) : (
                <p className="opacity-90 leading-relaxed">
                  Paste your key into <code className="px-1 py-0.5 rounded bg-black/5">GEMINI_API_KEY=...</code> inside your <code className="px-1 py-0.5 rounded bg-black/5">.env</code> file, then click Check Key.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void checkStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-900/10 hover:bg-amber-900/15 text-xs font-semibold text-amber-900 dark:text-amber-200"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Check Key</span>
          </button>
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {historyLoading && messages.length === 0 && !sending && (
          <div className="flex flex-col items-center justify-center py-16 gap-2.5 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
            <span className="text-xs font-medium">Loading conversation…</span>
          </div>
        )}

        {!historyLoading && messages.length === 0 && !sending && !failedTurn && (
          <div className="space-y-4 pt-2">
            <div className="p-4 rounded-2xl bg-muted/50 border border-border/70 space-y-1.5">
              <p className="text-xs font-semibold text-primary">KORA AI Study Suite</p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Ask for comparison tables, KaTeX physiology equations, interactive MCQ or typed recall quizzes with Kora grading, or live 3D anatomical navigation.
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-1">
                Try asking
              </p>
              {quickPrompts.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSend(q)}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl border border-border bg-background hover:border-primary/40 hover:bg-primary/5 text-xs font-medium text-foreground/90 transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`kora-msg-enter group flex flex-col gap-2 ${m.role === "user" ? "items-end" : "items-start"}`}
          >
            {m.role === "user" ? (
              <div className="flex flex-col items-end gap-1 max-w-[86%]">
                <div className="rounded-2xl rounded-br-md px-4 py-2.5 bg-primary text-primary-foreground text-[13.5px] shadow-xs">
                  <p className="leading-relaxed whitespace-pre-wrap">{m.content}</p>
                </div>
                <div className="flex items-center gap-0.5 px-1 text-muted-foreground opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={() => handleCopyMessage(m)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] hover:bg-muted hover:text-foreground transition-colors"
                    title="Copy prompt"
                  >
                    {copiedId === m.id ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedId === m.id ? "Copied" : "Copy"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInput(m.content);
                      textareaRef.current?.focus();
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] hover:bg-muted hover:text-foreground transition-colors"
                    title="Edit in message box"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="w-full py-0.5">
                <MarkdownRichContent
                  text={m.content}
                  onNavigateKoraLink={(slug, key) =>
                    onExecuteAction({
                      moduleSlug: slug,
                      moduleTitle: slug,
                      structureKey: key,
                      reason: `Inspect ${key || slug} in 3D`,
                      autoExecute: true,
                    })
                  }
                />
              </div>
            )}

            {m.role === "assistant" && m.sportsWidgets && m.sportsWidgets.length > 0 && (
              <div className="w-full space-y-2.5">
                {m.sportsWidgets.map((w) => (
                  <AiSportsBoard
                    key={w.id}
                    widget={w}
                    onAskFollowup={(prompt) => void handleSend(prompt)}
                  />
                ))}
              </div>
            )}

            {m.role === "assistant" && m.quiz && (
              <AiQuizCard
                messageId={m.id}
                quiz={m.quiz}
                onQuizUpdated={handleQuizUpdated}
                onExecuteAction={onExecuteAction}
                onAskFollowup={(prompt) => void handleSend(prompt)}
              />
            )}

            {m.role === "assistant" && m.actions && m.actions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 max-w-[96%]">
                {m.actions.map((act, idx) => (
                  <button
                    key={`${act.moduleSlug}-${act.structureKey || "mod"}-${idx}`}
                    type="button"
                    onClick={() => onExecuteAction(act)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-600 hover:text-white transition-colors"
                    title={act.reason}
                  >
                    <Box className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate max-w-[230px]">
                      {act.structureName ? `${act.structureName} · ${act.moduleTitle}` : `Open ${act.moduleTitle}`}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {m.role === "assistant" && (
              <div className="w-full space-y-1">
                <div className="flex flex-wrap items-center gap-1 px-1 text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => handleCopyMessage(m)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-muted hover:text-foreground transition-colors"
                    title="Copy response"
                  >
                    {copiedId === m.id ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedId === m.id ? "Copied" : "Copy"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSpeakMessage(m)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-muted hover:text-foreground transition-colors"
                    title={speakingId === m.id ? "Stop reading" : "Read aloud"}
                  >
                    {speakingId === m.id ? (
                      <Square className="w-3 h-3 text-primary" />
                    ) : (
                      <Volume2 className="w-3 h-3" />
                    )}
                    <span>{speakingId === m.id ? "Stop" : "Listen"}</span>
                  </button>
                  {m.id === lastAssistantId && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={handleRegenerate}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-muted hover:text-foreground transition-colors disabled:opacity-40"
                      title="Regenerate response"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Regenerate</span>
                    </button>
                  )}

                  {m.citations && m.citations.length > 0 && (() => {
                    const uniqueFavs: GroundingFavicon[] = [];
                    for (const c of m.citations) {
                      const d = resolveCitationDomain(c);
                      const siteName = resolveCitationSiteName(c);
                      const src = resolveCitationFavicon(c);
                      if (d && !uniqueFavs.some((f) => f.domain === d)) {
                        uniqueFavs.push({ domain: d, siteName, iconUrl: src });
                      }
                    }
                    const isOpen = openSourcesId === m.id;
                    const primarySite = uniqueFavs[0]?.siteName || uniqueFavs[0]?.domain || "Sources";
                    const pillLabel =
                      uniqueFavs.length === 1
                        ? primarySite
                        : uniqueFavs.length === 2
                          ? `${uniqueFavs[0].siteName || uniqueFavs[0].domain}, ${uniqueFavs[1].siteName || uniqueFavs[1].domain}`
                          : `${primarySite} + ${uniqueFavs.length - 1}`;
                    return (
                      <button
                        type="button"
                        onClick={() => setOpenSourcesId((cur) => (cur === m.id ? null : m.id))}
                        className={`ml-auto inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-colors ${
                          isOpen
                            ? "border-primary/40 bg-primary/10 text-foreground"
                            : "border-border/80 bg-background/75 text-foreground/85 hover:bg-muted"
                        }`}
                        title={`Sources: ${uniqueFavs.map((f) => f.siteName || f.domain).join(", ")}`}
                      >
                        <FaviconStack favicons={uniqueFavs} />
                        <span className="truncate max-w-[165px]">{pillLabel}</span>
                      </button>
                    );
                  })()}
                </div>

                {m.citations && m.citations.length > 0 && openSourcesId === m.id && (
                  <ChatGptSourcesPanel citations={m.citations} />
                )}
              </div>
            )}
          </div>
        ))}

        {sending && (
          <div className="flex flex-col gap-2 items-start w-full">
            {!streamingText && (
              <div className="w-full space-y-1.5 py-1">
                {activityLog.slice(0, -1).map((step, i) => (
                  <div
                    key={`${step.label}-${i}`}
                    className="flex items-center gap-2 text-[12px] text-muted-foreground/80"
                  >
                    <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                    {step.favicons && step.favicons.length > 0 && (
                      <FaviconStack favicons={step.favicons} />
                    )}
                    <span className="truncate max-w-[330px]">{step.label}</span>
                  </div>
                ))}
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-foreground kora-gpt-circle shrink-0" />
                  {(liveStatus?.favicons || activityLog[activityLog.length - 1]?.favicons) && (
                    <FaviconStack
                      favicons={
                        (liveStatus?.favicons ||
                          activityLog[activityLog.length - 1]?.favicons ||
                          []) as GroundingFavicon[]
                      }
                    />
                  )}
                  <span className="text-[13px] font-medium kora-gpt-shimmer truncate max-w-[310px]">
                    {liveStatus?.label ||
                      activityLog[activityLog.length - 1]?.label ||
                      "Thinking…"}
                  </span>
                </div>
              </div>
            )}
            {streamingText && (
              <div className="w-full py-0.5 space-y-2">
                <MarkdownRichContent text={streamingText} />
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-foreground kora-gpt-circle inline-block" />
                  {liveStatus && (
                    <>
                      {liveStatus.favicons && liveStatus.favicons.length > 0 && (
                        <FaviconStack favicons={liveStatus.favicons} />
                      )}
                      <span className="text-[12px] font-medium kora-gpt-shimmer truncate max-w-[280px]">
                        {liveStatus.label}
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {failedTurn && !sending && (
          <div className="kora-msg-enter flex flex-col gap-2 items-start w-full">
            <div className="flex flex-col items-end w-full">
              <div className="max-w-[86%] rounded-2xl rounded-br-md px-4 py-2.5 bg-primary/85 text-primary-foreground text-[13.5px] shadow-xs">
                <p className="leading-relaxed whitespace-pre-wrap">{failedTurn.prompt}</p>
              </div>
            </div>
            <div
              className={`w-full p-3.5 rounded-2xl border text-xs space-y-2 ${
                failedTurn.isOffline || failedTurn.isRateLimit
                  ? "bg-amber-50/90 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200"
                  : "bg-destructive/10 border-destructive/20 text-destructive"
              }`}
            >
              <div className="flex items-start gap-2">
                {failedTurn.isOffline ? (
                  <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 flex-1 min-w-0">
                  <p className="font-semibold">
                    {failedTurn.isOffline
                      ? "Couldn’t send — No internet connection"
                      : failedTurn.isRateLimit
                        ? "You’ve reached your AI limit"
                        : "Message failed"}
                  </p>
                  <p className="leading-relaxed opacity-95">{failedTurn.message}</p>
                  {failedTurn.refreshLabel && (
                    <p className="inline-flex items-center px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[11px] font-medium">
                      {failedTurn.refreshLabel}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void handleSend(failedTurn.prompt)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-background border border-border text-foreground font-semibold hover:bg-muted transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFailedTurn(null)}
                  className="px-2.5 py-1 rounded-full text-[11px] opacity-80 hover:opacity-100"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive">
            {error}
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className={`px-3 pt-2 border-t border-border/70 bg-card/75 backdrop-blur-md shrink-0 space-y-1.5 ${
          vv.keyboardOpen ? "pb-2" : "pb-[calc(env(safe-area-inset-bottom,0px)+8px)]"
        }`}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!sending) {
                  void handleSend();
                }
              }
            }}
            placeholder={
              liveCtx.selectedName
                ? `Ask about ${liveCtx.selectedName}…`
                : "Ask KORA anything…"
            }
            className="no-scrollbar flex-1 min-w-0 max-h-[130px] py-2.5 px-4 rounded-2xl bg-muted/60 border border-border text-[16px] sm:text-sm focus:outline-none focus:border-primary focus:bg-background transition-colors resize-none leading-relaxed"
          />
          {sending ? (
            <button
              type="button"
              onClick={handleStopGenerating}
              className="w-10 h-10 rounded-full bg-foreground text-background flex items-center justify-center shrink-0 hover:opacity-90 transition-opacity"
              aria-label="Stop generating"
              title="Stop generating"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 hover:opacity-95 disabled:opacity-35 transition-opacity"
              aria-label="Send message"
              title="Send message"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.4]" />
            </button>
          )}
        </div>

        {!vv.keyboardOpen && (
          <div className="hidden sm:flex items-center justify-between px-1">
            <span className="text-[10.5px] text-muted-foreground">Enter to send · Shift+Enter newline</span>
            <span className="text-[10.5px] text-muted-foreground">Esc to close</span>
          </div>
        )}
      </form>
      </aside>
    </div>,
    document.body
  );
}
