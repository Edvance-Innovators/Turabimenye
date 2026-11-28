// ==================== MANAGER STATE ====================
let currentManager = null;
let users = [];
let allFlyers = [];
let messages = [];
let settings = {};
let globalFlyerStyle = localStorage.getItem('wrzkk_global_style') || 'classic';

// ==================== SUPABASE REALTIME CONFIG ====================
const SUPABASE_URL = 'https://yfqmkbzvsxikopbysrep.supabase.co';   // ← FILL IN
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlmcW1rYnp2c3hpa29wYnlzcmVwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNjg1ODMsImV4cCI6MjEwNTY0NDU4M30.2egjfNM0UpGjcn5kOFAWBIigTK85bW3icb_thoh0J5Y';                     // ← FILL IN
let realtimeChannel = null;

// ==================== FLYER CLOUD SYNC ====================
// Off the deployed origin there are no Vercel functions to answer /api/*, which made a
// perfectly healthy collection look empty in local preview. Same rule as script.js: use
// the live backend when the page is not being served by it.
const LIVE_API_ORIGIN = 'https://turabimenye.vercel.app';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0', ''];
const API_ORIGIN = (!/^https?:$/.test(location.protocol) || LOCAL_HOSTS.includes(location.hostname))
    ? LIVE_API_ORIGIN : '';
const FLYERS_API = API_ORIGIN + '/api/flyers';

// ==================== SAVE SAFETY HELPERS ====================
// Every network call involved in saving is time-boxed, so a stalled request
// can never leave the Save button hanging forever.
const CLOUD_TIMEOUT_MS = 15000;
const STORAGE_TIMEOUT_MS = 20000;
// A full collection read is multi-megabyte (rows still carry base64 pictures),
// so it gets its own longer budget instead of the 15s write timeout.
const FLYERS_READ_TIMEOUT_MS = 45000;

function fetchWithTimeout(url, options = {}, ms = CLOUD_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return fetch(url, { ...options, signal: controller.signal })
        .finally(() => clearTimeout(timer));
}

function withAsyncTimeout(promise, ms, label = 'Request') {
    let timer;
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        })
    ]).finally(() => clearTimeout(timer));
}

function setBtnBusy(btn, busy, label, busyText) {
    if (!btn) return;
    if (busy) {
        if (label) btn.dataset.saveLabel = label.innerHTML;
        btn.disabled = true;
        label.innerHTML = busyText;
    } else {
        btn.disabled = false;
        if (label && btn.dataset.saveLabel) label.innerHTML = btn.dataset.saveLabel;
    }
}

// The full cloud cache easily exceeds the browser's ~5MB localStorage quota once
// flyers carry base64 pictures. A raw setItem then throws QuotaExceededError,
// which used to abort loadData() before checkManagerAuth() ever ran — the
// dashboard stayed hidden and the pill kept saying "Iringanisha riri gukora".
function safeSetItem(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (err) {
        console.warn(`⚠️ localStorage[${key}] not saved:`, err.name, err.message);
        return false;
    }
}

// the casual ✅/⚠️ that lead the messages are drawn as vector icons inside the toast
const TOAST_GLYPHS = [
    { raw: '✅', icon: 'check' }, { raw: '❌', icon: 'close' }, { raw: '⚠️', icon: 'warn' },
    { raw: '⚠', icon: 'warn' }, { raw: 'ℹ️', icon: 'info' }, { raw: 'ℹ', icon: 'info' },
    { raw: '🔄', icon: 'refresh' }, { raw: '💾', icon: 'save' }, { raw: '📄', icon: 'file' },
    { raw: '📌', icon: 'pin' }, { raw: '🔔', icon: 'bell' }, { raw: '🧹', icon: 'trash' },
    { raw: '🔐', icon: 'lock' }, { raw: '📧', icon: 'mail' }, { raw: '👤', icon: 'user' },
    { raw: '🗑️', icon: 'trash' }, { raw: '💬', icon: 'drum' }, { raw: '📅', icon: 'calendar' },
    { raw: '🌍', icon: 'africa' }, { raw: '📷', icon: 'image' }, { raw: '🎨', icon: 'palette' },
    { raw: '❤️', icon: 'heart' }, { raw: '🕶️', icon: 'mask' }, { raw: '👑', icon: 'crown' },
    { raw: '✨', icon: 'sparkle' }, { raw: '🌟', icon: 'star' }, { raw: '📘', icon: 'book' },
    { raw: '🚀', icon: 'rocket' }, { raw: '❓', icon: 'help' }, { raw: '☁️', icon: 'cloud' }
];

// text nodes only, so a message built from err.message can never inject markup
function fillToast(toast, message) {
    const text = String(message);
    const hit = window.AF ? TOAST_GLYPHS.find(g => text.startsWith(g.raw)) : null;
    if (!hit) { toast.appendChild(document.createTextNode(text)); return; }
    const holder = document.createElement('span');
    holder.innerHTML = AF.icon(hit.icon);
    toast.appendChild(holder.firstChild);
    toast.appendChild(document.createTextNode(text.slice(hit.raw.length).trim()));
}

function showToast(message, type = 'success', ms = 4000) {
    let wrap = document.getElementById('wrzkkToasts');
    if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'wrzkkToasts';
        wrap.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:4000;display:flex;flex-direction:column;gap:8px;align-items:flex-end;';
        document.body.appendChild(wrap);
    }
    const toast = document.createElement('div');
    toast.className = 'toast toast-' + type;
    toast.style.cssText = `padding:11px 18px;border-radius:999px;font-size:0.9rem;max-width:340px;opacity:0;transition:opacity .25s;display:flex;align-items:center;gap:9px;font-weight:600;`;
    fillToast(toast, message);
    wrap.appendChild(toast);
    requestAnimationFrame(() => { toast.style.opacity = '1'; });
    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => toast.remove(), 300);
    }, ms);
}

// Supabase Storage client (lazy) — used to offload base64 pictures so PUT
// payloads stay small and fast instead of hanging on megabytes of base64.
let managerStorageClient = null;
function getManagerStorageClient() {
    if (managerStorageClient) return managerStorageClient;
    if (typeof supabase !== 'undefined' && supabase && supabase.createClient) {
        managerStorageClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
    return managerStorageClient;
}

async function managerHostImageIfData(dataUrl, flyerId) {
    if (!managerIsDataImageUrl(dataUrl)) return dataUrl;
    const client = getManagerStorageClient();
    if (!client) return dataUrl;   // SDK unavailable — keep data URL rather than failing
    try {
        const res = await fetch(dataUrl);
        const blob = await res.blob();
        const filename = `flyer-${flyerId}-${Date.now()}.jpg`;
        const upload = await withAsyncTimeout(
            client.storage
                .from('flyer-images')
                .upload(filename, blob, { contentType: 'image/jpeg', upsert: true }),
            STORAGE_TIMEOUT_MS,
            'Storage upload'
        );
        if (upload.error) throw upload.error;
        const { data: pub } = client.storage.from('flyer-images').getPublicUrl(filename);
        return pub.publicUrl;
    } catch (err) {
        console.warn('⚠️ Manager image hosting failed:', err.message);
        return dataUrl;   // fall back to the data URL
    }
}

function flyerToRow(flyer) {
    return {
        user_id: flyer.userId || 'system',
        title: flyer.title || '',
        preview_description: flyer.previewDescription || '',
        full_description: flyer.fullDescription || '',
        image: flyer.image || '',
        date: flyer.date || '',
        likes: Number(flyer.likes || 0),
        comments: flyer.comments || [],
        knew: Number(flyer.knew || 0),
        didnt_know: Number(flyer.didntKnow || 0),
        keywords: flyer.keywords || [],
        continent: flyer.continent || 'worldwide',
        category: flyer.category || 'worldwide',
        region: flyer.region || '',
        style: flyer.style || globalFlyerStyle
    };
}

function rowToFlyer(row) {
    return {
        id: row.id,
        userId: row.user_id,
        title: row.title,
        previewDescription: row.preview_description,
        fullDescription: row.full_description,
        image: row.image,
        date: row.date,
        likes: row.likes || 0,
        comments: row.comments || [],
        knew: row.knew || 0,
        didntKnow: row.didnt_know || 0,
        keywords: row.keywords || [],
        continent: row.continent || 'worldwide',
        category: row.category || 'worldwide',
        region: row.region || '',
        style: row.style || globalFlyerStyle,
        createdAt: row.created_at
    };
}

async function loadFlyersFromCloud() {
    // Two attempts: a single stalled read used to abort into the empty local copy,
    // which is what made the dashboard look like it was syncing forever.
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const res = await fetchWithTimeout(FLYERS_API, { cache: 'no-store' }, FLYERS_READ_TIMEOUT_MS);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const rows = await res.json();
            console.log(`☁️ Manager: loaded ${rows.length} flyers from cloud`);
            return rows.map(rowToFlyer);
        } catch (err) {
            console.warn(`⚠️ Manager cloud load attempt ${attempt} failed:`, err.message);
            if (attempt === 2) return null;
            await new Promise(r => setTimeout(r, 800));
        }
    }
    return null;
}

