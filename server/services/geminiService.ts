import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI, Type, type Content, type FunctionDeclaration, type Part } from '@google/genai';
import type {
  AiChatMessageRecord,
  AiCitation,
  AiMemoryRecord,
  AiModelAction,
  AiQuizPayload,
  AiQuizQuestion,
  AiQuizQuestionResult,
  AiSportsGame,
  AiSportsTable,
  AiSportsWidget,
  StudioAiContext,
  TestResultDetailItem,
  TestResultRecord,
} from '../../shared/schema';
import {
  getCatalogStructure,
  listCatalogModules,
  searchCatalogStructures,
} from './anatomyCatalog';
import { storage } from '../storage';
import {
  checkInternetAccess,
  isNetworkError,
  markInternetOfflineCache,
  type ConnectivityReason,
} from './connectivity';
import {
  buildFaviconUrl,
  extractDomain,
  readWebpage,
  resolveSiteName,
  searchBroadOpenWeb,
  type GroundingFaviconItem,
} from './webGrounding';
import { fetchSportsScoreboard } from './sportsData';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'];

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
}

function readDotEnv(): Record<string, string> {
  const candidates = [
    path.join(process.cwd(), '.env'),
    path.join(process.cwd(), '.env.local'),
  ];
  const merged: Record<string, string> = {};
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      try {
        const parsed = dotenv.parse(fs.readFileSync(file, 'utf8'));
        Object.assign(merged, parsed);
      } catch {
        // ignore parse errors on partial edits
      }
    }
  }
  return merged;
}

const KEY_ENV_NAMES = [
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GOOGLE_API_KEY',
  'VITE_GEMINI_API_KEY',
  'NEXT_PUBLIC_GEMINI_API_KEY',
  'GEMINI_KEY',
];

function readProcessApiKey(): string {
  for (const name of KEY_ENV_NAMES) {
    const val = cleanEnvValue(process.env[name]);
    if (val) return val;
  }
  for (const [k, v] of Object.entries(process.env)) {
    const upper = k.trim().toUpperCase();
    if (KEY_ENV_NAMES.includes(upper)) {
      const val = cleanEnvValue(v);
      if (val) return val;
    }
  }
  return '';
}

export function getGeminiStatus(): {
  configured: boolean;
  model: string;
  source: 'env' | 'dotenv' | 'missing';
  hosted: boolean;
} {
  const isHostedEnv = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const fileEnv = isHostedEnv ? {} : readDotEnv();
  const envKey = readProcessApiKey();
  const fileKey = cleanEnvValue(
    fileEnv.GEMINI_API_KEY ||
      fileEnv.GOOGLE_GENERATIVE_AI_API_KEY ||
      fileEnv.GOOGLE_API_KEY ||
      fileEnv.VITE_GEMINI_API_KEY ||
      ''
  );
  // In hosted Vercel deployments, always use Vercel Environment Variables; locally allow hot-reloading .env edits
  const apiKey = isHostedEnv ? envKey : (fileKey || envKey);
  const model =
    cleanEnvValue(
      isHostedEnv
        ? process.env.GEMINI_MODEL || fileEnv.GEMINI_MODEL
        : fileEnv.GEMINI_MODEL || process.env.GEMINI_MODEL
    ) || DEFAULT_MODEL;
  const source = isHostedEnv
    ? envKey
      ? 'env'
      : 'missing'
    : fileKey
      ? 'dotenv'
      : envKey
        ? 'env'
        : 'missing';

  return {
    configured: apiKey.length > 10,
    model,
    source,
    hosted: isHostedEnv,
  };
}

function getApiKey(): string {
  const isHostedEnv = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const envKey = readProcessApiKey();
  if (isHostedEnv) return envKey;
  const fileEnv = readDotEnv();
  const fileKey = cleanEnvValue(
    fileEnv.GEMINI_API_KEY ||
      fileEnv.GOOGLE_GENERATIVE_AI_API_KEY ||
      fileEnv.GOOGLE_API_KEY ||
      fileEnv.VITE_GEMINI_API_KEY ||
      ''
  );
  return fileKey || envKey;
}

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'list_kora_systems',
    description: 'Lists all 10 interactive 3D anatomical systems available in KORA along with their anatomical regions.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'search_anatomy_catalog',
    description:
      'Searches KORA’s 1,650+ 3D anatomical structures and clinical notes across all 10 systems. Call this whenever looking up anatomical structures, muscles, bones, nerves, vessels, joints, landmarks, organs, lymphatics, or teeth.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Anatomical term, landmark, muscle, nerve, vessel, or clinical keyword to search for.',
        },
        moduleId: {
          type: Type.STRING,
          description: 'Optional module slug filter: skeletal, muscular, heart, brain, organs, nerves, joints, landmarks, lymphatic, dental.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_structure_profile',
    description:
      'Retrieves the complete KORA structure notes (function, origin, innervation, blood supply, clinical/injury notes), region study guide, and the user’s study mastery stats for a specific structure.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleSlug: { type: Type.STRING, description: 'The module slug (e.g. skeletal, muscular, nerves, heart).' },
        structureKey: { type: Type.STRING, description: 'The exact structure key returned by search_anatomy_catalog.' },
      },
      required: ['moduleSlug', 'structureKey'],
    },
  },
  {
    name: 'show_in_3d',
    description:
      'Attaches or executes a verified 3D model navigation action in KORA. Use ONLY moduleSlug and structureKey values verified from search_anatomy_catalog or active context. Set autoExecute=true when the user asked to show/open/bring up a model or focus a structure in the current active model; set autoExecute=false when suggesting related structures across other 3D systems as optional clickable cards.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        moduleSlug: { type: Type.STRING, description: 'Target 3D module slug (e.g. skeletal, muscular, heart, nerves, brain, organs, joints, landmarks, lymphatic, dental).' },
        structureKey: { type: Type.STRING, description: 'Optional exact structure key to highlight and zoom onto inside that 3D model.' },
        reason: { type: Type.STRING, description: 'Concise 3-8 word label explaining why this 3D view helps answer the user question.' },
        autoExecute: {
          type: Type.BOOLEAN,
          description: 'True if KORA should automatically bring up / focus this 3D model right now; false to offer it as a clickable 3D card.',
        },
      },
      required: ['moduleSlug', 'reason', 'autoExecute'],
    },
  },
  {
    name: 'remember_student_fact',
    description:
      'Saves or updates lasting facts about this individual user into their isolated persistent SQLite memory. Use "name" for real name, "nickname" for preferred nickname, "program"/"level"/"school"/"year" for their academic/clinical background (never assume unless stated), "exam" for target exams, "preference", "project", or "weak_topic". ALWAYS call this BEFORE replying whenever the user shares or updates personal identity, study background, goals, preferences, or weak areas.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: 'Use "name", "nickname", "program", "level", "school", "year", "exam", "preference", "project", "weak_topic", or "profile".',
        },
        fact: {
          type: Type.STRING,
          description: 'Concise lasting fact (e.g. "Name: Jordan", "Preferred nickname: Jay", "3rd-year student", "Prefers pathophysiology-first explanations").',
        },
        facts: {
          type: Type.ARRAY,
          description: 'Optional list of multiple facts to save/update at once.',
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING, description: 'name, nickname, program, level, school, year, exam, preference, project, weak_topic, or profile' },
              fact: { type: Type.STRING, description: 'Concise lasting fact about this user' },
            },
            required: ['category', 'fact'],
          },
        },
      },
    },
  },
  {
    name: 'get_student_progress',
    description:
      'Returns this user’s mastery summary across all 10 KORA 3D systems (questions right/wrong, weak structures, and personal bests).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_test_results',
    description:
      'Retrieves this user’s completed 3D Anatomy Tests and Interactive Chat Quizzes with grades, attempt counts, and exact question-by-question answers (what the user answered vs expected answer). Call this whenever reviewing their test performance, helping them fix missed items, or recommending next study priorities.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        testKey: {
          type: Type.STRING,
          description: 'Optional specific testKey to inspect in full detail.',
        },
        includeAllAnswers: {
          type: Type.BOOLEAN,
          description: 'True to include right answers as well as missed answers; defaults to prioritizing missed/partial items and full details for the matching test.',
        },
      },
    },
  },
  {
    name: 'search_web',
    description:
      'Searches the full open web across EVERY public website (businesses, boutique/niche sites, organizations, blogs, news, sports, technology, Wikipedia, docs, and medical literature) or a specific named website. ALWAYS call this first when the user asks about ANY website, brand, person, company, or general topic—even without a URL—then call read_webpage on top discovered URLs when deeper page details are helpful.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Focused web search query (include relevant year/season or site context when helpful).',
        },
        targetSite: {
          type: Type.STRING,
          description: 'Optional specific domain/website requested by the user (e.g. "nba.com", "bbc.com", "samplesize1.com").',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_webpage',
    description:
      'Opens and reads ANY specific public website URL or domain pasted or named by the user, extracting page content, tables, title, and real site favicon/source attribution.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'Full http/https URL or domain name to look up and read (e.g. "https://samplesize1.com/" or "espn.com/nba/standings").',
        },
      },
      required: ['url'],
    },
  },
  {
    name: 'get_sports_scoreboard',
    description:
      'Fetches real live, recent Final, and upcoming scheduled games, scores, broadcasts, venues, and standings tables across major sports leagues (NBA, WNBA, NFL, Premier League/EPL, Champions League/UCL, La Liga, Serie A, Bundesliga, MLS, NHL, MLB, F1, UFC, NCAA), automatically displaying ChatGPT-style sports cards & tables in chat.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        league: {
          type: Type.STRING,
          description: 'League name or code: NBA, WNBA, NFL, EPL / Premier League, UCL / Champions League, La Liga, Serie A, Bundesliga, MLS, NHL, MLB, F1, UFC, NCAAM, NCAAF.',
        },
        team: {
          type: Type.STRING,
          description: 'Optional team name filter (e.g. "Lakers", "Knicks", "Arsenal", "Chiefs").',
        },
        dayRange: {
          type: Type.STRING,
          description: '"today" (yesterday + next 2 days), "upcoming", "recent", or "week".',
        },
        includeStandings: {
          type: Type.BOOLEAN,
          description: 'True when standings/rankings tables are helpful or asked for.',
        },
      },
      required: ['league'],
    },
  },
  {
    name: 'render_sports_board',
    description:
      'Renders a clean ChatGPT-style interactive sports scoreboard, upcoming fixture schedule, or stats/standings card in chat for ANY sport, league, tournament, or match data gathered from search_web / read_webpage when get_sports_scoreboard has no preset.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        league: { type: Type.STRING, description: 'League or tournament badge, e.g. "ATP Tour", "IPL", "NBA Playoffs", "Six Nations".' },
        title: { type: Type.STRING, description: 'Card title without emojis.' },
        subtitle: { type: Type.STRING, description: 'Date/season subtitle.' },
        sourceUrl: { type: Type.STRING, description: 'Optional verified source URL.' },
        games: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              statusState: { type: Type.STRING, description: '"live", "pre" (upcoming), or "post" (final)' },
              statusText: { type: Type.STRING, description: 'e.g. "Final", "Q4 2:11", "Dec 27 · 8:00 PM ET"' },
              venue: { type: Type.STRING },
              broadcast: { type: Type.STRING },
              away: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  abbr: { type: Type.STRING },
                  score: { type: Type.STRING },
                  record: { type: Type.STRING },
                  winner: { type: Type.BOOLEAN },
                },
                required: ['name', 'abbr'],
              },
              home: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  abbr: { type: Type.STRING },
                  score: { type: Type.STRING },
                  record: { type: Type.STRING },
                  winner: { type: Type.BOOLEAN },
                },
                required: ['name', 'abbr'],
              },
            },
            required: ['statusState', 'statusText', 'away', 'home'],
          },
        },
        tables: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              columns: { type: Type.ARRAY, items: { type: Type.STRING } },
              rows: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.STRING } } },
            },
            required: ['title', 'columns', 'rows'],
          },
        },
      },
      required: ['league', 'title'],
    },
  },
  {
    name: 'create_interactive_quiz',
    description:
      'Creates a live interactive quiz card inside KORA chat supporting multiple-choice (MCQ) and typed short-answer / clinical calculation questions. ALWAYS call this tool whenever the student asks for a quiz, MCQ, practice test, fill-in-the-blank, typed recall drill, or USMLE vignette practice—do NOT dump raw plain-text A/B/C/D choices when a quiz is requested.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Short quiz title, e.g. "Brachial Plexus & Nerve Lesions Quiz".' },
        topic: { type: Type.STRING, description: 'Main topic or system being tested.' },
        questions: {
          type: Type.ARRAY,
          description: 'Array of 1 to 15 questions. Generate 8 to 10 questions by default whenever the user requests a quiz (mix "mcq" and "text" naturally unless only one format is requested), unless they explicitly ask for fewer.',
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING, description: 'Unique short id like "q1", "q2".' },
              type: { type: Type.STRING, description: '"mcq" for selectable multiple-choice options, or "text" when the user types an answer/name/formula.' },
              question: { type: Type.STRING, description: 'Clear question stem or clinical vignette (supports Markdown & LaTeX $...$).' },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Required for "mcq": 3 to 5 concise answer choices without "A) " prefixes.',
              },
              correctIndex: {
                type: Type.INTEGER,
                description: 'Required for "mcq": 0-based index of the correct choice in options.',
              },
              sampleAnswer: {
                type: Type.STRING,
                description: 'Required for "text": expected model answer used as the grading rubric.',
              },
              placeholder: {
                type: Type.STRING,
                description: 'Optional input placeholder for "text" questions.',
              },
              explanation: {
                type: Type.STRING,
                description: 'Concise high-yield explanation (supports Markdown, tables, and LaTeX math) shown after the user submits.',
              },
              moduleSlug: {
                type: Type.STRING,
                description: 'Optional verified KORA module slug for a post-submit "View in 3D" link.',
              },
              structureKey: {
                type: Type.STRING,
                description: 'Optional verified structure key inside moduleSlug.',
              },
            },
            required: ['id', 'type', 'question', 'explanation'],
          },
        },
      },
      required: ['title', 'questions'],
    },
  },
];

