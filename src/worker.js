const VALID_STYLES = ['boulder', 'sport', 'trad'];

const CRAG_CATALOG = [
  { name: 'Red Rocks', sub: 'Nevada · Las Vegas / 红岩', popular: true, aliases: ['red rock', 'red rocks', 'red rock canyon', 'calico', 'kraft', '红岩'] },
  { name: 'Bishop', sub: 'California · Buttermilks / Happy Boulders', popular: true, aliases: ['bishop', 'buttermilks', 'happy boulders', 'sad boulders', 'owens river gorge', 'org'] },
  { name: 'Red River Gorge', sub: 'Kentucky · RRG', popular: true, aliases: ['red river gorge', 'rrg', 'red river', 'slade'] },
  { name: 'Joshua Tree', sub: 'California · J-Tree / 约书亚树', popular: true, aliases: ['joshua tree', 'jtree', 'j-tree', '约书亚树'] },
  { name: 'New River Gorge', sub: 'West Virginia · NRG', popular: false, aliases: ['new river gorge', 'nrg', 'new river', 'fayetteville'] },
  { name: 'Yosemite', sub: 'California · Valley / Tuolumne / 优胜美地', popular: false, aliases: ['yosemite', 'yosemite valley', 'tuolumne', '优胜美地'] },
  { name: 'Hueco Tanks', sub: 'Texas · El Paso', popular: false, aliases: ['hueco', 'hueco tanks'] },
  { name: "Joe's Valley", sub: 'Utah · Orangeville', popular: false, aliases: ['joes valley', "joe's valley", 'joes'] },
  { name: 'Smith Rock', sub: 'Oregon · Terrebonne', popular: false, aliases: ['smith rock', 'smith'] },
  { name: 'Indian Creek', sub: 'Utah · Moab', popular: false, aliases: ['indian creek', 'moab'] },
  { name: 'Rifle', sub: 'Colorado · Rifle Mountain Park', popular: false, aliases: ['rifle', 'rifle mountain park'] },
  { name: 'RMNP / Chaos Canyon', sub: 'Colorado · Estes Park', popular: false, aliases: ['rmnp', 'rocky mountain', 'chaos canyon', 'estes park'] },
  { name: 'Rumney', sub: 'New Hampshire', popular: false, aliases: ['rumney'] },
  { name: 'The Gunks', sub: 'New York · New Paltz', popular: false, aliases: ['gunks', 'the gunks', 'shawangunks', 'new paltz'] },
  { name: 'Chattanooga', sub: 'Tennessee · Stone Fort / Rocktown / HP40', popular: false, aliases: ['chattanooga', 'stone fort', 'lrc', 'little rock city', 'rocktown', 'hp40'] },
  { name: 'Squamish', sub: 'BC, Canada', popular: false, aliases: ['squamish'] },
  { name: 'El Potrero Chico', sub: 'Mexico · EPC', popular: false, aliases: ['el potrero chico', 'potrero chico', 'epc'] },
  { name: 'Fontainebleau', sub: 'France · Bleau / 枫丹白露', popular: false, aliases: ['fontainebleau', 'font', 'bleau', '枫丹白露'] },
  { name: 'Kalymnos', sub: 'Greece', popular: false, aliases: ['kalymnos'] },
  { name: 'Yangshuo / 阳朔', sub: 'Guangxi, China', popular: false, aliases: ['yangshuo', '阳朔'] },
  { name: 'Getu / 格凸', sub: 'Guizhou, China', popular: false, aliases: ['getu', '格凸'] },
  { name: 'Liming / 黎明', sub: 'Yunnan, China', popular: false, aliases: ['liming', '黎明'] }
];

let initPromise = null;
let lastPurgeAt = 0;

async function purgeExpired(db, force = false) {
  const now = Date.now();
  if (!force && now - lastPurgeAt < 60000) return;
  lastPurgeAt = now;
  const cutoff = todayCutoffIso();
  await db.prepare('DELETE FROM trip_groups WHERE trip_id IN (SELECT id FROM trips WHERE end_date < ?)').bind(cutoff).run();
  await db.prepare('DELETE FROM trips WHERE end_date < ?').bind(cutoff).run();
  await db.prepare('DELETE FROM daily_groups WHERE plan_id IN (SELECT id FROM daily_plans WHERE session_date < ?)').bind(cutoff).run();
  await db.prepare('DELETE FROM daily_plans WHERE session_date < ?').bind(cutoff).run();
}