async function saveFlyerToCloud(flyer) {
    try {
        const res = await fetchWithTimeout(FLYERS_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(flyerToRow(flyer))
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
        let saved;
        try { saved = JSON.parse(text); } catch { throw new Error('Invalid JSON'); }
        console.log('☁️ Manager: flyer saved', saved.title || flyer.title);
        if (saved.id && saved.id !== flyer.id) flyer.id = saved.id;
        return saved;
    } catch (err) {
        console.warn('⚠️ Manager cloud save failed:', err.message);
        return null;
    }
}

async function updateFlyerInCloud(flyer) {
    const send = async (row) => {
        const res = await fetchWithTimeout(FLYERS_API, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: flyer.id, ...row })
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
        let updated;
        try { updated = JSON.parse(text); } catch { throw new Error('Invalid JSON'); }
        return updated;
    };
    try {
        const row = flyerToRow(flyer);
        let updated;
        try {
            updated = await send(row);
        } catch (err) {
            // If the DB has no `style` column yet, retry without it instead of failing
            if (/column.*style|does not exist/i.test(err.message)) {
                const { style, ...safeRow } = row;
                updated = await send(safeRow);
            } else {
                throw err;
            }
        }
        console.log('☁️ Manager: flyer updated', updated.title || flyer.title);
        return updated;
    } catch (err) {
        // Includes abort/timeout — returns null so callers resolve instead of hanging
        console.warn('⚠️ Manager cloud update failed:', err.message);
        return null;
    }
}

async function deleteFlyerFromCloud(id) {
    try {
        const res = await fetchWithTimeout(`${FLYERS_API}?id=${encodeURIComponent(id)}`, {
            method: 'DELETE'
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        console.log('☁️ Manager: flyer deleted', id);
        return true;
    } catch (err) {
        console.warn('⚠️ Manager cloud delete failed:', err.message);
        return false;
    }
}

// ==================== MANAGER CLOUD (SUPABASE) ====================
const MANAGERS_API = API_ORIGIN + '/api/managers';
const SUPER_ADMIN_EMAIL = 'innovatorsedvance@gmail.com';

let managerList = [];

function normalizeEmail(e) {
    return String(e || '').toLowerCase().trim();
}

function isEmailAllowedAsManager(email) {
    const target = normalizeEmail(email);
    if (!target) return false;
    return managerList.some(m => normalizeEmail(m.email) === target && m.is_active !== false);
}

function isSuperAdminEmail(email) {
    return normalizeEmail(email) === SUPER_ADMIN_EMAIL;
}

async function fetchManagersFromCloud() {
    try {
        const res = await fetch(MANAGERS_API);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = await res.json();
        managerList = Array.isArray(rows) ? rows : [];
        console.log(`☁️ Loaded ${managerList.length} managers from cloud`);
        return managerList;
    } catch (err) {
        console.warn('⚠️ Manager cloud load failed, using local fallback:', err.message);
        managerList = [{
            id: 'local_super',
            email: SUPER_ADMIN_EMAIL,
            name: 'Super Administrator',
            role: 'super_admin',
            is_active: true
        }];
        return managerList;
    }
}

async function addManagerToCloud(email, name, password, role = 'manager') {
    const body = {
        email: normalizeEmail(email),
        name: name || email.split('@')[0],
        password,
        role,
        is_active: true
    };
    const res = await fetch(MANAGERS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    const text = await res.text();
    if (!res.ok) {
        let msg = text;
        try { msg = JSON.parse(text).error || text; } catch {}
        throw new Error(msg);
    }
    let saved;
    try { saved = JSON.parse(text); } catch { throw new Error('Invalid JSON from cloud'); }
    await fetchManagersFromCloud();
    return saved;
}

async function removeManagerFromCloud(email) {
    const target = normalizeEmail(email);
    if (isSuperAdminEmail(target)) throw new Error('Cannot remove super admin');
    const res = await fetch(`${MANAGERS_API}?email=${encodeURIComponent(target)}`, {
        method: 'DELETE'
    });
    const text = await res.text();
    if (!res.ok) {
        let msg = text;
        try { msg = JSON.parse(text).error || text; } catch {}
        throw new Error(msg);
    }
    await fetchManagersFromCloud();
    return true;
}

async function updateManagerInCloud(id, updates) {
    const res = await fetch(MANAGERS_API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...updates })
    });
    const text = await res.text();
    if (!res.ok) {
        let msg = text;
        try { msg = JSON.parse(text).error || text; } catch {}
        throw new Error(msg);
    }
    let saved;
    try { saved = JSON.parse(text); } catch { throw new Error('Invalid JSON from cloud'); }
    await fetchManagersFromCloud();
    return saved;
}

// The API compares the password, so it never travels back to the browser.
// Resolves to { manager } | { inactive } | { error: '<code>' }.
async function verifyManagerCredentials(email, password) {
    const target = normalizeEmail(email);
    try {
        const res = await fetch(MANAGERS_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'verify', email: target, password })
        });
        const payload = await res.json().catch(() => ({}));
        if (payload.inactive) return { inactive: true };
        if (res.ok && payload.ok && payload.manager) return { manager: payload.manager };
        return { error: payload.error || (res.status >= 500 ? 'server_error' : 'verification_failed') };
    } catch (err) {
        console.warn('verifyManagerCredentials error:', err.message);
        return { error: 'network_error' };
    }
}

// ==================== SUPABASE REALTIME ====================
function startFlyerRealtime() {
    if (realtimeChannel) return;   // already started
    if (typeof supabase === 'undefined') {
        console.warn('Supabase SDK not loaded — realtime disabled');
        return;
    }
    try {
        const client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        realtimeChannel = client
            .channel('manager-flyers-changes')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'flyers' },
                (payload) => {
                    console.log('🔔 Manager realtime:', payload.eventType,
                        payload.new?.title || payload.old?.id);
                    handleManagerRealtime(payload);
                }
            )
            .subscribe((status) => {
                console.log('Manager realtime status:', status);
            });
    } catch (err) {
        console.warn('Realtime setup failed:', err.message);
    }
}