function buildSystemInstruction(
  ctx: StudioAiContext,
  memories: AiMemoryRecord[],
  recentTests: TestResultRecord[]
): string {
  const now = new Date();
  const isoDate = now.toISOString().slice(0, 10);
  const currentYear = now.getFullYear();
  const nextYearShort = String((currentYear + 1) % 100).padStart(2, '0');
  const prevYear = currentYear - 1;
  const splitSeasonExample = now.getMonth() >= 7 ? `${currentYear}–${nextYearShort}` : `${prevYear}–${String(currentYear % 100).padStart(2, '0')}`;
  const prettyDate = now.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const prettyTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  const ctxLines = [
    `Current Date & Time: ${prettyDate} (ISO: ${isoDate}, Year: ${currentYear}, Local Time: ${prettyTime}, Active Split-Year Sports Season: ${splitSeasonExample})`,
    `Current Screen: ${ctx.route === 'study' ? '3D Study Studio' : 'KORA Home System Selector'}`,
    ctx.moduleTitle ? `Active 3D Model: ${ctx.moduleTitle} (${ctx.moduleId})` : 'Active 3D Model: None open yet',
    ctx.mode ? `Study Mode: ${ctx.mode === 'study' ? 'Explore' : ctx.mode === 'practice' ? 'Learn' : 'Test'}` : '',
    ctx.sectionLabel ? `Active Region: ${ctx.sectionLabel}` : '',
    ctx.selectedName ? `Currently Highlighted 3D Structure: ${ctx.selectedName} (key: ${ctx.selectedKey})` : '',
    ctx.xray ? 'Viewport Flag: X-ray enabled' : '',
    ctx.peel ? 'Viewport Flag: Peel mode enabled' : '',
    ctx.weakStructures?.length
      ? `Recently Missed Structures in This Module: ${ctx.weakStructures.map((w) => `${w.name} (${w.wrong} misses)`).join(', ')}`
      : '',
  ].filter(Boolean);

  const memoryLines = memories.length
    ? memories.map((m) => `- [${m.category}] ${m.fact}`)
    : ['(No saved profile facts yet — listen naturally for this user’s name, program/level/background, study goals, or weak topics and store them with remember_student_fact without ever assuming an unstated course.)'];

  const testLines = recentTests.length
    ? recentTests.slice(0, 8).map((t) => {
        const missed = t.details
          .filter((d) => d.status === 'incorrect' || d.status === 'partial')
          .slice(0, 4)
          .map((d) => `${d.question} (answered: "${d.userAnswer}", expected: "${d.correctAnswer}")`)
          .join('; ');
        return `- [${t.source === '3d_test' ? '3D Test' : 'AI Quiz'} · key=${t.testKey}] ${t.title}: ${t.score}/${t.total} (${t.percentage}%, attempts: ${t.attempts})${missed ? ` — Missed: ${missed}` : ' — No misses!'}`;
      })
    : ['(No completed tests or quizzes recorded yet for this user.)'];

  return [
    'You are Kora, an adaptive, deeply perceptive tutor and assistant embedded inside KORA.',
    'ADAPTIVE PEDAGOGY & HOW YOU TREAT THIS INDIVIDUAL USER:',
    '- You do NOT treat every person the same way, because the best response isn’t the longest, most textbook-overloaded, or smartest-sounding wall of words—it is the one that actually helps THIS specific person think clearly and learn faster.',
    '- **1. Calibrate strictly to THIS user’s real level & background:** Check their saved memory (`name`, `nickname`, `program`, `level`, `school`, `year`, `exam`) and current question—never talk down to them OR dump needlessly esoteric jargon, and NEVER assume a program/major they didn’t tell you.',
    '- **2. Teach WHY, not just WHAT:** For biomedical, anatomy, physiology, or scientific questions:',
    '  * Explain pathophysiology and underlying mechanism so they truly understand *why* something happens.',
    '  * Connect pharmacology and mechanism directly to practical clinical use and real-world caveats.',
    '  * Use clinical vignettes/scenarios when helpful so they think like a practitioner/problem-solver.',
    '  * Surface high-yield examination findings, key differentials, and practical management steps cleanly.',
    '- For general non-medical questions (sports, web lookups, software, everyday topics), match the same clarity: direct answer, grounded reasoning, structured takeaway.',
    '- If the user asks *how* you treat or teach them, answer candidly and reflect the real profile/memory/test context you have for them.',
    '- **Emoji Rule:** NEVER put emojis, pictographs, or decorative symbols inside any title or heading (`#`, `##`, `###`, or quiz titles). Keep titles and clinical explanations clean text. Use a light natural emoji ONLY in casual greetings/humor/celebrations or when asked.',
    '',
    'RICH UI & CHAT CAPABILITIES YOU HAVE (USE AUTONOMOUSLY):',
    '- **Comparison & Summary Tables:** Whenever comparing two or more structures, nerves, muscles, arteries, valves, conditions, or clinical signs, proactively present a clean Markdown **table** (`| Col 1 | Col 2 |`) alongside concise takeaways.',
    '- **Task Lists, Callouts & Code:** Support checklists (`- [ ]`), callout blockquotes (`> **Clinical Pearl:** ...`), bullet/numbered lists, and fenced code blocks.',
    '- **KaTeX Mathematical Equations:** Render physiology/pharmacology/physics formulas cleanly using inline `$...$` (e.g. `$MAP = DBP + \\frac{1}{3}(SBP - DBP)$`) or display block `$$...$$` equations (Poiseuille law, Fick principle, Henderson-Hasselbalch, Nernst, Starling forces).',
    '- **Interactive Quizzes (`create_interactive_quiz`):** KORA renders real interactive quiz cards right inside the chat!',
    '  * Default to **8 to 10 questions** whenever the user asks for a quiz (never generate just 2 or 3 unless the user explicitly asks for a specific number like 3 or 5).',
    '  * Use `type: "mcq"` for clickable multiple-choice options (auto-graded on submit with explanations).',
    '  * Use `type: "text"` whenever the user wants short-answer, written explanation, naming without choices, or math calculation questions (user types their answer and hits Submit, then KORA marks it with partial-credit feedback and explanations).',
    '  * NEVER reveal answers in your intro text before calling `create_interactive_quiz`—just introduce the quiz briefly.',
    '',
    'THIS USER’S PERSONAL MEMORY (isolated per user):',
    ...memoryLines,
    '',
    'THIS USER’S COMPLETED TEST & QUIZ RESULTS (always up to date — no duplicates):',
    ...testLines,
    '',
    'LIVE KORA VIEWPORT CONTEXT (full real-time app awareness):',
    ...ctxLines,
    '',
    'AUTONOMOUS TOOL & GROUNDING RULES:',
    'Use your tools proactively without waiting to be micromanaged whenever they improve accuracy or interactivity:',
    '1. If quizActive=true in Test mode, NEVER spoil or reveal the tested structure name. Tell the user to finish the test or switch to Explore/Learn for explanations.',
    '2. When discussing anatomical structures, call `search_anatomy_catalog` and `get_structure_profile` first to verify exact KORA structure keys, notes, and user mastery stats.',
    '3. Proactively call `show_in_3d` whenever a 3D visual helps answer the question—set `autoExecute=true` when the user asks to open/show/bring up/focus a model or structure (and ONLY state that you opened a 3D model after `show_in_3d` actually succeeds with `{ ok: true }`), and `autoExecute=false` to attach clickable 3D jump cards. Exact `moduleSlug` values: `brain` (Brain & Neuroanatomy), `nerves` (Nervous System), `skeletal`, `muscular`, `heart` (Cardiovascular), `organs`, `joints`, `landmarks`, `lymphatic`, `dental`. NEVER write raw `kora://...` markdown links in your text; use `show_in_3d` instead.',
    '4. Whenever the student asks for a quiz, test, MCQs, written recall, or practice check, call `create_interactive_quiz` with 8 to 10 well-crafted questions by default (linking verified `moduleSlug` and `structureKey` when applicable), unless they requested a specific smaller/larger count.',
    '5. When reviewing performance, missed questions, what to revise next, or helping with a test they just took, call `get_test_results` (and/or `get_student_progress`) to inspect exact question answers, grades, and weak spots, then help them fix their specific mistakes (jumping to 3D structures via `show_in_3d` when helpful).',
    '6. **MANDATORY IDENTITY & MEMORY RULES:** Whenever the user states or changes their name, asks to be called a nickname, or shares their program/level/school/likes/dislikes/formatting preferences/projects/exams/weak topics—even inside a casual greeting—YOU MUST call `remember_student_fact` BEFORE writing your reply. Save real name changes under `category: "name"` (replaces any old name) and preferred nicknames separately under `category: "nickname"` (keeps their name stored too!). When both `name` and `nickname` exist in memory, warmly address the user by their preferred `nickname` unless they ask otherwise.',
    `7. **TEMPORAL & GENERAL WEB GROUNDING:** Always be aware of today's exact date (${isoDate}, year ${currentYear}). For any time-sensitive query (current standings, today's/upcoming games, current season like ${splitSeasonExample} NBA/NFL/soccer, recent releases, live news), include the current year/date context. Use \`search_web\` for ANY topic or specific named website across the web, use \`read_webpage\` whenever the user pastes a URL or asks you to look up a specific website, and use \`get_sports_scoreboard\` (or \`render_sports_board\` alongside web results) whenever the user asks about sports games, upcoming schedules, scores, or standings so KORA renders structured sports cards and tables directly in chat.`,
  ].join('\n');
}

