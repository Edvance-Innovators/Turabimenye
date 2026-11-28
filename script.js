// ==================== STATE MANAGEMENT ====================
let flyersCollection = [];
let extractedStories = [];
let expandedFlyers = new Set();
let expandedComments = new Set();

// Flyer cloud (stacked random-size tiles) — view mode, focus target and current list
const CLOUD_VIEW_KEY = 'wrzkk_flyer_view';
let flyerViewMode = 'cloud';
try {
    const savedView = localStorage.getItem(CLOUD_VIEW_KEY);
    flyerViewMode = (savedView === 'list' || savedView === 'wall') ? savedView : 'cloud';
} catch (e) { }
let focusedFlyerId = null;
let flyerCloudList = [];

let sessionInteractions = {
    liked: new Set(),
    knew: new Set(),
    didntKnow: new Set()
};

let currentFilters = {
    continent: 'all',
    category: 'all',
    sort: 'newest',
    search: ''
};

let globalFlyerStyle = localStorage.getItem('wrzkk_global_style') || 'classic';
// ==================== CLOUD STORAGE (SUPABASE) ====================

const SUPABASE_STORAGE_URL = 'https://yfqmkbzvsxikopbysrep.supabase.co';
const SUPABASE_STORAGE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlmcW1rYnp2c3hpa29wYnlzcmVwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNjg1ODMsImV4cCI6MjEwNTY0NDU4M30.2egjfNM0UpGjcn5kOFAWBIigTK85bW3icb_thoh0J5Y';
let storageClient = null;
function getStorageClient() {
    if (storageClient) return storageClient;
    if (typeof supabase !== 'undefined' && supabase && supabase.createClient) {
        storageClient = supabase.createClient(SUPABASE_STORAGE_URL, SUPABASE_STORAGE_KEY);
    }
    return storageClient;
}
// The Vercel functions behind /api/* only exist on the deployed origin. Served from a
// local preview, or opened straight from disk, those relative paths hit a server that has
// no functions at all and the collection looked empty even though every story is safe in
// the database. Off-deployment, talk to the live backend instead — it already answers with
// Access-Control-Allow-Origin: *, and on the deployed site nothing changes.
const LIVE_API_ORIGIN = 'https://turabimenye.vercel.app';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0', ''];
const API_ORIGIN = (!/^https?:$/.test(location.protocol) || LOCAL_HOSTS.includes(location.hostname))
    ? LIVE_API_ORIGIN : '';
const CLOUD_API = API_ORIGIN + '/api/flyers';

// ==================== STORAGE SAFETY ====================
// The whole collection is ~2.6MB of JSON and most of it is base64 pictures, so caching it
// easily passes the browser's ~5MB localStorage quota. A raw setItem then throws
// QuotaExceededError, and inside initializeCollection() that aborted the function before
// displayFlyers() — all 32 stories were loaded from the cloud yet nothing was drawn.
function safeSetItem(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch (err) {
        console.warn(`⚠️ localStorage[${key}] not saved:`, err.name, err.message);
        return false;
    }
}

function safeParse(text) {
    if (!text) return null;
    try { return JSON.parse(text); }
    catch (err) { console.warn('⚠️ Corrupt localStorage entry ignored:', err.message); return null; }
}

/** Cache the collection; if its pictures make it too big, cache it without them. */
function cacheFlyers(list) {
    if (!Array.isArray(list)) return;
    if (safeSetItem('wrzkk_flyers', JSON.stringify(list))) return;
    const slim = list.map(f => ({ ...f, image: isDataImageUrl(f.image) ? '' : f.image }));
    if (safeSetItem('wrzkk_flyers', JSON.stringify(slim))) {
        console.warn('📦 Collection cached without base64 pictures (localStorage quota)');
    }
}

function currentUserId() {
    const role = localStorage.getItem('wrzkk_user_role');
    const email = localStorage.getItem('wrzkk_user_email');
    if (role === 'registered' && email) {
        return email.toLowerCase().trim();
    }
    return localStorage.getItem('wrzkk_user_id') || 'anonymous';
}

function flyerToRow(flyer) {
    return {
        user_id: flyer.userId === 'system' ? 'system' : currentUserId(),
        title: flyer.title,
        preview_description: flyer.previewDescription || '',
        full_description: flyer.fullDescription || '',
        image: flyer.image || '',
        date: flyer.date || '',
        likes: flyer.likes || 0,
        comments: flyer.comments || [],
        knew: flyer.knew || 0,
        didnt_know: flyer.didntKnow || 0,
        keywords: flyer.keywords || [],
        continent: flyer.continent || 'worldwide',
        category: flyer.category || 'worldwide',
        region: flyer.region || ''
    };
}

function rowToFlyer(row) {
    return {
        id: row.id,
        title: row.title,
        previewDescription: row.preview_description,
        fullDescription: row.full_description,
        image: row.image,
        date: row.date,
        likes: row.likes,
        comments: row.comments || [],
        knew: row.knew,
        didntKnow: row.didnt_know,
        keywords: row.keywords || [],
        continent: row.continent,
        category: row.category,
        region: row.region,
        createdAt: row.created_at
    };
}

async function saveFlyerToCloud(flyer) {
    // 1. Update local mirror instantly
    let local = safeParse(localStorage.getItem('wrzkk_flyers')) || [];
    const idx = local.findIndex(f => f.id === flyer.id);
    if (idx === -1) local.unshift(flyer);
    else local[idx] = flyer;
    cacheFlyers(local);

    // 2. Skip cloud for anonymous
    if (!currentUserId() || currentUserId() === 'anonymous') {
        return true;
    }

    // 3. Push to cloud (time-boxed — a stalled network must not hang the save)
    try {
        const res = await fetchWithTimeout(CLOUD_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(flyerToRow(flyer))
        });
        const rawText = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${rawText}`);
        let saved;
        try { saved = JSON.parse(rawText); }
        catch { throw new Error('Invalid JSON from cloud: ' + rawText); }
        console.log('☁️ Cloud save OK:', saved.title || flyer.title);
        if (saved.id && saved.id !== flyer.id) {
            const prevId = flyer.id;
            flyer.id = saved.id;
            let mirror = safeParse(localStorage.getItem('wrzkk_flyers')) || [];
            const i2 = mirror.findIndex(f => f.id === prevId);
            if (i2 !== -1) {
                mirror[i2].id = saved.id;
                cacheFlyers(mirror);
            }
        }
        return true;
    } catch (err) {
        // Network stall, timeout, or server error — never let the caller hang
        console.warn('⚠️ Cloud save failed:', err.message);
        return false;
    }
}

async function loadFlyersFromCloud() {
    // The whole collection is a multi-megabyte read (rows still carry base64 pictures),
    // so it gets a longer budget than a normal write plus one retry: aborting it left
    // the reader with nothing to show and the manager dashboard "syncing" forever.
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const res = await fetchWithTimeout(CLOUD_API, { cache: 'no-store' }, FLYERS_READ_TIMEOUT_MS);   // global read — all users
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const rows = await res.json();
            console.log(`☁️ Loaded ${rows.length} flyers from cloud (all users)`);
            return rows.map(rowToFlyer);
        } catch (err) {
            console.warn(`⚠️ Cloud load attempt ${attempt} failed:`, err.message);
            if (attempt === 2) return null;
            await new Promise(r => setTimeout(r, 800));
        }
    }
    return null;
}

function flyerIdKey(id) { return String(id); }

function normalizeFlyerImage(url, story) {
    if (!url || typeof url !== 'string') return getImageForStory(story || {});
    const trimmed = url.trim();
    if (trimmed.startsWith('data:image/')) return trimmed.replace(/'/g, '%27');
    if (trimmed.includes('postimg.cc/') && !trimmed.includes('i.postimg.cc')) {
        return getImageForStory(story || {});
    }
    return trimmed.replace(/'/g, '%27');
}

// ==================== CONSTANTS ====================
const RAPIDAPI_KEY = '1160bf36e3msh6729064f6829518p1e7b37jsne28423a56339';
const RAPIDAPI_HOST = 'free-google-translator.p.rapidapi.com';

const FLYER_IMAGE = { width: 800, height: 450, maxFileMB: 5, quality: 0.82 };
function isDataImageUrl(url) { return typeof url === 'string' && url.startsWith('data:image/'); }

let currentEditingStory = null;
let storyImageOverrides = {};

const CONTINENT_NAMES = {
    'africa': 'Afurika', 'asia': 'Aziya', 'europe': 'Uburayi',
    'north-america': 'Amerika ya Ruguru', 'south-america': 'Amerika y\'Epfo',
    'australia': 'Ositariya', 'antarctica': 'Antaragitika',
    'cosmic': 'Ikirere', 'worldwide': 'Isi Yose'
};

// plain words only here: the vector icon is added by getCategoryIcon()
const CATEGORY_NAMES = {
    'continental': 'Umugabane',
    'cosmic': 'Ikirere',
    'worldwide': 'Isi Yose'
};

const CLICK_TO_READ = '<svg class=af-ico aria-hidden=true><use href=#af-chev-down></use></svg> Kanda usome byinshi';
const CLOUD_SAVING = 'Irabika ...';
const CLOUD_SAVED = '✅ Byabitswe kuri seriveri';
const CLOUD_SAVE_FAILED = '⚠️ Byabitswe hafi gusa. Seriveri ntiyabibonye — ongera ugerageze.';
const CLOUD_SAVE_ERROR = '⚠️ Kubika byanze: ';
const ADD_COMMENT_PLACEHOLDER = 'Andika igitekerezo...';
const POST_BUTTON = 'Ohereza';
const EDIT_BUTTON = 'Hindura';
const CREATE_FLYER_BUTTON = 'Kora Flyer';
const FLYER_PHOTO_LABEL = 'Ifoto ya Flyer';
const FLYER_PHOTO_PICK = 'Hitamo ifoto';
const FLYER_PHOTO_URL_PLACEHOLDER = 'https://...ifoto.jpg';
const FLYER_PHOTO_APPLY = 'Shyira link';
const FLYER_PHOTO_HINT = 'Hitamo ifoto 16:9 (urugero 800×450) cyangwa link — izafata ubuso bwose ku flyer.';
const FLYER_PHOTO_TOO_LARGE = 'Ifoto irarenze 5MB. Hitamo indi.';
const FLYER_PHOTO_INVALID = 'Dosiye si ifoto.';
const FLYER_PHOTO_SAVED = 'Ifoto yateguwe neza!';
const FLYER_PHOTO_URL_INVALID = 'Shyiramo link yemewe (http:// cyangwa https://).';
const FLYER_PHOTO_URL_FAILED = 'Ntitwabashije gufata iyo link. Reba ko iyo ifoto iboneka.';
const ALREADY_EXISTS = 'Iriho';
const DUPLICATE_WARNING = 'Inkuru imeze ityo iriho';
const NO_RESULTS = 'Nta flyer zihuje. Kora zimwe muri generator!';
const NO_STORIES = 'Nta nkuru ziboneka. Gerageza kwandika inkuru ndende.';
const LOADING = 'Irahindura...';
const TRANSLATION_SUCCESS = 'zahinduwe mu Kinyarwanda!';
const KEPT_IN_KINYARWANDA = 'zisanzwe ziri mu Kinyarwanda, nta guhindura kwakozwe!';
const TRANSLATION_FAILED = 'Kutahindura byanze. Ongera ugerageze.';
const SAVED_TO_COLLECTION = 'Flyer yahinduwe neza! Reba muri collection.';
const FLYER_CREATED = 'Flyer nshya yakozwe neza! Yabitswe mu bubiko. Reba muri collection.';

// ==================== SAVE SAFETY HELPERS ====================
// Every network call involved in saving is time-boxed so a stalled request
// can never leave the Save button hanging forever.
const CLOUD_TIMEOUT_MS = 15000;
const STORAGE_TIMEOUT_MS = 20000;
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

// every message in the app leads with a casual mark; the toast shows the vector icon instead
const TOAST_GLYPHS = [
    { raw: '✅', icon: 'check' }, { raw: '❌', icon: 'close' }, { raw: '⚠️', icon: 'warn' },
    { raw: '⚠', icon: 'warn' }, { raw: 'ℹ️', icon: 'info' }, { raw: 'ℹ', icon: 'info' },
    { raw: '🔄', icon: 'refresh' }, { raw: '💾', icon: 'save' }, { raw: '📄', icon: 'file' },
    { raw: '📌', icon: 'pin' }, { raw: '🔔', icon: 'bell' }, { raw: '🧹', icon: 'trash' },
    { raw: '🔐', icon: 'lock' }, { raw: '📧', icon: 'mail' }, { raw: '👤', icon: 'user' },
    { raw: '🗑️', icon: 'trash' }, { raw: '💬', icon: 'drum' }, { raw: '📅', icon: 'calendar' },
    { raw: '🌍', icon: 'africa' }, { raw: '📷', icon: 'image' }, { raw: '🎨', icon: 'palette' },
    { raw: '❤️', icon: 'heart' }, { raw: '🕶️', icon: 'mask' }, { raw: '🔢', icon: 'medallion' },
    { raw: '📖', icon: 'book' }, { raw: '📍', icon: 'pin' }, { raw: '🕘', icon: 'clock' },
    { raw: '🚀', icon: 'rocket' }, { raw: '✨', icon: 'sparkle' }, { raw: '🌟', icon: 'star' },
    { raw: '👑', icon: 'crown' }, { raw: '❓', icon: 'help' }, { raw: '☁️', icon: 'cloud' }
];

// text only, so a message coming from an error object can never inject markup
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

// ==================== TRANSLATION ====================
async function translateWithRapidAPILang(text, from = 'en', to = 'rw') {
    if (!text || text.trim() === '') return text;
    const url = 'https://free-google-translator.p.rapidapi.com/external-api/free-google-translator';
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'X-RapidAPI-Key': RAPIDAPI_KEY,
                'X-RapidAPI-Host': RAPIDAPI_HOST
            },
            body: new URLSearchParams({ from, to, query: text })
        });
        if (!response.ok) throw new Error(`status ${response.status}`);
        const data = await response.json();
        if (data && data.translation) return data.translation;
        return text;
    } catch (error) {
        console.error('RapidAPI translation error:', error);
        return null;
    }
}
async function translateWithRapidAPI(text) { return translateWithRapidAPILang(text, 'en', 'rw'); }

async function translateWithMyMemoryLang(text, from, to) {
    try {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${from}|${to}`;
        const response = await fetch(url);
        const data = await response.json();
        if (data.responseData?.translatedText) return data.responseData.translatedText;
    } catch (error) { console.error('MyMemory error:', error); }
    return null;
}

async function translateProverbLang(text, from, to) {
    const rapid = await translateWithRapidAPILang(text, from, to);
    if (rapid) return rapid;
    return translateWithMyMemoryLang(text, from, to);
}

async function translateToKinyarwanda(text) {
    if (!text || text.trim() === '') return text;
    const rapidResult = await translateWithRapidAPI(text);
    if (rapidResult) return rapidResult;
    return translateWithMyMemoryFallback(text);
}

async function translateWithMyMemoryFallback(text) {
    try {
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|rw&mt=1`;
        const response = await fetch(url);
        const data = await response.json();
        if (data.responseData && data.responseData.translatedText) return data.responseData.translatedText;
        return text + ' ⚠️';
    } catch (error) { return text + ' ⚠️'; }
}

async function translateLongText(text) {
    // An author who already wrote in Kinyarwanda keeps their own wording untouched
    if (!text || text.trim() === '' || looksLikeKinyarwanda(text)) return text;
    if (text.length < 500) return await translateToKinyarwanda(text);
    const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
    let result = [];
    for (let i = 0; i < sentences.length; i++) {
        const translated = await translateToKinyarwanda(sentences[i]);
        result.push(translated);
        if (i < sentences.length - 1) await new Promise(r => setTimeout(r, 300));
    }
    return result.join(' ');
}

// ==================== COLOR CLASSES ====================
const COLOR_CLASSES = [
    'color-1','color-2','color-3','color-4','color-5',
    'color-6','color-7','color-8','color-9','color-10',
    'color-11','color-12','color-13','color-14','color-15'
];
function getRandomColorClass() {
    return COLOR_CLASSES[Math.floor(Math.random() * COLOR_CLASSES.length)];
}
function getFlyerNumber(flyer) {
    const index = flyersCollection.findIndex(f => f.id === flyer.id);
    return index !== -1 ? `#${index + 1}` : '#???';
}

// ==================== IMAGE HELPERS ====================
function clearStoryImages() { storyImageOverrides = {}; }

function getStoryImageForIndex(i) {
    const story = extractedStories[i];
    if (!story) return null;
    if (storyImageOverrides[i]) return storyImageOverrides[i];
    if (story.image) return normalizeFlyerImage(story.image, story);
    return getImageForStory(story);
}

function setStoryImage(i, src) {
    if (!extractedStories[i]) return;
    storyImageOverrides[i] = src;
    extractedStories[i].image = src;
    updateStoryImagePreview(i);
}

function resizeImageForFlyer(file) {
    return new Promise((resolve, reject) => {
        if (!file.type.startsWith('image/')) return reject(new Error('invalid'));
        if (file.size > FLYER_IMAGE.maxFileMB * 1024 * 1024) return reject(new Error('large'));
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const tw = FLYER_IMAGE.width, th = FLYER_IMAGE.height;
                const canvas = document.createElement('canvas');
                canvas.width = tw; canvas.height = th;
                const ctx = canvas.getContext('2d');
                const dstAspect = tw / th, srcAspect = img.width / img.height;
                let sx, sy, sw, sh;
                if (srcAspect > dstAspect) { sh = img.height; sw = sh * dstAspect; sx = (img.width - sw) / 2; sy = 0; }
                else { sw = img.width; sh = sw / dstAspect; sx = 0; sy = (img.height - sh) / 2; }
                ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);
                resolve(canvas.toDataURL('image/jpeg', FLYER_IMAGE.quality));
            };
            img.onerror = () => reject(new Error('load'));
            img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error('read'));
        reader.readAsDataURL(file);
    });
}

function preloadImageUrl(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(url);
        img.onerror = () => reject(new Error('load'));
        img.src = url;
    });
}

function parseFlyerImageUrlInput(raw) {
    const trimmed = (raw || '').trim();
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.href;
    } catch { return null; }
}

function optimizeRemoteFlyerUrl(url) {
    if (url.includes('images.unsplash.com') && !url.includes('w=')) {
        const sep = url.includes('?') ? '&' : '?';
        return `${url}${sep}w=${FLYER_IMAGE.width}&h=${FLYER_IMAGE.height}&fit=crop`;
    }
    return url;
}

async function uploadFlyerPictureForStory(event, storyIndex) {
    const file = event.target.files[0];
    if (!file) return;
    try {
        const dataUrl = await resizeImageForFlyer(file);
        setStoryImage(storyIndex, dataUrl);
        const urlInput = document.getElementById(`flyer-image-url-${storyIndex}`);
        if (urlInput) urlInput.value = '';
        alert(`✅ ${FLYER_PHOTO_SAVED}`);
    } catch (err) {
        if (err.message === 'large') alert(`⚠️ ${FLYER_PHOTO_TOO_LARGE}`);
        else alert(`⚠️ ${FLYER_PHOTO_INVALID}`);
    }
    event.target.value = '';
}

function syncStoryImageFromUrlInput(i) {
    const current = getStoryImageForIndex(i);
    if (isDataImageUrl(current)) return;
    const input = document.getElementById(`flyer-image-url-${i}`);
    if (!input || !input.value.trim()) return;
    const parsed = parseFlyerImageUrlInput(input.value);
    if (!parsed) return;
    const optimized = optimizeRemoteFlyerUrl(parsed);
    setStoryImage(i, normalizeFlyerImage(optimized, extractedStories[i] || {}));
}

async function applyFlyerImageUrl(i) {
    const input = document.getElementById(`flyer-image-url-${i}`);
    if (!input) return;
    const parsed = parseFlyerImageUrlInput(input.value);
    if (!parsed) return alert(`⚠️ ${FLYER_PHOTO_URL_INVALID}`);
    const optimized = optimizeRemoteFlyerUrl(parsed);
    const normalized = normalizeFlyerImage(optimized, extractedStories[i] || {});
    try { await preloadImageUrl(normalized); }
    catch { if (!confirm(`⚠️ ${FLYER_PHOTO_URL_FAILED}\n\nKomeza?`)) return; }
    setStoryImage(i, normalized);
    input.value = normalized;
    alert(`✅ ${FLYER_PHOTO_SAVED}`);
}

function updateStoryImagePreview(i) {
    const el = document.getElementById(`story-image-preview-${i}`);
    if (!el) return;
    const src = getStoryImageForIndex(i);
    let img = el.querySelector('.flyer-image-picker-img');
    if (!img) {
        img = document.createElement('img');
        img.className = 'flyer-image-picker-img';
        img.alt = '';
        el.appendChild(img);
    }
    if (src && img) { img.src = src; el.classList.add('has-image'); }
    else if (img) { img.removeAttribute('src'); el.classList.remove('has-image'); }
}

function renderFlyerImageControls(i) {
    const src = getStoryImageForIndex(i) || '';
    const hasClass = src ? 'has-image' : '';
    const urlValue = src && src.startsWith('http') ? escapeHtml(src) : '';
    return `
        <div class="flyer-image-picker">
            <label class="flyer-image-picker-label">${FLYER_PHOTO_LABEL} <span class="image-dim-hint">(16:9 · ${FLYER_IMAGE.width}×${FLYER_IMAGE.height})</span></label>
            <div class="flyer-image-picker-preview ${hasClass}" id="story-image-preview-${i}" role="img" aria-label="Preview">
                <img class="flyer-image-picker-img" alt="">
            </div>
            <div class="flyer-image-picker-actions">
                <label class="flyer-image-file-btn">
                    <svg class=af-ico aria-hidden=true><use href=#af-image></use></svg> ${FLYER_PHOTO_PICK}
                    <input type="file" accept="image/*" onchange="uploadFlyerPictureForStory(event, ${i})">
                </label>
                <div class="flyer-image-url-row">
                    <input type="url" id="flyer-image-url-${i}" placeholder="${FLYER_PHOTO_URL_PLACEHOLDER}" value="${urlValue}">
                    <button type="button" class="flyer-image-url-btn" onclick="applyFlyerImageUrl(${i})">${FLYER_PHOTO_APPLY}</button>
                </div>
            </div>
            <p class="flyer-image-hint">${FLYER_PHOTO_HINT}</p>
        </div>
    `;
}

function uploadFlyerPicture(event) {
    if (currentEditingStory && currentEditingStory.index != null) {
        uploadFlyerPictureForStory(event, currentEditingStory.index);
    }
}

// ==================== COLLECTION INITIALIZATION ====================
function makeSeedFlyers(style) {
    return [
        {
            id: 'flyer_seed_1',
            title: "Ndabaga - Umukobwa w'intwari",
            previewDescription: "Umukobwa w'intwari wagiye ku rugamba",
            fullDescription: "Mu bihe bya kera, hari umukobwa witwaga Ndabaga wari uzwi ku butwari bwe...",
            image: "https://images.unsplash.com/photo-1590523277543-a94c2e4eb44b?w=400",
            date: "Igikorwa cy'ubutwari",
            likes: 0, comments: [], knew: 0, didntKnow: 0,
            keywords: ["Ubutwari", "Umukobwa", "Intambara"],
            continent: "africa", category: "continental",
            region: "Afurika y'Iburasirazuba",
            createdAt: new Date().toISOString(),
            colorClass: getRandomColorClass(),
            style,
            userId: 'system', userName: 'System', userType: 'system'
        },
        {
            id: 'flyer_seed_2',
            title: "Kugera ku Kwezi 1969",
            previewDescription: "Intambwe ikomeye y'ikiremwa muntu",
            fullDescription: "Ku wa 20 Nyakanga 1969, NASA yageze ku kwezi bwa mbere...",
            image: "https://images.unsplash.com/photo-1541873676-a18131494184?w=400",
            date: "Nyakanga 20, 1969",
            likes: 0, comments: [], knew: 0, didntKnow: 0,
            keywords: ["Ikirere", "Kwezi", "NASA"],
            continent: "cosmic", category: "cosmic",
            region: "Ikirere",
            createdAt: new Date().toISOString(),
            colorClass: getRandomColorClass(),
            style,
            userId: 'system', userName: 'System', userType: 'system'
        }
    ];
}

async function initializeCollection() {
    globalFlyerStyle = localStorage.getItem('wrzkk_global_style') || 'classic';

    const cloudFlyers = await loadFlyersFromCloud();

    let source;
    if (cloudFlyers === null) {
        // Backend unreachable — use cache, but DON'T merge, so we don't re-create rows
        source = safeParse(localStorage.getItem('wrzkk_flyers')) || [];
        console.log('↩️ Cloud unavailable — using local cache only');
    } else if (cloudFlyers.length === 0) {
        // Truly empty — seed samples
        source = makeSeedFlyers(globalFlyerStyle);
        for (const f of source) await saveFlyerToCloud(f);
    } else {
        // Cloud has data — it is THE source of truth
        source = cloudFlyers;
        console.log(`☁️ Using ${source.length} flyers from cloud`);
    }

    flyersCollection = source.map(f => {
        if (!f.colorClass) f.colorClass = getRandomColorClass();
        if (!f.style) f.style = globalFlyerStyle;
        f.image = normalizeFlyerImage(f.image, f);
        return f;
    });

    // Draw first, cache second: a full localStorage must never decide whether the
    // stories appear. Overwriting the cache also kills stale orphans (resurrection bug).
    console.log(`✅ Collection ready: ${flyersCollection.length}`);
    updateCollectionCount();
    displayFlyers();
    cacheFlyers(flyersCollection);
}

