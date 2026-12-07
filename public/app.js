(() => {
  const FALLBACK_CRAGS = [
    { name: 'Red Rocks', sub: 'Nevada · Las Vegas / 红岩', popular: true, aliases: ['red rock', 'red rocks', '红岩'] },
    { name: 'Bishop', sub: 'California · Buttermilks / Happy Boulders', popular: true, aliases: ['bishop', 'buttermilks'] },
    { name: 'Red River Gorge', sub: 'Kentucky · RRG', popular: true, aliases: ['red river gorge', 'rrg', 'red river'] },
    { name: 'Joshua Tree', sub: 'California · J-Tree / 约书亚树', popular: true, aliases: ['joshua tree', 'jtree', 'j-tree'] }
  ];

  const state = {
    lang: localStorage.getItem('sendy_lang') || (navigator.language.startsWith('zh') ? 'zh' : 'en'),
    recentGroups: JSON.parse(localStorage.getItem('sendy_recent_groups') || '[]'),
    savedName: localStorage.getItem('sendy_my_name') || '',
    view: 'home',
    formType: 'trip', // 'trip' | 'daily'
    formReturnView: 'home',
    cragsCatalog: FALLBACK_CRAGS,
    problemSuggestions: [],
    selectedCrag: null,
    formStyles: ['boulder'],
    formProblems: [],
    formGroupCodes: [], // array of { code, mode: 'create' | 'join' }
    formGroupMode: 'create',
    // Group board state
    activeGroupCode: '',
    groupTab: 'trips',
    groupTrips: [],
    groupDaily: [],
    groupClusters: [],
    tripFilterCrag: '',
    tripFilterStyle: '',
    tripFilterDate: '',
    dailyFilterCrag: '',
    dailyFilterDate: '',
    dailyQuickDate: 'all',
    dailyFilterSearch: '',
    // Personal dashboard state
    activePasscode: '',
    personalTrips: [],
    personalDaily: []
  };

  function t(key, vars = {}) {
    const dict = window.SENDY_I18N[state.lang] || window.SENDY_I18N.en;
    let str = dict[key] || window.SENDY_I18N.en[key] || key;
    Object.keys(vars).forEach((k) => { str = str.replaceAll(`{${k}}`, String(vars[k])); });
    return str;
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function isoDateOffset(days = 0) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function fmtShort(iso) {
    if (!iso) return '';
    const p = iso.split('-');
    return p.length === 3 ? `${p[1]}/${p[2]}` : iso;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(t('copied'));
    } catch {
      showToast(text);
    }
  }

  function rememberGroup(code) {
    const c = String(code || '').trim();
    if (!c) return;
    state.recentGroups = [c, ...state.recentGroups.filter((x) => x.toLowerCase() !== c.toLowerCase())].slice(0, 6);
    localStorage.setItem('sendy_recent_groups', JSON.stringify(state.recentGroups));
    renderRecentGroups();
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || t('errGeneric'));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function loadSuggestions(groupCode = '') {
    try {
      const qs = groupCode ? `?group_code=${encodeURIComponent(groupCode)}` : '';
      const res = await api(`/api/suggestions${qs}`);
      if (res.crags) state.cragsCatalog = res.crags;
      if (res.problems) state.problemSuggestions = res.problems;
      renderCragPresets();
    } catch {}
  }

  function switchView(v) {
    state.view = v;
    document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
    document.getElementById(`view-${v}`).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (v === 'home') renderRecentGroups();
    if (v === 'group') renderGroupView();
    if (v === 'personal') renderPersonalView();
  }

  function applyI18n() {
    document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
    document.getElementById('langEnBtn').classList.toggle('active', state.lang === 'en');
    document.getElementById('langZhBtn').classList.toggle('active', state.lang === 'zh');

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });

    renderRecentGroups();
    updateFormTexts();
    if (state.view === 'group') renderGroupView();
    if (state.view === 'personal') renderPersonalView();
  }

  function renderRecentGroups() {
    const box = document.getElementById('recentGroupsBox');
    const list = document.getElementById('recentGroupsList');
    if (!state.recentGroups.length) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'block';
    list.innerHTML = state.recentGroups.map((c) => `
      <span class="quick-pill" style="display:inline-flex;align-items:center;gap:6px;">
        <button type="button" data-recent-group="${escapeHtml(c)}" style="border:none;background:none;padding:0;font:inherit;color:inherit;cursor:pointer;">🔒 ${escapeHtml(c)}</button>
        <button type="button" data-rm-recent="${escapeHtml(c)}" style="border:none;background:none;padding:0 2px;font-size:13px;color:var(--text-muted);cursor:pointer;line-height:1;" aria-label="Remove">×</button>
      </span>
    `).join('');
    list.querySelectorAll('[data-recent-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = btn.getAttribute('data-recent-group');
        document.getElementById('lookupCodeInput').value = c;
        openByCode(c);
      });
    });
    list.querySelectorAll('[data-rm-recent]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = btn.getAttribute('data-rm-recent');
        state.recentGroups = state.recentGroups.filter((x) => x.toLowerCase() !== c.toLowerCase());
        localStorage.setItem('sendy_recent_groups', JSON.stringify(state.recentGroups));
        renderRecentGroups();
      });
    });
  }

  async function openByCode(code, showRefreshed = false) {
    const trimmed = String(code || '').trim();
    const errEl = document.getElementById('lookupError');
    errEl.style.display = 'none';
    if (!trimmed) {
      errEl.textContent = t('errEnterCode');
      errEl.style.display = 'block';
      return false;
    }

    const btn = document.getElementById('lookupSubmitBtn');
    btn.disabled = true;
    btn.textContent = t('lookupChecking');

    try {
      const res = await api('/api/lookup', {
        method: 'POST',
        body: JSON.stringify({ code: trimmed })
      });

      if (res.mode === 'group') {
        state.activeGroupCode = res.group_code || trimmed;
        state.groupTrips = res.trips || [];
        state.groupDaily = res.daily_plans || [];
        state.groupClusters = res.problem_clusters || [];
        state.problemSuggestions = res.problem_suggestions || [];
        rememberGroup(state.activeGroupCode);
        loadSuggestions(state.activeGroupCode);
        if (!state.groupTrips.length && state.groupDaily.length) {
          state.groupTab = 'daily';
        }
        switchView('group');
        if (showRefreshed) showToast(t('toastRefreshed'));
        return true;
      }

      state.activePasscode = trimmed;
      state.personalTrips = res.trips || [];
      state.personalDaily = res.daily_plans || [];
      switchView('personal');
      if (showRefreshed) showToast(t('toastRefreshed'));
      return true;
    } catch (err) {
      errEl.textContent = err.status === 404 ? t('errCodeNotFound') : err.message;
      errEl.style.display = 'block';
      return false;
    } finally {
      btn.disabled = false;
      btn.textContent = t('lookupBtn');
    }
  }

  // ---- GROUP BOARD VIEW ----
  function renderGroupView() {
    document.getElementById('groupTitle').textContent = `🔒 ${t('groupHeaderTitle', { code: state.activeGroupCode })}`;
    document.getElementById('groupTabTrips').classList.toggle('active', state.groupTab === 'trips');
    document.getElementById('groupTabDaily').classList.toggle('active', state.groupTab === 'daily');
    document.getElementById('groupTripsPanel').style.display = state.groupTab === 'trips' ? 'block' : 'none';
    document.getElementById('groupDailyPanel').style.display = state.groupTab === 'daily' ? 'block' : 'none';

    renderGroupTrips();
    renderGroupDaily();
  }

  function populateCragSelect(selectEl, items, currentValue) {
    const map = new Map();
    items.forEach((it) => {
      const name = (it.crag || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (!map.has(key)) map.set(key, { name, count: 1 });
      else map.get(key).count += 1;
    });
    const sorted = Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    let validVal = currentValue;
    if (validVal && !sorted.some((x) => x.name.toLowerCase() === validVal.toLowerCase())) validVal = '';
    const allLabel = items.length ? `${t('filterAllCrags')} (${items.length})` : t('filterAllCrags');
    selectEl.innerHTML = [
      `<option value="">${escapeHtml(allLabel)}</option>`,
      ...sorted.map((c) =>
        `<option value="${escapeHtml(c.name)}" ${c.name.toLowerCase() === validVal.toLowerCase() ? 'selected' : ''}>${escapeHtml(c.name)} (${c.count})</option>`
      )
    ].join('');
    return validVal;
  }

  function renderStylePills(styles) {
    return (styles || []).map((s) =>
      `<span class="style-pill style-${escapeHtml(s)}">${escapeHtml(t(`style_${s}`))}</span>`
    ).join('');
  }

  // Client-side problem normalizer & fuzzy comparator (matches backend logic)
  function normalizeProblemClient(name) {
    let s = String(name || '').trim().toLowerCase();
    s = s.replace(/\s+\(?(?:v\d{1,2}[+-]?|5\.\d{1,2}[a-d]?[+-]?|[5-9][abc]\+?)\)?$/i, '');
    s = s.replace(/['’`".,!?()[\]]/g, '');
    s = s.replace(/[-_/]+/g, ' ');
    s = s.replace(/^(?:the|a|an)\s+/, '');
    s = s.replace(/\s+/g, ' ').trim();
    return { clean: s, spaceless: s.replace(/\s+/g, ''), tokens: s.split(' ').filter(Boolean) };
  }

  function levenshteinClient(a, b) {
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

  function problemsSimilarClient(a, b) {
    const na = normalizeProblemClient(a);
    const nb = normalizeProblemClient(b);
    if (!na.spaceless || !nb.spaceless) return false;
    if (na.clean === nb.clean || na.spaceless === nb.spaceless) return true;
    const minLen = Math.min(na.spaceless.length, nb.spaceless.length);
    if (minLen >= 4 && (na.clean.includes(nb.clean) || nb.clean.includes(na.clean) || na.spaceless.includes(nb.spaceless) || nb.spaceless.includes(na.spaceless))) {
      return true;
    }
    if (minLen >= 5) {
      const dist = levenshteinClient(na.spaceless, nb.spaceless);
      if (dist <= (minLen >= 8 ? 2 : 1)) return true;
    }
    if (na.tokens.length && nb.tokens.length) {
      const setB = new Set(nb.tokens);
      const inter = na.tokens.filter((tk) => setB.has(tk)).length;
      const union = new Set([...na.tokens, ...nb.tokens]).size;
      if (union > 0 && inter / union >= 0.6 && inter >= 1) return true;
    }
    return false;
  }

  function renderGroupTrips() {
    state.tripFilterCrag = populateCragSelect(document.getElementById('tripFilterCrag'), state.groupTrips, state.tripFilterCrag);

    const hasFilters = Boolean(state.tripFilterCrag || state.tripFilterStyle || state.tripFilterDate);
    document.getElementById('tripClearFiltersBtn').style.display = hasFilters ? 'inline-flex' : 'none';

    const filtered = state.groupTrips.filter((tr) => {
      if (state.tripFilterCrag && tr.crag.toLowerCase() !== state.tripFilterCrag.toLowerCase()) return false;
      if (state.tripFilterStyle && !(tr.styles || []).includes(state.tripFilterStyle)) return false;
      if (state.tripFilterDate && (tr.start_date > state.tripFilterDate || tr.end_date < state.tripFilterDate)) return false;
      return true;
    });

    document.getElementById('groupTripsCount').textContent = filtered.length;
    const container = document.getElementById('groupTripsList');

    if (!filtered.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-emoji">${hasFilters ? '🔍' : '🗺️'}</div>
          <h3>${escapeHtml(t(hasFilters ? 'emptyFilterTitle' : 'emptyTripsTitle'))}</h3>
          <p>${escapeHtml(t(hasFilters ? 'emptyFilterSub' : 'emptyTripsSub'))}</p>
        </div>
      `;
      return;
    }

    // Organize trips by climbing destination (crag)
    const byCrag = new Map();
    filtered.forEach((tr) => {
      const key = tr.crag.trim().toLowerCase();
      if (!byCrag.has(key)) byCrag.set(key, { crag: tr.crag, trips: [] });
      byCrag.get(key).trips.push(tr);
    });
    const sections = Array.from(byCrag.values()).sort(
      (a, b) => b.trips.length - a.trips.length || a.crag.localeCompare(b.crag)
    );

    container.innerHTML = sections.map((sec) => `
      <section class="org-card">
        <div class="org-header">
          <div class="org-title">⛰️ ${escapeHtml(sec.crag)}</div>
          <span class="org-count">${escapeHtml(t('climberCount', { n: sec.trips.length }))}</span>
        </div>
        <div class="org-rows">
          ${sec.trips.map((tr) => `
            <div class="trip-row">
              <div class="trip-row-top">
                <div class="trip-row-left">
                  <span class="trip-row-name">${escapeHtml(tr.climber_name)}</span>
                  <span class="trip-row-dates">${fmtShort(tr.start_date)} → ${fmtShort(tr.end_date)}</span>
                </div>
                <div class="trip-row-actions">
                  <button type="button" class="join-mini-btn" data-join-trip="${escapeHtml(tr.id)}">${escapeHtml(t('joinBtn'))}</button>
                  <button type="button" class="icon-manage-btn" data-manage-trip="${escapeHtml(tr.id)}">${tr.has_passcode ? '🔑' : '⋯'}</button>
                </div>
              </div>
              <div class="style-row" style="margin:4px 0 0;">${renderStylePills(tr.styles)}</div>
              ${tr.notes ? `<p class="trip-row-notes">${escapeHtml(tr.notes)}</p>` : ''}
            </div>
          `).join('')}
        </div>
      </section>
    `).join('');

    container.querySelectorAll('[data-join-trip]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = state.groupTrips.find((x) => x.id === b.getAttribute('data-join-trip'));
        if (item) openQuickJoinTripModal(item);
      });
    });
    container.querySelectorAll('[data-manage-trip]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = state.groupTrips.find((x) => x.id === b.getAttribute('data-manage-trip'));
        if (item) openManageModal('trip', item, Boolean(item.has_passcode));
      });
    });
  }

  function renderGroupDaily() {
    state.dailyFilterCrag = populateCragSelect(document.getElementById('dailyFilterCrag'), state.groupDaily, state.dailyFilterCrag);

    const activeDate =
      state.dailyQuickDate === 'today' ? isoDateOffset(0) :
      state.dailyQuickDate === 'tomorrow' ? isoDateOffset(1) :
      state.dailyFilterDate;

    const q = state.dailyFilterSearch.trim().toLowerCase();
    const hasFilters = Boolean(state.dailyFilterCrag || activeDate || q);
    document.getElementById('dailyClearFiltersBtn').style.display = hasFilters ? 'inline-block' : 'none';

    document.querySelectorAll('[data-quick-date]').forEach((chip) => {
      chip.classList.toggle('active', chip.getAttribute('data-quick-date') === state.dailyQuickDate && !state.dailyFilterDate);
    });

    const filtered = state.groupDaily.filter((pl) => {
      if (state.dailyFilterCrag && pl.crag.toLowerCase() !== state.dailyFilterCrag.toLowerCase()) return false;
      if (activeDate && pl.session_date !== activeDate) return false;
      if (q) {
        const hay = `${pl.climber_name} ${pl.crag} ${pl.sector} ${(pl.problems || []).join(' ')} ${pl.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    document.getElementById('groupDailyCount').textContent = filtered.length;
    const container = document.getElementById('groupDailyList');

    if (!filtered.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-emoji">${hasFilters ? '🔍' : '🪨'}</div>
          <h3>${escapeHtml(t(hasFilters ? 'emptyFilterTitle' : 'emptyDailyTitle'))}</h3>
          <p>${escapeHtml(t(hasFilters ? 'emptyFilterSub' : 'emptyDailySub'))}</p>
        </div>
      `;
      return;
    }

    // Organize daily plans by (session_date + crag) -> problem clusters!
    const byDateCrag = new Map();
    filtered.forEach((pl) => {
      const key = `${pl.session_date}__${pl.crag.trim().toLowerCase()}`;
      if (!byDateCrag.has(key)) {
        byDateCrag.set(key, { session_date: pl.session_date, crag: pl.crag, plans: [], problems: [] });
      }
      const bucket = byDateCrag.get(key);
      bucket.plans.push(pl);

      (pl.problems || []).forEach((probName) => {
        if (q && !probName.toLowerCase().includes(q) && !`${pl.climber_name} ${pl.crag} ${pl.sector}`.toLowerCase().includes(q)) {
          return;
        }
        let found = bucket.problems.find((g) => problemsSimilarClient(g.label, probName));
        if (!found) {
          found = { label: probName, entries: [] };
          bucket.problems.push(found);
        }
        if (!found.entries.some((e) => e.plan.id === pl.id)) {
          found.entries.push({ plan: pl, rawProblem: probName });
        }
      });
    });

    const buckets = Array.from(byDateCrag.values()).sort(
      (a, b) => a.session_date.localeCompare(b.session_date) || b.plans.length - a.plans.length || a.crag.localeCompare(b.crag)
    );

    buckets.forEach((b) => {
      b.problems.sort((x, y) => y.entries.length - x.entries.length || x.label.localeCompare(y.label));
    });

    container.innerHTML = buckets.map((b) => {
      const uniqueClimbers = new Set(b.plans.map((p) => p.id)).size;
      return `
        <section class="org-card">
          <div class="org-header">
            <div class="org-title">
              <span>📅 ${fmtShort(b.session_date)}</span>
              <span>·</span>
              <span>⛰️ ${escapeHtml(b.crag)}</span>
            </div>
            <span class="org-count">${escapeHtml(t('climberCount', { n: uniqueClimbers }))}</span>
          </div>
          <div class="org-rows">
            ${b.problems.map((pr) => {
              const isCrew = pr.entries.length >= 2;
              return `
                <div class="problem-row ${isCrew ? 'is-crew' : ''}">
                  <div class="problem-row-top">
                    <span class="problem-row-name">${isCrew ? '🎯 ' : '🪨 '}${escapeHtml(pr.label)}</span>
                    <span class="problem-row-count">${escapeHtml(t('climberCount', { n: pr.entries.length }))}</span>
                  </div>
                  <div class="climber-chips">
                    ${pr.entries.map(({ plan, rawProblem }) => `
                      <button
                        type="button"
                        class="climber-chip"
                        data-inspect-daily="${escapeHtml(plan.id)}"
                        data-inspect-problem="${escapeHtml(rawProblem || pr.label)}"
                      >
                        <span>${escapeHtml(plan.climber_name)}</span>
                      </button>
                    `).join('')}
                    <button
                      type="button"
                      class="join-chip"
                      data-join-problem="${escapeHtml(pr.label)}"
                      data-join-date="${escapeHtml(b.session_date)}"
                      data-join-crag="${escapeHtml(b.crag)}"
                    >${escapeHtml(t('joinBtn'))}</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          <div class="org-card-add-row">
            <button
              type="button"
              class="org-add-btn"
              data-add-problem-date="${escapeHtml(b.session_date)}"
              data-add-problem-crag="${escapeHtml(b.crag)}"
            >${escapeHtml(t('addProblemHereBtn', { date: fmtShort(b.session_date), crag: b.crag }))}</button>
          </div>
        </section>
      `;
    }).join('') + `<div class="org-hint">${escapeHtml(t('tapPersonHint'))}</div>`;

    container.querySelectorAll('[data-inspect-daily]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const plan = state.groupDaily.find((x) => x.id === btn.getAttribute('data-inspect-daily'));
        const prob = btn.getAttribute('data-inspect-problem') || '';
        if (plan) openDailyDetailModal(plan, prob);
      });
    });

    container.querySelectorAll('[data-join-problem]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openQuickJoinProblemModal({
          problem: btn.getAttribute('data-join-problem'),
          sessionDate: btn.getAttribute('data-join-date'),
          crag: btn.getAttribute('data-join-crag')
        });
      });
    });

    container.querySelectorAll('[data-add-problem-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openQuickAddProblemModal({
          sessionDate: btn.getAttribute('data-add-problem-date'),
          crag: btn.getAttribute('data-add-problem-crag')
        });
      });
    });
  }

  function openQuickAddProblemModal({ sessionDate, crag }) {
    const modal = document.getElementById('manageModal');
    modal.querySelector('.modal-header h3').textContent = t('addProblemHereTitle');
    const body = document.getElementById('manageModalBody');

    body.innerHTML = `
      <p style="margin:0 0 14px;font-size:13px;color:var(--text-muted);">
        📅 ${escapeHtml(t('joinProblemSub', { date: fmtShort(sessionDate), crag, group: state.activeGroupCode }))}
      </p>
      <form id="quickAddProblemForm" novalidate>
        <div class="field">
          <label for="qaProblems">${escapeHtml(t('fieldProblems'))}</label>
          <input id="qaProblems" type="text" maxlength="240" autocomplete="off" placeholder="${escapeHtml(t('addProblemHerePh'))}" />
        </div>
        <div class="field">
          <label for="qaName">${escapeHtml(t('fieldClimberName'))}</label>
          <input id="qaName" type="text" maxlength="50" value="${escapeHtml(state.savedName)}" placeholder="${escapeHtml(t('fieldClimberNamePh'))}" />
        </div>
        <div class="field">
          <label for="qaNotes">${escapeHtml(t('fieldNotes'))}</label>
          <input id="qaNotes" type="text" maxlength="300" placeholder="${escapeHtml(t('fieldNotesDailyPh'))}" />
        </div>
        <div id="qaError" class="form-error"></div>
        <button type="submit" id="qaSubmitBtn" class="btn btn-primary">${escapeHtml(t('addProblemHereBtnSubmit', { date: fmtShort(sessionDate) }))}</button>
      </form>
    `;

    const errEl = document.getElementById('qaError');
    const showErr = (msg) => { errEl.textContent = msg; errEl.style.display = 'block'; };

    document.getElementById('quickAddProblemForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.style.display = 'none';
      const rawProbs = document.getElementById('qaProblems').value;
      const newProbs = rawProbs.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean);
      const name = document.getElementById('qaName').value.trim();
      const notes = document.getElementById('qaNotes').value.trim();

      if (!newProbs.length) return showErr(t('errProblemRequired'));
      if (!name) return showErr(t('errNameRequired'));

      const btn = document.getElementById('qaSubmitBtn');
      btn.disabled = true;
      btn.textContent = t('submittingBtn');

      try {
        state.savedName = name;
        localStorage.setItem('sendy_my_name', name);

        const existingPlan = state.groupDaily.find(
          (p) => !p.has_passcode &&
                 p.climber_name.toLowerCase() === name.toLowerCase() &&
                 p.session_date === sessionDate &&
                 p.crag.toLowerCase() === crag.toLowerCase()
        );

        let mergedExisting = false;
        if (existingPlan) {
          const probs = Array.isArray(existingPlan.problems) ? [...existingPlan.problems] : [];
          newProbs.forEach((np) => {
            if (!probs.some((x) => x.toLowerCase() === np.toLowerCase())) probs.push(np);
          });
          await api(`/api/daily/${existingPlan.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              group_code: state.activeGroupCode,
              problems: probs,
              notes: notes || existingPlan.notes
            })
          });
          mergedExisting = true;
        } else {
          await api('/api/daily', {
            method: 'POST',
            body: JSON.stringify({
              climber_name: name,
              session_date: sessionDate,
              crag,
              problems: newProbs,
              styles: ['boulder'],
              notes,
              group_codes: [state.activeGroupCode],
              passcode: ''
            })
          });
        }

        modal.classList.remove('open');
        showToast(t(mergedExisting ? 'toastAddedToExisting' : 'toastCreated'));
        await openByCode(state.activeGroupCode);
      } catch (err) {
        if (err.data && err.data.error_code === 'GROUP_CODE_TAKEN') {
          showErr(t('errGroupCodeTaken', { code: err.data.group_code || '' }));
        } else {
          showErr(err.message);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = t('addProblemHereBtnSubmit', { date: fmtShort(sessionDate) });
      }
    });

    modal.classList.add('open');
    setTimeout(() => document.getElementById('qaProblems')?.focus(), 50);
  }

  function openQuickJoinProblemModal({ problem, sessionDate, crag }) {
    const modal = document.getElementById('manageModal');
    modal.querySelector('.modal-header h3').textContent = t('joinProblemTitle', { problem });
    const body = document.getElementById('manageModalBody');

    body.innerHTML = `
      <p style="margin:0 0 14px;font-size:13px;color:var(--text-muted);">
        📅 ${escapeHtml(t('joinProblemSub', { date: fmtShort(sessionDate), crag, group: state.activeGroupCode }))}
      </p>
      <form id="quickJoinProblemForm" novalidate>
        <div class="field">
          <label for="qjName">${escapeHtml(t('fieldClimberName'))}</label>
          <input id="qjName" type="text" maxlength="50" value="${escapeHtml(state.savedName)}" placeholder="${escapeHtml(t('fieldClimberNamePh'))}" />
        </div>
        <div class="field">
          <label for="qjNotes">${escapeHtml(t('fieldNotes'))}</label>
          <input id="qjNotes" type="text" maxlength="300" placeholder="${escapeHtml(t('fieldNotesDailyPh'))}" />
        </div>
        <div id="qjError" class="form-error"></div>
        <button type="submit" id="qjSubmitBtn" class="btn btn-primary">${escapeHtml(t('joinProblemBtn'))}</button>
      </form>
    `;

    const errEl = document.getElementById('qjError');
    const showErr = (msg) => { errEl.textContent = msg; errEl.style.display = 'block'; };

    document.getElementById('quickJoinProblemForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.style.display = 'none';
      const name = document.getElementById('qjName').value.trim();
      const notes = document.getElementById('qjNotes').value.trim();

      if (!name) return showErr(t('errNameRequired'));

      const btn = document.getElementById('qjSubmitBtn');
      btn.disabled = true;
      btn.textContent = t('submittingBtn');

      try {
        state.savedName = name;
        localStorage.setItem('sendy_my_name', name);

        // If this climber already has an open (unlocked) plan on the same date & crag in this group, append this problem to it!
        const existingPlan = state.groupDaily.find(
          (p) => !p.has_passcode &&
                 p.climber_name.toLowerCase() === name.toLowerCase() &&
                 p.session_date === sessionDate &&
                 p.crag.toLowerCase() === crag.toLowerCase()
        );

        let mergedExisting = false;
        if (existingPlan) {
          const probs = Array.isArray(existingPlan.problems) ? [...existingPlan.problems] : [];
          if (!probs.some((x) => x.toLowerCase() === problem.toLowerCase())) {
            probs.push(problem);
          }
          await api(`/api/daily/${existingPlan.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              group_code: state.activeGroupCode,
              problems: probs,
              notes: notes || existingPlan.notes
            })
          });
          mergedExisting = true;
        } else {
          await api('/api/daily', {
            method: 'POST',
            body: JSON.stringify({
              climber_name: name,
              session_date: sessionDate,
              crag,
              problems: [problem],
              styles: ['boulder'],
              notes,
              group_codes: [state.activeGroupCode],
              passcode: ''
            })
          });
        }

        modal.classList.remove('open');
        showToast(t(mergedExisting ? 'toastAddedToExisting' : 'toastJoined'));
        await openByCode(state.activeGroupCode);
      } catch (err) {
        if (err.data && err.data.error_code === 'GROUP_CODE_TAKEN') {
          showErr(t('errGroupCodeTaken', { code: err.data.group_code || '' }));
        } else {
          showErr(err.message);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = t('joinProblemBtn');
      }
    });

    modal.classList.add('open');
  }

  function openQuickJoinTripModal(refTrip) {
    const modal = document.getElementById('manageModal');
    modal.querySelector('.modal-header h3').textContent = t('joinTripTitle', { crag: refTrip.crag });
    const body = document.getElementById('manageModalBody');
    const selectedStyles = new Set(refTrip.styles && refTrip.styles.length ? refTrip.styles : ['boulder']);

    body.innerHTML = `
      <p style="margin:0 0 14px;font-size:13px;color:var(--text-muted);">
        ${escapeHtml(t('joinTripSub', { group: state.activeGroupCode }))}
      </p>
      <form id="quickJoinTripForm" novalidate>
        <div class="field">
          <label for="qjtName">${escapeHtml(t('fieldClimberName'))}</label>
          <input id="qjtName" type="text" maxlength="50" value="${escapeHtml(state.savedName)}" placeholder="${escapeHtml(t('fieldClimberNamePh'))}" />
        </div>
        <div class="two-col">
          <div class="field">
            <label for="qjtStart">${escapeHtml(t('fieldStartDate'))}</label>
            <input id="qjtStart" type="date" value="${escapeHtml(refTrip.start_date)}" />
          </div>
          <div class="field">
            <label for="qjtEnd">${escapeHtml(t('fieldEndDate'))}</label>
            <input id="qjtEnd" type="date" value="${escapeHtml(refTrip.end_date)}" />
          </div>
        </div>
        <div class="field">
          <label>${escapeHtml(t('fieldStyles'))}</label>
          <div class="style-picker">
            ${['boulder', 'sport', 'trad'].map((s) =>
              `<button type="button" class="style-btn ${selectedStyles.has(s) ? `active-${s}` : ''}" data-qjt-style="${s}">${escapeHtml(t(`style_${s}`))}</button>`
            ).join('')}
          </div>
        </div>
        <div class="field">
          <label for="qjtNotes">${escapeHtml(t('fieldNotes'))}</label>
          <input id="qjtNotes" type="text" maxlength="300" placeholder="${escapeHtml(t('fieldNotesTripPh'))}" />
        </div>
        <div id="qjtError" class="form-error"></div>
        <button type="submit" id="qjtSubmitBtn" class="btn btn-primary">${escapeHtml(t('joinTripBtn'))}</button>
      </form>
    `;

    body.querySelectorAll('[data-qjt-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = btn.getAttribute('data-qjt-style');
        if (selectedStyles.has(s)) selectedStyles.delete(s); else selectedStyles.add(s);
        btn.className = `style-btn ${selectedStyles.has(s) ? `active-${s}` : ''}`;
      });
    });

    const errEl = document.getElementById('qjtError');
    const showErr = (msg) => { errEl.textContent = msg; errEl.style.display = 'block'; };

    document.getElementById('quickJoinTripForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.style.display = 'none';
      const name = document.getElementById('qjtName').value.trim();
      const startDate = document.getElementById('qjtStart').value;
      const endDate = document.getElementById('qjtEnd').value;
      const notes = document.getElementById('qjtNotes').value.trim();
      const styles = Array.from(selectedStyles);

      if (!name) return showErr(t('errNameRequired'));
      if (!startDate || !endDate || endDate < startDate) return showErr(t('errDatesInvalid'));
      if (!styles.length) return showErr(t('errStyleRequired'));

      const btn = document.getElementById('qjtSubmitBtn');
      btn.disabled = true;
      btn.textContent = t('submittingBtn');

      try {
        state.savedName = name;
        localStorage.setItem('sendy_my_name', name);
        await api('/api/trips', {
          method: 'POST',
          body: JSON.stringify({
            climber_name: name,
            crag: refTrip.crag,
            start_date: startDate,
            end_date: endDate,
            styles,
            notes,
            group_codes: [state.activeGroupCode],
            passcode: ''
          })
        });
        modal.classList.remove('open');
        showToast(t('toastJoined'));
        await openByCode(state.activeGroupCode);
      } catch (err) {
        if (err.data && err.data.error_code === 'GROUP_CODE_TAKEN') {
          showErr(t('errGroupCodeTaken', { code: err.data.group_code || '' }));
        } else {
          showErr(err.message);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = t('joinTripBtn');
      }
    });

    modal.classList.add('open');
  }

  function openDailyDetailModal(plan, clickedProblem = '') {
    const modal = document.getElementById('manageModal');
    modal.querySelector('.modal-header h3').textContent = plan.climber_name;
    const body = document.getElementById('manageModalBody');
    const needsPasscode = Boolean(plan.has_passcode);

    body.innerHTML = `
      <div class="detail-kv">
        <div class="detail-kv-row">
          <div class="detail-kv-label">${escapeHtml(t('fieldClimberName'))}</div>
          <strong>🧗 ${escapeHtml(plan.climber_name)}</strong> · 📅 ${fmtShort(plan.session_date)} · ⛰️ ${escapeHtml(plan.crag)}
        </div>
        ${plan.sector ? `
          <div class="detail-kv-row">
            <div class="detail-kv-label">${escapeHtml(t('detailSector'))}</div>
            ${escapeHtml(plan.sector)}
          </div>
        ` : ''}
        <div class="detail-kv-row">
          <div class="detail-kv-label">${escapeHtml(t('detailProblems'))}</div>
          <div class="problems-row" style="margin:4px 0 0;">
            ${(plan.problems || []).map((p) => `<span class="problem-pill">🪨 ${escapeHtml(p)}</span>`).join('')}
          </div>
        </div>
        ${plan.styles && plan.styles.length ? `
          <div class="detail-kv-row">
            <div class="detail-kv-label">${escapeHtml(t('filterStyle'))}</div>
            <div class="style-row" style="margin:4px 0 0;">${renderStylePills(plan.styles)}</div>
          </div>
        ` : ''}
        ${plan.notes ? `
          <div class="detail-kv-row">
            <div class="detail-kv-label">${escapeHtml(t('detailNotes'))}</div>
            <div style="white-space:pre-line;">${escapeHtml(plan.notes)}</div>
          </div>
        ` : ''}
      </div>
      <div id="detailErr" class="form-error"></div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${clickedProblem && !needsPasscode ? `
          <button type="button" id="leaveThisProblemBtn" class="btn btn-danger" style="width:100%;">
            ${escapeHtml(t('leaveProblemBtn', { problem: clickedProblem }))}
          </button>
        ` : ''}
        <button type="button" id="inspectOpenEditBtn" class="btn btn-secondary" style="width:100%;">
          ${needsPasscode ? `🔑 ${escapeHtml(t('editAuthorBtn'))}` : `✏️ ${escapeHtml(t('manageEntryBtn'))}`}
        </button>
      </div>
    `;

    const leaveBtn = document.getElementById('leaveThisProblemBtn');
    if (leaveBtn) {
      leaveBtn.addEventListener('click', async () => {
        if (!window.confirm(t('confirmLeaveProblem', { name: plan.climber_name, problem: clickedProblem }))) return;
        try {
          await api(`/api/daily/${plan.id}/leave`, {
            method: 'POST',
            body: JSON.stringify({ problem: clickedProblem, group_code: state.activeGroupCode })
          });
          modal.classList.remove('open');
          showToast(t('toastLeft'));
          const ok = await openByCode(state.activeGroupCode);
          if (!ok) switchView('home');
        } catch (err) {
          const errEl = document.getElementById('detailErr');
          errEl.textContent = err.message;
          errEl.style.display = 'block';
        }
      });
    }

    document.getElementById('inspectOpenEditBtn').addEventListener('click', () => {
      openManageModal('daily', plan, needsPasscode);
    });
    modal.classList.add('open');
  }

  // ---- PERSONAL VIEW ----
  function renderPersonalView() {
    document.getElementById('personalPasscodeText').textContent = state.activePasscode;
    const container = document.getElementById('personalContainer');
    const blocks = [];

    const personalPlanMap = new Map();

    state.personalDaily.forEach(({ plan, matches }) => {
      // Organize matches by each of the user's target problems, plus a same-crag bucket
      const problemRows = (plan.problems || []).map((prob) => {
        const matchedClimbers = [];
        matches.forEach((m) => {
          const hit = (m.matched_problems || []).some((mp) => mp.a.toLowerCase() === prob.toLowerCase());
          if (hit && !matchedClimbers.some((x) => x.plan.id === m.plan.id)) {
            personalPlanMap.set(m.plan.id, m.plan);
            matchedClimbers.push({ plan: m.plan, kind: m.match_kind });
          }
        });
        return { label: prob, climbers: matchedClimbers };
      });

      problemRows.sort((a, b) => b.climbers.length - a.climbers.length);

      const sameAreaOnly = matches
        .filter((m) => m.match_kind === 'same_area')
        .map((m) => {
          personalPlanMap.set(m.plan.id, m.plan);
          return m.plan;
        });

      blocks.push(`
        <div style="margin-bottom:24px;">
          <article class="plan-card my-summary-card">
            <div class="card-top">
              <span class="date-badge">🪨 ${escapeHtml(t('yourDailyBadge'))} · ${fmtShort(plan.session_date)}</span>
              <span class="crag-badge">⛰️ ${escapeHtml(plan.crag)}${plan.sector ? ` · ${escapeHtml(plan.sector)}` : ''}</span>
            </div>
            <div class="climber-name" style="margin-bottom:6px;">${escapeHtml(plan.climber_name)}</div>
            <div class="problems-row">
              ${(plan.problems || []).map((p) => `<span class="problem-pill">🪨 ${escapeHtml(p)}</span>`).join('')}
            </div>
            ${plan.styles && plan.styles.length ? `<div class="style-row">${renderStylePills(plan.styles)}</div>` : ''}
            ${plan.notes ? `<p class="notes-text">${escapeHtml(plan.notes)}</p>` : ''}
            <div class="card-footer">
              <div class="group-tags-small">
                ${(plan.group_codes || []).map((gc) => `<button type="button" class="group-tag-mini" data-jump-group="${escapeHtml(gc)}">🔒 ${escapeHtml(gc)} →</button>`).join('')}
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm btn-secondary" data-p-edit-daily="${escapeHtml(plan.id)}">✏️ ${escapeHtml(t('editBtn'))}</button>
                <button type="button" class="btn btn-sm btn-danger" data-p-del-daily="${escapeHtml(plan.id)}">${escapeHtml(t('deleteBtn'))}</button>
              </div>
            </div>
          </article>

          <div class="section-heading">🎯 ${escapeHtml(t('dailyMatchesHeading', { n: matches.length, date: fmtShort(plan.session_date) }))}</div>
          ${!matches.length ? `<div class="empty-state"><p>${escapeHtml(t('noDailyMatchesText'))}</p></div>` : `
            <section class="org-card">
              <div class="org-header">
                <div class="org-title">
                  <span>📅 ${fmtShort(plan.session_date)}</span>
                  <span>·</span>
                  <span>⛰️ ${escapeHtml(plan.crag)}</span>
                </div>
                <span class="org-count">${escapeHtml(t('climberCount', { n: matches.length }))}</span>
              </div>
              <div class="org-rows">
                ${problemRows.map((row) => {
                  const hasHit = row.climbers.length > 0;
                  return `
                    <div class="problem-row ${hasHit ? 'is-crew' : ''}">
                      <div class="problem-row-top">
                        <span class="problem-row-name">${hasHit ? '🎯 ' : '🪨 '}${escapeHtml(row.label)}</span>
                        <span class="problem-row-count">${escapeHtml(hasHit ? t('climberCount', { n: row.climbers.length }) : t('noMatchForProblem'))}</span>
                      </div>
                      ${hasHit ? `
                        <div class="climber-chips">
                          ${row.climbers.map(({ plan: mp }) => `
                            <button type="button" class="climber-chip" data-inspect-personal-daily="${escapeHtml(mp.id)}">
                              <span>${escapeHtml(mp.climber_name)}</span>
                            </button>
                          `).join('')}
                        </div>
                      ` : ''}
                    </div>
                  `;
                }).join('')}
                ${sameAreaOnly.length ? `
                  <div class="problem-row">
                    <div class="problem-row-top">
                      <span class="problem-row-name">⛰️ ${escapeHtml(t('matchSameArea', { crag: plan.crag }))}</span>
                      <span class="problem-row-count">${escapeHtml(t('climberCount', { n: sameAreaOnly.length }))}</span>
                    </div>
                    <div class="climber-chips">
                      ${sameAreaOnly.map((mp) => `
                        <button type="button" class="climber-chip" data-inspect-personal-daily="${escapeHtml(mp.id)}">
                          <span>${escapeHtml(mp.climber_name)}</span>
                        </button>
                      `).join('')}
                    </div>
                  </div>
                ` : ''}
              </div>
            </section>
            <div class="org-hint">${escapeHtml(t('tapPersonHint'))}</div>
          `}
        </div>
      `);
    });

    state.personalTrips.forEach(({ trip, overlaps }) => {
      blocks.push(`
        <div style="margin-bottom:24px;">
          <article class="plan-card my-summary-card">
            <div class="card-top">
              <span class="date-badge">🗺️ ${escapeHtml(t('yourTripBadge'))} · ${fmtShort(trip.start_date)} → ${fmtShort(trip.end_date)}</span>
              <span class="crag-badge">⛰️ ${escapeHtml(trip.crag)}</span>
            </div>
            <div class="climber-name" style="margin-bottom:4px;">${escapeHtml(trip.climber_name)}</div>
            <div class="style-row">${renderStylePills(trip.styles)}</div>
            ${trip.notes ? `<p class="notes-text">${escapeHtml(trip.notes)}</p>` : ''}
            <div class="card-footer">
              <div class="group-tags-small">
                ${(trip.group_codes || []).map((gc) => `<button type="button" class="group-tag-mini" data-jump-group="${escapeHtml(gc)}">🔒 ${escapeHtml(gc)} →</button>`).join('')}
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm btn-secondary" data-p-edit-trip="${escapeHtml(trip.id)}">✏️ ${escapeHtml(t('editBtn'))}</button>
                <button type="button" class="btn btn-sm btn-danger" data-p-del-trip="${escapeHtml(trip.id)}">${escapeHtml(t('deleteBtn'))}</button>
              </div>
            </div>
          </article>

          <div class="section-heading">👥 ${escapeHtml(t('overlapsHeading', { n: overlaps.length }))}</div>
          ${!overlaps.length ? `<div class="empty-state"><p>${escapeHtml(t('noOverlapsText'))}</p></div>` : `
            <section class="org-card">
              <div class="org-header">
                <div class="org-title">⛰️ ${escapeHtml(trip.crag)}</div>
                <span class="org-count">${escapeHtml(t('climberCount', { n: overlaps.length }))}</span>
              </div>
              <div class="org-rows">
                ${overlaps.map((ov) => `
                  <div class="trip-row">
                    <div class="trip-row-top">
                      <div class="trip-row-left">
                        <span class="trip-row-name">${escapeHtml(ov.trip.climber_name)}</span>
                        <span class="trip-row-dates">${fmtShort(ov.overlap_start)} → ${fmtShort(ov.overlap_end)} (${ov.overlap_days}d)</span>
                      </div>
                    </div>
                    <div class="style-row" style="margin:4px 0 0;">${renderStylePills(ov.trip.styles)}</div>
                    ${ov.trip.notes ? `<p class="trip-row-notes">${escapeHtml(ov.trip.notes)}</p>` : ''}
                  </div>
                `).join('')}
              </div>
            </section>
          `}
        </div>
      `);
    });

    if (!blocks.length) {
      switchView('home');
      return;
    }

    container.innerHTML = blocks.join('');
    container.querySelectorAll('[data-inspect-personal-daily]').forEach((b) => {
      b.addEventListener('click', () => {
        const plan = personalPlanMap.get(b.getAttribute('data-inspect-personal-daily'));
        if (plan) openDailyDetailModal(plan);
      });
    });
    container.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.getAttribute('data-copy'))));
    container.querySelectorAll('[data-jump-group]').forEach((b) => b.addEventListener('click', () => openByCode(b.getAttribute('data-jump-group'))));
    container.querySelectorAll('[data-p-edit-trip]').forEach((b) => {
      b.addEventListener('click', () => {
        const e = state.personalTrips.find((x) => x.trip.id === b.getAttribute('data-p-edit-trip'));
        if (e) openManageModal('trip', e.trip, false);
      });
    });
    container.querySelectorAll('[data-p-edit-daily]').forEach((b) => {
      b.addEventListener('click', () => {
        const e = state.personalDaily.find((x) => x.plan.id === b.getAttribute('data-p-edit-daily'));
        if (e) openManageModal('daily', e.plan, false);
      });
    });
    container.querySelectorAll('[data-p-del-trip]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!window.confirm(t('confirmDelete'))) return;
        await api(`/api/trips/${b.getAttribute('data-p-del-trip')}`, { method: 'DELETE', body: JSON.stringify({ passcode: state.activePasscode }) });
        showToast(t('toastDeleted'));
        await openByCode(state.activePasscode);
      });
    });
    container.querySelectorAll('[data-p-del-daily]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!window.confirm(t('confirmDelete'))) return;
        await api(`/api/daily/${b.getAttribute('data-p-del-daily')}`, { method: 'DELETE', body: JSON.stringify({ passcode: state.activePasscode }) });
        showToast(t('toastDeleted'));
        await openByCode(state.activePasscode);
      });
    });
  }

  // ---- CREATE FORM ----
  function updateFormTexts() {
    const isTrip = state.formType === 'trip';
    document.getElementById('formHeaderTitle').textContent = t(isTrip ? 'formTripHeader' : 'formDailyHeader');
    document.getElementById('formHeaderSub').textContent = t(isTrip ? 'formTripSub' : 'formDailySub');
    document.getElementById('tripDatesBlock').style.display = isTrip ? 'grid' : 'none';
    document.getElementById('dailyOnlyBlock').style.display = isTrip ? 'none' : 'block';
    document.getElementById('fStylesLabel').textContent = t(isTrip ? 'fieldStyles' : 'fieldStylesOptional');
    document.getElementById('fNotes').setAttribute('placeholder', t(isTrip ? 'fieldNotesTripPh' : 'fieldNotesDailyPh'));
    document.getElementById('formSubmitBtn').textContent = t(isTrip ? 'submitTripBtn' : 'submitDailyBtn');
    renderStyleButtons();
    renderCragPresets();
    renderAddedProblems();
    renderAddedGroupCodes();
  }

  function renderStyleButtons() {
    document.querySelectorAll('#stylePicker .style-btn').forEach((btn) => {
      const s = btn.getAttribute('data-style');
      btn.className = `style-btn ${state.formStyles.includes(s) ? `active-${s}` : ''}`;
    });
  }

  function renderCragPresets() {
    const selectedBox = document.getElementById('fSelectedCrag');
    const searchWrap = document.getElementById('fCragSearchWrap');
    const presetsEl = document.getElementById('fCragPresets');

    if (state.selectedCrag && state.selectedCrag.name) {
      document.getElementById('fSelectedCragName').textContent = `⛰️ ${state.selectedCrag.name}`;
      document.getElementById('fSelectedCragSub').textContent = state.selectedCrag.sub || '';
      selectedBox.style.display = 'flex';
      searchWrap.style.display = 'none';
      presetsEl.style.display = 'none';
    } else {
      selectedBox.style.display = 'none';
      searchWrap.style.display = 'block';
      presetsEl.style.display = 'flex';
      const pop = state.cragsCatalog.filter((c) => c.popular).slice(0, 4);
      presetsEl.innerHTML = pop.map((c) =>
        `<button type="button" class="preset-chip" data-pick-crag="${escapeHtml(c.name)}" data-pick-sub="${escapeHtml(c.sub || '')}">${escapeHtml(c.name)}</button>`
      ).join('');
    }
  }

  function renderCragDropdown(query) {
    const dd = document.getElementById('fCragDropdown');
    const q = query.trim().toLowerCase();
    const list = state.cragsCatalog;
    const matches = !q ? list.slice(0, 8) : list.filter((c) => {
      const hay = `${c.name} ${c.sub || ''} ${(c.aliases || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
    const exact = matches.some((m) => m.name.toLowerCase() === q);
    const items = matches.map((m) => ({ name: m.name, sub: m.sub || '', custom: false }));
    if (query.trim() && !exact) {
      items.push({ name: query.trim(), sub: t('customCragSub'), label: t('useCustomCrag', { q: query.trim() }), custom: true });
    }
    if (!items.length) { dd.classList.remove('open'); return; }

    dd.innerHTML = items.map((it) => `
      <button type="button" class="dropdown-opt" data-dd-crag="${escapeHtml(it.name)}" data-dd-sub="${escapeHtml(it.sub)}">
        <span class="dropdown-opt-title">${it.custom ? `＋ ${escapeHtml(it.label)}` : `⛰️ ${escapeHtml(it.name)}`}</span>
        ${it.sub ? `<span class="dropdown-opt-sub">${escapeHtml(it.sub)}</span>` : ''}
      </button>
    `).join('');
    dd.classList.add('open');
  }

  function renderProblemDropdown(query) {
    const dd = document.getElementById('fProblemDropdown');
    const q = query.trim().toLowerCase();
    if (!state.problemSuggestions.length) { dd.classList.remove('open'); return; }
    const filtered = state.problemSuggestions.filter((p) => {
      if (state.formProblems.some((x) => x.toLowerCase() === p.toLowerCase())) return false;
      return !q || p.toLowerCase().includes(q);
    }).slice(0, 6);
    if (!filtered.length) { dd.classList.remove('open'); return; }

    dd.innerHTML = filtered.map((p) => `
      <button type="button" class="dropdown-opt" data-dd-prob="${escapeHtml(p)}">
        <span class="dropdown-opt-title">🪨 ${escapeHtml(p)}</span>
      </button>
    `).join('');
    dd.classList.add('open');
  }

  function addProblemFromInput() {
    const inp = document.getElementById('fProblemInput');
    const parts = inp.value.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean);
    parts.forEach((p) => {
      if (!state.formProblems.some((x) => x.toLowerCase() === p.toLowerCase())) {
        state.formProblems.push(p);
      }
    });
    inp.value = '';
    document.getElementById('fProblemDropdown').classList.remove('open');
    renderAddedProblems();
  }

  function renderAddedProblems() {
    const box = document.getElementById('addedProblemsBox');
    box.innerHTML = state.formProblems.map((p, i) => `
      <span class="added-chip">🪨 ${escapeHtml(p)} <button type="button" data-rm-prob="${i}">×</button></span>
    `).join('');
  }

  function setSendyGroupMode(mode) {
    state.formGroupMode = mode === 'join' ? 'join' : 'create';
    document.querySelectorAll('#sendyGroupModeToggle [data-sendy-gmode]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-sendy-gmode') === state.formGroupMode)
    );
  }

  function addGroupCodeFromInput(explicit = null, explicitMode = null) {
    const inp = document.getElementById('fGroupCodeInput');
    const raw = explicit !== null ? explicit : inp.value;
    const mode = explicitMode || state.formGroupMode;
    const parts = raw.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean);
    parts.forEach((c) => {
      if (!state.formGroupCodes.some((x) => x.code.toLowerCase() === c.toLowerCase())) {
        state.formGroupCodes.push({ code: c, mode });
      }
    });
    if (explicit === null) inp.value = '';
    renderAddedGroupCodes();
    if (state.formGroupCodes.length) loadSuggestions(state.formGroupCodes[0].code);
  }

  function renderAddedGroupCodes() {
    const box = document.getElementById('addedGroupCodesBox');
    box.innerHTML = state.formGroupCodes.map((item, i) => `
      <span class="added-chip">${item.mode === 'create' ? '✨' : '👥'} ${escapeHtml(item.code)} <button type="button" data-rm-gc="${i}">×</button></span>
    `).join('');

    const recBox = document.getElementById('formRecentGroupsBox');
    const remaining = state.recentGroups.filter((r) => !state.formGroupCodes.some((x) => x.code.toLowerCase() === r.toLowerCase()));
    recBox.innerHTML = remaining.map((r) =>
      `<button type="button" class="quick-pill" data-add-rec-gc="${escapeHtml(r)}">＋ ${escapeHtml(r)}</button>`
    ).join('');
  }

  function openEntryForm(type, { presetGroup = '', returnView = 'home' } = {}) {
    state.formType = type;
    state.formReturnView = returnView;
    document.getElementById('entryForm').reset();
    document.getElementById('formError').style.display = 'none';
    state.selectedCrag = null;
    state.formStyles = ['boulder'];
    state.formProblems = [];
    state.formGroupCodes = presetGroup ? [{ code: presetGroup, mode: 'join' }] : [];
    setSendyGroupMode(presetGroup ? 'join' : 'create');
    document.getElementById('fStartDate').value = isoDateOffset(2);
    document.getElementById('fEndDate').value = isoDateOffset(6);
    document.getElementById('fSessionDate').value = isoDateOffset(1);
    updateFormTexts();
    if (presetGroup) loadSuggestions(presetGroup);
    switchView('form');
  }

  // ---- MANAGE MODAL ----
  function openManageModal(type, item, requirePasscode) {
    document.getElementById('manageModal').querySelector('.modal-header h3').textContent = t('modalManageTitle');
    const body = document.getElementById('manageModalBody');
    const isTrip = type === 'trip';
    const stylesSet = new Set(item.styles || []);

    body.innerHTML = `
      ${requirePasscode ? `<p style="margin:0 0 12px;font-size:13px;color:var(--text-muted);">${escapeHtml(t('authorPrompt'))}</p>` : ''}
      <div id="manageError" class="form-error"></div>
      <form id="manageForm">
        ${requirePasscode ? `
          <div class="field">
            <label for="mPasscode">${escapeHtml(t('authorPasscodeLabel'))}</label>
            <input id="mPasscode" type="password" required placeholder="••••••" />
          </div>
        ` : ''}
        <div class="field">
          <label for="mName">${escapeHtml(t('fieldClimberName'))}</label>
          <input id="mName" type="text" value="${escapeHtml(item.climber_name)}" required />
        </div>
        <div class="field">
          <label for="mCrag">${escapeHtml(t('fieldCrag'))}</label>
          <input id="mCrag" type="text" value="${escapeHtml(item.crag)}" required />
        </div>
        ${isTrip ? `
          <div class="two-col">
            <div class="field">
              <label for="mStart">${escapeHtml(t('fieldStartDate'))}</label>
              <input id="mStart" type="date" value="${escapeHtml(item.start_date)}" required />
            </div>
            <div class="field">
              <label for="mEnd">${escapeHtml(t('fieldEndDate'))}</label>
              <input id="mEnd" type="date" value="${escapeHtml(item.end_date)}" required />
            </div>
          </div>
        ` : `
          <div class="two-col">
            <div class="field">
              <label for="mDate">${escapeHtml(t('fieldSessionDate'))}</label>
              <input id="mDate" type="date" value="${escapeHtml(item.session_date)}" required />
            </div>
            <div class="field">
              <label for="mSector">${escapeHtml(t('fieldSector'))}</label>
              <input id="mSector" type="text" value="${escapeHtml(item.sector || '')}" />
            </div>
          </div>
          <div class="field">
            <label for="mProblems">${escapeHtml(t('fieldProblems'))}</label>
            <input id="mProblems" type="text" value="${escapeHtml((item.problems || []).join(', '))}" required />
          </div>
        `}
        <div class="field">
          <label>${escapeHtml(t('fieldStyles'))}</label>
          <div class="style-picker" id="mStylePicker">
            ${['boulder', 'sport', 'trad'].map((s) =>
              `<button type="button" class="style-btn ${stylesSet.has(s) ? `active-${s}` : ''}" data-m-style="${s}">${escapeHtml(t(`style_${s}`))}</button>`
            ).join('')}
          </div>
        </div>
        <div class="field">
          <label for="mGroupCodes">${escapeHtml(t('fieldGroupCodes'))}</label>
          <input id="mGroupCodes" type="text" value="${escapeHtml((item.group_codes || []).join(', '))}" required />
        </div>
        <div class="field">
          <label for="mNotes">${escapeHtml(t('fieldNotes'))}</label>
          <textarea id="mNotes">${escapeHtml(item.notes || '')}</textarea>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button type="submit" class="btn btn-primary">${escapeHtml(t('saveBtn'))}</button>
          <button type="button" id="mDeleteBtn" class="btn btn-danger">${escapeHtml(isTrip && !requirePasscode ? t('leaveTripBtn') : t('deleteBtn'))}</button>
        </div>
      </form>
    `;

    const mStyles = new Set(item.styles || []);
    body.querySelectorAll('[data-m-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = btn.getAttribute('data-m-style');
        if (mStyles.has(s)) mStyles.delete(s); else mStyles.add(s);
        btn.className = `style-btn ${mStyles.has(s) ? `active-${s}` : ''}`;
      });
    });

    const errEl = document.getElementById('manageError');
    const getCode = () => (requirePasscode ? document.getElementById('mPasscode').value.trim() : state.activePasscode);
    const endpoint = isTrip ? `/api/trips/${item.id}` : `/api/daily/${item.id}`;

    document.getElementById('manageForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.style.display = 'none';
      const payload = {
        passcode: getCode(),
        group_code: state.activeGroupCode,
        climber_name: document.getElementById('mName').value.trim(),
        crag: document.getElementById('mCrag').value.trim(),
        styles: Array.from(mStyles),
        group_codes: document.getElementById('mGroupCodes').value.split(/[,，]+/).map((s) => s.trim()).filter(Boolean),
        notes: document.getElementById('mNotes').value.trim()
      };
      if (isTrip) {
        payload.start_date = document.getElementById('mStart').value;
        payload.end_date = document.getElementById('mEnd').value;
      } else {
        payload.session_date = document.getElementById('mDate').value;
        payload.sector = document.getElementById('mSector').value.trim();
        payload.problems = document.getElementById('mProblems').value.split(/[,，]+/).map((s) => s.trim()).filter(Boolean);
      }

      try {
        await api(endpoint, { method: 'PUT', body: JSON.stringify(payload) });
        document.getElementById('manageModal').classList.remove('open');
        showToast(t('toastSaved'));
        if (state.view === 'group') await openByCode(state.activeGroupCode);
        else await openByCode(state.activePasscode);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.style.display = 'block';
      }
    });

    document.getElementById('mDeleteBtn').addEventListener('click', async () => {
      errEl.style.display = 'none';
      const code = getCode();
      if (requirePasscode && !code) { errEl.textContent = t('errEnterCode'); errEl.style.display = 'block'; return; }
      const confirmTxt = isTrip && !requirePasscode ? t('confirmLeaveTrip', { name: item.climber_name }) : t('confirmDelete');
      if (!window.confirm(confirmTxt)) return;
      try {
        await api(endpoint, { method: 'DELETE', body: JSON.stringify({ passcode: code, group_code: state.activeGroupCode }) });
        document.getElementById('manageModal').classList.remove('open');
        showToast(t(isTrip && !requirePasscode ? 'toastLeft' : 'toastDeleted'));
        if (state.view === 'group') {
          const ok = await openByCode(state.activeGroupCode);
          if (!ok) switchView('home');
        } else {
          const ok = await openByCode(state.activePasscode);
          if (!ok) switchView('home');
        }
      } catch (err) {
        errEl.textContent = err.message;
        errEl.style.display = 'block';
      }
    });

    document.getElementById('manageModal').classList.add('open');
  }

  function bindEvents() {
    document.getElementById('brandHomeBtn').addEventListener('click', () => switchView('home'));
    document.querySelectorAll('[data-go-home]').forEach((b) => b.addEventListener('click', () => switchView('home')));
    document.getElementById('formBackBtn').addEventListener('click', () => switchView(state.formReturnView));

    document.querySelectorAll('.lang-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.lang = b.getAttribute('data-lang');
        localStorage.setItem('sendy_lang', state.lang);
        applyI18n();
      });
    });

    // Home actions
    document.getElementById('lookupForm').addEventListener('submit', (e) => {
      e.preventDefault();
      openByCode(document.getElementById('lookupCodeInput').value);
    });
    document.getElementById('openTripFormBtn').addEventListener('click', () => openEntryForm('trip', { returnView: 'home' }));
    document.getElementById('openDailyFormBtn').addEventListener('click', () => openEntryForm('daily', { returnView: 'home' }));

    // Group view actions
    document.getElementById('refreshGroupBtn').addEventListener('click', () => openByCode(state.activeGroupCode, true));
    document.getElementById('groupPostTripBtn').addEventListener('click', () => openEntryForm('trip', { presetGroup: state.activeGroupCode, returnView: 'group' }));
    document.getElementById('groupPostDailyBtn').addEventListener('click', () => openEntryForm('daily', { presetGroup: state.activeGroupCode, returnView: 'group' }));
    document.querySelectorAll('[data-group-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        state.groupTab = b.getAttribute('data-group-tab');
        renderGroupView();
      });
    });

    // Trip filters
    document.getElementById('tripFilterCrag').addEventListener('change', (e) => { state.tripFilterCrag = e.target.value; renderGroupTrips(); });
    document.getElementById('tripFilterStyle').addEventListener('change', (e) => { state.tripFilterStyle = e.target.value; renderGroupTrips(); });
    document.getElementById('tripFilterDate').addEventListener('change', (e) => { state.tripFilterDate = e.target.value; renderGroupTrips(); });
    document.getElementById('tripClearFiltersBtn').addEventListener('click', () => {
      state.tripFilterCrag = ''; state.tripFilterStyle = ''; state.tripFilterDate = '';
      document.getElementById('tripFilterStyle').value = '';
      document.getElementById('tripFilterDate').value = '';
      renderGroupTrips();
    });

    // Daily filters
    document.querySelectorAll('[data-quick-date]').forEach((b) => {
      b.addEventListener('click', () => {
        state.dailyQuickDate = b.getAttribute('data-quick-date');
        state.dailyFilterDate = '';
        document.getElementById('dailyFilterDate').value = '';
        renderGroupDaily();
      });
    });
    document.getElementById('dailyFilterCrag').addEventListener('change', (e) => { state.dailyFilterCrag = e.target.value; renderGroupDaily(); });
    document.getElementById('dailyFilterDate').addEventListener('change', (e) => {
      state.dailyFilterDate = e.target.value;
      state.dailyQuickDate = 'custom';
      renderGroupDaily();
    });
    document.getElementById('dailyFilterSearch').addEventListener('input', (e) => { state.dailyFilterSearch = e.target.value; renderGroupDaily(); });
    document.getElementById('dailyClearFiltersBtn').addEventListener('click', () => {
      state.dailyFilterCrag = ''; state.dailyFilterDate = ''; state.dailyQuickDate = 'all'; state.dailyFilterSearch = '';
      document.getElementById('dailyFilterDate').value = '';
      document.getElementById('dailyFilterSearch').value = '';
      renderGroupDaily();
    });

    // Personal view actions
    document.getElementById('refreshPersonalBtn').addEventListener('click', () => openByCode(state.activePasscode, true));
    document.getElementById('copyPersonalCodeBtn').addEventListener('click', () => copyText(state.activePasscode));

    // Form crag autocomplete
    const cragInput = document.getElementById('fCragInput');
    cragInput.addEventListener('focus', () => renderCragDropdown(cragInput.value));
    cragInput.addEventListener('input', () => renderCragDropdown(cragInput.value));
    document.getElementById('fCragDropdown').addEventListener('click', (e) => {
      const opt = e.target.closest('[data-dd-crag]');
      if (!opt) return;
      state.selectedCrag = { name: opt.getAttribute('data-dd-crag'), sub: opt.getAttribute('data-dd-sub') || '' };
      cragInput.value = state.selectedCrag.name;
      document.getElementById('fCragDropdown').classList.remove('open');
      renderCragPresets();
    });
    document.getElementById('fCragPresets').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pick-crag]');
      if (!btn) return;
      state.selectedCrag = { name: btn.getAttribute('data-pick-crag'), sub: btn.getAttribute('data-pick-sub') || '' };
      cragInput.value = state.selectedCrag.name;
      renderCragPresets();
    });
    document.getElementById('fClearCragBtn').addEventListener('click', () => {
      state.selectedCrag = null;
      cragInput.value = '';
      renderCragPresets();
      cragInput.focus();
    });

    // Form problems composer
    const probInput = document.getElementById('fProblemInput');
    probInput.addEventListener('focus', () => renderProblemDropdown(probInput.value));
    probInput.addEventListener('input', () => renderProblemDropdown(probInput.value));
    probInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addProblemFromInput(); }
    });
    document.getElementById('addProblemBtn').addEventListener('click', addProblemFromInput);
    document.getElementById('fProblemDropdown').addEventListener('click', (e) => {
      const opt = e.target.closest('[data-dd-prob]');
      if (!opt) return;
      const p = opt.getAttribute('data-dd-prob');
      if (!state.formProblems.some((x) => x.toLowerCase() === p.toLowerCase())) state.formProblems.push(p);
      probInput.value = '';
      document.getElementById('fProblemDropdown').classList.remove('open');
      renderAddedProblems();
    });
    document.getElementById('addedProblemsBox').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rm-prob]');
      if (!btn) return;
      state.formProblems.splice(Number(btn.getAttribute('data-rm-prob')), 1);
      renderAddedProblems();
    });

    // Form styles multi-select
    document.getElementById('stylePicker').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-style]');
      if (!btn) return;
      const s = btn.getAttribute('data-style');
      if (state.formStyles.includes(s)) state.formStyles = state.formStyles.filter((x) => x !== s);
      else state.formStyles.push(s);
      renderStyleButtons();
    });

    // Form multi group codes composer
    document.getElementById('sendyGroupModeToggle').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sendy-gmode]');
      if (!btn) return;
      setSendyGroupMode(btn.getAttribute('data-sendy-gmode'));
    });

    const gcInput = document.getElementById('fGroupCodeInput');
    gcInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addGroupCodeFromInput(); }
    });
    document.getElementById('addGroupCodeBtn').addEventListener('click', () => addGroupCodeFromInput());
    document.getElementById('addedGroupCodesBox').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rm-gc]');
      if (!btn) return;
      state.formGroupCodes.splice(Number(btn.getAttribute('data-rm-gc')), 1);
      renderAddedGroupCodes();
    });
    document.getElementById('formRecentGroupsBox').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-add-rec-gc]');
      if (!btn) return;
      addGroupCodeFromInput(btn.getAttribute('data-add-rec-gc'), 'join');
    });

    // Close dropdowns on outside click
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#fCragSearchWrap')) document.getElementById('fCragDropdown').classList.remove('open');
      if (!e.target.closest('#dailyOnlyBlock')) document.getElementById('fProblemDropdown').classList.remove('open');
    });

    // Submit form
    document.getElementById('entryForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      // Auto-commit any text left in the problem or group code inputs
      if (state.formType === 'daily' && document.getElementById('fProblemInput').value.trim()) {
        addProblemFromInput();
      }
      if (document.getElementById('fGroupCodeInput').value.trim()) {
        addGroupCodeFromInput();
      }

      const errEl = document.getElementById('formError');
      errEl.style.display = 'none';
      const showErr = (msg) => {
        errEl.textContent = msg;
        errEl.style.display = 'block';
        errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        showToast(msg);
      };

      const climberName = document.getElementById('fName').value.trim();
      const crag = (state.selectedCrag && state.selectedCrag.name) ? state.selectedCrag.name : cragInput.value.trim();
      const passcode = document.getElementById('fPasscode').value.trim();
      const groupCodes = state.formGroupCodes.map((x) => x.code);
      const newGroupCodes = state.formGroupCodes.filter((x) => x.mode === 'create').map((x) => x.code);

      if (!climberName) return showErr(t('errNameRequired'));
      if (!crag) return showErr(t('errCragRequired'));
      if (!groupCodes.length) return showErr(t('errGroupRequired'));
      if (passcode && passcode.length < 3) return showErr(t('errPasscodeShort'));
      if (passcode && groupCodes.some((c) => c.toLowerCase() === passcode.toLowerCase())) {
        return showErr(t('errPasscodeSameAsGroup'));
      }

      const isTrip = state.formType === 'trip';
      let endpoint = '/api/trips';
      let payload = {
        climber_name: climberName,
        crag,
        styles: state.formStyles,
        notes: document.getElementById('fNotes').value.trim(),
        group_codes: groupCodes,
        new_group_codes: newGroupCodes,
        passcode
      };

      if (isTrip) {
        const startDate = document.getElementById('fStartDate').value;
        const endDate = document.getElementById('fEndDate').value;
        if (!startDate || !endDate || endDate < startDate) return showErr(t('errDatesInvalid'));
        if (!state.formStyles.length) return showErr(t('errStyleRequired'));
        payload.start_date = startDate;
        payload.end_date = endDate;
      } else {
        endpoint = '/api/daily';
        const sessionDate = document.getElementById('fSessionDate').value;
        if (!sessionDate) return showErr(t('errDatesInvalid'));
        if (!state.formProblems.length) return showErr(t('errProblemRequired'));
        payload.session_date = sessionDate;
        payload.sector = document.getElementById('fSector').value.trim();
        payload.problems = state.formProblems.slice();
      }

      const btn = document.getElementById('formSubmitBtn');
      btn.disabled = true;
      btn.textContent = t('submittingBtn');

      try {
        state.savedName = climberName;
        localStorage.setItem('sendy_my_name', climberName);
        const created = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
        groupCodes.forEach(rememberGroup);
        showToast(t('toastCreated'));
        if (passcode) {
          state.activePasscode = passcode;
          if (isTrip) {
            state.personalTrips = [{ trip: created.trip, overlaps: created.overlaps || [] }];
            state.personalDaily = [];
          } else {
            state.personalDaily = [{ plan: created.plan, matches: created.matches || [] }];
            state.personalTrips = [];
          }
          switchView('personal');
          api('/api/lookup', { method: 'POST', body: JSON.stringify({ code: passcode }) })
            .then((res) => {
              if (state.activePasscode === passcode && res.mode === 'personal') {
                state.personalTrips = res.trips || [];
                state.personalDaily = res.daily_plans || [];
                if (state.view === 'personal') renderPersonalView();
              }
            }).catch(() => {});
        } else {
          state.groupTab = isTrip ? 'trips' : 'daily';
          await openByCode(groupCodes[0]);
        }
      } catch (err) {
        if (err.data && err.data.error_code === 'GROUP_CODE_TAKEN') {
          showErr(t('errGroupCodeTaken', { code: err.data.group_code || '' }));
        } else {
          showErr(err.message);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = t(isTrip ? 'submitTripBtn' : 'submitDailyBtn');
      }
    });

    // Modal close
    document.querySelectorAll('[data-close-modal]').forEach((b) => {
      b.addEventListener('click', () => document.getElementById(b.getAttribute('data-close-modal')).classList.remove('open'));
    });
    document.getElementById('manageModal').addEventListener('click', (e) => {
      if (e.target.id === 'manageModal') e.target.classList.remove('open');
    });
  }

  bindEvents();
  applyI18n();
  loadSuggestions();
})();
