/* =====================================================================
   HISTORY CALENDAR — "Inkuru y'amateka ku itariki"
   ---------------------------------------------------------------------
   1. An orbital year dial painted on a canvas that sits BEHIND the logo
      and the main title. Its visual language (dashed rings, radial
      spokes, gold nodes, tilted orbit) comes from the calendar example in
      assets/calendar/calendar, rebuilt here as light 2D canvas so it can
      live inside the header without a second WebGL context.
   2. Clicking a day picks the most important story for that date from
      data/history-by-day.js (East Africa first) and opens an overlay
      drawn with the very same .flyer-card design as the story flyers.
   3. The overlay then asks the signed-in user whether that story should
      be saved together with the other story flyers.
   Needs: window.HISTORY_BY_DAY / window.HISTORY_ART + the flyer helpers
   of script.js, so this file is loaded AFTER script.js.
   ===================================================================== */
(function () {
    'use strict';

    const LIB = window.HISTORY_BY_DAY;
    const ART = window.HISTORY_ART || {};
    if (!Array.isArray(LIB) || !LIB.length) {
        console.warn('history-calendar.js: data/history-by-day.js is missing — dial disabled.');
        return;
    }

    /* ---------------- labels ---------------- */
    // short Kinyarwanda month labels for the ring (the site reads Kinyarwanda first)
    const MONTH_ABBR = ['MUT', 'GAS', 'WER', 'MAT', 'GIC', 'KAM',
        'NYA', 'KNA', 'NZE', 'UKW', 'UGS', 'UKB'];
    const MONTH_RW = ['Mutarama', 'Gashyantare', 'Werurwe', 'Mata', 'Gicurasi', 'Kamena',
        'Nyakanga', 'Kanama', 'Nzeri', 'Ukwakira', 'Ugushyingo', 'Ukuboza'];
    const WEEK_SHORT = ['Cyw', 'Mbe', 'Kab', 'Gat', 'Kan', 'Gtn', 'Gtd'];
    // the same labels in English, used once the reader flips a card over
    const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    const INK = 'rgba(255,255,255,0.86)';
    const INK_SOFT = 'rgba(255,255,255,0.42)';
    const GOLD = '#FEEB00';
    const PINK = '#ff8ec4';

    /* ---------------- story index: 'MM-DD' -> best-first events ---------------- */
    const byDay = new Map();
    LIB.forEach(function (e) {
        if (!byDay.has(e.d)) byDay.set(e.d, []);
        byDay.get(e.d).push(e);
    });
    byDay.forEach(function (list) {
        list.sort(function (a, b) {
            return (b.east === true) - (a.east === true) || b.imp - a.imp || a.y - b.y;
        });
    });

    /* ---------------- the year ring ---------------- */
    const now = new Date();
    const YEAR = now.getFullYear();
    const DAYS_IN_YEAR = Math.round(
        (new Date(YEAR + 1, 0, 1) - new Date(YEAR, 0, 1)) / 86400000
    );

    const days = [];
    const indexOfKey = new Map();
    for (let i = 0; i < DAYS_IN_YEAR; i++) {
        const dt = new Date(YEAR, 0, 1 + i);
        const mm = String(dt.getMonth() + 1).padStart(2, '0');
        const dd = String(dt.getDate()).padStart(2, '0');
        const entry = {
            i: i,
            key: mm + '-' + dd,
            month: dt.getMonth(),
            day: dt.getDate(),
            dayPad: dd,
            week: WEEK_SHORT[dt.getDay()],
            angle: (i / DAYS_IN_YEAR) * Math.PI * 2
        };
        days.push(entry);
        indexOfKey.set(entry.key, i);
    }
    const TODAY_KEY = String(now.getMonth() + 1).padStart(2, '0') + '-' +
        String(now.getDate()).padStart(2, '0');

    /** the dates that actually carry a story, so the ring can light them up */
    const storyIndex = new Map();
    byDay.forEach(function (list, key) {
        const idx = indexOfKey.get(key);
        if (idx === undefined) return;              // Feb 29 in a common year
        const best = list[0];
        storyIndex.set(idx, { count: list.length, east: best.east === true, imp: best.imp });
    });

    /** exact date first, otherwise the nearest story on the ring */
    function pickList(key) {
        if (byDay.has(key)) return { list: byDay.get(key), exact: true };
        const idx = indexOfKey.get(key);
        if (idx === undefined || !storyIndex.size) return { list: [], exact: false };
        let bestDist = Infinity;
        storyIndex.forEach(function (_v, i) {
            let d = Math.abs(i - idx);
            d = Math.min(d, DAYS_IN_YEAR - d);
            if (d < bestDist) bestDist = d;
        });
        const near = [];
        storyIndex.forEach(function (_v, i) {
            let d = Math.abs(i - idx);
            d = Math.min(d, DAYS_IN_YEAR - d);
            if (d === bestDist) near.push(days[i].key);
        });
        near.sort();
        const list = [];
        near.forEach(function (k) { (byDay.get(k) || []).forEach(function (e) { list.push(e); }); });
        list.sort(function (a, b) {
            return (b.east === true) - (a.east === true) || b.imp - a.imp || a.y - b.y;
        });
        return { list: list, exact: false };
    }

    /* =====================================================================
       HIGH-DPI ORBITAL DIAL
       ===================================================================== */
    const canvas = document.getElementById('historyDial');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const tip = document.getElementById('historyDialTip');
    const brandEl = canvas.closest('.site-brand');
    const proverbWrap = brandEl ? brandEl.querySelector('.proverb-widget-wrap') : null;

    let w = 0, h = 0, cx = 0, cy = 0, rx = 0, ry = 0, scale = 1;
    let rot = 0, targetRot = 0;
    let hoveredKey = null, selectedKey = TODAY_KEY;
    let dragging = false, dragMoved = false, dragStartX = 0, dragStartRot = 0;
    let needsDraw = true;
    let driftOn = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let overlayOpen = false;

    function layout() {
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        w = canvas.clientWidth || 640;
        h = canvas.clientHeight || 320;
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

        cx = w / 2;
        cy = Math.min(h * 0.42, 178);
        rx = Math.min(w * 0.452, 600);
        ry = Math.max(56, Math.min(rx * (w < 620 ? 0.30 : 0.34), h * 0.46, 110));
        scale = Math.max(0.72, Math.min(1.12, rx / 540));
        needsDraw = true;
        tuneHeaderGap();
    }

    /**
     * The reader asked for the text under the main title - the proverbs and
     * everything after them - to begin below the dial. The ring grows together
     * with the header, so the clearance has to be added pass by pass: each pass
     * measures how far the proverb block still sits above the lowest ink of the
     * ring and pushes it down by exactly that much. The ResizeObserver on the
     * canvas runs the next pass, and it settles within a few frames.
     */
    const GAP_TOP = 12;                       // the margin the stylesheet already gives
    function tuneHeaderGap() {
        if (!brandEl || !proverbWrap) return;
        const ringBottom = cy + ry * 1.07 + 9 * scale - 16;   // canvas starts 16px above the brand
        const cur = proverbWrap.getBoundingClientRect().top - brandEl.getBoundingClientRect().top;
        const deficit = Math.round(ringBottom - cur + 10);    // still needed, in css pixels
        if (deficit === 0) return;
        const now = parseFloat(proverbWrap.style.marginTop);
        const base = isNaN(now) ? GAP_TOP : now;
        let next = base + deficit;
        if (next < GAP_TOP) next = GAP_TOP;
        if (next > 300) next = 300;
        if (Math.abs(next - base) < 0.5) return;
        proverbWrap.style.marginTop = next + 'px';
        // keep solving on the next frames too, in case the canvas size report lags
        requestAnimationFrame(function () { layout(); });
    }

    function pt(f, theta) {
        return [cx + rx * f * Math.cos(theta), cy + ry * f * Math.sin(theta)];
    }

    function ring(f, stroke, width, dash) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx * f, ry * f, 0, 0, Math.PI * 2);
        if (dash) ctx.setLineDash(dash);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke();
        ctx.restore();
    }

    function thetaOf(index) {
        return rot + (index / DAYS_IN_YEAR) * Math.PI * 2 - Math.PI / 2;
    }

    function drawDial() {
        ctx.clearRect(0, 0, w, h);

        // orbit body: three faint dashed rings, then the band edges.
        // The middle is kept almost empty so the logo and the title stay clean.
        ring(0.34, 'rgba(255,255,255,0.07)', 1, [3, 8]);
        ring(0.48, 'rgba(255,255,255,0.09)', 1, [3, 8]);
        ring(0.60, 'rgba(255,255,255,0.07)', 1, [3, 8]);
        ring(0.72, 'rgba(255,255,255,0.20)', 1.1);
        ring(0.88, 'rgba(255,255,255,0.14)', 1);
        ring(1.00, 'rgba(255,255,255,0.30)', 1.3);

        // one tick per day, a longer one per Monday
        for (let i = 0; i < DAYS_IN_YEAR; i++) {
            const t = thetaOf(i);
            const isMonday = days[i].week === 'Mbe';
            const a = pt(isMonday ? 0.93 : 0.97, t);
            const b = pt(1.0, t);
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            ctx.lineTo(b[0], b[1]);
            ctx.strokeStyle = isMonday ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.16)';
            ctx.lineWidth = isMonday ? 1.2 : 0.8;
            ctx.stroke();
        }

        // month names, upright on the inner band; the month sitting at the
        // bottom of the orbit is the one the reader is looking at
        const focusIdx = (((Math.PI - rot) / (Math.PI * 2)) * DAYS_IN_YEAR % DAYS_IN_YEAR +
            DAYS_IN_YEAR) % DAYS_IN_YEAR;
        const activeMonth = days[Math.floor(focusIdx)] ? days[Math.floor(focusIdx)].month : -1;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let m = 0; m < 12; m++) {
            const first = indexOfKey.get(String(m + 1).padStart(2, '0') + '-01');
            const last = indexOfKey.get(String(m + 1).padStart(2, '0') + '-' +
                String(new Date(YEAR, m + 1, 0).getDate()).padStart(2, '0'));
            if (first === undefined || last === undefined) continue;
            const t = thetaOf((first + last) / 2);
            const p = pt(0.72, t);
            const isNow = m === activeMonth;
            ctx.font = '700 ' + (10 * scale).toFixed(1) + 'px "Space Grotesk", "Segoe UI", sans-serif';
            ctx.fillStyle = isNow ? '#ffffff' : 'rgba(255,255,255,0.62)';
            ctx.fillText(MONTH_ABBR[m], p[0], p[1]);
        }

        // story nodes: the dates that carry a history story, kept on the outer
        // band so their glow never washes over the word mark
        storyIndex.forEach(function (info, i) {
            const t = thetaOf(i);
            const p = pt(0.80, t);
            const r = (1.9 + info.imp * 0.42) * scale;
            const glow = ctx.createRadialGradient(p[0], p[1], 0.4, p[0], p[1], r * 2.3);
            glow.addColorStop(0, info.east ? 'rgba(254,235,0,0.42)' : 'rgba(170,205,255,0.32)');
            glow.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(p[0], p[1], r * 2.3, 0, Math.PI * 2);
            ctx.fill();

            ctx.beginPath();
            ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
            ctx.fillStyle = info.east ? GOLD : 'rgba(226,240,255,0.92)';
            ctx.fill();
            if (info.count > 1) {
                ctx.beginPath();
                ctx.arc(p[0], p[1], r + 2.2 * scale, 0, Math.PI * 2);
                ctx.strokeStyle = 'rgba(255,255,255,0.55)';
                ctx.lineWidth = 1;
                ctx.stroke();
            }
        });

        // today, on its own band
        const todayIdx = indexOfKey.get(TODAY_KEY);
        if (todayIdx !== undefined) {
            const t = thetaOf(todayIdx);
            const p = pt(0.93, t);
            ctx.beginPath();
            ctx.arc(p[0], p[1], 6 * scale, 0, Math.PI * 2);
            ctx.strokeStyle = PINK;
            ctx.lineWidth = 1.8;
            ctx.stroke();
        }

        // hovered + selected spokes, stopped short of the centre
        [[hoveredKey, 'rgba(255,255,255,0.26)', 1.5],
        [selectedKey, 'rgba(254,235,0,0.62)', 2.4]].forEach(function (spec) {
            if (!spec[0]) return;
            const i = indexOfKey.get(spec[0]);
            if (i === undefined) return;
            const t = thetaOf(i);
            const a = pt(0.62, t), b = pt(1.0, t);
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            ctx.lineTo(b[0], b[1]);
            ctx.strokeStyle = spec[1];
            ctx.lineWidth = spec[2];
            ctx.stroke();
        });

        // day numbers only where they mean something: story days, today, hover, selection.
        // The far side of the orbit is compressed, so the most important labels are
        // placed first and any that would collide with one already drawn - or with the
        // logo sitting in front of them - are dropped.
        const cand = new Map();
        storyIndex.forEach(function (info, idx) {
            cand.set(idx, {kind: 'story', pr: info.imp, count: info.count});
        });
        if (todayIdx !== undefined) cand.set(todayIdx, {kind: 'today', pr: 9});
        const hi = hoveredKey ? indexOfKey.get(hoveredKey) : undefined;
        if (hi !== undefined) cand.set(hi, {kind: 'hover', pr: 11});
        const si = indexOfKey.get(selectedKey);
        if (si !== undefined) cand.set(si, {kind: 'selected', pr: 12});

        const placed = [];
        const logoX = 78 * scale, logoY = h * 0.31;
        cand.forEach(function (v, idx) { v.idx = idx; });
        Array.from(cand.values())
            .sort(function (a, b) { return b.pr - a.pr || b.idx - a.idx; })
            .forEach(function (L) {
                const t = thetaOf(L.idx);
                const p = pt(L.kind === 'selected' ? 1.07 : 1.06, t);
                const size = L.kind === 'selected' ? 15 : L.kind === 'hover' ? 13 : 10.5;
                ctx.font = (L.kind === 'selected' ? '700 ' : '500 ') +
                    (size * scale).toFixed(1) + 'px "JetBrains Mono", "Consolas", monospace';
                const txt = days[L.idx].dayPad;
                const half = ctx.measureText(txt).width / 2 + 2;
                const box = {x0: p[0] - half, x1: p[0] + half, y0: p[1] - size * 0.62, y1: p[1] + size * 0.62};
                if (p[0] - half < 1 || p[0] + half > w - 1 || box.y1 < 2 || box.y0 > h - 2) return;
                if (Math.abs(p[0] - cx) < logoX && p[1] < logoY) return;   // behind the logo
                const clash = placed.some(function (q) {
                    return box.x0 < q.x1 && box.x1 > q.x0 && box.y0 < q.y1 && box.y1 > q.y0;
                });
                if (clash && L.kind !== 'selected' && L.kind !== 'hover') return;
                placed.push(box);
                ctx.fillStyle = L.kind === 'selected' ? GOLD
                    : L.kind === 'hover' ? '#ffffff'
                        : L.kind === 'today' ? PINK : 'rgba(255,255,255,0.72)';
                ctx.fillText(txt, p[0], p[1]);
            });
    }

    let lastTs = 0, lastDraw = 0;
    function frame(ts) {
        const dt = lastTs ? Math.min(120, ts - lastTs) : 16;
        lastTs = ts;
        const quiet = !dragging && !hoveredKey && !overlayOpen && !document.hidden;
        if (driftOn && quiet) targetRot += dt * 0.00002;      // one turn in ~5 minutes
        const settling = Math.abs(targetRot - rot) > 0.00008;
        // while idle the slow orbit only needs ~22 repaints a second, never every frame
        if (needsDraw || settling || (driftOn && quiet && ts - lastDraw > 45)) {
            rot += (targetRot - rot) * Math.min(1, (dt / 16) * 0.075);
            needsDraw = false;
            lastDraw = ts;
            drawDial();
        }
        requestAnimationFrame(frame);
    }

    /* ---------------- pointer -> day ---------------- */
    function dayFromPointer(clientX, clientY) {
        const box = canvas.getBoundingClientRect();
        const nx = (clientX - box.left - cx) / rx;
        const ny = (clientY - box.top - cy) / ry;
        const rr = Math.hypot(nx, ny);
        if (rr < 0.34 || rr > 1.22) return null;
        let a = Math.atan2(ny, nx);
        a = ((a + Math.PI / 2 - rot) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        return days[Math.round((a / (Math.PI * 2)) * DAYS_IN_YEAR) % DAYS_IN_YEAR];
    }

    function showTip(day, clientX, clientY) {
        if (!tip) return;
        const info = storyIndex.get(day.i);
        tip.textContent = day.dayPad + ' ' + MONTH_RW[day.month] + ' · ' + day.week +
            (info ? (info.east ? ' · Inkuru y\'Afurika y\'Iburasirazuba' : ' · Inkuru y\'amateka') : ' · Nta nkuru');
        tip.style.left = clientX + 'px';
        tip.style.top = clientY + 'px';
        tip.style.opacity = '1';
    }

    /* The canvas itself stays transparent to the mouse; the header box is the
       click surface, so the proverb widget and the logo keep working. */
    const surface = (canvas.closest('.site-brand')) || canvas;
    const BLOCK = '.proverb-widget, .proverb-widget-wrap, .site-logo, .history-dial-hint, button, a, input, select, textarea';
    function blockedTarget(t) {
        return !!(t && t.closest && t.closest(BLOCK));
    }

    surface.addEventListener('pointerdown', function (ev) {
        if (blockedTarget(ev.target)) return;
        dragging = true; dragMoved = false;
        dragStartX = ev.clientX; dragStartRot = targetRot;
        driftOn = false;
        try { surface.setPointerCapture(ev.pointerId); } catch (e) {}
    });

    surface.addEventListener('pointermove', function (ev) {
        if (dragging) {
            const dx = ev.clientX - dragStartX;
            if (Math.abs(dx) > 5) dragMoved = true;
            targetRot = rot = dragStartRot + dx * 0.0042;
            if (tip) tip.style.opacity = '0';
            return;
        }
        if (blockedTarget(ev.target)) {
            if (hoveredKey !== null) { hoveredKey = null; needsDraw = true; }
            if (tip) tip.style.opacity = '0';
            return;
        }
        const hit = dayFromPointer(ev.clientX, ev.clientY);
        const key = hit ? hit.key : null;
        if (key !== hoveredKey) { hoveredKey = key; needsDraw = true; }
        surface.style.cursor = hit ? 'pointer' : 'grab';
        if (hit) showTip(hit, ev.clientX, ev.clientY);
        else if (tip) tip.style.opacity = '0';
    });

    function endDrag(ev) {
        if (dragging && !dragMoved) {
            const hit = dayFromPointer(ev.clientX, ev.clientY);
            if (hit) selectDay(hit.key);
        }
        dragging = false;
        try { surface.releasePointerCapture(ev.pointerId); } catch (e) {}
    }
    surface.addEventListener('pointerup', endDrag);
    surface.addEventListener('pointercancel', function () { dragging = false; });
    surface.addEventListener('pointerleave', function () {
        hoveredKey = null; needsDraw = true;
        if (tip) tip.style.opacity = '0';
    });

    if (tip) tip.addEventListener('pointerdown', function () { tip.style.opacity = '0'; });

    function focusDay(key) {
        const i = indexOfKey.get(key);
        if (i === undefined) return;
        const want = Math.PI - (i / DAYS_IN_YEAR) * Math.PI * 2;
        let diff = want - targetRot;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        targetRot += diff;
    }

    function selectDay(key, skipOpen) {
        selectedKey = key;
        needsDraw = true;
        focusDay(key);
        if (!skipOpen) openDayStory(key);
    }

    /* =====================================================================
       THE DAY STORY OVERLAY (same card design as the story flyers)
       ===================================================================== */
    let overlay = null, cardBox = null, askBox = null, otherBox = null, dateLabel = null;
    let currentList = [], currentEvent = null, lang = 'rw', saving = false, labelExact = true;

    function ensureOverlay() {
        if (overlay) return;
        overlay = document.createElement('div');
        overlay.id = 'historyDayOverlay';
        overlay.className = 'hist-overlay';
        overlay.style.display = 'none';
        overlay.innerHTML =
            '<div class="hist-modal" role="dialog" aria-modal="true" aria-labelledby="histCardTitle">' +
            '  <button type="button" class="hist-close" title="Gufunga" aria-label="Gufunga"><svg class=af-ico aria-hidden=true><use href=#af-close></use></svg></button>' +
            '  <div class="hist-rail">' +
            '    <span class="hist-kicker"><svg class=af-ico aria-hidden=true><use href=#af-dial></use></svg> INKURU Y\'AMATEKA KU ITARIKI</span>' +
            '    <span class="hist-date" id="histDateLabel"></span>' +
            '    <span class="hist-nav">' +
            '      <button type="button" id="histPrev" title="Umunsi ubanza">‹</button>' +
            '      <button type="button" id="histToday" title="Uyu munsi">Uyu munsi</button>' +
            '      <button type="button" id="histNext" title="Umunsi ukurikira">›</button>' +
            '    </span>' +
            '  </div>' +
            '  <div class="hist-card" id="histCard"></div>' +
            '  <div class="hist-others" id="histOthers"></div>' +
            '  <div class="hist-ask" id="histAsk"></div>' +
            '</div>';
        document.body.appendChild(overlay);

        cardBox = overlay.querySelector('#histCard');
        askBox = overlay.querySelector('#histAsk');
        otherBox = overlay.querySelector('#histOthers');
        dateLabel = overlay.querySelector('#histDateLabel');

        overlay.addEventListener('click', function (ev) {
            if (ev.target === overlay) closeOverlay();
        });
        overlay.querySelector('.hist-close').addEventListener('click', closeOverlay);
        overlay.querySelector('#histPrev').addEventListener('click', function () { stepDay(-1); });
        overlay.querySelector('#histNext').addEventListener('click', function () { stepDay(1); });
        overlay.querySelector('#histToday').addEventListener('click', function () { selectDay(TODAY_KEY); });
        cardBox.addEventListener('click', function (ev) {
            const btn = ev.target.closest('[data-hist-act]');
            if (!btn) return;
            if (btn.dataset.histAct === 'lang') {
                lang = lang === 'rw' ? 'en' : 'rw';
                paintCard(); paintDateLabel(); paintOthers();
            }
        });
        askBox.addEventListener('click', function (ev) {
            const btn = ev.target.closest('[data-ask]');
            if (!btn) return;
            const what = btn.dataset.ask;
            if (what === 'save') saveCurrentStory(btn);
            else if (what === 'login') { if (typeof showLoginModal === 'function') showLoginModal(); }
            else if (what === 'no') { askBox.classList.add('is-dismissed'); }
            else if (what === 'open') { closeOverlay(); if (typeof showTab === 'function') showTab('collection'); }
        });
        otherBox.addEventListener('click', function (ev) {
            const b = ev.target.closest('[data-other]');
            if (!b) return;
            currentEvent = currentList[Number(b.dataset.other)];
            paintCard(); paintAsk(); paintOthers();
        });
        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape' && overlay.style.display !== 'none') closeOverlay();
        });
    }

    /** 1235, or "3100 MBK" for dates before Christ */
    function fmtYear(y, forceLang) {
        if (y >= 0) return String(y);
        return (forceLang || lang) === 'rw' ? Math.abs(y) + ' mbere ya Kristu' : Math.abs(y) + ' BCE';
    }

    function shortYear(e, forceLang) {
        return e.y < 0 ? Math.abs(e.y) + ((forceLang || lang) === 'rw' ? ' MBK' : ' BCE') : String(e.y);
    }

    /**
     * Ancient and medieval stories only know a year, or even a century, so they
     * carry their own "when" wording and the ring day is just where they hang.
     */
    function prettyDate(e, forceLang) {
        const L = forceLang || lang;
        if (e.when) return L === 'rw' ? e.when : (e.whenEn || e.when);
        const mm = Number(e.d.slice(0, 2));
        const dd = Number(e.d.slice(3, 5));
        const idx = indexOfKey.get(e.d);
        // the weekday only means something once our calendar exists
        const week = (idx !== undefined && e.y >= 1583)
            ? (L === 'rw' ? WEEK_SHORT : WEEK_EN)[new Date(e.y, mm - 1, dd).getDay()] : '';
        if (L === 'rw') {
            return dd + ' ' + MONTH_RW[mm - 1] + ' ' + fmtYear(e.y, 'rw') + (week ? ' (' + week + ')' : '');
        }
        return MONTH_EN[mm - 1] + ' ' + dd + ', ' + fmtYear(e.y, 'en') + (week ? ' (' + week + ')' : '');
    }

    function paintDateLabel() {
        if (!dateLabel || !currentEvent) return;
        const note = currentEvent.when
            ? (lang === 'rw' ? ' · itariki yatoranijwe ku ruzinge' : ' · a day chosen for the ring')
            : '';
        const near = labelExact ? '' : (lang === 'rw' ? " · hafi y'iyi tariki" : ' · near this date');
        dateLabel.textContent = prettyDate(currentEvent) + note + near;
    }

    function artOf(e) {
        return ART[e.art] || 'assets/agaseke-logo.png';
    }

    function colorOf(e) {
        const s = e.d + e.y;
        let hsh = 0;
        for (let i = 0; i < s.length; i++) hsh = (hsh * 31 + s.charCodeAt(i)) % 997;
        return 'color-' + (1 + (hsh % 15));
    }

    function esc(t) {
        const div = document.createElement('div');
        div.textContent = t == null ? '' : String(t);
        return div.innerHTML;
    }

    function paintCard() {
        const e = currentEvent;
        if (!e) return;
        const styleClass = 'flyer-style-' + (typeof globalFlyerStyle === 'string' ? globalFlyerStyle : 'classic');
        const title = lang === 'rw' ? e.title : (e.titleEn || e.title);
        const body = lang === 'rw' ? e.rw : (e.en || e.rw);
        const badge = lang === 'rw' ? '<svg class=af-ico aria-hidden=true><use href=#af-africa></use></svg> Kinyarwanda' : '<svg class=af-ico aria-hidden=true><use href=#af-globe></use></svg> English';
        const region = e.east ? "Afurika y'Iburasirazuba · " + e.country : 'Afurika · ' + e.country;
        const screws = typeof FLYER_SCREWS_HTML === 'string' ? FLYER_SCREWS_HTML : '';

        cardBox.innerHTML =
            '<article class="flyer-card expanded ' + styleClass + ' ' + colorOf(e) + ' hist-flyer">' +
            screws +
            '  <div class="flyer-image">' +
            '    <img class="flyer-image-photo" src="' + artOf(e) + '" alt="' + esc(title) + '" loading="lazy">' +
            '    <div class="flyer-image-badge"><svg class=af-ico aria-hidden=true><use href=#af-africa></use></svg> ' + esc(region) + '</div>' +
            '  </div>' +
            '  <div class="flyer-content">' +
            '    <h3 class="flyer-title" id="histCardTitle">' + esc(title) +
            '      <span class="translation-badge">' + badge + '</span>' +
            '    </h3>' +
            '    <div class="flyer-metadata"><span><svg class=af-ico aria-hidden=true><use href=#af-calendar></use></svg> ' + esc(prettyDate(e)) + '</span>' +
            '      <span><svg class=af-ico aria-hidden=true><use href=#af-star></use></svg> ' + e.imp + '/5</span></div>' +
            '    <div class="flyer-description-full hist-body">' + esc(body) + '</div>' +
            '    <div class="hist-kw">' + (e.kw || []).map(function (k) {
                return '<span>' + esc(k) + '</span>';
            }).join('') + '</div>' +
            '    <div class="hist-tools">' +
            '      <button type="button" class="hist-lang" data-hist-act="lang">' +
            (lang === 'rw' ? '<svg class=af-ico aria-hidden=true><use href=#af-globe></use></svg> Soma mu Cyongereza' : '<svg class=af-ico aria-hidden=true><use href=#af-africa></use></svg> Soma mu Kinyarwanda') + '</button>' +
            '    </div>' +
            '  </div>' +
            '</article>';
    }

    function paintOthers() {
        if (currentList.length < 2) { otherBox.innerHTML = ''; otherBox.style.display = 'none'; return; }
        otherBox.style.display = 'flex';
        otherBox.innerHTML = '<span class="hist-others-label">Izindi nkuru z\'uyu munsi:</span>' +
            currentList.map(function (e, i) {
                return '<button type="button" data-other="' + i + '" class="' +
                    (e === currentEvent ? 'is-on' : '') + '">' + shortYear(e) + ' · ' +
                    esc(lang === 'rw' ? e.title : (e.titleEn || e.title)) + '</button>';
            }).join('');
    }

    function alreadySaved() {
        if (typeof flyersCollection === 'undefined' || !currentEvent) return false;
        const t = currentEvent.title.toLowerCase().trim();
        return flyersCollection.some(function (f) {
            return (f.title || '').toLowerCase().trim() === t;
        });
    }

    function paintAsk() {
        const registered = typeof AccountBar !== 'undefined' && AccountBar.isRegistered &&
            AccountBar.isRegistered();
        if (alreadySaved()) {
            askBox.className = 'hist-ask is-saved';
            askBox.innerHTML = '<span class="hist-ask-text"><svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Iyi nkuru isanzwe ibikwa mu nsanganya zawe.</span>' +
                '<button type="button" data-ask="open">Fungura urutonde</button>';
            return;
        }
        askBox.className = 'hist-ask';
        if (!registered) {
            askBox.innerHTML = '<span class="hist-ask-text"><svg class=af-ico aria-hidden=true><use href=#af-lock></use></svg> Kugira ngo ubashe kubika iyi nkuru hamwe n\'izindi nsanganya, ' +
                'injira kuri konte yawe.</span>' +
                '<button type="button" class="is-primary" data-ask="login">Injira / Kwiyandikisha</button>';
            return;
        }
        askBox.innerHTML = '<span class="hist-ask-text"><svg class=af-ico aria-hidden=true><use href=#af-save></use></svg> Ushaka ko iyi nkuru ibikwa hamwe n\'izindi nsanganya (story flyers)?</span>' +
            '<button type="button" class="is-primary" data-ask="save">Yego, nyibike</button>' +
            '<button type="button" data-ask="no">Oya, ntacyo</button>';
    }

    function openDayStory(key) {
        ensureOverlay();
        const picked = pickList(key);
        if (!picked.list.length) {
            if (typeof showToast === 'function') showToast('Nta nkuru y\'amateka iboneka ku itariki ' + key, 'warning');
            return;
        }
        currentList = picked.list;
        currentEvent = picked.list[0];
        lang = 'rw';
        labelExact = picked.exact;
        // keep the ring in step with the card, even when the overlay is opened
        // from outside a dial click, so ‹ › and "Uyu munsi" start from the right day
        if (indexOfKey.has(key)) { selectedKey = key; needsDraw = true; }
        paintDateLabel();
        paintCard(); paintOthers(); paintAsk();
        overlay.style.display = 'flex';
        requestAnimationFrame(function () { overlay.classList.add('is-open'); });
        overlay.querySelector('.hist-close').focus();
        overlayOpen = true;
    }

    function closeOverlay() {
        if (!overlay) return;
        overlay.classList.remove('is-open');
        overlay.style.display = 'none';
        overlayOpen = false;
    }

    function stepDay(delta) {
        const i = indexOfKey.get(selectedKey);
        if (i === undefined) return;
        const next = (i + delta + DAYS_IN_YEAR) % DAYS_IN_YEAR;
        selectDay(days[next].key);
    }

    /* ---------------- saving it with the other story flyers ---------------- */
    async function saveCurrentStory(btn) {
        const e = currentEvent;
        if (!e || saving) return;
        if (typeof AccountBar !== 'undefined' && !AccountBar.isRegistered()) {
            if (typeof showLoginModal === 'function') showLoginModal();
            return;
        }
        saving = true;
        btn.disabled = true;
        const was = btn.textContent;
        btn.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Irabika...';
        try {
            const user = typeof getCurrentUser === 'function' ? getCurrentUser() : {};
            const flyer = {
                id: 'flyer_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
                title: e.title,
                previewDescription: e.rw.substring(0, 118).trim() + '...',
                fullDescription: e.rw,
                image: artOf(e),
                date: prettyDate(e, 'rw'),
                likes: 0, comments: [], knew: 0, didntKnow: 0,
                keywords: e.kw || [],
                continent: 'africa',
                category: 'continental',
                region: e.region || e.country,
                language: 'Kinyarwanda', translated: true,
                userId: user.id,
                userName: user.name || user.email || 'Uwihitira',
                userType: user.role || 'registered',
                createdAt: new Date().toISOString(),
                colorClass: colorOf(e),
                style: typeof globalFlyerStyle === 'string' ? globalFlyerStyle : 'classic'
            };
            if (typeof isDuplicateFlyer === 'function' &&
                isDuplicateFlyer(flyer.title, flyer.fullDescription)) {
                if (typeof showToast === 'function') showToast('⚠️ Iyi nkuru isanzwe muri za nsanganya!', 'warning');
                paintAsk();
                return;
            }
            flyersCollection.unshift(flyer);
            const ok = typeof saveFlyerToCloud === 'function'
                ? await saveFlyerToCloud(flyer) : true;
            if (typeof updateCollectionCount === 'function') updateCollectionCount();
            if (typeof displayFlyers === 'function') displayFlyers();
            if (typeof showToast === 'function') {
                showToast(ok ? '✅ Inkuru y\'amateka yabitswe hamwe n\'izindi nsanganya.'
                    : '⚠️ Yabitswe hano kuri mudasobwa yawe gusa — seriveri ntiyabyakiriye.',
                    ok ? 'success' : 'warning', 6000);
            }
            closeOverlay();
            if (typeof showTab === 'function') showTab('collection');
        } catch (err) {
            console.error('history save failed:', err);
            if (typeof showToast === 'function') showToast('⚠️ Kubika byanze: ' + err.message, 'error', 6000);
            btn.disabled = false;
            btn.textContent = was;
        } finally {
            saving = false;
        }
    }

    /* ---------------- boot ---------------- */
    layout();
    window.addEventListener('resize', layout);
    if (window.ResizeObserver) new ResizeObserver(layout).observe(canvas);
    focusDay(TODAY_KEY);
    rot = targetRot;
    drawDial();
    requestAnimationFrame(frame);

    // "Kanda ku itariki" hint under the dial, and a way in for keyboards
    const hint = document.getElementById('historyDialHint');
    if (hint) {
        hint.addEventListener('click', function () { selectDay(TODAY_KEY); });
        hint.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); selectDay(TODAY_KEY); }
        });
    }

    window.HistoryCalendar = {
        open: openDayStory,
        select: selectDay,
        close: closeOverlay,
        librarySize: function () { return LIB.length; },
        storyDates: function () { return byDay.size; },
        /** client coordinates of a day on the ring (also used by the probes) */
        pointOf: function (key) {
            const i = indexOfKey.get(key);
            if (i === undefined) return null;
            const box = canvas.getBoundingClientRect();
            const p = pt(0.90, thetaOf(i));
            return { x: Math.round(box.left + p[0]), y: Math.round(box.top + p[1]) };
        },
        /** the day a click at these client coordinates would select */
        dayAt: function (x, y) {
            const d = dayFromPointer(x, y);
            return d ? d.key : null;
        }
    };
})();
