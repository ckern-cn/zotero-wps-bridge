(function () {
    'use strict';

    const TOTAL = 34;
    const stage = document.getElementById('stage');
    const intro = document.getElementById('intro');
    const workspace = document.getElementById('workspace');
    const shotStart = document.getElementById('shot-start');
    const shotZotero = document.getElementById('shot-zotero');
    const shotAfter = document.getElementById('shot-after');
    const dialog = document.getElementById('dialog');
    const cursor = document.getElementById('cursor');
    const ring = document.getElementById('click-ring');
    const multiLabel = document.getElementById('multi-label');
    const updateCard = document.getElementById('update-card');
    const features = document.getElementById('features');
    const cta = document.getElementById('cta');
    const caption = document.getElementById('caption');
    const searchText = document.getElementById('search-text');
    const selectedCount = document.getElementById('selected-count');
    const dlgInsert = document.getElementById('dlg-insert');
    const dlgItem1 = document.getElementById('dlg-item-1');
    const dlgItem2 = document.getElementById('dlg-item-2');
    const dlgItem3 = document.getElementById('dlg-item-3');
    const featureCards = Array.from(document.querySelectorAll('.feature-card'));
    const glows = Array.from(document.querySelectorAll('.bg-glow'));

    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const smooth = (t, a, b) => {
        const p = clamp((t - a) / (b - a), 0, 1);
        return p * p * (3 - 2 * p);
    };
    const center = (id) => {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        const s = stage.getBoundingClientRect();
        return { x: r.left + r.width / 2 - s.left, y: r.top + r.height / 2 - s.top };
    };

    const points = {
        off: { x: 1290, y: 745 },
        tab: { x: 819, y: 90 },
        citation: { x: 332, y: 118 },
        search: center('dialog-search'),
        item1: center('dlg-item-1'),
        item2: center('dlg-item-2'),
        insert: center('dlg-insert'),
        refresh: { x: 474, y: 118 }
    };

    const cursorKeys = [
        { t: 3.8, p: points.off },
        { t: 5.1, p: points.tab },
        { t: 6.1, p: points.tab },
        { t: 6.6, p: points.citation },
        { t: 7.2, p: points.citation },
        { t: 7.9, p: points.search },
        { t: 8.9, p: points.search },
        { t: 9.3, p: points.item1 },
        { t: 10.2, p: points.item2 },
        { t: 11.1, p: points.insert },
        { t: 11.7, p: points.insert },
        { t: 16.7, p: points.refresh },
        { t: 17.3, p: points.refresh },
        { t: 18.1, p: points.off }
    ];

    const clicks = [
        { t: 5.7, p: points.tab },
        { t: 6.9, p: points.citation },
        { t: 9.2, p: points.item1 },
        { t: 10.1, p: points.item2 },
        { t: 11.2, p: points.insert },
        { t: 17.2, p: points.refresh }
    ];

    function cursorAt(t) {
        if (t <= cursorKeys[0].t) return cursorKeys[0].p;
        for (let i = 1; i < cursorKeys.length; i++) {
            const a = cursorKeys[i - 1];
            const b = cursorKeys[i];
            if (t <= b.t) {
                const p = smooth(t, a.t, b.t);
                return {
                    x: a.p.x + (b.p.x - a.p.x) * p,
                    y: a.p.y + (b.p.y - a.p.y) * p
                };
            }
        }
        return cursorKeys[cursorKeys.length - 1].p;
    }

    function clickAt(t) {
        let latest = null;
        for (const click of clicks) {
            if (t >= click.t && t <= click.t + 0.55) {
                latest = click;
            }
        }
        return latest;
    }

    const captions = [
        { start: 4.2, end: 7.2, text: '打开 Zotero 选项卡，点击「插入/编辑引文」' },
        { start: 7.2, end: 11.9, text: '一次选择多篇文献，插入同一个引文位置' },
        { start: 11.9, end: 17.0, text: '正文引文和参考文献自动生成' },
        { start: 17.0, end: 20.8, text: '一键刷新，引用和文献表同步更新' },
        { start: 20.8, end: 26.8, text: '免费开源 · 本地运行 · 无需 Python' }
    ];

    function captionAt(t) {
        for (const c of captions) {
            if (t >= c.start && t <= c.end) {
                const opacity = Math.min(
                    smooth(t, c.start, c.start + 0.22),
                    smooth(c.end, t, c.end - 0.22)
                );
                return { text: c.text, opacity };
            }
        }
        return { text: '', opacity: 0 };
    }

    function setTarget(el, on) {
        if (!el) return;
        el.classList.toggle('is-target', on);
    }

    function renderAt(t) {
        // Intro
        const introOut = smooth(t, 3.4, 4.0);
        intro.style.opacity = String(1 - introOut);
        intro.style.transform = 'translateY(' + (-24 * introOut) + 'px)';

        // Background drift
        glows[0].style.transform = 'translate(' + (Math.sin(t * 0.25) * 18) + 'px,' +
            (Math.cos(t * 0.22) * 14) + 'px)';
        glows[1].style.transform = 'translate(' + (Math.cos(t * 0.21) * 16) + 'px,' +
            (Math.sin(t * 0.24) * 18) + 'px)';

        // Workspace
        const wsIn = smooth(t, 4.0, 5.0);
        const wsDim = smooth(t, 20.5, 21.3);
        const wsOut = smooth(t, 26.5, 27.2);
        const wsOpacity = wsIn * (1 - 0.95 * wsDim) * (1 - wsOut);
        const wsScale = 0.97 + 0.03 * wsIn - 0.035 * wsDim - 0.02 * wsOut;
        workspace.style.opacity = String(wsOpacity);
        workspace.style.transform = 'translateY(' + (28 * (1 - wsIn)) + 'px) scale(' + wsScale + ')';

        // Real WPS screenshots: switch from the Start tab to Zotero, then
        // from the placeholder document to the inserted citation/bibliography.
        const tabSwitch = smooth(t, 5.55, 6.0);
        const insertSwitch = smooth(t, 11.75, 12.2);
        shotStart.style.opacity = String(1 - tabSwitch);
        shotZotero.style.opacity = String(tabSwitch * (1 - insertSwitch));
        shotAfter.style.opacity = String(insertSwitch);

        // Dialog
        const dlgIn = smooth(t, 7.2, 7.65);
        const dlgOut = smooth(t, 11.45, 11.85);
        dialog.style.opacity = String(dlgIn * (1 - dlgOut));
        const dlgScale = 0.96 + 0.04 * dlgIn;
        dialog.style.transform = 'translateY(' + (12 * (1 - dlgIn)) + 'px) scale(' + dlgScale + ')';

        // Search typing
        const typed = '文献管理';
        const typeP = smooth(t, 7.9, 8.9);
        searchText.textContent = typed.slice(0, Math.round(typed.length * typeP));
        const caret = document.querySelector('.caret');
        if (caret) {
            caret.style.opacity = (Math.floor(t * 2.4) % 2 === 0) ? '1' : '0';
        }

        // Selection
        const sel1 = t >= 9.15;
        const sel2 = t >= 10.05;
        dlgItem1.classList.toggle('is-selected', sel1);
        dlgItem2.classList.toggle('is-selected', sel2);
        dlgItem3.classList.remove('is-selected');
        const count = (sel1 ? 1 : 0) + (sel2 ? 1 : 0);
        selectedCount.textContent = '已选择 ' + count + ' 条';
        dlgInsert.textContent = count > 1 ? '插入 ' + count + ' 条引文' : '插入引文';
        setTarget(dlgInsert, t >= 10.7 && t <= 11.3);

        // Multi label
        const multiIn = smooth(t, 13.2, 13.65);
        const multiOut = smooth(t, 16.4, 16.9);
        multiLabel.style.opacity = String(multiIn * (1 - multiOut));
        multiLabel.style.transform = 'translateX(' + (18 * (1 - multiIn) + 10 * multiOut) + 'px)';

        // Update card
        const updIn = smooth(t, 17.45, 17.9);
        const updOut = smooth(t, 20.2, 20.7);
        updateCard.style.opacity = String(updIn * (1 - updOut));
        updateCard.style.transform = 'translateY(' + (12 * (1 - updIn) + 8 * updOut) + 'px)';

        // Features
        const featIn = smooth(t, 20.75, 21.35);
        const featOut = smooth(t, 26.5, 27.1);
        features.style.opacity = String(featIn * (1 - featOut));
        features.style.transform = 'translateY(' + (16 * (1 - featIn)) + 'px)';
        featureCards.forEach(function (card, i) {
            const p = smooth(t, 20.9 + i * 0.1, 21.5 + i * 0.1);
            card.style.opacity = String(p * (1 - featOut));
            card.style.transform = 'translateY(' + (18 * (1 - p)) + 'px)';
        });

        // CTA
        const ctaIn = smooth(t, 26.7, 27.4);
        cta.style.opacity = String(ctaIn);
        cta.style.transform = 'translateY(' + (18 * (1 - ctaIn)) + 'px)';

        // Cursor
        const cur = cursorAt(t);
        cursor.style.left = cur.x + 'px';
        cursor.style.top = cur.y + 'px';
        const cursorVisible = t >= 4.2 && t <= 18.2;
        cursor.style.opacity = cursorVisible ? '1' : '0';

        // Click ring
        const click = clickAt(t);
        if (click) {
            const p = clamp((t - click.t) / 0.55, 0, 1);
            ring.style.left = click.p.x + 'px';
            ring.style.top = click.p.y + 'px';
            ring.style.opacity = String((1 - p) * 0.85);
            ring.style.transform = 'scale(' + (0.45 + p * 1.7) + ')';
        }
        else {
            ring.style.opacity = '0';
        }

        // Caption
        const cap = captionAt(t);
        caption.textContent = cap.text;
        caption.style.opacity = String(cap.opacity);
    }

    window.renderAt = renderAt;
    window.DEMO_TOTAL = TOTAL;
    document.documentElement.classList.add('ready');
    renderAt(0);
})();
