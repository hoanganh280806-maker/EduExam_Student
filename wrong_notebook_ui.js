(function (global) {
    'use strict';

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function renderNotebookSectionHtml() {
        return `
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-5">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                        <i data-lucide="book-x" class="w-5 h-5"></i>
                    </div>
                    <div>
                        <h2 class="text-lg sm:text-xl font-bold text-slate-900">Sổ Tay Câu Sai</h2>
                        <p class="text-xs text-slate-500 mt-0.5">Tự động lưu câu sai sau mỗi bài thi • Ôn tập lại, xem ảnh đề & ghi chú cá nhân (không cần AI)</p>
                    </div>
                </div>
                <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.startBatchPractice()"
                        class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition">
                        <i data-lucide="repeat" class="w-3.5 h-3.5"></i>
                        <span>Luyện lại câu sai</span>
                    </button>
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.refresh()"
                        class="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition">
                        <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                        <span>Làm mới</span>
                    </button>
                </div>
            </div>

            <div id="wn-guest-notice" class="hidden p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                Chế độ không đăng nhập không lưu Sổ tay câu sai lâu dài trên Firebase. Hãy đăng nhập tài khoản học sinh để đồng bộ sổ tay cá nhân.
            </div>

            <div id="wn-controls" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                <select id="wn-filter-status" onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                    class="bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-semibold">
                    <option value="pending">Cần ôn lại</option>
                    <option value="mastered">Đã thuộc</option>
                    <option value="all">Tất cả câu sai</option>
                </select>
                <select id="wn-filter-subject" onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                    class="bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-semibold">
                    <option value="">Tất cả môn học</option>
                </select>
                <select id="wn-filter-exam" onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                    class="bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-semibold">
                    <option value="">Tất cả đề thi</option>
                </select>
                <input type="text" id="wn-filter-keyword" oninput="window.WrongNotebookLogic && window.WrongNotebookLogic.render()"
                    placeholder="Tìm số câu, ghi chú..."
                    class="bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-xs focus:outline-none focus:border-rose-500">
            </div>

            <div id="wn-stats-bar" class="grid grid-cols-3 gap-2.5 text-center"></div>
            <div id="wn-cards-grid" class="grid grid-cols-1 md:grid-cols-2 gap-4"></div>
        </div>

        <!-- Modal xem ảnh trang đề -->
        <div id="wn-image-modal" class="fixed inset-0 z-50 bg-slate-950/80 hidden items-center justify-center p-4">
            <div class="bg-white rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
                <div class="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div id="wn-image-modal-title" class="text-sm font-bold text-slate-900 truncate">Ảnh trang đề</div>
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.closeImageModal()"
                        class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700">Đóng</button>
                </div>
                <div id="wn-image-modal-body" class="p-4 overflow-auto bg-slate-100 flex-1 flex justify-center items-start"></div>
            </div>
        </div>
        `;
    }

    function renderStatsBarHtml(stats) {
        return `
        <div class="rounded-xl bg-rose-50 border border-rose-200 p-3">
            <div class="text-[11px] font-bold text-rose-700 uppercase">Cần ôn lại</div>
            <div class="text-xl font-extrabold text-rose-900 mt-0.5">${stats.pending}</div>
        </div>
        <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
            <div class="text-[11px] font-bold text-emerald-700 uppercase">Đã thuộc</div>
            <div class="text-xl font-extrabold text-emerald-900 mt-0.5">${stats.mastered}</div>
        </div>
        <div class="rounded-xl bg-slate-100 border border-slate-200 p-3">
            <div class="text-[11px] font-bold text-slate-600 uppercase">Tổng lượt sai</div>
            <div class="text-xl font-extrabold text-slate-900 mt-0.5">${stats.totalWrongCount}</div>
        </div>`;
    }

    function renderCardsHtml(items, practiceStateMap) {
        if (!items.length) {
            return `
            <div class="col-span-full py-14 text-center text-slate-400 text-xs border-2 border-dashed border-slate-200 rounded-2xl">
                Không có câu nào trong bộ lọc hiện tại.
            </div>`;
        }

        return items.map(item => {
            const label = item.statementLabel
                ? `Câu ${item.questionNumber} (${item.statementLabel})`
                : `Câu ${item.questionNumber}`;
            const pState = practiceStateMap[item.id] || { revealed: false, attempt: '', result: null };

            return `
            <div class="rounded-2xl border ${item.mastered ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200 bg-white'} p-4 space-y-3 shadow-xs">
                <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[11px] font-bold">${escapeHtml(label)}</span>
                            <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold">Sai ${item.wrongCount || 1} lần</span>
                            ${item.mastered ? '<span class="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[11px] font-bold">Đã thuộc</span>' : ''}
                        </div>
                        <div class="text-xs font-bold text-slate-900 mt-1.5 truncate">${escapeHtml(item.examTitle || 'Đề thi')}</div>
                        <div class="text-[11px] text-slate-500">${escapeHtml([item.subject, item.grade].filter(Boolean).join(' • ') || 'Cập nhật: ' + (item.updatedAt || ''))}</div>
                    </div>
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.openExamPage('${escapeHtml(item.id)}')"
                        class="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold shrink-0">
                        Xem đề
                    </button>
                </div>

                <div class="text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span>Lần sai gần nhất: <strong class="text-rose-700">${escapeHtml(item.lastStudentAnswer || '(Bỏ trống)')}</strong></span>
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.toggleReveal('${escapeHtml(item.id)}')"
                        class="text-[11px] font-bold text-indigo-700 underline">
                        ${pState.revealed ? `Ẩn đáp án (${escapeHtml(item.correctAnswer || '')})` : 'Hiện đáp án đúng'}
                    </button>
                </div>

                <div class="flex items-center gap-2">
                    <input type="text" id="wn-attempt-${escapeHtml(item.id)}" value="${escapeHtml(pState.attempt || '')}"
                        placeholder="Tự kiểm tra lại đáp án..."
                        class="flex-1 bg-slate-50 focus:bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none">
                    <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.checkAttempt('${escapeHtml(item.id)}')"
                        class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0">
                        Kiểm tra
                    </button>
                </div>

                ${pState.result === 'correct' ? '<div class="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">Chính xác! Bạn có thể đánh dấu Đã thuộc.</div>' : ''}
                ${pState.result === 'wrong' ? '<div class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">Chưa đúng, hãy xem lại ảnh trang đề hoặc ghi chú.</div>' : ''}

                <div class="space-y-1.5">
                    <input type="text" value="${escapeHtml(item.note || '')}"
                        placeholder="Ghi chú lỗi sai (vd: quên điều kiện, nhầm dấu)..."
                        onchange="window.WrongNotebookLogic && window.WrongNotebookLogic.saveNote('${escapeHtml(item.id)}', this.value)"
                        class="w-full bg-amber-50/50 focus:bg-white border border-amber-200 rounded-xl px-3 py-2 text-xs focus:outline-none">
                    <div class="flex items-center justify-between pt-1">
                        <span class="text-[11px] text-slate-400">${escapeHtml(item.updatedAt || '')}</span>
                        <div class="flex items-center gap-1.5">
                            <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.toggleMastered('${escapeHtml(item.id)}', ${!item.mastered})"
                                class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold ${item.mastered ? 'bg-slate-200 text-slate-700' : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'}">
                                ${item.mastered ? 'Bỏ đánh dấu thuộc' : 'Đánh dấu đã thuộc'}
                            </button>
                            <button type="button" onclick="window.WrongNotebookLogic && window.WrongNotebookLogic.removeEntry('${escapeHtml(item.id)}')"
                                class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-700 hover:bg-rose-100">
                                Xóa
                            </button>
                        </div>
                    </div>
                </div>
            </div>`;
        }).join('');
    }

    global.WrongNotebookUI = {
        renderNotebookSectionHtml,
        renderStatsBarHtml,
        renderCardsHtml
    };
})(window);