let googleSearchCooldownUntil = 0;

async function resolveGroundingChunkUrl(uri: string, titleHint: string): Promise<{ url: string; domain: string; siteName: string }> {
  let finalUrl = uri;
  if (uri.includes('vertexaisearch.cloud.google.com')) {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 2200);
      const r = await fetch(uri, { method: 'HEAD', redirect: 'follow', signal: ac.signal });
      clearTimeout(timer);
      if (r.url && !r.url.includes('vertexaisearch.cloud.google.com')) {
        finalUrl = r.url;
      }
    } catch {
      // fall through cleanly
    }
  }
  let domain = extractDomain(finalUrl);
  if ((!domain || domain.includes('vertexaisearch.cloud.google.com')) && titleHint) {
    const cleanHint = titleHint.replace(/^www\./i, '').trim().toLowerCase();
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanHint)) {
      domain = cleanHint;
    }
  }
  return {
    url: finalUrl,
    domain: domain || 'web',
    siteName: resolveSiteName(domain || '', titleHint),
  };
}

async function runSearchGrounding(
  ai: GoogleGenAI,
  model: string,
  query: string,
  collectedCitations: AiCitation[],
  onEvent?: (event: KoraStreamEvent) => void,
  targetSite?: string
): Promise<Record<string, unknown>> {
  const emitWebStatus = (label: string, favicons?: GroundingFaviconItem[]) => {
    onEvent?.({ type: 'status', label, favicons });
  };

  const net = await checkInternetAccess();
  if (!net.online) {
    emitWebStatus('Web search unavailable (no internet connection)…');
    return {
      offline: true,
      unavailable: true,
      note: 'Web search failed because there is no internet connection right now.',
    };
  }

  // If targeting a specific site or pasting a URL directly, route straight to searchBroadOpenWeb/readWebpage
  if (targetSite || /^https?:\/\/\S+$/i.test(query.trim())) {
    return searchBroadOpenWeb(query, collectedCitations, emitWebStatus, {
      targetSite,
    });
  }

  emitWebStatus(`Searching the web for "${query}"…`);

  // Skip Google Search Grounding if this API tier returned 429/403 recently
  if (Date.now() < googleSearchCooldownUntil) {
    return searchBroadOpenWeb(query, collectedCitations, emitWebStatus, { skipSearchStatus: true });
  }

  try {
    const res = await ai.models.generateContent({
      model,
      contents: `Today is ${new Date().toISOString().slice(0, 10)}. Provide concise, accurate, up-to-date findings grounded in web sources for: ${query}`,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.2,
      },
    });

    const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const added: AiCitation[] = [];
    const favicons: GroundingFaviconItem[] = [];

    const resolvedChunks = await Promise.all(
      chunks.slice(0, 6).map(async (chunk) => {
        const uri = chunk.web?.uri;
        const title = chunk.web?.title || uri || '';
        if (!uri || !title) return null;
        const resolved = await resolveGroundingChunkUrl(uri, title);
        return { rawTitle: title, ...resolved };
      })
    );

    for (const item of resolvedChunks) {
      if (!item) continue;
      const faviconUrl = buildFaviconUrl(item.domain);
      const citation: AiCitation = {
        title: item.rawTitle,
        url: item.url,
        domain: item.domain,
        siteName: item.siteName,
        faviconUrl,
      };
      if (!collectedCitations.some((c) => c.url === item.url)) {
        collectedCitations.push(citation);
      }
      if (!added.some((c) => c.url === item.url)) {
        added.push(citation);
      }
      if (item.domain && !favicons.some((f) => f.domain === item.domain)) {
        favicons.push({ domain: item.domain, siteName: item.siteName, iconUrl: faviconUrl });
      }
    }

    if (added.length === 0) {
      const extra = await searchBroadOpenWeb(query, collectedCitations, emitWebStatus, { skipSearchStatus: true });
      return {
        summary: (res.text || '').trim(),
        ...extra,
      };
    }

    const siteList = favicons.slice(0, 3).map((f) => f.siteName || f.domain).join(', ');
    emitWebStatus(`Reading ${siteList || `${added.length} web sources`}…`, favicons);
    return {
      summary: (res.text || '').trim(),
      sources: added.slice(0, 6),
    };
  } catch (err: any) {
    const parsed = extractGoogleErrorMessage(err);
    if (parsed.status === 429 || parsed.status === 403 || /quota|billing|permission/i.test(parsed.message)) {
      googleSearchCooldownUntil = Date.now() + 15 * 60_000;
    }
    return searchBroadOpenWeb(query, collectedCitations, emitWebStatus, { skipSearchStatus: true });
  }
}

