(function (global) {
    'use strict';

    let ctx = null;
    let notebookMap = {};
    let attachedPath = '';
    let globalClickBound = false;
    let uiLoadPromise = null;
    const practiceStateMap = {};

    function ensureUIScriptLoaded() {
        if (global.WrongNotebookUI) return Promise.resolve();
        if (uiLoadPromise) return uiLoadPromise;

        uiLoadPromise = new Promise((resolve) => {
            const existing = document.querySelector('script[src*="wrong_notebook_ui.js"]');
            if (existing) {
                existing.addEventListener('load', () => resolve(), { once: true });
                existing.addEventListener('error', () => resolve(), { once: true });
                return;
            }
            const script = document.createElement('script');
            script.src = 'wrong_notebook_ui.js';
            script.async = false;
            script.onload = () => resolve();
            script.onerror = () => resolve();
            document.head.appendChild(script);
        });
        return uiLoadPromise;
    }

    function bindHostTriggers() {
        if (globalClickBound) return;
        globalClickBound = true;

        document.addEventListener('click', (e) => {
            const trigger = e.target.closest('[data-open-wrong-notebook], #btn-view-notebook, #mob-nav-notebook');
            if (!trigger) return;
            e.preventDefault();
            open();
        });
    }

    function getStudentKey() {
        if (!ctx || (typeof ctx.isGuest === 'function' && ctx.isGuest())) return '';
        const session = typeof ctx.getSession === 'function' ? ctx.getSession() : null;
        if (!session?.adminPrivateId || !session?.user || session.isGuest) return '';
        return ctx.encodeStudentKey(session.adminPrivateId, session.user);
    }

    function init(options) {
        if (options) ctx = options;
        bindHostTriggers();
        ensureUIScriptLoaded().then(() => {
            global.WrongNotebookUI?.ensureOverlayElement();
            attachListener();
            render();
        });
    }

    async function open() {
        bindHostTriggers();
        await ensureUIScriptLoaded();
        const overlay = global.WrongNotebookUI?.ensureOverlayElement();
        if (!overlay) return;
        ctx?.onBeforeOpen?.();
        overlay.classList.remove('hidden');
        attachListener();
        render();
    }

    function close() {
        const overlay = document.getElementById(global.WrongNotebookUI?.OVERLAY_ID || 'wn-studio-overlay');
        if (overlay) overlay.classList.add('hidden');
        ctx?.onAfterClose?.();
    }

    function attachListener() {
        const stuKey = getStudentKey();
        const path = stuKey ? `wrongNotebook/${stuKey}` : '';
        if (path === attachedPath) return;

        if (attachedPath && ctx?.rtdb) {
            ctx.rtdb.ref(attachedPath).off();
        }
        attachedPath = path;
        notebookMap = {};

        if (!path || !ctx?.rtdb) {
            updateBadges(0);
            render();
            return;
        }

        ctx.rtdb.ref(path).on('value', (snap) => {
            notebookMap = snap.val() || {};
            const pendingCount = Object.values(notebookMap).filter(i => i && !i.mastered).length;
            updateBadges(pendingCount);
            render();
        });
    }

    function updateBadges(count) {
        const d = document.getElementById('badge-stu-notebook');
        const m = document.getElementById('badge-mob-notebook');
        if (d) d.textContent = String(count);
        if (m) m.textContent = String(count);
    }

    function refresh() {
        attachedPath = '';
        attachListener();
        render();
    }

    async function syncFromSubmission(exam, details) {
        await ensureUIScriptLoaded();
        attachListener();
        const stuKey = getStudentKey();
        if (!stuKey || !ctx?.rtdb || !exam?.id || !Array.isArray(details)) return;

        const updates = {};
        const nowTs = Date.now();
        const nowStr = new Date(nowTs).toLocaleString('vi-VN');

        details.forEach(item => {
            const safeSub = String(item.statementLabel || 'main').replace(/[^a-zA-Z0-9]/g, '_');
            const entryId = `wn_${exam.id}_q${item.number}_${safeSub}`;
            const path = `wrongNotebook/${stuKey}/${entryId}`;

            if (item.status === 'wrong' || item.status === 'unanswered') {
                updates[`${path}/id`] = entryId;
                updates[`${path}/examId`] = exam.id;
                updates[`${path}/examTitle`] = exam.title || '';
                updates[`${path}/subject`] = exam.subject || '';
                updates[`${path}/grade`] = exam.level || exam.grade || '';
                updates[`${path}/questionNumber`] = item.number;
                updates[`${path}/statementLabel`] = item.statementLabel || '';
                updates[`${path}/pageIndex`] = 0;
                updates[`${path}/lastStudentAnswer`] = item.studentAnswer || '(Bỏ trống)';
                updates[`${path}/correctAnswer`] = item.correctAnswer || '';
                updates[`${path}/wrongCount`] = firebase.database.ServerValue.increment(1);
                updates[`${path}/mastered`] = false;
                updates[`${path}/updatedAt`] = nowStr;
                updates[`${path}/updatedAtTs`] = nowTs;
            } else if (item.status === 'correct' && notebookMap[entryId]) {
                updates[`${path}/mastered`] = true;
                updates[`${path}/updatedAt`] = nowStr;
                updates[`${path}/updatedAtTs`] = nowTs;
            }
        });

        if (Object.keys(updates).length > 0) {
            await ctx.rtdb.ref().update(updates);
        }
    }

    function populateFilterOptions(allItems) {
        const subjSel = document.getElementById('wn-filter-subject');
        const examSel = document.getElementById('wn-filter-exam');
        if (!subjSel || !examSel) return;

        const curSubj = subjSel.value;
        const curExam = examSel.value;
        const subjects = [...new Set(allItems.map(i => i.subject).filter(Boolean))];
        const exams = [...new Map(allItems.filter(i => i.examId).map(i => [i.examId, i.examTitle || i.examId])).entries()];

        subjSel.innerHTML = '<option value="">Tất cả môn học</option>' +
            subjects.map(s => `<option value="${global.escapeHtml ? global.escapeHtml(s) : s}">${s}</option>`).join('');
        subjSel.value = subjects.includes(curSubj) ? curSubj : '';

        examSel.innerHTML = '<option value="">Tất cả đề thi</option>' +
            exams.map(([id, title]) => `<option value="${id}">${title}</option>`).join('');
        examSel.value = exams.some(([id]) => id === curExam) ? curExam : '';
    }

    function getFilteredItems() {
        const allItems = Object.values(notebookMap || {})
            .filter(Boolean)
            .sort((a, b) => (b.updatedAtTs || 0) - (a.updatedAtTs || 0));

        populateFilterOptions(allItems);

        const status = document.getElementById('wn-filter-status')?.value || 'pending';
        const subject = document.getElementById('wn-filter-subject')?.value || '';
        const examId = document.getElementById('wn-filter-exam')?.value || '';
        const kw = (document.getElementById('wn-filter-keyword')?.value || '').trim().toLowerCase();

        return allItems.filter(item => {
            if (status === 'pending' && item.mastered) return false;
            if (status === 'mastered' && !item.mastered) return false;
            if (subject && item.subject !== subject) return false;
            if (examId && item.examId !== examId) return false;
            if (kw) {
                const hay = `${item.examTitle || ''} ${item.questionNumber || ''} ${item.statementLabel || ''} ${item.note || ''}`.toLowerCase();
                if (!hay.includes(kw)) return false;
            }
            return true;
        });
    }

    function render() {
        if (!global.WrongNotebookUI) return;
        global.WrongNotebookUI.ensureOverlayElement();

        const isGuest = typeof ctx?.isGuest === 'function' ? ctx.isGuest() : false;
        document.getElementById('wn-guest-notice')?.classList.toggle('hidden', !isGuest);
        document.getElementById('wn-controls')?.classList.toggle('hidden', isGuest);

        const allItems = Object.values(notebookMap || {}).filter(Boolean);
        const stats = {
            pending: allItems.filter(i => !i.mastered).length,
            mastered: allItems.filter(i => Boolean(i.mastered)).length,
            totalWrongCount: allItems.reduce((sum, i) => sum + (Number(i.wrongCount) || 1), 0)
        };
        updateBadges(stats.pending);

        const statsEl = document.getElementById('wn-stats-bar');
        if (statsEl) statsEl.innerHTML = global.WrongNotebookUI.renderStatsBarHtml(stats);

        const gridEl = document.getElementById('wn-cards-grid');
        if (gridEl) {
            const items = isGuest ? [] : getFilteredItems();
            gridEl.innerHTML = global.WrongNotebookUI.renderCardsHtml(items, practiceStateMap);
        }
        if (global.lucide && typeof global.lucide.createIcons === 'function') {
            global.lucide.createIcons();
        }
    }

    function toggleReveal(entryId) {
        const cur = practiceStateMap[entryId] || { revealed: false, attempt: '', result: null };
        practiceStateMap[entryId] = { ...cur, revealed: !cur.revealed };
        render();
    }

    function checkAttempt(entryId) {
        const item = notebookMap[entryId];
        if (!item) return;
        const input = document.getElementById(`wn-attempt-${entryId}`);
        const attempt = String(input?.value || '').trim();
        const isRight = attempt.toLowerCase() === String(item.correctAnswer || '').trim().toLowerCase();
        practiceStateMap[entryId] = {
            revealed: isRight ? true : Boolean(practiceStateMap[entryId]?.revealed),
            attempt,
            result: isRight ? 'correct' : 'wrong'
        };
        render();
    }

    async function toggleMastered(entryId, mastered) {
        const stuKey = getStudentKey();
        if (!stuKey || !ctx?.rtdb) return;
        await ctx.rtdb.ref(`wrongNotebook/${stuKey}/${entryId}`).update({
            mastered: Boolean(mastered),
            updatedAt: new Date().toLocaleString('vi-VN'),
            updatedAtTs: Date.now()
        });
    }

    async function saveNote(entryId, note) {
        const stuKey = getStudentKey();
        if (!stuKey || !ctx?.rtdb) return;
        await ctx.rtdb.ref(`wrongNotebook/${stuKey}/${entryId}`).update({
            note: String(note || ''),
            updatedAt: new Date().toLocaleString('vi-VN'),
            updatedAtTs: Date.now()
        });
    }

    async function removeEntry(entryId) {
        const stuKey = getStudentKey();
        if (!stuKey || !ctx?.rtdb) return;
        await ctx.rtdb.ref(`wrongNotebook/${stuKey}/${entryId}`).remove();
    }

    function openExamPage(entryId) {
        const item = notebookMap[entryId];
        if (!item) return;
        const exams = typeof ctx?.getExams === 'function' ? ctx.getExams() : [];
        const exam = exams.find(e => e.id === item.examId);
        const page = exam?.pages?.[item.pageIndex || 0];

        const modal = document.getElementById('wn-image-modal');
        const title = document.getElementById('wn-image-modal-title');
        const body = document.getElementById('wn-image-modal-body');
        if (!modal || !body) return;

        if (title) title.textContent = `${item.examTitle || 'Đề thi'} — Câu ${item.questionNumber}`;
        body.innerHTML = page?.dataUrl
            ? `<img src="${page.dataUrl}" class="max-w-full h-auto rounded-xl shadow bg-white">`
            : `<p class="text-xs text-slate-400">Không tìm thấy ảnh trang đề (đề có thể đã được dọn dẹp).</p>`;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    function closeImageModal() {
        const modal = document.getElementById('wn-image-modal');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    function startBatchPractice() {
        const pending = Object.values(notebookMap || {}).filter(i => i && !i.mastered);
        if (!pending.length) {
            ctx?.onNotify?.('Bạn không còn câu sai nào cần ôn lại!');
            return;
        }
        openExamPage(pending[0].id);
        ctx?.onNotify?.(`Đang có ${pending.length} câu sai cần ôn. Hãy tự kiểm tra từng thẻ bên dưới.`);
    }

    global.WrongNotebookLogic = {
        init,
        open,
        close,
        refresh,
        render,
        syncFromSubmission,
        toggleReveal,
        checkAttempt,
        toggleMastered,
        saveNote,
        removeEntry,
        openExamPage,
        closeImageModal,
        startBatchPractice
    };
})(window);