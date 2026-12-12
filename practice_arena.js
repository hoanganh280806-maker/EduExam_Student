(function (global) {
    'use strict';

    const ARENA_ROOT_PATH = 'arenaRooms';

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
            this.currentRoomCode = null;
            this.roomData = null;
            this.localAnswers = {};
            this.localFinished = false;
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
            this.startTickLoop();
        }

        unmount() {
            this.isMounted = false;
            this.stopTickLoop();
            if (this.syncDebounceTimer) {
                clearTimeout(this.syncDebounceTimer);
                this.syncDebounceTimer = null;
            }
            this.detachRoomListener();
            this.currentRoomCode = null;
            this.roomData = null;
            this.localAnswers = {};
            this.localFinished = false;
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

        getStudentKey(stu) {
            const pid = String(stu?.adminPrivateId || 'PUBLIC').trim().toUpperCase();
            const user = String(stu?.user || stu?.id || 'guest').trim().toLowerCase();
            return encodeURIComponent(`${pid}__${user}`).replace(/\./g, '%2E');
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
            return String(str || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        renderShell() {
            this.container.innerHTML = `
                <div class="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
                    <!-- Top Bar giao diện thực chiến riêng biệt -->
                    <header class="border-b border-slate-800 bg-slate-900/90 backdrop-blur sticky top-0 z-30">
                        <div class="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
                            <div class="flex items-center gap-3 min-w-0">
                                <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-orange-600 text-slate-950 flex items-center justify-center font-extrabold shadow-lg">
                                    ⚔️
                                </div>
                                <div class="min-w-0">
                                    <div class="flex items-center gap-2">
                                        <h1 class="font-extrabold text-base sm:text-lg tracking-tight text-white truncate">THỰC CHIẾN PHÒNG THI</h1>
                                        <span id="arena-room-badge" class="hidden px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40"></span>
                                    </div>
                                    <p class="text-xs text-slate-400 truncate">Thi đấu cùng đề • Cập nhật điểm & xếp hạng trực tiếp</p>
                                </div>
                            </div>

                            <div class="flex items-center gap-3">
                                <div id="arena-clock-box" class="hidden px-3.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-right">
                                    <div class="text-[10px] uppercase font-bold text-slate-400">Thời gian</div>
                                    <div id="arena-countdown-text" class="text-sm font-mono font-extrabold text-amber-400">--:--</div>
                                </div>
                                <button type="button" id="arena-exit-btn" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 transition">
                                    ← Về trang học sinh
                                </button>
                            </div>
                        </div>
                    </header>

                    <!-- Body -->
                    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
                        <!-- Màn hình Tạo / Vào phòng -->
                        <div id="arena-lobby-view" class="grid grid-cols-1 lg:grid-cols-12 gap-6">
                            <div class="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5">
                                <div>
                                    <span class="text-xs font-bold uppercase tracking-wider text-amber-400">Tạo đấu trường mới</span>
                                    <h2 class="text-xl font-extrabold text-white mt-1">Chọn đề thi để nhiều người cùng làm</h2>
                                </div>

                                <div>
                                    <label class="block text-xs font-bold uppercase text-slate-400 mb-1.5">Đề thi đã xuất bản</label>
                                    <select id="arena-exam-select" class="w-full bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl px-4 py-3 text-sm font-semibold text-white focus:outline-none"></select>
                                </div>

                                <button type="button" id="arena-create-room-btn" class="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-extrabold text-sm shadow-lg transition">
                                    Tạo phòng thực chiến ngay
                                </button>
                            </div>

                            <div class="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 flex flex-col justify-between">
                                <div class="space-y-4">
                                    <div>
                                        <span class="text-xs font-bold uppercase tracking-wider text-cyan-400">Tham gia bằng mã phòng</span>
                                        <h2 class="text-xl font-extrabold text-white mt-1">Vào phòng đang mở</h2>
                                    </div>
                                    <div>
                                        <label class="block text-xs font-bold uppercase text-slate-400 mb-1.5">Mã phòng (6 ký tự)</label>
                                        <input type="text" id="arena-join-code-input" maxlength="8" placeholder="VD: K9X4M2" class="w-full bg-slate-950 border border-slate-700 focus:border-cyan-400 rounded-xl px-4 py-3 text-base font-mono font-extrabold uppercase tracking-widest text-white focus:outline-none">
                                    </div>
                                    <button type="button" id="arena-join-room-btn" class="w-full py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-extrabold text-sm transition">
                                        Vào phòng thi đấu
                                    </button>
                                </div>
                                <div class="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-400 leading-relaxed">
                                    Mẹo: Gửi mã phòng cho bạn bè để cùng vào làm chung 1 đề. Điểm và tiến độ làm bài sẽ tự cập nhật lên bảng xếp hạng thời gian thực.
                                </div>
                            </div>
                        </div>

                        <!-- Màn hình Phòng thi đấu + Bảng xếp hạng -->
                        <div id="arena-battle-view" class="hidden grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                            <!-- Khu vực làm bài bên trái -->
                            <div class="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
                                <div class="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
                                    <div>
                                        <div id="arena-battle-exam-title" class="text-lg font-extrabold text-white">Tên đề thi</div>
                                        <div id="arena-battle-status-text" class="text-xs text-slate-400 mt-0.5">Trạng thái phòng</div>
                                    </div>
                                    <div class="flex items-center gap-2">
                                        <button type="button" id="arena-start-battle-btn" class="hidden px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold transition">
                                            Bắt đầu thi đấu
                                        </button>
                                        <button type="button" id="arena-submit-btn" class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition">
                                            Nộp bài & Chốt điểm
                                        </button>
                                    </div>
                                </div>

                                <div id="arena-questions-list" class="space-y-3 max-h-[620px] overflow-y-auto pr-1"></div>
                            </div>

                            <!-- Bảng xếp hạng trực tiếp bên phải -->
                            <div class="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 lg:sticky lg:top-20">
                                <div class="flex items-center justify-between border-b border-slate-800 pb-3">
                                    <div>
                                        <h3 class="text-base font-extrabold text-white">🏆 Bảng xếp hạng phòng thi</h3>
                                        <p class="text-xs text-slate-400">Ưu tiên Điểm cao → Hoàn thành sớm / Tiến độ cao</p>
                                    </div>
                                    <span id="arena-participant-count" class="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-bold text-amber-300">0 thí sinh</span>
                                </div>

                                <div id="arena-leaderboard-list" class="space-y-2.5 max-h-[560px] overflow-y-auto pr-1"></div>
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
                const qLen = Array.isArray(ex.questions) ? ex.questions.length : 0;
                const dur = parseInt(ex.durationMinutes, 10) || 45;
                return `<option value="${this.escapeHtml(ex.id)}">${this.escapeHtml(ex.title)} (${qLen} câu • ${dur} phút)</option>`;
            }).join('');
        }

        async createRoom() {
            if (!this.rtdb) return this.onNotify('Chưa kết nối Firebase Realtime Database!');
            const stu = this.getStudentSession();
            if (!stu) return this.onNotify('Vui lòng đăng nhập học sinh trước khi tạo phòng!');

            const select = this.container.querySelector('#arena-exam-select');
            const examId = select?.value;
            const exams = Array.isArray(this.getExams()) ? this.getExams() : [];
            const exam = exams.find(e => e.id === examId);
            if (!exam) return this.onNotify('Vui lòng chọn một đề thi hợp lệ!');

            const roomCode = this.generateRoomCode();
            const nowTs = this.getServerNow();
            const durationMinutes = Math.max(1, parseInt(exam.durationMinutes, 10) || 45);
            const cleanQuestions = Array.isArray(exam.questions) ? exam.questions : [];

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
                questions: cleanQuestions,
                participants: {}
            };

            try {
                await this.rtdb.ref(`${ARENA_ROOT_PATH}/${roomCode}`).set(roomPayload);
                await this.joinRoom(roomCode);
                this.onNotify(`Đã tạo phòng ${roomCode}. Hãy chia sẻ mã này cho bạn bè!`);
            } catch (err) {
                console.error(err);
                this.onNotify('Không thể tạo phòng thực chiến!');
            }
        }

        async joinRoom(rawCode) {
            if (!this.rtdb) return;
            const stu = this.getStudentSession();
            if (!stu) return this.onNotify('Vui lòng đăng nhập học sinh trước khi vào phòng!');

            const code = String(rawCode || '').trim().toUpperCase();
            if (!code) return this.onNotify('Vui lòng nhập mã phòng!');

            const snap = await this.rtdb.ref(`${ARENA_ROOT_PATH}/${code}`).once('value');
            if (!snap.exists()) {
                return this.onNotify(`Không tìm thấy phòng "${code}"!`);
            }

            this.detachRoomListener();
            this.currentRoomCode = code;
            this.localAnswers = {};
            this.localFinished = false;

            const stuKey = this.getStudentKey(stu);
            const nowTs = this.getServerNow();
            const totalQ = Array.isArray(snap.val()?.questions) ? snap.val().questions.length : 0;

            await this.rtdb.ref(`${ARENA_ROOT_PATH}/${code}/participants/${stuKey}`).set({
                studentKey: stuKey,
                studentName: stu.fullName || stu.user || 'Thí sinh',
                studentUser: stu.user || '',
                score: 0,
                correctCount: 0,
                answeredCount: 0,
                totalQuestions: totalQ,
                progressPct: 0,
                finished: false,
                submittedAtTs: null,
                joinedAtTs: nowTs,
                updatedAtTs: nowTs
            });

            this.roomRef = this.rtdb.ref(`${ARENA_ROOT_PATH}/${code}`);
            this.roomRef.on('value', (roomSnap) => {
                if (!this.isMounted) return;
                this.roomData = roomSnap.val();
                if (!this.roomData) {
                    this.onNotify('Phòng thi đấu đã bị đóng.');
                    this.showLobby();
                    return;
                }
                this.renderBattleRoom();
            });

            this.showBattle();
        }

        showLobby() {
            this.detachRoomListener();
            this.currentRoomCode = null;
            this.roomData = null;
            this.container?.querySelector('#arena-room-badge')?.classList.add('hidden');
            this.container?.querySelector('#arena-clock-box')?.classList.add('hidden');
            this.container?.querySelector('#arena-battle-view')?.classList.add('hidden');
            this.container?.querySelector('#arena-lobby-view')?.classList.remove('hidden');
            this.refreshExamSelect();
        }

        showBattle() {
            this.container?.querySelector('#arena-lobby-view')?.classList.add('hidden');
            this.container?.querySelector('#arena-battle-view')?.classList.remove('hidden');
            this.container?.querySelector('#arena-clock-box')?.classList.remove('hidden');
            const badge = this.container?.querySelector('#arena-room-badge');
            if (badge && this.currentRoomCode) {
                badge.textContent = `PHÒNG: ${this.currentRoomCode}`;
                badge.classList.remove('hidden');
            }
        }

        async startBattle() {
            if (!this.rtdb || !this.currentRoomCode || !this.roomData) return;
            const nowTs = this.getServerNow();
            const durMin = Math.max(1, parseInt(this.roomData.durationMinutes, 10) || 45);
            await this.rtdb.ref(`${ARENA_ROOT_PATH}/${this.currentRoomCode}`).update({
                status: 'running',
                startedAtTs: nowTs,
                endsAtTs: nowTs + durMin * 60 * 1000
            });
        }

        calculateCurrentStats() {
            const questions = Array.isArray(this.roomData?.questions) ? this.roomData.questions : [];
            const total = questions.length;
            let answeredCount = 0;
            let correctCount = 0;

            questions.forEach((q, idx) => {
                const key = String(q.number || idx + 1);
                const chosen = this.localAnswers[key];
                if (chosen !== undefined && chosen !== null && String(chosen).trim() !== '') {
                    answeredCount++;
                }
                if (q.type === 'short') {
                    const a = String(chosen || '').trim().toLowerCase();
                    const b = String(q.correctAnswer || '').trim().toLowerCase();
                    if (a && b && a === b) correctCount++;
                } else {
                    if (chosen && q.correctAnswer && String(chosen).toUpperCase() === String(q.correctAnswer).toUpperCase()) {
                        correctCount++;
                    }
                }
            });

            const score = total > 0 ? Number(((correctCount / total) * 10).toFixed(2)) : 0;
            const progressPct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
            return { score, correctCount, answeredCount, totalQuestions: total, progressPct };
        }

        onSelectAnswer(qKey, value) {
            if (this.localFinished) return;
            if (this.roomData?.status === 'waiting') {
                this.onNotify('Phòng đang chờ bắt đầu, bạn có thể xem câu hỏi hoặc bấm Bắt đầu thi đấu.');
            }
            this.localAnswers[qKey] = value;
            this.renderQuestions();
            this.scheduleParticipantSync();
        }

        scheduleParticipantSync() {
            if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer);
            this.syncDebounceTimer = setTimeout(() => {
                this.syncParticipantToCloud(false);
            }, 250);
        }

        async syncParticipantToCloud(isFinalSubmit = false) {
            if (!this.rtdb || !this.currentRoomCode) return;
            const stu = this.getStudentSession();
            if (!stu) return;

            const stuKey = this.getStudentKey(stu);
            const stats = this.calculateCurrentStats();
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
                this.localFinished = true;
                patch.finished = true;
                patch.submittedAtTs = nowTs;
            }

            try {
                await this.rtdb.ref(`${ARENA_ROOT_PATH}/${this.currentRoomCode}/participants/${stuKey}`).update(patch);
            } catch (err) {
                console.error(err);
            }
        }

        async finishAndSubmit(askConfirm = true) {
            if (this.localFinished) return;
            if (askConfirm && !global.confirm('Nộp bài và chốt điểm lên bảng xếp hạng phòng thi?')) return;
            await this.syncParticipantToCloud(true);
            this.renderQuestions();
            this.onNotify('Đã nộp bài và cập nhật điểm lên bảng xếp hạng!');
        }

        renderBattleRoom() {
            if (!this.roomData) return;
            const titleEl = this.container?.querySelector('#arena-battle-exam-title');
            const statusEl = this.container?.querySelector('#arena-battle-status-text');
            const startBtn = this.container?.querySelector('#arena-start-battle-btn');

            if (titleEl) titleEl.textContent = this.roomData.examTitle || 'Đề thi thực chiến';
            const statusMap = {
                waiting: 'Đang chờ khởi động phòng thi',
                running: 'Đang diễn ra thi đấu trực tiếp',
                finished: 'Đã kết thúc thời gian thi đấu'
            };
            if (statusEl) statusEl.textContent = `Mã phòng ${this.currentRoomCode} • ${statusMap[this.roomData.status] || ''}`;

            if (startBtn) {
                if (this.roomData.status === 'waiting') {
                    startBtn.classList.remove('hidden');
                } else {
                    startBtn.classList.add('hidden');
                }
            }

            this.renderQuestions();
            this.renderLeaderboard();
            this.updateCountdownText();
        }

        renderQuestions() {
            const listEl = this.container?.querySelector('#arena-questions-list');
            if (!listEl || !this.roomData) return;
            const questions = Array.isArray(this.roomData.questions) ? this.roomData.questions : [];
            const locked = this.localFinished || this.roomData.status === 'finished';

            if (questions.length === 0) {
                listEl.innerHTML = `<div class="p-8 text-center text-slate-400 text-sm">Đề thi chưa có câu hỏi.</div>`;
                return;
            }

            listEl.innerHTML = questions.map((q, idx) => {
                const qNum = q.number || (idx + 1);
                const qKey = String(qNum);
                const chosen = this.localAnswers[qKey] || '';

                if (q.type === 'short') {
                    return `
                        <div class="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                            <div class="text-xs font-extrabold text-amber-400">Câu ${qNum} (Trả lời ngắn)</div>
                            <input type="text" ${locked ? 'disabled' : ''} value="${this.escapeHtml(chosen)}" data-qkey="${qKey}" class="arena-short-input w-full bg-slate-900 border border-slate-700 focus:border-amber-400 rounded-lg px-3 py-2 text-sm text-white focus:outline-none" placeholder="Nhập đáp án...">
                        </div>
                    `;
                }

                const options = q.type === 'tf' ? ['Đúng', 'Sai'] : ['A', 'B', 'C', 'D'];
                return `
                    <div class="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                        <div class="text-xs font-extrabold text-slate-200">Câu ${qNum}</div>
                        <div class="flex items-center gap-1.5">
                            ${options.map(opt => {
                                const active = String(chosen).toUpperCase() === opt.toUpperCase();
                                return `<button type="button" ${locked ? 'disabled' : ''} data-qkey="${qKey}" data-val="${opt}" class="arena-opt-btn px-3 py-1.5 rounded-lg text-xs font-extrabold border transition ${active ? 'bg-amber-500 text-slate-950 border-amber-400' : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'}">${opt}</button>`;
                            }).join('')}
                        </div>
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('.arena-opt-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.onSelectAnswer(btn.dataset.qkey, btn.dataset.val);
                });
            });

            listEl.querySelectorAll('.arena-short-input').forEach(inp => {
                inp.addEventListener('input', (e) => {
                    this.onSelectAnswer(e.target.dataset.qkey, e.target.value);
                });
            });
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
                        <div class="flex items-center gap-3 min-w-0">
                            <div class="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center text-xs font-extrabold text-amber-300 shrink-0">${medal}</div>
                            <div class="min-w-0">
                                <div class="text-sm font-bold text-white truncate">
                                    ${this.escapeHtml(p.studentName || 'Thí sinh')}
                                    ${isMe ? '<span class="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-extrabold">BẠN</span>' : ''}
                                </div>
                                <div class="text-[11px] text-slate-400">
                                    ${p.finished ? '✅ Đã nộp bài' : `Đang làm: ${p.answeredCount || 0}/${p.totalQuestions || 0} câu (${p.progressPct || 0}%)`}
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
            const cdEl = this.container?.querySelector('#arena-countdown-text');
            if (!cdEl) return;
            if (!this.roomData || this.roomData.status !== 'running' || !this.roomData.endsAtTs) {
                cdEl.textContent = this.roomData?.status === 'finished' ? 'HẾT GIỜ' : 'CHỜ VÀO';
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
                if (this.isMounted) this.updateCountdownText();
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