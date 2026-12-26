import { useMemo, useState } from "react";
import { Calendar, ExternalLink, MapPin, Tv, Trophy } from "lucide-react";
import type { AiSportsGame, AiSportsTeam, AiSportsWidget } from "@shared/schema";

function TeamBadge({ team }: { team: AiSportsTeam }) {
  const [imgErr, setImgErr] = useState(false);
  if (team.logoUrl && !imgErr) {
    return (
      <img
        src={team.logoUrl}
        alt={team.abbr}
        onError={() => setImgErr(true)}
        className="w-6 h-6 rounded-full object-contain bg-white border border-border/60 p-0.5 shrink-0"
        loading="lazy"
      />
    );
  }
  return (
    <span
      className="w-6 h-6 rounded-full flex items-center justify-center text-[9.5px] font-bold text-white shrink-0 border border-black/10"
      style={{ backgroundColor: team.color || "#0f766e" }}
    >
      {team.abbr.slice(0, 3)}
    </span>
  );
}

function formatGameWhen(g: AiSportsGame): string {
  if (g.statusState === "live" || g.statusState === "post") {
    return g.statusText;
  }
  if (g.dateIso) {
    const d = new Date(g.dateIso);
    if (!Number.isNaN(d.getTime())) {
      const dateStr = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      const timeStr = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      return `${dateStr} · ${timeStr}`;
    }
  }
  return g.statusText;
}