function handleManagerRealtime(payload) {
    const { eventType, new: newRow, old: oldRow } = payload;

    if (eventType === 'INSERT' && newRow) {
        const exists = allFlyers.some(f => String(f.id) === String(newRow.id));
        if (!exists) {
            allFlyers.unshift(rowToFlyer(newRow));
            console.log('🆕 Manager: flyer added', newRow.title);
        }
    } else if (eventType === 'UPDATE' && newRow) {
        const idx = allFlyers.findIndex(f => String(f.id) === String(newRow.id));
        if (idx !== -1) {
            allFlyers[idx] = { ...allFlyers[idx], ...rowToFlyer(newRow) };
            console.log('✏️ Manager: flyer updated', newRow.title);
        } else {
            allFlyers.push(rowToFlyer(newRow));
        }
    } else if (eventType === 'DELETE' && oldRow) {
        allFlyers = allFlyers.filter(f => String(f.id) !== String(oldRow.id));
        console.log('🗑️ Manager: flyer deleted', oldRow.id);
    }

    updateStats();
    loadFlyersGrid();
    try {
        safeSetItem('wrzkk_all_flyers', JSON.stringify(allFlyers));
    } catch {}
}

// ==================== IMAGE HELPERS (manager) ====================
const MANAGER_FLYER_IMAGE = { width: 800, height: 450, maxFileMB: 5, quality: 0.82 };

function managerIsDataImageUrl(url) {
    return typeof url === 'string' && url.startsWith('data:image/');
}

function managerOptimizeRemoteFlyerUrl(url) {
    if (typeof url !== 'string') return url;
    if (url.includes('images.unsplash.com') && !url.includes('w=')) {
        const sep = url.includes('?') ? '&' : '?';
        return `${url}${sep}w=${MANAGER_FLYER_IMAGE.width}&h=${MANAGER_FLYER_IMAGE.height}&fit=crop`;
    }
    return url;
}

function managerParseUrl(raw) {
    const trimmed = (raw || '').trim();
    if (!trimmed) return null;
    try {
        const u = new URL(trimmed);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
        return u.href;
    } catch { return null; }
}

function managerResizeImageForFlyer(file) {
    return new Promise((resolve, reject) => {
        if (!file?.type?.startsWith('image/')) return reject(new Error('invalid'));
        if (file.size > MANAGER_FLYER_IMAGE.maxFileMB * 1024 * 1024) return reject(new Error('large'));

        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const tw = MANAGER_FLYER_IMAGE.width;
                const th = MANAGER_FLYER_IMAGE.height;
                const canvas = document.createElement('canvas');
                canvas.width = tw;
                canvas.height = th;
                const ctx = canvas.getContext('2d');
                const dstAspect = tw / th;
                const srcAspect = img.width / img.height;
                let sx, sy, sw, sh;

                if (srcAspect > dstAspect) {
                    sh = img.height;
                    sw = sh * dstAspect;
                    sx = (img.width - sw) / 2;
                    sy = 0;
                } else {
                    sw = img.width;
                    sh = sw / dstAspect;
                    sx = 0;
                    sy = (img.height - sh) / 2;
                }

                ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);
                resolve(canvas.toDataURL('image/jpeg', MANAGER_FLYER_IMAGE.quality));
            };
            img.onerror = () => reject(new Error('load'));
            img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error('read'));
        reader.readAsDataURL(file);
    });
}

function managerUpdateFlyerImagePreview(src) {
    const img = document.getElementById('managerFlyerImagePreviewImg');
    const preview = document.getElementById('managerFlyerImagePreview');
    if (!img || !preview) return;
    if (src) {
        img.src = src;
        preview.classList.add('has-image');
    } else {
        img.removeAttribute('src');
        preview.classList.remove('has-image');
    }
}

async function managerHandleFlyerImageFileChange() {
    const fileInput = document.getElementById('editFlyerImageFile');
    const urlInput = document.getElementById('editFlyerImage');
    const file = fileInput?.files?.[0];
    if (!file) return;

    try {
        const dataUrl = await managerResizeImageForFlyer(file);
        if (urlInput) urlInput.value = dataUrl;
        managerUpdateFlyerImagePreview(dataUrl);
        alert('✅ Ifoto yahinduwe!');
    } catch (err) {
        if (err.message === 'large') alert('⚠️ Ifoto irarenze 5MB. Hitamo indi.');
        else alert('⚠️ Dosiye si ifoto.');
    } finally {
        fileInput.value = '';
    }
}

async function managerApplyFlyerImageUrl() {
    const urlInput = document.getElementById('editFlyerImage');
    const parsed = managerParseUrl(urlInput?.value);
    if (!parsed) return alert('⚠️ Shyiramo link yemewe (http:// cyangwa https://).');
    const optimized = managerOptimizeRemoteFlyerUrl(parsed);
    managerUpdateFlyerImagePreview(optimized);
    urlInput.value = optimized;
}

function managerClearFlyerImage() {
    const urlInput = document.getElementById('editFlyerImage');
    if (urlInput) urlInput.value = '';
    managerUpdateFlyerImagePreview('');
}

// ==================== DATA LOAD ====================
async function loadData() {
    users = JSON.parse(localStorage.getItem('wrzkk_users')) || [];
    messages = JSON.parse(localStorage.getItem('wrzkk_messages')) || [];
    settings = JSON.parse(localStorage.getItem('wrzkk_settings')) || { autoApprove: true, notifyOnReport: false };
    globalFlyerStyle = localStorage.getItem('wrzkk_global_style') || 'classic';

    const cloudFlyers = await loadFlyersFromCloud();
    if (cloudFlyers === null) {
        console.warn('⚠️ Cloud fetch failed — showing the local copy instead');
        allFlyers = JSON.parse(localStorage.getItem('wrzkk_all_flyers')) || [];
    } else {
        allFlyers = cloudFlyers;
        safeSetItem('wrzkk_all_flyers', JSON.stringify(allFlyers));
    }

    await fetchManagersFromCloud();

    console.log('📊 Manager Data Loaded:', {
        users: users.length,
        flyers: allFlyers.length,
        managers: managerList.length
    });
}

