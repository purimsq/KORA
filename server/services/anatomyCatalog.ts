import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CatalogModuleSummary {
  id: string;
  slug: string;
  title: string;
  focus: string;
  regions: Array<{ key: string; label: string; subs: Array<{ key: string; label: string }> }>;
}

export interface CatalogStructureEntry {
  moduleId: string;
  moduleSlug: string;
  moduleTitle: string;
  key: string;
  isGroup: boolean;
  name: string;
  tech: string;
  regionKey: string;
  regionLabel: string;
  subKey?: string;
  subLabel?: string;
  notes: Record<string, string>;
  tip?: string;
  searchBlob: string;
}

const MODULE_META: Array<{ id: string; slug: string; title: string; focus: string }> = [
  { id: 'skeletal', slug: 'skeletal', title: 'Skeletal System', focus: 'Axial & appendicular bones' },
  { id: 'muscular', slug: 'muscular', title: 'Muscular System', focus: 'Skeletal muscles, layers & actions' },
  { id: 'heart', slug: 'heart', title: 'Cardiovascular System', focus: 'Heart chambers, valves & vessels' },
  { id: 'brain', slug: 'brain', title: 'Brain & Neuroanatomy', focus: 'Cerebral lobes, cortex & brainstem' },
  { id: 'organs', slug: 'organs', title: 'Visceral Organs', focus: 'Thoracic, abdominal & pelvic viscera' },
  { id: 'nerves', slug: 'nerves', title: 'Nervous System', focus: 'Cranial, spinal & peripheral nerves' },
  { id: 'joints', slug: 'joints', title: 'Joints & Ligaments', focus: 'Articulations, capsules & ligaments' },
  { id: 'landmarks', slug: 'landmarks', title: 'Bone Landmarks', focus: 'Processes, fossae, foramina & ridges' },
  { id: 'lymphatic', slug: 'lymphatic', title: 'Lymphatic System', focus: 'Lymph nodes, trunks & lymphoid organs' },
  { id: 'dental', slug: 'dental', title: 'Dental Anatomy', focus: 'Permanent dentition, arches & roots' },
];

let cachedCatalog: {
  modules: CatalogModuleSummary[];
  entries: CatalogStructureEntry[];
  byModuleAndKey: Map<string, CatalogStructureEntry>;
} | null = null;