function GameCard({
  game,
  onAskGame,
}: {
  game: AiSportsGame;
  onAskGame?: (prompt: string) => void;
}) {
  const showScore = game.statusState !== "pre" && (game.away.score !== undefined || game.home.score !== undefined);
  const whenLabel = formatGameWhen(game);

  return (
    <div className="rounded-xl border border-border/80 bg-background/85 px-3 py-2.5 flex flex-col gap-2 hover:border-primary/35 transition-colors">
      <div className="flex items-center justify-between gap-2 text-[10.5px]">
        <span
          className={`inline-flex items-center gap-1 font-semibold px-1.5 py-0.5 rounded-full ${
            game.statusState === "live"
              ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
              : game.statusState === "pre"
                ? "bg-primary/10 text-primary"
                : "bg-muted text-muted-foreground"
          }`}
        >
          {game.statusState === "live" && (
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
          )}
          <span className="truncate max-w-[155px]">{whenLabel}</span>
        </span>
        {game.broadcast && (
          <span className="inline-flex items-center gap-1 text-muted-foreground truncate max-w-[90px]">
            <Tv className="w-2.5 h-2.5 shrink-0" />
            <span className="truncate">{game.broadcast}</span>
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        {[game.away, game.home].map((team, idx) => (
          <div key={`${game.id}-${idx}`} className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <TeamBadge team={team} />
              <div className="min-w-0">
                <p
                  className={`text-[12.5px] leading-tight truncate ${
                    game.statusState === "post" && team.winner
                      ? "font-bold text-foreground"
                      : game.statusState === "post" && game.away.winner !== game.home.winner
                        ? "font-medium text-muted-foreground"
                        : "font-semibold text-foreground"
                  }`}
                >
                  {team.shortName || team.name}
                </p>
                {team.record && (
                  <p className="text-[10px] text-muted-foreground leading-tight tabular-nums">
                    {team.record}
                  </p>
                )}
              </div>
            </div>
            {showScore ? (
              <span
                className={`text-[14px] tabular-nums ${
                  game.statusState === "post" && team.winner
                    ? "font-bold text-foreground"
                    : "font-semibold text-foreground/80"
                }`}
              >
                {team.score ?? "—"}
              </span>
            ) : (
              <span className="text-[10.5px] font-medium text-muted-foreground uppercase">
                {idx === 0 ? "Away" : "Home"}
              </span>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50 text-[10.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1 truncate">
          {game.venue ? (
            <>
              <MapPin className="w-2.5 h-2.5 shrink-0" />
              <span className="truncate">{game.venue}</span>
            </>
          ) : (
            <>
              <Calendar className="w-2.5 h-2.5 shrink-0" />
              <span>{game.statusState === "pre" ? "Scheduled" : "Completed"}</span>
            </>
          )}
        </span>
        {onAskGame && (
          <button
            type="button"
            onClick={() =>
              onAskGame(
                `Give me key stats, players to watch, and context for ${game.away.name} at ${game.home.name}.`
              )
            }
            className="text-primary font-medium hover:underline shrink-0"
          >
            Stats →
          </button>
        )}
      </div>
    </div>
  );
}

export function AiSportsBoard({
  widget,
  onAskFollowup,
}: {
  widget: AiSportsWidget;
  onAskFollowup?: (prompt: string) => void;
}) {
  const games = widget.games || [];
  const tables = widget.tables || [];

  const hasLive = games.some((g) => g.statusState === "live");
  const hasUpcoming = games.some((g) => g.statusState === "pre");
  const hasPost = games.some((g) => g.statusState === "post");

  const defaultTab: "games" | "upcoming" | "results" | "tables" =
    games.length > 0 ? "games" : "tables";
  const [tab, setTab] = useState<"games" | "upcoming" | "results" | "tables">(defaultTab);

  const visibleGames = useMemo(() => {
    if (tab === "upcoming") return games.filter((g) => g.statusState === "pre");
    if (tab === "results") return games.filter((g) => g.statusState !== "pre");
    return games;
  }, [games, tab]);

  return (
    <div className="w-full rounded-2xl border border-border/85 bg-card/85 backdrop-blur-md shadow-xs overflow-hidden">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-border/70 bg-muted/35 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-primary/12 text-primary shrink-0">
            <Trophy className="w-3 h-3" />
            <span>{widget.league}</span>
          </span>
          <div className="min-w-0">
            <h3 className="text-[12.5px] font-bold truncate leading-tight text-foreground">
              {widget.title}
            </h3>
            {widget.subtitle && (
              <p className="text-[10.5px] text-muted-foreground truncate leading-tight">
                {widget.subtitle}
              </p>
            )}
          </div>
        </div>
        {widget.sourceUrl && (
          <a
            href={widget.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground hover:text-primary transition-colors shrink-0"
          >
            <span>{widget.sourceDomain || "Source"}</span>
            <ExternalLink className="w-2.5 h-2.5" />
          </a>
        )}
      </div>

      {/* Filter Tabs */}
      {(games.length > 0 || tables.length > 0) && (
        <div className="px-3 py-1.5 border-b border-border/60 bg-background/60 flex items-center gap-1 overflow-x-auto no-scrollbar">
          {games.length > 0 && (
            <button
              type="button"
              onClick={() => setTab("games")}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                tab === "games"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              All Games ({games.length})
            </button>
          )}
          {hasUpcoming && (
            <button
              type="button"
              onClick={() => setTab("upcoming")}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                tab === "upcoming"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              Upcoming
            </button>
          )}
          {(hasLive || hasPost) && (
            <button
              type="button"
              onClick={() => setTab("results")}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                tab === "results"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {hasLive ? "Live & Final" : "Scores"}
            </button>
          )}
          {tables.length > 0 && (
            <button
              type="button"
              onClick={() => setTab("tables")}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors ${
                tab === "tables"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              Standings & Stats ({tables.length})
            </button>
          )}
        </div>
      )}

      {/* Body */}
      <div className="p-3 space-y-3">
        {tab !== "tables" && visibleGames.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[340px] overflow-y-auto pr-0.5">
            {visibleGames.map((g) => (
              <GameCard key={g.id} game={g} onAskGame={onAskFollowup} />
            ))}
          </div>
        )}

        {(tab === "tables" || (visibleGames.length === 0 && tables.length > 0)) && (
          <div className="space-y-3">
            {tables.map((tbl, tIdx) => (
              <div
                key={`${tbl.title}-${tIdx}`}
                className="rounded-xl border border-border/80 bg-background/80 overflow-hidden"
              >
                <div className="px-3 py-1.5 bg-muted/50 border-b border-border/70 text-[11.5px] font-semibold text-foreground">
                  {tbl.title}
                </div>
                <div className="overflow-x-auto max-h-[260px]">
                  <table className="w-full text-left border-collapse text-[11.5px]">
                    <thead className="bg-muted/40 text-muted-foreground sticky top-0">
                      <tr>
                        {tbl.columns.map((col, cIdx) => (
                          <th
                            key={cIdx}
                            className={`px-2.5 py-1.5 font-semibold whitespace-nowrap ${
                              cIdx > 0 ? "text-right" : ""
                            }`}
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50">
                      {tbl.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-muted/35 transition-colors">
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className={`px-2.5 py-1.5 whitespace-nowrap tabular-nums ${
                                cIdx === 0 ? "font-medium text-foreground" : "text-right text-muted-foreground"
                              }`}
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