// ==================== MANAGER EMAIL MANAGEMENT ====================
function renderManagerEmailsList() {
    const tbody = document.getElementById('managerEmailsTableBody');
    if (!tbody) return;

    if (!managerList.length) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#999;padding:20px;">
            Nta managers babonetse. Reba ko /api/managers isubiza neza.
        </td></tr>`;
        return;
    }

    tbody.innerHTML = managerList.map((m, idx) => {
        const isSuper = m.role === 'super_admin' || isSuperAdminEmail(m.email);
        const status = m.last_active
            ? '<svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> ' + new Date(m.last_active).toLocaleString()
            : '<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Ntabwo yinjiye';
        const active = m.is_active !== false;
        return `<tr>
            <td>${idx + 1}</td>
            <td>${m.email} ${isSuper ? '<svg class=af-ico aria-hidden=true><use href=#af-crown></use></svg>' : ''}</td>
            <td>${isSuper ? '<strong>Super Admin</strong>' : 'Manager'}</td>
            <td style="font-size:0.85rem;color:#666;">
                ${status}<br>
                <span style="color:${active ? '#2ecc71' : '#e74c3c'};">
                    ${active ? '● Irakora' : '● Yahagaritswe'}
                </span>
            </td>
            <td>
                ${isSuper
                    ? '<span style="color:#999;font-size:0.85rem;">Ntushobora kuyikuraho</span>'
                    : `
                        <button class="action-btn" style="background:#f39c12;" onclick="toggleManagerActive('${m.id}', ${!active})">
                            ${active ? '<svg class=af-ico aria-hidden=true><use href=#af-lock></use></svg>' : '<svg class=af-ico aria-hidden=true><use href=#af-unlock></use></svg>'} ${active ? 'Hagarika' : 'Ongera ukoreshe'}
                        </button>
                        <button class="action-btn delete" onclick="removeManagerEmail('${m.email}')">
                            <svg class=af-ico aria-hidden=true><use href=#af-trash></use></svg> Kuraho
                        </button>`
                }
            </td>
        </tr>`;
    }).join('');
}

async function addManagerEmailFromInput() {
    const input = document.getElementById('newManagerEmail');
    const email = normalizeEmail(input?.value);
    if (!email) return alert('Andika imeyili');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return alert('Imeyili itemewe');
    if (isEmailAllowedAsManager(email)) return alert('Iyi imeyili isanzwe iri mu bafite uburenganzira');

    const tempPassword = prompt('Shyiramo ijambo ry\'ibanga ry\'agateganyo kuri uyu manager:', 'manager123');
    if (tempPassword === null) return;
    if (!tempPassword || tempPassword.length < 4) return alert('Ijambo ry\'ibanga rigomba kugira nibura inyuguti 4');

    try {
        await addManagerToCloud(email, email.split('@')[0], tempPassword, 'manager');
        if (input) input.value = '';
        renderManagerEmailsList();
        alert(`✅ ${email} yongewe ku bafite uburenganzira bwa manager.\n\nIjambo ry'ibanga ry'agateganyo: ${tempPassword}\n\nBwira uyu muntu kurihindura nyuma yo kwinjira.`);
    } catch (err) {
        alert(`⚠️ Ntibyakunze: ${err.message}`);
    }
}

async function removeManagerEmail(email) {
    const target = normalizeEmail(email);
    if (isSuperAdminEmail(target)) return alert('Ntushobora gukuraho super admin');
    if (!confirm(`Kuraho ${target} mu bafite uburenganzira?`)) return;
    try {
        await removeManagerFromCloud(target);
        renderManagerEmailsList();
        alert(`✅ ${target} yakuweho`);
    } catch (err) {
        alert(`⚠️ Ntibyakunze: ${err.message}`);
    }
}

async function toggleManagerActive(id, makeActive) {
    try {
        await updateManagerInCloud(id, { is_active: makeActive });
        renderManagerEmailsList();
        alert(makeActive ? '✅ Konti yongeye gukora' : '✅ Konti yahagaritswe');
    } catch (err) {
        alert(`⚠️ Ntibyakunze: ${err.message}`);
    }
}

// ==================== STYLE MANAGEMENT ====================
function setGlobalFlyerStyle(style) {
    globalFlyerStyle = style;
    localStorage.setItem('wrzkk_global_style', style);

    document.querySelectorAll('.style-option').forEach(opt => opt.classList.remove('active'));
    document.querySelector(`.style-option[data-style="${style}"]`)?.classList.add('active');

    const styleNames = { classic: 'Classic', modern: 'Modern', elegant: 'Elegant' };
    const styleIcons = { classic: 'book', modern: 'sparkle', elegant: 'star' };
    const display = document.getElementById('currentStyleDisplay');
    if (display) display.innerHTML = AF.icon(styleIcons[style] || 'book') + ' ' + (styleNames[style] || 'Classic');

    alert(`✅ Imisusire yahinduwe! Uru rugero: ${styleNames[style] || 'Classic'}`);
}

let applyStyleBusy = false;
async function applyStyleToAllFlyers() {
    if (applyStyleBusy) return;   // prevent stacking runs
    if (allFlyers.length === 0) {
        alert('Nta tuzingo two guhindura imisusire!');
        return;
    }
    if (!confirm(`Shyira imisusire kuri flyer ${allFlyers.length}? Ibi bishobora gufata igihe gito.`)) return;

    applyStyleBusy = true;
    const btn = document.getElementById('applyStyleBtn');
    if (btn) {
        btn.dataset.prevHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = `<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Birakora (0/${allFlyers.length}) ...`;
    }

    try {
        allFlyers.forEach(flyer => { flyer.style = globalFlyerStyle; });

        // Batched with a per-request timeout — previously one stalled PUT could
        // hang the entire loop with no feedback and a blocked UI.
        let success = 0;
        const BATCH = 5;
        for (let i = 0; i < allFlyers.length; i += BATCH) {
            const batch = allFlyers.slice(i, i + BATCH);
            const results = await Promise.allSettled(batch.map(f => updateFlyerInCloud(f)));
            success += results.filter(r => r.status === 'fulfilled' && r.value).length;
            if (btn) btn.innerHTML = `<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Birakora (${Math.min(i + BATCH, allFlyers.length)}/${allFlyers.length}) ...`;
        }

        safeSetItem('wrzkk_all_flyers', JSON.stringify(allFlyers));
        safeSetItem('wrzkk_flyers', JSON.stringify(allFlyers));
        localStorage.setItem('wrzkk_global_style', globalFlyerStyle);

        loadFlyersGrid();
        updateStats();

        const styleNames = { classic: 'Classic', modern: 'Modern', elegant: 'Elegant' };
        showToast(`✅ Imisusire ${styleNames[globalFlyerStyle]} yashyizwe kuri utuzingo ${success}/${allFlyers.length}!`,
            success === allFlyers.length ? 'success' : 'warning', 6000);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = btn.dataset.prevHtml || btn.innerHTML;
        }
        applyStyleBusy = false;
    }
}

// ==================== DATA SYNC ====================
async function refreshAllData() {
    console.log('🔄 Refreshing all data from cloud...');

    const statusEl = document.getElementById('syncStatus');
    if (statusEl) statusEl.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Iringanisha riri gukora...';

    users = JSON.parse(localStorage.getItem('wrzkk_users')) || [];
    messages = JSON.parse(localStorage.getItem('wrzkk_messages')) || [];

    const cloudFlyers = await loadFlyersFromCloud();
    let cloudOk = true;
    if (cloudFlyers !== null) {
        allFlyers = cloudFlyers;
        safeSetItem('wrzkk_all_flyers', JSON.stringify(allFlyers));
    } else {
        cloudOk = false;
        showToast('⚠️ Ntibyakunze gukurura ikuru muri cloud — garagaza kopi yo hafi.', 'warning', 6000);
    }

    try {
        updateStats();
        loadUsersTable();
        loadFlyersGrid();
        loadMessages();
        renderManagerEmailsList();
    } catch (err) {
        console.error('Render after sync failed:', err);
    }

    if (statusEl) {
        // Three different states, so "backend unreachable", "table empty" and
        // "RLS blocking the read" no longer all look like a stuck spinner.
        statusEl.innerHTML = !cloudOk
            ? `<svg class=af-ico aria-hidden=true><use href=#af-warn></use></svg> Cloud ntiyasubije — kopi yo hafi: ${allFlyers.length} Utuzingo.`
            : (allFlyers.length
                ? `<svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Byavuguruwe! ${allFlyers.length} Utuzingo.`
                : '<svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Byavuguruwe! <svg class=af-ico aria-hidden=true><use href=#af-warn></use></svg> Cloud yagaragaje 0 — genzura RLS/env.');
        setTimeout(() => { statusEl.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Iringanisha rirakora'; }, 5000);
    }
}

function syncFlyersWithUsers() {
    const flyerCounts = {};
    allFlyers.forEach(flyer => { flyerCounts[flyer.userId] = (flyerCounts[flyer.userId] || 0) + 1; });
    users.forEach(user => { user.flyerCount = flyerCounts[user.id] || 0; });
    localStorage.setItem('wrzkk_users', JSON.stringify(users));

    loadUsersTable();
    loadFlyersGrid();

    const statusEl = document.getElementById('syncStatus');
    if (statusEl) {
        statusEl.innerHTML = `<svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Iringanisha ryakozwe! Utuzingo ${allFlyers.length}`;
        setTimeout(() => { statusEl.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Iringanisha rirakora'; }, 3000);
    }
}

// ==================== MANAGER LOGIN ====================
async function managerLogin() {
    const email = normalizeEmail(document.getElementById('managerEmail').value);
    const password = document.getElementById('managerPassword').value;

    if (!email || !password) {
        alert('Andika imeyili n\'ijambo ry\'ibanga');
        return;
    }

    // Read the allow-list fresh so a row restored in Supabase works without a reload
    await fetchManagersFromCloud();

    if (!managerList.length) {
        alert(`❌ Nta manager n'umwe ubonetse muri database.

Imeyili ntishobora kugenzurwa: table "managers" irimo ubusa cyangwa policy za RLS zibuza gusoma.

Muri Supabase: ongeramo umurongo wa manager (email, password, role, is_active = true),
cyangwa wemezeho policy ya "select" ku role "anon".`);
        return;
    }

    if (!isEmailAllowedAsManager(email) && !isSuperAdminEmail(email)) {
        alert(`❌ Imeyili ${email} ntiyemewe nka manager.

Ntiiri muri managers ${managerList.length} babonetse muri database.
Ubuyobozi bukuru: ${SUPER_ADMIN_EMAIL}`);
        return;
    }

    const result = await verifyManagerCredentials(email, password);

    if (result.inactive) {
        alert('❌ Konti yawe yahagaritswe n\'umuyobozi mukuru');
        return;
    }

    if (!result.manager) {
        const reasons = {
            no_managers_in_database: `❌ Nta manager ubonetse muri database (table irimo ubusa cyangwa RLS ikabuza gusoma).`,
            email_not_registered: `❌ Nta murongo wa manager ubonetse kuri ${email} muri database.

Ongeza uyu manager muri table "managers" (email, password, role, is_active = true).`,
            wrong_password: '❌ Ijambo ry\'ibanga si ryo.',
            server_error: '❌ Ikosa kuri server ya /api/managers — reba Vercel logs.',
            network_error: '❌ Ntibyakunze guhuza na server. Genzura internet cyangwa API.',
            verification_failed: '❌ Kwinjira byanze. Imeyili cyangwa ijambo ry\'ibanga si byo.'
        };
        alert(reasons[result.error] || `❌ Kwinjira byanze (${result.error}).`);
        console.warn('Manager login rejected:', result.error);
        return;
    }

    const found = result.manager;

    currentManager = {
        id: found.id,
        email: found.email,
        name: found.name || found.email.split('@')[0],
        role: found.role,
        lastActive: new Date().toISOString()
    };   // the password stays on the server — never stored here

    updateManagerInCloud(found.id, { last_active: currentManager.lastActive })
        .catch(err => console.warn('Could not update last_active:', err.message));

    localStorage.setItem('wrzkk_manager', JSON.stringify(currentManager));
    localStorage.setItem('wrzkk_manager_session', 'active');

    document.getElementById('loginSection').style.display = 'none';
    document.getElementById('dashboardSection').style.display = 'block';

    const styleNames = { classic: 'Classic', modern: 'Modern', elegant: 'Elegant' };
    const styleIcons = { classic: 'book', modern: 'sparkle', elegant: 'star' };
    const display = document.getElementById('currentStyleDisplay');
    if (display) display.innerHTML = AF.icon(styleIcons[globalFlyerStyle] || 'book') + ' ' + (styleNames[globalFlyerStyle] || 'Classic');
    document.querySelector(`.style-option[data-style="${globalFlyerStyle}"]`)?.classList.add('active');

    refreshAllData();
}

async function checkManagerAuth() {
    const siteRole  = localStorage.getItem('wrzkk_user_role');
    const siteEmail = (localStorage.getItem('wrzkk_user_email') || '').toLowerCase().trim();

    if (siteRole === 'registered' && siteEmail) {
        if (!managerList.length) await fetchManagersFromCloud();

        if (isEmailAllowedAsManager(siteEmail) || isSuperAdminEmail(siteEmail)) {
            currentManager = {
                id: 'from_site_' + siteEmail,
                email: siteEmail,
                name: localStorage.getItem('wrzkk_user_name') || siteEmail.split('@')[0],
                role: isSuperAdminEmail(siteEmail) ? 'super_admin' : 'manager',
                lastActive: new Date().toISOString()
            };
            localStorage.setItem('wrzkk_manager', JSON.stringify(currentManager));
            localStorage.setItem('wrzkk_manager_session', 'active');

            document.getElementById('loginSection').style.display = 'none';
            document.getElementById('dashboardSection').style.display = 'block';
            await refreshAllData();
            console.log('✅ Manager session adopted from site login:', siteEmail);
            return true;
        }
    }

    const session = localStorage.getItem('wrzkk_manager_session');
    const saved   = localStorage.getItem('wrzkk_manager');
    if (!session || !saved) return false;

    let m;
    try { m = JSON.parse(saved); } catch { return false; }

    if (!managerList.length) await fetchManagersFromCloud();

    if (!isEmailAllowedAsManager(m.email) && !isSuperAdminEmail(m.email)) {
        localStorage.removeItem('wrzkk_manager');
        localStorage.removeItem('wrzkk_manager_session');
        return false;
    }

    // Older sessions kept the password on this device — drop it now only the server knows it
    const { password: stalePassword, ...safeManager } = m;
    if (stalePassword !== undefined) console.log('🧹 Removed stored manager password from localStorage');
    currentManager = safeManager;
    localStorage.setItem('wrzkk_manager', JSON.stringify(currentManager));
    document.getElementById('loginSection').style.display = 'none';
    document.getElementById('dashboardSection').style.display = 'block';
    refreshAllData();
    return true;
}

function managerLogout() {
    currentManager = null;
    localStorage.removeItem('wrzkk_manager');
    localStorage.removeItem('wrzkk_manager_session');
    document.getElementById('loginSection').style.display = 'block';
    document.getElementById('dashboardSection').style.display = 'none';
}

// ==================== DASHBOARD ====================
function updateStats() {
    document.getElementById('totalUsers').textContent = users.length;
    document.getElementById('totalFlyers').textContent = allFlyers.length;
    document.getElementById('pendingMessages').textContent = messages.filter(m => !m.read).length;
    const today = new Date().toDateString();
    const activeToday = users.filter(u => u.lastActive && new Date(u.lastActive).toDateString() === today).length;
    document.getElementById('activeUsers').textContent = activeToday || 0;
}

function loadUsersTable(filter = '') {
    const tbody = document.getElementById('usersTableBody');
    if (!tbody) return;
    let filteredUsers = users;
    if (filter) {
        filteredUsers = users.filter(u =>
            (u.email && u.email.toLowerCase().includes(filter.toLowerCase())) ||
            (u.name && u.name.toLowerCase().includes(filter.toLowerCase()))
        );
    }

    tbody.innerHTML = filteredUsers.map(user => {
        const userFlyers = allFlyers.filter(f => f.userId === user.id);
        const roleLabel = user.role === 'manager' ? '<svg class=af-ico aria-hidden=true><use href=#af-crown></use></svg> Manager' : user.role === 'registered' ? '<svg class=af-ico aria-hidden=true><use href=#af-mail></use></svg> Yanditse' : '<svg class=af-ico aria-hidden=true><use href=#af-mask></use></svg> Ingaruki';
        return `<tr>
            <td>${user.id ? user.id.substring(0, 8) : 'N/A'}...</td>
            <td><span class="user-badge ${user.role || 'anonymous'}">${roleLabel}</span></td>
            <td>${user.email || user.name || 'Nta izina'}</td>
            <td>${userFlyers.length}</td>
            <td>${user.createdAt ? new Date(user.createdAt).toLocaleDateString() : 'N/A'}</td>
            <td>${user.lastActive ? new Date(user.lastActive).toLocaleString() : 'N/A'}</td>
            <td>
                <button class="action-btn view" onclick="viewUserFlyers('${user.id}')"><svg class=af-ico aria-hidden=true><use href=#af-eye></use></svg></button>
                <button class="action-btn message" onclick="openMessageModal('${user.id}')"><svg class=af-ico aria-hidden=true><use href=#af-drum></use></svg></button>
                ${user.role !== 'manager' ? `<button class="action-btn delete" onclick="deleteUser('${user.id}')"><svg class=af-ico aria-hidden=true><use href=#af-trash></use></svg></button>` : ''}
            </td>
        </tr>`;
    }).join('');
}

function viewUserFlyers(userId) {
    const user = users.find(u => u.id === userId);
    const userFlyers = allFlyers.filter(f => f.userId === userId);
    let msg = `📄 Utuzingo ya ${user?.email || 'Ingaruki'}:\n\n`;
    if (userFlyers.length === 0) msg += 'Nta tuzingo yanditse.';
    else userFlyers.forEach((flyer, i) => {
        msg += `${i+1}. ${flyer.title} (${new Date(flyer.createdAt).toLocaleDateString()})\n   ❤️ ${flyer.likes || 0} | <svg class=af-ico aria-hidden=true><use href=#af-drum></use></svg> ${flyer.comments?.length || 0}\n`;
    });
    alert(msg);
}

function loadFlyersGrid(filter = 'all', search = '') {
    const grid = document.getElementById('flyersManagerGrid');
    if (!grid) return;
    let filteredFlyers = [...allFlyers];

    if (filter !== 'all') {
        if (filter === 'anonymous') filteredFlyers = filteredFlyers.filter(f => { const u = users.find(u => u.id === f.userId); return u && u.role === 'anonymous'; });
        else if (filter === 'registered') filteredFlyers = filteredFlyers.filter(f => { const u = users.find(u => u.id === f.userId); return u && u.role === 'registered'; });
        else if (filter === 'reported') filteredFlyers = filteredFlyers.filter(f => f.reported);
        else if (filter === 'pending') filteredFlyers = filteredFlyers.filter(f => f.status === 'pending');
    }

    if (search) filteredFlyers = filteredFlyers.filter(f =>
        (f.title && f.title.toLowerCase().includes(search.toLowerCase())) ||
        (f.description && f.description.toLowerCase().includes(search.toLowerCase()))
    );

    if (filteredFlyers.length === 0) { grid.innerHTML = '<div class="no-results"><svg class=af-ico aria-hidden=true><use href=#af-file></use></svg> Nta maflyer abonetse</div>'; return; }

    grid.innerHTML = filteredFlyers.map(flyer => {
        const user = users.find(u => u.id === flyer.userId);
        const userName = user?.email || user?.name || 'Ingaruki';
        const userType = user?.role || 'anonymous';
        const styleClass = flyer.style ? `flyer-style-${flyer.style}` : 'flyer-style-classic';

        return `<div class="flyer-manager-card ${flyer.reported ? 'reported' : ''} ${flyer.status === 'pending' ? 'pending' : ''} ${styleClass}">
            <div class="user-info"><span><span class="user-badge ${userType}">${userType === 'registered' ? '<svg class=af-ico aria-hidden=true><use href=#af-mail></use></svg>' : '<svg class=af-ico aria-hidden=true><use href=#af-mask></use></svg>'}</span> ${userName}</span><span>${flyer.createdAt ? new Date(flyer.createdAt).toLocaleDateString() : 'N/A'}</span></div>
            <h4>${flyer.title || 'Nta mutwe'}</h4>
            <p>${flyer.previewDescription ? flyer.previewDescription.substring(0, 100) + '...' : (flyer.description ? flyer.description.substring(0, 100) + '...' : 'Nta bisobanuro')}</p>
            <div style="font-size: 0.85rem; color: #666; margin: 10px 0;">
                <span><svg class=af-ico aria-hidden=true><use href=#af-heart></use></svg> ${flyer.likes || 0}</span>
                <span style="margin-left: 10px;"><svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> ${flyer.knew || 0}</span>
                <span style="margin-left: 10px;"><svg class=af-ico aria-hidden=true><use href=#af-help></use></svg> ${flyer.didntKnow || 0}</span>
                <span style="margin-left: 10px;"><svg class=af-ico aria-hidden=true><use href=#af-drum></use></svg> ${flyer.comments?.length || 0}</span>
                <span style="margin-left: 10px;"><svg class=af-ico aria-hidden=true><use href=#af-palette></use></svg> ${flyer.style || 'classic'}</span>
            </div>
            <div class="flyer-actions">
                <button class="action-btn view" onclick="previewFlyer('${flyer.id}')"><svg class=af-ico aria-hidden=true><use href=#af-eye></use></svg> Reba</button>
                <button class="action-btn edit" onclick="openEditFlyerModal('${flyer.id}')" style="background:#f39c12;"><svg class=af-ico aria-hidden=true><use href=#af-pen></use></svg> Hindura</button>
                <button class="action-btn message" onclick="openMessageModal('${flyer.userId}', '${flyer.id}')"><svg class=af-ico aria-hidden=true><use href=#af-drum></use></svg> Ubutumwa</button>
                ${flyer.status === 'pending' ? `<button class="action-btn" style="background:#2ecc71;" onclick="approveFlyer('${flyer.id}', event)"><svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Emeza</button>` : ''}
                <button class="action-btn delete" onclick="deleteFlyer('${flyer.id}', event)"><svg class=af-ico aria-hidden=true><use href=#af-trash></use></svg> Siba</button>
            </div>
        </div>`;
    }).join('');
}

function previewFlyer(flyerId) {
    const flyer = allFlyers.find(f => f.id === flyerId);
    const user = users.find(u => u.id === flyer?.userId);
    if (!flyer) { alert('Flyer ntibonetse!'); return; }
    alert(`📌 ${flyer.title}\n👤 ${user?.email || 'Ingaruki'}\n📅 ${flyer.date || 'Tariki izwi'}\n📍 ${flyer.region || 'Ntaho'}\n🎨 Imisusire: ${flyer.style || 'classic'}\n\n📖 ${flyer.fullDescription || flyer.previewDescription}\n\n❤️ ${flyer.likes || 0} | <svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> ${flyer.knew || 0} | <svg class=af-ico aria-hidden=true><use href=#af-help></use></svg> ${flyer.didntKnow || 0} | <svg class=af-ico aria-hidden=true><use href=#af-drum></use></svg> ${flyer.comments?.length || 0}`);
}

async function approveFlyer(flyerId, evt) {
    const flyer = allFlyers.find(f => String(f.id) === String(flyerId));
    if (!flyer) return;
    const btn = (evt && evt.currentTarget) || document.querySelector(`[data-approve-id="${flyerId}"]`);
    if (btn) { btn.disabled = true; btn.dataset.prevHtml = btn.innerHTML; btn.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Emeza ...'; }
    try {
        flyer.status = 'approved';
        const ok = await updateFlyerInCloud(flyer);
        if (!ok) { showToast('⚠️ Ntibyakunze kwemeza kuri seriveri', 'error'); return; }
        loadFlyersGrid();
        updateStats();
        showToast('✅ Akazingo kemejwe!', 'success');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = btn.dataset.prevHtml || btn.innerHTML; }
    }
}

async function deleteFlyer(flyerId, evt) {
    if (!confirm('Wibyare ko ushaka gusiba iri flyer?')) return;
    const btn = (evt && evt.currentTarget) || document.querySelector(`[data-delete-id="${flyerId}"]`);
    if (btn) { btn.disabled = true; btn.dataset.prevHtml = btn.innerHTML; btn.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Birasiba ...'; }
    try {
        const ok = await deleteFlyerFromCloud(flyerId);   // timeout-guarded, always resolves
        if (!ok) { showToast('⚠️ Ntibyakunze gusiba kuri seriveri', 'error'); return; }
        allFlyers = allFlyers.filter(f => String(f.id) !== String(flyerId));
        safeSetItem('wrzkk_all_flyers', JSON.stringify(allFlyers));
        loadFlyersGrid();
        updateStats();
        showToast('✅ Akazingo kasibwe kuri seriveri no mu bubiko bwa hafi!', 'success');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = btn.dataset.prevHtml || btn.innerHTML; }
    }
}

function deleteUser(userId) {
    if (confirm('Ibi bizasiba umukoresha N\'UTUZINGO TWE TWOSE. Emeza?')) {
        allFlyers = allFlyers.filter(f => f.userId !== userId);
        users = users.filter(u => u.id !== userId);
        safeSetItem('wrzkk_all_flyers', JSON.stringify(allFlyers));
        safeSetItem('wrzkk_flyers', JSON.stringify(allFlyers));
        localStorage.setItem('wrzkk_users', JSON.stringify(users));
        loadUsersTable();
        loadFlyersGrid();
        updateStats();
        alert('✅ Umukoresha n\'utuzingo byasibwe!');
    }
}

function loadMessages() {
    const container = document.getElementById('messagesContainer');
    if (!container) return;
    if (messages.length === 0) { container.innerHTML = '<div class="no-results"><svg class=af-ico aria-hidden=true><use href=#af-drum></use></svg> Nta ubutumwa</div>'; return; }

    container.innerHTML = messages.map(msg => {
        const user = users.find(u => u.id === msg.userId);
        const flyer = allFlyers.find(f => f.id === msg.flyerId);
        return `<div class="message-item ${!msg.read ? 'unread' : ''}">
            <div class="message-header"><span class="message-sender">Kuri: ${user?.email || 'Umukoresha'}</span><span class="message-date">${msg.sentAt ? new Date(msg.sentAt).toLocaleString() : 'N/A'}</span></div>
            <div class="message-flyer">Icyerekeye: ${flyer?.title || 'Flyer yasibwe'}</div>
            <div class="message-content">${msg.content}</div>
            <div class="message-actions"><button class="action-btn view" onclick="markMessageRead('${msg.id}')"><svg class=af-ico aria-hidden=true><use href=#af-check></use></svg> Meka nk'usomwe</button><button class="action-btn delete" onclick="deleteMessage('${msg.id}')"><svg class=af-ico aria-hidden=true><use href=#af-trash></use></svg> Siba</button></div>
        </div>`;
    }).join('');
}

function openMessageModal(userId, flyerId = null) {
    const user = users.find(u => u.id === userId);
    const flyer = flyerId ? allFlyers.find(f => f.id === flyerId) : null;
    document.getElementById('messageRecipient').value = user?.email || 'Umukoresha';
    document.getElementById('messageFlyer').value = flyer?.title || 'Ubutumwa rusange';
    document.getElementById('messageText').value = '';
    document.getElementById('messageModal').dataset.userId = userId;
    document.getElementById('messageModal').dataset.flyerId = flyerId;
    document.getElementById('messageModal').style.display = 'flex';
}

function closeMessageModal() { document.getElementById('messageModal').style.display = 'none'; }

function sendUserMessage() {
    const userId = document.getElementById('messageModal').dataset.userId;
    const flyerId = document.getElementById('messageModal').dataset.flyerId;
    const content = document.getElementById('messageText').value;
    if (!content.trim()) { alert('Andika ubutumwa'); return; }

    messages.push({ id: 'msg_' + Date.now(), userId, flyerId, content, sentAt: new Date().toISOString(), read: false, from: 'manager' });
    localStorage.setItem('wrzkk_messages', JSON.stringify(messages));
    closeMessageModal();
    loadMessages();
    updateStats();
    alert('✅ Ubutumwa bwoherejwe!');
}

function markMessageRead(messageId) {
    const message = messages.find(m => m.id === messageId);
    if (message) { message.read = true; localStorage.setItem('wrzkk_messages', JSON.stringify(messages)); loadMessages(); updateStats(); }
}

function deleteMessage(messageId) { messages = messages.filter(m => m.id !== messageId); localStorage.setItem('wrzkk_messages', JSON.stringify(messages)); loadMessages(); updateStats(); }

function openEditFlyerModal(flyerId) {
    const flyer = allFlyers.find(f => f.id === flyerId);
    if (!flyer) { alert('Flyer ntibonetse!'); return; }
    document.getElementById('editFlyerTitle').value = flyer.title || '';
    document.getElementById('editFlyerImage').value = flyer.image || '';
    document.getElementById('editFlyerDate').value = flyer.date || '';
    document.getElementById('editFlyerRegion').value = flyer.region || '';
    document.getElementById('editFlyerPreview').value = flyer.previewDescription || '';
    document.getElementById('editFlyerFull').value = flyer.fullDescription || '';
    document.getElementById('editFlyerStyle').value = flyer.style || 'classic';
    document.getElementById('editFlyerContinent').value = flyer.continent || 'worldwide';
    document.getElementById('editFlyerCategory').value = flyer.category || 'worldwide';
    document.getElementById('editFlyerKeywords').value = (flyer.keywords || []).join(', ');
    document.getElementById('editFlyerLikes').value = Number(flyer.likes || 0);
    document.getElementById('editFlyerKnew').value = Number(flyer.knew || 0);
    document.getElementById('editFlyerDidntKnow').value = Number(flyer.didntKnow || 0);
    document.getElementById('editFlyerModal').dataset.flyerId = flyerId;
    document.getElementById('editFlyerModal').style.display = 'flex';
    managerUpdateFlyerImagePreview(flyer.image || '');
    const fileInput = document.getElementById('editFlyerImageFile');
    if (fileInput && !fileInput.dataset.bound) {
        fileInput.addEventListener('change', managerHandleFlyerImageFileChange);
        fileInput.dataset.bound = '1';
    }
}

function closeEditFlyerModal() { document.getElementById('editFlyerModal').style.display = 'none'; }

async function saveFlyerChanges() {
    if (window._flyerSaveBusy) return;   // block double-submit while a save is in flight
    const flyerId = document.getElementById('editFlyerModal').dataset.flyerId;
    const flyer = allFlyers.find(f => String(f.id) === String(flyerId));
    if (!flyer) { alert('Flyer ntibonetse!'); return; }

    const saveBtn = document.getElementById('editFlyerSaveBtn');
    const cancelBtn = document.getElementById('editFlyerCancelBtn');
    window._flyerSaveBusy = true;
    if (saveBtn) {
        saveBtn.dataset.prevHtml = saveBtn.innerHTML;
        saveBtn.disabled = true;
        cancelBtn && (cancelBtn.disabled = true);
        saveBtn.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Irabika ...';
    }

    try {
        flyer.title = document.getElementById('editFlyerTitle').value.trim() || 'Nta mutwe';
        const rawImage = document.getElementById('editFlyerImage').value.trim() || '';
        // Convert picked base64 photos to a hosted URL so the row payload stays small
        const hostedImage = await managerHostImageIfData(rawImage, flyer.id);
        flyer.image = managerIsDataImageUrl(hostedImage) ? hostedImage : (managerOptimizeRemoteFlyerUrl(hostedImage) || '');
        flyer.date = document.getElementById('editFlyerDate').value.trim() || 'Tariki izwi';
        flyer.region = document.getElementById('editFlyerRegion').value.trim() || 'Ntaho';
        flyer.continent = document.getElementById('editFlyerContinent').value || 'worldwide';
        flyer.category = document.getElementById('editFlyerCategory').value || 'worldwide';
        flyer.keywords = document.getElementById('editFlyerKeywords').value.split(',').map(k => k.trim()).filter(Boolean);
        flyer.likes = Math.max(0, Number(document.getElementById('editFlyerLikes').value || 0));
        flyer.knew = Math.max(0, Number(document.getElementById('editFlyerKnew').value || 0));
        flyer.didntKnow = Math.max(0, Number(document.getElementById('editFlyerDidntKnow').value || 0));
        flyer.previewDescription = document.getElementById('editFlyerPreview').value.trim() || '';
        flyer.fullDescription = document.getElementById('editFlyerFull').value.trim() || flyer.previewDescription;
        flyer.style = document.getElementById('editFlyerStyle').value;
        flyer.lastModified = new Date().toISOString();

        const updated = await updateFlyerInCloud(flyer);   // always resolves (timeout-guarded)
        if (!updated) {
            showToast('⚠️ Ntibyakunze kubika kuri seriveri. Ongera ugerageze.', 'error', 6000);
            return;
        }

        safeSetItem('wrzkk_all_flyers', JSON.stringify(allFlyers));
        closeEditFlyerModal();
        loadFlyersGrid();
        updateStats();
        showToast('✅ Amahinduka yabitswe kuri seriveri!', 'success');
    } catch (err) {
        console.error('saveFlyerChanges failed:', err);
        showToast(`⚠️ Kubika byanze: ${err.message}`, 'error', 6000);
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            cancelBtn && (cancelBtn.disabled = false);
            saveBtn.innerHTML = saveBtn.dataset.prevHtml || '<svg class=af-ico aria-hidden=true><use href=#af-save></use></svg> Bikana n\'ibihinduwe';
        }
        window._flyerSaveBusy = false;
    }
}

function switchManagerTab(tabName, evt) {
    const tabs = document.querySelectorAll('.manager-tab');
    const contents = document.querySelectorAll('.manager-tab-content');
    tabs.forEach(t => t.classList.remove('active'));
    contents.forEach(c => c.classList.remove('active'));

    const e = evt || window.event;
    const clicked = e?.currentTarget?.closest?.('.manager-tab')
                 || e?.target?.closest?.('.manager-tab');
    if (clicked) clicked.classList.add('active');

    document.getElementById(tabName + 'Tab')?.classList.add('active');
    if (tabName === 'managers') renderManagerEmailsList();  // safe now
}

function searchUsers() { loadUsersTable(document.getElementById('userSearch').value); }
function filterFlyers() { loadFlyersGrid(document.getElementById('flyerFilter').value, document.getElementById('flyerSearch').value); }
function searchFlyers() { filterFlyers(); }

async function changeManagerPassword() {
    const current = document.getElementById('currentPassword').value;
    const newPass = document.getElementById('newPassword').value;
    const confirm = document.getElementById('confirmPassword').value;
    if (!currentManager) return;
    if (!current || !newPass) { alert('Andika ijambo ry\'ibanga risanzwe n\'irishya'); return; }
    if (newPass !== confirm) { alert('Ijambo ry\'ibanga rishya ntirihuye'); return; }
    if (newPass.length < 6) { alert('Ijambo ry\'ibanga rigomba kugira byibura inyuguti 6'); return; }

    try {
        // The API checks the old password before writing the new one
        const res = await fetch(MANAGERS_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'change_password',
                email: normalizeEmail(currentManager.email),
                current_password: current,
                new_password: newPass
            })
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload.ok) {
            const reasons = {
                wrong_password: '❌ Ijambo ry\'ibanga risanzwe si ryo',
                no_manager_account: `❌ Nta murongo wa manager ubonetse kuri ${currentManager.email} muri database`,
                password_too_short: '❌ Ijambo ry\'ibanga rishya rigomba kugira byibura inyuguti 6'
            };
            alert(reasons[payload.error] || `⚠️ Ntibyakunze: ${payload.error || `HTTP ${res.status}`}`);
            return;
        }
        if (payload.manager) currentManager = { ...currentManager, ...payload.manager };
        localStorage.setItem('wrzkk_manager', JSON.stringify(currentManager));
        alert('✅ Ijambo ry\'ibanga ryahinduwe (muri cloud)');
    } catch (err) {
        alert(`⚠️ Ntibyakunze: ${err.message}`);
    }
}

