import type { AiCitation } from '../../shared/schema';
import { isNetworkError } from './connectivity';

let domLibsPromise: Promise<{ JSDOM: typeof import('jsdom').JSDOM; Readability: typeof import('@mozilla/readability').Readability }> | null = null;
function getDomLibs() {
  if (!domLibsPromise) {
    domLibsPromise = Promise.all([import('jsdom'), import('@mozilla/readability')]).then(
      ([jsdomMod, readMod]) => ({
        JSDOM: jsdomMod.JSDOM,
        Readability: readMod.Readability,
      })
    );
  }
  return domLibsPromise;
}

export interface GroundingFaviconItem {
  domain: string;
  siteName?: string;
  iconUrl: string;
}

export interface GroundingStatusEmitter {
  (label: string, favicons?: GroundingFaviconItem[]): void;
}

interface CandidateFinding {
  sourceName: string;
  siteName: string;
  title: string;
  url: string;
  domain: string;
  faviconUrl: string;
  snippet: string;
  score: number;
  readableHtml?: boolean;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where',
  'which', 'how', 'does', 'into', 'about', 'between', 'versus', 'compare',
  'explain', 'describe', 'tell', 'could', 'would', 'their', 'these', 'those',
  'look', 'check', 'search', 'find', 'open', 'read', 'site', 'website', 'page', 'link',
]);

const GENERIC_DESCRIPTORS = new Set([
  'mechanism', 'action', 'clinical', 'effects', 'effect', 'overview', 'summary',
  'role', 'function', 'treatment', 'management', 'pathophysiology', 'anatomy',
  'pharmacology', 'diagnosis', 'causes', 'symptoms', 'properties', 'uses',
  'latest', 'today', 'current', 'upcoming', 'schedule', 'scores', 'stats', 'standings',
]);

const KNOWN_SITE_NAMES: Record<string, string> = {
  'espn.com': 'ESPN',
  'nba.com': 'NBA.com',
  'nfl.com': 'NFL.com',
  'nhl.com': 'NHL.com',
  'mlb.com': 'MLB.com',
  'premierleague.com': 'Premier League',
  'uefa.com': 'UEFA.com',
  'fifa.com': 'FIFA',
  'bbcsport.com': 'BBC Sport',
  'bbc.com': 'BBC',
  'bbc.co.uk': 'BBC',
  'reuters.com': 'Reuters',
  'apnews.com': 'AP News',
  'cnn.com': 'CNN',
  'nytimes.com': 'The New York Times',
  'theguardian.com': 'The Guardian',
  'en.wikipedia.org': 'Wikipedia',
  'wikipedia.org': 'Wikipedia',
  'pubmed.ncbi.nlm.nih.gov': 'PubMed',
  'pmc.ncbi.nlm.nih.gov': 'PubMed Central',
  'ncbi.nlm.nih.gov': 'NCBI / StatPearls',
  'medlineplus.gov': 'MedlinePlus',
  'europepmc.org': 'Europe PMC',
  'dailymed.nlm.nih.gov': 'DailyMed',
  'fda.gov': 'FDA',
  'github.com': 'GitHub',
  'docs.github.com': 'GitHub Docs',
  'stackoverflow.com': 'Stack Overflow',
  'developer.mozilla.org': 'MDN Web Docs',
  'arxiv.org': 'arXiv',
  'nature.com': 'Nature',
  'science.org': 'Science',
  'nejm.org': 'NEJM',
  'thelancet.com': 'The Lancet',
  'jamanetwork.com': 'JAMA Network',
  'mayoclinic.org': 'Mayo Clinic',
  'clevelandclinic.org': 'Cleveland Clinic',
  'webmd.com': 'WebMD',
  'healthline.com': 'Healthline',
  'who.int': 'WHO',
  'cdc.gov': 'CDC',
  'cbssports.com': 'CBS Sports',
  'bleacherreport.com': 'Bleacher Report',
  'theathletic.com': 'The Athletic',
  'skysports.com': 'Sky Sports',
  'goal.com': 'GOAL',
  'formula1.com': 'Formula 1',
  'basketball-reference.com': 'Basketball Reference',
};

const NAMED_BRAND_DOMAINS: Array<[RegExp, string]> = [
  [/\bespn\b/i, 'espn.com'],
  [/\bnba\.com\b|\bnba official\b/i, 'nba.com'],
  [/\bnfl\.com\b/i, 'nfl.com'],
  [/\bpremier\s*league\b/i, 'premierleague.com'],
  [/\buefa\b/i, 'uefa.com'],
  [/\bwikipedia\b|\bwiki\b/i, 'en.wikipedia.org'],
  [/\bbbc\b/i, 'bbc.com'],
  [/\breuters\b/i, 'reuters.com'],
  [/\bap\s*news\b/i, 'apnews.com'],
  [/\bmayo\s*clinic\b/i, 'mayoclinic.org'],
  [/\bcleveland\s*clinic\b/i, 'clevelandclinic.org'],
  [/\bmedlineplus\b/i, 'medlineplus.gov'],
  [/\bpubmed\b/i, 'pubmed.ncbi.nlm.nih.gov'],
  [/\bgithub\b/i, 'github.com'],
  [/\bmdn\b/i, 'developer.mozilla.org'],
  [/\bstack\s*overflow\b/i, 'stackoverflow.com'],
  [/\barxiv\b/i, 'arxiv.org'],
  [/\bsamplesize1\b/i, 'samplesize1.com'],
];