// ==================== FILE HANDLING ====================
function handleFileUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    document.getElementById('fileInfo').innerHTML = `<svg class=af-ico aria-hidden=true><use href=#af-file></use></svg> ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    const reader = new FileReader();
    reader.onload = function(e) { parseFileContent(e.target.result); };
    reader.readAsText(file);
}

function parseFileContent(content) {
    const stories = [];
    const flyerBlocks = content.split('---').filter(b => b.trim().length > 0);
    flyerBlocks.forEach((block, index) => {
        const lines = block.split('\n').filter(l => l.trim().length > 0);
        const story = { id: Date.now() + index, keywords: [] };
        lines.forEach(line => {
            if (line.startsWith('title:')) story.title = line.replace('title:', '').trim();
            else if (line.startsWith('description:')) story.previewDescription = line.replace('description:', '').trim();
            else if (line.startsWith('fullDescription:')) story.fullDescription = line.replace('fullDescription:', '').trim();
            else if (line.startsWith('date:')) story.date = line.replace('date:', '').trim();
            else if (line.startsWith('image:')) story.image = line.replace('image:', '').trim();
            else if (line.startsWith('continent:')) story.continent = line.replace('continent:', '').trim();
            else if (line.startsWith('category:')) story.category = line.replace('category:', '').trim();
            else if (line.startsWith('region:')) story.region = line.replace('region:', '').trim();
            else if (line.startsWith('keywords:')) story.keywords = line.replace('keywords:', '').split(',').map(k => k.trim());
        });
        story.previewDescription = story.previewDescription || (story.fullDescription ? story.fullDescription.substring(0, 150) + '...' : 'Nta bisobanuro');
        story.fullDescription = story.fullDescription || story.previewDescription;
        story.date = story.date || 'Tariki izwi';
        story.image = story.image || 'https://images.unsplash.com/photo-1544027993-37dbfe44362b?w=400';
        story.continent = story.continent || detectContinent(story.fullDescription);
        story.category = story.category || detectCategory(story.fullDescription);
        story.region = story.region || 'Ntaho igarukira';
        stories.push(story);
    });
    if (stories.length > 0) {
        clearStoryImages();
        extractedStories = stories;
        displayStoryPreviews(stories);
        alert(`✅ Twabonye inkuru ${stories.length} muri dosiye!`);
    }
}

// ==================== STORY EXTRACTION ====================
async function extractStories() {
    const extractBtn = document.getElementById('extractBtn');
    const originalText = extractBtn.innerHTML;
    const text = document.getElementById('historicalText').value.trim();
    if (!text) {
        alert('Andika inkuru mbere!');
        return;
    }
    // Stories already written in Kinyarwanda are kept word for word, so say so on the button
    const alreadyKinyarwanda = looksLikeKinyarwanda(text);
    extractBtn.innerHTML = `<i class="loading-spinner"></i> ${alreadyKinyarwanda ? 'Iratunganya...' : LOADING}`;
    extractBtn.disabled = true;
    try {
        const translatedText = alreadyKinyarwanda ? text : await translateLongText(text);
        const stories = [];
        const paragraphs = translatedText.split(/\n\s*\n/);
        paragraphs.forEach((paragraph, index) => {
            if (paragraph.length < 50) return;
            const sentences = paragraph.split(/[.!?]+/);
            const title = sentences[0].substring(0, 50) + (sentences[0].length > 50 ? '...' : '');
            stories.push({
                id: Date.now() + index,
                title: title,
                previewDescription: paragraph.substring(0, 150) + '...',
                fullDescription: paragraph,
                keywords: extractKeywords(paragraph),
                date: extractDate(paragraph) || "Tariki izwi",
                continent: detectContinent(paragraph),
                category: detectCategory(paragraph),
                region: extractRegion(paragraph),
                translated: !alreadyKinyarwanda
            });
        });
        clearStoryImages();
        extractedStories = stories;
        displayStoryPreviews(stories);
        if (stories.length === 0) alert(`⚠️ ${NO_STORIES}`);
        else alert(`✅ Inkuru ${stories.length} ${alreadyKinyarwanda ? KEPT_IN_KINYARWANDA : TRANSLATION_SUCCESS}`);
    } catch (error) {
        console.error('Translation error:', error);
        alert(TRANSLATION_FAILED);
    } finally {
        extractBtn.innerHTML = originalText;
        extractBtn.disabled = false;
    }
}

// ==================== HELPERS ====================
function extractKeywords(text) {
    const common = ['na','ya','mu','ku','ni','uko','kuko','cya','rya','muri','the','a','an','and','or'];
    const words = text.toLowerCase().split(/\W+/);
    const freq = {};
    words.forEach(w => { if (w.length > 3 && !common.includes(w)) freq[w] = (freq[w] || 0) + 1; });
    return Object.entries(freq).sort((a,b) => b[1]-a[1]).slice(0,5).map(e => e[0]);
}
function extractDate(text) {
    const m = text.match(/\b(17|18|19|20)\d{2}\b/);
    return m ? m[0] : null;
}
function extractRegion(text) {
    const regions = {
        'Rwanda': ['rwanda','kigali'],
        'Kenya': ['kenya','nairobi'],
        'Tanzaniya': ['tanzania','dar'],
        'Uganda': ['uganda','kampala']
    };
    const lower = text.toLowerCase();
    for (const [region, kws] of Object.entries(regions)) {
        if (kws.some(k => lower.includes(k))) return region;
    }
    return 'Afurika';
}
function detectContinent(text) {
    const ck = {
        'africa': ['africa','afurika','rwanda','kenya','tanzania','congo'],
        'asia': ['asia','aziya','china','japan','india'],
        'europe': ['europe','uburayi','france','germany','italy'],
        'north-america': ['amerika ya ruguru','usa','canada'],
        'south-america': ['amerika y\'epfo','brazil','peru'],
        'cosmic': ['ikirere','kwezi','izuba','inyenyeri','space','moon'],
        'worldwide': ['isi yose','world','global']
    };
    const lower = text.toLowerCase();
    for (const [c, kws] of Object.entries(ck)) {
        if (kws.some(k => lower.includes(k))) return c;
    }
    return 'worldwide';
}
function detectCategory(text) {
    const lower = text.toLowerCase();
    if (lower.includes('ikirere') || lower.includes('kwezi') || lower.includes('space')) return 'cosmic';
    if (lower.includes('afurika') || lower.includes('umugabane')) return 'continental';
    return 'worldwide';
}

function getContinentIcon(continent) {
    const icons = { 'africa':'africa','asia':'globe','europe':'globe','north-america':'globe','south-america':'globe','cosmic':'rocket','worldwide':'globe' };
    return AF.icon(icons[continent] || 'africa');
}
function getCategoryIcon(category) {
    const icons = { 'continental':'africa','cosmic':'rocket','worldwide':'globe' };
    return AF.icon(icons[category] || 'pin');
}

function getImageForStory(story) {
    const images = {
        africa: 'https://images.unsplash.com/photo-1590523277543-a94c2e4eb44b?w=400',
        cosmic: 'https://images.unsplash.com/photo-1541873676-a18131494184?w=400',
        default: 'https://images.unsplash.com/photo-1544027993-37dbfe44362b?w=400'
    };
    return images[story.continent] || images.default;
}

// ==================== DISPLAY STORY PREVIEWS ====================
function displayStoryPreviews(stories) {
    const previewDiv = document.getElementById('storyPreview');
    if (!previewDiv) return;
    if (stories.length === 0) {
        previewDiv.innerHTML = `<p>${NO_STORIES}</p>`;
        previewDiv.style.display = 'block';
        return;
    }
    let html = '<h3><svg class=af-ico aria-hidden=true><use href=#af-book></use></svg> Inkuru zabonetse (Zahinduwe mu Kinyarwanda):</h3>';
    stories.forEach((story, index) => {
        const isDuplicate = isDuplicateFlyer(story.title, story.fullDescription);
        const continentDisplay = CONTINENT_NAMES[story.continent] || story.continent;
        const categoryDisplay = CATEGORY_NAMES[story.category] || story.category;
        html += `
            <div style="background: white; padding: 20px; border-radius: 10px; margin-top: 15px; border: 1px solid #e0e0e0;">
                <h4 style="color: #2B5BFF;">${story.title} <span style="background:#3498db; color:white; padding:2px 10px; border-radius:15px; font-size:0.7rem;"><svg class=af-ico aria-hidden=true><use href=#af-africa></use></svg> Kinyarwanda</span></h4>
                <p style="margin: 10px 0;">${story.previewDescription}</p>
                <div style="display: flex; gap: 10px; flex-wrap: wrap; margin: 10px 0;">
                    ${(story.keywords || []).map(k => `<span style="background:#e0e0e0; padding:3px 12px; border-radius:20px; font-size:0.75rem;">#${k}</span>`).join('')}
                </div>
                <div style="display: flex; gap: 10px; margin-bottom: 10px; font-size:0.75rem;">
                    <span>${getContinentIcon(story.continent)} ${continentDisplay}</span>
                    <span>${getCategoryIcon(story.category)} ${categoryDisplay}</span>
                    ${story.region ? `<span><svg class=af-ico aria-hidden=true><use href=#af-pin></use></svg> ${story.region}</span>` : ''}
                </div>
                ${isDuplicate ? `<div style="color: #e74c3c; font-size:0.8rem;"><svg class=af-ico aria-hidden=true><use href=#af-warn></use></svg> ${DUPLICATE_WARNING}</div>` : ''}
                ${renderFlyerImageControls(index)}
                <div style="display: flex; gap: 10px; justify-content: flex-end; margin-top: 15px;">
                    <button onclick="openEditor(${index})" style="background:#3498db; color:white; border:none; padding:8px 20px; border-radius:25px; cursor:pointer;"><svg class=af-ico aria-hidden=true><use href=#af-pen></use></svg> ${EDIT_BUTTON}</button>
                    <button id="createFlyerBtn-${index}" onclick="generateFlyer(${index})" ${isDuplicate ? 'disabled' : ''} style="background:${isDuplicate ? '#ccc' : '#2ecc71'}; color:white; border:none; padding:8px 25px; border-radius:25px; cursor:${isDuplicate ? 'not-allowed' : 'pointer'};"><svg class=af-ico aria-hidden=true><use href=#af-palette></use></svg> <span id="createFlyerLabel-${index}">${isDuplicate ? ALREADY_EXISTS : CREATE_FLYER_BUTTON}</span></button>
                </div>
            </div>
        `;
    });
    previewDiv.innerHTML = html;
    previewDiv.style.display = 'block';
    stories.forEach((_, i) => updateStoryImagePreview(i));
}

// ==================== FLYER GENERATION ====================
let flyerCreateBusy = false;
async function generateFlyer(storyIndex) {
    if (flyerCreateBusy) return;   // block double-submit while a save is in flight
    flyerCreateBusy = true;
    const btn = document.getElementById(`createFlyerBtn-${storyIndex}`);
    const label = document.getElementById(`createFlyerLabel-${storyIndex}`);
    setBtnBusy(btn, true, label, `<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> ${CLOUD_SAVING}`);
    try {
        syncStoryImageFromUrlInput(storyIndex);
        const story = extractedStories[storyIndex];
        if (isDuplicateFlyer(story.title, story.fullDescription)) { alert(`⚠️ ${DUPLICATE_WARNING}!`); return; }
        const currentUser = getCurrentUser();
        const newFlyer = {
            id: 'flyer_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
            title: story.title,
            previewDescription: story.previewDescription,
            fullDescription: story.fullDescription,
            image: getStoryImageForIndex(storyIndex) || getImageForStory(story),
            date: story.date || "Tariki izwi",
            likes: 0, comments: [], knew: 0, didntKnow: 0,
            keywords: story.keywords || [],
            continent: story.continent || 'worldwide',
            category: story.category || 'worldwide',
            region: story.region || 'Ntaho igarukira',
            language: 'Kinyarwanda', translated: true,
            userId: currentUser.id,
            userName: currentUser.name || currentUser.email || 'Uwihitira',
            userType: currentUser.role || 'anonymous',
            createdAt: new Date().toISOString(),
            colorClass: getRandomColorClass(),
            style: globalFlyerStyle
        };
        flyersCollection.unshift(newFlyer);
        // Offload base64 picture to Storage (timeout-protected) so the DB payload stays small
        newFlyer.image = await uploadFlyerImageIfData(newFlyer);
        const ok = await saveFlyerToCloud(newFlyer);
        delete storyImageOverrides[storyIndex];
        updateCollectionCount();
        displayFlyers();
        showTab('collection');
        if (ok) showToast(CLOUD_SAVED, 'success');
        else showToast(CLOUD_SAVE_FAILED, 'warning', 6000);
    } catch (err) {
        console.error('generateFlyer failed:', err);
        showToast(CLOUD_SAVE_ERROR + err.message, 'error', 6000);
    } finally {
        setBtnBusy(btn, false, label);
        flyerCreateBusy = false;
    }
}

// ==================== EDITOR ====================
function openEditor(storyIndex) {
    const idx = storyIndex;
    currentEditingStory = { ...extractedStories[idx], index: idx };
    const modal = document.createElement('div');
    modal.id = 'editorModal';
    modal.style.cssText = `position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.8); display:flex; justify-content:center; align-items:center; z-index:2000;`;
    modal.innerHTML = `
        <div style="background:white; border-radius:20px; padding:30px; max-width:600px; width:90%; max-height:90vh; overflow-y:auto;">
            <h2 style="color:#2B5BFF;"><svg class=af-ico aria-hidden=true><use href=#af-pen></use></svg> Hindura Inkuru</h2>
            <div style="margin-bottom:15px;"><label>Umutwe:</label><input type="text" id="editTitle" value="${escapeHtml(currentEditingStory.title)}" style="width:100%; padding:10px; border-radius:10px;"></div>
            <div style="margin-bottom:15px;"><label>Incamake:</label><textarea id="editPreview" rows="3" style="width:100%; padding:10px; border-radius:10px;">${escapeHtml(currentEditingStory.previewDescription)}</textarea></div>
            <div style="margin-bottom:15px;"><label>Inkuru Yuzuye:</label><textarea id="editFull" rows="6" style="width:100%; padding:10px; border-radius:10px;">${escapeHtml(currentEditingStory.fullDescription)}</textarea></div>
            <div style="margin-bottom:15px;"><label>Itariki:</label><input type="text" id="editDate" value="${escapeHtml(currentEditingStory.date || '')}" style="width:100%; padding:10px;"></div>
            <div style="margin-bottom:15px;"><label>Akarere:</label><input type="text" id="editRegion" value="${escapeHtml(currentEditingStory.region || '')}" style="width:100%; padding:10px;"></div>
            <div style="margin-bottom:15px;"><label>Amagambo y'Ingenzi:</label><input type="text" id="editKeywords" value="${(currentEditingStory.keywords || []).join(', ')}" style="width:100%; padding:10px;"></div>
            ${renderFlyerImageControls(idx)}
            <div style="display:flex; gap:15px; justify-content:flex-end; margin-top:20px;">
                <button id="editorCancelButton" onclick="closeEditor()" style="background:#95a5a6; color:white; border:none; padding:10px 25px; border-radius:25px;">Guhagarika</button>
                <button id="editorSaveButton" onclick="saveEditedStory()" style="background:#2ecc71; color:white; border:none; padding:10px 25px; border-radius:25px;">Kubika</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    updateStoryImagePreview(idx);
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text == null ? '' : text;
    return div.innerHTML;
}

function closeEditor() {
    const savedIndex = currentEditingStory?.index;
    const modal = document.getElementById('editorModal');
    if (modal) modal.remove();
    currentEditingStory = null;
    if (savedIndex != null && extractedStories.length) displayStoryPreviews(extractedStories);
}

let storySaving = false;
async function saveEditedStory() {
    if (!currentEditingStory || storySaving) return;   // ignore re-entry while saving
    storySaving = true;
    const storyIndexToClear = currentEditingStory.index;
    const btn = document.getElementById('editorSaveButton');
    setBtnBusy(btn, true, btn, `<svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> ${CLOUD_SAVING}`);
    try {
        syncStoryImageFromUrlInput(currentEditingStory.index);
        const currentUser = getCurrentUser();
        const editedStory = {
            id: 'flyer_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
            title: document.getElementById('editTitle').value.trim(),
            previewDescription: document.getElementById('editPreview').value.trim(),
            fullDescription: document.getElementById('editFull').value.trim(),
            date: document.getElementById('editDate').value.trim() || "Tariki izwi",
            region: document.getElementById('editRegion').value.trim() || "Ntaho igarukira",
            keywords: document.getElementById('editKeywords').value.split(',').map(k => k.trim()).filter(k => k),
            continent: currentEditingStory.continent || 'worldwide',
            category: currentEditingStory.category || 'worldwide',
            image: getStoryImageForIndex(currentEditingStory.index) || getImageForStory(currentEditingStory),
            likes: 0, comments: [], knew: 0, didntKnow: 0,
            language: 'Kinyarwanda', translated: true,
            createdAt: new Date().toISOString(),
            userId: currentUser.id,
            userName: currentUser.name || currentUser.email || 'Uwihitira',
            userType: currentUser.role || 'anonymous',
            colorClass: getRandomColorClass(),
            style: globalFlyerStyle
        };
        if (isDuplicateFlyer(editedStory.title, editedStory.fullDescription)) {
            alert(`⚠️ ${DUPLICATE_WARNING}!`);
            return;
        }
        flyersCollection.unshift(editedStory);
        // Offload base64 picture to Storage (timeout-protected) before saving the row
        editedStory.image = await uploadFlyerImageIfData(editedStory);
        const ok = await saveFlyerToCloud(editedStory);
        cacheFlyers(flyersCollection);
        delete storyImageOverrides[storyIndexToClear];
        closeEditor();
        updateCollectionCount();
        showTab('collection');
        displayFlyers();
        if (ok) showToast(CLOUD_SAVED, 'success');
        else showToast(CLOUD_SAVE_FAILED, 'warning', 6000);
    } catch (err) {
        // Any unexpected failure surfaces as a message instead of a frozen modal
        console.error('saveEditedStory failed:', err);
        showToast(CLOUD_SAVE_ERROR + err.message, 'error', 6000);
    } finally {
        setBtnBusy(btn, false, btn);
        storySaving = false;
    }
}

// ==================== COLLECTION FUNCTIONS ====================
function showTab(tabName) {
    const gen = document.getElementById('generatorTab');
    const col = document.getElementById('collectionTab');
    if (gen) gen.style.display = tabName === 'generator' ? 'block' : 'none';
    if (col) col.style.display = tabName === 'collection' ? 'block' : 'none';
    const tg = document.getElementById('tabGenerator');
    const tc = document.getElementById('tabCollection');
    if (tg) tg.classList.toggle('active', tabName === 'generator');
    if (tc) tc.classList.toggle('active', tabName === 'collection');
    if (tabName === 'collection') displayFlyers();
}

function updateCollectionCount() {
    const el = document.getElementById('collectionCount');
    if (el) el.textContent = flyersCollection.length;
}

function filterByContinent(continent) {
    currentFilters.continent = continent;
    displayFlyers();
    updateActiveFilters();
}

function filterByCategory(category) {
    currentFilters.category = category;
    displayFlyers();
    updateActiveFilters();
}

function sortBy(sortType) {
    currentFilters.sort = sortType;
    const names = { 'newest':'Ibiheruka','oldest':'Ibya Kera','most-liked':'Byakunzwe Cyane','most-commented':'Byaganweho Cyane' };
    const el = document.getElementById('selectedSort');
    if (el) el.textContent = names[sortType] || 'Ibiheruka';
    displayFlyers();
}

function clearAllFilters() {
    currentFilters = { continent:'all', category:'all', sort:'newest', search:'' };
    const el = document.getElementById('searchInput');
    if (el) el.value = '';
    displayFlyers();
    updateActiveFilters();
}

function updateActiveFilters() {
    const div = document.getElementById('activeFilters');
    if (!div) return;
    const filters = [];
    if (currentFilters.continent !== 'all') filters.push(`Umugabane: ${CONTINENT_NAMES[currentFilters.continent]}`);
    if (currentFilters.category !== 'all') filters.push(`Icyiciro: ${CATEGORY_NAMES[currentFilters.category]}`);
    if (currentFilters.search) filters.push(`Ushaka: "${currentFilters.search}"`);
    div.style.display = filters.length ? 'block' : 'none';
    div.innerHTML = filters.length ? `<div style="display:flex; gap:8px; flex-wrap:wrap;">${filters.map(f => `<span style="background:linear-gradient(135deg, rgba(43,91,255,0.55), rgba(140,180,255,0.28)); color:white; padding:4px 12px; border-radius:8px; font-size:0.75rem; font-weight:700; border:1px solid rgba(255,255,255,0.30); box-shadow:inset 0 1px 0 rgba(255,255,255,0.40), 0 4px 12px rgba(6,16,66,0.28); backdrop-filter:blur(6px);">${f}</span>`).join('')}</div>` : '';
}

function isDuplicateFlyer(title, fullDescription) {
    const normTitle = (title || '').toLowerCase().trim();
    const normDesc = (fullDescription || '').toLowerCase().trim().substring(0, 100);
    if (!normTitle && !normDesc) return false;
    return flyersCollection.some(f => {
        const fTitle = (f.title || '').toLowerCase().trim();
        const fDesc = (f.fullDescription || '').toLowerCase().trim().substring(0, 100);
        if (normTitle && fTitle === normTitle) return true;
        if (normTitle && fTitle && Math.abs(fTitle.length - normTitle.length) < 5 &&
            (fTitle.includes(normTitle) || normTitle.includes(fTitle))) return true;
        if (normDesc && fDesc && fDesc === normDesc) return true;
        return false;
    });
}

// ==================== INTERACTION ====================
function toggleFlyerExpansion(id, e) {
    e.stopPropagation();
    if (e.target.closest('.interaction-btn') || e.target.closest('.comment-input button')) return;
    const k = flyerIdKey(id);
    expandedFlyers.has(k) ? expandedFlyers.delete(k) : expandedFlyers.add(k);
    displayFlyers();
}

async function handleLike(id, e) {
    e.stopPropagation();
    const k = flyerIdKey(id);
    if (sessionInteractions.liked.has(k)) return;
    const flyer = flyersCollection.find(f => flyerIdKey(f.id) === k);
    if (flyer) {
        flyer.likes = (flyer.likes || 0) + 1;
        sessionInteractions.liked.add(k);
        await saveFlyerToCloud(flyer);
        displayFlyers();
    }
}
// ==================== SHARE FLYER ====================
function b64uEncode(str) {
    return btoa(unescape(encodeURIComponent(str)))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ==================== SHARE FLYER ====================
function slugifyFlyerTitle(text) {
    return String(text || 'flyer')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
}

// The sheet puts a picture above the created link, because a bare URL carries nothing
// in WhatsApp or SMS. Either a render of the flyer card (painted on canvas in the same
// poster language the collection uses) or the story's own image, and the same picture is
// attached to the native share wherever the app accepts files.
const SHARE_CARD = { w: 1000, h: 800, img: 500, r: 26 };
const shareSheet = {
    flyer: null, url: '', mode: 'card',
    img: null, blob: null, objUrl: '', file: null, tainted: false, token: 0
};

function shareLinkFor(flyer) {
    const shortId = String(flyer.id).slice(0, 8);
    const slug = slugifyFlyerTitle(flyer.title);
    return `${window.location.origin}/f/${slug}-${shortId}`;
}

function isShareSheetOpen() {
    const sheet = document.getElementById('shareSheet');
    return !!sheet && sheet.style.display !== 'none' && sheet.style.display !== '';
}

async function shareFlyer(flyerId, event) {
    if (event) event.stopPropagation();

    const flyer = flyersCollection.find(f => String(f.id) === String(flyerId));
    if (!flyer) return alert('Flyer ntibonetse!');

    // Without the sheet markup (an older page) fall back to sharing the link alone
    if (!document.getElementById('shareSheet')) return shareFlyerLinkOnly(flyer);

    if (shareSheet.objUrl) URL.revokeObjectURL(shareSheet.objUrl);
    shareSheet.flyer = flyer;
    shareSheet.url = shareLinkFor(flyer);
    shareSheet.img = null;
    shareSheet.blob = null;
    shareSheet.objUrl = '';
    shareSheet.file = null;
    shareSheet.tainted = false;

    const link = document.getElementById('shareLinkInput');
    if (link) link.value = shareSheet.url;
    const note = document.getElementById('sharePictureNote');
    if (note) { note.hidden = true; note.textContent = ''; }

    document.getElementById('shareSheet').style.display = 'flex';
    renderSharePicture();
}

async function shareFlyerLinkOnly(flyer) {
    const shareUrl = shareLinkFor(flyer);

    // 1. Native share on mobile
    if (navigator.share) {
        try {
            await navigator.share({
                title: flyer.title,
                text: flyer.previewDescription || 'Reba iyi nkuru kuri TURABIMENYE!',
                url: shareUrl
            });
            return;
        } catch (err) {
            if (err && err.name === 'AbortError') return;
        }
    }

    // 2. Fallback: copy to clipboard
    try {
        await navigator.clipboard.writeText(shareUrl);
        alert('✅ Link yakopiwe!\n\n' + shareUrl);
    } catch {
        prompt('Kopiye iyi link:', shareUrl);
    }
}

function hideShareSheet(event) {
    if (event) event.stopPropagation();
    const sheet = document.getElementById('shareSheet');
    if (sheet) sheet.style.display = 'none';
}

async function setShareMode(mode) {
    if (shareSheet.mode === mode) return;
    shareSheet.mode = mode;
    const card = document.getElementById('shareModeCard');
    const story = document.getElementById('shareModeStory');
    if (card) card.classList.toggle('is-on', mode === 'card');
    if (story) story.classList.toggle('is-on', mode === 'story');
    await renderSharePicture();
}

function setShareNote(text) {
    const note = document.getElementById('sharePictureNote');
    if (!note) return;
    note.textContent = text || '';
    note.hidden = !text;
}

/** Waits for a picture without ever hanging: a dead host simply returns null. */
function decodeShareImage(src, crossOrigin) {
    return new Promise((resolve) => {
        const img = new Image();
        if (crossOrigin) img.crossOrigin = crossOrigin;
        let settled = false;
        const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
        img.onload = () => finish(img);
        img.onerror = () => finish(null);
        img.src = src;
        setTimeout(() => finish(null), 12000);
    });
}

/**
 * Loads the story picture so a canvas drawn with it stays exportable: a blob fetch first
 * (an object URL is same-origin, so the canvas is never tainted), then a CORS <img>, then
 * a plain <img> — which still paints, but the caller is told exporting will be refused.
 */
async function loadShareImage(src) {
    if (!src) return { img: null, blob: null, objUrl: '', tainted: false };
    try {
        const res = await fetch(src, { mode: 'cors', credentials: 'omit' });
        if (res.ok) {
            const blob = await res.blob();
            if (blob && blob.type && blob.type.startsWith('image/')) {
                const objUrl = URL.createObjectURL(blob);
                const img = await decodeShareImage(objUrl, null);
                if (img) return { img, blob, objUrl, tainted: false };
                URL.revokeObjectURL(objUrl);
            }
        }
    } catch (err) {
        console.warn('📷 Share picture could not be fetched:', err.message);
    }
    const cors = await decodeShareImage(src, 'anonymous');
    if (cors) return { img: cors, blob: null, objUrl: '', tainted: false };
    const plain = await decodeShareImage(src, null);
    return { img: plain, blob: null, objUrl: '', tainted: !!plain };
}

function shareRgb(css) {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css || '');
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [20, 40, 110];
}