function saveSettings() {
    settings.autoApprove = document.getElementById('autoApprove').checked;
    settings.notifyOnReport = document.getElementById('notifyOnReport').checked;
    localStorage.setItem('wrzkk_settings', JSON.stringify(settings));
    alert('✅ Igenamiterere ryabitswe!');
}

// ==================== INIT ====================
document.addEventListener('DOMContentLoaded', async () => {
    // loadData() touches the cloud and localStorage; if anything throws here the
    // dashboard would never appear and the status pill would hang on "riri gukora",
    // so the whole bootstrap is wrapped and always resolves to a visible state.
    try {
        await loadData();
    } catch (err) {
        console.error('❌ Manager loadData failed:', err);
        allFlyers = safeParse(localStorage.getItem('wrzkk_all_flyers')) || [];
    }

    function dedupeManagerStorage() {
    try {
        const raw = localStorage.getItem('wrzkk_all_flyers');
        if (!raw) return;
        const list = JSON.parse(raw) || [];
        const seen = new Set();
        const kept = [];
        let removed = 0;
        for (const f of list) {
            const key = String(f.title || '').trim().toLowerCase();
            if (!key) { kept.push(f); continue; }
            if (seen.has(key)) { removed++; continue; }
            seen.add(key);
            kept.push(f);
        }
        if (removed > 0) {
            safeSetItem('wrzkk_all_flyers', JSON.stringify(kept));
            safeSetItem('wrzkk_flyers', JSON.stringify(kept));
            console.log(`🧹 Manager dedupe: removed ${removed} duplicates`);
        }
    } catch {}
}
    const authed = await checkManagerAuth().catch(err => {
        console.error('❌ Manager auth check failed:', err);
        return false;
    });
    if (!authed) {
        document.getElementById('loginSection').style.display = 'block';
        document.getElementById('dashboardSection').style.display = 'none';
        const statusEl = document.getElementById('syncStatus');
        if (statusEl) statusEl.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-warn></use></svg> Iringanisha ryahagaze — kanda "Vugurura"';
    }
    // Start real-time sync
    startFlyerRealtime();
});