export function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function resolveSiteName(domain: string, hint?: string): string {
  const cleanDomain = domain.replace(/^www\./i, '').toLowerCase();
  if (KNOWN_SITE_NAMES[cleanDomain]) return KNOWN_SITE_NAMES[cleanDomain];

  if (hint) {
    const cleanHint = hint.trim();
    if (
      cleanHint &&
      cleanHint.length <= 36 &&
      !/^(doi\.org|google news|bing|web|unknown)$/i.test(cleanHint) &&
      !cleanHint.includes('http')
    ) {
      return cleanHint;
    }
  }

  return cleanDomain || 'Web';
}

export function buildFaviconUrl(domain: string): string {
  if (!domain) return '';
  return `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(`https://${domain}`)}&sz=64`;
}

export function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    if (/^127\.|^10\.|^192\.168\.|^169\.254\./.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return false;
    return host.includes('.');
  } catch {
    return false;
  }
}

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 4200,
  headers?: Record<string, string>
): Promise<{ ok: boolean; status: number; finalUrl: string; contentType: string; text: string }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8',
        ...headers,
      },
    });
    const text = await res.text();
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || url,
      contentType: res.headers.get('content-type') || '',
      text,
    };
  } finally {
    clearTimeout(timer);
  }
}

function cleanText(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function tokenizeQuery(query: string): {
  subjectTokens: string[];
  detailTokens: string[];
  allTokens: string[];
} {
  const raw = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  const unique = Array.from(new Set(raw));
  const subjectTokens = unique.filter((w) => !GENERIC_DESCRIPTORS.has(w));
  const detailTokens = unique.filter((w) => GENERIC_DESCRIPTORS.has(w));
  return {
    subjectTokens: subjectTokens.length > 0 ? subjectTokens : unique,
    detailTokens,
    allTokens: unique,
  };
}

function looksBiomedical(query: string): boolean {
  return /\b(anatomy|anatomical|muscle|bone|nerve|vein|artery|organ|heart|brain|lung|kidney|liver|spleen|joint|ligament|tendon|cranial|spine|vertebra|thorax|pelvis|abdomen|clinical|medicine|medical|drug|dose|dosing|mg|toxicity|adverse|contraindic|fda|receptor|agonist|antagonist|inhibitor|blocker|ssri|antibiotic|medication|pharmacology|pathology|physiology|disease|syndrome|symptom|treatment|diagnosis|therapy|patient|cell|enzyme|protein|virus|bacteria|infection|cancer|tumor|blood|serum|renal|hepatic|cardiac|pulmonary|neuro|serotonin|dopamine|mdma|insulin|diabetes|hypertension|sepsis|stroke|fracture)\b/i.test(
    query
  );
}

function scoreCandidate(
  subjectTokens: string[],
  detailTokens: string[],
  fullQueryLower: string,
  title: string,
  snippet: string,
  preferredDomain?: string,
  candidateDomain?: string,
  candidateUrl?: string
): number {
  const tLower = title.toLowerCase();
  const sLower = snippet.toLowerCase();
  const uLower = `${candidateDomain || ''} ${candidateUrl || ''}`.toLowerCase();
  let score = 0;

  if (preferredDomain && candidateDomain && candidateDomain.includes(preferredDomain)) {
    score += 8;
  }

  if (fullQueryLower.length >= 4 && (tLower.includes(fullQueryLower) || sLower.includes(fullQueryLower))) {
    score += 10;
  }

  const primary = subjectTokens[0];
  let matchedSubjectInTitle = 0;

  if (primary) {
    if (tLower.includes(primary)) {
      score += 9;
      matchedSubjectInTitle++;
    } else if (uLower.includes(primary)) {
      score += 6.5;
      matchedSubjectInTitle++;
    } else if (sLower.includes(primary)) {
      score += 4;
    } else if (primary.length >= 3 && !preferredDomain) {
      score -= 6;
    }
  }

  for (const tok of subjectTokens.slice(1)) {
    if (tLower.includes(tok)) {
      score += 4.5;
      matchedSubjectInTitle++;
    } else if (uLower.includes(tok)) {
      score += 4.0;
      matchedSubjectInTitle++;
    } else if (sLower.includes(tok)) {
      score += 2.0;
    }
  }

  for (const tok of detailTokens) {
    if (tLower.includes(tok)) score += 1.5;
    else if (sLower.includes(tok)) score += 0.7;
  }

  if (subjectTokens.length >= 1 && matchedSubjectInTitle === 0 && score < 4) {
    score -= 2.0;
  }
  return score;
}

async function extractHtmlMetadataAndContent(
  html: string,
  finalUrl: string
): Promise<{
  title: string;
  siteName: string;
  faviconUrl: string;
  content: string;
  blocked: boolean;
}> {
  const headSlice = html.slice(0, 6000);
  const blocked =
    /verify you are human|captcha|cf-turnstile|attention required! \| cloudflare|unusual traffic/i.test(
      headSlice
    ) && !/<article|<main/i.test(html);

  const { JSDOM, Readability } = await getDomLibs();
  const dom = new JSDOM(html, { url: finalUrl });
  const doc = dom.window.document;
  const domain = extractDomain(finalUrl);

  // Extract actual website <link rel="icon"> so niche & custom sites display their genuine icon
  let faviconUrl = '';
  const iconLinks = Array.from(
    doc.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')
  );
  for (const el of iconLinks) {
    const href = el.getAttribute('href')?.trim();
    if (href && !href.startsWith('data:image/svg+xml,<svg></svg>')) {
      try {
        faviconUrl = new URL(href, finalUrl).href;
        break;
      } catch {
        // ignore invalid icon href
      }
    }
  }
  if (!faviconUrl && domain) {
    faviconUrl = buildFaviconUrl(domain);
  }

  const ogSiteName = doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim();
  const appName = doc.querySelector('meta[name="application-name"]')?.getAttribute('content')?.trim();
  const siteName = resolveSiteName(domain, ogSiteName || appName);

  // Capture compact table rows if page contains scores/schedules/specs
  const tableRows: string[] = [];
  const tables = Array.from(doc.querySelectorAll('table')).slice(0, 3);
  for (const tbl of tables) {
    const trs = Array.from(tbl.querySelectorAll('tr')).slice(0, 14);
    for (const tr of trs) {
      const cells = Array.from(tr.querySelectorAll('th,td'))
        .map((c) => cleanText(c.textContent || ''))
        .filter(Boolean);
      if (cells.length >= 2) {
        tableRows.push(cells.join(' | '));
      }
    }
  }

  const parsed = new Readability(doc).parse();
  const bodyText = cleanText(parsed?.textContent || doc.body?.textContent || '');
  const title = cleanText(parsed?.title || doc.title || siteName || domain);

  const combined =
    tableRows.length > 0
      ? `${bodyText.slice(0, 1800)}\n\n[Extracted Table Data]\n${tableRows.slice(0, 20).join('\n')}`
      : bodyText.slice(0, 2600);

  return {
    title,
    siteName,
    faviconUrl,
    content: combined,
    blocked,
  };
}

/** Reads any specific public URL or named domain directly, capturing its real title, siteName, favicon, and content. */
export async function readWebpage(
  rawUrlOrDomain: string,
  collectedCitations: AiCitation[],
  emitStatus?: GroundingStatusEmitter
): Promise<Record<string, unknown>> {
  let target = rawUrlOrDomain.trim().replace(/^<|>$/g, '');
  if (!/^https?:\/\//i.test(target)) {
    target = `https://${target}`;
  }

  if (!isSafePublicUrl(target)) {
    return {
      ok: false,
      error: 'Only public http/https website URLs can be read.',
    };
  }

  const initialDomain = extractDomain(target);
  const initialSite = resolveSiteName(initialDomain);
  emitStatus?.(`Opening ${initialSite}…`, [
    { domain: initialDomain, siteName: initialSite, iconUrl: buildFaviconUrl(initialDomain) },
  ]);

  const fetchTargetWithWwwRetry = async (urlStr: string) => {
    try {
      return await fetchTextWithTimeout(urlStr, 5000);
    } catch (firstErr: any) {
      const parsed = new URL(urlStr);
      const code = String(firstErr?.cause?.code || firstErr?.code || '');
      const retryWww =
        !parsed.hostname.startsWith('www.') &&
        (/CERT|TLS|ALTNAME|ECONNREFUSED|ENOTFOUND/i.test(code) || /certificate|altname/i.test(String(firstErr?.message)));
      if (retryWww) {
        parsed.hostname = `www.${parsed.hostname}`;
        return await fetchTextWithTimeout(parsed.href, 5000);
      }
      throw firstErr;
    }
  };

  try {
    const res = await fetchTargetWithWwwRetry(target);
    const finalDomain = extractDomain(res.finalUrl) || initialDomain;

    if (!res.ok) {
      return {
        ok: false,
        url: res.finalUrl,
        domain: finalDomain,
        status: res.status,
        error: `Website returned HTTP ${res.status}.`,
      };
    }

    if (res.contentType.includes('application/json')) {
      const jsonSnippet = res.text.slice(0, 2600);
      const fav = buildFaviconUrl(finalDomain);
      const siteName = resolveSiteName(finalDomain);
      emitStatus?.(`Reading ${siteName}…`, [{ domain: finalDomain, siteName, iconUrl: fav }]);
      if (!collectedCitations.some((c) => c.url === res.finalUrl)) {
        collectedCitations.push({
          title: `${siteName} (${finalDomain})`,
          url: res.finalUrl,
          domain: finalDomain,
          siteName,
          faviconUrl: fav,
          snippet: jsonSnippet.slice(0, 220),
        });
      }
      return { ok: true, url: res.finalUrl, domain: finalDomain, siteName, content: jsonSnippet };
    }

    const meta = await extractHtmlMetadataAndContent(res.text, res.finalUrl);
    if (meta.blocked) {
      return {
        ok: false,
        blockedByCaptcha: true,
        url: res.finalUrl,
        domain: finalDomain,
        note: `${meta.siteName} blocked automated reading with an anti-bot or verification gate. Explain honestly that automated reading was blocked by the site and never bypass verification challenges.`,
      };
    }

    emitStatus?.(`Reading ${meta.siteName}…`, [
      { domain: finalDomain, siteName: meta.siteName, iconUrl: meta.faviconUrl },
    ]);

    const newCit: AiCitation = {
      title: (meta.title || meta.siteName).slice(0, 120),
      url: res.finalUrl,
      domain: finalDomain,
      siteName: meta.siteName,
      faviconUrl: meta.faviconUrl,
      snippet: meta.content.slice(0, 220),
    };
    const existingIdx = collectedCitations.findIndex(
      (c) => c.url.replace(/\/+$/, '').toLowerCase() === res.finalUrl.replace(/\/+$/, '').toLowerCase()
    );
    if (existingIdx >= 0) {
      collectedCitations[existingIdx] = newCit;
    } else {
      collectedCitations.push(newCit);
    }

    return {
      ok: true,
      url: res.finalUrl,
      domain: finalDomain,
      siteName: meta.siteName,
      title: meta.title,
      content: meta.content,
    };
  } catch (err: any) {
    if (isNetworkError(err)) {
      return {
        ok: false,
        offline: true,
        error: `Could not reach ${initialSite} because there is no active internet connection.`,
      };
    }
    return {
      ok: false,
      url: target,
      error: `Could not read ${initialSite}: ${err?.message || 'timeout'}`,
    };
  }
}

function decodeDdgRedirect(rawHref: string): string {
  try {
    const full = rawHref.startsWith('//') ? `https:${rawHref}` : rawHref;
    const u = new URL(full, 'https://lite.duckduckgo.com');
    const uddg = u.searchParams.get('uddg');
    if (uddg && isSafePublicUrl(uddg)) return uddg;
    if (isSafePublicUrl(full) && !u.hostname.includes('duckduckgo.com')) return full;
  } catch {
    // ignore malformed link
  }
  return '';
}

async function fetchDuckDuckGoLite(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const url = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
  const res = await fetchTextWithTimeout(url, 5200, {
    'Accept-Language': 'en-US,en;q=0.9',
  });
  if (!res.ok) return [];

  // Respect anti-bot challenges strictly; never bypass
  if (/anomaly|challenge-form|verify you are human/i.test(res.text.slice(0, 8000)) && !res.text.includes('result-link')) {
    return [];
  }

  const { JSDOM } = await getDomLibs();
  const dom = new JSDOM(res.text, { url });
  const doc = dom.window.document;
  const links = Array.from(doc.querySelectorAll('a.result-link'));

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (const a of links) {
    const href = a.getAttribute('href') || '';
    const targetUrl = decodeDdgRedirect(href);
    const title = cleanText(a.textContent || '');
    if (!title || !targetUrl) continue;

    const domain = extractDomain(targetUrl);
    if (!domain) continue;

    let snippet = '';
    let row: Element | null = a.closest('tr')?.nextElementSibling || null;
    for (let step = 0; step < 3 && row; step++) {
      const snipEl = row.querySelector('.result-snippet');
      if (snipEl) {
        snippet = cleanText(snipEl.textContent || '');
        break;
      }
      row = row.nextElementSibling;
    }

    const siteName = resolveSiteName(domain);
    out.push({
      sourceName: siteName,
      siteName,
      title,
      url: targetUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: snippet.slice(0, 750) || title,
      readableHtml: true,
    });
    if (out.length >= 8) break;
  }
  return out;
}

async function fetchGoogleNewsRss(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetchTextWithTimeout(url, 4200);
  if (!res.ok) return [];

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(res.text)) !== null) {
    const block = m[1] || '';
    const rawTitle = cleanText(decodeXmlEntities(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || ''));
    const link = decodeXmlEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
    const pubDate = cleanText(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '');
    const sourceMatch = block.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
    const publisherUrl = decodeXmlEntities(sourceMatch?.[1] || '').trim();
    const publisherName = cleanText(decodeXmlEntities(sourceMatch?.[2] || ''));

    // Use the ACTUAL publisher domain & siteName for icons/labels instead of news.google.com
    const domain = extractDomain(publisherUrl) || extractDomain(link);
    if (!rawTitle || !domain || domain === 'news.google.com') continue;

    const siteName = resolveSiteName(domain, publisherName);
    const cleanTitle = rawTitle.replace(/\s+-\s+[^-]+$/, '').trim() || rawTitle;

    out.push({
      sourceName: siteName,
      siteName,
      title: cleanTitle,
      url: link || publisherUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: `${cleanTitle} (${siteName}${pubDate ? ` · ${pubDate.slice(0, 16)}` : ''})`,
      readableHtml: false,
    });
    if (out.length >= 5) break;
  }
  return out;
}

