/* =====================================================================
   AFRICAN FLAT-VECTOR UI ICON SET
   ---------------------------------------------------------------------
   Every casual emoji that used to sit on a button is replaced by one of
   these hand-drawn symbols. They follow the picture grid in Images/:
   chunky solid shapes, no thin outlines, symmetric, two tones only -
   the body takes the colour of the button (currentColor) and one small
   detail carries the site yellow so the icons read as part of the brand.

   Usage:  <svg class="af-ico" aria-hidden="true"><use href="#af-search"></use></svg>
   From JS: AF.icon('search')  ->  that same string
   ===================================================================== */
(function () {
    'use strict';

    // the warm detail colour; light panels swap it in styles.css
    const A = 'style="fill:var(--af-2,#FEEB00)"';
    const AS = 'style="stroke:var(--af-2,#FEEB00)"';

    const P = {
        /* ---- finding / opening things ---- */
        search: '<circle cx="20" cy="20" r="12" fill="none" stroke="currentColor" stroke-width="6"/>' +
            '<path d="M29 29l12 12" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>' +
            '<circle cx="20" cy="20" r="4" ' + A + '/>',
        refresh: '<path d="M40 26a16 16 0 1 1-5-13" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>' +
            '<path d="M42 4l1 12-12 1z" ' + A + '/>',
        'chev-down': '<path d="M11 17l13 13 13-13" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
        'chev-up': '<path d="M11 31l13-13 13 13" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
        'chev-left': '<path d="M31 11l-13 13 13 13" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
        'chev-right': '<path d="M17 11l13 13-13 13" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
        close: '<path d="M11 11l26 26M37 11L11 37" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>',
        check: '<path d="M7 26l10 10L41 11" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>',
        plus: '<path d="M24 9v30M9 24h30" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>',
        minus: '<path d="M9 24h30" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>',
        info: '<circle cx="24" cy="24" r="18" fill="currentColor"/><path d="M24 21v12" stroke-width="5" stroke-linecap="round" ' + AS + ' fill="none"/>' +
            '<circle cx="24" cy="14" r="3" ' + A + '/>',
        warn: '<path d="M24 5l20 35H4z" fill="currentColor"/><rect x="21" y="17" width="6" height="13" rx="3" ' + A + '/>' +
            '<circle cx="24" cy="34" r="3" ' + A + '/>',
        help: '<circle cx="24" cy="24" r="18" fill="currentColor"/>' +
            '<path d="M19 19a6 6 0 0 1 11 2c0 4-5 4-5 8" fill="none" stroke-width="5" stroke-linecap="round" ' + AS + '/>' +
            '<circle cx="25" cy="34" r="3" ' + A + '/>',

        /* ---- places of the world ---- */
        africa: '<path d="M11 8c4-2 11-3 16-3 3 0 5 1 6 3 1 2 1 4 3 6 3 1 6 2 8 4-2 2-4 3-7 4-1 4-3 8-5 12-2 4-4 7-7 8-2-1-3-4-4-7-2-3-4-5-6-7-3-1-6-2-8-5-2-2-2-5-1-8 1-3 3-6 5-8 1-1 2-1 3-2z" fill="currentColor"/>' +
            '<path d="M37 30c2 2 2 6 0 9-1 2-3 1-3-2s1-6 3-7z" ' + A + '/>',
        globe: '<circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="5"/>' +
            '<ellipse cx="24" cy="24" rx="7" ry="17" fill="none" stroke="currentColor" stroke-width="4"/>' +
            '<path d="M7 24h34" stroke-width="4" ' + AS + '/>',
        compass: '<path d="M6 12l12-4 12 4 12-4v32l-12 4-12-4-12 4z" fill="currentColor"/>' +
            '<path d="M18 8v32M30 12v32" stroke-width="3" stroke-opacity=".35" stroke="#0b1c4d" fill="none"/>' +
            '<circle cx="24" cy="24" r="5" ' + A + '/>',
        pin: '<path d="M24 4c8 0 14 6 14 14 0 10-14 26-14 26S10 28 10 18C10 10 16 4 24 4z" fill="currentColor"/>' +
            '<circle cx="24" cy="18" r="6" ' + A + '/>',
        cloud: '<path d="M15 37a10 10 0 0 1 2-20 13 13 0 0 1 25 3 8 8 0 0 1-1 17z" fill="currentColor"/>',
        wall: '<rect x="5" y="6" width="17" height="16" rx="5" fill="currentColor"/><rect x="26" y="6" width="17" height="16" rx="5" ' + A + '/>' +
            '<rect x="5" y="26" width="17" height="16" rx="5" ' + A + '/><rect x="26" y="26" width="17" height="16" rx="5" fill="currentColor"/>',
        list: '<rect x="14" y="10" width="30" height="6" rx="3" fill="currentColor"/><rect x="14" y="21" width="30" height="6" rx="3" fill="currentColor"/>' +
            '<rect x="14" y="32" width="30" height="6" rx="3" fill="currentColor"/>' +
            '<circle cx="7" cy="13" r="3" ' + A + '/><circle cx="7" cy="24" r="3" ' + A + '/><circle cx="7" cy="35" r="3" ' + A + '/>',
        mouse: '<rect x="13" y="4" width="22" height="40" rx="11" fill="currentColor"/>' +
            '<path d="M24 11v9" stroke-width="4" stroke-linecap="round" ' + AS + '/>',

        /* ---- shelves, saving, paper ---- */
        pots: '<ellipse cx="18" cy="32" rx="11" ry="10" fill="currentColor"/><rect x="12" y="15" width="12" height="7" rx="3" fill="currentColor"/>' +
            '<rect x="9" y="29" width="18" height="4" rx="2" ' + A + '/>' +
            '<ellipse cx="36" cy="37" rx="7" ry="6" fill="currentColor"/><rect x="32" y="26" width="8" height="5" rx="2" fill="currentColor"/>',
        pot: '<ellipse cx="24" cy="31" rx="14" ry="13" fill="currentColor"/><rect x="16" y="11" width="16" height="9" rx="4" fill="currentColor"/>' +
            '<rect x="13" y="27" width="22" height="5" rx="2" ' + A + '/>',
        granary: '<path d="M8 44V26c0-9 7-16 16-16s16 7 16 16v18z" fill="currentColor"/>' +
            '<path d="M6 27c4-3 10-4 18-4s14 1 18 4" fill="none" stroke-width="5" ' + AS + '/>' +
            '<rect x="19" y="31" width="10" height="13" rx="5" ' + A + '/>',
        hut: '<path d="M24 4L5 24h38z" fill="currentColor"/><path d="M11 24h26v20H11z" fill="currentColor"/>' +
            '<rect x="19" y="30" width="10" height="14" rx="5" ' + A + '/>',
        file: '<path d="M12 4h16l10 10v30H12z" fill="currentColor"/><path d="M28 4l10 10H28z" ' + A + '/>' +
            '<path d="M17 22h14M17 28h14M17 34h9" stroke-width="3" stroke-linecap="round" stroke="currentColor" fill="none" opacity=".55"/>',
        folder: '<path d="M4 11h14l4 6h22v26H4z" fill="currentColor"/><path d="M4 17h36" stroke-width="4" ' + AS + '/>',
        scroll: '<rect x="10" y="9" width="28" height="30" rx="4" ' + A + '/>' +
            '<rect x="6" y="5" width="36" height="8" rx="4" fill="currentColor"/>' +
            '<path d="M15 23h18M15 29h18M15 35h11" stroke="currentColor" stroke-width="3" stroke-linecap="round" fill="none" opacity=".7"/>',
        book: '<path d="M24 13c-5-4-12-5-19-4v29c7-1 14 0 19 4 5-4 12-5 19-4V9c-7-1-14 0-19 4z" fill="currentColor"/>' +
            '<path d="M24 13v29" stroke-width="4" ' + AS + '/>',
        image: '<rect x="4" y="10" width="40" height="28" rx="6" fill="currentColor"/>' +
            '<rect x="8" y="14" width="32" height="20" rx="4" ' + A + '/>' +
            '<path d="M11 33l8-9 7 9z" fill="currentColor"/><circle cx="33" cy="21" r="4" fill="currentColor"/>',
        pen: '<path d="M9 39l4-13L34 5l9 9-22 21z" fill="currentColor"/>' +
            '<path d="M30 9l9 9" stroke-width="4" ' + AS + '/>' +
            '<path d="M9 39l7-3-4-4z" ' + A + '/>',
        trash: '<rect x="7" y="9" width="34" height="7" rx="3" fill="currentColor"/><path d="M18 4h12v6H18z" fill="currentColor"/>' +
            '<path d="M11 19h26l-2 25H13z" fill="currentColor"/>' +
            '<path d="M19 25v13M29 25v13" stroke-width="4" stroke-linecap="round" ' + AS + '/>',
        save: '<path d="M10 6h22l6 6v30H10z" fill="currentColor"/><rect x="17" y="6" width="12" height="10" rx="2" ' + A + '/>' +
            '<rect x="15" y="26" width="18" height="14" rx="3" ' + A + '/>',

        /* ---- dials, dates, time ---- */
        dial: '<circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="4"/>' +
            '<circle cx="24" cy="7" r="4" ' + A + '/><circle cx="24" cy="24" r="4" fill="currentColor"/>' +
            '<path d="M24 24V13" stroke="currentColor" stroke-width="4" stroke-linecap="round" fill="none"/>',
        calendar: '<rect x="6" y="9" width="36" height="34" rx="7" fill="currentColor"/>' +
            '<path d="M6 18h36" stroke-width="5" ' + AS + '/>' +
            '<path d="M15 5v8M33 5v8" stroke="currentColor" stroke-width="5" stroke-linecap="round" fill="none"/>' +
            '<circle cx="24" cy="31" r="4" ' + A + '/>',
        clock: '<circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="5"/>' +
            '<path d="M24 13v11l8 5" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" ' + AS + '/>',
        hourglass: '<path d="M9 5h30M9 43h30" stroke="currentColor" stroke-width="6" stroke-linecap="round" fill="none"/>' +
            '<path d="M13 9c0 8 11 11 11 15 0-4 11-7 11-15zM13 39c0-8 11-11 11-15 0 4 11 7 11 15z" fill="currentColor"/>' +
            '<path d="M18 36c0-4 6-6 6-9 0 3 6 5 6 9z" ' + A + '/>',

        /* ---- people, ranks ---- */
        user: '<circle cx="24" cy="14" r="9" fill="currentColor"/>' +
            '<path d="M7 43c0-10 8-16 17-16s17 6 17 16z" fill="currentColor"/>' +
            '<path d="M15 10c6-3 12-3 18 0" stroke-width="4" fill="none" ' + AS + '/>',
        users: '<circle cx="17" cy="15" r="8" fill="currentColor"/><circle cx="34" cy="17" r="6" fill="currentColor"/>' +
            '<path d="M3 42c0-9 6-15 14-15s14 6 14 15z" fill="currentColor"/>' +
            '<path d="M32 29c6 1 11 6 11 13h-8" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>',
        crown: '<path d="M7 35l3-22 8 9 6-14 6 14 8-9 3 22z" fill="currentColor"/>' +
            '<rect x="7" y="36" width="34" height="7" rx="3" ' + A + '/>',
        warrior: '<circle cx="21" cy="11" r="6" fill="currentColor"/>' +
            '<path d="M21 18c6 0 9 4 9 9v6h-5v13h-8V33h-5v-6c0-5 3-9 9-9z" fill="currentColor"/>' +
            '<path d="M37 8v34" stroke="currentColor" stroke-width="4" stroke-linecap="round" fill="none"/>' +
            '<path d="M37 4l5 9h-10z" ' + A + '/>',
        shield: '<path d="M12 6l24 0-1 18-11 18L13 24z" fill="currentColor" opacity="0"/>' +
            '<path d="M14 8l20 20M34 8L14 28" stroke="currentColor" stroke-width="4" stroke-linecap="round" fill="none"/>' +
            '<path d="M24 9l14 5v12c0 9-6 14-14 18-8-4-14-9-14-18V14z" fill="currentColor"/>' +
            '<circle cx="24" cy="23" r="5" ' + A + '/>',
        door: '<path d="M9 4h20v40H9z" fill="currentColor"/><rect x="13" y="8" width="12" height="32" rx="3" ' + A + '/>' +
            '<path d="M31 24h11M37 18l6 6-6 6" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
        mask: '<path d="M24 5c9 0 14 6 14 16 0 13-7 22-14 22S10 34 10 21 15 5 24 5z" fill="currentColor"/>' +
            '<path d="M17 20l5 3-5 3zM31 20l-5 3 5 3z" ' + A + '/>' +
            '<path d="M20 34h8" stroke-width="4" stroke-linecap="round" ' + AS + '/>' +
            '<circle cx="7" cy="24" r="4" fill="none" stroke="currentColor" stroke-width="3"/>' +
            '<circle cx="41" cy="24" r="4" fill="none" stroke="currentColor" stroke-width="3"/>',
        mail: '<rect x="4" y="12" width="40" height="25" rx="6" fill="currentColor"/>' +
            '<path d="M8 17l16 12 16-12" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" ' + AS + '/>',
        key: '<circle cx="14" cy="24" r="10" fill="currentColor"/><circle cx="14" cy="24" r="4" ' + A + '/>' +
            '<path d="M24 21h18v5h-5v5h-5v-5h-8z" fill="currentColor"/>',
        lock: '<path d="M15 21v-5a9 9 0 0 1 18 0v5" fill="none" stroke="currentColor" stroke-width="5"/>' +
            '<rect x="8" y="20" width="32" height="24" rx="7" fill="currentColor"/>' +
            '<circle cx="24" cy="29" r="4" ' + A + '/><rect x="22" y="31" width="4" height="8" rx="2" ' + A + '/>',
        unlock: '<path d="M15 21v-5a9 9 0 0 1 17-3" fill="none" stroke="currentColor" stroke-width="5"/>' +
            '<rect x="8" y="20" width="32" height="24" rx="7" fill="currentColor"/>' +
            '<circle cx="24" cy="29" r="4" ' + A + '/><rect x="22" y="31" width="4" height="8" rx="2" ' + A + '/>',

        /* ---- talking, feeling, showing ---- */
        drum: '<path d="M11 14c0 8 3 12 5 16 2 5 3 10 3 15h10c0-5 1-10 3-15 2-4 5-8 5-16z" fill="currentColor"/>' +
            '<ellipse cx="24" cy="13" rx="14" ry="6" ' + A + '/>' +
            '<path d="M13 22l11 6 11-6" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>' +
            '<rect x="16" y="42" width="16" height="5" rx="2" fill="currentColor"/>',
        heart: '<path d="M24 42C10 32 5 24 5 17 5 11 10 6 16 6c4 0 7 2 8 5 1-3 4-5 8-5 6 0 11 5 11 11 0 7-5 15-19 25z" fill="currentColor"/>' +
            '<circle cx="15" cy="16" r="4" ' + A + '/>',
        eye: '<path d="M3 24c6-9 12-13 21-13s15 4 21 13c-6 9-12 13-21 13S9 33 3 24z" fill="currentColor"/>' +
            '<circle cx="24" cy="24" r="7" ' + A + '/><circle cx="24" cy="24" r="3" fill="currentColor"/>',
        star: '<path d="M24 3l6 14 15 2-11 11 3 15-13-7-13 7 3-15L3 19l15-2z" fill="currentColor"/>' +
            '<circle cx="24" cy="21" r="4" ' + A + '/>',
        sparkle: '<path d="M20 3l4 13 13 4-13 4-4 13-4-13-13-4 13-4z" fill="currentColor"/>' +
            '<path d="M38 28l2 7 7 2-7 2-2 7-2-7-7-2 7-2z" ' + A + '/>',
        sun: '<circle cx="24" cy="24" r="10" fill="currentColor"/>' +
            '<g stroke-width="5" stroke-linecap="round" fill="none" ' + AS + '>' +
            '<path d="M24 3v7M24 38v7M3 24h7M38 24h7M9 9l5 5M34 34l5 5M39 9l-5 5M14 34l-5 5"/></g>',
        moon: '<path d="M31 5a20 20 0 1 0 12 33A21 21 0 0 1 31 5z" fill="currentColor"/>' +
            '<circle cx="35" cy="14" r="3" ' + A + '/>',
        flame: '<path d="M24 3c5 9 13 13 13 23 0 9-6 15-13 15s-13-6-13-15c0-6 4-9 7-15 1 5 3 7 5 7-3-7-1-12 1-15z" fill="currentColor"/>' +
            '<path d="M24 26c2 4 5 5 5 9a5 5 0 0 1-10 0c0-4 3-5 5-9z" ' + A + '/>',
        trend: '<path d="M6 38h8V22H6zM20 38h8V12h-8zM34 38h8V28h-8z" fill="currentColor"/>' +
            '<path d="M8 15l12-9 14 4 8-8" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" ' + AS + '/>',
        rocket: '<path d="M24 3c6 6 9 14 9 23l-9 6-9-6c0-9 3-17 9-23z" fill="currentColor"/>' +
            '<circle cx="24" cy="17" r="5" ' + A + '/>' +
            '<path d="M15 26l-7 9h7zM33 26l7 9h-7z" fill="currentColor"/>' +
            '<path d="M20 37h8l-4 8z" ' + A + '/>',
        palette: '<path d="M24 6c11 0 19 7 19 16 0 6-4 10-9 10h-6c-3 0-5 2-5 5 0 3-2 5-6 5C9 42 4 34 4 24S13 6 24 6z" fill="currentColor"/>' +
            '<circle cx="15" cy="17" r="4" ' + A + '/><circle cx="27" cy="14" r="4" ' + A + '/><circle cx="36" cy="22" r="4" ' + A + '/>',
        gear: '<g fill="currentColor"><rect x="20" y="2" width="8" height="11" rx="4"/><rect x="20" y="35" width="8" height="11" rx="4"/>' +
            '<rect x="2" y="20" width="11" height="8" rx="4"/><rect x="35" y="20" width="11" height="8" rx="4"/>' +
            '<rect x="20" y="2" width="8" height="11" rx="4" transform="rotate(45 24 24)"/>' +
            '<rect x="20" y="35" width="8" height="11" rx="4" transform="rotate(45 24 24)"/>' +
            '<rect x="2" y="20" width="11" height="8" rx="4" transform="rotate(45 24 24)"/>' +
            '<rect x="35" y="20" width="11" height="8" rx="4" transform="rotate(45 24 24)"/></g>' +
            '<circle cx="24" cy="24" r="13" fill="currentColor"/><circle cx="24" cy="24" r="6" ' + A + '/>',
        medallion: '<circle cx="24" cy="24" r="19" fill="currentColor"/><circle cx="24" cy="24" r="13" ' + A + '/>' +
            '<circle cx="24" cy="24" r="7" fill="currentColor"/><circle cx="24" cy="24" r="3" ' + A + '/>' +
            '<g fill="currentColor"><circle cx="24" cy="4" r="3"/><circle cx="24" cy="44" r="3"/><circle cx="4" cy="24" r="3"/><circle cx="44" cy="24" r="3"/></g>',
        tree: '<path d="M3 22C7 12 14 7 24 7s17 5 21 15c-8-5-13-7-21-7s-13 2-21 7z" fill="currentColor"/>' +
            '<path d="M21 44V20h6v24z" fill="currentColor"/>' +
            '<path d="M10 44h28" stroke-width="5" stroke-linecap="round" fill="none" ' + AS + '/>',
        lion: '<g fill="currentColor"><circle cx="24" cy="24" r="16"/><circle cx="24" cy="6" r="4"/><circle cx="24" cy="42" r="4"/>' +
            '<circle cx="6" cy="24" r="4"/><circle cx="42" cy="24" r="4"/><circle cx="12" cy="12" r="4"/><circle cx="36" cy="12" r="4"/>' +
            '<circle cx="12" cy="36" r="4"/><circle cx="36" cy="36" r="4"/></g>' +
            '<circle cx="24" cy="24" r="11" ' + A + '/>' +
            '<g fill="currentColor"><circle cx="20" cy="21" r="2.5"/><circle cx="28" cy="21" r="2.5"/>' +
            '<path d="M24 25l4 4h-8z"/><rect x="22" y="29" width="4" height="5" rx="2"/></g>',
        snow: '<g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round">' +
            '<path d="M24 5v38M8 14l32 20M40 14L8 34"/></g>' +
            '<circle cx="24" cy="24" r="5" ' + A + '/>',
        wave: '<path d="M3 16c5-6 10-6 15 0s10 6 15 0 10-6 12 0" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>' +
            '<path d="M3 30c5-6 10-6 15 0s10 6 15 0 10-6 12 0" fill="none" stroke-width="6" stroke-linecap="round" ' + AS + '/>' +
            '<path d="M3 42c5-6 10-6 15 0s10 6 15 0 10-6 12 0" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
        link: '<path d="M20 28l8-8" stroke="currentColor" stroke-width="5" stroke-linecap="round" fill="none"/>' +
            '<path d="M27 21l4-4a9 9 0 0 1 13 13l-4 4a9 9 0 0 1-13-13z" fill="none" stroke="currentColor" stroke-width="5"/>' +
            '<path d="M21 27l-4 4a9 9 0 0 1-13-13l4-4a9 9 0 0 1 13 13z" fill="none" stroke-width="5" ' + AS + '/>',
        bell: '<path d="M24 5a14 14 0 0 1 14 14v9l5 6H5l5-6v-9A14 14 0 0 1 24 5z" fill="currentColor"/>' +
            '<path d="M19 38a5 5 0 0 0 10 0" fill="none" stroke-width="5" ' + AS + '/>'
    };

    const parts = [];
    for (const name in P) {
        parts.push('<symbol id="af-' + name + '" viewBox="0 0 48 48">' + P[name] + '</symbol>');
    }

    function inject() {
        if (document.getElementById('af-sprite')) return;
        const holder = document.createElement('div');
        holder.id = 'af-sprite';
        holder.setAttribute('aria-hidden', 'true');
        holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;';
        holder.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" focusable="false">' + parts.join('') + '</svg>';
        (document.body || document.documentElement).appendChild(holder);
    }
    inject();

    // small helper so the JS-built markup can carry the same icons
    const markup = (name, cls) => '<svg class="af-ico' + (cls ? ' ' + cls : '') +
        '" aria-hidden="true" focusable="false"><use href="#af-' + name + '"></use></svg>';

    window.AF = {
        icon: markup,
        has: function (name) { return Object.prototype.hasOwnProperty.call(P, name); },
        names: Object.keys(P)
    };
})();