async function findTakenGroupCode(db, newCodes) {
  const codes = cleanGroupCodes(newCodes);
  if (!codes.length) return null;
  await purgeExpired(db, true);
  for (const gc of codes) {
    const norm = normalizeGroup(gc);
    const [tRow, dRow] = await Promise.all([
      db.prepare('SELECT COUNT(*) AS c FROM trip_groups WHERE group_code_normalized = ?').bind(norm).first(),
      db.prepare('SELECT COUNT(*) AS c FROM daily_groups WHERE group_code_normalized = ?').bind(norm).first()
    ]);
    if ((tRow && Number(tRow.c) > 0) || (dRow && Number(dRow.c) > 0)) {
      return gc;
    }
  }
  return null;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function randomHex(bytes = 6) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(str);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPasscode(passcode) {
  const salt = randomHex(8);
  return `${salt}:${await sha256Hex(`${salt}:${passcode}`)}`;
}

async function verifyPasscode(passcode, storedHash) {
  if (!passcode || !storedHash) return false;
  const idx = storedHash.indexOf(':');
  if (idx < 0) return false;
  const salt = storedHash.slice(0, idx);
  const expected = storedHash.slice(idx + 1);
  return (await sha256Hex(`${salt}:${passcode}`)) === expected;
}

function todayCutoffIso() {
  return new Date(Date.now() - 86400000).toISOString().slice(0, 10);
}

function parseIsoDay(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || ''))) return null;
  const ms = Date.parse(`${str}T00:00:00Z`);
  return Number.isNaN(ms) ? null : Math.floor(ms / 86400000);
}

function dayToIso(dayNum) {
  return new Date(dayNum * 86400000).toISOString().slice(0, 10);
}

function normalizeLocation(loc) {
  return String(loc || '').trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
}

function normalizeGroup(code) {
  return String(code || '').trim().toLowerCase();
}

function canonicalCrag(loc) {
  const norm = normalizeLocation(loc);
  if (!norm) return null;
  const parts = [norm, ...norm.split('/').map((s) => s.trim()).filter(Boolean)];
  for (const entry of CRAG_CATALOG) {
    const en = normalizeLocation(entry.name);
    const aliases = (entry.aliases || []).map((a) => normalizeLocation(a));
    const candidates = new Set([en, ...en.split('/').map((s) => s.trim()), ...aliases]);
    if (parts.some((p) => candidates.has(p))) return entry.name;
  }
  return null;
}

function cragsMatch(locA, locB) {
  const a = normalizeLocation(locA);
  const b = normalizeLocation(locB);
  if (!a || !b) return false;
  const ca = canonicalCrag(locA);
  const cb = canonicalCrag(locB);
  if (ca && cb) return ca === cb;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const pa = a.split('/').map((s) => s.trim()).filter(Boolean);
  const pb = b.split('/').map((s) => s.trim()).filter(Boolean);
  return pa.some((x) => pb.some((y) => x === y || x.includes(y) || y.includes(x)));
}

function normalizeProblem(name) {
  let s = String(name || '').trim().toLowerCase();
  s = s.replace(/\s+\(?(?:v\d{1,2}[+-]?|5\.\d{1,2}[a-d]?[+-]?|[5-9][abc]\+?)\)?$/i, '');
  s = s.replace(/['’`".,!?()[\]]/g, '');
  s = s.replace(/[-_/]+/g, ' ');
  s = s.replace(/^(?:the|a|an)\s+/, '');
  s = s.replace(/\s+/g, ' ').trim();
  return { clean: s, spaceless: s.replace(/\s+/g, ''), tokens: s.split(' ').filter(Boolean) };
}

function levenshtein(a, b) {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 3) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr.push(Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost));
    }
    prev = curr;
  }
  return prev[b.length];
}

function compareProblems(nameA, nameB) {
  const na = normalizeProblem(nameA);
  const nb = normalizeProblem(nameB);
  if (!na.spaceless || !nb.spaceless) return null;

  if (na.clean === nb.clean || na.spaceless === nb.spaceless) {
    return { kind: 'exact', score: 100, a: nameA, b: nameB };
  }

  const minLen = Math.min(na.spaceless.length, nb.spaceless.length);
  if (
    minLen >= 4 &&
    (na.clean.includes(nb.clean) ||
      nb.clean.includes(na.clean) ||
      na.spaceless.includes(nb.spaceless) ||
      nb.spaceless.includes(na.spaceless))
  ) {
    return { kind: 'fuzzy', score: 88, a: nameA, b: nameB };
  }

  if (minLen >= 5) {
    const dist = levenshtein(na.spaceless, nb.spaceless);
    const maxDist = minLen >= 8 ? 2 : 1;
    if (dist <= maxDist) {
      return { kind: 'fuzzy', score: dist === 1 ? 92 : 84, a: nameA, b: nameB };
    }
  }

  if (na.tokens.length && nb.tokens.length) {
    const setB = new Set(nb.tokens);
    const inter = na.tokens.filter((t) => setB.has(t)).length;
    const union = new Set([...na.tokens, ...nb.tokens]).size;
    const jaccard = union > 0 ? inter / union : 0;
    if (jaccard >= 0.6 && inter >= 1) {
      return { kind: 'fuzzy', score: Math.round(75 + jaccard * 20), a: nameA, b: nameB };
    }
  }

  return null;
}

function cleanGroupCodes(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[,，\n]+/);
  const seen = new Set();
  const out = [];
  for (const c of arr) {
    const trimmed = String(c || '').trim();
    if (!trimmed) continue;
    const norm = normalizeGroup(trimmed);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(trimmed);
  }
  return out;
}

function cleanProblems(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[,，\n]+/);
  const seen = new Set();
  const out = [];
  for (const p of arr) {
    const trimmed = String(p || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed.slice(0, 80));
  }
  return out;
}