function reconstructOpenAlexAbstract(inv: Record<string, number[]> | null | undefined): string {
  if (!inv || typeof inv !== 'object') return '';
  const words: string[] = [];
  for (const [word, positions] of Object.entries(inv)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (pos >= 0 && pos < 350) words[pos] = word;
    }
  }
  return words.filter(Boolean).join(' ').trim();
}

async function fetchOpenAlex(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=5&sort=relevance_score:desc`;
  const res = await fetchTextWithTimeout(url, 4000);
  if (!res.ok) return [];
  const data = JSON.parse(res.text) as any;
  const results = Array.isArray(data?.results) ? data.results : [];

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (const w of results) {
    const title = String(w?.title || '').trim();
    const oaUrl = String(w?.open_access?.oa_url || '').trim();
    const landing = String(w?.primary_location?.landing_page_url || '').trim();
    const nonDoi =
      [oaUrl, landing].find((u) => u && !/^https?:\/\/(dx\.)?doi\.org\//i.test(u)) || '';
    const targetUrl = nonDoi || oaUrl || landing || String(w?.doi || '').trim();
    if (!title || !targetUrl) continue;
    const domain = extractDomain(targetUrl);
    if (!domain) continue;
    const journal = String(w?.primary_location?.source?.display_name || '');
    const siteName = resolveSiteName(domain, journal);
    const abstract = reconstructOpenAlexAbstract(w?.abstract_inverted_index);
    out.push({
      sourceName: siteName,
      siteName,
      title,
      url: targetUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: abstract.slice(0, 700) || `${title} — ${siteName}`,
      readableHtml: Boolean(oaUrl && !oaUrl.endsWith('.pdf')),
    });
  }
  return out;
}

async function fetchMedlinePlus(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const url = `https://wsearch.nlm.nih.gov/ws/query?db=healthTopics&term=${encodeURIComponent(query)}&retmax=3`;
  const res = await fetchTextWithTimeout(url, 4000);
  if (!res.ok) return [];
  const docs: Array<{ url: string; body: string }> = [];
  const docRe = /<document[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/document>/g;
  let match: RegExpExecArray | null;
  while ((match = docRe.exec(res.text)) !== null) {
    docs.push({ url: match[1] || '', body: match[2] || '' });
  }

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (const d of docs) {
    const docUrl = decodeXmlEntities(d.url).trim();
    const body = d.body;
    const title = cleanText(decodeXmlEntities(body.match(/<content name="title">([\s\S]*?)<\/content>/)?.[1] || ''));
    const snippet = cleanText(decodeXmlEntities(body.match(/<content name="FullSummary">([\s\S]*?)<\/content>/)?.[1] || '')).slice(0, 800);
    const domain = extractDomain(docUrl) || 'medlineplus.gov';
    if (title && docUrl) {
      out.push({
        sourceName: 'MedlinePlus',
        siteName: 'MedlinePlus',
        title,
        url: docUrl,
        domain,
        faviconUrl: buildFaviconUrl(domain),
        snippet: snippet || title,
        readableHtml: true,
      });
    }
  }
  return out;
}

async function fetchNcbiBooks(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=books&term=${encodeURIComponent(query)}&retmax=3&retmode=json`;
  const sr = await fetchTextWithTimeout(searchUrl, 3800);
  if (!sr.ok) return [];
  const sj = JSON.parse(sr.text) as any;
  const ids: string[] = Array.isArray(sj?.esearchresult?.idlist) ? sj.esearchresult.idlist : [];
  if (ids.length === 0) return [];

  const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=books&id=${ids.join(',')}&retmode=json`;
  const er = await fetchTextWithTimeout(sumUrl, 3800);
  if (!er.ok) return [];
  const ej = JSON.parse(er.text) as any;

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (const id of ids) {
    const rec = ej?.result?.[id];
    const title = String(rec?.title || '').trim();
    const acc = String(rec?.book || rec?.chapteraccessionid || '').trim();
    const docUrl = acc
      ? `https://www.ncbi.nlm.nih.gov/books/${acc}/`
      : `https://www.ncbi.nlm.nih.gov/books/?term=${encodeURIComponent(title || query)}`;
    if (title) {
      out.push({
        sourceName: 'NCBI / StatPearls',
        siteName: 'NCBI / StatPearls',
        title,
        url: docUrl,
        domain: 'ncbi.nlm.nih.gov',
        faviconUrl: buildFaviconUrl('ncbi.nlm.nih.gov'),
        snippet: cleanText(String(rec?.booktitle || title)),
        readableHtml: Boolean(acc),
      });
    }
  }
  return out;
}

async function fetchPubMed(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmax=3&sort=relevance&retmode=json`;
  const sr = await fetchTextWithTimeout(searchUrl, 3800);
  if (!sr.ok) return [];
  const sj = JSON.parse(sr.text) as any;
  const ids: string[] = Array.isArray(sj?.esearchresult?.idlist) ? sj.esearchresult.idlist : [];
  if (ids.length === 0) return [];

  const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${ids.join(',')}&retmode=json`;
  const er = await fetchTextWithTimeout(sumUrl, 3800);
  if (!er.ok) return [];
  const ej = JSON.parse(er.text) as any;

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (const id of ids) {
    const rec = ej?.result?.[id];
    const title = cleanText(String(rec?.title || ''));
    if (!title) continue;
    const journal = String(rec?.fulljournalname || rec?.source || 'PubMed');
    out.push({
      sourceName: 'PubMed',
      siteName: 'PubMed',
      title,
      url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
      domain: 'pubmed.ncbi.nlm.nih.gov',
      faviconUrl: buildFaviconUrl('pubmed.ncbi.nlm.nih.gov'),
      snippet: `${title} — ${journal}`,
      readableHtml: true,
    });
  }
  return out;
}

async function fetchEuropePmc(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(query)}&resultType=core&pageSize=3&sort_cited=y&format=json`;
  const res = await fetchTextWithTimeout(url, 4000);
  if (!res.ok) return [];
  const data = JSON.parse(res.text) as any;
  const rows = Array.isArray(data?.resultList?.result) ? data.resultList.result : [];

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (const item of rows) {
    const title = String(item?.title || '').trim();
    const abs = cleanText(String(item?.abstractText || ''));
    const docUrl = item?.pmcid
      ? `https://europepmc.org/article/PMC/${item.pmcid}`
      : item?.pmid
        ? `https://europepmc.org/article/MED/${item.pmid}`
        : '';
    if (title && docUrl) {
      out.push({
        sourceName: 'Europe PMC',
        siteName: 'Europe PMC',
        title,
        url: docUrl,
        domain: 'europepmc.org',
        faviconUrl: buildFaviconUrl('europepmc.org'),
        snippet: abs.slice(0, 700) || title,
        readableHtml: false,
      });
    }
  }
  return out;
}

