import { randomUUID } from 'crypto';
import type {
  AiCitation,
  AiSportsGame,
  AiSportsTable,
  AiSportsTeam,
  AiSportsWidget,
} from '../../shared/schema';
import { buildFaviconUrl, type GroundingStatusEmitter } from './webGrounding';
import { isNetworkError } from './connectivity';

interface LeagueConfig {
  code: string;
  label: string;
  sportPath: string;
  espnPageUrl: string;
  aliases: string[];
}

const LEAGUES: LeagueConfig[] = [
  {
    code: 'NBA',
    label: 'NBA Basketball',
    sportPath: 'basketball/nba',
    espnPageUrl: 'https://www.espn.com/nba/scoreboard',
    aliases: ['nba', 'basketball'],
  },
  {
    code: 'WNBA',
    label: 'WNBA',
    sportPath: 'basketball/wnba',
    espnPageUrl: 'https://www.espn.com/wnba/scoreboard',
    aliases: ['wnba'],
  },
  {
    code: 'NCAAM',
    label: 'NCAA Men’s Basketball',
    sportPath: 'basketball/mens-college-basketball',
    espnPageUrl: 'https://www.espn.com/mens-college-basketball/scoreboard',
    aliases: ['ncaa basketball', 'ncaam', 'march madness', 'college basketball'],
  },
  {
    code: 'NFL',
    label: 'NFL Football',
    sportPath: 'football/nfl',
    espnPageUrl: 'https://www.espn.com/nfl/scoreboard',
    aliases: ['nfl', 'american football', 'super bowl'],
  },
  {
    code: 'NCAAF',
    label: 'NCAA College Football',
    sportPath: 'football/college-football',
    espnPageUrl: 'https://www.espn.com/college-football/scoreboard',
    aliases: ['ncaaf', 'college football'],
  },
  {
    code: 'EPL',
    label: 'Premier League',
    sportPath: 'soccer/eng.1',
    espnPageUrl: 'https://www.espn.com/soccer/scoreboard/_/league/eng.1',
    aliases: ['epl', 'premier league', 'english premier league', 'soccer', 'football'],
  },
  {
    code: 'UCL',
    label: 'UEFA Champions League',
    sportPath: 'soccer/uefa.champions',
    espnPageUrl: 'https://www.espn.com/soccer/scoreboard/_/league/uefa.champions',
    aliases: ['ucl', 'champions league', 'uefa champions league'],
  },
  {
    code: 'LALIGA',
    label: 'La Liga',
    sportPath: 'soccer/esp.1',
    espnPageUrl: 'https://www.espn.com/soccer/scoreboard/_/league/esp.1',
    aliases: ['la liga', 'laliga', 'spanish league'],
  },
  {
    code: 'SERIEA',
    label: 'Serie A',
    sportPath: 'soccer/ita.1',
    espnPageUrl: 'https://www.espn.com/soccer/scoreboard/_/league/ita.1',
    aliases: ['serie a', 'italian soccer'],
  },
  {
    code: 'BUNDESLIGA',
    label: 'Bundesliga',
    sportPath: 'soccer/ger.1',
    espnPageUrl: 'https://www.espn.com/soccer/scoreboard/_/league/ger.1',
    aliases: ['bundesliga', 'german soccer'],
  },
  {
    code: 'MLS',
    label: 'MLS',
    sportPath: 'soccer/usa.1',
    espnPageUrl: 'https://www.espn.com/soccer/scoreboard/_/league/usa.1',
    aliases: ['mls', 'major league soccer'],
  },
  {
    code: 'NHL',
    label: 'NHL Hockey',
    sportPath: 'hockey/nhl',
    espnPageUrl: 'https://www.espn.com/nhl/scoreboard',
    aliases: ['nhl', 'hockey'],
  },
  {
    code: 'MLB',
    label: 'MLB Baseball',
    sportPath: 'baseball/mlb',
    espnPageUrl: 'https://www.espn.com/mlb/scoreboard',
    aliases: ['mlb', 'baseball'],
  },
  {
    code: 'F1',
    label: 'Formula 1',
    sportPath: 'racing/f1',
    espnPageUrl: 'https://www.espn.com/f1/scoreboard',
    aliases: ['f1', 'formula 1', 'formula one'],
  },
  {
    code: 'UFC',
    label: 'UFC / MMA',
    sportPath: 'mma/ufc',
    espnPageUrl: 'https://www.espn.com/mma/scoreboard',
    aliases: ['ufc', 'mma'],
  },
];

function resolveLeagueConfig(leagueInput?: string): LeagueConfig | null {
  const q = (leagueInput || '').trim().toLowerCase();
  if (!q) return LEAGUES[0];
  for (const l of LEAGUES) {
    if (l.code.toLowerCase() === q || l.label.toLowerCase() === q) return l;
    if (l.aliases.some((a) => q.includes(a))) return l;
  }
  return null;
}