function resolveModulesDir(): string {
  const candidates = [
    path.join(__dirname, '..', 'client', 'public', 'anatomy', 'modules'),
    path.join(__dirname, '..', '..', 'client', 'public', 'anatomy', 'modules'),
    path.join(__dirname, 'public', 'anatomy', 'modules'),
    path.join(process.cwd(), 'client', 'public', 'anatomy', 'modules'),
    path.join(process.cwd(), 'dist', 'public', 'anatomy', 'modules'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

function loadCatalog() {
  if (cachedCatalog) return cachedCatalog;

  const baseDir = resolveModulesDir();
  const modules: CatalogModuleSummary[] = [];
  const entries: CatalogStructureEntry[] = [];
  const byModuleAndKey = new Map<string, CatalogStructureEntry>();

  for (const meta of MODULE_META) {
    const dataPath = path.join(baseDir, meta.slug, 'data.js');
    if (!fs.existsSync(dataPath)) continue;

    try {
      const raw = fs.readFileSync(dataPath, 'utf8');
      const braceIdx = raw.indexOf('{');
      if (braceIdx < 0) continue;
      const data = JSON.parse(raw.slice(braceIdx).replace(/;\s*$/, ''));

      const regions: CatalogModuleSummary['regions'] = (data.regions || []).map((r: any) => ({
        key: String(r.key),
        label: String(r.label || r.key),
        subs: (r.subs || []).map((s: any) => ({ key: String(s.key), label: String(s.label || s.key) })),
      }));
      modules.push({ id: meta.id, slug: meta.slug, title: meta.title, focus: meta.focus, regions });

      const regionMap = new Map<string, { label: string; subs: Map<string, string> }>();
      for (const r of regions) {
        regionMap.set(r.key, {
          label: r.label,
          subs: new Map(r.subs.map((s) => [s.key, s.label])),
        });
      }

      const addRecord = (key: string, obj: any, isGroup: boolean) => {
        const regionKey = String(obj.region || 'all');
        const subKey = obj.sub ? String(obj.sub) : undefined;
        const rInfo = regionMap.get(regionKey);
        const regionLabel = rInfo?.label || regionKey;
        const subLabel = subKey ? rInfo?.subs.get(subKey) || subKey : undefined;

        const rawNotes =
          data.notes?.[key] ||
          (obj.group && data.notes?.[obj.group]) ||
          (Array.isArray(obj.units) && obj.units.length ? data.notes?.[obj.units[0]] : null) ||
          {};
        const notes: Record<string, string> = {};
        for (const [nf, nv] of Object.entries(rawNotes)) {
          if (typeof nv === 'string' && nv.trim()) notes[nf] = nv.trim();
        }

        const tip =
          (subKey && data.tips?.[`${regionKey}/${subKey}`]) ||
          data.tips?.[regionKey] ||
          undefined;

        const name = String(obj.name || obj.tech || key);
        const tech = String(obj.tech || obj.name || key);
        const noteStr = Object.values(notes).join(' ');
        const searchBlob = `${name} ${tech} ${key} ${regionLabel} ${subLabel || ''} ${noteStr}`
          .toLowerCase()
          .replace(/_/g, ' ');

        const entry: CatalogStructureEntry = {
          moduleId: meta.id,
          moduleSlug: meta.slug,
          moduleTitle: meta.title,
          key,
          isGroup,
          name,
          tech,
          regionKey,
          regionLabel,
          subKey,
          subLabel,
          notes,
          tip: typeof tip === 'string' ? tip : undefined,
          searchBlob,
        };

        entries.push(entry);
        const lookupKey = `${meta.id}:${key}`;
        if (!byModuleAndKey.has(lookupKey) || isGroup) {
          byModuleAndKey.set(lookupKey, entry);
        }
      };

      for (const [k, v] of Object.entries(data.groups || {})) {
        addRecord(k, v, true);
      }
      for (const [k, v] of Object.entries(data.units || {})) {
        addRecord(k, v, false);
      }
    } catch (err) {
      console.warn(`[AnatomyCatalog] Failed to load ${meta.slug}:`, err);
    }
  }

  cachedCatalog = { modules, entries, byModuleAndKey };
  return cachedCatalog;
}

export function listCatalogModules(): CatalogModuleSummary[] {
  return loadCatalog().modules;
}

export function getCatalogStructure(moduleId: string, key: string): CatalogStructureEntry | null {
  return loadCatalog().byModuleAndKey.get(`${moduleId}:${key}`) || null;
}

export function searchCatalogStructures(query: string, moduleId?: string, limit = 12): CatalogStructureEntry[] {
  const { entries } = loadCatalog();
  const q = query.trim().toLowerCase().replace(/_/g, ' ');
  if (!q) return [];

  const terms = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ entry: CatalogStructureEntry; score: number }> = [];
  const seen = new Set<string>();

  for (const e of entries) {
    if (moduleId && e.moduleId !== moduleId && e.moduleSlug !== moduleId) continue;

    const nameLow = e.name.toLowerCase();
    const techLow = e.tech.toLowerCase();
    if (!terms.every((t) => e.searchBlob.includes(t))) continue;

    // Deduplicate identical tech name in same module favoring groups over L/R units
    const dedupe = `${e.moduleId}:${techLow}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    let score = 0;
    if (techLow === q || nameLow === q) score += 100;
    else if (techLow.startsWith(q) || nameLow.startsWith(q)) score += 60;
    else if (terms.every((t) => techLow.includes(t))) score += 35;
    else if (terms.every((t) => nameLow.includes(t))) score += 25;
    else score += 5;

    if (e.isGroup) score += 8;
    if (moduleId && e.moduleId === moduleId) score += 4;

    scored.push({ entry: e, score });
  }

  scored.sort((a, b) => b.score - a.score || a.entry.tech.length - b.entry.tech.length);
  return scored.slice(0, limit).map((s) => s.entry);
}