async function fetchWikipedia(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&utf8=1&format=json`;
  const res = await fetchTextWithTimeout(url, 3800);
  if (!res.ok) return [];
  const data = JSON.parse(res.text) as any;
  const hits = Array.isArray(data?.query?.search) ? data.query.search : [];
  if (hits.length === 0) return [];

  const topTitles = hits.slice(0, 2).map((h: any) => String(h.title || '').trim()).filter(Boolean);
  const summaries = await Promise.allSettled(
    topTitles.map((t: string) =>
      fetchTextWithTimeout(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/\s+/g, '_'))}`,
        3500
      ).then((r) => (r.ok ? JSON.parse(r.text) : null))
    )
  );

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (let i = 0; i < topTitles.length; i++) {
    const entry = summaries[i];
    const sum = entry.status === 'fulfilled' ? (entry.value as any) : null;
    const title = String(sum?.title || topTitles[i]);
    const pageUrl =
      sum?.content_urls?.desktop?.page ||
      `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
    const extract = cleanText(String(sum?.extract || hits[i]?.snippet || ''));
    out.push({
      sourceName: 'Wikipedia',
      siteName: 'Wikipedia',
      title,
      url: pageUrl,
      domain: 'en.wikipedia.org',
      faviconUrl: buildFaviconUrl('en.wikipedia.org'),
      snippet: extract.slice(0, 750),
      readableHtml: false,
    });
  }
  return out;
}

async function fetchOpenFdaIfRelevant(query: string): Promise<Array<Omit<CandidateFinding, 'score'>>> {
  const looksDrugRelated = /\b(drug|dose|dosing|mg|toxicity|adverse|contraindic|fda|receptor|agonist|antagonist|inhibitor|blocker|ssri|antibiotic|medication|pharmacology|overdose|mdma|amphetamine|serotonin)\b/i.test(
    query
  );
  if (!looksDrugRelated) return [];
  const { subjectTokens } = tokenizeQuery(query);
  const terms = subjectTokens.slice(0, 2).join('+');
  if (!terms) return [];
  const url = `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(terms)}&limit=2`;
  const res = await fetchTextWithTimeout(url, 3800);
  if (!res.ok) return [];
  const data = JSON.parse(res.text) as any;
  const rows = Array.isArray(data?.results) ? data.results : [];

  const out: Array<Omit<CandidateFinding, 'score'>> = [];
  for (const r of rows) {
    const brand = r?.openfda?.brand_name?.[0] || r?.openfda?.generic_name?.[0];
    if (!brand) continue;
    const ind = cleanText(String(r?.indications_and_usage?.[0] || ''));
    const warn = cleanText(String(r?.boxed_warning?.[0] || r?.warnings_and_cautions?.[0] || ''));
    const mech = cleanText(String(r?.mechanism_of_action?.[0] || ''));
    const snippet = [mech, ind, warn].filter(Boolean).join(' ').slice(0, 750);
    const setId = r?.set_id;
    const docUrl = setId
      ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`
      : `https://www.fda.gov/drugs`;
    const domain = extractDomain(docUrl) || 'fda.gov';
    const siteName = resolveSiteName(domain);
    out.push({
      sourceName: siteName,
      siteName,
      title: `${brand} — Official Prescribing Information`,
      url: docUrl,
      domain,
      faviconUrl: buildFaviconUrl(domain),
      snippet: snippet || brand,
      readableHtml: false,
    });
  }
  return out;
}