function shareFileName(flyer, suffix, type) {
    const base = slugifyFlyerTitle((flyer && flyer.title) || 'turabimenye') || 'turabimenye';
    const ext = /png/i.test(type || '') ? 'png' : 'jpg';
    return `${base}${suffix}.${ext}`;
}

function canvasToShareFile(canvas, name) {
    return new Promise((resolve) => {
        try {
            canvas.toBlob((blob) => {
                if (!blob) return resolve(null);
                resolve(new File([blob], name, { type: blob.type || 'image/jpeg' }));
            }, 'image/jpeg', 0.92);
        } catch (err) {
            // SecurityError: a cross-origin picture without CORS tainted the canvas
            console.warn('📷 Share card could not be exported:', err.message);
            resolve(null);
        }
    });
}

/** Draws the flyer card as a shareable poster: picture, coloured title zone, frame, screws. */
function paintShareCard(canvas, flyer, img) {
    const W = SHARE_CARD.w, H = SHARE_CARD.h, IH = SHARE_CARD.img, R = SHARE_CARD.r;
    const ctx = canvas.getContext('2d');
    canvas.width = W;
    canvas.height = H;
    ctx.clearRect(0, 0, W, H);

    const zone = wallCardZone(flyer);
    wallRoundRect(ctx, 0.5, 0.5, W - 1, H - 1, R);
    ctx.save();
    ctx.clip();

    ctx.fillStyle = zone.bottom;
    ctx.fillRect(0, 0, W, H);

    if (img && img.width && img.height) {
        // Cover-crop into the 16:9 window, the same framing the cards wear
        const scale = Math.max(W / img.width, IH / img.height);
        const dw = img.width * scale, dh = img.height * scale;
        ctx.drawImage(img, (W - dw) / 2, (IH - dh) / 2, dw, dh);
    } else {
        const ph = ctx.createLinearGradient(0, 0, W, IH);
        ph.addColorStop(0, zone.top);
        ph.addColorStop(1, zone.bottom);
        ctx.fillStyle = ph;
        ctx.fillRect(0, 0, W, IH);
        ctx.fillStyle = 'rgba(6,10,34,0.42)';
        ctx.fillRect(0, 0, W, IH);
    }

    const band = ctx.createLinearGradient(0, IH, W, H);
    band.addColorStop(0, zone.top);
    band.addColorStop(1, zone.bottom);
    ctx.fillStyle = band;
    ctx.fillRect(0, IH, W, H - IH);
    ctx.fillStyle = 'rgba(6,10,34,0.34)';
    ctx.fillRect(0, IH, W, 2);

    // Title, then the date/continent line, in the tone wallCardZone measured for AA
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = zone.shadow;
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = zone.ink;
    ctx.font = '800 46px "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif';
    const lines = wallTitleLines(ctx, flyer.title, W - 110, 2);
    lines.forEach((t, i) => ctx.fillText(t, 55, IH + 66 + i * 56));

    const continent = CONTINENT_NAMES[flyer.continent] || flyer.continent || '';
    const meta = [flyer.date, continent].filter(Boolean).join('  •  ');
    ctx.font = '600 27px "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif';
    ctx.fillText(meta, 55, IH + 66 + lines.length * 56 + 16);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Brand seal plus the link, so the picture alone still leads back to the story
    const sealY = H - 76, link = shareSheet.url.replace(/^https?:\/\//, '');
    ctx.font = '800 26px "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif';
    const brand = 'TURABIMENYE!';
    const bw = ctx.measureText(brand).width + 40;
    ctx.fillStyle = 'rgba(9,22,66,0.58)';
    wallRoundRect(ctx, 55, sealY - 26, bw, 52, 26);
    ctx.fill();
    ctx.fillStyle = '#FEEB00';
    ctx.fillText(brand, 75, sealY + 1);

    ctx.textAlign = 'right';
    ctx.font = '600 25px "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = zone.ink === '#ffffff' ? 'rgba(255,255,255,0.82)' : 'rgba(13,16,32,0.72)';
    const maxLink = W - 110 - bw;
    let shown = link;
    while (ctx.measureText(shown).width > maxLink && shown.length > 12) shown = shown.slice(0, -2);
    if (shown !== link) shown = shown.slice(0, -1) + '…';
    ctx.fillText(shown, W - 55, sealY + 1);
    ctx.textAlign = 'left';

    // The glass frame rings and its sheen, kept on the picture so the band keeps its contrast
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    wallRoundRect(ctx, 1, 1, W - 2, H - 2, R);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.11)';
    wallRoundRect(ctx, 6, 6, W - 12, H - 12, R - 4);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    wallRoundRect(ctx, 9, 9, W - 18, H - 18, R - 6);
    ctx.stroke();
    const sheen = ctx.createLinearGradient(0, 0, W * 0.6, IH);
    sheen.addColorStop(0, 'rgba(255,255,255,0.30)');
    sheen.addColorStop(0.34, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(0.60, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.14)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, IH);
    ctx.restore();

    const r = 15, inset = 18;
    wallDrawScrew(ctx, inset + r, inset + r, r);
    wallDrawScrew(ctx, W - inset - r, inset + r, r);
    wallDrawScrew(ctx, inset + r, H - inset - r, r);
    wallDrawScrew(ctx, W - inset - r, H - inset - r, r);
}

async function renderSharePicture() {
    const flyer = shareSheet.flyer;
    if (!flyer) return;
    const canvas = document.getElementById('shareCardCanvas');
    const picture = document.getElementById('shareStoryImg');
    const token = ++shareSheet.token;
    shareSheet.file = null;

    if (!shareSheet.img) {
        setShareNote('Ifoto irimo izerwa…');
        const loaded = await loadShareImage(normalizeFlyerImage(flyer.image, flyer));
        if (token !== shareSheet.token) return;
        shareSheet.img = loaded.img;
        shareSheet.blob = loaded.blob;
        shareSheet.objUrl = loaded.objUrl;
        shareSheet.tainted = loaded.tainted;
    }

    if (shareSheet.mode === 'story') {
        if (canvas) canvas.hidden = true;
        if (picture) {
            picture.hidden = !shareSheet.img;
            if (shareSheet.img) picture.src = shareSheet.img.src;
        }
        setShareNote(shareSheet.img ? '' : 'Iyi nkuru nta foto y\'umwimerere ifite — koresha "Ikarita."');
        if (shareSheet.blob) {
            shareSheet.file = new File([shareSheet.blob], shareFileName(flyer, '', shareSheet.blob.type),
                { type: shareSheet.blob.type || 'image/jpeg' });
        }
        return;
    }

    if (picture) picture.hidden = true;
    if (canvas) {
        canvas.hidden = false;
        paintShareCard(canvas, flyer, shareSheet.img);
        if (shareSheet.tainted) {
            setShareNote('Iyi foto yava ku rundi rubuga, ntishobora kubikwa hano — sangiza link gusa.');
        } else {
            setShareNote(shareSheet.img ? '' : 'Iyi nkuru nta foto — ikarita yanditse gusa.');
            const file = await canvasToShareFile(canvas, shareFileName(flyer, '-turabimenye', 'image/jpeg'));
            if (token === shareSheet.token) shareSheet.file = file;
        }
    }
}

/**
 * Reads the cached File straight away: awaiting a fetch inside the click would burn the
 * user activation Web Share needs, and the share would then be refused.
 */
async function shareSheetSend(btn) {
    const flyer = shareSheet.flyer;
    if (!flyer) return;
    const label = btn ? btn.querySelector('.ss-label') : null;
    const back = label ? label.textContent : '';
    const payload = {
        title: flyer.title || 'TURABIMENYE!',
        text: `${flyer.previewDescription || 'Reba iyi nkuru kuri TURABIMENYE!'}\n\n${shareSheet.url}`,
        url: shareSheet.url
    };
    const file = shareSheet.file;

    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
            await navigator.share({ ...payload, files: [file] });
            showToast('✅ Byasangiwe n\'ifoto!', 'success');
            return;
        } catch (err) {
            if (err && err.name === 'AbortError') return;
            console.warn('🔗 Share with file failed:', err.message);
        }
    } else if (navigator.share) {
        try {
            await navigator.share(payload);
            return;
        } catch (err) {
            if (err && err.name === 'AbortError') return;
        }
    }

    // Desktop without Web Share: the link goes to the clipboard, the picture is one click away
    if (label) { label.textContent = 'Birategura…'; }
    const copied = await copyTextToClipboard(shareSheet.url);
    if (label) label.textContent = back;
    showToast(copied
        ? (file ? '📄 Link yakopiwe. Kanda "Bika ifoto" kugira ngo uyiohereze kumwe.' : '📄 Link yakopiwe!')
        : '⚠️ Kopiye iyi link mu buryo bw\'intoki.', 'info', 6000);
}

async function copyTextToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (err) {
        const input = document.getElementById('shareLinkInput');
        if (input) { input.focus(); input.select(); }
        try {
            return !!(document.execCommand && document.execCommand('copy'));
        } catch {
            return false;
        }
    }
}

async function copyShareSheetLink(btn) {
    const input = document.getElementById('shareLinkInput');
    const text = input ? input.value : shareSheet.url;
    const ok = await copyTextToClipboard(text);
    const label = btn ? btn.querySelector('.ss-label') : null;
    if (!ok) return prompt('Kopiye iyi link:', text);
    if (label) {
        const back = label.textContent;
        label.textContent = 'Byakopiwe!';
        setTimeout(() => { label.textContent = back; }, 1800);
    }
    showToast('✅ Link yakopiwe.', 'success');
}

