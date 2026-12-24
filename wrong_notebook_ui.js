(function (global) {
    'use strict';

    const OVERLAY_ID = 'wn-studio-overlay';

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function ensureNotebookStyles() {
        if (document.getElementById('wn-editorial-styles')) return;
        const style = document.createElement('style');
        style.id = 'wn-editorial-styles';
        style.textContent = `
            #${OVERLAY_ID} {
                position: fixed;
                inset: 0;
                z-index: 55;
                overflow-y: auto;
                background:
                    radial-gradient(circle at 12% 8%, rgba(245, 158, 11, 0.16), transparent 36%),
                    radial-gradient(circle at 88% 18%, rgba(244, 63, 94, 0.14), transparent 40%),
                    linear-gradient(180deg, #0b1020 0%, #111827 42%, #0f172a 100%);
                color: #f8fafc;
            }
            .wn-glass-bar {
                background: rgba(15, 23, 42, 0.82);
                backdrop-filter: blur(14px);
                border-bottom: 1px solid rgba(255, 255, 255, 0.08);
            }
            .wn-paper-card {
                position: relative;
                background: linear-gradient(180deg, #fffdf9 0%, #faf6ee 100%);
                color: #1e293b;
                border-radius: 22px;
                border: 1px solid rgba(251, 191, 36, 0.35);
                box-shadow: 0 18px 40px -18px rgba(0, 0, 0, 0.55);
                overflow: hidden;
            }
            .wn-paper-card::before {
                content: "";
                position: absolute;
                top: 0; left: 0; right: 0;
                height: 6px;
                background: linear-gradient(90deg, #f43f5e, #f59e0b, #fb7185);
            }
            .wn-paper-card.is-mastered {
                background: linear-gradient(180deg, #f2fbf7 0%, #e6f6ef 100%);
                border-color: rgba(16, 185, 129, 0.45);
            }
            .wn-paper-card.is-mastered::before {
                background: linear-gradient(90deg, #10b981, #34d399);
            }
            .wn-dashed-divider {
                border-top: 1.5px dashed rgba(148, 163, 184, 0.55);
            }
        `;
        document.head.appendChild(style);
    }

    function ensureOverlayElement() {
        ensureNotebookStyles();
        let overlay = document.getElementById(OVERLAY_ID);
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = OVERLAY_ID;
            overlay.className = 'hidden safe-top safe-bottom';
            document.body.appendChild(overlay);
        }
        if (!overlay.dataset.wnMounted) {
            overlay.innerHTML = renderNotebookShellHtml();
            overlay.dataset.wnMounted = '1';
        }
        return overlay;
    }

    function renderNotebookShellHtml() {
        return `
        <div class="min-h-screen flex flex-col">
            <header class="wn-glass-bar sticky top-0 z-20 safe-top">
                <div class="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                        <div class="w-11 h-11 rounded-2xl bg-gradient-to-br from-rose-500 to-amber-500 text-slate-950 flex items-center justify-center shadow-lg shrink-0">
                            <i data-lucide="notebook-pen" class="w-5 h-5"></i>
                        </div>
                        <div class="min-w-0">
                            <div class="flex items-center gap-2">
                                <span class="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-300">Error Studio</span>
                                <span class="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-semibold text-slate-200">Module độc lập</span>
                            </div>
                            <h1 class="text-base sm:text-lg font-bold text-white truncate">Sổ Tay Câu Sai Cá Nhân</h1>
                        </div>
                    </div>

                    <div class="flex items-center gap-2 flex-wrap">
                        <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.startBatchPractice()"
                            class="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 transition shadow-sm">
                            <i data-lucide="sparkles" class="w-3.5 h-3.5"></i>
                            <span>Luyện câu sai ngay</span>
                        </button>
                        <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.refresh()"
                            class="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-100 text-xs font-semibold flex items-center gap-1.5 transition">
                            <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                            <span class="hidden sm:inline">Đồng bộ</span>
                        </button>
                        <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.close()"
                            class="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/30 text-xs font-bold flex items-center gap-1.5 transition">
                            <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i>
                            <span>Về phòng thi</span>
                        </button>
                    </div>
                </div>
            </header>

            <main class="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
                <div id="wn-guest-notice" class="hidden rounded-2xl bg-amber-400/15 border border-amber-300/35 p-4 text-xs sm:text-sm text-amber-100">
                    Chế độ khách không lưu Sổ tay câu sai trên Firebase. Hãy đăng nhập tài khoản học sinh để tự động gom lỗi sai và ghi chú lâu dài.
                </div>

                <div id="wn-stats-bar" class="grid grid-cols-1 sm:grid-cols-3 gap-3.5"></div>

                <div id="wn-controls" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-2xl bg-white/[0.06] border border-white/10 p-3.5">
                    <select id="wn-filter-status" onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                        class="bg-slate-900/90 text-white border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none focus:border-amber-400">
                        <option value="pending">Cần ôn lại</option>
                        <option value="mastered">Đã thuộc</option>
                        <option value="all">Tất cả câu sai</option>
                    </select>
                    <select id="wn-filter-subject" onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                        class="bg-slate-900/90 text-white border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none focus:border-amber-400">
                        <option value="">Tất cả môn học</option>
                    </select>
                    <select id="wn-filter-exam" onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                        class="bg-slate-900/90 text-white border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-semibold focus:outline-none focus:border-amber-400">
                        <option value="">Tất cả đề thi</option>
                    </select>
                    <input type="text" id="wn-filter-keyword" oninput="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                        placeholder="Tìm số câu, ghi chú..."
                        class="bg-slate-900/90 text-white placeholder-slate-400 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs focus:outline-none focus:border-amber-400">
                </div>

                <div id="wn-cards-grid" class="grid grid-cols-1 md:grid-cols-2 gap-5"></div>
            </main>
        </div>

        <div id="wn-image-modal" class="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-xs hidden items-center justify-center p-4">
            <div class="bg-slate-900 text-white border border-white/15 rounded-3xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
                <div class="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-2">
                    <div id="wn-image-modal-title" class="text-sm font-bold truncate">Ảnh trang đề</div>
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.closeImageModal()"
                        class="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold">Đóng</button>
                </div>
                <div id="wn-image-modal-body" class="p-4 overflow-auto bg-slate-950/70 flex-1 flex justify-center items-start"></div>
            </div>
        </div>
        `;
    }

    function renderStatsBarHtml(stats) {
        return `
        <div class="rounded-2xl bg-rose-500/15 border border-rose-400/30 p-4">
            <div class="text-[11px] font-bold uppercase tracking-wider text-rose-300">Cần ôn lại</div>
            <div class="text-2xl font-black text-white mt-1">${stats.pending}</div>
        </div>
        <div class="rounded-2xl bg-emerald-500/15 border border-emerald-400/30 p-4">
            <div class="text-[11px] font-bold uppercase tracking-wider text-emerald-300">Đã thuộc</div>
            <div class="text-2xl font-black text-white mt-1">${stats.mastered}</div>
        </div>
        <div class="rounded-2xl bg-amber-500/15 border border-amber-400/30 p-4">
            <div class="text-[11px] font-bold uppercase tracking-wider text-amber-300">Tổng lượt sai</div>
            <div class="text-2xl font-black text-white mt-1">${stats.totalWrongCount}</div>
        </div>`;
    }

    function renderCardsHtml(items, practiceStateMap) {
        if (!items.length) {
            return `
            <div class="col-span-full py-16 text-center text-slate-300 text-sm border-2 border-dashed border-white/15 rounded-3xl bg-white/[0.03]">
                Không có thẻ câu sai nào khớp bộ lọc hiện tại.
            </div>`;
        }

        return items.map(item => {
            const label = item.statementLabel
                ? `Câu ${item.questionNumber} (${item.statementLabel})`
                : `Câu ${item.questionNumber}`;
            const pState = practiceStateMap[item.id] || { revealed: false, attempt: '', result: null };

            return `
            <article class="wn-paper-card ${item.mastered ? 'is-mastered' : ''} p-5 space-y-3.5">
                <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="px-2.5 py-0.5 rounded-full bg-slate-900 text-amber-300 text-[11px] font-bold">${escapeHtml(label)}</span>
                            <span class="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-bold">Sai ${item.wrongCount || 1} lần</span>
                            ${item.mastered ? '<span class="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold">Đã thuộc</span>' : ''}
                        </div>
                        <div class="text-sm font-extrabold text-slate-900 mt-2 truncate">${escapeHtml(item.examTitle || 'Đề thi')}</div>
                        <div class="text-[11px] text-slate-500">${escapeHtml([item.subject, item.grade].filter(Boolean).join(' • ') || 'Cập nhật: ' + (item.updatedAt || ''))}</div>
                    </div>
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.openExamPage('${escapeHtml(item.id)}')"
                        class="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 text-[11px] font-bold shrink-0 transition">
                        Xem đề
                    </button>
                </div>

                <div class="wn-dashed-divider pt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>Lần sai gần nhất: <strong class="text-rose-600">${escapeHtml(item.lastStudentAnswer || '(Bỏ trống)')}</strong></span>
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.toggleReveal('${escapeHtml(item.id)}')"
                        class="text-[11px] font-extrabold text-amber-700 hover:text-amber-900 underline">
                        ${pState.revealed ? `Ẩn đáp án (${escapeHtml(item.correctAnswer || '')})` : 'Hiện đáp án đúng'}
                    </button>
                </div>

                <div class="flex items-center gap-2">
                    <input type="text" id="wn-attempt-${escapeHtml(item.id)}" value="${escapeHtml(pState.attempt || '')}"
                        placeholder="Nhập lại đáp án để tự kiểm tra..."
                        class="flex-1 bg-white border border-slate-300 focus:border-slate-900 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none">
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.checkAttempt('${escapeHtml(item.id)}')"
                        class="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0 transition">
                        Kiểm tra
                    </button>
                </div>

                ${pState.result === 'correct' ? '<div class="text-[11px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 rounded-xl px-3 py-1.5">Chính xác! Bạn có thể đánh dấu Đã thuộc.</div>' : ''}
                ${pState.result === 'wrong' ? '<div class="text-[11px] font-bold text-rose-800 bg-rose-100 border border-rose-300 rounded-xl px-3 py-1.5">Chưa đúng, hãy mở ảnh đề hoặc đọc lại ghi chú.</div>' : ''}

                <div class="space-y-2">
                    <input type="text" value="${escapeHtml(item.note || '')}"
                        placeholder="Ghi chú bài học (vd: quên điều kiện, nhầm dấu)..."
                        onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.saveNote('${escapeHtml(item.id)}', this.value)"
                        class="w-full bg-white/90 border border-amber-300/80 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-amber-500">
                    <div class="flex items-center justify-between pt-1 gap-2">
                        <span class="text-[11px] text-slate-500">${escapeHtml(item.updatedAt || '')}</span>
                        <div class="flex items-center gap-1.5">
                            <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.toggleMastered('${escapeHtml(item.id)}', ${!item.mastered})"
                                class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold ${item.mastered ? 'bg-slate-200 text-slate-700' : 'bg-emerald-600 text-white hover:bg-emerald-700'}">
                                ${item.mastered ? 'Bỏ thuộc' : 'Đã thuộc'}
                            </button>
                            <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.removeEntry('${escapeHtml(item.id)}')"
                                class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-rose-100 text-rose-700 hover:bg-rose-200">
                                Xóa
                            </button>
                        </div>
                    </div>
                </div>
            </article>`;
        }).join('');
    }

    global.WrongNotebookUI = {
        OVERLAY_ID,
        ensureNotebookStyles,
        ensureOverlayElement,
        renderNotebookShellHtml,
        renderStatsBarHtml,
        renderCardsHtml
    };
})(window);