async function enrichCandidateFromPage(item: CandidateFinding): Promise<void> {
  if (!isSafePublicUrl(item.url) || item.url.includes('news.google.com/rss/')) return;
  try {
    const res = await fetchTextWithTimeout(item.url, 3600);
    if (!res.ok || !res.contentType.includes('text/html')) return;
    const meta = await extractHtmlMetadataAndContent(res.text, res.finalUrl);
    if (meta.blocked) return;
    const finalDomain = extractDomain(res.finalUrl) || item.domain;
    item.url = res.finalUrl;
    item.domain = finalDomain;
    item.siteName = meta.siteName || item.siteName;
    if (meta.faviconUrl) item.faviconUrl = meta.faviconUrl;
    if (meta.content.length > item.snippet.length) {
      item.snippet = meta.content.slice(0, 1400);
    }
  } catch {
    // keep existing snippet & favicon cleanly
  }
}

function detectTargetSiteDomain(query: string, explicitSite?: string): string | undefined {
  if (explicitSite) {
    const clean = explicitSite.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].toLowerCase();
    if (clean.includes('.')) return clean;
  }
  const explicitDomainMatch = query.match(
    /\b([a-z0-9-]{2,}\.(?:com|org|net|edu|gov|io|ai|co|uk|dev|app))\b/i
  );
  if (explicitDomainMatch) {
    return explicitDomainMatch[1].toLowerCase();
  }
  for (const [re, dom] of NAMED_BRAND_DOMAINS) {
    if (re.test(query)) return dom;
  }
  return undefined;
}