async function downloadShareSheetImage() {
    const flyer = shareSheet.flyer;
    if (!flyer) return;
    // Card mode builds the file while the sheet paints; story mode may still need one fetch
    let file = shareSheet.file;
    if (!file && shareSheet.mode === 'story' && shareSheet.blob) {
        file = new File([shareSheet.blob], shareFileName(flyer, '', shareSheet.blob.type),
            { type: shareSheet.blob.type || 'image/jpeg' });
    }
    if (!file) {
        return showToast('⚠️ Nta foto iboneka hano — sangiza link gusa.', 'error');
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('💾 Ifoto yabitswe.', 'success');
}

async function handleKnew(id, e) {
    e.stopPropagation();
    const k = flyerIdKey(id);
    if (sessionInteractions.knew.has(k)) return;
    const flyer = flyersCollection.find(f => flyerIdKey(f.id) === k);
    if (flyer) {
        flyer.knew = (flyer.knew || 0) + 1;
        sessionInteractions.knew.add(k);
        await saveFlyerToCloud(flyer);
        displayFlyers();
    }
}

async function handleDidntKnow(id, e) {
    e.stopPropagation();
    const k = flyerIdKey(id);
    if (sessionInteractions.didntKnow.has(k)) return;
    const flyer = flyersCollection.find(f => flyerIdKey(f.id) === k);
    if (flyer) {
        flyer.didntKnow = (flyer.didntKnow || 0) + 1;
        sessionInteractions.didntKnow.add(k);
        await saveFlyerToCloud(flyer);
        displayFlyers();
    }
}

function toggleComments(id, e) {
    e.stopPropagation();
    const k = flyerIdKey(id);
    expandedComments.has(k) ? expandedComments.delete(k) : expandedComments.add(k);
    displayFlyers();
}

async function addComment(id, e) {
    e.stopPropagation();
    const input = document.getElementById(`comment-input-${id}`);
    if (!input) return;
    const text = input.value.trim();
    if (text) {
        const flyer = flyersCollection.find(f => String(f.id) === String(id));
        if (flyer) {
            if (!flyer.comments) flyer.comments = [];
            flyer.comments.push({
                author: getCurrentUser().name || "Uwihitira",
                text: text,
                time: new Date().toLocaleTimeString()
            });
            input.value = '';
            await saveFlyerToCloud(flyer);
            displayFlyers();
        }
    }
}

// ==================== DISPLAY FLYERS ====================
function displayFlyers() {
    let filtered = [...flyersCollection];
    if (currentFilters.search) {
        const s = currentFilters.search.toLowerCase();
        filtered = filtered.filter(f => f.title.toLowerCase().includes(s) || (f.previewDescription && f.previewDescription.toLowerCase().includes(s)));
    }
    if (currentFilters.continent !== 'all') filtered = filtered.filter(f => f.continent === currentFilters.continent);
    if (currentFilters.category !== 'all') filtered = filtered.filter(f => f.category === currentFilters.category);
    switch (currentFilters.sort) {
        case 'newest': filtered.sort((a,b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)); break;
        case 'oldest': filtered.sort((a,b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)); break;
        case 'most-liked': filtered.sort((a,b) => (b.likes || 0) - (a.likes || 0)); break;
        case 'most-commented': filtered.sort((a,b) => (b.comments?.length || 0) - (a.comments?.length || 0)); break;
    }
    const grid = document.getElementById('flyersGrid');
    if (!grid) return;
    flyerCloudList = filtered;
    if (!filtered.length) {
        grid.className = 'flyers-grid';
        grid.innerHTML = `<div class="no-results"><svg class=af-ico aria-hidden=true><use href=#af-file></use></svg> ${NO_RESULTS}</div>`;
        return;
    }
    if (flyerViewMode === 'cloud') {
        renderFlyerCloud(grid, filtered);
    } else if (flyerViewMode === 'wall') {
        renderFlyerWall(grid, filtered);
    } else {
        destroyFlyerWall();
        focusedFlyerId = null;
        grid.className = 'flyers-grid';
        grid.innerHTML = filtered.map((f, i) => createFlyerCard(f, i)).join('');
    }
}

// Four 3D corner screws painted on every flyer card, like the mounted-poster
// design reference (image_238ef3df). Decorative only, so CSS ignores pointer events.
const FLYER_SCREWS_HTML = '<span class="flyer-screw fs-tl"></span>' +
    '<span class="flyer-screw fs-tr"></span>' +
    '<span class="flyer-screw fs-bl"></span>' +
    '<span class="flyer-screw fs-br"></span>';

function createFlyerCard(f, displayIndex) {
    const k = flyerIdKey(f.id);
    const exp = expandedFlyers.has(k);
    const comExp = expandedComments.has(k);
    const liked = sessionInteractions.liked.has(k);
    const knew = sessionInteractions.knew.has(k);
    const didnt = sessionInteractions.didntKnow.has(k);
    const imageUrl = normalizeFlyerImage(f.image, f);
    const continentDisplay = CONTINENT_NAMES[f.continent] || f.continent;
    const flyerNumber = displayIndex + 1;
    if (!f.colorClass) f.colorClass = getRandomColorClass();
    const flyerStyle = f.style || globalFlyerStyle;
    const styleClass = `flyer-style-${flyerStyle}`;
    return `
        <div class="flyer-card ${exp ? 'expanded' : ''} ${styleClass} ${f.colorClass}" onclick="toggleFlyerExpansion('${f.id}', event)" style="position: relative;">
            ${FLYER_SCREWS_HTML}
            <div class="flyer-number-tag" style="position: absolute; top: -8px; right: -8px; width: 38px; height: 38px; background: #FEEB00; color: #2B5BFF; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 1rem; font-weight: bold; box-shadow: 0 2px 6px rgba(0,0,0,0.25); z-index: 10; border: 2px solid #ffffff;">
                ${flyerNumber}
            </div>
            <div class="flyer-image">
                <img class="flyer-image-photo" src="${imageUrl}" alt="" loading="lazy">
                <div class="flyer-image-badge" style="position: absolute; bottom: 6px; left: 6px; background: rgba(0,0,0,0.5); padding: 2px 6px; border-radius: 10px; color: white; font-size: 0.55rem; font-weight: 500; z-index: 5; backdrop-filter: blur(2px);">
                    ${getContinentIcon(f.continent)} ${continentDisplay}
                </div>
            </div>
            <div class="flyer-content" style="padding: 12px;">
                <h3 class="flyer-title" style="margin-bottom: 6px; font-size: 0.95rem; padding-right: 25px;">
                    ${f.title}
                    <span class="translation-badge" style="background: #3498db; color: white; padding: 2px 6px; border-radius: 12px; font-size: 0.55rem; margin-left: 6px;"><svg class=af-ico aria-hidden=true><use href=#af-africa></use></svg> Kinyarwanda</span>
                    <span class="expand-icon" style="cursor: pointer; float: right; font-size: 0.7rem;">${exp ? '<svg class=af-ico aria-hidden=true><use href=#af-chev-up></use></svg>' : '<svg class=af-ico aria-hidden=true><use href=#af-chev-down></use></svg>'}</span>
                </h3>
                ${exp ?
                    `<div class="flyer-description-full" style="margin-bottom: 10px; line-height: 1.4; font-size: 0.8rem;">${f.fullDescription || f.previewDescription}</div>` :
                    `<div class="flyer-description-preview" style="margin-bottom: 10px; font-size: 0.8rem;">${f.previewDescription || (f.fullDescription ? f.fullDescription.substring(0, 100) + '...' : 'Nta bisobanuro')}<div class="read-more-hint" style="color: #999; font-size: 0.6rem; margin-top: 3px;">${CLICK_TO_READ}</div></div>`
                }
                <div class="flyer-metadata" style="display: flex; gap: 10px; font-size: 0.65rem; color: #666; margin-bottom: 8px;">
                    <span><svg class=af-ico aria-hidden=true><use href=#af-calendar></use></svg> ${f.date}</span>
                </div>
                <div class="interaction-bar" style="display: flex; gap: 6px; flex-wrap: wrap;">
                    <button class="interaction-btn ${liked ? 'liked' : ''}" onclick="handleLike('${f.id}', event)" ${liked ? 'disabled' : ''}><span class="btn-ico"><svg class="ico" viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 1 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/></svg></span> ${f.likes || 0}</button>
                    <button class="interaction-btn" onclick="toggleComments('${f.id}', event)"><span class="btn-ico"><svg class="ico" viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.3 8.9 8.9 0 0 1-4-.9L3 20.5l1.6-4.4A8.3 8.3 0 0 1 3.5 11.5 8.4 8.4 0 0 1 12 3.2a8.4 8.4 0 0 1 9 8.3z"/></svg></span> ${f.comments?.length || 0}</button>
                    <button class="interaction-btn ${knew ? 'knew-active' : ''}" onclick="handleKnew('${f.id}', event)" ${knew ? 'disabled' : ''}><span class="btn-ico"><svg class="ico" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg></span> ${f.knew || 0}</button>
                    <button class="interaction-btn ${didnt ? 'didntknow-active' : ''}" onclick="handleDidntKnow('${f.id}', event)" ${didnt ? 'disabled' : ''}><span class="btn-ico"><svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span> ${f.didntKnow || 0}</button>
                    <button class="interaction-btn" onclick="shareFlyer('${f.id}', event)" title="Sangiza iyi nkuru"><span class="btn-ico"><svg class="ico" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg></span> Sangiza</button>
                </div>
                ${comExp ? `
                    <div class="comments-section" onclick="event.stopPropagation()" style="margin-top: 10px; border-top: 1px solid #eee; padding-top: 8px;">
                        <div class="comment-input" style="display: flex; gap: 5px;">
                            <input type="text" id="comment-input-${f.id}" placeholder="${ADD_COMMENT_PLACEHOLDER}" style="flex: 1; padding: 5px 8px; border-radius: 20px; border: 1px solid #ddd; font-size: 0.7rem;">
                            <button onclick="addComment('${f.id}', event)" style="padding: 5px 12px; cursor: pointer; font-size: 0.65rem;">${POST_BUTTON}</button>
                        </div>
                        <div class="comment-list" style="margin-top: 6px; max-height: 100px; overflow-y: auto;">
                            ${(f.comments || []).map(c => `<div style="padding: 4px 0; border-bottom: 1px solid #f0f0f0; font-size: 0.65rem;"><strong>${c.author}</strong>: ${c.text} <span style="color:#999; font-size:0.55rem;">${c.time}</span></div>`).join('')}
                        </div>
                    </div>
                ` : ''}
                <div class="flyer-references" data-refs-for="${f.id}" onclick="event.stopPropagation()">
    <button type="button"
            class="flyer-references-toggle"
            aria-expanded="false"
            onclick="toggleReferences('${f.id}', ${JSON.stringify(f.title).replace(/"/g, '&quot;')}, event)">
        <span class="flyer-references-icon"><svg class=af-ico aria-hidden=true><use href=#af-pots></use></svg></span>
        <span class="flyer-references-label">Ibihamya</span>
        <span class="flyer-references-caret"><svg class=af-ico aria-hidden=true><use href=#af-chev-down></use></svg></span>
    </button>
    <div class="flyer-references-body"></div>
</div>
            </div>
        </div>
    `;
}
// ==================== FLYER STACKS (piles + mouse-wheel rotation) ====================
// Deterministic per-flyer randomness so a story keeps its tilt across
// re-renders (filters, likes, colour refresh) instead of jumping around.
function seededRandom(seed) {
    let h = 2166136261 >>> 0;
    const s = String(seed);
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return function () {
        h = (h + 0x6D2B79F5) >>> 0;
        let t = Math.imul(h ^ (h >>> 15), 1 | h);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// How many flyers a single pile holds before a new pile starts next to it.
const STACK_CAPACITY = 7;
let stackRotations = {};      // pile index -> position of the visible card
let activeStackIndex = 0;     // pile the arrow keys turn
let cloudWheelLock = 0;       // throttles one wheel notch = one card

function computeStackLayout(list, canvasWidth) {
    const perRow = canvasWidth < 430 ? 1 : (canvasWidth < 720 ? 2 : (canvasWidth < 1100 ? 3 : 4));
    const lane = canvasWidth / perRow;
    const tileW = Math.round(Math.max(140, Math.min(250, lane * 0.62)));
    const tileH = Math.round(tileW * 1.18);
    const stacks = [];

    for (let start = 0; start < list.length; start += STACK_CAPACITY) {
        const si = stacks.length;
        const r = seededRandom('pile-' + si);
        const lean = +((r() - 0.5) * 6).toFixed(2);          // the whole pile leans slightly
        const items = [];
        const end = Math.min(start + STACK_CAPACITY, list.length);
        for (let i = start; i < end; i++) {
            const rr = seededRandom(list[i].id || ('p' + si + '-' + i));
            const d = i - start;
            items.push({
                f: list[i],
                index: i,
                d: d,
                w: tileW,
                h: tileH,
                dx: Math.round((rr() - 0.5) * 8),            // hand-scattered card inside the pile
                dy: Math.round((rr() - 0.5) * 6),
                rot: +((rr() - 0.5) * 3 + lean + d * 0.35).toFixed(2)
            });
        }
        stacks.push({
            items: items,
            dur: +(9 + r() * 5).toFixed(2),
            del: +(-r() * 6).toFixed(2),
            fade: +(si * 0.05).toFixed(2)
        });
    }

    return { perRow, tileW, tileH, stacks };
}

function getStackEl(si) {
    return document.querySelector('.flyer-cloud .flyer-stack[data-stack="' + si + '"]');
}

/**
 * Re-layer one pile: card `p` sits at depth (p - rotation), so turning the
 * wheel only moves which card is depth 0 (the readable, clickable one).
 */
function applyStackOrder(si, rotation) {
    const stack = getStackEl(si);
    if (!stack) return;
    const tiles = stack.querySelectorAll('.flyer-tile');
    const n = tiles.length;
    if (!n) return;
    const rot = ((rotation % n) + n) % n;
    stackRotations[si] = rot;

    for (let p = 0; p < n; p++) {
        const d = ((p - rot) % n + n) % n;
        const tile = tiles[p];
        tile.style.setProperty('--d', String(d));
        tile.style.zIndex = String(200 - d * 2);
        tile.classList.toggle('is-top', d === 0);
        tile.tabIndex = d === 0 ? 0 : -1;                     // buried cards stay out of the tab order
    }

    const count = stack.querySelector('.stack-count');
    if (count) count.textContent = (rot + 1) + '/' + n;
    const btns = stack.querySelectorAll('.stack-nav button');
    if (btns.length === 2) {
        btns[0].disabled = n < 2;
        btns[1].disabled = n < 2;
    }
}

function rotateStack(stack, dir) {
    if (!stack) return;
    const si = Number(stack.dataset.stack);
    const tiles = stack.querySelectorAll('.flyer-tile');
    if (tiles.length < 2) return;
    activeStackIndex = si;
    applyStackOrder(si, (stackRotations[si] || 0) + (dir > 0 ? 1 : -1));
    stack.classList.remove('spinning');
    void stack.offsetWidth;                                   // restart the confirmation nudge
    stack.classList.add('spinning');
}

function rotateStackDir(si, dir, ev) {
    if (ev) { ev.stopPropagation(); ev.preventDefault(); }
    rotateStack(getStackEl(Number(si)), dir);
}

/** Top card opens the reader, a buried card is pulled to the top of the pile. */
function stackTileClick(tile, id, ev) {
    if (ev) { ev.stopPropagation(); ev.preventDefault(); }
    const stack = tile.closest ? tile.closest('.flyer-stack') : null;
    if (!stack) { focusFlyer(id, ev); return; }
    const si = Number(stack.dataset.stack);
    const tiles = stack.querySelectorAll('.flyer-tile');
    let pos = -1;
    for (let p = 0; p < tiles.length; p++) { if (tiles[p] === tile) { pos = p; break; } }
    if (pos === -1) return;
    activeStackIndex = si;
    if (pos === (stackRotations[si] || 0)) { focusFlyer(id, ev); return; }
    applyStackOrder(si, pos);
}

/** Mouse wheel over a pile turns it; anywhere else the page scrolls normally. */
function onCloudWheel(e) {
    if (flyerViewMode !== 'cloud' || focusedFlyerId) return;
    const target = e.target;
    const stack = target && target.closest ? target.closest('.flyer-stack') : null;
    if (!stack) return;
    if (stack.querySelectorAll('.flyer-tile').length < 2) return;
    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!delta) return;
    e.preventDefault();
    const now = Date.now();
    if (now - cloudWheelLock < 130) return;
    cloudWheelLock = now;
    rotateStack(stack, delta > 0 ? 1 : -1);
}

function createFlyerTile(f, i, g) {
    const imageUrl = normalizeFlyerImage(f.image, f);
    const continent = CONTINENT_NAMES[f.continent] || f.continent;
    const snippet = String(f.previewDescription || f.fullDescription || '').replace(/<[^>]*>/g, '').trim();
    const styleClass = `flyer-style-${f.style || globalFlyerStyle}`;
    if (!f.colorClass) f.colorClass = getRandomColorClass();
    return `
        <div class="flyer-card flyer-tile${g.d === 0 ? ' is-top' : ''} ${styleClass} ${f.colorClass}"
             data-flyer-key="${flyerIdKey(f.id)}" tabindex="${g.d === 0 ? 0 : -1}" role="button" title="Kanda usome iyi nkuru"
             style="width:${g.w}px;height:${g.h}px;--dx:${g.dx}px;--dy:${g.dy}px;--rot:${g.rot}deg;--d:${g.d};z-index:${200 - g.d * 2};"
             onclick="stackTileClick(this, '${f.id}', event)"
             onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();stackTileClick(this,'${f.id}',event);}">
            ${FLYER_SCREWS_HTML}
            <div class="flyer-number-tag" style="position:absolute; top:8px; right:8px; width:26px; height:26px; background:#FEEB00; color:#2B5BFF; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:0.72rem; font-weight:bold; box-shadow:0 2px 6px rgba(0,0,0,0.25); z-index:10; border:2px solid #ffffff;">
                ${i + 1}
            </div>
            <div class="flyer-image">
                <img class="flyer-image-photo" src="${imageUrl}" alt="" loading="lazy">
            </div>
            <div class="flyer-content tile-content">
                <h3 class="flyer-title">${escapeHtml(f.title)}</h3>
                <p class="tile-snippet">${escapeHtml(snippet)}</p>
                <div class="tile-meta">
                    <span>${getContinentIcon(f.continent)} ${escapeHtml(continent)}</span>
                    <span><svg class=af-ico aria-hidden=true><use href=#af-heart></use></svg> ${f.likes || 0}</span>
                    <span><svg class=af-ico aria-hidden=true><use href=#af-drum></use></svg> ${(f.comments || []).length}</span>
                </div>
            </div>
        </div>`;
}

function renderFlyerCloud(grid, list) {
    grid.className = 'flyers-grid flyer-cloud' + (focusedFlyerId ? ' cloud-focused' : '');
    // The frosted viewport keeps a 1px rim, so reserve a few px from the grid width
    const width = Math.max(320, (grid.clientWidth || (grid.parentElement ? grid.parentElement.clientWidth : 0) || 900) - 4);
    const layout = computeStackLayout(list, width);

    // Keep the open reader across re-renders (likes, comments, colour refresh)
    // so it never closes or replays its entrance animation mid-read.
    const prevLayer = document.getElementById('flyerFocusLayer');
    const keepPanel = (focusedFlyerId && prevLayer) ? prevLayer.querySelector('.focus-panel') : null;

    grid.innerHTML = `
        <div class="cloud-viewport" id="cloudViewport">
            <div class="cloud-canvas" style="--tw:${layout.tileW}px;--th:${layout.tileH}px;">
                ${layout.stacks.map((st, si) => `
                    <div class="flyer-stack" data-stack="${si}" style="--fdur:${st.dur}s;--fdel:${st.del}s;--fade:${st.fade}s;">
                        <div class="stack-body">
                            ${st.items.map((item) => createFlyerTile(item.f, item.index, item)).join('')}
                        </div>
                        <div class="stack-nav">
                            <button type="button" onclick="rotateStackDir(${si}, -1, event)" title="Ikarita ibanza" aria-label="Ikarita ibanza"><svg class=af-ico aria-hidden=true><use href=#af-chev-left></use></svg></button>
                            <span class="stack-count">1/${st.items.length}</span>
                            <button type="button" onclick="rotateStackDir(${si}, 1, event)" title="Ikarita ikurikira" aria-label="Ikarita ikurikira"><svg class=af-ico aria-hidden=true><use href=#af-chev-right></use></svg></button>
                        </div>
                    </div>`).join('')}
            </div>
        </div>
        <div class="cloud-scroll-hint"><svg class=af-ico aria-hidden=true><use href=#af-mouse></use></svg> Karaga uruziga rw'imbeba kugirango uhindure ikarita · Kanda usome inkuru</div>
        <div class="flyer-focus-layer" id="flyerFocusLayer"></div>`;

    const vp = document.getElementById('cloudViewport');
    if (vp) vp.addEventListener('scroll', () => {
        if (vp.scrollTop > 40) grid.classList.add('scrolled');
    }, { passive: true });

    // Restore every pile where the reader left it
    layout.stacks.forEach((st, si) => applyStackOrder(si, stackRotations[si] || 0));

    if (focusedFlyerId) {
        const layer = document.getElementById('flyerFocusLayer');
        if (layer && keepPanel) layer.appendChild(keepPanel);
        renderFlyerFocusLayer();
    }
}

function renderFlyerFocusLayer() {
    const layer = document.getElementById('flyerFocusLayer');
    if (!layer) return;
    const idx = flyerCloudList.findIndex(f => String(f.id) === String(focusedFlyerId));
    if (idx === -1) { closeFlyerFocus(); return; }
    const f = flyerCloudList[idx];
    const key = String(f.id);
    const panel = layer.querySelector('.focus-panel');

    // Same story already open (like/comment/expand re-render) -> refresh the body
    // only, so the reader never flashes or replays its entrance animation.
    if (panel && panel.dataset.flyerKey === key) {
        const body = panel.querySelector('.focus-body');
        if (body) body.innerHTML = createFlyerCard(f, idx);
        const count = panel.querySelector('.focus-count');
        if (count) count.textContent = `${idx + 1} / ${flyerCloudList.length}`;
        const nav = panel.querySelectorAll('.focus-bar button');
        if (nav.length >= 3) {
            nav[0].disabled = idx === 0;
            nav[1].disabled = idx === flyerCloudList.length - 1;
        }
        return;
    }

    layer.innerHTML = `
        <div class="focus-scrim" onclick="closeFlyerFocus(event)"></div>
        <div class="focus-panel" data-flyer-key="${key}" role="dialog" aria-modal="true" aria-label="${escapeHtml(f.title || '')}">
            <div class="focus-bar">
                <button type="button" onclick="stepFlyerFocus(-1, event)" title="Inkuru ibanza" ${idx === 0 ? 'disabled' : ''}><svg class=af-ico aria-hidden=true><use href=#af-chev-left></use></svg></button>
                <span class="focus-count">${idx + 1} / ${flyerCloudList.length}</span>
                <button type="button" onclick="stepFlyerFocus(1, event)" title="Inkuru ikurikira" ${idx === flyerCloudList.length - 1 ? 'disabled' : ''}><svg class=af-ico aria-hidden=true><use href=#af-chev-right></use></svg></button>
                <button type="button" onclick="closeFlyerFocus(event)"><svg class=af-ico aria-hidden=true><use href=#af-close></use></svg> Funga</button>
            </div>
            <div class="focus-body">${createFlyerCard(f, idx)}</div>
        </div>`;
}

function focusFlyer(id, ev) {
    if (ev) { ev.stopPropagation(); ev.preventDefault(); }
    const idx = flyerCloudList.findIndex(f => String(f.id) === String(id));
    if (idx === -1) return;
    focusedFlyerId = flyerCloudList[idx].id;
    expandedFlyers.add(flyerIdKey(focusedFlyerId));   // open the story so it reads straight away
    const tile = document.querySelector(`.flyer-tile[data-flyer-key="${CSS.escape(String(id))}"]`);
    if (tile && tile.scrollIntoView) tile.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const grid = document.getElementById('flyersGrid');
    if (grid) grid.classList.add('cloud-focused');
    renderFlyerFocusLayer();
}

function stepFlyerFocus(delta, ev) {
    if (ev) ev.stopPropagation();
    const idx = flyerCloudList.findIndex(f => String(f.id) === String(focusedFlyerId));
    if (idx === -1) return;
    const next = idx + delta;
    if (next < 0 || next >= flyerCloudList.length) return;
    focusFlyer(flyerCloudList[next].id, ev);
}

function closeFlyerFocus(ev) {
    if (ev) ev.stopPropagation();
    const last = focusedFlyerId;
    focusedFlyerId = null;
    const grid = document.getElementById('flyersGrid');
    if (grid) grid.classList.remove('cloud-focused');
    const layer = document.getElementById('flyerFocusLayer');
    if (layer) layer.innerHTML = '';
    const tile = grid && grid.querySelector(`.flyer-tile[data-flyer-key="${CSS.escape(String(last))}"]`);
    if (tile && tile.scrollIntoView) tile.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function setFlyerView(mode) {
    flyerViewMode = (mode === 'list' || mode === 'wall') ? mode : 'cloud';
    if (flyerViewMode !== 'wall') destroyFlyerWall();
    try { localStorage.setItem(CLOUD_VIEW_KEY, flyerViewMode); } catch (e) { }
    focusedFlyerId = null;
    document.querySelectorAll('#flyerViewToggle .view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === flyerViewMode);
    });
    displayFlyers();
}

function syncFlyerViewToggle() {
    document.querySelectorAll('#flyerViewToggle .view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === flyerViewMode);
    });
}

// ==================== FLYER WALL (3D PARALLAX) ====================
// A third collection layout that uses the engine from
// assets/infinite-parallax-gallery-5-layer-scrolling-image-wall-three-js and nothing else
// from it: the pictures travelling across the wall are the story flyers themselves. Each
// slot is one flyer, drawn from the same source as every other view — normalizeFlyerImage
// (item.image, item) — so the wall shows exactly what a flyer already carries and never
// invents or replaces content. Each sprite is painted as the same mounted-poster card the
// cloud view uses: round corners, glass frame rings, four corner screws and the story
// title on a dark band at the bottom. Clicking a card opens that flyer in the existing
// reader. Three.js is fetched only when this mode is first opened, and WebGL is probed
// before it is used, so the page still works (as the card grid) where the wall cannot run.
const WALL_THREE_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
const WALL_LAYERS = [
    { scale: 1.00, speed: 44, opacity: 1.00 },
    { scale: 0.78, speed: 30, opacity: 0.84 },
    { scale: 0.60, speed: 21, opacity: 0.68 },
    { scale: 0.46, speed: 14, opacity: 0.52 },
    { scale: 0.36, speed: 9, opacity: 0.38 }
];
const WALL_PER_LAYER = 8;
// Card geometry, in the units sprites are scaled by: a 16:9 picture window with the story
// title on a band underneath, so every card keeps one shape at every depth.
const WALL_TILE_W = 224;
const WALL_IMG_H = 126;
const WALL_TITLE_H = 56;
const WALL_TILE_H = WALL_IMG_H + WALL_TITLE_H;
const WALL_MAX_SPEED = 5;
// Cards are painted at 2 samples per unit so the title and screws stay sharp on the near
// layer, where a card is drawn close to its natural size.
const WALL_CARD_SS = 2;

const flyerWall = {
    built: false, signature: '', items: [],
    scene: null, camera: null, renderer: null, loader: null, raycaster: null,
    layers: [], textureCache: new Map(),
    container: null, canvas: null, caption: null, loading: null, raf: 0, lastTime: 0,
    speedFactor: 1, dragActive: false, dragMoved: 0, lastX: 0, dragVelocity: 0,
    pointer: null, pointerDirty: false, hovered: -1, listeners: null, resizeTimer: 0
};

let threePromise = null;

/** Injects the Three.js UMD build once; resolves false if the CDN is unreachable. */
function ensureThreeLoaded() {
    if (window.THREE) return Promise.resolve(true);
    if (!threePromise) {
        threePromise = new Promise(resolve => {
            const tag = document.createElement('script');
            tag.src = WALL_THREE_SRC;
            tag.async = true;
            tag.onload = () => resolve(true);
            tag.onerror = () => { threePromise = null; resolve(false); };
            document.head.appendChild(tag);
        });
    }
    return threePromise;
}

function webglAvailable() {
    try {
        const probe = document.createElement('canvas');
        return !!(window.WebGLRenderingContext &&
            (probe.getContext('webgl') || probe.getContext('experimental-webgl')));
    } catch (e) { return false; }
}

// A re-render (like, comment, colour refresh) must not rebuild the GL scene, so the
// wall is only rebuilt when the visible set itself changed.
function wallSignatureOf(list) {
    return list.length + ':' + (list[0] ? list[0].id : '') + ':' +
        (list.length ? list[list.length - 1].id : '');
}

// The wall's zones copy each flyer's own poster colour, so a colour shuffle has to reach
// the wall too. Tracking the colours separately lets that repaint happen in place.
function wallColorsSignatureOf(list) {
    return list.map(f => f.colorClass || '').join(',');
}

function repaintWallZones(list) {
    if (!flyerWall.textureCache) return;
    list.forEach(item => {
        const entry = flyerWall.textureCache.get(wallCardKey(item));
        if (entry) paintWallCard(entry, item, entry.img);   // reuses the loaded picture
    });
}

function wallRand(min, max) { return Math.random() * (max - min) + min; }

function renderFlyerWall(grid, list) {
    const vp = document.getElementById('flyerWallViewport');
    const sig = wallSignatureOf(list);

    if (flyerWall.built && vp && sig === flyerWall.signature && document.body.contains(vp)) {
        flyerWall.items = list;               // keep the click mapping in sync
        const csig = wallColorsSignatureOf(list);
        if (csig !== flyerWall.colorsSignature) {
            repaintWallZones(list);
            flyerWall.colorsSignature = csig;
        }
        if (grid) grid.classList.toggle('cloud-focused', !!focusedFlyerId);
        if (focusedFlyerId) renderFlyerFocusLayer();
        return;
    }

    destroyFlyerWall();
    grid.className = 'flyers-grid flyer-wall' + (focusedFlyerId ? ' cloud-focused' : '');
    grid.innerHTML = `
        <div class="wall-viewport" id="flyerWallViewport">
            <div class="wall-loading" id="flyerWallLoading"><svg class=af-ico aria-hidden=true><use href=#af-hourglass></use></svg> Tegereza, inkuta irimo gutangira...</div>
            <div class="wall-caption" id="flyerWallCaption"></div>
        </div>
        <div class="cloud-scroll-hint"><svg class=af-ico aria-hidden=true><use href=#af-mouse></use></svg> Nyereza cyangwa koresha uruziga rw'imbeba kugirango uyobore · Kanda ifoto usome inkuru yuzuye</div>
        <div class="flyer-focus-layer" id="flyerFocusLayer"></div>`;

    const viewport = document.getElementById('flyerWallViewport');
    flyerWall.colorsSignature = wallColorsSignatureOf(list);
    flyerWall.caption = document.getElementById('flyerWallCaption');
    flyerWall.loading = document.getElementById('flyerWallLoading');
    if (!viewport) return;

    if (!webglAvailable()) { wallStaticFallback(viewport, list, 'WebGL ntiboneka kuri iyi browser.'); return; }
    ensureThreeLoaded().then(ok => {
        // The user may have switched views before the CDN answered
        if (!document.body.contains(viewport)) return;
        if (!ok || !window.THREE) {
            wallStaticFallback(viewport, list, 'Three.js ntiyabashije gukururwa.');
            return;
        }
        try {
            buildFlyerWall(viewport, list);
        } catch (err) {
            console.warn('Wall build failed:', err);
            destroyFlyerWall();
            wallStaticFallback(viewport, list, 'Inkuta y\'amafoto ntiyashoboye gukora.');
        }
    });

    if (focusedFlyerId) renderFlyerFocusLayer();
}

/** No WebGL / no Three.js: the same flyers as ordinary cards inside the wall frame. */
function wallStaticFallback(viewport, list, reason) {
    viewport.innerHTML = `<div class="wall-off-note"><svg class=af-ico aria-hidden=true><use href=#af-image></use></svg> ${reason} Inkuta y'amafoto ntikora hano, ariko utuzingo turagaragara nka makarita.
        <div class="wall-off-grid">${list.map((f, i) => createFlyerCard(f, i)).join('')}</div></div>`;
}

function buildFlyerWall(viewport, list) {
    const size = wallSize();

    flyerWall.container = viewport;
    flyerWall.items = list;
    flyerWall.signature = wallSignatureOf(list);
    flyerWall.built = true;
    flyerWall.speedFactor = flyerWall.speedFactor || 1;
    flyerWall.layers = WALL_LAYERS.map(() => []);
    flyerWall.lastW = 0;
    flyerWall.lastH = 0;

    flyerWall.scene = new THREE.Scene();
    flyerWall.camera = new THREE.OrthographicCamera(0, size.w, size.h, 0, -1000, 1000);
    flyerWall.camera.position.z = 10;

    flyerWall.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    flyerWall.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    flyerWall.renderer.setSize(size.w, size.h);
    flyerWall.renderer.setClearColor(0x000000, 0);
    viewport.appendChild(flyerWall.renderer.domElement);
    flyerWall.canvas = flyerWall.renderer.domElement;

    flyerWall.loader = new THREE.TextureLoader();
    flyerWall.loader.crossOrigin = 'anonymous';
    flyerWall.raycaster = new THREE.Raycaster();

    buildWallSprites();
    layoutWallSprites();
    bindWallInput();

    // The collection can be built while its tab is still hidden (clientWidth 0), so the
    // real size is picked up by an observer as soon as the wall becomes visible.
    if (window.ResizeObserver) {
        flyerWall.observer = new ResizeObserver(() => syncWallSize());
        flyerWall.observer.observe(viewport);
    }
    syncWallSize();

    flyerWall.lastTime = performance.now();
    cancelAnimationFrame(flyerWall.raf);
    flyerWall.raf = requestAnimationFrame(animateFlyerWall);
    if (flyerWall.loading) flyerWall.loading.style.display = 'none';
}

/** Viewport box, clamped so a hidden container still yields a usable camera. */
function wallSize() {
    const vp = flyerWall.container;
    return {
        w: Math.max(320, (vp && vp.clientWidth) || 900),
        h: Math.max(280, (vp && vp.clientHeight) || 460)
    };
}

function syncWallSize() {
    if (!flyerWall.renderer || !flyerWall.container) return;
    const size = wallSize();
    if (size.w === flyerWall.lastW && size.h === flyerWall.lastH) return;
    flyerWall.lastW = size.w;
    flyerWall.lastH = size.h;
    flyerWall.renderer.setSize(size.w, size.h);
    flyerWall.camera.right = size.w;
    flyerWall.camera.top = size.h;
    flyerWall.camera.updateProjectionMatrix();
    layoutWallSprites();
}

/** Spread every layer across the visible band, so the wall never shows a seam. */
function layoutWallSprites() {
    const size = wallSize();
    const w = size.w, h = size.h;
    flyerWall.layers.forEach((sprites, l) => {
        const cfg = WALL_LAYERS[l];
        const per = (sprites || []).length;
        if (!per) return;
        const lane = (w + cfg.tileW) / per;
        sprites.forEach((s, i) => {
            const ud = s.userData;
            ud.lane = lane;
            ud.slotX = -ud.width / 2 + lane * (i + 0.5);
            s.position.x = ud.slotX + wallRand(-lane * 0.18, lane * 0.18);
            ud.baseY = wallRand(ud.height * 0.65, Math.max(ud.height * 0.7, h - ud.height * 0.65));
            s.position.y = ud.baseY;
        });
    });
}

// ---- Card painter: the cloud view's mounted poster, drawn into a canvas texture ----
// One canvas per flyer, shared by every sprite showing it, so a picture is decoded and
// composed once no matter how many copies travel across the five layers.
function wallCardKey(item) {
    return 'card:' + (item && item.id != null ? item.id : (item ? item.title : ''));
}

function wallRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

/** The story title wrapped to at most two lines, the last one ellipsised. */
function wallTitleLines(ctx, title, maxWidth, maxLines) {
    const words = String(title || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
        const test = line ? line + ' ' + word : word;
        if (line && ctx.measureText(test).width > maxWidth) {
            lines.push(line);
            line = word;
            if (lines.length === maxLines) break;
        } else line = test;
    }
    if (lines.length < maxLines && line) lines.push(line);
    if (lines.length === maxLines) {
        let last = lines[maxLines - 1];
        if (ctx.measureText(last).width > maxWidth) {
            while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
            lines[maxLines - 1] = last.trim() + '…';
        }
    }
    return lines;
}

/** A Phillips-head screw, matching the .flyer-screw gradient and its slot. */
function wallDrawScrew(ctx, cx, cy, r) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 1.3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.26)';
    ctx.fill();

    const metal = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
    metal.addColorStop(0, '#fdfdff');
    metal.addColorStop(0.2, '#e2e6ee');
    metal.addColorStop(0.46, '#adb6c7');
    metal.addColorStop(0.72, '#727b8d');
    metal.addColorStop(1, '#3d4552');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = metal;
    ctx.fill();

    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.5, cy - r * 0.5); ctx.lineTo(cx + r * 0.5, cy + r * 0.5);
    ctx.moveTo(cx + r * 0.5, cy - r * 0.5); ctx.lineTo(cx - r * 0.5, cy + r * 0.5);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.9, -Math.PI * 0.78, -Math.PI * 0.12);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
}

// The poster palette from styles.css :root, in the same order as .color-1 … .color-15, so
// a card's lower zone is the very hue that flyer already wears in the cloud view and the
// existing colour shuffle shows up on the wall too.
const WALL_PALETTE = [
    ['#E2483F', '#F26B5E'], ['#10756B', '#17998C'], ['#1E7FC6', '#3AA0E8'],
    ['#17703F', '#249A57'], ['#C8820A', '#E8A62B'], ['#6C4BC4', '#8A63E0'],
    ['#E8700F', '#FF9231'], ['#33506F', '#4C6E93'], ['#C22E6A', '#E85A8F'],
    ['#4A2E8A', '#6A48B0'], ['#2A2E36', '#454B56'], ['#1A5FD6', '#2E7FE8'],
    ['#5D6B1F', '#82932E'], ['#8B1F35', '#B23255'], ['#0F5F66', '#168891']
];

function wallColorIndexOf(item) {
    const m = /color-(\d+)/.exec((item && item.colorClass) || '');
    if (m) {
        const i = parseInt(m[1], 10) - 1;
        if (i >= 0 && i < WALL_PALETTE.length) return i;
    }
    // Uncoloured flyer: derive a stable index so the zone never changes between repaints
    const seed = String((item && item.id != null) ? item.id : ((item && item.title) || ''));
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
    return h % WALL_PALETTE.length;
}

function wallRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// WCAG relative luminance and contrast ratio, so the title tone is chosen by measurement
// rather than by assuming every poster colour is dark enough.
function wallLuminance(rgb) {
    const ch = rgb.map(v => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function wallContrast(a, b) {
    const l1 = wallLuminance(a), l2 = wallLuminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function wallScale(rgb, f) {
    return rgb.map(v => Math.max(0, Math.min(255, Math.round(v * f))));
}

/**
 * The flyer's random poster colour, with the title tone picked for it and the zone moved
 * just far enough in lightness that the weakest end still clears WCAG AA (4.5:1). Only
 * lightness changes, never hue, so the zones stay varied instead of all turning dark.
 */
function wallCardZone(item) {
    const index = wallColorIndexOf(item);
    const pair = WALL_PALETTE[index];
    const rawTop = wallRgb(pair[1]), rawBottom = wallRgb(pair[0]);
    const candidates = [
        { ink: '#ffffff', shadow: 'rgba(0,0,0,0.60)', rgb: [255, 255, 255], move: -1 },
        { ink: '#0d1020', shadow: 'rgba(255,255,255,0.55)', rgb: [13, 16, 32], move: 1 }
    ];
    const score = (cand, top, bottom) =>
        Math.min(wallContrast(cand.rgb, top), wallContrast(cand.rgb, bottom));

    let pick = candidates[0], ratio = -1;
    for (const cand of candidates) {
        const r = score(cand, rawTop, rawBottom);
        if (r > ratio) { pick = cand; ratio = r; }
    }

    let top = rawTop, bottom = rawBottom, step = 0;
    while (ratio < 4.5 && step < 70) {
        step += 2;
        const f = (100 + pick.move * step) / 100;
        top = wallScale(rawTop, f);
        bottom = wallScale(rawBottom, f);
        ratio = score(pick, top, bottom);
    }

    const css = rgb => 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')';
    return {
        index, top: css(top), bottom: css(bottom),
        ink: pick.ink, shadow: pick.shadow, ratio: +ratio.toFixed(2)
    };
}

/** Paint one card: picture on top, coloured title zone below, frame rings and screws. */
function paintWallCard(entry, item, img) {
    const c = entry.canvas;
    const ctx = c.getContext('2d');
    const W = WALL_TILE_W, H = WALL_TILE_H, IH = WALL_IMG_H, TH = WALL_TITLE_H, R = 14;
    if (img) entry.img = img;
    const zone = wallCardZone(item);

    ctx.setTransform(WALL_CARD_SS, 0, 0, WALL_CARD_SS, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Everything inside the rounded outline; the corners stay genuinely transparent
    wallRoundRect(ctx, 0.5, 0.5, W - 1, H - 1, R);
    ctx.save();
    ctx.clip();

    ctx.fillStyle = zone.bottom;
    ctx.fillRect(0, 0, W, H);

    const picture = entry.img;
    if (picture && picture.width && picture.height) {
        // Cover-crop into the 16:9 window, the same framing the cloud tiles give
        const scale = Math.max(W / picture.width, IH / picture.height);
        const dw = picture.width * scale, dh = picture.height * scale;
        ctx.drawImage(picture, (W - dw) / 2, (IH - dh) / 2, dw, dh);
    } else {
        // Still loading: the flyer's own colour, dimmed, instead of a grey slab
        const ph = ctx.createLinearGradient(0, 0, W, IH);
        ph.addColorStop(0, zone.top);
        ph.addColorStop(1, zone.bottom);
        ctx.fillStyle = ph;
        ctx.fillRect(0, 0, W, IH);
        ctx.fillStyle = 'rgba(6,10,34,0.42)';
        ctx.fillRect(0, 0, W, IH);
    }

    // Lower zone in that random colour, lighter at the picture seam and deeper at the rim
    const band = ctx.createLinearGradient(0, IH, W, H);
    band.addColorStop(0, zone.top);
    band.addColorStop(1, zone.bottom);
    ctx.fillStyle = band;
    ctx.fillRect(0, IH, W, TH);
    ctx.fillStyle = 'rgba(6,10,34,0.34)';
    ctx.fillRect(0, IH, W, 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif';
    const lines = wallTitleLines(ctx, item && item.title, W - 26, 2);
    entry.ratio = zone.ratio;
    ctx.shadowColor = zone.shadow;
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = zone.ink;
    const startY = IH + 16 - ((lines.length - 1) * 15) / 2;
    lines.forEach((t, i) => ctx.fillText(t, 13, startY + i * 15));
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // The glass frame .flyer-card draws with layered inset rings, plus its 145deg sheen.
    // The gloss is kept on the picture only — washing the title zone with white would drop
    // the measured contrast of the text back under the AA floor.
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    wallRoundRect(ctx, 0.5, 0.5, W - 1, H - 1, R);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.11)';
    wallRoundRect(ctx, 3, 3, W - 6, H - 6, R - 3);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    wallRoundRect(ctx, 4, 4, W - 8, H - 8, R - 4);
    ctx.stroke();
    const sheen = ctx.createLinearGradient(0, 0, W * 0.6, H);
    sheen.addColorStop(0, 'rgba(255,255,255,0.30)');
    sheen.addColorStop(0.34, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(0.60, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.14)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, IH);
    ctx.restore();

    // Screws sit over the frame, 6px from each corner like .fs-tl … .fs-br
    const r = 7, inset = 8;
    wallDrawScrew(ctx, inset + r, inset + r, r);
    wallDrawScrew(ctx, W - inset - r, inset + r, r);
    wallDrawScrew(ctx, inset + r, H - inset - r, r);
    wallDrawScrew(ctx, W - inset - r, H - inset - r, r);

    entry.texture.needsUpdate = true;
}

function wallCardEntry(item) {
    const key = wallCardKey(item);
    const hit = flyerWall.textureCache.get(key);
    if (hit) return hit;

    const canvas = document.createElement('canvas');
    canvas.width = WALL_TILE_W * WALL_CARD_SS;
    canvas.height = WALL_TILE_H * WALL_CARD_SS;
    const texture = new THREE.CanvasTexture(canvas);
    // Cards are UI art, not photographs: no mipmaps keeps the text and screws crisp and
    // avoids the non-power-of-two warning on WebGL1
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    const entry = { texture, canvas, img: null };
    flyerWall.textureCache.set(key, entry);
    paintWallCard(entry, item, null);
    return entry;
}

function buildWallSprites() {
    if (!flyerWall.items.length) return;
    const byUrl = new Map();

    for (let l = 0; l < WALL_LAYERS.length; l++) {
        const cfg = WALL_LAYERS[l];
        const per = WALL_PER_LAYER;
        cfg.tileW = WALL_TILE_W * cfg.scale;
        cfg.tileH = WALL_TILE_H * cfg.scale;
        for (let i = 0; i < per; i++) {
            // One flyer per slot, cycling through the collection so every story is on the
            // wall and every one is reachable by clicking its own card.
            const flyerIndex = (l * per + i) % flyerWall.items.length;
            const item = flyerWall.items[flyerIndex];
            const photo = normalizeFlyerImage(item.image, item);
            const entry = wallCardEntry(item);
            const mat = new THREE.SpriteMaterial({ map: entry.texture, transparent: true, opacity: cfg.opacity });
            const sprite = new THREE.Sprite(mat);
            sprite.scale.set(cfg.tileW, cfg.tileH, 1);
            sprite.position.set(0, 0, -l * 40);
            sprite.userData = {
                flyerIndex: flyerIndex, layer: l, depth: l, photo: photo,
                width: cfg.tileW, height: cfg.tileH, speed: cfg.speed * wallRand(0.8, 1.15),
                baseY: 0, seed: wallRand(0, 1000), opacity: cfg.opacity
            };
            flyerWall.layers[l].push(sprite);
            flyerWall.scene.add(sprite);

            if (!byUrl.has(photo)) byUrl.set(photo, []);
            byUrl.get(photo).push(item);
        }
    }

    // Fetch each picture once, then repaint that flyer's card for every sprite using it
    byUrl.forEach((items, url) => {
        flyerWall.loader.load(url, tex => {
            const seen = new Set();
            items.forEach(item => {
                if (seen.has(item.id)) return;
                seen.add(item.id);
                const entry = flyerWall.textureCache.get(wallCardKey(item));
                if (entry) paintWallCard(entry, item, tex.image);
            });
        }, undefined, () => { /* the card keeps its title-only face */ });
    });
}

function animateFlyerWall(now) {
    flyerWall.raf = requestAnimationFrame(animateFlyerWall);
    if (!flyerWall.renderer || !document.body.contains(flyerWall.container)) return;

    const t = now || performance.now();
    const dt = Math.min(40, t - flyerWall.lastTime) / 1000;
    flyerWall.lastTime = t;

    const viewport = flyerWall.container;
    const w = viewport.clientWidth;

    // Frozen behind the reader: the stories stay visible but cost nothing to move
    if (focusedFlyerId) {
        flyerWall.renderer.render(flyerWall.scene, flyerWall.camera);
        return;
    }

    flyerWall.dragVelocity *= 0.92;
    if (flyerWall.dragVelocity !== 0) flyerWall.speedFactor = Math.sign(flyerWall.dragVelocity);
    // Idle drift keeps the wall alive; dragging or the wheel multiplies it briefly
    const dir = flyerWall.speedFactor || 1;
    const boost = 1 + Math.min(4, Math.abs(flyerWall.dragVelocity) * 14);
    const step = dir * dt * boost;

    if (flyerWall.pointerDirty) { flyerWall.pointerDirty = false; hoverWall(); }

    for (const sprites of flyerWall.layers) {
        if (!sprites || !sprites.length) continue;
        for (const s of sprites) {
            const ud = s.userData;
            s.position.x += ud.speed * step;
            if (step > 0 && s.position.x - ud.width / 2 > w) s.position.x = -ud.width / 2 - wallRand(0, ud.width);
            else if (step < 0 && s.position.x + ud.width / 2 < 0) s.position.x = w + ud.width / 2 + wallRand(0, ud.width);
            s.position.y = ud.baseY + Math.sin(t * 0.0009 + ud.seed) * 5;
            const pulse = 1 + Math.sin(t * 0.001 + ud.seed) * 0.015;
            s.scale.x = ud.width * pulse;
            s.scale.y = ud.height * pulse;
            s.material.opacity = (ud.flyerIndex === flyerWall.hovered) ? Math.min(1, ud.opacity + 0.18) : ud.opacity;
        }
    }

    flyerWall.renderer.render(flyerWall.scene, flyerWall.camera);
}

/** Screen point -> the flyer picture under it, in wall-pixel space. */
function wallPick(clientX, clientY) {
    const viewport = flyerWall.container;
    if (!viewport || !flyerWall.raycaster || !flyerWall.camera) return -1;
    const box = viewport.getBoundingClientRect();
    const w = box.width || 1, h = box.height || 1;
    const ndc = new THREE.Vector2(
        ((clientX - box.left) / w) * 2 - 1,
        -((clientY - box.top) / h) * 2 + 1
    );
    flyerWall.raycaster.setFromCamera(ndc, flyerWall.camera);
    const flat = [];
    flyerWall.layers.forEach(list => (list || []).forEach(s => flat.push(s)));
    const hits = flyerWall.raycaster.intersectObjects(flat);
    return hits.length ? hits[0].object.userData.flyerIndex : -1;
}

function hoverWall() {
    if (!flyerWall.pointer) return;
    const idx = wallPick(flyerWall.pointer.x, flyerWall.pointer.y);
    if (idx === flyerWall.hovered) return;
    flyerWall.hovered = idx;
    const item = idx >= 0 ? flyerWall.items[idx] : null;
    if (flyerWall.caption) {
        // Titles live on the cards now, so the pill only offers the click hint
        flyerWall.caption.textContent = item ? '<svg class=af-ico aria-hidden=true><use href=#af-book></use></svg> Kanda usome inkuru yuzuye' : '';
        flyerWall.caption.classList.toggle('show', !!item);
    }
    if (flyerWall.canvas) flyerWall.canvas.style.cursor = item ? 'pointer' : 'grab';
}

/** Wheel notches accelerate the drift, up to WALL_MAX_SPEED, in either direction. */
function wallBoost(delta) {
    const dir = delta === 0 ? (flyerWall.speedFactor || 1) : Math.sign(delta);
    const next = Math.abs(flyerWall.speedFactor || 1) + 0.7;
    flyerWall.speedFactor = dir * Math.min(WALL_MAX_SPEED, next);
}

function bindWallInput() {
    const vp = flyerWall.container;
    if (!vp) return;

    const start = (x, y) => {
        flyerWall.dragActive = true;
        flyerWall.dragMoved = 0;
        flyerWall.lastX = x;
        flyerWall.pointer = { x, y };
        flyerWall.pointerDirty = true;
        if (flyerWall.canvas) flyerWall.canvas.style.cursor = 'grabbing';
    };
    const move = (x, y) => {
        flyerWall.pointer = { x, y };
        flyerWall.pointerDirty = true;
        if (!flyerWall.dragActive) return;
        const dx = x - flyerWall.lastX;
        flyerWall.lastX = x;
        flyerWall.dragMoved += Math.abs(dx);
        flyerWall.dragVelocity = dx * 0.035;
    };
    const end = (x, y) => {
        if (flyerWall.dragActive && flyerWall.dragMoved < 8) {
            const idx = wallPick(x, y);        // a tap, not a drag -> open the story
            if (idx >= 0 && flyerWall.items[idx]) focusFlyer(flyerWall.items[idx].id);
        }
        flyerWall.dragActive = false;
        if (flyerWall.canvas) flyerWall.canvas.style.cursor = 'grab';
    };

    const onDown = (e) => { start(e.clientX, e.clientY); };
    const onMove = (e) => { move(e.clientX, e.clientY); };
    const onUp = (e) => { end(e.clientX, e.clientY); };
    const onTouchStart = (e) => { const t = e.touches[0]; if (t) start(t.clientX, t.clientY); };
    const onTouchMove = (e) => { const t = e.touches[0]; if (t) move(t.clientX, t.clientY); };
    const onTouchEnd = (e) => {
        const t = (e.changedTouches && e.changedTouches[0]) || null;
        if (t) end(t.clientX, t.clientY); else end(-1, -1);
    };
    const onWheel = (e) => { e.preventDefault(); flyerWall.dragVelocity = 0; wallBoost(e.deltaY || e.deltaX); };
    const onLeave = () => {
        flyerWall.hovered = -1;
        if (flyerWall.caption) { flyerWall.caption.classList.remove('show'); flyerWall.caption.textContent = ''; }
    };

    flyerWall.listeners = { onDown, onMove, onUp, onTouchStart, onTouchMove, onTouchEnd, onWheel, onLeave };
    vp.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    vp.addEventListener('touchstart', onTouchStart, { passive: true });
    vp.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd);
    vp.addEventListener('wheel', onWheel, { passive: false });
    vp.addEventListener('mouseleave', onLeave);

    flyerWall.onResize = () => {
        clearTimeout(flyerWall.resizeTimer);
        flyerWall.resizeTimer = setTimeout(syncWallSize, 220);
    };
    window.addEventListener('resize', flyerWall.onResize);
}

/** Frees the GL context, the textures and every listener the wall installed. */
function destroyFlyerWall() {
    cancelAnimationFrame(flyerWall.raf);
    flyerWall.raf = 0;
    clearTimeout(flyerWall.resizeTimer);
    if (flyerWall.observer) { flyerWall.observer.disconnect(); flyerWall.observer = null; }

    const l = flyerWall.listeners;
    if (l && flyerWall.container) {
        flyerWall.container.removeEventListener('mousedown', l.onDown);
        window.removeEventListener('mousemove', l.onMove);
        window.removeEventListener('mouseup', l.onUp);
        flyerWall.container.removeEventListener('touchstart', l.onTouchStart);
        flyerWall.container.removeEventListener('touchmove', l.onTouchMove);
        window.removeEventListener('touchend', l.onTouchEnd);
        flyerWall.container.removeEventListener('wheel', l.onWheel);
        flyerWall.container.removeEventListener('mouseleave', l.onLeave);
    }
    if (flyerWall.onResize) window.removeEventListener('resize', flyerWall.onResize);

    flyerWall.layers.forEach(list => (list || []).forEach(s => {
        if (flyerWall.scene) flyerWall.scene.remove(s);
        if (s.material) s.material.dispose();
        if (s.geometry) s.geometry.dispose();
    }));

    flyerWall.textureCache.forEach(entry => { if (entry.texture) entry.texture.dispose(); });
    flyerWall.textureCache.clear();

    if (flyerWall.canvas && flyerWall.canvas.parentNode) flyerWall.canvas.parentNode.removeChild(flyerWall.canvas);
    if (flyerWall.renderer) flyerWall.renderer.dispose();

    flyerWall.scene = flyerWall.camera = flyerWall.renderer = flyerWall.loader = null;
    flyerWall.raycaster = null;
    flyerWall.layers = [];
    flyerWall.canvas = flyerWall.caption = flyerWall.loading = flyerWall.container = null;
    flyerWall.listeners = null;
    flyerWall.onResize = null;
    flyerWall.signature = '';
    flyerWall.built = false;
    flyerWall.hovered = -1;
    flyerWall.dragActive = false;
    flyerWall.dragVelocity = 0;
    flyerWall.speedFactor = 1;
}

function initFlyerCloud() {
    syncFlyerViewToggle();

    let rt = null;
    window.addEventListener('resize', () => {
        clearTimeout(rt);
        rt = setTimeout(() => { if (flyerViewMode === 'cloud') displayFlyers(); }, 260);
    });

    // Wheel over a pile turns it (delegated: #flyersGrid survives every re-render)
    const grid = document.getElementById('flyersGrid');
    if (grid) grid.addEventListener('wheel', onCloudWheel, { passive: false });

    document.addEventListener('keydown', (e) => {
        // While the share sheet is open it owns the keys, so Esc only closes the sheet
        if (isShareSheetOpen()) {
            if (e.key === 'Escape') hideShareSheet();
            return;
        }
        const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable);
        if (focusedFlyerId) {
            if (e.key === 'Escape') closeFlyerFocus();
            else if (e.key === 'ArrowRight') stepFlyerFocus(1);
            else if (e.key === 'ArrowLeft') stepFlyerFocus(-1);
            return;
        }
        if (typing) return;
        // In the wall view the arrows turn the drift direction instead of a pile
        if (flyerViewMode === 'wall') {
            if (e.key === 'ArrowRight') { flyerWall.speedFactor = 1; wallBoost(0); }
            else if (e.key === 'ArrowLeft') { flyerWall.speedFactor = -1; wallBoost(0); }
            return;
        }
        if (flyerViewMode !== 'cloud') return;
        if (e.key === 'ArrowRight') rotateStack(getStackEl(activeStackIndex), 1);
        else if (e.key === 'ArrowLeft') rotateStack(getStackEl(activeStackIndex), -1);
    });
}

async function uploadFlyerImageIfData(flyer) {
    if (!flyer.image || !flyer.image.startsWith('data:image/')) return flyer.image;

    const client = getStorageClient();
    if (!client) return flyer.image;   // SDK not loaded — keep data URL rather than hanging/failing

    try {
        // Convert data URL to Blob
        const res = await fetch(flyer.image);
        const blob = await res.blob();

        const filename = `${flyer.id || Date.now()}.jpg`;
        // Timeout-guarded: a stalled Supabase request used to block the whole save flow
        const upload = await withAsyncTimeout(
            client.storage
                .from('flyer-images')
                .upload(filename, blob, { contentType: 'image/jpeg', upsert: true }),
            STORAGE_TIMEOUT_MS,
            'Storage upload'
        );

        if (upload.error) throw upload.error;

        const { data: pub } = client.storage
            .from('flyer-images')
            .getPublicUrl(filename);

        return pub.publicUrl;
    } catch (err) {
        console.warn('Image upload failed:', err.message);
        return flyer.image;   // fall back to the data URL
    }
}

// ==================== LOGIN ====================
function showLoginModal() {
    const modal = document.getElementById('loginModal');
    if (modal) modal.style.display = 'flex';
    showLoginForm();
}
function hideLoginModal() {
    const modal = document.getElementById('loginModal');
    if (modal) modal.style.display = 'none';
}
function showLoginForm() {
    document.getElementById('modalTitle').innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-lock></use></svg> Injira';
    document.getElementById('loginForm').style.display = 'block';
    document.getElementById('registerForm').style.display = 'none';
}
function showRegisterForm() {
    document.getElementById('modalTitle').innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-pen></use></svg> Iyandikishe';
    document.getElementById('loginForm').style.display = 'none';
    document.getElementById('registerForm').style.display = 'block';
}

async function handleLogin() {
    const email = document.getElementById('loginEmail').value.trim().toLowerCase();
    const password = document.getElementById('loginPassword').value;
    if (!email || !password) return alert("Andika imeyili n'ijambo ry'ibanga!");
    const users = JSON.parse(localStorage.getItem('wrzkk_users')) || [];
    let user = users.find(u => u.email === email && u.password === password && u.role === 'registered');
    if (!user) {
        // Adopt identity on a new device — email IS the cloud key
        user = { id: email, role: 'registered', email, name: email.split('@')[0], password };
        users.push(user);
        localStorage.setItem('wrzkk_users', JSON.stringify(users));
    }
    const sessionId = Math.random().toString(36).substr(2, 16);
    user.sessionId = sessionId;
    user.lastActive = new Date().toISOString();
    localStorage.setItem('wrzkk_users', JSON.stringify(users));
    localStorage.setItem('wrzkk_session', sessionId);
    localStorage.setItem('wrzkk_user_id', user.id);
    localStorage.setItem('wrzkk_user_role', 'registered');
    localStorage.setItem('wrzkk_user_email', email);
    localStorage.setItem('wrzkk_user_name', user.name || email.split('@')[0]);
    hideLoginModal();
    updateUserStatus();
    alert('✅ Winjiye neza! ' + email);
    window.location.reload();
}

async function handleRegister() {
    const name = document.getElementById('regName').value;
    const email = document.getElementById('regEmail').value.trim().toLowerCase();
    const password = document.getElementById('regPassword').value;
    if (!name || !email || !password) return alert('Uzuza ibisabwa byose!');
    if (password.length < 6) return alert('Ijambo ry\'ibanga rigomba kugira byibura inyuguti 6');
    const users = JSON.parse(localStorage.getItem('wrzkk_users')) || [];
    if (users.find(u => u.email === email)) return alert('❌ Iyi imeyili isanzwe ikoreshwa');
    const sessionId = Math.random().toString(36).substr(2, 16);
    const newUser = {
        id: email,
        role: 'registered', email, password, name, sessionId,
        createdAt: new Date().toISOString(),
        lastActive: new Date().toISOString(),
        flyerCount: 0
    };
    users.push(newUser);
    localStorage.setItem('wrzkk_users', JSON.stringify(users));
    localStorage.setItem('wrzkk_session', sessionId);
    localStorage.setItem('wrzkk_user_id', newUser.id);
    localStorage.setItem('wrzkk_user_role', 'registered');
    localStorage.setItem('wrzkk_user_email', email);
    localStorage.setItem('wrzkk_user_name', name);
    hideLoginModal();
    updateUserStatus();
    alert('✅ Iyandikishya ryagenze neza! ' + name);
    window.location.reload();
}

function continueAsAnonymous() {
    let sessionId = localStorage.getItem('wrzkk_session');
    let users = JSON.parse(localStorage.getItem('wrzkk_users')) || [];
    if (!sessionId) {
        sessionId = Math.random().toString(36).substr(2, 16);
        const anonymousUser = {
            id: 'user_' + Date.now(),
            role: 'anonymous',
            sessionId,
            createdAt: new Date().toISOString(),
            lastActive: new Date().toISOString(),
            flyerCount: 0
        };
        users.push(anonymousUser);
        localStorage.setItem('wrzkk_users', JSON.stringify(users));
        localStorage.setItem('wrzkk_session', sessionId);
        localStorage.setItem('wrzkk_user_id', anonymousUser.id);
        localStorage.setItem('wrzkk_user_role', 'anonymous');
    }
    hideLoginModal();
    updateUserStatus();
    alert('🕶️ Ukomeza nk\'umugaruki');
}

function getCurrentUser() {
    const role = localStorage.getItem('wrzkk_user_role');
    const id = localStorage.getItem('wrzkk_user_id');
    const email = localStorage.getItem('wrzkk_user_email');
    const name = localStorage.getItem('wrzkk_user_name');
    if (role === 'registered' && email) {
        return { id: email.toLowerCase().trim(), role: 'registered', email, name };
    }
    return { id: id || 'anonymous_' + Date.now(), role: 'anonymous', name: 'Uwihitira' };
}

function updateUserStatus() {
    const role = localStorage.getItem('wrzkk_user_role');
    const email = localStorage.getItem('wrzkk_user_email');
    const name = localStorage.getItem('wrzkk_user_name');
    const badge = document.getElementById('userBadge');
    const authButton = document.getElementById('authButton');
    const nav = document.getElementById('numerologyNavBtn');
    if (role === 'registered' && email) {
        if (badge) { badge.className = 'user-badge registered'; badge.innerHTML = `<svg class=af-ico aria-hidden=true><use href=#af-mail></use></svg> ${name || email.split('@')[0]}`; }
        if (authButton) { authButton.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-user></use></svg> Konti yanjye'; authButton.onclick = showUserAccount; }
        if (nav) nav.style.display = 'inline-flex';
    } else {
        if (badge) { badge.className = 'user-badge anonymous'; badge.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-mask></use></svg> Uwihitira'; }
        if (authButton) { authButton.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-lock></use></svg> Injira'; authButton.onclick = showLoginModal; }
        if (nav) nav.style.display = 'none';
    }
}

function showUserAccount() {
    const email = localStorage.getItem('wrzkk_user_email');
    const name = localStorage.getItem('wrzkk_user_name');
    if (confirm(`📧 ${email}\n👤 ${name}\n\n🔢 Jya kuri Numeroloji? (Cancel = gusohoka)`)) {
        window.location.href = 'numerology.html';
        return;
    }
    if (confirm('🐘 Ushaka gusohoka?')) {
        ['wrzkk_session','wrzkk_user_id','wrzkk_user_role','wrzkk_user_email','wrzkk_user_name']
            .forEach(k => localStorage.removeItem(k));
        continueAsAnonymous();
        window.location.reload();
    }
}

// ==================== COLOR REFRESH ====================
function addColorRefreshButton() {
    if (document.getElementById('colorRefreshBtn')) return;
    const filterSection = document.querySelector('.filter-section');
    if (!filterSection) return;
    const btn = document.createElement('button');
    btn.id = 'colorRefreshBtn';
    btn.className = 'clear-filter';
    btn.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-palette></use></svg> Hindura Amabara';
    btn.onclick = refreshAllColors;
    btn.style.cssText = 'background:linear-gradient(135deg, rgba(43,91,255,0.50), rgba(140,180,255,0.24)); color:white; border:1px solid rgba(255,255,255,0.30); padding:6px 14px; border-radius:8px; cursor:pointer; margin-left:10px; font-size:0.8rem; font-weight:700; backdrop-filter:blur(6px); box-shadow:inset 0 1px 0 rgba(255,255,255,0.40), 0 5px 14px rgba(6,16,66,0.26); transition:transform .18s ease, box-shadow .22s ease, background .22s ease;';
    filterSection.appendChild(btn);
}

async function refreshAllColors() {
    if (!flyersCollection.length) return alert('Nta flyer zo guhindura amabara!');
    for (const flyer of flyersCollection) {
        flyer.colorClass = getRandomColorClass();
        await saveFlyerToCloud(flyer);
    }
    displayFlyers();
    alert('✅ Amabara yahinduwe neza!');
}

// ==================== PROVERBS (full set from local version + Bantu-first language pool) ====================
const rwandanProverbs = [
    { kinyarwanda: "Ababiri bagiye inama baruta umunani barasana.", translation: "Two who consult are better than eight who clash.", lesson: "Consultation leads to harmony; lack of it leads to conflict." },
    { kinyarwanda: "Ababiri bakika umwe.", translation: "Two break one.", lesson: "Unity or combined effort can overcome a single force." },
    { kinyarwanda: "Ababiri bateranya abeza.", translation: "Two gather the good ones.", lesson: "Collaboration helps select what is valuable." },
    { kinyarwanda: "Ababiri bica umwe.", translation: "Two kill one.", lesson: "Collective action can overpower an individual." },
    { kinyarwanda: "Ababiri ntibacibwa inka.", translation: "Two are not deprived of a cow.", lesson: "Unity prevents dispossession." },
    { kinyarwanda: "Abacuranye ubusa basangira ubundi.", translation: "Those who trade in vain share another (trade).", lesson: "Losses in one venture can be compensated by sharing in another." },
    { kinyarwanda: "Abadapfuye ntibabura kubonana.", translation: "The living never fail to meet again.", lesson: "Life brings people together repeatedly." },
    { kinyarwanda: "Abagabanye imbisi ntibagabana umufa.", translation: "Those who share raw meat do not share the broth.", lesson: "Sharing the primary gain does not guarantee sharing the secondary benefits." },
    { kinyarwanda: "Abagabo babiri ntibabana mu nzu imwe.", translation: "Two men do not live in one house.", lesson: "Too much male authority in one household breeds conflict." },
    { kinyarwanda: "Abagabo bararya imbwa zikishyura (zikaryora).", translation: "Men eat dogs that lick themselves.", lesson: "People benefit from those who serve or flatter them." },
    { kinyarwanda: "Abagira amenyo baraseka.", translation: "Those who have teeth laugh.", lesson: "Those with means or power enjoy life." },
    { kinyarwanda: "Abagira impingo ibigega biragwa.", translation: "Those who have backbones, their granaries fall.", lesson: "The strong or proud may still face ruin." },
    { kinyarwanda: "Abagira inyonjo bagira ibirori.", translation: "Those who have cleanliness have feasts.", lesson: "Cleanliness attracts abundance and celebration." },
    { kinyarwanda: "Abagiye inama Imana irabasanga.", translation: "Those who go to counsel, God finds them.", lesson: "God blesses those who seek advice." },
    { kinyarwanda: "Abahiga ubugabo baratabarana.", translation: "Those who hunt for manhood help each other.", lesson: "Those striving for maturity or courage support one another." },
    { kinyarwanda: "Abahigi benshi bayobya imbwa uburari.", translation: "Many hunters mislead the dog into the thicket.", lesson: "Too many leaders cause confusion." },
    { kinyarwanda: "Abahiniye hamwe bahima (bahenda) abari hanze.", translation: "Those who bend together drive away outsiders.", lesson: "United insiders exclude outsiders." },
    { kinyarwanda: "Abahizi babiri ntibanyura inzira imwe.", translation: "Two adulterers do not pass the same road.", lesson: "Accomplices in wrongdoing avoid being seen together." },
    { kinyarwanda: "Abajyanama babiri bishe umujyanama umwe.", translation: "Two advisors killed one advisor.", lesson: "A divided council can destroy a leader." },
    { kinyarwanda: "Abajyanama bacishije ukubiri ibyabo ntibishyika.", translation: "Advisors who hide their double intentions do not succeed.", lesson: "Duplicity in counsel leads to failure." },
    { kinyarwanda: "Abajyanama bishe imbwa y'umwami irahera.", translation: "Advisors killed the king's dog, it rots.", lesson: "Destroying a loyal servant of authority brings decay." },
    { kinyarwanda: "Abajya inama ari babiri banyaga inka z'abarasa munani.", translation: "Two who go to counsel stole the cows of eight strong men.", lesson: "Wise planning can overcome greater numbers." },
    { kinyarwanda: "Abajya impaka ari babiri umwe aba yigiza nkana.", translation: "Two who go to dispute, one becomes stubborn.", lesson: "In arguments, one party often becomes obstinate." },
    { kinyarwanda: "Abakingiranye inyegamo ntibakingirana ingabo.", translation: "Those who shield each other with a branch do not shield each other with shields.", lesson: "Small gestures of help do not equal full protection." },
    { kinyarwanda: "Abakiranye ntibahishana ibibuno.", translation: "Those who have reconciled do not hide their buttocks from each other.", lesson: "True reconciliation brings complete openness." },
    { kinyarwanda: "Abakobwa ni nyampinga.", translation: "Girls are beauties.", lesson: "Daughters are precious and valued." },
    { kinyarwanda: "Abakundanye barajyana.", translation: "Lovers accompany each other.", lesson: "Love fosters companionship." },
    { kinyarwanda: "Abakundanye ni bo bangana.", translation: "Those who love each other are equals.", lesson: "True love creates equality." },
    { kinyarwanda: "Abakunzi baza bishize.", translation: "Lovers come when it is late.", lesson: "Lovers arrive after the fact or belatedly." },
    { kinyarwanda: "Abakwe ni aba mbere; ibya nyuma bica amazuru.", translation: "Suitors come first; later events cut the noses.", lesson: "Early advantages may later become liabilities." },
    { kinyarwanda: "Abana ba Samusure bavukana isunzu.", translation: "Children of Samusure are born with a lock of hair.", lesson: "Some characteristics are inborn." },
    { kinyarwanda: "Abana basangira ibere ntibasangira umugisha.", translation: "Children who share the breast do not share the blessing.", lesson: "Early shared resources do not guarantee later shared blessings." },
    { kinyarwanda: "Abana ni babiri: Gahanwa na Gahannyi.", translation: "Children are two: the condemned and the condemner.", lesson: "In every situation there is the accused and the accuser." },
    { kinyarwanda: "Abana ni batatu: Uwibwira, Ubwirwa na Tereriyo.", translation: "Children are three: the thinker, the told, and Tereriyo.", lesson: "People have different roles: advisor, advised, and the listener." },
    { kinyarwanda: "Abahanga babiri ntibotsa igihaha.", translation: "Two experts do not brew sour beer.", lesson: "Too many experts spoil the task." },
    { kinyarwanda: "Abangana ubwenge basa ntibabana.", translation: "Those equal in intelligence do not live together.", lesson: "Equals in cleverness clash in close quarters." },
    { kinyarwanda: "Abantu n'ibintu ni magirirane.", translation: "People and things are mutual.", lesson: "People and possessions interact and affect each other." },
    { kinyarwanda: "Abaryi b'imigongo baribwire.", translation: "Eaters of backs should eat alone.", lesson: "Those who exploit others should not expect company." },
    { kinyarwanda: "Abasangira bashonje ntawe usigariza undi.", translation: "Those who share when hungry, none leaves for another.", lesson: "In real need, sharing is immediate and complete." },
    { kinyarwanda: "Abasangiye basigana imbyiro.", translation: "Those who shared leave each other the leftovers.", lesson: "Past sharing creates obligations for the future." },
    { kinyarwanda: "Abasangira ubusa bitana ibisambo.", translation: "Those who share emptiness call each other names.", lesson: "Sharing poverty leads to insults." },
    { kinyarwanda: "Abasangiye imfizi ntibasekana amahembe magufi.", translation: "Those who shared a bull do not laugh at short horns.", lesson: "Those who shared a resource do not mock its minor defects." },
    { kinyarwanda: "Abasa barasangira.", translation: "The similar share.", lesson: "Like attracts like and shares together." },
    { kinyarwanda: "Abaswa ntiberekwa imishinga.", translation: "The termite-ridden are not shown spears.", lesson: "Don't tempt those already vulnerable." },
    { kinyarwanda: "Abatanye badatata barasubirana.", translation: "Those who separated without fighting reconcile.", lesson: "Peaceful separation allows for later reunion." },
    { kinyarwanda: "Abateranye imigeri ntibahisha n'amabya.", translation: "Those who share a riverbank do not hide even the small stones.", lesson: "Close neighbors share everything openly." },
    { kinyarwanda: "Abaturanye babyarana abana basa.", translation: "Neighbors beget similar children.", lesson: "Neighbors influence each other's offspring." },
    { kinyarwanda: "Abatutira batongana batura ukubiri.", translation: "Those who insult each other and then reconcile become twice as close.", lesson: "Reconciliation after conflict strengthens bonds." },
    { kinyarwanda: "Abavandimwe iyo bavumbitse akarenge uvumburamo akawe.", translation: "When siblings dig up a foot, you dig up yours.", lesson: "Family members share both labor and discovery." },
    { kinyarwanda: "Abegereye uruganda ntibabura urwavumba.", translation: "Those near the forge lack no coal.", lesson: "Proximity to a resource ensures supply." },
    { kinyarwanda: "Aberekeranye ntibabura kwendana.", translation: "Those who show each other the way never fail to love each other.", lesson: "Mutual guidance fosters affection." },
    { kinyarwanda: "Abeza ba ruguru baseka ibimuga bishinyikiye mu kabande.", translation: "The good from above laugh at the cripples stuck in the ditch.", lesson: "The fortunate mock those trapped in misfortune." },
    { kinyarwanda: "Abibeshya b'i Mukarange bagira ngo Nyiraguheka ni nyirasenge.", translation: "The deceivers of Mukarange say Nyiraguheka is the paternal aunt.", lesson: "Lies create false kinship claims." },
    { kinyarwanda: "Abishunga b'i Mukarange bagira ngo Nyiraguheka ni nyinawabo.", translation: "Those who hide at Mukarange say Nyiraguheka is their sister.", lesson: "Refuge-seekers claim false kinship." },
    { kinyarwanda: "Ab'imbwa bifuza ko budacya.", translation: "Dog owners wish it would not dawn.", lesson: "Those with shameful secrets wish darkness would last." },
    { kinyarwanda: "Aboro babiri ntibasangira umwerera.", translation: "Two paupers do not share a single gown.", lesson: "The extremely poor cannot share even minimal resources." },
    { kinyarwanda: "Aboro basera guhanya.", translation: "Paupers laugh at division.", lesson: "The destitute mock even the idea of sharing." },
    { kinyarwanda: "Abo ntekera impengeri ni bo bantera amabuye.", translation: "Those for whom I weave a basket are the ones who throw stones at me.", lesson: "Those you help may turn against you." },
    { kinyarwanda: "Abonye isha itamba ata n'urwo yari yambaye.", translation: "He who found a louse without a head had nothing on.", lesson: "Finding a worthless thing shows one's own poverty." },
    { kinyarwanda: "Abotanye kera ntibahishanya amabya.", translation: "Those who interwove long ago do not hide pebbles from each other.", lesson: "Old friends share everything, even small things." },
    { kinyarwanda: "Abo umwami yahaye amata ni bo bamwimye amatwi.", translation: "Those to whom the king gave milk are the ones who refused him ears.", lesson: "Those you favor may later ignore you." },
    { kinyarwanda: "Abwirwa benshi akumva bene yo.", translation: "Many who are told, only one of them hears.", lesson: "Advice is given to many but heeded by few." },
    { kinyarwanda: "Acuritse inkanda ntacuritse umutima.", translation: "He who plaited a headpad did not plait the heart.", lesson: "Appearances do not reflect inner feelings." },
    { kinyarwanda: "Agaca amakungu ni ukwima uwarugendagamo.", translation: "Cutting the rope is to miss the one who walked with it.", lesson: "Breaking a bond leaves you longing for the missing partner." },
    { kinyarwanda: "Agaciro gake karuta akamaro gacye.", translation: "Small value is better than small usefulness.", lesson: "Intrinsic worth outweighs minor utility." },
    { kinyarwanda: "Agacumu gahabwa agahari, naho agahararutswe gahabwa agahini.", translation: "A spear is given to the present, but the one passed over is given to the bent-over.", lesson: "Rewards depend on position and posture." },
    { kinyarwanda: "Agacumu kazaguhorera (kazahorera umugabo) ntumenya uwagacuze.", translation: "The spear that will kill you – you don't know who forged it.", lesson: "The cause of your downfall may be unknown." },
    { kinyarwanda: "Agahana imbwa ni agashirira.", translation: "The one who feeds dogs is the one who calms them.", lesson: "He who provides controls." },
    { kinyarwanda: "Agahanga k'umugabo gahangurwa n'uwakaremye.", translation: "A man's destiny is awakened by his creator.", lesson: "God alone determines one's fate." },
    { kinyarwanda: "Agahanga k'umugabo gahuma katavuze.", translation: "A man's destiny becomes silent without speaking.", lesson: "Fate works silently." },
    { kinyarwanda: "Agahango gato karuta umugenderano.", translation: "A small promise is better than a long association.", lesson: "A kept small promise outweighs a prolonged but unreliable relationship." },
    { kinyarwanda: "Agahararo ntikabuza agahararuko.", translation: "A crowd does not lack a shout.", lesson: "Where there are many people, noise follows." },
    { kinyarwanda: "Agaharawe gahabwa agahari, naho agahararutswe gahabwa agahini.", translation: "The one given to is given to the present, the passed over is given to the bent.", lesson: "Rewards go to those present, not to the absent." },
    { kinyarwanda: "Agahimbaza umusyi kaba munsi y'ingasire.", translation: "The one who pleases the father-in-law sits under the granary.", lesson: "Honoring elders brings protection and provision." },
    { kinyarwanda: "Agahinda gahima indyarya kaba mu rutare kwa Rwirebe.", translation: "Sorrow divides the hypocrite and sits on the rock of Rwirebe.", lesson: "Hypocrites are split by grief." },
    { kinyarwanda: "Agahinda gashira akandi kari itumba.", translation: "One sorrow ends, another waits in the dark.", lesson: "Troubles follow one another." },
    { kinyarwanda: "Agahinda gashira bake.", translation: "Sorrow ends for few.", lesson: "Few people escape grief." },
    { kinyarwanda: "Agahinda k'inkoko kamenya inkike yatoyemo.", translation: "A hen's sorrow is known by the chick that was inside it.", lesson: "A mother's loss is felt by the child she carried." },
    { kinyarwanda: "Agahinda k'inkono kamenywa n'uwayiharuye.", translation: "A pot's sorrow is known by the one who scraped it.", lesson: "Only the user knows the wear and tear of a tool." },
    { kinyarwanda: "Agahinda ntigashira; gashira nyirako yapfuye.", translation: "Sorrow does not end; it ends when its owner dies.", lesson: "Grief lasts a lifetime." },
    { kinyarwanda: "Agahinda ntikajya ahabona.", translation: "Sorrow does not go where it can be seen.", lesson: "People hide their grief." },
    { kinyarwanda: "Agahinda ntikica kagira mubi.", translation: "Sorrow does not kill, it makes one evil.", lesson: "Prolonged grief can corrupt character." },
    { kinyarwanda: "Agahinda ni ukubura uwo ukunda.", translation: "Sorrow is lacking the one you love.", lesson: "Grief stems from the absence of a loved one." },
    { kinyarwanda: "Agahinda si uguhora urira.", translation: "Sorrow is not crying constantly.", lesson: "Grief is internal, not always visible." },
    { kinyarwanda: "Agahini gahima indyarya kaba mu rutare rwa Kirebe.", translation: "The bent one divides the hypocrite and sits on Kirebe's rock.", lesson: "Humility exposes hypocrisy." },
    { kinyarwanda: "Agahugu Imana yagusasiye ntukarenga.", translation: "The boundary God drew for you, do not cross.", lesson: "Respect divine limits." },
    { kinyarwanda: "Agahugu k'abagore ntikabura amazimwe.", translation: "Women's boundary never lacks tears.", lesson: "Women's lives are marked by sorrow." },
    { kinyarwanda: "Agahugu karimo indushyi, abapfu ntibabura amazu.", translation: "The boundary has graves, the dead never lack houses.", lesson: "Death claims everyone eventually." },
    { kinyarwanda: "Agahuru gakomeye kiyima umupfu.", translation: "A big granary denies itself flour.", lesson: "Great abundance can lead to waste or denial." },
    { kinyarwanda: "Agahuru gasabye umuntu inyama ntakarenga.", translation: "A granary that asks a person for meat does not exceed.", lesson: "Resources that demand more than they give are limited." },
    { kinyarwanda: "Agahuru kagusabye amaraso ntukarenga.", translation: "A granary that asks you for blood, do not exceed.", lesson: "Don't give more than you can afford to a demanding system." },
    { kinyarwanda: "Agahuru gahinyuza inkumi.", translation: "The granary humiliates the unmarried girl.", lesson: "Poverty or dependence shames the young." },
    { kinyarwanda: "Agahwa kari ku wundi karahandurika.", translation: "A thorn on another can be removed.", lesson: "It's easier to solve others' problems than your own." },
    { kinyarwanda: "Agakambye ugatega u Rwanda (ugatega iminsi).", translation: "The small frog that listens to Rwanda (listens to days).", lesson: "Timing and place are crucial for survival." },
    { kinyarwanda: "Agakara gasiga imbwa ntigasiga akako.", translation: "An old hand leaves a dog but does not leave a small hoe.", lesson: "One abandons what is less useful but keeps essential tools." },
    { kinyarwanda: "Agakecuru gakize ntikabura abuzukuru.", translation: "A rich old person does not lack grandchildren.", lesson: "Wealth attracts descendants and helpers." },
    { kinyarwanda: "Agakecuru gatanze akandi gushoka kagira ngo dore ubwo butama bwako.", translation: "An old person gave another and then said, 'Look at your sheep.'", lesson: "Gifts may come with strings attached." },
    { kinyarwanda: "Agakecuru karitse ntikabura abuzukuru.", translation: "An old person who eats alone does not lack grandchildren.", lesson: "Selfish elders still attract heirs due to their wealth." }
];

function cleanProverbText(text) {
    if (!text || typeof text !== 'string') return text || '';
    return text
        .replace(/\s*\([^)]*\)/g, '')
        .replace(/\s*\[[^\]]*\]/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function normalizeProverb(proverb) {
    if (!proverb) return proverb;
    return {
        ...proverb,
        kinyarwanda: cleanProverbText(proverb.kinyarwanda),
        translation: cleanProverbText(proverb.translation),
        lesson: cleanProverbText(proverb.lesson)
    };
}

function getRandomLocalProverb() {
    const randomIndex = Math.floor(Math.random() * rwandanProverbs.length);
    return normalizeProverb({ ...rwandanProverbs[randomIndex] });
}

function getProverbOfTheDay() {
    const today = new Date();
    const dayOfYear = Math.floor((today - new Date(today.getFullYear(), 0, 0)) / 86400000);
    const index = dayOfYear % rwandanProverbs.length;
    return { ...rwandanProverbs[index] };
}

// ==================== API CONFIGURATION (kept but disabled) ====================
const AFRICAN_PROVERBS_API = 'https://africanproverbs.vercel.app/api/getproverb';
const QUOTEVERSE_API = 'https://quoteverse-api.com/proverbs/african';
const USE_API = false;
const API_TIMEOUT = 5000;

function fetchWithTimeoutProverb(url, timeout = API_TIMEOUT) {
    return Promise.race([
        fetch(url),
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error('API request timeout')), timeout)
        )
    ]);
}

async function fetchFromAfricanProverbsAPI() {
    try {
        const response = await fetchWithTimeoutProverb(AFRICAN_PROVERBS_API);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (data && data.proverb) {
            return {
                kinyarwanda: data.proverb || data.quote || "Ubugeni bw'abanyarwanda",
                translation: data.meaning || data.english || "Wisdom from Africa",
                lesson: data.interpretation || data.lesson || `💡 ${data.meaning || "Amabwiriza y'ubugeni"}`,
                source: 'api'
            };
        }
        throw new Error('Invalid API response format');
    } catch (error) {
        console.warn('African Proverbs API failed:', error.message);
        return null;
    }
}

async function fetchFromQuoteVerseAPI() {
    try {
        const response = await fetchWithTimeoutProverb(QUOTEVERSE_API);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (data && data.quote) {
            return {
                kinyarwanda: data.quote,
                translation: data.quote,
                lesson: `💡 ${data.author || 'African wisdom'} | ${data.tags?.join(', ') || ''}`,
                source: 'quoteverse'
            };
        }
        throw new Error('Invalid QuoteVerse response');
    } catch (error) {
        console.warn('QuoteVerse API failed:', error.message);
        return null;
    }
}

async function fetchProverbFromAPI() {
    if (!USE_API) return null;
    const primaryResult = await fetchFromAfricanProverbsAPI();
    if (primaryResult) return primaryResult;
    const secondaryResult = await fetchFromQuoteVerseAPI();
    if (secondaryResult) return secondaryResult;
    return null;
}

// ==================== DISPLAY FUNCTIONS ====================
let currentProverbData = null;
let proverbAnimTimer = null;

const PROVERB_ANIM_CLASSES = [
    'proverb-anim-glow',
    'proverb-anim-float',
    'proverb-anim-pulse',
    'proverb-anim-breathe',
    'proverb-anim-wave',
    'proverb-anim-drift',
    'proverb-anim-shimmer'
];

const PROVERB_COLORS = [
    '#FFE8A3', '#A8F0D8', '#FFB4C4', '#B8E4FF', '#FFD966',
    '#E8CCFF', '#FF9EC4', '#9EF5C8', '#FFC98A', '#D4F1FF',
    '#F5A962', '#C5F6FA', '#F9E79F', '#D7BDE2', '#AED6F1',
    '#FAD7A0', '#A9DFBF', '#F5B7B1', '#D6EAF8', '#F9E79F'
];

function pickRandomProverbItem(list) {
    return list[Math.floor(Math.random() * list.length)];
}

function clearProverbAnimTimer() {
    if (proverbAnimTimer) {
        clearTimeout(proverbAnimTimer);
        proverbAnimTimer = null;
    }
}

function applyProverbVisualStyle(el) {
    if (!el) return;
    PROVERB_ANIM_CLASSES.forEach((cls) => el.classList.remove(cls));
    void el.offsetWidth;
    const animClass = pickRandomProverbItem(PROVERB_ANIM_CLASSES);
    const color = pickRandomProverbItem(PROVERB_COLORS);
    const duration = (2.5 + Math.random() * 5.5).toFixed(2);
    el.classList.add(animClass);
    el.style.setProperty('--proverb-anim-duration', `${duration}s`);
    el.style.color = color;
    el.style.textShadow = `0 1px 5px rgba(0,0,0,0.45), 0 0 14px ${color}55`;
}

function scheduleNextProverbAnim(el) {
    const delay = 3500 + Math.random() * 5500;
    proverbAnimTimer = setTimeout(() => {
        if (!document.getElementById('dailyProverb')) {
            clearProverbAnimTimer();
            return;
        }
        applyProverbVisualStyle(el);
        scheduleNextProverbAnim(el);
    }, delay);
}

function startProverbAnimCycle(el) {
    clearProverbAnimTimer();
    applyProverbVisualStyle(el);
    scheduleNextProverbAnim(el);
}

function stopProverbAnimCycle(el) {
    clearProverbAnimTimer();
    if (el) {
        PROVERB_ANIM_CLASSES.forEach((cls) => el.classList.remove(cls));
    }
}

// ============ LANGUAGE POOL — BANTU FIRST, THEN WIDER AFRICA, THEN WORLD ============
const PROVERB_LANG_POOL = [
    // --- Bantu languages (prioritised, guaranteed in each batch) ---
    { code: 'rw', label: 'Kinyarwanda' },
    { code: 'rn', label: 'Kirundi' },
    { code: 'sw', label: 'Kiswahili' },
    { code: 'lg', label: 'Luganda' },
    { code: 'ln', label: 'Lingala' },
    { code: 'ny', label: 'Chichewa' },
    { code: 'sn', label: 'Shona' },
    { code: 'zu', label: 'Zulu' },
    { code: 'xh', label: 'Xhosa' },
    { code: 'st', label: 'Sesotho' },
    { code: 'tn', label: 'Setswana' },
    { code: 'ts', label: 'Xitsonga' },
    // --- Other African languages ---
    { code: 'om', label: 'Oromo' },
    { code: 'so', label: 'Somali' },
    { code: 'am', label: 'Amharic' },
    { code: 'ha', label: 'Hausa' },
    { code: 'yo', label: 'Yoruba' },
    { code: 'ig', label: 'Igbo' },
    // --- Wider world ---
    { code: 'en', label: 'English' },
    { code: 'fr', label: 'Français' },
    { code: 'pt', label: 'Português' },
    { code: 'es', label: 'Español' },
    { code: 'de', label: 'Deutsch' },
    { code: 'it', label: 'Italiano' },
    { code: 'ar', label: 'العربية' },
    { code: 'zh', label: '中文' },
    { code: 'ja', label: '日本語' },
    { code: 'hi', label: 'हिन्दी' }
];

/**
 * Always include 5 Bantu languages + 3 others (African or world).
 * Bantu guaranteed: at least 5 of the 8 picked.
 */
function pickRandomProverbLangs(count = 8) {
    const bantu = PROVERB_LANG_POOL.slice(0, 12);
    const african = PROVERB_LANG_POOL.slice(12, 18);
    const world = PROVERB_LANG_POOL.slice(18);

    const shuffledBantu = [...bantu].sort(() => Math.random() - 0.5);
    const rest = [...african, ...world].sort(() => Math.random() - 0.5);

    const bantuCount = Math.min(5, bantu.length);
    const restCount = Math.max(count - bantuCount, 0);

    return [
        ...shuffledBantu.slice(0, bantuCount),
        ...rest.slice(0, restCount)
    ];
}

// ==================== MANAGER LINK INJECTION ====================
async function injectManagerLink() {
    // Don't double-add
    if (document.getElementById('tabManager')) return;

    const navTabs = document.querySelector('.nav-tabs');
    if (!navTabs) return;

    // Check if the current user is an approved manager (from cloud)
    let allowed = false;
    try {
        const myEmail = (localStorage.getItem('wrzkk_user_email') || '').toLowerCase().trim();
        const SUPER_ADMIN_EMAIL = 'innovatorsedvance@gmail.com';

        // Super admin always sees it
        if (myEmail === SUPER_ADMIN_EMAIL) {
            allowed = true;
        } else if (myEmail) {
            const res = await fetch(API_ORIGIN + '/api/managers');
            if (res.ok) {
                const list = await res.json();
                allowed = list.some(m =>
                    (m.email || '').toLowerCase() === myEmail && m.is_active !== false
                );
            }
        }
    } catch { /* network down → don't show */ }

    if (!allowed) return;

    const a = document.createElement('a');
    a.className = 'nav-tab nav-tab-link';
    a.href = 'manager.html';
    a.id = 'tabManager';
    a.style.background = '#f39c12';
    a.style.color = 'white';
    a.innerHTML = '<svg class=af-ico aria-hidden=true><use href=#af-crown></use></svg> Igenzuriro';
    navTabs.appendChild(a);
}

// ==================== SUPABASE REALTIME ====================
const SUPABASE_URL = 'https://yfqmkbzvsxikopbysrep.supabase.co';   // ← FILL IN
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlmcW1rYnp2c3hpa29wYnlzcmVwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwNjg1ODMsImV4cCI6MjEwNTY0NDU4M30.2egjfNM0UpGjcn5kOFAWBIigTK85bW3icb_thoh0J5Y';                     // ← FILL IN
let realtimeChannel = null;

function startFlyerRealtime() {
    if (realtimeChannel) return;
    if (typeof supabase === 'undefined') {
        console.warn('Supabase SDK not loaded — realtime disabled');
        return;
    }
    try {
        const client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        realtimeChannel = client
            .channel('flyers-changes')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'flyers' },
                (payload) => {
                    console.log('🔔 Realtime change:', payload.eventType, payload.new?.title || payload.old?.id);
                    handleRealtimeChange(payload);
                }
            )
            .subscribe((status) => {
                console.log('Realtime status:', status);
            });
    } catch (err) {
        console.warn('Realtime setup failed:', err.message);
    }
}