function formatYyyymmdd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function getTargetDateParams(dayRange: 'today' | 'upcoming' | 'recent' | 'week'): string[] {
  const now = new Date();
  const offsets =
    dayRange === 'recent'
      ? [-2, -1, 0]
      : dayRange === 'upcoming'
        ? [0, 1, 2]
        : dayRange === 'week'
          ? [0, 1, 2, 3, 4]
          : [-1, 0, 1];

  return offsets.map((off) => {
    const d = new Date(now);
    d.setDate(now.getDate() + off);
    return formatYyyymmdd(d);
  });
}

function mapCompetitor(c: any): AiSportsTeam {
  const team = c?.team || {};
  const displayName = String(team.displayName || team.name || c?.athlete?.displayName || 'TBD');
  const shortName = String(team.shortDisplayName || team.name || displayName);
  const abbr = String(team.abbreviation || shortName.slice(0, 3).toUpperCase());
  const rawScore = c?.score;
  const score =
    rawScore !== undefined && rawScore !== null && String(rawScore).trim() !== ''
      ? String(typeof rawScore === 'object' ? rawScore.displayValue || rawScore.value || '' : rawScore)
      : undefined;
  const record = Array.isArray(c?.records) && c.records[0]?.summary ? String(c.records[0].summary) : undefined;
  return {
    name: displayName,
    shortName,
    abbr,
    score,
    record,
    logoUrl: typeof team.logo === 'string' ? team.logo : undefined,
    color: typeof team.color === 'string' ? `#${team.color.replace(/^#/, '')}` : undefined,
    winner: Boolean(c?.winner),
  };
}

function parseEspnStandingsTables(standingsJson: any, leagueCode: string): AiSportsTable[] {
  const tables: AiSportsTable[] = [];
  const children = Array.isArray(standingsJson?.children)
    ? standingsJson.children
    : standingsJson?.standings
      ? [standingsJson]
      : [];

  for (const child of children.slice(0, 2)) {
    const entries = Array.isArray(child?.standings?.entries) ? child.standings.entries : [];
    if (entries.length === 0) continue;

    const groupName = String(child?.name || child?.abbreviation || leagueCode);
    const statKeys =
      leagueCode === 'EPL' || leagueCode === 'UCL' || leagueCode === 'LALIGA' || leagueCode === 'SERIEA' || leagueCode === 'BUNDESLIGA' || leagueCode === 'MLS'
        ? ['gamesPlayed', 'wins', 'ties', 'losses', 'pointDifferential', 'points']
        : ['wins', 'losses', 'winPercent', 'gamesBehind', 'streak'];

    const colHeaders =
      leagueCode === 'EPL' || leagueCode === 'UCL' || leagueCode === 'LALIGA' || leagueCode === 'SERIEA' || leagueCode === 'BUNDESLIGA' || leagueCode === 'MLS'
        ? ['Team', 'GP', 'W', 'D', 'L', 'GD', 'PTS']
        : ['Team', 'W', 'L', 'PCT', 'GB', 'STRK'];

    const rows: string[][] = [];
    for (const entry of entries.slice(0, 12)) {
      const teamName = String(entry?.team?.shortDisplayName || entry?.team?.displayName || '');
      if (!teamName) continue;
      const statsMap = new Map<string, string>();
      if (Array.isArray(entry?.stats)) {
        for (const s of entry.stats) {
          if (s?.name) {
            statsMap.set(String(s.name), String(s.displayValue ?? s.value ?? '—'));
          }
        }
      }
      const vals = statKeys.map((k) => statsMap.get(k) || '—');
      rows.push([teamName, ...vals]);
    }

    if (rows.length > 0) {
      tables.push({
        title: `${groupName} Standings`,
        columns: colHeaders,
        rows,
      });
    }
  }
  return tables;
}

