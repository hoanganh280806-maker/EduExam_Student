(function () {
    const LOCAL_PREFIX = 'eduexam_solution_pdf_v1_';

    class StudentSolutionPdfViewer {
        constructor(options = {}) {
            this.rtdb = options.rtdb || null;
            this.isGuest = options.isGuest || (() => false);
            this.onNotify = options.onNotify || ((msg) => console.log(msg));

            this.modalEl = null;
            this.currentExamId = '';
            this.currentExamTitle = '';
            this.docData = null;
            this.pageIdx = 0;
            this.cache = {};
        }

        ensureModal() {
            if (this.modalEl) return this.modalEl;
            const el = document.createElement('div');
            el.id = 'student-solution-pdf-modal';
            el.className = 'fixed inset-0 z-50 hidden bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5';
            el.innerHTML = `
                <div class="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden fade-in">
                    <div class="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
                        <div class="min-w-0">
                            <div class="text-[11px] font-bold uppercase text-indigo-600">Lời giải chi tiết (PDF)</div>
                            <h3 id="stu-sol-title" class="font-bold text-slate-900 text-sm sm:text-base truncate">Tên đề thi</h3>
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <button type="button" id="stu-sol-download" onclick="window.__stuSolPdf?.download()" class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold">Tải PDF</button>
                            <button type="button" onclick="window.__stuSolPdf?.close()" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Đóng</button>
                        </div>
                    </div>

                    <div id="stu-sol-meta" class="px-4 sm:px-6 py-2 bg-slate-50 border-b border-slate-100 text-xs text-slate-600 flex items-center justify-between gap-2"></div>

                    <div class="px-4 sm:px-6 py-2.5 border-b border-slate-100 flex items-center justify-between">
                        <span class="text-xs font-semibold text-slate-500">Xem trước từng trang</span>
                        <div class="flex items-center gap-2">
                            <button type="button" onclick="window.__stuSolPdf?.changePage(-1)" class="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-bold">Trang trước</button>
                            <span id="stu-sol-page-ind" class="text-xs font-mono font-bold text-slate-800">0 / 0</span>
                            <button type="button" onclick="window.__stuSolPdf?.changePage(1)" class="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-bold">Trang sau</button>
                        </div>
                    </div>

                    <div id="stu-sol-body" class="flex-1 overflow-y-auto overflow-x-hidden bg-slate-100 p-4 block min-h-[320px]"></div>
                </div>
            `;
            document.body.appendChild(el);
            this.modalEl = el;
            return el;
        }

        async open(examId, examTitle = '') {
            if (this.isGuest()) {
                this.onNotify('Chế độ không đăng nhập chỉ hiển thị điểm thang 10.', 'warning');
                return;
            }
            if (!examId) return;

            this.currentExamId = examId;
            this.currentExamTitle = examTitle || examId;
            this.pageIdx = 0;
            this.docData = null;

            const modal = this.ensureModal();
            modal.classList.remove('hidden');
            modal.classList.add('flex');

            document.getElementById('stu-sol-title').textContent = this.currentExamTitle;
            document.getElementById('stu-sol-meta').textContent = 'Đang tải lời giải PDF...';
            document.getElementById('stu-sol-body').innerHTML = `<p class="text-xs text-slate-500 text-center py-12">Đang đồng bộ từ Firebase...</p>`;

            let doc = this.cache[examId] || null;
            if (!doc && this.rtdb) {
                try {
                    const snap = await this.rtdb.ref(`examSolutions/${examId}`).once('value');
                    doc = snap.val();
                } catch (_) { }
            }
            if (!doc) {
                try {
                    const raw = localStorage.getItem(LOCAL_PREFIX + examId);
                    if (raw) doc = JSON.parse(raw);
                } catch (_) { }
            }

            this.docData = doc || null;
            if (doc) this.cache[examId] = doc;
            this._render();
        }

        close() {
            if (!this.modalEl) return;
            this.modalEl.classList.add('hidden');
            this.modalEl.classList.remove('flex');
        }

        changePage(delta) {
            const pages = this.docData?.pages || this.docData?.previews || [];
            if (!pages.length) return;
            const next = this.pageIdx + delta;
            if (next >= 0 && next < pages.length) {
                this.pageIdx = next;
                this._render();
            }
        }

        download() {
            if (!this.docData?.dataUrl) {
                this.onNotify('Đề này chưa có file PDF lời giải.', 'warning');
                return;
            }
            const a = document.createElement('a');
            a.href = this.docData.dataUrl;
            a.download = this.docData.fileName || `loi-giai-${this.currentExamId}.pdf`;
            a.click();
        }

        _render() {
            const metaEl = document.getElementById('stu-sol-meta');
            const indEl = document.getElementById('stu-sol-page-ind');
            const bodyEl = document.getElementById('stu-sol-body');
            const dlBtn = document.getElementById('stu-sol-download');

            if (!this.docData) {
                if (dlBtn) dlBtn.disabled = true;
                if (metaEl) metaEl.textContent = 'Chưa có lời giải chi tiết cho đề này.';
                if (indEl) indEl.textContent = '0 / 0';
                if (bodyEl) bodyEl.innerHTML = `<p class="text-xs text-slate-500 text-center py-12">Admin chưa tải file PDF lời giải cho đề thi này.</p>`;
                return;
            }

            if (dlBtn) dlBtn.disabled = !this.docData.dataUrl;
            const kb = ((this.docData.sizeBytes || 0) / 1024).toFixed(1);
            const rawPages = this.docData.pages || this.docData.previews || [];
            const pages = rawPages.map(p => (typeof p === 'string' ? p : p?.dataUrl)).filter(Boolean);
            const totalPages = this.docData.pageCount || pages.length;

            if (metaEl) {
                metaEl.innerHTML = `<span><strong>${this._esc(this.docData.fileName || 'loi-giai.pdf')}</strong> • ${kb} KB • ${totalPages} trang</span><span>${this._esc(this.docData.updatedAt || '')}</span>`;
            }

            if (!pages.length) {
                if (indEl) indEl.textContent = '0 / 0';
                if (bodyEl) {
                    bodyEl.innerHTML = `<p class="text-xs text-slate-500 text-center py-12">Không có ảnh xem trước. Bạn có thể bấm <strong>Tải PDF</strong>.</p>`;
                }
                return;
            }

            if (this.pageIdx >= pages.length) this.pageIdx = pages.length - 1;
            if (indEl) indEl.textContent = `${this.pageIdx + 1} / ${pages.length}`;
            if (bodyEl) {
                bodyEl.innerHTML = `
                    <div class="mx-auto w-full max-w-[680px] bg-white shadow-md rounded-lg border border-slate-200 overflow-hidden" style="aspect-ratio: 210 / 297;">
                        <img src="${pages[this.pageIdx]}" alt="Trang ${this.pageIdx + 1}" class="w-full h-full object-contain bg-white block">
                    </div>
                `;
                bodyEl.scrollTop = 0;
            }
        }

        _esc(v) {
            return String(v ?? '')
                .replace(/&/g, '&amp;').replace(/</g, '&lt;')
                .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        }
    }

    window.StudentSolutionPdfViewer = StudentSolutionPdfViewer;
})();