function handleRealtimeChange(payload) {
    const { eventType, new: newRow, old: oldRow } = payload;

    if (eventType === 'INSERT' && newRow) {
        const exists = flyersCollection.some(f => String(f.id) === String(newRow.id));
        if (!exists) {
            flyersCollection.unshift(rowToFlyer(newRow));
            console.log('🆕 Flyer added:', newRow.title);
        }
    } else if (eventType === 'UPDATE' && newRow) {
        const idx = flyersCollection.findIndex(f => String(f.id) === String(newRow.id));
        if (idx !== -1) {
            flyersCollection[idx] = { ...flyersCollection[idx], ...rowToFlyer(newRow) };
            console.log('✏️ Flyer updated:', newRow.title);
        } else {
            flyersCollection.push(rowToFlyer(newRow));
        }
    } else if (eventType === 'DELETE' && oldRow) {
        flyersCollection = flyersCollection.filter(f => String(f.id) !== String(oldRow.id));
        console.log('🗑️ Flyer deleted:', oldRow.id);
    }

    updateCollectionCount();
    displayFlyers();
    try {
        safeSetItem('wrzkk_flyers', JSON.stringify(flyersCollection));
    } catch {}
}

function hideProverbTranslations(event) {
    if (event) event.stopPropagation();
    const overlay = document.getElementById('proverbTransOverlay');
    const panel = document.getElementById('proverbTranslations');
    if (overlay) overlay.style.display = 'none';
    if (panel) panel.innerHTML = '';
}