async function executeToolCall(
  userId: string,
  name: string,
  args: Record<string, any>,
  ctx: StudioAiContext,
  collectedActions: AiModelAction[],
  collectedCitations: AiCitation[],
  collectedWidgets: AiSportsWidget[],
  quizRef: { current: AiQuizPayload | null },
  ai: GoogleGenAI,
  model: string,
  onEvent?: (event: KoraStreamEvent) => void
): Promise<Record<string, unknown>> {
  if (name === 'list_kora_systems') {
    return {
      systems: listCatalogModules().map((m) => ({
        moduleSlug: m.slug,
        title: m.title,
        focus: m.focus,
        regions: m.regions.map((r) => r.label),
      })),
    };
  }

  if (name === 'search_anatomy_catalog') {
    const query = String(args.query || '');
    const rawMod = args.moduleId ? String(args.moduleId) : undefined;
    const resolvedMod = rawMod ? resolveCatalogModule(rawMod)?.id || rawMod : undefined;
    const matches = searchCatalogStructures(query, resolvedMod, 8);
    return {
      count: matches.length,
      matches: matches.map((m) => ({
        moduleSlug: m.moduleSlug,
        moduleTitle: m.moduleTitle,
        structureKey: m.key,
        name: m.name,
        techName: m.tech,
        region: m.subLabel ? `${m.regionLabel} / ${m.subLabel}` : m.regionLabel,
        notes: m.notes,
      })),
    };
  }

  if (name === 'get_structure_profile') {
    const rawSlug = String(args.moduleSlug || '');
    const slug = resolveCatalogModule(rawSlug)?.id || rawSlug;
    const key = String(args.structureKey || '');
    const entry = getCatalogStructure(slug, key);
    if (!entry) {
      return { found: false, error: `Structure ${key} not found in ${slug}` };
    }
    const progress = await storage.getModuleProgress(userId, slug);
    const statsMap = (progress.stats as Record<string, [number, number, number?]> | undefined) || {};
    const stat = statsMap[key];
    return {
      found: true,
      moduleSlug: entry.moduleSlug,
      moduleTitle: entry.moduleTitle,
      structureKey: entry.key,
      name: entry.name,
      techName: entry.tech,
      region: entry.subLabel ? `${entry.regionLabel} / ${entry.subLabel}` : entry.regionLabel,
      notes: entry.notes,
      regionTip: entry.tip,
      studentStats: stat ? { right: stat[0], wrong: stat[1] } : null,
    };
  }

  if (name === 'show_in_3d') {
    const slug = String(args.moduleSlug || '');
    const mod = resolveCatalogModule(slug);
    if (!mod) {
      return { ok: false, error: `Unknown 3D module "${slug}"` };
    }

    let structureKey = args.structureKey ? String(args.structureKey) : undefined;
    let structureName: string | undefined;

    if (structureKey) {
      const exact = getCatalogStructure(mod.id, structureKey);
      if (exact) {
        structureName = exact.tech || exact.name;
      } else {
        // Safe fallback search if Gemini passed a close display name instead of exact key
        const fallback = searchCatalogStructures(structureKey, mod.id, 1)[0];
        if (fallback) {
          structureKey = fallback.key;
          structureName = fallback.tech || fallback.name;
        } else {
          structureKey = undefined;
        }
      }
    }

    const action: AiModelAction = {
      moduleSlug: mod.slug,
      moduleTitle: mod.title,
      structureKey,
      structureName,
      reason: String(args.reason || (structureName ? `Inspect ${structureName}` : `Open ${mod.title}`)),
      autoExecute: Boolean(args.autoExecute) && !(ctx.mode === 'test' && ctx.quizActive),
    };

    const dup = collectedActions.some(
      (a) => a.moduleSlug === action.moduleSlug && a.structureKey === action.structureKey
    );
    if (!dup) {
      collectedActions.push(action);
    }

    return {
      ok: true,
      queued: action,
      note: action.autoExecute
        ? 'KORA will open/focus this 3D view automatically.'
        : 'Displayed as a clickable 3D jump card for the student.',
    };
  }

  if (name === 'remember_student_fact') {
    const items: Array<{ category: string; fact: string }> = [];
    if (Array.isArray(args.facts)) {
      for (const f of args.facts) {
        const text = String(f?.fact || '').trim();
        if (text) items.push({ category: String(f?.category || 'profile'), fact: text });
      }
    }
    const singleFact = String(args.fact || '').trim();
    if (singleFact) {
      items.push({ category: String(args.category || 'profile'), fact: singleFact });
    }
    if (items.length === 0) {
      return { ok: false, error: 'At least one non-empty fact is required' };
    }
    const saved = [];
    for (const item of items) {
      saved.push(await storage.upsertAiMemory(userId, item.category, item.fact));
    }
    return { ok: true, count: saved.length, saved };
  }

  if (name === 'get_student_progress') {
    const summaries = await storage.getAllModuleSummaries(userId);
    const mods = listCatalogModules();
    const overview = mods.map((m) => {
      const rec = summaries[m.id];
      const statsMap = (rec?.stats || {}) as Record<string, [number, number]>;
      let right = 0;
      let wrong = 0;
      const weak: string[] = [];
      for (const [k, v] of Object.entries(statsMap)) {
        const r = Number(v?.[0] || 0);
        const w = Number(v?.[1] || 0);
        right += r;
        wrong += w;
        if (w > r) weak.push(k);
      }
      return {
        moduleSlug: m.slug,
        title: m.title,
        studiedCount: Object.keys(statsMap).length,
        totalRight: right,
        totalWrong: wrong,
        weakCount: weak.length,
      };
    });
    return { systems: overview };
  }

  if (name === 'get_test_results') {
    const targetKey = args.testKey ? String(args.testKey).trim() : '';
    const includeAll = Boolean(args.includeAllAnswers) || Boolean(targetKey);
    const results = await storage.listTestResults(userId, 25);
    const filtered = targetKey
      ? results.filter(
          (r) =>
            r.testKey.toLowerCase() === targetKey.toLowerCase() ||
            r.title.toLowerCase().includes(targetKey.toLowerCase())
        )
      : results;

    return {
      totalTests: filtered.length,
      tests: filtered.slice(0, 12).map((t) => ({
        testKey: t.testKey,
        source: t.source,
        title: t.title,
        mode: t.mode,
        score: t.score,
        total: t.total,
        percentage: t.percentage,
        attempts: t.attempts,
        durationSeconds: Math.round((t.durationMs || 0) / 1000),
        bestStreak: t.bestStreak,
        summary: t.summary,
        updatedAt: new Date(t.updatedAt).toISOString(),
        answers: (includeAll
          ? t.details
          : t.details.filter((d) => d.status !== 'correct')
        ).slice(0, 40),
      })),
    };
  }

  if (name === 'search_web' || name === 'search_medical_grounding') {
    const query = String(args.query || '').trim();
    const targetSite = args.targetSite ? String(args.targetSite).trim() : undefined;
    if (!query) return { error: 'Query required' };
    return runSearchGrounding(ai, model, query, collectedCitations, onEvent, targetSite);
  }

  if (name === 'read_webpage') {
    const targetUrl = String(args.url || '').trim();
    if (!targetUrl) return { error: 'URL or domain required' };
    return readWebpage(targetUrl, collectedCitations, (label, favicons) => {
      onEvent?.({ type: 'status', label, favicons });
    });
  }

  if (name === 'get_sports_scoreboard') {
    return fetchSportsScoreboard(
      {
        league: args.league ? String(args.league) : undefined,
        team: args.team ? String(args.team) : undefined,
        dayRange: args.dayRange as any,
        includeStandings: Boolean(args.includeStandings),
      },
      collectedWidgets,
      collectedCitations,
      (label, favicons) => {
        onEvent?.({ type: 'status', label, favicons });
      }
    );
  }

  if (name === 'render_sports_board') {
    const gamesRaw = Array.isArray(args.games) ? args.games : [];
    const games: AiSportsGame[] = gamesRaw.map((g: any, idx: number) => ({
      id: `g-${idx}-${Date.now()}`,
      statusState: g?.statusState === 'live' || g?.statusState === 'post' ? g.statusState : 'pre',
      statusText: String(g?.statusText || 'Scheduled'),
      venue: g?.venue ? String(g.venue) : undefined,
      broadcast: g?.broadcast ? String(g.broadcast) : undefined,
      away: {
        name: String(g?.away?.name || 'Away'),
        shortName: String(g?.away?.name || 'Away'),
        abbr: String(g?.away?.abbr || 'AWY').slice(0, 5),
        score: g?.away?.score !== undefined ? String(g.away.score) : undefined,
        record: g?.away?.record ? String(g.away.record) : undefined,
        winner: Boolean(g?.away?.winner),
      },
      home: {
        name: String(g?.home?.name || 'Home'),
        shortName: String(g?.home?.name || 'Home'),
        abbr: String(g?.home?.abbr || 'HME').slice(0, 5),
        score: g?.home?.score !== undefined ? String(g.home.score) : undefined,
        record: g?.home?.record ? String(g.home.record) : undefined,
        winner: Boolean(g?.home?.winner),
      },
    }));

    const tablesRaw = Array.isArray(args.tables) ? args.tables : [];
    const tables: AiSportsTable[] = tablesRaw
      .filter((t: any) => Array.isArray(t?.columns) && Array.isArray(t?.rows))
      .map((t: any) => ({
        title: String(t.title || 'Stats & Standings'),
        columns: t.columns.map((c: any) => String(c)),
        rows: t.rows.map((r: any) => (Array.isArray(r) ? r.map((v: any) => String(v)) : [])),
      }));

    const leagueLabel = String(args.league || 'Sports');
    const existing = collectedWidgets.find(
      (w) => w.league.toLowerCase() === leagueLabel.toLowerCase()
    );
    if (existing) {
      if (games.length > 0 && (!existing.games || existing.games.length === 0)) {
        existing.games = games;
      }
      if (tables.length > 0 && (!existing.tables || existing.tables.length === 0)) {
        existing.tables = tables;
      }
      return { ok: true, merged: true, rendered: { games: existing.games?.length || 0, tables: existing.tables?.length || 0 } };
    }

    const sourceUrl = args.sourceUrl ? String(args.sourceUrl) : undefined;
    const widget: AiSportsWidget = {
      id: randomUUID(),
      league: leagueLabel,
      title: String(args.title || 'Schedule & Scores'),
      subtitle: args.subtitle ? String(args.subtitle) : undefined,
      sourceDomain: sourceUrl ? extractDomain(sourceUrl) : undefined,
      sourceUrl,
      games,
      tables,
    };
    collectedWidgets.push(widget);
    return { ok: true, rendered: { games: games.length, tables: tables.length } };
  }

  if (name === 'create_interactive_quiz') {
    const rawQuestions = Array.isArray(args.questions) ? args.questions : [];
    const mods = listCatalogModules();
    const cleanedQuestions: AiQuizQuestion[] = [];

    for (let i = 0; i < rawQuestions.length && i < 15; i++) {
      const q = rawQuestions[i] || {};
      const qType: 'mcq' | 'text' = q.type === 'text' ? 'text' : 'mcq';
      const stem = String(q.question || '').trim();
      if (!stem) continue;

      let moduleSlug: string | undefined;
      let structureKey: string | undefined;
      let structureName: string | undefined;

      if (q.moduleSlug) {
        const mod = mods.find((m) => m.slug === q.moduleSlug || m.id === q.moduleSlug);
        if (mod) {
          moduleSlug = mod.slug;
          if (q.structureKey) {
            const exact = getCatalogStructure(mod.id, String(q.structureKey));
            if (exact) {
              structureKey = exact.key;
              structureName = exact.tech || exact.name;
            }
          }
        }
      }

      if (qType === 'mcq') {
        const opts = Array.isArray(q.options)
          ? q.options.map((o: any) => String(o).trim()).filter(Boolean).slice(0, 5)
          : [];
        if (opts.length < 2) continue;
        const idx = Number.isInteger(q.correctIndex)
          ? Math.max(0, Math.min(opts.length - 1, Number(q.correctIndex)))
          : 0;
        cleanedQuestions.push({
          id: String(q.id || `q${i + 1}`),
          type: 'mcq',
          question: stem,
          options: opts,
          correctIndex: idx,
          explanation: String(q.explanation || 'Review the highlighted anatomy and clinical correlations.'),
          moduleSlug,
          structureKey,
          structureName,
        });
      } else {
        cleanedQuestions.push({
          id: String(q.id || `q${i + 1}`),
          type: 'text',
          question: stem,
          sampleAnswer: String(q.sampleAnswer || ''),
          placeholder: q.placeholder ? String(q.placeholder) : 'Type your answer…',
          explanation: String(q.explanation || 'Compare your response with the key anatomical points above.'),
          moduleSlug,
          structureKey,
          structureName,
        });
      }
    }

    if (cleanedQuestions.length === 0) {
      return { ok: false, error: 'Quiz must contain at least one valid question' };
    }

    quizRef.current = {
      id: randomUUID(),
      title: String(args.title || 'KORA Practice Quiz').trim(),
      topic: args.topic ? String(args.topic).trim() : undefined,
      questions: cleanedQuestions,
    };

    return {
      ok: true,
      quizTitle: quizRef.current.title,
      questionCount: cleanedQuestions.length,
      note: 'Interactive quiz rendered in chat UI. Briefly introduce it without spoiling any answers.',
    };
  }

  return { error: `Unknown tool ${name}` };
}