export async function searchBroadOpenWeb(
  query: string,
  collectedCitations: AiCitation[],
  emitStatus?: GroundingStatusEmitter,
  options?: { skipSearchStatus?: boolean; targetSite?: string }
): Promise<Record<string, unknown>> {
  const cleanQ = query.trim();

  // If the query itself is a direct URL, read that page immediately
  if (/^https?:\/\/\S+$/i.test(cleanQ)) {
    return readWebpage(cleanQ, collectedCitations, emitStatus);
  }

  const targetDomain = detectTargetSiteDomain(cleanQ, options?.targetSite);
  const { subjectTokens, detailTokens, allTokens } = tokenizeQuery(cleanQ);
  const fullLower = cleanQ.toLowerCase();

  const primarySubject = subjectTokens[0] || allTokens[0] || cleanQ;
  const conciseQuery = subjectTokens.slice(0, 3).join(' ') || primarySubject;
  const broadQuery = allTokens.slice(0, 6).join(' ') || conciseQuery;

  if (!options?.skipSearchStatus) {
    if (targetDomain) {
      const targetName = resolveSiteName(targetDomain);
      emitStatus?.(`Searching ${targetName} for "${cleanQ}"…`, [
        { domain: targetDomain, siteName: targetName, iconUrl: buildFaviconUrl(targetDomain) },
      ]);
    } else {
      emitStatus?.(`Searching the web for "${cleanQ}"…`);
    }
  }

  const calls: Array<Promise<Array<Omit<CandidateFinding, 'score'>>>> = [
    fetchDuckDuckGoLite(
      targetDomain ? `site:${targetDomain} ${broadQuery.replace(targetDomain, '').trim()}` : cleanQ
    ),
    fetchWikipedia(conciseQuery),
  ];

  // Add broader fallback web search when scoping to a brand/site domain
  if (targetDomain) {
    calls.push(fetchDuckDuckGoLite(cleanQ));
  }
  if (!looksBiomedical(cleanQ) || /\b(202[4-9]|today|latest|news|update|season|game|score|match)\b/i.test(cleanQ)) {
    calls.push(fetchGoogleNewsRss(targetDomain ? `${targetDomain} ${broadQuery}` : broadQuery));
  }

  if (looksBiomedical(cleanQ)) {
    calls.push(
      fetchOpenAlex(broadQuery),
      fetchPubMed(conciseQuery),
      fetchMedlinePlus(primarySubject),
      fetchNcbiBooks(conciseQuery),
      fetchEuropePmc(broadQuery),
      fetchOpenFdaIfRelevant(cleanQ)
    );
    if (conciseQuery !== primarySubject) {
      calls.push(fetchWikipedia(primarySubject));
    }
  }

  const providerCalls = await Promise.allSettled(calls);

  const rawCandidates: Array<Omit<CandidateFinding, 'score'>> = [];
  let networkFailures = 0;
  for (const res of providerCalls) {
    if (res.status === 'fulfilled') {
      rawCandidates.push(...res.value);
    } else if (isNetworkError(res.reason)) {
      networkFailures++;
    }
  }

  if (rawCandidates.length === 0 && networkFailures > 0 && networkFailures === providerCalls.length) {
    emitStatus?.('Web search failed (no internet connection)…');
    return {
      offline: true,
      unavailable: true,
      note: 'Live web search failed because there is no internet connection.',
    };
  }

  const scored: CandidateFinding[] = rawCandidates
    .map((c) => ({
      ...c,
      score: scoreCandidate(
        subjectTokens,
        detailTokens,
        fullLower,
        c.title,
        c.snippet,
        targetDomain,
        c.domain,
        c.url
      ),
    }))
    .filter((c) => c.score >= 1.0)
    .sort((a, b) => b.score - a.score);

  const seenUrls = new Set<string>(collectedCitations.map((c) => c.url.replace(/\/+$/, '').toLowerCase()));
  const seenTitles = new Set<string>(
    collectedCitations.map((c) => c.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48))
  );
  const domainCounts = new Map<string, number>();
  for (const existing of collectedCitations) {
    const dom = existing.domain || extractDomain(existing.url);
    if (dom) domainCounts.set(dom, (domainCounts.get(dom) || 0) + 1);
  }

  const selected: CandidateFinding[] = [];
  for (const item of scored) {
    const normUrl = item.url.replace(/\/+$/, '').toLowerCase();
    const normTitle = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48);
    if (seenUrls.has(normUrl) || (normTitle && seenTitles.has(normTitle))) continue;
    const maxForDomain = targetDomain && item.domain.includes(targetDomain) ? 4 : 2;
    const count = domainCounts.get(item.domain) || 0;
    if (count >= maxForDomain) continue;
    seenUrls.add(normUrl);
    if (normTitle) seenTitles.add(normTitle);
    domainCounts.set(item.domain, count + 1);
    selected.push(item);
    if (selected.length >= 6 || collectedCitations.length + selected.length >= 8) break;
  }

  if (selected.length === 0) {
    if (targetDomain) {
      return readWebpage(`https://${targetDomain}`, collectedCitations, emitStatus);
    }
    return {
      unavailable: true,
      note: 'No strong web matches found for those exact keywords. Try a simpler query or read a direct URL.',
    };
  }

  // Deep-read up to 3 readable pages BEFORE emitting final favicons/citations so real <link rel="icon"> & resolved URLs are captured
  const readableTargets = selected.filter((s) => s.readableHtml).slice(0, 3);
  if (readableTargets.length > 0) {
    await Promise.all(readableTargets.map((t) => enrichCandidateFromPage(t)));
  }

  const distinctFavicons: GroundingFaviconItem[] = [];
  for (const item of selected) {
    if (!distinctFavicons.some((f) => f.domain === item.domain)) {
      distinctFavicons.push({
        domain: item.domain,
        siteName: item.siteName,
        iconUrl: item.faviconUrl,
      });
    }
  }

  const siteSummary = distinctFavicons
    .slice(0, 3)
    .map((f) => f.siteName || f.domain)
    .join(', ');
  emitStatus?.(`Reading ${siteSummary}${distinctFavicons.length > 3 ? '…' : ''}`, distinctFavicons);

  for (const item of selected) {
    const cit: AiCitation = {
      title: item.title.slice(0, 120),
      url: item.url,
      domain: item.domain,
      siteName: item.siteName,
      faviconUrl: item.faviconUrl,
      snippet: item.snippet.slice(0, 220),
    };
    if (!collectedCitations.some((c) => c.url === cit.url)) {
      collectedCitations.push(cit);
    }
  }

  return {
    query: cleanQ,
    findings: selected.map((s) => ({
      siteName: s.siteName,
      domain: s.domain,
      title: s.title,
      url: s.url,
      excerpt: s.snippet,
    })),
    synthesisInstruction:
      'Use the retrieved excerpts directly to answer the exact question the user asked. Stay strictly aligned with the prompt and current date; do not append raw URLs (KORA renders clickable Sources cards automatically).',
  };
}