export async function fetchSportsScoreboard(
  params: {
    league?: string;
    team?: string;
    dayRange?: 'today' | 'upcoming' | 'recent' | 'week';
    includeStandings?: boolean;
  },
  collectedWidgets: AiSportsWidget[],
  collectedCitations: AiCitation[],
  emitStatus?: GroundingStatusEmitter
): Promise<Record<string, unknown>> {
  const cfg = resolveLeagueConfig(params.league);
  if (!cfg) {
    return {
      supported: false,
      note: `No direct scoreboard preset for "${params.league}". Use search_web to fetch schedules, scores, or standings for that sport, and pass results to render_sports_board.`,
    };
  }

  const dayRange = params.dayRange || 'today';
  const dateList = getTargetDateParams(dayRange);
  const standingsUrl = `https://site.api.espn.com/apis/v2/sports/${cfg.sportPath}/standings`;

  const espnFav = {
    domain: 'espn.com',
    siteName: 'ESPN',
    iconUrl: buildFaviconUrl('espn.com'),
  };
  emitStatus?.(`Reading ESPN · ${cfg.label}…`, [espnFav]);

  try {
    const scoreboardUrls = [
      ...dateList.map(
        (d) => `https://site.api.espn.com/apis/site/v2/sports/${cfg.sportPath}/scoreboard?dates=${d}`
      ),
      `https://site.api.espn.com/apis/site/v2/sports/${cfg.sportPath}/scoreboard`,
    ];

    const [sbSettled, stData] = await Promise.all([
      Promise.allSettled(
        scoreboardUrls.map((u) =>
          fetch(u, { signal: AbortSignal.timeout(4500) }).then((r) => (r.ok ? r.json() : null))
        )
      ),
      params.includeStandings
        ? fetch(standingsUrl, { signal: AbortSignal.timeout(4500) })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    const seenEventIds = new Set<string>();
    const events: any[] = [];
    for (const s of sbSettled) {
      if (s.status !== 'fulfilled' || !Array.isArray(s.value?.events)) continue;
      for (const ev of s.value.events) {
        const eid = String(ev?.id || '');
        if (!eid || seenEventIds.has(eid)) continue;
        seenEventIds.add(eid);
        events.push(ev);
      }
    }
    const teamQ = (params.team || '').trim().toLowerCase();

    const games: AiSportsGame[] = [];
    for (const ev of events) {
      const comp = ev?.competitions?.[0];
      const comps: any[] = Array.isArray(comp?.competitors) ? comp.competitors : [];
      if (comps.length < 2) continue;

      const homeRaw = comps.find((c) => c.homeAway === 'home') || comps[0];
      const awayRaw = comps.find((c) => c.homeAway === 'away') || comps[1];
      const home = mapCompetitor(homeRaw);
      const away = mapCompetitor(awayRaw);

      if (teamQ) {
        const hay = `${home.name} ${home.shortName} ${home.abbr} ${away.name} ${away.shortName} ${away.abbr}`.toLowerCase();
        if (!hay.includes(teamQ)) continue;
      }

      const st = ev?.status?.type || {};
      const stateRaw = String(st.state || 'pre');
      const statusState: 'live' | 'pre' | 'post' =
        stateRaw === 'in' ? 'live' : stateRaw === 'post' ? 'post' : 'pre';

      const statusText = String(st.shortDetail || st.description || 'Scheduled');
      const broadcasts = Array.isArray(comp?.broadcasts)
        ? comp.broadcasts
            .flatMap((b: any) => (Array.isArray(b?.names) ? b.names : []))
            .filter(Boolean)
            .slice(0, 2)
            .join(', ')
        : undefined;

      games.push({
        id: String(ev?.id || randomUUID()),
        statusState,
        statusText,
        dateIso: ev?.date ? String(ev.date) : undefined,
        venue: comp?.venue?.fullName ? String(comp.venue.fullName) : undefined,
        broadcast: broadcasts || undefined,
        away,
        home,
      });
    }

    // Prioritize live, then upcoming soonest, then recent finals
    const sortedGames = [
      ...games.filter((g) => g.statusState === 'live'),
      ...games.filter((g) => g.statusState === 'pre'),
      ...games.filter((g) => g.statusState === 'post').reverse(),
    ].slice(0, 14);

    const tables = stData ? parseEspnStandingsTables(stData, cfg.code) : [];

    if (sortedGames.length > 0 || tables.length > 0) {
      const todayPretty = new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      collectedWidgets.push({
        id: randomUUID(),
        league: cfg.code,
        title: `${cfg.label}${params.team ? ` · ${params.team}` : ''}`,
        subtitle: `Live, upcoming & recent scores · ${todayPretty}`,
        sourceDomain: 'espn.com',
        sourceUrl: cfg.espnPageUrl,
        games: sortedGames,
        tables,
      });
    }

    if (!collectedCitations.some((c) => c.url === cfg.espnPageUrl)) {
      collectedCitations.push({
        title: `${cfg.label} Scoreboard & Schedule — ESPN`,
        url: cfg.espnPageUrl,
        domain: 'espn.com',
        siteName: 'ESPN',
        faviconUrl: buildFaviconUrl('espn.com'),
        snippet: `Official ${cfg.label} scores, schedules, and standings retrieved ${new Date().toISOString().slice(0, 10)}.`,
      });
    }

    return {
      league: cfg.code,
      label: cfg.label,
      totalGames: sortedGames.length,
      games: sortedGames.map((g) => ({
        status: g.statusState,
        detail: g.statusText,
        dateIso: g.dateIso,
        matchup: `${g.away.name} (${g.away.record || '-'}) at ${g.home.name} (${g.home.record || '-'})`,
        score: g.statusState !== 'pre' ? `${g.away.abbr} ${g.away.score ?? '-'} – ${g.home.abbr} ${g.home.score ?? '-'}` : undefined,
        venue: g.venue,
        broadcast: g.broadcast,
      })),
      standingsTablesCount: tables.length,
      standingsPreview: tables.map((t) => ({ title: t.title, columns: t.columns, topRows: t.rows.slice(0, 6) })),
      note: 'A structured ChatGPT-style sports scoreboard card with games & standings is automatically rendered below your reply. Summarize the highlights, upcoming matchups, or stats cleanly without duplicating every raw row as bullet spam.',
    };
  } catch (err: any) {
    if (isNetworkError(err)) {
      return {
        offline: true,
        unavailable: true,
        note: 'Sports scoreboard lookup failed because there is no active internet connection.',
      };
    }
    return {
      unavailable: true,
      note: `Could not reach ESPN scoreboard for ${cfg.label}; try search_web instead.`,
    };
  }
}