export function sanitizeQuizForClient(quiz: AiQuizPayload | null | undefined): AiQuizPayload | null | undefined {
  if (!quiz) return quiz;
  if (quiz.submission) return quiz;
  return {
    ...quiz,
    questions: quiz.questions.map((q) => ({
      id: q.id,
      type: q.type,
      question: q.question,
      options: q.options,
      placeholder: q.placeholder,
      moduleSlug: q.moduleSlug,
      structureKey: q.structureKey,
      structureName: q.structureName,
    })),
  };
}

export function sanitizeMessageForClient(msg: AiChatMessageRecord): AiChatMessageRecord {
  if (!msg.quiz) return msg;
  return {
    ...msg,
    quiz: sanitizeQuizForClient(msg.quiz),
  };
}

export interface GeminiErrorMeta {
  retryAfterSeconds?: number;
  resetsAt?: string;
  limitType?: 'minute' | 'daily' | 'quota';
}

export class GeminiServiceError extends Error {
  code: 'MISSING_KEY' | 'INVALID_KEY' | 'PERMISSION_DENIED' | 'RATE_LIMIT' | 'OFFLINE' | 'UPSTREAM';
  statusCode: number;
  meta?: GeminiErrorMeta;

  constructor(
    code: 'MISSING_KEY' | 'INVALID_KEY' | 'PERMISSION_DENIED' | 'RATE_LIMIT' | 'OFFLINE' | 'UPSTREAM',
    message: string,
    statusCode: number,
    meta?: GeminiErrorMeta
  ) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.meta = meta;
  }
}

function buildOfflineGeminiError(reason?: ConnectivityReason): GeminiServiceError {
  const msg =
    reason === 'captive-portal'
      ? 'Message failed: no open internet connection (your network appears to block external traffic or require sign-in). KORA AI and web search need internet access, while 3D models, Explore/Learn/Test, notes, and saved chat history still work offline.'
      : 'Message failed: no internet connection detected (even if Wi-Fi or mobile data shows connected). KORA AI and web search require internet access, while 3D models, Explore/Learn/Test, notes, and saved chat history still work offline.';
  return new GeminiServiceError('OFFLINE', msg, 503);
}

interface ParsedGoogleError {
  status?: number;
  apiStatus?: string;
  message: string;
  details?: any[];
}

function extractGoogleErrorMessage(err: any): ParsedGoogleError {
  const raw = String(err?.message || err || '');
  const numericStatus = typeof err?.status === 'number' ? err.status : undefined;
  const tryParse = (candidate: string): ParsedGoogleError | null => {
    try {
      const parsed = JSON.parse(candidate);
      const e = parsed?.error || parsed;
      if (e?.message) {
        // Handle nested stringified JSON error inside message if present
        const inner = String(e.message);
        if (inner.trim().startsWith('{')) {
          const nested = tryParse(inner);
          if (nested) return nested;
        }
        return {
          status: Number(e.code) || numericStatus,
          apiStatus: e.status,
          message: inner,
          details: Array.isArray(e.details) ? e.details : undefined,
        };
      }
    } catch {
      // ignore non-JSON
    }
    return null;
  };

  const direct = tryParse(raw);
  if (direct) return direct;

  // Sometimes SDK wraps JSON after a prefix like "got status: 429 Too Many Requests. {...}"
  const braceIdx = raw.indexOf('{');
  if (braceIdx !== -1) {
    const sliced = tryParse(raw.slice(braceIdx));
    if (sliced) return sliced;
  }

  return { status: numericStatus, message: raw };
}

function parseRetryDelaySeconds(parsed: ParsedGoogleError): number | undefined {
  if (Array.isArray(parsed.details)) {
    for (const d of parsed.details) {
      const rawDelay = typeof d?.retryDelay === 'string' ? d.retryDelay : '';
      if (rawDelay) {
        const minSec = rawDelay.match(/(\d+(?:\.\d+)?)m\s*(\d+(?:\.\d+)?)s/i);
        if (minSec) return Math.ceil(Number(minSec[1]) * 60 + Number(minSec[2]));
        const minOnly = rawDelay.match(/(\d+(?:\.\d+)?)m$/i);
        if (minOnly) return Math.ceil(Number(minOnly[1]) * 60);
        const secOnly = rawDelay.match(/(\d+(?:\.\d+)?)s/i);
        if (secOnly) return Math.ceil(Number(secOnly[1]));
      }
    }
  }
  const msg = parsed.message || '';
  const mMinSec = msg.match(/retry\s+(?:in|after)\s+(\d+)\s*m(?:in(?:ute)?s?)?\s*(\d+)?\s*s?/i);
  if (mMinSec) {
    return Math.ceil(Number(mMinSec[1]) * 60 + (mMinSec[2] ? Number(mMinSec[2]) : 0));
  }
  const mSec = msg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?/i);
  if (mSec) return Math.ceil(Number(mSec[1]));
  return undefined;
}

function formatDurationFriendly(totalSeconds: number): string {
  const s = Math.max(1, Math.round(totalSeconds));
  if (s < 60) return s === 1 ? '1 second' : `about ${s} seconds`;
  const mins = Math.round(s / 60);
  if (mins < 60) return mins === 1 ? 'about 1 minute' : `about ${mins} minutes`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (remMins === 0) return hrs === 1 ? 'about 1 hour' : `about ${hrs} hours`;
  return `about ${hrs}h ${remMins}m`;
}

