(function (global) {
    'use strict';

    const ARENA_ROOT_PATH = 'arenaRooms';
    const DRAFT_STORAGE_PREFIX = 'eduexam_arena_draft_v2_';

    class PracticeArenaModule {
        constructor(options = {}) {
            this.rtdb = options.rtdb || (global.firebase && global.firebase.database ? global.firebase.database() : null);
            this.getStudentSession = options.getStudentSession || (() => null);
            this.getExams = options.getExams || (() => []);
            this.getServerNow = options.getServerNow || (() => Date.now());
            this.onExit = options.onExit || (() => {});
            this.onNotify = options.onNotify || ((msg) => console.log('[Arena]', msg));

            this.container = null;
            this.roomRef = null;
            this.connectedRef = null;
            this.currentRoomCode = null;
            this.roomData = null;

            // State Machine: LOBBY -> WAITING -> IN_PROGRESS -> SUBMITTING -> SUBMITTED
            this.phase = 'LOBBY';
            this.localAnswers = {};
            this.localFinished = false;
            this.isSubmitting = false;
            this.lastSummary = null;
            this.syncState = 'Saved'; // Saving... | Saved | Offline | Syncing... | Sync failed
            this.isOnline = true;

            this.activePageIdx = 0;
            this.activeZoom = 1.0;
            this.timerInterval = null;
            this.syncDebounceTimer = null;
            this.isMounted = false;
        }

        mount(containerEl) {
            if (!containerEl) return;
            this.container = containerEl;
            this.isMounted = true;
            this.renderShell();
            this.refreshExamSelect();
            this.attachConnectionMonitor();
            this.startTickLoop();
            this.applyPhaseUI();
        }

        unmount() {
            this.isMounted = false;
            this.stopTickLoop();
            if (this.syncDebounceTimer) {
                clearTimeout(this.syncDebounceTimer);
                this.syncDebounceTimer = null;
            }
            this.detachRoomListener();
            if (this.connectedRef) {
                this.connectedRef.off();
                this.connectedRef = null;
            }
            this.currentRoomCode = null;
            this.roomData = null;
            this.phase = 'LOBBY';
            this.localAnswers = {};
            this.localFinished = false;
            this.isSubmitting = false;
            this.lastSummary = null;
            this.activePageIdx = 0;
            this.activeZoom = 1.0;
            if (this.container) {
                this.container.innerHTML = '';
            }
        }

        detachRoomListener() {
            if (this.roomRef) {
                this.roomRef.off();
                this.roomRef = null;
            }
        }

        attachConnectionMonitor() {
            if (!this.rtdb) return;
            if (this.connectedRef) this.connectedRef.off();
            this.connectedRef = this.rtdb.ref('.info/connected');
            this.connectedRef.on('value', (snap) => {
                this.isOnline = Boolean(snap.val());
                if (!this.isOnline) {
                    this.setSyncState('Offline');
                } else if (this.syncState === 'Offline' || this.syncState === 'Sync failed') {
                    this.setSyncState('Syncing...');
                    this.scheduleParticipantSync(false, true);
                }
                this.renderNetworkBadge();
            });
        }

        setSyncState(nextState) {
            this.syncState = nextState;
            const el = this.container?.querySelector('#arena-sync-badge');
            if (!el) return;
            const map = {
                'Saved': 'Đã lưu • Online',
                'Saving...': 'Đang lưu...',
                'Syncing...': 'Đang đồng bộ...',
                'Offline': 'Mất mạng (Đang giữ nháp)',
                'Sync failed': 'Lỗi đồng bộ • Thử lại'
            };
            el.textContent = map[nextState] || nextState;
        }

        renderNetworkBadge() {
            const el = this.container?.querySelector('#arena-sync-badge');
            if (!el) return;
            if (!this.isOnline) {
                el.className = 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40';
                el.textContent = 'Mất kết nối';
            } else {
                el.className = 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
                this.setSyncState(this.syncState === 'Offline' ? 'Saved' : this.syncState);
            }
        }

        getStudentKey(stu) {
            const pid = String(stu?.adminPrivateId || 'PUBLIC').trim().toUpperCase();
            const user = String(stu?.user || stu?.id || 'guest').trim().toLowerCase();
            return encodeURIComponent(`${pid}__${user}`).replace(/\./g, '%2E');
        }

        getDraftKey(roomCode, stuKey) {
            return `${DRAFT_STORAGE_PREFIX}${roomCode}__${stuKey}`;
        }

        saveLocalDraft() {
            const stu = this.getStudentSession();
            if (!stu || !this.currentRoomCode) return;
            const stuKey = this.getStudentKey(stu);
            try {
                localStorage.setItem(this.getDraftKey(this.currentRoomCode, stuKey), JSON.stringify({
                    answers: this.localAnswers,
                    finished: this.localFinished,
                    summary: this.lastSummary,
                    updatedAtTs: Date.now()
                }));
            } catch (_) {}
        }

        loadLocalDraft(roomCode, stuKey) {
            try {
                const raw = localStorage.getItem(this.getDraftKey(roomCode, stuKey));
                if (!raw) return null;
                return JSON.parse(raw);
            } catch (_) {
                return null;
            }
        }

        generateRoomCode() {
            const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            let code = '';
            for (let i = 0; i < 6; i++) {
                code += chars[Math.floor(Math.random() * chars.length)];
            }
            return code;
        }

        escapeHtml(str) {
            return String(str ?? '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        }

        hasAnsweredValue(val) {
            return String(val ?? '').trim() !== '';
        }

        getGradableUnits(questions) {
            const list = Array.isArray(questions) ? questions : [];
            const units = [];
            list.forEach((q, qIdx) => {
                const qNum = q?.number ?? (qIdx + 1);
                if (q?.type === 'tf' && Array.isArray(q.statements) && q.statements.length > 0) {
                    q.statements.forEach((st, sIdx) => {
                        const keySuffix = st?.key || String.fromCharCode(97 + sIdx);
                        units.push({
                            answerKey: `${qNum}_${keySuffix}`,
                            number: qNum,
                            type: 'tf',
                            statementLabel: st?.label || `Ý ${keySuffix})`,
                            correctAnswer: st?.correctAnswer || 'Đúng'
                        });
                    });
                } else {
                    units.push({
                        answerKey: `${qNum}`,
                        number: qNum,
                        type: q?.type === 'short' ? 'short' : 'mcq',
                        statementLabel: '',
                        correctAnswer: q?.correctAnswer || ''
                    });
                }
            });
            return units;
        }

        renderShell() {
            this.container.innerHTML = `
                <div class="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
                    <!-- KHU VỰC 1: HEADER PHÒNG THI -->
                    <header class="border-b border-slate-800 bg-slate-900/95 backdrop-blur sticky top-0 z-30">
                        <div class="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
                            <div class="flex items-center gap-3 min-w-0">
                                <div class="w-10 h-10 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-extrabold shrink-0">
                                    ⚔️
                                </div>
                                <div class="min-w-0">
                                    <div class="flex items-center gap-2 flex-wrap">
                                        <h1 class="font-extrabold text-sm sm:text-base tracking-tight text-white truncate">EduExam • Thực Chiến Phòng Thi</h1>
                                        <span id="arena-room-badge" class="hidden px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0"></span>
                                        <span id="arena-phase-badge" class="hidden px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-800 text-slate-200 border border-slate-700 shrink-0"></span>
                                    </div>
                                    <p id="arena-header-subtitle" class="text-xs text-slate-400 truncate">Phòng thi đấu đồng đội & tính điểm trực tiếp</p>
                                </div>
                            </div>

                            <div class="flex items-center gap-2 shrink-0">
                                <span id="arena-sync-badge" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hidden sm:inline-block">Đã lưu • Online</span>

                                <!-- Chỉ hiển thị khi đang thi (IN_PROGRESS) -->
                                <div id="arena-clock-box" class="hidden px-3 py-1.5 rounded-xl bg-slate-800 border border-amber-500/40 text-right">
                                    <div class="text-[10px] uppercase font-bold text-slate-400">Thời gian</div>
                                    <div id="arena-countdown-text" class="text-sm font-mono font-extrabold text-amber-400">--:--</div>
                                </div>

                                <button type="button" id="arena-exit-btn" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 transition">
                                    ← Về trang học sinh
                                </button>
                            </div>
                        </div>
                    </header>

                    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
                        <!-- 0. TẠO / NHẬP MÃ PHÒNG -->
                        <div id="arena-lobby-view" class="grid grid-cols-1 lg:grid-cols-12 gap-6">
                            <div class="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                                <div>
                                    <span class="text-xs font-bold uppercase tracking-wider text-amber-400">Khởi tạo phòng</span>
                                    <h2 class="text-xl font-extrabold text-white mt-1">Tạo phòng thực chiến mới</h2>
                                    <p class="text-xs text-slate-400 mt-1">Sau khi tạo phòng, bạn sẽ vào sảnh chờ để đợi mọi người vào đủ rồi mới bấm Bắt đầu thi đấu.</p>
                                </div>

                                <div>
                                    <label class="block text-xs font-bold uppercase text-slate-400 mb-1.5">Chọn đề thi</label>
                                    <select id="arena-exam-select" class="w-full bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl px-4 py-3 text-sm font-semibold text-white focus:outline-none"></select>
                                </div>

                                <button type="button" id="arena-create-room-btn" class="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm transition">
                                    Tạo phòng thực chiến ngay
                                </button>
                            </div>

                            <div class="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 flex flex-col justify-between">
                                <div class="space-y-4">
                                    <div>
                                        <span class="text-xs font-bold uppercase tracking-wider text-emerald-400">Tham gia phòng có sẵn</span>
                                        <h2 class="text-xl font-extrabold text-white mt-1">Nhập mã phòng thi đấu</h2>
                                    </div>
                                    <div>
                                        <label class="block text-xs font-bold uppercase text-slate-400 mb-1.5">Mã phòng (6 ký tự)</label>
                                        <input type="text" id="arena-join-code-input" maxlength="8" placeholder="VD: K9X4M2" class="w-full bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl px-4 py-3 text-base font-mono font-extrabold uppercase tracking-widest text-white focus:outline-none">
                                    </div>
                                    <button type="button" id="arena-join-room-btn" class="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-extrabold text-sm transition">
                                        Vào sảnh chờ phòng thi
                                    </button>
                                </div>
                                <div class="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400 leading-relaxed">
                                    Đề thi và phiếu trả lời chỉ mở khi trận đấu bắt đầu, và sẽ ẩn đi sau khi bạn nộp bài để nhường chỗ cho kết quả & bảng xếp hạng.
                                </div>
                            </div>
                        </div>

                        <!-- 1. SẢNH CHỜ (WAITING): CHỈ ĐỢI NGƯỜI VÀO ĐỦ + NÚT BẮT ĐẦU THI ĐẤU -->
                        <div id="arena-waiting-view" class="hidden max-w-3xl mx-auto">
                            <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
                                <div class="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-800">
                                    <div>
                                        <span class="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                            Sảnh chờ • Đang đợi mọi người vào đủ
                                        </span>
                                        <h2 id="arena-waiting-exam-title" class="text-xl sm:text-2xl font-extrabold text-white mt-2.5">Tên đề thi</h2>
                                        <p id="arena-waiting-meta" class="text-xs text-slate-400 mt-1">Thời gian • Số mục</p>
                                    </div>
                                    <div class="bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-center">
                                        <div class="text-[10px] uppercase font-bold text-slate-400">Mã mời bạn bè</div>
                                        <div id="arena-waiting-code-text" class="text-xl font-mono font-extrabold text-amber-400 tracking-widest mt-0.5">------</div>
                                    </div>
                                </div>

                                <div class="space-y-3">
                                    <div class="flex items-center justify-between">
                                        <h3 class="text-sm font-extrabold text-white">Danh sách thí sinh trong sảnh chờ</h3>
                                        <span id="arena-waiting-count" class="text-xs font-bold text-emerald-400">0 thí sinh</span>
                                    </div>
                                    <div id="arena-waiting-roster" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1"></div>
                                </div>

                                <div class="pt-4 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                                    <p class="text-xs text-slate-400">
                                        Đề thi và phiếu trả lời sẽ xuất hiện ngay khi bấm <strong class="text-white">Bắt đầu thi đấu</strong>.
                                    </p>
                                    <button type="button" id="arena-start-battle-btn" class="w-full sm:w-auto px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-extrabold transition shrink-0">
                                        ▶ Bắt đầu thi đấu
                                    </button>
                                </div>
                            </div>
                        </div>

                        <!-- 2. ĐANG THI ĐẤU (IN_PROGRESS): HIỂN THỊ ĐỀ + PHIẾU TRẢ LỜI + NÚT NỘP BÀI & CHỐT ĐIỂM -->
                        <div id="arena-battle-view" class="hidden space-y-4">
                            <div class="bg-slate-900 border border-slate-800 rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                                <div class="min-w-0">
                                    <div id="arena-battle-exam-title" class="text-base sm:text-lg font-extrabold text-white truncate">Tên đề thi</div>
                                    <div id="arena-battle-status-text" class="text-xs text-emerald-400 mt-0.5">Đang diễn ra thi đấu</div>
                                </div>
                                <button type="button" id="arena-submit-btn" class="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs sm:text-sm font-extrabold transition shrink-0">
                                    Nộp bài & Chốt điểm
                                </button>
                            </div>

                            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                                <!-- Khung hiển thị đề thi (7/12) -->
                                <div class="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                                    <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                                        <div class="flex items-center gap-1.5">
                                            <button type="button" id="arena-prev-page-btn" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200">
                                                ← Trước
                                            </button>
                                            <span id="arena-page-indicator" class="text-xs font-mono font-bold text-amber-300 px-2">Trang 1 / 1</span>
                                            <button type="button" id="arena-next-page-btn" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200">
                                                Sau →
                                            </button>
                                        </div>

                                        <div class="flex items-center gap-1">
                                            <button type="button" id="arena-zoom-out-btn" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-extrabold text-slate-200">-</button>
                                            <span id="arena-zoom-label" class="text-xs font-mono text-slate-300 w-11 text-center">100%</span>
                                            <button type="button" id="arena-zoom-in-btn" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-extrabold text-slate-200">+</button>
                                        </div>
                                    </div>

                                    <div id="arena-page-viewer" class="bg-slate-950 rounded-xl border border-slate-800 min-h-[480px] max-h-[75vh] overflow-auto p-3 flex justify-center items-start"></div>
                                </div>

                                <!-- Phiếu trả lời đồng nhất (5/12) -->
                                <div class="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 lg:sticky lg:top-20">
                                    <div class="pb-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
                                        <div>
                                            <h3 class="text-sm font-extrabold text-white">Phiếu Trả Lời</h3>
                                            <p id="arena-progress-summary" class="text-[11px] text-slate-400">Đã trả lời: 0 / 0 mục</p>
                                        </div>
                                    </div>

                                    <div id="arena-questions-list" class="space-y-2.5 max-h-[68vh] overflow-y-auto pr-1"></div>
                                </div>
                            </div>
                        </div>

                        <!-- 3. ĐÃ NỘP BÀI (SUBMITTED): CHỈ HIỂN THỊ ĐIỂM SỐ + BẢNG XẾP HẠNG (ẨN ĐỀ & PHIẾU TRẢ LỜI) -->
                        <div id="arena-result-view" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                            <div class="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                                <div>
                                    <span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                        Đã nộp bài & chốt điểm
                                    </span>
                                    <h2 id="arena-result-exam-title" class="text-xl font-extrabold text-white mt-3">Tên đề thi</h2>
                                    <p id="arena-result-subtext" class="text-xs text-slate-400 mt-1">Đề thi và phiếu trả lời đã được ẩn sau khi nộp.</p>
                                </div>

                                <div class="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center">
                                    <div class="text-xs uppercase font-bold text-slate-400">Điểm số của bạn</div>
                                    <div id="arena-result-score" class="text-5xl font-extrabold font-mono text-emerald-400 mt-1">0.00</div>
                                    <div class="text-xs text-slate-500 mt-1">Thang điểm 10</div>
                                </div>

                                <div class="grid grid-cols-3 gap-2.5 text-center">
                                    <div class="p-3 rounded-xl bg-slate-950 border border-slate-800">
                                        <div class="text-[11px] text-slate-400">Đúng</div>
                                        <div id="arena-stat-correct" class="text-base font-extrabold text-emerald-400 mt-0.5">0</div>
                                    </div>
                                    <div class="p-3 rounded-xl bg-slate-950 border border-slate-800">
                                        <div class="text-[11px] text-slate-400">Sai</div>
                                        <div id="arena-stat-wrong" class="text-base font-extrabold text-rose-400 mt-0.5">0</div>
                                    </div>
                                    <div class="p-3 rounded-xl bg-slate-950 border border-slate-800">
                                        <div class="text-[11px] text-slate-400">Chưa làm</div>
                                        <div id="arena-stat-unanswered" class="text-base font-extrabold text-slate-300 mt-0.5">0</div>
                                    </div>
                                </div>

                                <button type="button" id="arena-back-lobby-btn" class="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-extrabold text-white transition">
                                    Quay lại chọn / tạo phòng khác
                                </button>
                            </div>

                            <div class="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                                <div class="flex items-center justify-between border-b border-slate-800 pb-3">
                                    <div>
                                        <h3 class="text-lg font-extrabold text-white">🏆 Bảng xếp hạng phòng thi</h3>
                                        <p class="text-xs text-slate-400">Cập nhật trực tiếp theo điểm số và thời gian hoàn thành</p>
                                    </div>
                                    <span id="arena-participant-count" class="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-bold text-amber-300">0 thí sinh</span>
                                </div>

                                <div id="arena-leaderboard-list" class="space-y-2.5 max-h-[65vh] overflow-y-auto pr-1"></div>
                            </div>
                        </div>
                    </main>
                </div>
            `;

            this.bindEvents();
        }

        bindEvents() {
            this.container.querySelector('#arena-exit-btn')?.addEventListener('click', () => {
                this.unmount();
                this.onExit();
            });
            this.container.querySelector('#arena-create-room-btn')?.addEventListener('click', () => this.createRoom());
            this.container.querySelector('#arena-join-room-btn')?.addEventListener('click', () => {
                const code = (this.container.querySelector('#arena-join-code-input')?.value || '').trim().toUpperCase();
                this.joinRoom(code);
            });
            this.container.querySelector('#arena-start-battle-btn')?.addEventListener('click', () => this.startBattle());
            this.container.querySelector('#arena-submit-btn')?.addEventListener('click', () => this.finishAndSubmit(true));
            this.container.querySelector('#arena-back-lobby-btn')?.addEventListener('click', () => this.showLobby());

            this.container.querySelector('#arena-prev-page-btn')?.addEventListener('click', () => this.changePage(-1));
            this.container.querySelector('#arena-next-page-btn')?.addEventListener('click', () => this.changePage(1));
            this.container.querySelector('#arena-zoom-out-btn')?.addEventListener('click', () => this.adjustZoom(-0.15));
            this.container.querySelector('#arena-zoom-in-btn')?.addEventListener('click', () => this.adjustZoom(0.15));
        }

        applyPhaseUI() {
            const lobbyEl = this.container?.querySelector('#arena-lobby-view');
            const waitingEl = this.container?.querySelector('#arena-waiting-view');
            const battleEl = this.container?.querySelector('#arena-battle-view');
            const resultEl = this.container?.querySelector('#arena-result-view');
            const clockBox = this.container?.querySelector('#arena-clock-box');
            const roomBadge = this.container?.querySelector('#arena-room-badge');
            const phaseBadge = this.container?.querySelector('#arena-phase-badge');

            lobbyEl?.classList.toggle('hidden', this.phase !== 'LOBBY');
            waitingEl?.classList.toggle('hidden', this.phase !== 'WAITING');
            battleEl?.classList.toggle('hidden', this.phase !== 'IN_PROGRESS');
            resultEl?.classList.toggle('hidden', this.phase !== 'SUBMITTED');

            // Chỉ hiện đồng hồ đếm ngược khi đang thi đấu (IN_PROGRESS)
            clockBox?.classList.toggle('hidden', this.phase !== 'IN_PROGRESS');

            if (roomBadge) {
                if (this.currentRoomCode && this.phase !== 'LOBBY') {
                    roomBadge.textContent = `PHÒNG: ${this.currentRoomCode}`;
                    roomBadge.classList.remove('hidden');
                } else {
                    roomBadge.classList.add('hidden');
                }
            }

            if (phaseBadge) {
                const labelMap = {
                    WAITING: 'SẢNH CHỜ',
                    IN_PROGRESS: 'ĐANG THI ĐẤU',
                    SUBMITTED: 'ĐÃ NỘP BÀI'
                };
                if (labelMap[this.phase]) {
                    phaseBadge.textContent = labelMap[this.phase];
                    phaseBadge.classList.remove('hidden');
                } else {
                    phaseBadge.classList.add('hidden');
                }
            }
        }

        showLobby() {
            this.detachRoomListener();
            this.currentRoomCode = null;
            this.roomData = null;
            this.localAnswers = {};
            this.localFinished = false;
            this.isSubmitting = false;
            this.lastSummary = null;
            this.phase = 'LOBBY';
            this.applyPhaseUI();
            this.refreshExamSelect();
        }

        changePage(delta) {
            const pages = Array.isArray(this.roomData?.pages) ? this.roomData.pages : [];
            if (!pages.length) return;
            const next = this.activePageIdx + delta;
            if (next >= 0 && next < pages.length) {
                this.activePageIdx = next;
                this.renderPageViewer();
            }
        }

        adjustZoom(delta) {
            this.activeZoom = Math.min(2.0, Math.max(0.6, Number((this.activeZoom + delta).toFixed(2))));
            const lbl = this.container?.querySelector('#arena-zoom-label');
            if (lbl) lbl.textContent = `${Math.round(this.activeZoom * 100)}%`;
            this.renderPageViewer();
        }

        renderPageViewer() {
            if (this.phase !== 'IN_PROGRESS') return;
            const pages = Array.isArray(this.roomData?.pages) ? this.roomData.pages : [];
            const ind = this.container?.querySelector('#arena-page-indicator');
            const viewer = this.container?.querySelector('#arena-page-viewer');
            if (!pages.length) {
                if (ind) ind.textContent = '0 / 0';
                if (viewer) viewer.innerHTML = `<div class="py-20 text-center text-xs text-slate-400">Đề thi này không có ảnh trang đề.</div>`;
                return;
            }
            if (this.activePageIdx >= pages.length) this.activePageIdx = 0;
            if (ind) ind.textContent = `Trang ${this.activePageIdx + 1} / ${pages.length}`;
            const cur = pages[this.activePageIdx];
            if (viewer && cur?.dataUrl) {
                viewer.innerHTML = `<img src="${cur.dataUrl}" alt="Trang ${this.activePageIdx + 1}" style="width:${Math.round(this.activeZoom * 100)}%" class="h-auto rounded-lg shadow bg-white select-none">`;
            }
        }

        refreshExamSelect() {
            const select = this.container?.querySelector('#arena-exam-select');
            if (!select) return;
            const exams = Array.isArray(this.getExams()) ? this.getExams() : [];
            if (exams.length === 0) {
                select.innerHTML = `<option value="">Chưa có đề thi nào khả dụng</option>`;
                return;
            }
            select.innerHTML = exams.map(ex => {
                const unitCount = this.getGradableUnits(ex.questions).length;
                const pageCount = Array.isArray(ex.pages) ? ex.pages.length : 0;
                const dur = parseInt(ex.durationMinutes, 10) || 45;
                return `<option value="${this.escapeHtml(ex.id)}">${this.escapeHtml(ex.title)} (${unitCount} mục • ${pageCount} trang • ${dur}p)</option>`;
            }).join('');
        }

        async createRoom() {
            if (!this.rtdb) return this.onNotify('Chưa kết nối Firebase Realtime Database!');
            const stu = this.getStudentSession();
            if (!stu) return this.onNotify('Vui lòng đăng nhập học sinh hoặc vào chế độ khách trước!');

            const examId = this.container?.querySelector('#arena-exam-select')?.value;
            const exams = Array.isArray(this.getExams()) ? this.getExams() : [];
            const exam = exams.find(e => e.id === examId);
            if (!exam) return this.onNotify('Vui lòng chọn một đề thi hợp lệ!');

            const roomCode = this.generateRoomCode();
            const nowTs = this.getServerNow();
            const durationMinutes = Math.max(1, parseInt(exam.durationMinutes, 10) || 45);
            const cleanQuestions = Array.isArray(exam.questions) ? exam.questions : [];
            const cleanPages = Array.isArray(exam.pages) ? exam.pages : [];

            const roomPayload = {
                roomCode,
                examId: exam.id,
                examTitle: exam.title,
                durationMinutes,
                hostUser: stu.user || stu.id,
                hostName: stu.fullName || stu.user || 'Thí sinh',
                status: 'waiting',
                createdAtTs: nowTs,
                startedAtTs: null,
                endsAtTs: null,
                pages: cleanPages,
                questions: cleanQuestions,
                participants: {}
            };

            try {
                await this.rtdb.ref(`${ARENA_ROOT_PATH}/${roomCode}`).set(roomPayload);
                await this.joinRoom(roomCode);
                this.onNotify(`Đã tạo phòng ${roomCode}. Đang ở sảnh chờ đợi mọi người vào đủ!`);
            } catch (err) {
                console.error(err);
                this.onNotify('Không thể tạo phòng thực chiến!');
            }
        }

        async joinRoom(rawCode) {
            if (!this.rtdb) return;
            const stu = this.getStudentSession();
            if (!stu) return this.onNotify('Vui lòng đăng nhập học sinh hoặc vào chế độ khách trước!');

            const code = String(rawCode || '').trim().toUpperCase();
            if (!code) return this.onNotify('Vui lòng nhập mã phòng!');

            const snap = await this.rtdb.ref(`${ARENA_ROOT_PATH}/${code}`).once('value');
            if (!snap.exists()) {
                return this.onNotify(`Không tìm thấy phòng "${code}"!`);
            }

            this.detachRoomListener();
            this.currentRoomCode = code;
            const stuKey = this.getStudentKey(stu);
            const nowTs = this.getServerNow();
            const totalUnits = this.getGradableUnits(snap.val()?.questions).length;

            // Khôi phục bản nháp nếu có khi reload
            const draft = this.loadLocalDraft(code, stuKey);
            this.localAnswers = draft?.answers && typeof draft.answers === 'object' ? draft.answers : {};
            this.localFinished = Boolean(draft?.finished);
            this.lastSummary = draft?.summary || null;

            const existingPartSnap = await this.rtdb.ref(`${ARENA_ROOT_PATH}/${code}/participants/${stuKey}`).once('value');
            const existingPart = existingPartSnap.val();
            if (existingPart?.finished) {
                this.localFinished = true;
            }

            if (!existingPart) {
                await this.rtdb.ref(`${ARENA_ROOT_PATH}/${code}/participants/${stuKey}`).set({
                    studentKey: stuKey,
                    studentName: stu.fullName || stu.user || 'Thí sinh',
                    studentUser: stu.user || '',
                    score: 0,
                    correctCount: 0,
                    answeredCount: 0,
                    totalQuestions: totalUnits,
                    progressPct: 0,
                    finished: false,
                    submittedAtTs: null,
                    joinedAtTs: nowTs,
                    updatedAtTs: nowTs
                });
            }

            this.roomRef = this.rtdb.ref(`${ARENA_ROOT_PATH}/${code}`);
            this.roomRef.on('value', (roomSnap) => {
                if (!this.isMounted) return;
                this.roomData = roomSnap.val();
                if (!this.roomData) {
                    this.onNotify('Phòng thi đấu đã đóng.');
                    this.showLobby();
                    return;
                }
                this.syncPhaseFromRoom();
                this.renderCurrentPhase();
            });
        }

        syncPhaseFromRoom() {
            const roomStatus = this.roomData?.status || 'waiting';
            const stu = this.getStudentSession();
            const stuKey = stu ? this.getStudentKey(stu) : '';
            const myPart = stuKey ? this.roomData?.participants?.[stuKey] : null;

            if (this.localFinished || myPart?.finished || roomStatus === 'finished') {
                if (!this.lastSummary) {
                    this.lastSummary = this.calculateGradingBreakdown(myPart);
                }
                this.phase = 'SUBMITTED';
            } else if (roomStatus === 'running') {
                this.phase = 'IN_PROGRESS';
            } else {
                this.phase = 'WAITING';
            }
            this.applyPhaseUI();
        }

        async startBattle() {
            if (!this.rtdb || !this.currentRoomCode || !this.roomData) return;
            if (this.roomData.status === 'running') return;
            const nowTs = this.getServerNow();
            const durMin = Math.max(1, parseInt(this.roomData.durationMinutes, 10) || 45);
            try {
                await this.rtdb.ref(`${ARENA_ROOT_PATH}/${this.currentRoomCode}`).update({
                    status: 'running',
                    startedAtTs: nowTs,
                    endsAtTs: nowTs + durMin * 60 * 1000
                });
            } catch (err) {
                console.error(err);
                this.onNotify('Không thể bắt đầu thi đấu!');
            }
        }

        calculateGradingBreakdown(existingPart = null) {
            const units = this.getGradableUnits(this.roomData?.questions);
            const total = units.length;
            let answeredCount = 0;
            let correctCount = 0;
            let wrongCount = 0;
            let unansweredCount = 0;

            units.forEach((u) => {
                const chosen = this.localAnswers[u.answerKey];
                const hasAns = this.hasAnsweredValue(chosen);
                if (!hasAns) {
                    unansweredCount++;
                    return;
                }
                answeredCount++;
                const a = String(chosen || '').trim().toLowerCase();
                const b = String(u.correctAnswer || '').trim().toLowerCase();
                if (b && a === b) {
                    correctCount++;
                } else {
                    wrongCount++;
                }
            });

            const computedScore = total > 0 ? Number(((correctCount / total) * 10).toFixed(2)) : 0;
            const score = (this.localFinished && existingPart && typeof existingPart.score === 'number')
                ? Number(existingPart.score.toFixed(2))
                : computedScore;
            const progressPct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

            return {
                score,
                correctCount,
                wrongCount,
                unansweredCount,
                answeredCount,
                totalQuestions: total,
                progressPct
            };
        }

        onSelectAnswer(ansKey, value, rerender = true) {
            if (this.phase !== 'IN_PROGRESS' || this.localFinished) return;
            this.localAnswers[ansKey] = value;
            this.setSyncState('Saving...');
            this.saveLocalDraft();
            this.updateProgressSummary();
            if (rerender) {
                this.renderQuestions();
            }
            this.scheduleParticipantSync(false, false);
        }

        updateProgressSummary() {
            const el = this.container?.querySelector('#arena-progress-summary');
            if (!el || !this.roomData) return;
            const units = this.getGradableUnits(this.roomData.questions);
            const answered = units.filter(u => this.hasAnsweredValue(this.localAnswers[u.answerKey])).length;
            el.textContent = `Đã trả lời: ${answered} / ${units.length} mục`;
        }

        scheduleParticipantSync(isFinalSubmit = false, immediate = false) {
            if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer);
            const delay = immediate ? 0 : 250;
            this.syncDebounceTimer = setTimeout(() => {
                this.syncParticipantToCloud(isFinalSubmit);
            }, delay);
        }

        async syncParticipantToCloud(isFinalSubmit = false) {
            if (!this.rtdb || !this.currentRoomCode) return;
            const stu = this.getStudentSession();
            if (!stu) return;

            if (!this.isOnline) {
                this.setSyncState('Offline');
                this.saveLocalDraft();
                return;
            }

            const stuKey = this.getStudentKey(stu);
            const stats = this.calculateGradingBreakdown();
            const nowTs = this.getServerNow();

            const patch = {
                score: stats.score,
                correctCount: stats.correctCount,
                answeredCount: stats.answeredCount,
                totalQuestions: stats.totalQuestions,
                progressPct: stats.progressPct,
                updatedAtTs: nowTs
            };

            if (isFinalSubmit) {
                patch.finished = true;
                patch.submittedAtTs = nowTs;
            }

            try {
                await this.rtdb.ref(`${ARENA_ROOT_PATH}/${this.currentRoomCode}/participants/${stuKey}`).update(patch);
                this.setSyncState('Saved');
            } catch (err) {
                console.error(err);
                this.setSyncState('Sync failed');
            }
        }

        async finishAndSubmit(askConfirm = true) {
            if (this.isSubmitting || this.localFinished) return;
            if (this.phase !== 'IN_PROGRESS') return;

            const breakdown = this.calculateGradingBreakdown();
            if (askConfirm) {
                const msg = breakdown.unansweredCount > 0
                    ? `Bạn còn ${breakdown.unansweredCount} mục chưa trả lời. Nộp bài và chốt điểm ngay?`
                    : 'Nộp bài và chốt điểm lên bảng xếp hạng phòng thi?';
                if (!global.confirm(msg)) return;
            }

            this.isSubmitting = true;
            this.setSyncState('Syncing...');

            try {
                this.localFinished = true;
                this.lastSummary = breakdown;
                this.saveLocalDraft();
                await this.syncParticipantToCloud(true);
                this.phase = 'SUBMITTED';
                this.applyPhaseUI();
                this.renderResultAndLeaderboard();
                this.onNotify('Đã nộp bài & chốt điểm! Đề thi đã ẩn và bảng xếp hạng đã cập nhật.');
            } finally {
                this.isSubmitting = false;
            }
        }

        renderCurrentPhase() {
            if (!this.roomData) return;

            if (this.phase === 'WAITING') {
                this.renderWaitingRoom();
                return;
            }

            if (this.phase === 'IN_PROGRESS') {
                this.renderBattleRoom();
                return;
            }

            if (this.phase === 'SUBMITTED') {
                this.renderResultAndLeaderboard();
            }
        }

        renderWaitingRoom() {
            const titleEl = this.container?.querySelector('#arena-waiting-exam-title');
            const metaEl = this.container?.querySelector('#arena-waiting-meta');
            const codeEl = this.container?.querySelector('#arena-waiting-code-text');
            const countEl = this.container?.querySelector('#arena-waiting-count');
            const rosterEl = this.container?.querySelector('#arena-waiting-roster');

            const unitCount = this.getGradableUnits(this.roomData.questions).length;
            const dur = parseInt(this.roomData.durationMinutes, 10) || 45;

            if (titleEl) titleEl.textContent = this.roomData.examTitle || 'Đề thi thực chiến';
            if (metaEl) metaEl.textContent = `Thời gian làm bài: ${dur} phút • Tổng số: ${unitCount} mục • Chủ phòng: ${this.roomData.hostName || 'Thí sinh'}`;
            if (codeEl) codeEl.textContent = this.currentRoomCode || '------';

            const parts = Object.values(this.roomData.participants || {}).filter(Boolean);
            if (countEl) countEl.textContent = `${parts.length} thí sinh trong sảnh`;

            if (rosterEl) {
                rosterEl.innerHTML = parts.map((p, idx) => `
                    <div class="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <span class="w-6 h-6 rounded-lg bg-slate-800 text-amber-300 text-xs font-extrabold flex items-center justify-center shrink-0">${idx + 1}</span>
                            <span class="text-xs font-bold text-white truncate">${this.escapeHtml(p.studentName || 'Thí sinh')}</span>
                        </div>
                        <span class="text-[11px] font-bold text-emerald-400 shrink-0">Sẵn sàng</span>
                    </div>
                `).join('');
            }
        }

        renderBattleRoom() {
            const titleEl = this.container?.querySelector('#arena-battle-exam-title');
            const statusEl = this.container?.querySelector('#arena-battle-status-text');

            if (titleEl) titleEl.textContent = this.roomData.examTitle || 'Đề thi thực chiến';
            if (statusEl) statusEl.textContent = `Mã phòng ${this.currentRoomCode} • Đang làm bài`;

            this.renderPageViewer();
            this.renderQuestions();
            this.updateCountdownText();
        }

        renderQuestions() {
            if (this.phase !== 'IN_PROGRESS') return;
            const listEl = this.container?.querySelector('#arena-questions-list');
            if (!listEl || !this.roomData) return;

            const activeEl = document.activeElement;
            const focusedShortKey = (activeEl && activeEl.dataset && activeEl.dataset.shortAnsKey)
                ? activeEl.dataset.shortAnsKey
                : null;

            const questions = Array.isArray(this.roomData.questions) ? this.roomData.questions : [];
            const locked = this.localFinished || this.roomData.status === 'finished';
            this.updateProgressSummary();

            if (questions.length === 0) {
                listEl.innerHTML = `<div class="p-8 text-center text-slate-400 text-sm">Đề thi chưa có cấu trúc câu hỏi.</div>`;
                return;
            }

            listEl.innerHTML = questions.map((q, qIdx) => {
                const qNum = q?.number ?? (qIdx + 1);

                if (q?.type === 'tf' && Array.isArray(q.statements) && q.statements.length > 0) {
                    return `
                        <div class="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                            <div class="text-xs font-extrabold text-amber-400">Câu ${qNum} (Đúng / Sai)</div>
                            ${q.statements.map((st, sIdx) => {
                                const k = st?.key || String.fromCharCode(97 + sIdx);
                                const ansKey = `${qNum}_${k}`;
                                const chosen = this.localAnswers[ansKey] || '';
                                return `
                                    <div class="flex items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs">
                                        <span class="font-semibold text-slate-200">${this.escapeHtml(st?.label || `Ý ${k})`)}</span>
                                        <div class="flex gap-1.5 shrink-0">
                                            ${['Đúng', 'Sai'].map(ch => {
                                                const active = chosen === ch;
                                                return `<button type="button" ${locked ? 'disabled' : ''} data-anskey="${ansKey}" data-val="${ch}" class="arena-opt-btn px-2.5 py-1 rounded text-xs font-extrabold border transition ${active ? 'bg-amber-500 text-slate-950 border-amber-400' : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'}">${ch}</button>`;
                                            }).join('')}
                                        </div>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `;
                }

                if (q?.type === 'short') {
                    const ansKey = `${qNum}`;
                    const chosen = this.localAnswers[ansKey] || '';
                    return `
                        <div class="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
                            <label for="arena-short-${ansKey}" class="text-xs font-extrabold text-slate-200">Câu ${qNum}</label>
                            <input id="arena-short-${ansKey}" data-short-ans-key="${ansKey}" type="text" ${locked ? 'disabled' : ''} value="${this.escapeHtml(chosen)}" class="arena-short-input w-36 bg-slate-900 border border-slate-700 focus:border-amber-400 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none" placeholder="Nhập đáp án...">
                        </div>
                    `;
                }

                const ansKey = `${qNum}`;
                const chosen = this.localAnswers[ansKey] || '';
                return `
                    <div class="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
                        <span class="text-xs font-extrabold text-slate-200">Câu ${qNum}</span>
                        <div class="flex gap-1.5 shrink-0">
                            ${['A', 'B', 'C', 'D'].map(opt => {
                                const active = String(chosen).toUpperCase() === opt;
                                return `<button type="button" ${locked ? 'disabled' : ''} data-anskey="${ansKey}" data-val="${opt}" class="arena-opt-btn w-8 h-8 rounded-lg text-xs font-extrabold border transition ${active ? 'bg-amber-500 text-slate-950 border-amber-400' : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'}">${opt}</button>`;
                            }).join('')}
                        </div>
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('.arena-opt-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.onSelectAnswer(btn.dataset.anskey, btn.dataset.val, true);
                });
            });

            listEl.querySelectorAll('.arena-short-input').forEach(inp => {
                inp.addEventListener('input', (e) => {
                    this.onSelectAnswer(e.target.dataset.shortAnsKey, e.target.value, false);
                });
            });

            if (focusedShortKey) {
                const targetInp = this.container.querySelector(`#arena-short-${focusedShortKey}`);
                if (targetInp && document.activeElement !== targetInp) {
                    targetInp.focus();
                    const len = targetInp.value.length;
                    targetInp.setSelectionRange(len, len);
                }
            }
        }

        renderResultAndLeaderboard() {
            const stu = this.getStudentSession();
            const stuKey = stu ? this.getStudentKey(stu) : '';
            const myPart = stuKey ? this.roomData?.participants?.[stuKey] : null;
            const summary = this.lastSummary || this.calculateGradingBreakdown(myPart);

            const titleEl = this.container?.querySelector('#arena-result-exam-title');
            const scoreEl = this.container?.querySelector('#arena-result-score');
            const okEl = this.container?.querySelector('#arena-stat-correct');
            const badEl = this.container?.querySelector('#arena-stat-wrong');
            const skipEl = this.container?.querySelector('#arena-stat-unanswered');

            if (titleEl) titleEl.textContent = this.roomData?.examTitle || 'Đề thi thực chiến';
            if (scoreEl) scoreEl.textContent = Number(summary.score || 0).toFixed(2);
            if (okEl) okEl.textContent = String(myPart?.correctCount ?? summary.correctCount ?? 0);
            if (badEl) badEl.textContent = String(summary.wrongCount ?? 0);
            if (skipEl) skipEl.textContent = String(summary.unansweredCount ?? 0);

            this.renderLeaderboard();
        }

        renderLeaderboard() {
            const listEl = this.container?.querySelector('#arena-leaderboard-list');
            const countEl = this.container?.querySelector('#arena-participant-count');
            if (!listEl || !this.roomData) return;

            const stu = this.getStudentSession();
            const myKey = stu ? this.getStudentKey(stu) : '';
            const rawParts = Object.values(this.roomData.participants || {}).filter(Boolean);
            if (countEl) countEl.textContent = `${rawParts.length} thí sinh`;

            const ranked = rawParts.sort((a, b) => {
                const scoreDiff = (Number(b.score) || 0) - (Number(a.score) || 0);
                if (scoreDiff !== 0) return scoreDiff;
                if (Boolean(b.finished) !== Boolean(a.finished)) {
                    return b.finished ? 1 : -1;
                }
                if (a.finished && b.finished) {
                    return (Number(a.submittedAtTs) || Number.MAX_SAFE_INTEGER) - (Number(b.submittedAtTs) || Number.MAX_SAFE_INTEGER);
                }
                return (Number(b.progressPct) || 0) - (Number(a.progressPct) || 0);
            });

            if (ranked.length === 0) {
                listEl.innerHTML = `<div class="text-center text-slate-400 text-xs py-8">Chưa có thí sinh nào trong phòng.</div>`;
                return;
            }

            listEl.innerHTML = ranked.map((p, i) => {
                const rank = i + 1;
                const isMe = p.studentKey === myKey;
                const medal = rank === 1 ? '🥇' : (rank === 2 ? '🥈' : (rank === 3 ? '🥉' : `#${rank}`));
                return `
                    <div class="p-3.5 rounded-xl border ${isMe ? 'border-amber-400/70 bg-amber-500/10' : 'border-slate-800 bg-slate-950/80'} flex items-center justify-between gap-3">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <div class="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center text-xs font-extrabold text-amber-300 shrink-0">${medal}</div>
                            <div class="min-w-0">
                                <div class="text-xs sm:text-sm font-bold text-white truncate">
                                    ${this.escapeHtml(p.studentName || 'Thí sinh')}
                                    ${isMe ? '<span class="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-extrabold">BẠN</span>' : ''}
                                </div>
                                <div class="text-[11px] text-slate-400 truncate">
                                    ${p.finished ? '✅ Đã nộp bài & chốt điểm' : `${p.answeredCount || 0}/${p.totalQuestions || 0} mục (${p.progressPct || 0}%)`}
                                </div>
                            </div>
                        </div>
                        <div class="text-right shrink-0">
                            <div class="text-base font-mono font-extrabold text-emerald-400">${Number(p.score || 0).toFixed(2)}</div>
                            <div class="text-[10px] text-slate-500">điểm</div>
                        </div>
                    </div>
                `;
            }).join('');
        }

        updateCountdownText() {
            if (this.phase !== 'IN_PROGRESS') return;
            const cdEl = this.container?.querySelector('#arena-countdown-text');
            if (!cdEl) return;
            if (!this.roomData || this.roomData.status !== 'running' || !this.roomData.endsAtTs) {
                cdEl.textContent = '--:--';
                return;
            }
            const remMs = Math.max(0, Number(this.roomData.endsAtTs) - this.getServerNow());
            const totalSec = Math.floor(remMs / 1000);
            const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
            const ss = String(totalSec % 60).padStart(2, '0');
            cdEl.textContent = `${mm}:${ss}`;

            if (remMs <= 0 && !this.localFinished) {
                this.finishAndSubmit(false);
            }
        }

        startTickLoop() {
            this.stopTickLoop();
            this.timerInterval = setInterval(() => {
                if (this.isMounted && this.phase === 'IN_PROGRESS') {
                    this.updateCountdownText();
                }
            }, 1000);
        }

        stopTickLoop() {
            if (this.timerInterval) {
                clearInterval(this.timerInterval);
                this.timerInterval = null;
            }
        }
    }

    global.PracticeArenaModule = PracticeArenaModule;
})(window);