function formatTrip(row) {
  let styles = [];
  let groupCodes = [];
  try { styles = JSON.parse(row.styles || '[]'); } catch {}
  try { groupCodes = JSON.parse(row.group_codes || '[]'); } catch {}
  return {
    id: row.id,
    type: 'trip',
    climber_name: row.climber_name,
    crag: row.crag,
    start_date: row.start_date,
    end_date: row.end_date,
    styles,
    notes: row.notes || '',
    contact: row.contact || '',
    group_codes: groupCodes,
    has_passcode: Boolean(String(row.passcode_hash || '').trim()),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function formatDaily(row) {
  let problems = [];
  let styles = [];
  let groupCodes = [];
  try { problems = JSON.parse(row.problems || '[]'); } catch {}
  try { styles = JSON.parse(row.styles || '[]'); } catch {}
  try { groupCodes = JSON.parse(row.group_codes || '[]'); } catch {}
  return {
    id: row.id,
    type: 'daily',
    climber_name: row.climber_name,
    session_date: row.session_date,
    crag: row.crag,
    sector: row.sector || '',
    problems,
    styles,
    start_time: row.start_time || '',
    notes: row.notes || '',
    contact: row.contact || '',
    group_codes: groupCodes,
    has_passcode: Boolean(String(row.passcode_hash || '').trim()),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function validateTrip(data, partial = false) {
  const errors = [];
  if (!partial || data.climber_name !== undefined) {
    const n = String(data.climber_name || '').trim();
    if (!n || n.length > 50) errors.push('Your name / nickname is required (max 50 chars).');
  }
  if (!partial || data.crag !== undefined) {
    const c = String(data.crag || '').trim();
    if (!c || c.length > 80) errors.push('Climbing area / crag is required.');
  }
  if (!partial || data.start_date !== undefined || data.end_date !== undefined) {
    const sd = parseIsoDay(data.start_date);
    const ed = parseIsoDay(data.end_date);
    const cutoff = parseIsoDay(todayCutoffIso());
    if (sd === null || ed === null) errors.push('Valid start_date and end_date (YYYY-MM-DD) are required.');
    else if (ed < sd) errors.push('End date must be on or after start date.');
    else if (ed < cutoff) errors.push('End date cannot be in the past.');
  }
  if (!partial || data.styles !== undefined) {
    const styles = Array.isArray(data.styles) ? data.styles.filter((s) => VALID_STYLES.includes(s)) : [];
    if (!styles.length) errors.push('Select at least one style (Boulder, Sport, or Trad).');
  }
  const codes = (!partial || data.group_codes !== undefined) ? cleanGroupCodes(data.group_codes) : null;
  if (codes !== null) {
    if (!codes.length) errors.push('Add at least one Group Code so your crew can see this trip.');
    else if (codes.some((c) => c.length < 2 || c.length > 40)) errors.push('Each Group Code must be 2–40 characters.');
    else if (codes.length > 10) errors.push('You can apply up to 10 Group Codes.');
  }
  if (!partial) {
    const p = String(data.passcode || '').trim();
    if (p) {
      if (p.length < 3 || p.length > 40) errors.push('Personal edit passcode must be 3–40 characters (or leave blank).');
      else if (codes && codes.some((c) => normalizeGroup(c) === normalizeGroup(p))) {
        errors.push('Personal edit passcode must be different from your Group Code(s).');
      }
    }
  }
  return errors;
}

function validateDaily(data, partial = false) {
  const errors = [];
  if (!partial || data.climber_name !== undefined) {
    const n = String(data.climber_name || '').trim();
    if (!n || n.length > 50) errors.push('Your name / nickname is required (max 50 chars).');
  }
  if (!partial || data.session_date !== undefined) {
    const d = parseIsoDay(data.session_date);
    const cutoff = parseIsoDay(todayCutoffIso());
    if (d === null) errors.push('A valid date (YYYY-MM-DD) is required.');
    else if (d < cutoff) errors.push('Date cannot be in the past.');
  }
  if (!partial || data.crag !== undefined) {
    const c = String(data.crag || '').trim();
    if (!c || c.length > 80) errors.push('Climbing area / crag is required.');
  }
  if (!partial || data.problems !== undefined) {
    const probs = cleanProblems(data.problems);
    if (!probs.length) errors.push('Add at least one target boulder / route name.');
    else if (probs.length > 20) errors.push('Up to 20 problems per daily plan.');
  }
  const codes = (!partial || data.group_codes !== undefined) ? cleanGroupCodes(data.group_codes) : null;
  if (codes !== null) {
    if (!codes.length) errors.push('Add at least one Group Code so your crew can see this plan.');
    else if (codes.some((c) => c.length < 2 || c.length > 40)) errors.push('Each Group Code must be 2–40 characters.');
    else if (codes.length > 10) errors.push('You can apply up to 10 Group Codes.');
  }
  if (!partial) {
    const p = String(data.passcode || '').trim();
    if (p) {
      if (p.length < 3 || p.length > 40) errors.push('Personal edit passcode must be 3–40 characters (or leave blank).');
      else if (codes && codes.some((c) => normalizeGroup(c) === normalizeGroup(p))) {
        errors.push('Personal edit passcode must be different from your Group Code(s).');
      }
    }
  }
  return errors;
}

function computeTripOverlaps(targetTrip, pool) {
  const tS = parseIsoDay(targetTrip.start_date);
  const tE = parseIsoDay(targetTrip.end_date);
  const out = [];
  for (const other of pool) {
    if (other.id === targetTrip.id) continue;
    if (!cragsMatch(targetTrip.crag, other.crag)) continue;
    const oS = parseIsoDay(other.start_date);
    const oE = parseIsoDay(other.end_date);
    const ovS = Math.max(tS, oS);
    const ovE = Math.min(tE, oE);
    const days = ovE - ovS + 1;
    if (days < 1) continue;
    const setOther = new Set(other.styles || []);
    const sharedStyles = (targetTrip.styles || []).filter((s) => setOther.has(s));
    out.push({
      trip: other,
      overlap_start: dayToIso(ovS),
      overlap_end: dayToIso(ovE),
      overlap_days: days,
      shared_styles: sharedStyles
    });
  }
  out.sort((a, b) =>
    b.shared_styles.length - a.shared_styles.length ||
    b.overlap_days - a.overlap_days ||
    a.overlap_start.localeCompare(b.overlap_start)
  );
  return out;
}

function computeDailyMatches(targetPlan, pool) {
  const out = [];
  for (const other of pool) {
    if (other.id === targetPlan.id) continue;
    if (other.session_date !== targetPlan.session_date) continue;

    const sameCrag = cragsMatch(targetPlan.crag, other.crag);
    const matchedProblems = [];
    for (const pa of targetPlan.problems || []) {
      for (const pb of other.problems || []) {
        const cmp = compareProblems(pa, pb);
        if (cmp) matchedProblems.push(cmp);
      }
    }
    if (!matchedProblems.length && !sameCrag) continue;

    let best = null;
    for (const mp of matchedProblems) {
      if (!best || mp.score > best.score) best = mp;
    }
    out.push({
      plan: other,
      match_kind: best ? best.kind : 'same_area',
      score: best ? best.score : 60,
      same_crag: sameCrag,
      matched_problems: matchedProblems
    });
  }
  out.sort((a, b) => b.score - a.score || a.plan.climber_name.localeCompare(b.plan.climber_name));
  return out;
}

function computeGroupProblemClusters(plans) {
  const byDate = new Map();
  for (const p of plans) {
    if (!byDate.has(p.session_date)) byDate.set(p.session_date, []);
    byDate.get(p.session_date).push(p);
  }
  const clusters = [];
  for (const [date, dayPlans] of byDate.entries()) {
    if (dayPlans.length < 2) continue;
    const groups = [];
    for (const plan of dayPlans) {
      for (const prob of plan.problems || []) {
        let placed = false;
        for (const g of groups) {
          if (!cragsMatch(g.crag, plan.crag)) continue;
          if (compareProblems(g.label, prob)) {
            if (!g.members.some((m) => m.plan_id === plan.id)) {
              g.members.push({ plan_id: plan.id, climber_name: plan.climber_name, problem: prob, contact: plan.contact });
            }
            placed = true;
            break;
          }
        }
        if (!placed) {
          groups.push({
            session_date: date,
            crag: plan.crag,
            label: prob,
            members: [{ plan_id: plan.id, climber_name: plan.climber_name, problem: prob, contact: plan.contact }]
          });
        }
      }
    }
    for (const g of groups) {
      if (g.members.length >= 2) clusters.push(g);
    }
  }
  clusters.sort((a, b) =>
    a.session_date.localeCompare(b.session_date) ||
    b.members.length - a.members.length ||
    a.label.localeCompare(b.label)
  );
  return clusters;
}

async function ensureInitialized(db) {
  if (!initPromise) {
    initPromise = (async () => {
      await db.prepare(
        `CREATE TABLE IF NOT EXISTS trips (
          id TEXT PRIMARY KEY,
          climber_name TEXT NOT NULL,
          crag TEXT NOT NULL,
          crag_normalized TEXT NOT NULL,
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          styles TEXT NOT NULL DEFAULT '[]',
          notes TEXT NOT NULL DEFAULT '',
          contact TEXT NOT NULL DEFAULT '',
          group_codes TEXT NOT NULL DEFAULT '[]',
          passcode_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`
      ).run();
      await db.prepare(
        `CREATE TABLE IF NOT EXISTS trip_groups (
          trip_id TEXT NOT NULL,
          group_code TEXT NOT NULL,
          group_code_normalized TEXT NOT NULL,
          PRIMARY KEY (trip_id, group_code_normalized)
        )`
      ).run();
      await db.prepare(
        `CREATE TABLE IF NOT EXISTS daily_plans (
          id TEXT PRIMARY KEY,
          climber_name TEXT NOT NULL,
          session_date TEXT NOT NULL,
          crag TEXT NOT NULL,
          crag_normalized TEXT NOT NULL,
          sector TEXT NOT NULL DEFAULT '',
          problems TEXT NOT NULL DEFAULT '[]',
          styles TEXT NOT NULL DEFAULT '[]',
          start_time TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          contact TEXT NOT NULL DEFAULT '',
          group_codes TEXT NOT NULL DEFAULT '[]',
          passcode_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`
      ).run();
      await db.prepare(
        `CREATE TABLE IF NOT EXISTS daily_groups (
          plan_id TEXT NOT NULL,
          group_code TEXT NOT NULL,
          group_code_normalized TEXT NOT NULL,
          PRIMARY KEY (plan_id, group_code_normalized)
        )`
      ).run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_trips_end_date ON trips(end_date)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_trip_groups_code ON trip_groups(group_code_normalized)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_daily_date ON daily_plans(session_date)').run();
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_daily_groups_code ON daily_groups(group_code_normalized)').run();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function getGroupTrips(db, groupCode) {
  const res = await db.prepare(
    `SELECT t.* FROM trips t
     INNER JOIN trip_groups tg ON tg.trip_id = t.id
     WHERE tg.group_code_normalized = ? AND t.end_date >= ?
     ORDER BY t.start_date ASC, t.created_at DESC`
  ).bind(normalizeGroup(groupCode), todayCutoffIso()).all();
  return (res.results || []).map(formatTrip);
}

async function getGroupDailyPlans(db, groupCode) {
  const res = await db.prepare(
    `SELECT d.* FROM daily_plans d
     INNER JOIN daily_groups dg ON dg.plan_id = d.id
     WHERE dg.group_code_normalized = ? AND d.session_date >= ?
     ORDER BY d.session_date ASC, d.created_at DESC`
  ).bind(normalizeGroup(groupCode), todayCutoffIso()).all();
  return (res.results || []).map(formatDaily);
}

async function getMultiGroupTrips(db, codes) {
  const map = new Map();
  for (const gc of codes || []) {
    for (const t of await getGroupTrips(db, gc)) map.set(t.id, t);
  }
  return Array.from(map.values());
}

async function getMultiGroupDaily(db, codes) {
  const map = new Map();
  for (const gc of codes || []) {
    for (const d of await getGroupDailyPlans(db, gc)) map.set(d.id, d);
  }
  return Array.from(map.values());
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '') || '/';
  const method = request.method;

  if (method === 'GET' && path === '/health') {
    return jsonResponse({ ok: true, time: new Date().toISOString() });
  }
  if (!env.DB) {
    return jsonResponse({ error: 'Database binding (DB) is not configured yet.' }, 500);
  }
  await ensureInitialized(env.DB);
  await purgeExpired(env.DB);

  if (method === 'GET' && path === '/suggestions') {
    const gc = url.searchParams.get('group_code') || '';
    const crags = CRAG_CATALOG.map((c) => ({ ...c }));
    let problems = [];
    if (gc.trim()) {
      const [trips, daily] = await Promise.all([getGroupTrips(env.DB, gc), getGroupDailyPlans(env.DB, gc)]);
      for (const e of [...trips, ...daily]) {
        const name = String(e.crag || '').trim();
        if (!name || canonicalCrag(name)) continue;
        if (!crags.some((c) => normalizeLocation(c.name) === normalizeLocation(name))) {
          crags.push({ name, sub: 'In your group · 圈内已有', popular: false, aliases: [normalizeLocation(name)] });
        }
      }
      const probSet = new Set();
      for (const d of daily) {
        for (const p of d.problems || []) probSet.add(p);
      }
      problems = Array.from(probSet).sort((a, b) => a.localeCompare(b));
    }
    return jsonResponse({ crags, problems });
  }

  if (method === 'POST' && path === '/lookup') {
    const data = await request.json().catch(() => null);
    const code = String(data?.code || '').trim();
    if (!code) return jsonResponse({ error: 'Please enter a Group Code or Personal Passcode.' }, 400);

    const cutoff = todayCutoffIso();
    const [tripRows, dailyRows] = await Promise.all([
      env.DB.prepare('SELECT * FROM trips WHERE end_date >= ? ORDER BY start_date ASC').bind(cutoff).all(),
      env.DB.prepare('SELECT * FROM daily_plans WHERE session_date >= ? ORDER BY session_date ASC').bind(cutoff).all()
    ]);

    const myTrips = [];
    for (const r of tripRows.results || []) {
      if (await verifyPasscode(code, r.passcode_hash)) myTrips.push(formatTrip(r));
    }
    const myDaily = [];
    for (const r of dailyRows.results || []) {
      if (await verifyPasscode(code, r.passcode_hash)) myDaily.push(formatDaily(r));
    }

    if (myTrips.length || myDaily.length) {
      const tripEntries = [];
      for (const t of myTrips) {
        const pool = await getMultiGroupTrips(env.DB, t.group_codes);
        tripEntries.push({ trip: t, overlaps: computeTripOverlaps(t, pool) });
      }
      const dailyEntries = [];
      for (const d of myDaily) {
        const pool = await getMultiGroupDaily(env.DB, d.group_codes);
        dailyEntries.push({ plan: d, matches: computeDailyMatches(d, pool) });
      }
      return jsonResponse({ mode: 'personal', trips: tripEntries, daily_plans: dailyEntries });
    }

    const [trips, daily] = await Promise.all([getGroupTrips(env.DB, code), getGroupDailyPlans(env.DB, code)]);
    if (!trips.length && !daily.length) {
      return jsonResponse({ error: 'No group or entry found for that code yet.' }, 404);
    }

    let displayCode = code;
    const normCode = normalizeGroup(code);
    for (const e of [...trips, ...daily]) {
      const found = (e.group_codes || []).find((c) => normalizeGroup(c) === normCode);
      if (found) { displayCode = found; break; }
    }

    const tripsEnriched = trips.map((t) => {
      const overlaps = computeTripOverlaps(t, trips);
      return { ...t, overlap_count: overlaps.length, overlapping_names: [...new Set(overlaps.map((o) => o.trip.climber_name))] };
    });

    const dailyEnriched = daily.map((d) => {
      const matches = computeDailyMatches(d, daily);
      const matchedNames = new Set();
      for (const m of matches) {
        for (const mp of m.matched_problems) matchedNames.add(mp.a);
      }
      return { ...d, matched_problem_names: Array.from(matchedNames), match_count: matches.length };
    });

    const probSuggestions = [...new Set(daily.flatMap((d) => d.problems || []))].sort((a, b) => a.localeCompare(b));
    return jsonResponse({
      mode: 'group',
      group_code: displayCode,
      trips: tripsEnriched,
      daily_plans: dailyEnriched,
      problem_clusters: computeGroupProblemClusters(daily),
      problem_suggestions: probSuggestions
    });
  }

  if (method === 'POST' && path === '/trips') {
    const data = await request.json().catch(() => null);
    if (!data) return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    const errors = validateTrip(data, false);
    if (errors.length) return jsonResponse({ errors, error: errors[0] }, 400);

    const newCodes = Array.isArray(data.new_group_codes)
      ? data.new_group_codes
      : (data.group_mode === 'create' ? data.group_codes : []);
    const taken = await findTakenGroupCode(env.DB, newCodes);
    if (taken) {
      return jsonResponse(
        {
          error_code: 'GROUP_CODE_TAKEN',
          group_code: taken,
          error: `Group code "${taken}" is already active. Please choose another code, or switch to "Join Existing Group".`
        },
        409
      );
    }

    const id = randomHex(6);
    const now = new Date().toISOString();
    const crag = String(data.crag).trim();
    const styles = [...new Set((data.styles || []).filter((s) => VALID_STYLES.includes(s)))];
    const codes = cleanGroupCodes(data.group_codes);
    const rawPasscode = String(data.passcode || '').trim();
    const passcodeHash = rawPasscode ? await hashPasscode(rawPasscode) : '';

    await env.DB.prepare(
      `INSERT INTO trips (id, climber_name, crag, crag_normalized, start_date, end_date, styles, notes, contact, group_codes, passcode_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, String(data.climber_name).trim(), crag, normalizeLocation(crag),
      String(data.start_date).trim(), String(data.end_date).trim(),
      JSON.stringify(styles), String(data.notes || '').trim().slice(0, 600),
      String(data.contact || '').trim().slice(0, 200), JSON.stringify(codes),
      passcodeHash, now, now
    ).run();

    for (const gc of codes) {
      await env.DB.prepare('INSERT OR IGNORE INTO trip_groups (trip_id, group_code, group_code_normalized) VALUES (?, ?, ?)')
        .bind(id, gc, normalizeGroup(gc)).run();
    }

    const row = await env.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first();
    const trip = formatTrip(row);
    const pool = await getMultiGroupTrips(env.DB, codes);
    return jsonResponse({ trip, overlaps: computeTripOverlaps(trip, pool) }, 201);
  }

  if (method === 'POST' && path === '/daily') {
    const data = await request.json().catch(() => null);
    if (!data) return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    const errors = validateDaily(data, false);
    if (errors.length) return jsonResponse({ errors, error: errors[0] }, 400);

    const newCodes = Array.isArray(data.new_group_codes)
      ? data.new_group_codes
      : (data.group_mode === 'create' ? data.group_codes : []);
    const taken = await findTakenGroupCode(env.DB, newCodes);
    if (taken) {
      return jsonResponse(
        {
          error_code: 'GROUP_CODE_TAKEN',
          group_code: taken,
          error: `Group code "${taken}" is already active. Please choose another code, or switch to "Join Existing Group".`
        },
        409
      );
    }

    const id = randomHex(6);
    const now = new Date().toISOString();
    const crag = String(data.crag).trim();
    const probs = cleanProblems(data.problems);
    const styles = [...new Set((data.styles || []).filter((s) => VALID_STYLES.includes(s)))];
    const codes = cleanGroupCodes(data.group_codes);
    const rawPasscode = String(data.passcode || '').trim();
    const passcodeHash = rawPasscode ? await hashPasscode(rawPasscode) : '';

    await env.DB.prepare(
      `INSERT INTO daily_plans (id, climber_name, session_date, crag, crag_normalized, sector, problems, styles, start_time, notes, contact, group_codes, passcode_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, String(data.climber_name).trim(), String(data.session_date).trim(), crag, normalizeLocation(crag),
      String(data.sector || '').trim().slice(0, 80), JSON.stringify(probs), JSON.stringify(styles),
      String(data.start_time || '').trim().slice(0, 40), String(data.notes || '').trim().slice(0, 600),
      String(data.contact || '').trim().slice(0, 200), JSON.stringify(codes),
      passcodeHash, now, now
    ).run();

    for (const gc of codes) {
      await env.DB.prepare('INSERT OR IGNORE INTO daily_groups (plan_id, group_code, group_code_normalized) VALUES (?, ?, ?)')
        .bind(id, gc, normalizeGroup(gc)).run();
    }

    const row = await env.DB.prepare('SELECT * FROM daily_plans WHERE id = ?').bind(id).first();
    const plan = formatDaily(row);
    const pool = await getMultiGroupDaily(env.DB, codes);
    return jsonResponse({ plan, matches: computeDailyMatches(plan, pool) }, 201);
  }

  async function authorizedForEntry(existingRow, passcode, groupCode) {
    const stored = String(existingRow.passcode_hash || '').trim();
    if (!stored) {
      if (!String(groupCode || '').trim()) return true;
      let codes = [];
      try { codes = JSON.parse(existingRow.group_codes || '[]'); } catch {}
      const gn = normalizeGroup(groupCode);
      return codes.some((c) => normalizeGroup(c) === gn);
    }
    return verifyPasscode(String(passcode || '').trim(), stored);
  }

  const tripMatch = path.match(/^\/trips\/([a-f0-9]+)$/);
  if (tripMatch) {
    const id = tripMatch[1];
    const existingRow = await env.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first();
    if (!existingRow) return jsonResponse({ error: 'Trip not found.' }, 404);

    if (method === 'PUT' || method === 'PATCH') {
      const data = await request.json().catch(() => ({}));
      if (!(await authorizedForEntry(existingRow, data.passcode, data.group_code))) {
        return jsonResponse({ error: 'Incorrect personal passcode.' }, 403);
      }
      const existing = formatTrip(existingRow);
      const merged = {
        climber_name: data.climber_name !== undefined ? data.climber_name : existing.climber_name,
        crag: data.crag !== undefined ? data.crag : existing.crag,
        start_date: data.start_date !== undefined ? data.start_date : existing.start_date,
        end_date: data.end_date !== undefined ? data.end_date : existing.end_date,
        styles: data.styles !== undefined ? data.styles : existing.styles,
        notes: data.notes !== undefined ? data.notes : existing.notes,
        contact: data.contact !== undefined ? data.contact : existing.contact,
        group_codes: data.group_codes !== undefined ? data.group_codes : existing.group_codes
      };
      const errors = validateTrip(merged, true);
      if (errors.length) return jsonResponse({ errors, error: errors[0] }, 400);

      const crag = String(merged.crag).trim();
      const styles = [...new Set((merged.styles || []).filter((s) => VALID_STYLES.includes(s)))];
      const codes = cleanGroupCodes(merged.group_codes);
      const now = new Date().toISOString();

      await env.DB.prepare(
        `UPDATE trips SET climber_name = ?, crag = ?, crag_normalized = ?, start_date = ?, end_date = ?, styles = ?, notes = ?, contact = ?, group_codes = ?, updated_at = ? WHERE id = ?`
      ).bind(
        String(merged.climber_name).trim(), crag, normalizeLocation(crag),
        String(merged.start_date).trim(), String(merged.end_date).trim(),
        JSON.stringify(styles), String(merged.notes || '').trim().slice(0, 600),
        String(merged.contact || '').trim().slice(0, 200), JSON.stringify(codes), now, id
      ).run();
      await env.DB.prepare('DELETE FROM trip_groups WHERE trip_id = ?').bind(id).run();
      for (const gc of codes) {
        await env.DB.prepare('INSERT OR IGNORE INTO trip_groups (trip_id, group_code, group_code_normalized) VALUES (?, ?, ?)')
          .bind(id, gc, normalizeGroup(gc)).run();
      }
      const updated = await env.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first();
      return jsonResponse({ trip: formatTrip(updated) });
    }

    if (method === 'DELETE') {
      const data = await request.json().catch(() => ({}));
      const code = String(data?.passcode || url.searchParams.get('passcode') || '').trim();
      if (!(await authorizedForEntry(existingRow, code, data?.group_code))) {
        return jsonResponse({ error: 'Incorrect personal passcode.' }, 403);
      }
      await env.DB.prepare('DELETE FROM trip_groups WHERE trip_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM trips WHERE id = ?').bind(id).run();
      return jsonResponse({ deleted: true, id });
    }
  }

  const dailyLeaveMatch = path.match(/^\/daily\/([a-f0-9]+)\/leave$/);
  if (dailyLeaveMatch && method === 'POST') {
    const id = dailyLeaveMatch[1];
    const existingRow = await env.DB.prepare('SELECT * FROM daily_plans WHERE id = ?').bind(id).first();
    if (!existingRow) return jsonResponse({ error: 'Daily plan not found.' }, 404);
    const data = await request.json().catch(() => ({}));
    if (!(await authorizedForEntry(existingRow, data.passcode, data.group_code))) {
      return jsonResponse({ error: 'Incorrect personal passcode.' }, 403);
    }
    const existing = formatDaily(existingRow);
    const targetProb = String(data.problem || '').trim();
    const remaining = (existing.problems || []).filter(
      (p) => p.toLowerCase() !== targetProb.toLowerCase() && !compareProblems(p, targetProb)
    );
    if (!remaining.length) {
      await env.DB.prepare('DELETE FROM daily_groups WHERE plan_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM daily_plans WHERE id = ?').bind(id).run();
      return jsonResponse({ deleted: true, id });
    }
    const now = new Date().toISOString();
    await env.DB.prepare('UPDATE daily_plans SET problems = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(remaining), now, id).run();
    const updated = await env.DB.prepare('SELECT * FROM daily_plans WHERE id = ?').bind(id).first();
    return jsonResponse({ deleted: false, plan: formatDaily(updated) });
  }

  const dailyMatch = path.match(/^\/daily\/([a-f0-9]+)$/);
  if (dailyMatch) {
    const id = dailyMatch[1];
    const existingRow = await env.DB.prepare('SELECT * FROM daily_plans WHERE id = ?').bind(id).first();
    if (!existingRow) return jsonResponse({ error: 'Daily plan not found.' }, 404);

    if (method === 'PUT' || method === 'PATCH') {
      const data = await request.json().catch(() => ({}));
      if (!(await authorizedForEntry(existingRow, data.passcode, data.group_code))) {
        return jsonResponse({ error: 'Incorrect personal passcode.' }, 403);
      }
      const existing = formatDaily(existingRow);
      const merged = {
        climber_name: data.climber_name !== undefined ? data.climber_name : existing.climber_name,
        session_date: data.session_date !== undefined ? data.session_date : existing.session_date,
        crag: data.crag !== undefined ? data.crag : existing.crag,
        sector: data.sector !== undefined ? data.sector : existing.sector,
        problems: data.problems !== undefined ? data.problems : existing.problems,
        styles: data.styles !== undefined ? data.styles : existing.styles,
        start_time: data.start_time !== undefined ? data.start_time : existing.start_time,
        notes: data.notes !== undefined ? data.notes : existing.notes,
        contact: data.contact !== undefined ? data.contact : existing.contact,
        group_codes: data.group_codes !== undefined ? data.group_codes : existing.group_codes
      };
      const errors = validateDaily(merged, true);
      if (errors.length) return jsonResponse({ errors, error: errors[0] }, 400);

      const crag = String(merged.crag).trim();
      const probs = cleanProblems(merged.problems);
      const styles = [...new Set((merged.styles || []).filter((s) => VALID_STYLES.includes(s)))];
      const codes = cleanGroupCodes(merged.group_codes);
      const now = new Date().toISOString();

      await env.DB.prepare(
        `UPDATE daily_plans SET climber_name = ?, session_date = ?, crag = ?, crag_normalized = ?, sector = ?, problems = ?, styles = ?, start_time = ?, notes = ?, contact = ?, group_codes = ?, updated_at = ? WHERE id = ?`
      ).bind(
        String(merged.climber_name).trim(), String(merged.session_date).trim(), crag, normalizeLocation(crag),
        String(merged.sector || '').trim().slice(0, 80), JSON.stringify(probs), JSON.stringify(styles),
        String(merged.start_time || '').trim().slice(0, 40), String(merged.notes || '').trim().slice(0, 600),
        String(merged.contact || '').trim().slice(0, 200), JSON.stringify(codes), now, id
      ).run();
      await env.DB.prepare('DELETE FROM daily_groups WHERE plan_id = ?').bind(id).run();
      for (const gc of codes) {
        await env.DB.prepare('INSERT OR IGNORE INTO daily_groups (plan_id, group_code, group_code_normalized) VALUES (?, ?, ?)')
          .bind(id, gc, normalizeGroup(gc)).run();
      }
      const updated = await env.DB.prepare('SELECT * FROM daily_plans WHERE id = ?').bind(id).first();
      return jsonResponse({ plan: formatDaily(updated) });
    }

    if (method === 'DELETE') {
      const data = await request.json().catch(() => ({}));
      const code = String(data?.passcode || url.searchParams.get('passcode') || '').trim();
      if (!(await authorizedForEntry(existingRow, code, data?.group_code))) {
        return jsonResponse({ error: 'Incorrect personal passcode.' }, 403);
      }
      await env.DB.prepare('DELETE FROM daily_groups WHERE plan_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM daily_plans WHERE id = ?').bind(id).run();
      return jsonResponse({ deleted: true, id });
    }
  }

  return jsonResponse({ error: 'API endpoint not found.' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env);
      } catch (err) {
        console.error('[API Error]', err);
        return jsonResponse({ error: 'Internal server error.' }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  }
};