function showProverbLoading() {
    const kinyarwandaEl = document.getElementById('dailyProverb');
    if (kinyarwandaEl) {
        stopProverbAnimCycle(kinyarwandaEl);
        kinyarwandaEl.innerHTML = '<span class="loading-spinner"></span> Itegura...';
        kinyarwandaEl.classList.remove('proverb-error');
        kinyarwandaEl.style.color = 'rgba(255, 255, 255, 0.9)';
    }
}

function displayProverb(proverb) {
    const kinyarwandaEl = document.getElementById('dailyProverb');
    if (!kinyarwandaEl || !proverb?.kinyarwanda) return;

    currentProverbData = normalizeProverb(proverb);
    hideProverbTranslations();

    kinyarwandaEl.style.opacity = '0';
    setTimeout(() => {
        kinyarwandaEl.innerHTML = `“${currentProverbData.kinyarwanda}”`;
        kinyarwandaEl.classList.remove('proverb-error');
        kinyarwandaEl.style.opacity = '1';
        startProverbAnimCycle(kinyarwandaEl);
    }, 120);
}

// Works whether HTML calls toggleProverbTranslations or showProverbTranslations
async function toggleProverbTranslations(event) {
    if (event) event.stopPropagation();
    const overlay = document.getElementById('proverbTransOverlay');
    const panel = document.getElementById('proverbTranslations');
    if (!overlay || !panel || !currentProverbData) return;

    if (overlay.style.display === 'flex') {
        hideProverbTranslations();
        return;
    }

    overlay.style.display = 'flex';
    panel.innerHTML = '<div class="proverb-trans-loading"><span class="loading-spinner"></span> Birahindurwa...</div>';

    const baseEn = currentProverbData.translation
        || await translateProverbLang(currentProverbData.kinyarwanda, 'rw', 'en')
        || currentProverbData.kinyarwanda;

    const randomLangs = pickRandomProverbLangs(8);

    const lines = await Promise.all(randomLangs.map(async (lang) => {
        if (lang.code === 'rw') {
            return { label: lang.label, text: currentProverbData.kinyarwanda };
        }
        const text = lang.code === 'en'
            ? baseEn
            : (await translateProverbLang(baseEn, 'en', lang.code) || baseEn);
        return { label: lang.label, text: cleanProverbText(text) };
    }));

    panel.innerHTML = lines.map((item) => `
        <div class="proverb-lang-line">
            <span class="proverb-lang-name">${item.label}</span>
            <span class="proverb-lang-text">“${escapeHtml(item.text)}”</span>
        </div>
    `).join('');
}

async function loadProverb() {
    showProverbLoading();
    try {
        let proverb = null;
        if (USE_API) {
            proverb = await fetchProverbFromAPI();
        }
        if (!proverb) {
            proverb = getRandomLocalProverb();
        }
        displayProverb(proverb);
    } catch (error) {
        console.error('Unexpected error loading proverb:', error);
        displayProverb(getRandomLocalProverb());
    }
}

async function refreshProverb(event) {
    if (event) event.stopPropagation();
    hideProverbTranslations();
    const refreshBtn = document.querySelector('.proverb-refresh');
    if (refreshBtn) {
        refreshBtn.style.transform = 'rotate(180deg)';
        setTimeout(() => {
            refreshBtn.style.transform = '';
        }, 500);
    }
    await loadProverb();
}

// ==================== LOGO COLOR CYCLE ====================
const LOGO_COLOR_PALETTES = [
    { stroke: 'rgba(255, 255, 255, 0.95)', fill: '#5B7A9D', bandStroke: '#1e2d3d' },
    { stroke: '#FFE8A3', fill: '#4ECDC4', bandStroke: '#1a4a44' },
    { stroke: '#FFD966', fill: '#B19CD9', bandStroke: '#3d2a5c' },
    { stroke: '#A8F0D8', fill: '#FF8B94', bandStroke: '#5c2a32' },
    { stroke: '#B8E4FF', fill: '#96CEB4', bandStroke: '#2a4a38' },
    { stroke: '#F5A962', fill: '#45B7D1', bandStroke: '#1e4a5c' },
    { stroke: '#E8CCFF', fill: '#FFB347', bandStroke: '#5c3d12' },
    { stroke: '#D4F1FF', fill: '#B83B5E', bandStroke: '#4a1528' }
];

let logoColorTimer = null;

function applyLogoPalette(palette) {
    const logo = document.getElementById('siteLogo');
    if (!logo || !palette) return;
    logo.style.setProperty('--logo-stroke', palette.stroke);
    logo.style.setProperty('--logo-band-fill', palette.fill);
    logo.style.setProperty('--logo-band-stroke', palette.bandStroke);
}

function startLogoColorCycle() {
    const logo = document.getElementById('siteLogo');
    if (!logo) return;
    if (logoColorTimer) clearInterval(logoColorTimer);
    let paletteIndex = 0;
    applyLogoPalette(LOGO_COLOR_PALETTES[paletteIndex]);
    logoColorTimer = setInterval(() => {
        paletteIndex = (paletteIndex + 1) % LOGO_COLOR_PALETTES.length;
        applyLogoPalette(LOGO_COLOR_PALETTES[paletteIndex]);
    }, 4200);
}

// ==================== QUOTE SCROLL ====================
const QUOTE_CATEGORY_COLORS = {
    'africa-indigenous': '#2ecc71',
    'africa-kings':      '#c9a227',
    'africa-warriors':   '#b83227',
    'africa-heroes':     '#16a085',
    'africa-wisemen':    '#7d5a2c',
    'worldwide-famous':       '#e91e63',
    'worldwide-continental':  '#3498db',
    'worldwide-popular':      '#f39c12',
    'worldwide-unpopular':    '#7f8c8d',
    'worldwide-trending':     '#8e44ad'
};

// The roll opens on 👑 Abami, so a reader always lands on the kings first.
const QUOTE_DEFAULT_CATEGORY = 'africa-kings';

const QUOTE_AUTHORS_BY_CATEGORY = {
    'africa-indigenous': ['Mansa Musa', 'Shaka Zulu', 'Sundiata Keita', 'Queen Nzinga', 'Idris Alooma'],
    'africa-kings': ['Haile Selassie', 'Moshoeshoe I', 'Menelik II', 'Cetshwayo', 'Lobengula'],
    'africa-warriors': ['Shaka Zulu', 'Queen Amina', 'Samori Ture', 'Taharqa', 'Ahmed Baba'],
    'africa-heroes': ['Nelson Mandela', 'Patrice Lumumba', 'Samora Machel', 'Amílcar Cabral', 'Thomas Sankara'],
    'africa-wisemen': ['Chinua Achebe', 'Wole Soyinka', 'Ngũgĩ wa Thiong\'o', 'Cheikh Anta Diop', 'Ali Mazrui'],
    'worldwide-famous': ['Albert Einstein', 'Mahatma Gandhi', 'Martin Luther King Jr.', 'Winston Churchill', 'Nelson Mandela'],
    'worldwide-continental': ['Simón Bolívar', 'José Martí', 'Kwame Nkrumah', 'Jawaharlal Nehru', 'Sun Yat-sen'],
    'worldwide-popular': ['Leonardo da Vinci', 'Marie Curie', 'Carl Sagan', 'Stephen Hawking', 'Neil Armstrong'],
    'worldwide-unpopular': ['Niccolò Machiavelli', 'Friedrich Nietzsche', 'Karl Marx', 'Ayn Rand', 'Sun Tzu'],
    'worldwide-trending': ['Greta Thunberg', 'Malala Yousafzai', 'Yuval Noah Harari', 'Barack Obama', 'Yuval Harari']
};

const LOCAL_QUOTES_FALLBACK = {
    'africa-indigenous': [
        { quote: 'The strength of the crocodile is in the water.', author: 'Shaka Zulu' },
        { quote: 'A king is a king by his people, not by his throne.', author: 'Sundiata Keita' }
    ],
    'africa-kings': [
        { quote: 'Until the philosophy which holds one race superior and another inferior is finally and permanently discredited, everywhere is war.', author: 'Haile Selassie' },
        { quote: 'I am a king who rules with the help of my people.', author: 'Moshoeshoe I' }
    ],
    'africa-warriors': [
        { quote: 'A warrior does not give up because he is tired; he gives up because the fight is finished.', author: 'Shaka Zulu' },
        { quote: 'The woman who rules is the woman who fears no man.', author: 'Queen Amina' }
    ],
    'africa-heroes': [
        { quote: 'What counts in life is not the mere fact that we have lived. It is what difference we have made to the lives of others that determines the significance of the life we lead.', author: 'Nelson Mandela' },
        { quote: 'A man who has no enemies has no principles.', author: 'Patrice Lumumba' },
        { quote: 'Africa must unite, or it will perish.', author: 'Kwame Nkrumah' }
    ],
    'africa-wisemen': [
        { quote: 'If one finger brought oil it soiled all the others.', author: 'Chinua Achebe' },
        { quote: 'The man who is not afraid of death is already dead.', author: 'Wole Soyinka' },
        { quote: 'Until the lion learns how to write, every story will glorify the hunter.', author: 'Chinua Achebe' }
    ],
    'worldwide-famous': [
        { quote: 'Two things are infinite: the universe and human stupidity; and I\'m not sure about the universe.', author: 'Albert Einstein' },
        { quote: 'Injustice anywhere is a threat to justice everywhere.', author: 'Martin Luther King Jr.' },
        { quote: 'Never give in, never give in, never, never, never, never — in nothing, great or small, large or petty — never give in except to convictions of honour and good sense.', author: 'Winston Churchill' }
    ],
    'worldwide-continental': [
        { quote: 'All who have served the Revolution have plowed the sea.', author: 'Simón Bolívar' },
        { quote: 'A nation that has no faith in itself cannot inspire faith in others.', author: 'José Martí' }
    ],
    'worldwide-popular': [
        { quote: 'When once you have tasted flight, you will forever walk the earth with your eyes turned skyward.', author: 'Leonardo da Vinci' },
        { quote: 'The Cosmos is all that is or was or ever will be.', author: 'Carl Sagan' },
        { quote: 'However difficult life may seem, there is always something you can succeed at.', author: 'Stephen Hawking' }
    ],
    'worldwide-unpopular': [
        { quote: 'He who wishes to be obeyed must know how to command.', author: 'Niccolò Machiavelli' },
        { quote: 'He who has a why to live can bear almost any how.', author: 'Friedrich Nietzsche' },
        { quote: 'The supreme art of war is to subdue the enemy without fighting.', author: 'Sun Tzu' }
    ],
    'worldwide-trending': [
        { quote: 'You are never too small to make a difference.', author: 'Greta Thunberg' },
        { quote: 'One child, one teacher, one book, one pen can change the world.', author: 'Malala Yousafzai' },
        { quote: 'Change is the only constant.', author: 'Yuval Noah Harari' }
    ]
};

/**
 * The figures behind the quote roll come from data/quotes.js, which carries their real
 * sayings, so the card prints the actual quote of the name it shows. If that file ever
 * fails to load, the smaller inline lists above are folded into the same shape instead.
 */
function legacyFiguresFor(category) {
    const names = QUOTE_AUTHORS_BY_CATEGORY[category] || [];
    const pool = LOCAL_QUOTES_FALLBACK[category] || [];
    return names.map(name => ({
        name: name,
        role: '',
        quotes: pool.filter(q => q.author === name).map(q => q.quote)
    }));
}

const QUOTE_FIGURES_BY_CATEGORY = {};
Object.keys(QUOTE_CATEGORY_COLORS).forEach(category => {
    const fromLibrary = window.QUOTES_LIBRARY && window.QUOTES_LIBRARY[category];
    QUOTE_FIGURES_BY_CATEGORY[category] = (fromLibrary && fromLibrary.length)
        ? fromLibrary
        : legacyFiguresFor(category);
});

const QUOTE_FETCH_TIMEOUT_MS = 4000;
const PORTRAIT_FETCH_TIMEOUT_MS = 3500;

function fetchWithTimeoutQuote(url, ms) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return fetch(url, { signal: controller.signal, cache: 'no-store' })
        .finally(() => clearTimeout(timer));
}