function safeParse(raw) {
    try { return JSON.parse(raw); } catch { return null; }
}

// ==================== GLOBAL EXPORTS ====================
window.managerLogin = managerLogin;
window.managerLogout = managerLogout;
window.switchManagerTab = switchManagerTab;
window.searchUsers = searchUsers;
window.filterFlyers = filterFlyers;
window.searchFlyers = searchFlyers;
window.viewUserFlyers = viewUserFlyers;
window.openMessageModal = openMessageModal;
window.closeMessageModal = closeMessageModal;
window.sendUserMessage = sendUserMessage;
window.previewFlyer = previewFlyer;
window.approveFlyer = approveFlyer;
window.deleteFlyer = deleteFlyer;
window.deleteUser = deleteUser;
window.markMessageRead = markMessageRead;
window.deleteMessage = deleteMessage;
window.changeManagerPassword = changeManagerPassword;
window.saveSettings = saveSettings;
window.refreshAllData = refreshAllData;
window.syncFlyersWithUsers = syncFlyersWithUsers;
window.openEditFlyerModal = openEditFlyerModal;
window.closeEditFlyerModal = closeEditFlyerModal;
window.saveFlyerChanges = saveFlyerChanges;
window.managerApplyFlyerImageUrl = managerApplyFlyerImageUrl;
window.managerClearFlyerImage = managerClearFlyerImage;
window.setGlobalFlyerStyle = setGlobalFlyerStyle;
window.applyStyleToAllFlyers = applyStyleToAllFlyers;
window.addManagerEmailFromInput = addManagerEmailFromInput;
window.removeManagerEmail = removeManagerEmail;
window.toggleManagerActive = toggleManagerActive;