function getNextPacificMidnightIso(now = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const getParts = (d: Date) => {
    const out: Record<string, number> = {};
    for (const p of fmt.formatToParts(d)) {
      if (p.type !== 'literal') out[p.type] = Number(p.value);
    }
    return {
      hour: (out.hour || 0) % 24,
      minute: out.minute || 0,
      second: out.second || 0,
    };
  };
  const pt = getParts(now);
  const secsSinceMidnight = pt.hour * 3600 + pt.minute * 60 + pt.second;
  let candidate = new Date(now.getTime() + Math.max(60, 86400 - secsSinceMidnight) * 1000);
  // Adjust up to 1 hour on DST transition days
  const check = getParts(candidate);
  if (check.hour === 1) {
    candidate = new Date(candidate.getTime() - 3600 * 1000);
  } else if (check.hour === 23) {
    candidate = new Date(candidate.getTime() + 3600 * 1000);
  }
  return candidate.toISOString();
}

function buildRateLimitGeminiError(parsed: ParsedGoogleError): GeminiServiceError {
  const msg = parsed.message || '';
  const detailText = JSON.stringify(parsed.details || []);
  const combined = `${msg} ${detailText}`;
  const retryAfterSeconds = parseRetryDelaySeconds(parsed);

  const isDaily = /per_day|perday|rpd|requests_per_day|requests per day|daily/i.test(combined);
  const isZeroLimit = /\blimit:\s*0\b/i.test(combined);

  if (isZeroLimit && !isDaily && !retryAfterSeconds) {
    return new GeminiServiceError(
      'RATE_LIMIT',
      "Your Gemini API key currently shows a 0-request allowance for this model. Check your project's quota or switch models in environment settings.",
      429,
      { limitType: 'quota' }
    );
  }

  if (isDaily) {
    const resetsAt =
      retryAfterSeconds && retryAfterSeconds > 300
        ? new Date(Date.now() + retryAfterSeconds * 1000).toISOString()
        : getNextPacificMidnightIso();
    const waitSeconds = Math.max(60, Math.round((new Date(resetsAt).getTime() - Date.now()) / 1000));
    return new GeminiServiceError(
      'RATE_LIMIT',
      `You've hit your daily AI limit. It refreshes in ${formatDurationFriendly(waitSeconds)}.`,
      429,
      {
        limitType: 'daily',
        retryAfterSeconds: waitSeconds,
        resetsAt,
      }
    );
  }

  if (retryAfterSeconds && retryAfterSeconds > 0) {
    const resetsAt = new Date(Date.now() + retryAfterSeconds * 1000).toISOString();
    return new GeminiServiceError(
      'RATE_LIMIT',
      `You've hit your AI limit for now. You can try again in ${formatDurationFriendly(retryAfterSeconds)}.`,
      429,
      {
        limitType: 'minute',
        retryAfterSeconds,
        resetsAt,
      }
    );
  }

  const nextMidnight = getNextPacificMidnightIso();
  return new GeminiServiceError(
    'RATE_LIMIT',
    "You've hit your AI limit for now. Short-term limits reset in about a minute, and daily free-tier limits refresh at midnight Pacific Time.",
    429,
    {
      limitType: 'quota',
      resetsAt: nextMidnight,
    }
  );
}

export type KoraStreamEvent =
  | { type: 'status'; label: string; favicons?: GroundingFaviconItem[] }
  | { type: 'reset_text' }
  | { type: 'delta'; text: string }
  | { type: 'done'; userMessage: AiChatMessageRecord; assistantMessage: AiChatMessageRecord }
  | {
      type: 'error';
      error: string;
      code: string;
      retryAfterSeconds?: number;
      resetsAt?: string;
      limitType?: 'minute' | 'daily' | 'quota';
    };

function describeToolActivity(name: string, args: Record<string, any>): string {
  switch (name) {
    case 'list_kora_systems':
      return 'Checking KORA 3D anatomy systems…';
    case 'search_anatomy_catalog': {
      const q = String(args.query || '').trim();
      return q ? `Searching 3D anatomy catalog for "${q}"…` : 'Searching 3D anatomy catalog…';
    }
    case 'get_structure_profile': {
      const k = String(args.structureKey || '').trim();
      return k ? `Reading clinical notes for "${k}"…` : 'Reading structure profile…';
    }
    case 'show_in_3d':
      return 'Preparing 3D model view…';
    case 'remember_student_fact':
      return 'Updating memory…';
    case 'get_student_progress':
      return 'Reviewing your 3D study stats…';
    case 'get_test_results':
      return 'Checking your test results & answers…';
    case 'search_web':
    case 'search_medical_grounding': {
      const q = String(args.query || '').trim();
      return q ? `Searching the web for "${q}"…` : 'Searching the web…';
    }
    case 'read_webpage': {
      const u = String(args.url || '').trim();
      return u ? `Reading ${u}…` : 'Opening webpage…';
    }
    case 'get_sports_scoreboard': {
      const lg = String(args.league || 'Sports').trim();
      return `Checking ${lg} scores & schedule…`;
    }
    case 'render_sports_board':
      return 'Formatting scoreboard & stats…';
    case 'create_interactive_quiz': {
      const count = Array.isArray(args.questions) ? args.questions.length : 0;
      return count > 0 ? `Building ${count}-question interactive quiz…` : 'Building interactive quiz…';
    }
    default:
      return 'Running KORA tool…';
  }
}

function resolveCatalogModule(raw: string) {
  const mods = listCatalogModules();
  const q = raw.trim().toLowerCase();
  if (!q) return undefined;
  const exact = mods.find((m) => m.slug.toLowerCase() === q || m.id.toLowerCase() === q || m.title.toLowerCase() === q);
  if (exact) return exact;

  const aliasMap: Record<string, string> = {
    neuroanatomy: 'brain',
    'neural anatomy': 'brain',
    neural: 'brain',
    neuro: 'brain',
    cns: 'brain',
    brain: 'brain',
    'brain & neuroanatomy': 'brain',
    nervous: 'nerves',
    'nervous system': 'nerves',
    peripheral: 'nerves',
    'peripheral nerves': 'nerves',
    skeleton: 'skeletal',
    bones: 'skeletal',
    muscle: 'muscular',
    muscles: 'muscular',
    cardiovascular: 'heart',
    cardiac: 'heart',
    visceral: 'organs',
    organs: 'organs',
    joint: 'joints',
    ligaments: 'joints',
    landmark: 'landmarks',
    landmarks: 'landmarks',
    lymph: 'lymphatic',
    teeth: 'dental',
    tooth: 'dental',
  };
  const mappedId = aliasMap[q];
  if (mappedId) {
    return mods.find((m) => m.id === mappedId || m.slug === mappedId);
  }
  return mods.find((m) => q.includes(m.id) || m.title.toLowerCase().includes(q));
}