function authorMatches(requested, returned) {
    if (!requested || !returned) return false;
    const norm = (s) => s
        .toLowerCase()
        .replace(/\b(jr|sr|ii|iii|iv)\.?\b/g, '')
        .replace(/[^a-zà-ÿ' ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const a = norm(requested);
    const b = norm(returned);
    if (!a || !b) return false;
    if (a === b) return true;
    const lastWord = a.split(' ').pop();
    if (lastWord.length >= 4 && b.includes(lastWord)) return true;
    const backWord = b.split(' ').pop();
    if (backWord.length >= 4 && a.includes(backWord)) return true;
    return false;
}

async function fetchFromQuoteGarden(author) {
    try {
        const url = `https://quote-garden.onrender.com/api/v3/quotes/random?author=${encodeURIComponent(author)}`;
        const res = await fetchWithTimeoutQuote(url, QUOTE_FETCH_TIMEOUT_MS);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const data = json?.data;
        if (!data) throw new Error('empty');
        const first = Array.isArray(data) ? data[0] : data;
        if (!first?.quoteText) throw new Error('missing quoteText');
        if (!authorMatches(author, first.quoteAuthor)) {
            console.warn('[quote] Quote Garden returned a different author:',
                first.quoteAuthor, 'for request', author);
            return null;
        }
        return { quote: first.quoteText, author: first.quoteAuthor || author };
    } catch (err) {
        console.warn('[quote] Quote Garden failed:', err.message);
        return null;
    }
}

async function fetchFromWikiquote(author) {
    try {
        const searchUrl = `https://en.wikiquote.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(author)}&srlimit=5&format=json&origin=*`;
        const searchRes = await fetchWithTimeoutQuote(searchUrl, QUOTE_FETCH_TIMEOUT_MS);
        if (!searchRes.ok) throw new Error(`search HTTP ${searchRes.status}`);
        const searchJson = await searchRes.json();
        const hits = searchJson?.query?.search || [];

        const lastWord = author.toLowerCase().split(/\s+/).pop();
        // Only accept a page that really is this person's quote page, not a place or a
        // relative with the same surname, otherwise the card prints someone else's words
        const match = hits.find(h => authorMatches(author, h.title))
                   || hits.find(h => (h.title || '').toLowerCase().includes(lastWord));
        if (!match) throw new Error('no matching wikiquote page');

        const pageUrl = `https://en.wikiquote.org/w/api.php?action=query&prop=extracts&explaintext=1&titles=${encodeURIComponent(match.title)}&format=json&origin=*`;
        const pageRes = await fetchWithTimeoutQuote(pageUrl, QUOTE_FETCH_TIMEOUT_MS);
        if (!pageRes.ok) throw new Error(`page HTTP ${pageRes.status}`);
        const pageJson = await pageRes.json();
        const pages = pageJson?.query?.pages || {};
        const page = Object.values(pages)[0];
        const text = page?.extract || '';
        if (!text) throw new Error('no extract');

        const candidates = text
            .split(/\n{2,}/)
            .map(s => s.trim())
            .filter(s =>
                s.length > 40 &&
                s.length < 260 &&
                !s.startsWith('=') &&
                !s.includes('Wikiquote') &&
                !s.includes('Wikipedia') &&
                !/^[\w\s]+:$/.test(s)
            );

        if (!candidates.length) throw new Error('no quote candidates');

        const pick = candidates[Math.floor(Math.random() * Math.min(candidates.length, 6))];
        return {
            quote: pick.replace(/^["“”'"'']+|["“”'"'']+$/g, '').trim(),
            author
        };
    } catch (err) {
        console.warn('[quote] Wikiquote failed:', err.message);
        return null;
    }
}

async function fetchOnlineQuote(author) {
    const garden = await fetchFromQuoteGarden(author);
    if (garden) return garden;
    const wikiquote = await fetchFromWikiquote(author);
    if (wikiquote) return wikiquote;
    return null;
}

async function fetchAuthorPortrait(author) {
    if (!author) return null;
    const nameParts = author
        .replace(/[^A-Za-zÀ-ÿ' -]/g, '')
        .split(/\s+/)
        .filter(Boolean);
    const lastName = (nameParts[nameParts.length - 1] || '').toLowerCase();

    const tryTitle = async (title) => {
        try {
            const url = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageimages|pageprops&format=json&pithumbsize=220&redirects=1&origin=*`;
            const res = await fetchWithTimeoutQuote(url, PORTRAIT_FETCH_TIMEOUT_MS);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            const pages = json?.query?.pages || {};
            const page = Object.values(pages)[0];
            if (!page || page.missing !== undefined) return null;
            if (page.pageprops?.disambiguation !== undefined) return null;
            const pageTitle = (page.title || '').toLowerCase();
            if (lastName && !pageTitle.includes(lastName)) return null;
            const thumb = page.thumbnail?.source;
            if (!thumb) return null;
            if (!/\.(jpe?g|png|svg|webp)(\?|$)/i.test(thumb)) return null;
            return thumb;
        } catch (err) {
            console.warn('[portrait] lookup failed for', title, err.message);
            return null;
        }
    };

    let thumb = await tryTitle(author);
    if (thumb) return thumb;

    const cleaned = author
        .replace(/\b(jr|sr|ii|iii|iv)\.?\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (cleaned && cleaned.toLowerCase() !== author.toLowerCase()) {
        thumb = await tryTitle(cleaned);
        if (thumb) return thumb;
    }

    try {
        const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(author)}&srlimit=5&format=json&origin=*`;
        const res = await fetchWithTimeoutQuote(searchUrl, PORTRAIT_FETCH_TIMEOUT_MS);
        if (res.ok) {
            const json = await res.json();
            const hits = json?.query?.search || [];
            const match = hits.find(h => {
                const t = (h.title || '').toLowerCase();
                return lastName && t.includes(lastName);
            });
            if (match) {
                thumb = await tryTitle(match.title);
                if (thumb) return thumb;
            }
        }
    } catch (err) {
        console.warn('[portrait] search failed for', author, err.message);
    }

    return null;
}

let quoteRollState = {
    category: QUOTE_DEFAULT_CATEGORY,
    figures: [],
    index: 0,
    timer: null,
    autoAdvanceMs: 77000,
    paintToken: 0,
    shown: {},                 // category:name -> how many of that figure's lines have been used
    translateOn: false         // the reader asked for the Kinyarwanda rendering, keep it on
};

/**
 * Pick the next saying of the figure currently on screen. Every line returned here belongs
 * to that figure, which is the point: the old code grabbed any quote from the category pool
 * (and finally a made-up placeholder), so the card often printed someone else's words under
 * the wrong name.
 */
function nextQuoteFor(figure, category) {
    const quotes = (figure && figure.quotes) || [];
    if (!quotes.length) return null;
    const key = category + ':' + figure.name;
    const at = (quoteRollState.shown[key] || 0) % quotes.length;
    quoteRollState.shown[key] = at + 1;
    return { quote: quotes[at], author: figure.name, role: figure.role || '' };
}

function shuffleArray(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function buildQuoteCardHTML(q, color, direction, portraitUrl, loading) {
    const initials = (q.author || '?')
        .split(/\s+/)
        .map(w => w.charAt(0).toUpperCase())
        .slice(0, 2)
        .join('');

    const portraitInner = portraitUrl
        ? `<img src="${portraitUrl}" alt="${escapeHtml(q.author || '')}" onerror="this.replaceWith(document.createTextNode('${initials}'))">`
        : `<span class="flyer__initials">${initials}</span>`;

    const animClass = direction === 'up' ? 'flyer--enter-up'
                     : direction === 'down' ? 'flyer--enter-down'
                     : '';
    const loadingClass = loading ? 'flyer--loading' : '';

    return `
        <div class="flyer ${animClass} ${loadingClass}" style="--flyer-accent:${color};">
            <div class="flyer__roll flyer__roll--top"></div>
            <div class="flyer__paper">
                <div class="flyer__portrait">${portraitInner}</div>
                <p class="flyer__quote">“${escapeHtml(q.quote || '')}”</p>
                <p class="flyer__quote-rw" hidden></p>
                <span class="flyer__author">— ${escapeHtml(q.author || '')}</span>
                ${q.role ? `<span class="flyer__role">${escapeHtml(q.role)}</span>` : ''}
                ${loading ? '' : `
                <button type="button" class="quote-trans-btn" onclick="toggleQuoteTranslation(this)">
                    ${window.AF ? AF.icon('africa') : ''}<span class="qt-label">Mu Kinyarwanda</span>
                </button>`}
            </div>
            <div class="flyer__roll flyer__roll--bottom"></div>
        </div>
    `;
}

// ==================== QUOTE ROLL: KINYARWANDA RENDERING ====================
const QUOTE_RW_CACHE = new Map();     // english line -> kinyarwanda line (null when it failed)

function quoteCardParts(btn) {
    const paper = btn.closest('.flyer__paper');
    if (!paper) return {};
    return {
        en: paper.querySelector('.flyer__quote'),
        rw: paper.querySelector('.flyer__quote-rw'),
        label: btn.querySelector('.qt-label')
    };
}

async function showQuoteTranslation(en, rw, label) {
    // only the printed line is read, so nothing here is ever taken as markup
    const text = (en.textContent || '').replace(/^[\s“”"']+|[\s“”"']+$/g, '');
    if (!text) return;
    if (!QUOTE_RW_CACHE.has(text)) {
        rw.hidden = false;
        rw.classList.add('is-pending');
        rw.textContent = 'Birahindurwa...';
        if (label) label.textContent = 'Birahindurwa...';
        const out = await translateProverbLang(text, 'en', 'rw');
        QUOTE_RW_CACHE.set(text, out && String(out).trim() ? String(out).trim() : null);
    }
    const value = QUOTE_RW_CACHE.get(text);
    rw.classList.remove('is-pending');
    if (!value) {
        rw.textContent = 'Ntibyashobotse guhindura iyi nteruro.';
        if (label) label.textContent = 'Ongera ugerageze';
        return;
    }
    rw.textContent = value;
    rw.hidden = false;
    if (label) label.textContent = 'Hisha mu Kinyarwanda';
}

async function toggleQuoteTranslation(btn) {
    const { en, rw, label } = quoteCardParts(btn);
    if (!en || !rw) return;
    if (!rw.hidden && !rw.classList.contains('is-pending')) {
        rw.hidden = true;
        quoteRollState.translateOn = false;
        if (label) label.textContent = 'Mu Kinyarwanda';
        return;
    }
    quoteRollState.translateOn = true;
    await showQuoteTranslation(en, rw, label);
}

// once the option is on, every card that rolls in gets rendered the same way
function translateFreshQuoteCard() {
    const paper = document.querySelector('#quoteRollList .flyer__paper');
    if (!paper) return;
    const en = paper.querySelector('.flyer__quote');
    const rw = paper.querySelector('.flyer__quote-rw');
    const label = paper.querySelector('.qt-label');
    if (en && rw) showQuoteTranslation(en, rw, label);
}

// ==================== QUOTE ROLL: WHERE IT SITS ====================
// A wide screen keeps the roll as the right hand rail of .home-layout. On a small
// screen it is lifted out of that grid and placed straight above the button group
// (Ikora-nkuru / Ibyakusanyijwe / Ibarurizo / Ishakishe) instead of at the page end.
const QUOTE_ROLL_SMALL = window.matchMedia('(max-width: 1099px)');

function placeQuoteRollForViewport() {
    const roll = document.getElementById('quoteRoll');
    const tabs = document.querySelector('.nav-tabs');
    const grid = document.querySelector('.home-layout');
    if (!roll || !tabs || !grid) return;
    if (QUOTE_ROLL_SMALL.matches) {
        if (roll.nextElementSibling !== tabs) tabs.parentElement.insertBefore(roll, tabs);
    } else if (roll.parentElement !== grid) {
        grid.appendChild(roll);
    }
}

if (QUOTE_ROLL_SMALL.addEventListener) {
    QUOTE_ROLL_SMALL.addEventListener('change', placeQuoteRollForViewport);
} else {
    QUOTE_ROLL_SMALL.addListener(placeQuoteRollForViewport);   // older Safari
}

async function paintQuoteRoll(direction) {
    const list = document.getElementById('quoteRollList');
    if (!list) return;

    const figure = quoteRollState.figures[quoteRollState.index];
    if (!figure) {
        list.innerHTML = `<div class="quote-roll-empty">Nta magambo abonetse muri itsinda ryatoranyijwe.</div>`;
        return;
    }

    const color = QUOTE_CATEGORY_COLORS[quoteRollState.category]
               || QUOTE_CATEGORY_COLORS[QUOTE_DEFAULT_CATEGORY];

    // The library line is what gets printed; the web is only consulted for a figure the
    // library has no saying for, so a card is never left empty
    let shown = nextQuoteFor(figure, quoteRollState.category);
    const myToken = ++quoteRollState.paintToken;
    list.innerHTML = buildQuoteCardHTML(
        shown || { quote: 'Irashakisha amagambo...', author: figure.name, role: figure.role || '' },
        color, direction, null, true);

    if (!shown) shown = await fetchOnlineQuote(figure.name);
    const portraitUrl = await fetchAuthorPortrait(figure.name);

    if (myToken !== quoteRollState.paintToken) return;
    if (!shown) {
        list.innerHTML = `<div class="quote-roll-empty">Nta gambo ribonetse kuri ${escapeHtml(figure.name)}.</div>`;
        return;
    }
    list.innerHTML = buildQuoteCardHTML(shown, color, direction, portraitUrl, false);
    if (quoteRollState.translateOn) translateFreshQuoteCard();
}

function scheduleQuoteAutoAdvance() {
    if (quoteRollState.timer) clearTimeout(quoteRollState.timer);
    quoteRollState.timer = setTimeout(() => {
        quoteRollNext(true);
    }, quoteRollState.autoAdvanceMs);
}

function setQuoteCategory(category, preserveIndex) {
    const key = QUOTE_FIGURES_BY_CATEGORY[category]
        ? category
        : QUOTE_DEFAULT_CATEGORY;
    quoteRollState.category = key;

    const figures = QUOTE_FIGURES_BY_CATEGORY[key] || [];
    quoteRollState.figures = shuffleArray(figures);
    if (!preserveIndex) quoteRollState.index = 0;
    if (quoteRollState.index >= quoteRollState.figures.length) quoteRollState.index = 0;

    const sel = document.getElementById('quoteContinentSelect');
    if (sel && sel.value !== key) sel.value = key;

    paintQuoteRoll('');
    scheduleQuoteAutoAdvance();
}

function onQuoteCategoryChange(value) {
    setQuoteCategory(value, false);
}

function quoteRollNext() {
    if (!quoteRollState.figures.length) return;
    quoteRollState.index = (quoteRollState.index + 1) % quoteRollState.figures.length;
    paintQuoteRoll('down');
    scheduleQuoteAutoAdvance();
}

function quoteRollPrev() {
    if (!quoteRollState.figures.length) return;
    quoteRollState.index = (quoteRollState.index - 1 + quoteRollState.figures.length) % quoteRollState.figures.length;
    paintQuoteRoll('up');
    scheduleQuoteAutoAdvance();
}

function renderQuoteRoll(category) {
    setQuoteCategory(category || QUOTE_DEFAULT_CATEGORY, false);
}

// ==================== EXTERNAL REFERENCES (multi-source) ====================
const REFERENCES_CACHE = new Map();       // cache key (title) -> array of references

const REFERENCE_SOURCES = [
    { key: 'wikipedia',  label: 'Wikipedia',       color: '#3498db' },
    { key: 'wikidata',   label: 'Wikidata',        color: '#9b59b6' },
    { key: 'wikivoyage', label: 'Wikivoyage',      color: '#27ae60' },
    { key: 'openlibrary', label: 'Open Library',   color: '#e67e22' },
    { key: 'archive',    label: 'Internet Archive', color: '#16a085' }
];

/**
 * Detect whether the text is already Kinyarwanda. Whole-word markers are counted for each
 * language instead of loose substrings, because the old version matched ' wa '/' mu '/
 * ' ing ' and could read an English paragraph as Kinyarwanda — and then a Kinyarwanda story
 * written by an author got sent through the en→rw translator and came back mangled.
 */
const KINYARWANDA_MARKERS = new Set([
    'na', 'muri', 'mu', 'ku', 'ni', 'kuri', 'kandi', 'ariko', 'cyakora', 'ndetse', 'bityo',
    'gusa', 'cyane', 'niba', 'iyo', 'uko', 'kuko', 'jye', 'twe', 'mwe', 'wowe', 'bose',
    'uri', 'turi', 'bari', 'yari', 'wari', 'uzaba', 'azaba', 'tuzaba', 'bazaba', 'nini',
    'nyinshi', 'macye', 'nziza', 'mwiza', 'byiza', 'kubi', 'gukora', 'gukundira', 'guhindura',
    'gusoma', 'kwandika', 'kubaka', 'kurwanya', 'gutanga', 'kumenya', 'kuvuga', 'gushaka',
    'igihugu', 'ibihugu', 'umuntu', 'abantu', 'umwami', 'abami', 'ubwami', 'inkuru',
    'amateka', 'umuco', 'imico', 'intambara', 'umwaka', 'imyaka', 'igihe', 'ubuzima',
    'urupfu', 'umuryango', 'imiryango', 'ishuri', 'amashuri', 'ubumwe', 'ubwisanzure',
    'kinyarwanda', 'abanyarwanda', 'banyarwanda', 'ikinyejana', 'imyiteguro', 'umujyi',
    'imijyi', 'umurage', 'ubutwari', 'ubwenge', 'urumuri', 'umwijima', 'amagambo', 'ijambo',
    'ya', 'bya', 'nti', 'ubwo', 'nuko', 'yitwa', 'bazwi', 'harimo', 'kirimo', 'birimo', 'kugeza',
    'rwanda', 'nyarwanda', 'muraho', 'ngiye', 'dore', 'kane'
]);

const ENGLISH_MARKERS = new Set([
    'the', 'and', 'of', 'to', 'in', 'was', 'were', 'that', 'this', 'these', 'those', 'with',
    'for', 'from', 'have', 'has', 'had', 'they', 'their', 'there', 'which', 'who', 'when',
    'where', 'while', 'because', 'about', 'between', 'into', 'over', 'under', 'then', 'once',
    'here', 'why', 'how', 'what', 'your', 'ours', 'its', 'his', 'hers', 'some', 'such',
    'most', 'more', 'other', 'many', 'much', 'each', 'every', 'all', 'any', 'but', 'not',
    'so', 'if', 'as', 'at', 'an', 'on', 'by', 'he', 'she', 'it', 'we', 'us', 'me', 'my',
    'you', 'out', 'up', 'down', 'again', 'further', 'both', 'few', 'own', 'same', 'than',
    'too', 'very', 'can', 'will', 'just', 'should', 'now', 'during', 'after', 'before',
    'them', 'been', 'were', 'are', 'am', 'is', 'would', 'could', 'must', 'may', 'might', 'among'
]);

const KINYARWANDA_CLUSTERS = ['ny', 'cy', 'gy', 'kw', 'gw', 'tw', 'dw', 'mb', 'nd', 'ng', 'nj', 'rg', 'mp'];

// Noun-class prefixes (um-, ab-, in-, ku-, ru- ...) shape nearly every Kinyarwanda word. They
// are only trusted when the text holds no English stop-word at all, because English shares a
// few of these letter runs ('independence', 'imperial', 'warrior' ...).
const KINYARWANDA_PREFIXES = /^(um|ur|uk|ug|uw|in|im|ik|is|iy|iz|ab|ib|ir|kw|ky|gw|ny|cy|mw|mv|mb|nd|ng|nj|nk|nt|mp|bu|du|ru|tu|jy|sh)/;

function looksLikeKinyarwanda(text) {
    if (!text) return false;
    const tokens = String(text).toLowerCase()
        .replace(/[^a-zà-ÿ' ]+/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 1);
    if (!tokens.length) return false;

    let rw = 0, en = 0;
    tokens.forEach(t => {
        if (KINYARWANDA_MARKERS.has(t)) rw++;
        if (ENGLISH_MARKERS.has(t)) en++;
    });

    // Any English signal stronger than the Kinyarwanda one means the text needs translating
    if (en > rw) return false;
    if (rw >= 3) return true;

    // Short titles carry too few markers to reach 3, so fall back on word structure:
    // Kinyarwanda is built on prenasalled and palatal clusters (mb, nd, ny, cy, gw, kw, rg)
    let struct = 0;
    tokens.forEach(t => {
        // English endings in -ing/-ong/-ang ('singing', 'among', 'kings') must not be read as
        // the 'ng' cluster; Kinyarwanda words almost never close on a consonant
        let w = t;
        while (w.length >= 4 && /[aeiou]ng$/.test(w)) w = w.slice(0, -3);
        if (KINYARWANDA_CLUSTERS.some(c => w.includes(c))) struct++;
    });
    let prefixes = 0;
    if (en === 0) tokens.forEach(t => { if (KINYARWANDA_PREFIXES.test(t)) prefixes++; });
    const shape = struct + prefixes;

    if (rw >= 1 && shape >= 2) return true;
    // no English word at all and the phrasing is Kinyarwanda through and through
    if (en === 0 && struct >= 2 && shape >= 4) return true;
    // A title of a few words can miss every cluster ('Umukuru wa Rukara'), so two noun-class
    // openings across at least three words are accepted as well
    return en === 0 && prefixes >= 2 && tokens.length >= 3;
}

/**
 * Translate a title to English if it looks non-English.
 * Uses the existing RapidAPI + MyMemory chain.
 */
async function translateTitleForSearch(title) {
    if (!title) return '';
    if (!looksLikeKinyarwanda(title)) return title;
    try {
        const rapid = await translateWithRapidAPILang(title, 'rw', 'en');
        if (rapid && rapid !== title) return rapid;
        const mm = await translateWithMyMemoryLang(title, 'rw', 'en');
        if (mm && mm !== title) return mm;
    } catch (err) {
        console.warn('[refs] translation failed:', err.message);
    }
    return title;
}

/**
 * Extract the most "searchable" words from a title.
 * Prefers capitalized words, numbers, and 5+ char tokens.
 */
function extractSearchKeywords(title) {
    if (!title) return [];
    const tokens = String(title)
        .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
        .split(/\s+/)
        .filter(w => w.length >= 4 && !/^\d+$/.test(w));
    // Dedupe, preserve case, prefer longer tokens
    const seen = new Set();
    return tokens
        .filter(w => {
            const k = w.toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        })
        .sort((a, b) => b.length - a.length)
        .slice(0, 5);
}

// ---------- SOURCE: Wikipedia (top 3 hits) ----------
async function fetchFromWikipedia(query) {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json&origin=*`;
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const hits = data?.query?.search || [];
        return hits.map(h => ({
            source: 'wikipedia',
            title: h.title,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`,
            snippet: (h.snippet || '').replace(/<[^>]+>/g, '').slice(0, 150)
        }));
    } catch (err) {
        console.warn('[refs] wikipedia failed:', err.message);
        return [];
    }
}

// ---------- SOURCE: Wikivoyage (travel guides, places) ----------
async function fetchFromWikivoyage(query) {
    const url = `https://en.wikivoyage.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=2&format=json&origin=*`;
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const hits = data?.query?.search || [];
        return hits.map(h => ({
            source: 'wikivoyage',
            title: h.title,
            url: `https://en.wikivoyage.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`,
            snippet: (h.snippet || '').replace(/<[^>]+>/g, '').slice(0, 150)
        }));
    } catch (err) {
        console.warn('[refs] wikivoyage failed:', err.message);
        return [];
    }
}

// ---------- SOURCE: Wikidata (structured entities) ----------
async function fetchFromWikidata(query) {
    const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=en&limit=2&format=json&origin=*`;
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const hits = data?.search || [];
        return hits.map(h => ({
            source: 'wikidata',
            title: h.label || h.id,
            url: h.concepturi || `https://www.wikidata.org/wiki/${h.id}`,
            snippet: (h.description || '').slice(0, 150)
        }));
    } catch (err) {
        console.warn('[refs] wikidata failed:', err.message);
        return [];
    }
}

// ---------- SOURCE: Open Library (books) ----------
async function fetchFromOpenLibrary(query) {
    const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=2`;
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const docs = data?.docs || [];
        return docs.map(d => ({
            source: 'openlibrary',
            title: d.title + (d.author_name ? ` — ${d.author_name[0]}` : ''),
            url: d.key ? `https://openlibrary.org${d.key}` : 'https://openlibrary.org',
            snippet: d.first_publish_year ? `First published ${d.first_publish_year}` : (d.subject ? d.subject.slice(0, 3).join(', ') : '')
        }));
    } catch (err) {
        console.warn('[refs] openlibrary failed:', err.message);
        return [];
    }
}

// ---------- SOURCE: Internet Archive (historical documents) ----------
async function fetchFromInternetArchive(query) {
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier&fl[]=title&fl[]=year&rows=2&output=json`;
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const docs = data?.response?.docs || [];
        return docs.map(d => ({
            source: 'archive',
            title: d.title || d.identifier,
            url: `https://archive.org/details/${d.identifier}`,
            snippet: d.year ? `Year: ${d.year}` : ''
        }));
    } catch (err) {
        console.warn('[refs] internet archive failed:', err.message);
        return [];
    }
}

/**
 * Master fetcher: translate, extract keywords, query all sources in parallel,
 * dedupe, and cap results.
 */
async function fetchReferences(title, extraKeywords) {
    if (!title || typeof title !== 'string') return [];

    // Clean title
    const cleanTitle = title
        .replace(/\s*\([^)]*\)/g, '')
        .replace(/["""'']/g, '')
        .replace(/\s*[-—:•].*$/g, '')
        .replace(/\s*\.{2,}$/g, '')
        .trim()
        .slice(0, 120);

    if (!cleanTitle) return [];

    // Cache key includes the original title so translations stay cached
    const cacheKey = cleanTitle.toLowerCase();
    if (REFERENCES_CACHE.has(cacheKey)) return REFERENCES_CACHE.get(cacheKey);

    // 1. Translate the title if it looks Kinyarwanda
    let searchTitle = cleanTitle;
    if (looksLikeKinyarwanda(cleanTitle)) {
        searchTitle = await translateTitleForSearch(cleanTitle);
        console.log(`[refs] translated "${cleanTitle}" → "${searchTitle}"`);
    }

    // 2. Build query list
    const queries = [searchTitle];

    // Add individual keywords (each gets its own parallel search)
    const keywords = extractSearchKeywords(searchTitle).slice(0, 2);
    keywords.forEach(k => queries.push(k));

    // Add explicit keywords from the flyer (usually English)
    if (Array.isArray(extraKeywords)) {
        extraKeywords
            .filter(k => typeof k === 'string' && k.trim().length >= 3)
            .slice(0, 2)
            .forEach(k => queries.push(k.trim()));
    }

    // 3. Fire all queries × all sources in parallel
    const allFetches = [];
    queries.forEach(q => {
        allFetches.push(fetchFromWikipedia(q));
        allFetches.push(fetchFromWikivoyage(q));
        allFetches.push(fetchFromWikidata(q));
        allFetches.push(fetchFromOpenLibrary(q));
        allFetches.push(fetchFromInternetArchive(q));
    });

    const results = await Promise.all(allFetches);

    // 4. Flatten and dedupe by URL
    const seen = new Set();
    const merged = [];
    for (const batch of results) {
        for (const r of batch) {
            if (seen.has(r.url)) continue;
            seen.add(r.url);
            merged.push(r);
        }
    }

    // 5. Cap at 6 results, prefer Wikipedia/Wikivoyage first
    const priority = { wikipedia: 0, wikivoyage: 1, wikidata: 2, openlibrary: 3, archive: 4 };
    merged.sort((a, b) => (priority[a.source] ?? 9) - (priority[b.source] ?? 9));
    const final = merged.slice(0, 6);

    REFERENCES_CACHE.set(cacheKey, final);
    return final;
}

/**
 * Build the inner HTML of the dropdown (the list of references).
 */
function renderReferencesListHTML(refs) {
    if (!Array.isArray(refs) || refs.length === 0) {
        return `<div class="flyer-references-empty">Nta bihamya bibonetse kuri iyi nkuru.</div>`;
    }
    return `
        <ul class="flyer-references-list">
            ${refs.map(r => {
                const src = REFERENCE_SOURCES.find(s => s.key === r.source);
                const label = src ? src.label : r.source;
                return `
                    <li>
                        <a href="${r.url}" target="_blank" rel="noopener noreferrer">
                            <span class="flyer-references-source" style="color:${src ? src.color : '#666'}">${label}</span>
                            · ${escapeHtml(r.title)}
                        </a>
                        ${r.snippet ? `<span class="flyer-references-snippet">${escapeHtml(r.snippet)}…</span>` : ''}
                    </li>
                `;
            }).join('')}
        </ul>
    `;
}

/**
 * Toggle the dropdown for one flyer.
 */
async function toggleReferences(flyerId, title, event) {
    if (event) event.stopPropagation();

    let wrapper = null;
    if (event && event.currentTarget) {
        wrapper = event.currentTarget.closest('.flyer-references');
    }
    if (!wrapper) {
        wrapper = document.querySelector(`[data-refs-for="${flyerId}"]`);
    }
    if (!wrapper) return;

    const body = wrapper.querySelector('.flyer-references-body');
    const toggle = wrapper.querySelector('.flyer-references-toggle');
    const currentlyOpen = wrapper.classList.contains('open');

    if (currentlyOpen) {
        wrapper.classList.remove('open');
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
        return;
    }

    wrapper.classList.add('open');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');

    if (body && body.dataset.loaded !== '1') {
        body.innerHTML = `<div class="flyer-references-loading">
            <span class="loading-spinner"></span> Turashaka ibihamya...
        </div>`;
        try {
            // Find the flyer to grab its keywords
            const flyer = flyersCollection.find(f => String(f.id) === String(flyerId));
            const refs = await fetchReferences(title, flyer?.keywords || []);
            body.innerHTML = renderReferencesListHTML(refs);
            body.dataset.loaded = '1';
        } catch (err) {
            body.innerHTML = `<div class="flyer-references-empty">Ntibyakunze gushaka ibihamya.</div>`;
        }
    }
}

// ==================== GLOBAL EXPORTS ====================
window.showTab = showTab;
window.handleFileUpload = handleFileUpload;
window.extractStories = extractStories;
window.generateFlyer = generateFlyer;
window.openEditor = openEditor;
window.closeEditor = closeEditor;
window.saveEditedStory = saveEditedStory;
window.toggleFlyerExpansion = toggleFlyerExpansion;
window.handleLike = handleLike;
window.handleKnew = handleKnew;
window.handleDidntKnow = handleDidntKnow;
window.toggleComments = toggleComments;
window.addComment = addComment;
window.filterByContinent = filterByContinent;
window.filterByCategory = filterByCategory;
window.sortBy = sortBy;
window.clearAllFilters = clearAllFilters;
window.showLoginModal = showLoginModal;
window.hideLoginModal = hideLoginModal;
window.showLoginForm = showLoginForm;
window.showRegisterForm = showRegisterForm;
window.handleLogin = handleLogin;
window.handleRegister = handleRegister;
window.continueAsAnonymous = continueAsAnonymous;
window.updateUserStatus = updateUserStatus;
window.showUserAccount = showUserAccount;
window.getCurrentUser = getCurrentUser;
window.uploadFlyerPicture = uploadFlyerPicture;
window.uploadFlyerPictureForStory = uploadFlyerPictureForStory;
window.applyFlyerImageUrl = applyFlyerImageUrl;
window.refreshAllColors = refreshAllColors;
window.focusFlyer = focusFlyer;
window.closeFlyerFocus = closeFlyerFocus;
window.stepFlyerFocus = stepFlyerFocus;
window.setFlyerView = setFlyerView;
window.destroyFlyerWall = destroyFlyerWall;
window.refreshProverb = refreshProverb;
window.toggleProverbTranslations = toggleProverbTranslations;
window.showProverbTranslations = toggleProverbTranslations; // alias
window.hideProverbTranslations = hideProverbTranslations;
window.loadProverb = loadProverb;
window.quoteRollNext = quoteRollNext;
window.quoteRollPrev = quoteRollPrev;
window.onQuoteCategoryChange = onQuoteCategoryChange;
window.renderQuoteRoll = renderQuoteRoll;
window.shareFlyer = shareFlyer;
window.hideShareSheet = hideShareSheet;
window.setShareMode = setShareMode;
window.copyShareSheetLink = copyShareSheetLink;
window.shareSheetSend = shareSheetSend;
window.downloadShareSheetImage = downloadShareSheetImage;

// ==================== INIT ====================
document.addEventListener('DOMContentLoaded', async () => {
    const userRole = localStorage.getItem('wrzkk_user_role');
    if (!userRole) setTimeout(() => showLoginModal(), 500);
    else updateUserStatus();

    // Proverb FIRST, so it never waits on the cloud fetch
    loadProverb();

    // ==================== LOCAL DEDUPE ====================
function dedupeLocalStorage() {
    try {
        const raw = localStorage.getItem('wrzkk_flyers');
        if (!raw) return;
        const list = JSON.parse(raw) || [];
        if (!Array.isArray(list) || list.length < 2) return;

        const seen = new Map();      // normalized title -> flyer
        const kept = [];
        let removed = 0;

        for (const f of list) {
            const key = String(f.title || '').trim().toLowerCase();
            if (!key) {
                kept.push(f);
                continue;
            }
            if (seen.has(key)) {
                // Prefer the one that already has a UUID (cloud-synced)
                const existing = seen.get(key);
                const existingIsUuid = /^[0-9a-f]{8}-/i.test(String(existing.id));
                const thisIsUuid = /^[0-9a-f]{8}-/i.test(String(f.id));
                if (!existingIsUuid && thisIsUuid) {
                    // Replace the older non-UUID one
                    const idx = kept.indexOf(existing);
                    if (idx !== -1) kept[idx] = f;
                    seen.set(key, f);
                }
                removed++;
                continue;
            }
            seen.set(key, f);
            kept.push(f);
        }

        if (removed > 0) {
            cacheFlyers(kept);
            console.log(`🧹 Local dedupe: removed ${removed} duplicates (${list.length} → ${kept.length})`);
        }
    } catch (err) {
        console.warn('Local dedupe failed:', err.message);
    }
}

    // Collection can load in parallel. Whatever happens inside it, the page must still
    // paint the stories it managed to read instead of leaving an empty collection.
    initializeCollection().catch(err => {
        console.error('❌ initializeCollection failed:', err);
        if (!flyersCollection.length) flyersCollection = safeParse(localStorage.getItem('wrzkk_flyers')) || [];
        updateCollectionCount();
        displayFlyers();
    });

    // Read ?cat= and ?cont= from the URL and pre-apply filters
(function applyUrlFilters() {
    const params = new URLSearchParams(window.location.search);
    const cat = params.get('cat');
    const cont = params.get('cont');
    if (cat || cont) {
        if (cat) currentFilters.category = cat;
        if (cont) currentFilters.continent = cont;
        // Update the dropdown labels
        if (cat && CATEGORY_NAMES[cat]) {
            const el = document.getElementById('selectedCategory');
            if (el) el.textContent = CATEGORY_NAMES[cat];
        }
        if (cont && CONTINENT_NAMES[cont]) {
            const el = document.getElementById('selectedContinent');
            if (el) el.textContent = CONTINENT_NAMES[cont];
        }
        displayFlyers();
        updateActiveFilters();
        // Switch to the collection tab
        showTab('collection');
    }
})();

    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            currentFilters.search = e.target.value.toLowerCase();
            displayFlyers();
            updateActiveFilters();
        });
    }

    setTimeout(addColorRefreshButton, 1000);
    initFlyerCloud();
    startLogoColorCycle();

    // Quote roll init — respects the <option selected> in HTML
    placeQuoteRollForViewport();
    const sel = document.getElementById('quoteContinentSelect');
    if (sel) onQuoteCategoryChange(sel.value);

    // Real-time sync with Supabase
    startFlyerRealtime();

    // Manager link: only shown to approved managers (checked from cloud)
    // Runs after account-bar.js has finished rebuilding the nav.
    setTimeout(injectManagerLink, 300);
});