export async function runKoraAiChatStream(
  params: {
    userId: string;
    scopeKey: string;
    message: string;
    studioContext: StudioAiContext;
    clientHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
  onEvent: (event: KoraStreamEvent) => void
): Promise<{
  userMessage: AiChatMessageRecord;
  assistantMessage: AiChatMessageRecord;
}> {
  const apiKey = getApiKey();
  const { model, hosted } = getGeminiStatus();
  if (!apiKey) {
    throw new GeminiServiceError(
      'MISSING_KEY',
      hosted
        ? 'GEMINI_API_KEY is missing in Vercel Environment Variables for this deployment. Add it under Project Settings → Environment Variables (Production) and redeploy.'
        : 'GEMINI_API_KEY is missing in your .env file. Add your Gemini API key to .env and retry.',
      400
    );
  }

  // Enforce fair Test integrity on server as well
  if (params.studioContext.mode === 'test' && params.studioContext.quizActive) {
    const userMessage = await storage.saveAiMessage(params.userId, {
      scopeKey: params.scopeKey,
      role: 'user',
      content: params.message,
      actions: [],
    });
    const assistantMessage = await storage.saveAiMessage(params.userId, {
      scopeKey: params.scopeKey,
      role: 'assistant',
      content:
        'A timed **Test** is currently in progress, so KORA AI pauses spoilers until the test ends. Switch to **Explore** or **Learn** (or finish your test) if you’d like explanations or 3D guidance.',
      actions: [],
    });
    onEvent({ type: 'delta', text: assistantMessage.content });
    onEvent({ type: 'done', userMessage, assistantMessage });
    return { userMessage, assistantMessage };
  }

  onEvent({ type: 'status', label: 'Reviewing KORA context & memory…' });

  let netStatus = await checkInternetAccess();
  if (!netStatus.online) {
    netStatus = await checkInternetAccess({ force: true });
    if (!netStatus.online) {
      throw buildOfflineGeminiError(netStatus.reason);
    }
  }

  const [dbHistory, memories, recentTests] = await Promise.all([
    storage.listAiMessages(params.userId, params.scopeKey, 24),
    storage.listAiMemories(params.userId, 25),
    storage.listTestResults(params.userId, 12),
  ]);
  const ai = new GoogleGenAI({ apiKey });

  const effectiveHistory: Array<{ role: 'user' | 'assistant'; content: string }> =
    dbHistory.length > 0
      ? dbHistory.map((m) => {
          let text = m.content;
          if (m.role === 'assistant' && m.quiz) {
            const qSummary = m.quiz.submission
              ? `\n[Interactive Quiz "${m.quiz.title}" — Submitted Score: ${m.quiz.submission.score}/${m.quiz.submission.maxScore} (${m.quiz.submission.percentage}%). ${m.quiz.submission.results
                  .map((r) => `${r.questionId}: ${r.status} (answered "${r.userAnswerDisplay}")`)
                  .join('; ')}]`
              : `\n[Interactive Quiz "${m.quiz.title}" (${m.quiz.questions.length} questions) — Awaiting student submission]`;
            text = `${text}${qSummary}`;
          }
          return { role: m.role, content: text };
        })
      : (params.clientHistory || []).slice(-16);

  const contents: Content[] = effectiveHistory.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const currentParts: Part[] = [{ text: params.message }];
  contents.push({ role: 'user', parts: currentParts });

  const collectedActions: AiModelAction[] = [];
  const collectedCitations: AiCitation[] = [];
  const collectedWidgets: AiSportsWidget[] = [];
  const quizRef: { current: AiQuizPayload | null } = { current: null };
  const systemInstruction = buildSystemInstruction(params.studioContext, memories, recentTests);
  let activeModel = model;
  let finalReplyText = '';

  const openStreamWithFallback = async () => {
    const candidates = Array.from(new Set([activeModel, ...FALLBACK_MODELS]));
    let lastErr: unknown;
    for (let idx = 0; idx < candidates.length; idx++) {
      const candidate = candidates[idx];
      for (let retry = 0; retry < 2; retry++) {
        try {
          const s = await ai.models.generateContentStream({
            model: candidate,
            contents,
            config: {
              systemInstruction,
              tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
              temperature: 0.35,
            },
          });
          activeModel = candidate;
          return s;
        } catch (err: any) {
          lastErr = err;
          if (isNetworkError(err)) {
            markInternetOfflineCache('no-internet');
            const net = await checkInternetAccess({ force: true });
            if (!net.online) {
              throw buildOfflineGeminiError(net.reason);
            }
          }
          const parsed = extractGoogleErrorMessage(err);
          const isTransient = /fetch failed|econnreset|etimedout|socket|503|unavailable|high demand/i.test(parsed.message);
          const canSwitchModel =
            parsed.status === 404 || parsed.status === 503 || /no longer available|high demand|unavailable/i.test(parsed.message);

          if (isTransient && retry === 0) {
            await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          if (canSwitchModel) {
            break; // try next fallback model
          }
          throw err;
        }
      }
    }
    throw lastErr || new Error('Failed to open Gemini stream');
  };

  try {
    for (let turn = 0; turn < 6; turn++) {
      if (turn === 0) {
        onEvent({ type: 'status', label: 'Thinking…' });
      }

      const stream = await openStreamWithFallback();
      const collectedParts: Part[] = [];
      const calls: Array<{ name?: string; args?: Record<string, unknown> }> = [];
      let turnText = '';

      for await (const chunk of stream) {
        if (chunk.functionCalls?.length) {
          for (const fc of chunk.functionCalls) {
            calls.push(fc as { name?: string; args?: Record<string, unknown> });
          }
        }
        const chunkParts = chunk.candidates?.[0]?.content?.parts;
        if (chunkParts?.length) {
          for (const p of chunkParts) {
            if (p.text === '' && Object.keys(p).length === 1) continue;
            collectedParts.push(p);
          }
        }
        if (chunk.text) {
          turnText += chunk.text;
          onEvent({ type: 'delta', text: chunk.text });
        }
      }

      if (calls.length === 0) {
        finalReplyText = turnText.trim();
        break;
      }

      // Discard any pre-tool text so Turn 1 does not duplicate opening lines
      if (turnText) {
        onEvent({ type: 'reset_text' });
      }

      if (collectedParts.length > 0) {
        contents.push({ role: 'model', parts: collectedParts });
      }

      const fnResponseParts: Part[] = [];
      for (const call of calls) {
        if (
          call.name !== 'search_web' &&
          call.name !== 'search_medical_grounding' &&
          call.name !== 'read_webpage' &&
          call.name !== 'get_sports_scoreboard'
        ) {
          onEvent({
            type: 'status',
            label: describeToolActivity(call.name || '', (call.args || {}) as Record<string, any>),
          });
        }
        const result = await executeToolCall(
          params.userId,
          call.name || '',
          (call.args || {}) as Record<string, any>,
          params.studioContext,
          collectedActions,
          collectedCitations,
          collectedWidgets,
          quizRef,
          ai,
          activeModel,
          onEvent
        );
        fnResponseParts.push({
          functionResponse: {
            name: call.name || 'tool',
            response: result,
          },
        });
      }
      contents.push({ role: 'user', parts: fnResponseParts });
    }
  } catch (err: any) {
    if (err instanceof GeminiServiceError) {
      throw err;
    }
    if (isNetworkError(err)) {
      markInternetOfflineCache('no-internet');
      const net = await checkInternetAccess({ force: true });
      if (!net.online) {
        throw buildOfflineGeminiError(net.reason);
      }
      throw buildOfflineGeminiError('no-internet');
    }
    // If tools already produced a quiz or 3D actions cleanly on an earlier turn, preserve them cleanly
    if (!quizRef.current && collectedActions.length === 0) {
      const parsed = extractGoogleErrorMessage(err);
      const msg = parsed.message;

      if (/free tier is not available for this project|billing/i.test(msg)) {
        throw new GeminiServiceError(
          'PERMISSION_DENIED',
          `Google rejected this project’s free-tier request (403): ${msg}`,
          403
        );
      }
      if (/api key not valid|api_key_invalid/i.test(msg) || parsed.status === 401) {
        throw new GeminiServiceError(
          'INVALID_KEY',
          hosted
            ? 'Your GEMINI_API_KEY in Vercel Environment Variables appears invalid or revoked.'
            : 'Your GEMINI_API_KEY in .env appears invalid or revoked.',
          401
        );
      }
      if (parsed.status === 403 || parsed.apiStatus === 'PERMISSION_DENIED') {
        throw new GeminiServiceError('PERMISSION_DENIED', msg || 'Gemini API permission denied (403).', 403);
      }
      if (
        parsed.status === 429 ||
        parsed.apiStatus === 'RESOURCE_EXHAUSTED' ||
        /429|quota|rate limit|resource exhausted/i.test(msg)
      ) {
        throw buildRateLimitGeminiError(parsed);
      }
      throw new GeminiServiceError('UPSTREAM', `Gemini request failed: ${msg.slice(0, 220)}`, 502);
    }
  }

  if (!finalReplyText) {
    finalReplyText = quizRef.current
      ? `Here is your interactive quiz: **${quizRef.current.title}** (${quizRef.current.questions.length} questions). Answer below and submit when ready.`
      : collectedWidgets.length > 0
        ? `Here are the latest **${collectedWidgets[0].league}** games, schedules, and stats.`
        : collectedActions.length > 0
          ? `Here is the matching 3D view (${collectedActions[0].structureName || collectedActions[0].moduleTitle}).`
          : 'I could not generate a response for that prompt. Try rephrasing your question.';
    onEvent({ type: 'delta', text: finalReplyText });
  }

  const userMessage = await storage.saveAiMessage(params.userId, {
    scopeKey: params.scopeKey,
    role: 'user',
    content: params.message,
    actions: [],
  });

  const savedAssistant = await storage.saveAiMessage(params.userId, {
    scopeKey: params.scopeKey,
    role: 'assistant',
    content: finalReplyText,
    actions: collectedActions,
    citations: collectedCitations,
    quiz: quizRef.current,
    sportsWidgets: collectedWidgets,
  });

  const assistantMessage = sanitizeMessageForClient(savedAssistant);
  onEvent({ type: 'done', userMessage, assistantMessage });
  return { userMessage, assistantMessage };
}

export async function runKoraAiChat(params: {
  userId: string;
  scopeKey: string;
  message: string;
  studioContext: StudioAiContext;
}): Promise<{
  userMessage: AiChatMessageRecord;
  assistantMessage: AiChatMessageRecord;
}> {
  return runKoraAiChatStream(params, () => {});
}

export async function gradeKoraQuiz(params: {
  userId: string;
  messageId: string;
  exitedEarly?: boolean;
  answers: Record<string, { selectedIndex?: number; text?: string }>;
}): Promise<{ assistantMessage: AiChatMessageRecord }> {
  const msg = await storage.getAiMessageById(params.userId, params.messageId);
  if (!msg || !msg.quiz) {
    throw new GeminiServiceError('UPSTREAM', 'Quiz message not found.', 404);
  }

  const quiz = msg.quiz;
  const exitedEarly = Boolean(params.exitedEarly);
  const isQuestionAnswered = (q: AiQuizQuestion) => {
    const a = params.answers[q.id];
    if (!a) return false;
    return q.type === 'mcq' ? typeof a.selectedIndex === 'number' : Boolean(a.text?.trim());
  };
  const answeredQuestions = quiz.questions.filter(isQuestionAnswered);
  const textQuestions = quiz.questions.filter(
    (q) => q.type === 'text' && (!exitedEarly || isQuestionAnswered(q))
  );
  const aiGrades: Record<string, { status: 'correct' | 'partial' | 'incorrect'; feedback: string }> = {};
  let offlineTextFallback = false;

  const applyKeywordTextFallback = (reason: 'offline' | 'error') => {
    offlineTextFallback = reason === 'offline';
    const noteSuffix =
      reason === 'offline'
        ? ' (Checked offline via keywords — AI grading requires internet.)'
        : ' (Checked locally — compare against expected answer below.)';
    for (const q of textQuestions) {
      const ans = (params.answers[q.id]?.text || '').trim().toLowerCase();
      const exp = (q.sampleAnswer || '').trim().toLowerCase();
      if (!ans) {
        aiGrades[q.id] = { status: 'incorrect', feedback: 'No answer was entered.' };
      } else if (exp && (ans === exp || exp.includes(ans) || ans.includes(exp))) {
        aiGrades[q.id] = { status: 'correct', feedback: `Matches key concept.${noteSuffix}` };
      } else {
        aiGrades[q.id] = {
          status: 'partial',
          feedback: `Compare your answer with the expected answer below.${noteSuffix}`,
        };
      }
    }
  };

  if (textQuestions.length > 0) {
    const apiKey = getApiKey();
    const { model } = getGeminiStatus();
    const net = await checkInternetAccess();
    if (!net.online) {
      applyKeywordTextFallback('offline');
    } else if (apiKey) {
      const ai = new GoogleGenAI({ apiKey });
      const gradingItems = textQuestions.map((q) => ({
        questionId: q.id,
        question: q.question,
        expectedAnswer: q.sampleAnswer || q.explanation || '',
        studentAnswer: (params.answers[q.id]?.text || '').trim(),
      }));

      const prompt = [
        'You are Kora, a fair, accurate medical & anatomy grader.',
        'Mark each typed student answer against the question and expected answer.',
        '- Accept accurate anatomical/clinical synonyms and minor spelling slips as "correct".',
        '- Give "partial" when key concepts are partially right or incomplete.',
        '- Give "incorrect" when blank or factually wrong.',
        '- Provide concise 1-2 sentence personalized feedback for each.',
        '',
        'Questions & Student Answers JSON:',
        JSON.stringify(gradingItems, null, 2),
      ].join('\n');

      try {
        let activeModel = model;
        let res;
        try {
          res = await ai.models.generateContent({
            model: activeModel,
            contents: prompt,
            config: {
              temperature: 0.15,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  grades: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        questionId: { type: Type.STRING },
                        status: { type: Type.STRING, description: 'correct, partial, or incorrect' },
                        feedback: { type: Type.STRING },
                      },
                      required: ['questionId', 'status', 'feedback'],
                    },
                  },
                },
                required: ['grades'],
              },
            },
          });
        } catch (err: any) {
          const parsedErr = extractGoogleErrorMessage(err);
          if (activeModel !== FALLBACK_MODEL && (parsedErr.status === 404 || parsedErr.status === 503)) {
            activeModel = FALLBACK_MODEL;
            res = await ai.models.generateContent({
              model: activeModel,
              contents: prompt,
              config: {
                temperature: 0.15,
                responseMimeType: 'application/json',
              },
            });
          } else {
            throw err;
          }
        }

        const parsedJson = JSON.parse((res.text || '{}').trim());
        const list = Array.isArray(parsedJson?.grades) ? parsedJson.grades : [];
        for (const item of list) {
          const st = item.status === 'correct' || item.status === 'partial' ? item.status : 'incorrect';
          aiGrades[String(item.questionId)] = {
            status: st,
            feedback: String(item.feedback || ''),
          };
        }
      } catch (err: any) {
        const netAfter = isNetworkError(err) ? await checkInternetAccess({ force: true }) : { online: true };
        applyKeywordTextFallback(netAfter.online ? 'error' : 'offline');
      }
    }
  }

  let totalEarned = 0;
  const results: AiQuizQuestionResult[] = quiz.questions.map((q) => {
    const ans = params.answers[q.id] || {};
    if (q.type === 'mcq') {
      const opts = q.options || [];
      const correctIdx = typeof q.correctIndex === 'number' ? q.correctIndex : 0;
      const pickedIdx = typeof ans.selectedIndex === 'number' ? ans.selectedIndex : -1;
      const letter = (idx: number) => (idx >= 0 ? String.fromCharCode(65 + idx) : '—');
      if (exitedEarly && pickedIdx < 0) {
        return {
          questionId: q.id,
          status: 'unreached',
          score: 0,
          userAnswerDisplay: 'Not answered (exited early)',
          correctAnswerDisplay: opts[correctIdx] ? `${letter(correctIdx)}. ${opts[correctIdx]}` : '—',
          feedback: 'Skipped when exiting the quiz early.',
          explanation: q.explanation || '',
        };
      }
      const isRight = pickedIdx === correctIdx;
      const score = isRight ? 1 : 0;
      totalEarned += score;
      return {
        questionId: q.id,
        status: isRight ? 'correct' : 'incorrect',
        score,
        userAnswerDisplay: pickedIdx >= 0 && opts[pickedIdx] ? `${letter(pickedIdx)}. ${opts[pickedIdx]}` : 'Not answered',
        correctAnswerDisplay: opts[correctIdx] ? `${letter(correctIdx)}. ${opts[correctIdx]}` : '—',
        feedback: isRight ? 'Spot on!' : pickedIdx < 0 ? 'Skipped — review the correct answer below.' : 'Not quite — check the key distinction below.',
        explanation: q.explanation || '',
      };
    }

    const typed = (ans.text || '').trim();
    if (exitedEarly && !typed) {
      return {
        questionId: q.id,
        status: 'unreached',
        score: 0,
        userAnswerDisplay: 'Not answered (exited early)',
        correctAnswerDisplay: q.sampleAnswer || 'See explanation',
        feedback: 'Skipped when exiting the quiz early.',
        explanation: q.explanation || '',
      };
    }
    const g = aiGrades[q.id] || {
      status: typed ? ('partial' as const) : ('incorrect' as const),
      feedback: typed ? 'Recorded — compare against the model answer.' : 'No answer provided.',
    };
    const score = g.status === 'correct' ? 1 : g.status === 'partial' ? 0.5 : 0;
    totalEarned += score;

    return {
      questionId: q.id,
      status: g.status,
      score,
      userAnswerDisplay: typed || 'Not answered',
      correctAnswerDisplay: q.sampleAnswer || 'See explanation',
      feedback: g.feedback,
      explanation: q.explanation || '',
    };
  });

  const maxScore = exitedEarly && answeredQuestions.length > 0 ? answeredQuestions.length : quiz.questions.length;
  const percentage = maxScore > 0 ? Math.round((totalEarned / maxScore) * 100) : 0;
  const summary = exitedEarly
    ? `Exited early (${answeredQuestions.length} of ${quiz.questions.length} answered) · Scored ${totalEarned}/${maxScore} (${percentage}%).`
    : percentage >= 85
      ? `Strong mastery (${totalEarned}/${maxScore}). Great recall!`
      : percentage >= 60
        ? `Solid effort (${totalEarned}/${maxScore}). Review the missed pearls below.`
        : `Scored ${totalEarned}/${maxScore}. Check the explanations below or ask Kora to walk through any missed item in 3D.`;

  const updatedQuiz: AiQuizPayload = {
    ...quiz,
    submission: {
      submittedAt: Date.now(),
      answers: params.answers,
      score: totalEarned,
      maxScore,
      percentage,
      summary,
      ...(exitedEarly ? { exitedEarly: true } : {}),
      ...(offlineTextFallback
        ? {
            offlineNotice:
              'Typed answer grading used offline keyword comparison because no internet connection was detected.',
          }
        : {}),
      results,
    },
  };

  const updatedMsg = await storage.updateAiMessageQuiz(params.userId, msg.id, updatedQuiz);

  // Persist graded AI quiz into unified per-user test_results (skip empty 0-answered exits)
  if (!exitedEarly || answeredQuestions.length > 0) {
    try {
      const details: TestResultDetailItem[] = quiz.questions.map((q, idx) => {
        const r = results.find((res) => res.questionId === q.id);
        return {
          id: q.id || `q${idx + 1}`,
          question: q.question,
          userAnswer: r?.userAnswerDisplay || 'Not answered',
          correctAnswer: r?.correctAnswerDisplay || q.sampleAnswer || '—',
          status: r?.status || 'incorrect',
          feedback: r?.feedback,
          explanation: r?.explanation || q.explanation,
          moduleSlug: q.moduleSlug,
          structureKey: q.structureKey,
        };
      });
      const typesUsed = new Set(quiz.questions.map((q) => q.type));
      const baseMode =
        typesUsed.has('mcq') && typesUsed.has('text')
          ? 'Mixed (MCQ + Typed)'
          : typesUsed.has('text')
            ? 'Typed Recall'
            : 'MCQ';
      const modeLabel = exitedEarly
        ? `${baseMode} · Exited (${answeredQuestions.length}/${quiz.questions.length})`
        : baseMode;

      await storage.upsertTestResult(params.userId, {
        testKey: `ai:${quiz.id || quiz.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`,
        source: 'ai_quiz',
        moduleId: quiz.questions.find((q) => q.moduleSlug)?.moduleSlug ?? null,
        moduleTitle: quiz.topic || null,
        title: quiz.title,
        mode: modeLabel,
        score: totalEarned,
        total: maxScore,
        percentage,
        durationMs: 0,
        bestStreak: 0,
        summary,
        details,
      });
    } catch (err) {
      console.warn('Could not persist AI quiz to test_results:', err);
    }
  }

  return { assistantMessage: sanitizeMessageForClient(updatedMsg || { ...msg, quiz: updatedQuiz }) };
}

