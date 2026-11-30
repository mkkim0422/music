/* MUSIC S 음악 엔진
 * - 작곡: 스테이지 설정(bpm, 줄 수, 스타일, 보스 여부, 시드)으로 곡 형식·화음 진행·멜로디 훅·베이스·드럼을 만든다.
 * - 한 줄 = 8박 = 2마디 = 16분음표 32칸. 28칸(7박째)은 발사 박자 → 언제나 킥 + 클랩 + 신호음으로 강조.
 * - 곡 형식: 인트로 → 빌드업 → 벌스 → 프리코러스 → 코러스 → (브레이크 → 프리) → 최종 코러스 → 아웃트로. 진행할수록 레이어가 쌓인다.
 * - 소리: 드럼은 OfflineAudioContext로 미리 샘플을 만들어 쓰고, 악기는 펄스파·디튠 톱니파·필터로 실시간 합성. 리버브·딜레이·킥 사이드체인.
 * - 게임/감상 페이지가 같이 쓴다. 실시간(AudioContext)·오프라인(OfflineAudioContext) 어느 쪽에서도 동작.
 */
(function (W) {
'use strict';
const SR = 44100;
const OAC = W.OfflineAudioContext || W.webkitOfflineAudioContext;   // 예전 휴대폰 브라우저 대비
const SC = { major:[0, 2, 4, 5, 7, 9, 11], minor:[0, 2, 3, 5, 7, 8, 10], dorian:[0, 2, 3, 5, 7, 9, 10] };
const mf = n => 440 * Math.pow(2, (n - 69) / 12);
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function curve(k) { const c = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; c[i] = (1 + k) * x / (1 + k * Math.abs(x)); } return c; }
function pulse(ctx, d) { const N = 48, re = new Float32Array(N), im = new Float32Array(N); for (let n = 1; n < N; n++) re[n] = 2 * Math.sin(Math.PI * n * d) / (Math.PI * n); return ctx.createPeriodicWave(re, im); }
function impulse(ctx, sec) { const len = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, len, ctx.sampleRate), pre = Math.floor(ctx.sampleRate * 0.012);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let y = 0; for (let i = pre; i < len; i++) { const k = (i - pre) / (len - pre), a = 0.55 - 0.45 * k; y += a * ((Math.random() * 2 - 1) - y); d[i] = y * Math.pow(1 - k, 3); } }
  return b; }

/* ---------------- 드럼·효과 샘플 (오프라인으로 미리 렌더) ---------------- */
async function renderKit(style) {
  const chip = style === 'chip';
  async function R(len, fn) { const oc = new OAC(1, Math.ceil(SR * len), SR); fn(oc); return oc.startRendering(); }
  function noise(oc, len) { const b = oc.createBuffer(1, Math.ceil(SR * len), SR), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; const s = oc.createBufferSource(); s.buffer = b; return s; }
  function env(oc, t, a, d, peak) { const g = oc.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); return g; }
  function filt(oc, type, f, q) { const b = oc.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q || 0.7; return b; }
  function chain(...n) { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[0]; }
  function metal(oc, mul, out, t, len) { [540, 800, 1046, 1366, 1600, 2010].forEach(f => { const o = oc.createOscillator(); o.type = 'square'; o.frequency.value = f * mul; o.connect(out); o.start(t); o.stop(t + len); }); }
  const K = {};
  K.kick = await R(0.6, oc => { const o = oc.createOscillator(); o.type = chip ? 'triangle' : 'sine'; o.frequency.setValueAtTime(chip ? 190 : 150, 0); o.frequency.exponentialRampToValueAtTime(chip ? 50 : 42, chip ? 0.08 : 0.12);
    const ws = oc.createWaveShaper(); ws.curve = curve(chip ? 1.5 : 3); chain(o, ws, env(oc, 0, 0.002, chip ? 0.28 : 0.45, 1), oc.destination); o.start(0); o.stop(0.6);
    const n = noise(oc, 0.02); chain(n, filt(oc, 'highpass', 2500), env(oc, 0, 0.001, 0.012, chip ? 0.35 : 0.5), oc.destination); n.start(0); });
  K.snare = await R(0.4, oc => { const n = noise(oc, 0.4); chain(n, filt(oc, chip ? 'highpass' : 'bandpass', chip ? 1100 : 1800, chip ? 0.7 : 0.8), env(oc, 0, 0.001, chip ? 0.12 : 0.2, 0.85), oc.destination); n.start(0);
    const o = oc.createOscillator(); o.type = chip ? 'square' : 'triangle'; o.frequency.setValueAtTime(chip ? 240 : 195, 0); o.frequency.exponentialRampToValueAtTime(140, 0.08); chain(o, env(oc, 0, 0.001, 0.1, chip ? 0.25 : 0.55), oc.destination); o.start(0); o.stop(0.3); });
  K.clap = await R(0.4, oc => { const n = noise(oc, 0.4), g = oc.createGain(), bp = filt(oc, 'bandpass', 1150, 1.4); g.gain.setValueAtTime(0, 0);
    [0, 0.011, 0.022].forEach(t => { g.gain.setValueAtTime(0.95, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.009); }); g.gain.setValueAtTime(0.9, 0.031); g.gain.exponentialRampToValueAtTime(0.0001, 0.26);
    chain(n, bp, g, oc.destination); n.start(0); });
  const hat = open => R(open ? 0.45 : 0.12, oc => { const hp = filt(oc, 'highpass', 7200), bp = filt(oc, 'bandpass', 10000, 0.6), e = env(oc, 0, 0.001, open ? 0.32 : 0.045, 0.6); chain(hp, bp, e, oc.destination); metal(oc, 1, hp, 0, open ? 0.45 : 0.12);
    const n = noise(oc, 0.45); chain(n, filt(oc, 'highpass', 8000), env(oc, 0, 0.001, open ? 0.3 : 0.04, chip ? 0.5 : 0.25), oc.destination); n.start(0); });
  K.hat = await hat(false); K.ohat = await hat(true);
  K.crash = await R(2.2, oc => { const hp = filt(oc, 'highpass', 4500), e = env(oc, 0, 0.002, 1.9, 0.45); chain(hp, e, oc.destination); metal(oc, 1.7, hp, 0, 2.2);
    const n = noise(oc, 2.2); chain(n, filt(oc, 'highpass', 5000), env(oc, 0, 0.002, 1.7, 0.5), oc.destination); n.start(0); });
  const tom = f => R(0.5, oc => { const o = oc.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f, 0); o.frequency.exponentialRampToValueAtTime(f * 0.55, 0.3); chain(o, env(oc, 0, 0.002, 0.32, 0.9), oc.destination); o.start(0); o.stop(0.5); });
  K.tomH = await tom(230); K.tomM = await tom(170); K.tomL = await tom(120);
  K.impact = await R(2, oc => { const o = oc.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(75, 0); o.frequency.exponentialRampToValueAtTime(28, 1.2); const ws = oc.createWaveShaper(); ws.curve = curve(2);
    chain(o, ws, env(oc, 0, 0.003, 1.4, 0.9), oc.destination); o.start(0); o.stop(2); const n = noise(oc, 1); chain(n, filt(oc, 'lowpass', 700), env(oc, 0, 0.002, 0.5, 0.6), oc.destination); n.start(0); });
  K.shaker = await R(0.15, oc => { const n = noise(oc, 0.15); chain(n, filt(oc, 'highpass', 5500), filt(oc, 'bandpass', 9000, 0.8), env(oc, 0, 0.012, 0.06, 0.6), oc.destination); n.start(0); });
  K.cue = await R(0.5, oc => { [[1568, 0.5], [2349, 0.22], [3136, 0.12]].forEach(([f, v]) => { const o = oc.createOscillator(); o.type = 'sine'; o.frequency.value = f; chain(o, env(oc, 0, 0.002, 0.32, v), oc.destination); o.start(0); o.stop(0.5); }); });
  return K;
}

/* ---------------- 작곡 ---------------- */
// 구간 길이는 4마디(2줄)·8마디(4줄) 단위. 최종 코러스 + 마무리 1줄로 끝냄.
const FORMS = {
  16:[['intro', 2], ['build', 2], ['verse', 4], ['pre', 2], ['final', 5], ['outro', 1]],                                                        // 짧은 판 (1~2스테이지)
  24:[['intro', 2], ['build', 2], ['verse', 4], ['pre', 2], ['chorus', 4], ['break', 2], ['pre', 2], ['final', 5], ['outro', 1]],               // 보통 판
  28:[['intro', 2], ['build', 2], ['verse', 4], ['pre', 2], ['chorus', 4], ['break', 2], ['verse', 4], ['pre', 2], ['final', 5], ['outro', 1]] }; // 보스 판
const SEC_NAME = { intro:'인트로', build:'빌드업', verse:'벌스', pre:'프리코러스', chorus:'코러스', break:'브레이크', final:'최종 코러스', outro:'아웃트로' };
const SEC_LEVEL = { intro:0, build:1, verse:2, pre:2, chorus:3, break:1, final:4, outro:0 };
function formFor(n) { if (FORMS[n]) return FORMS[n]; const f = [['intro', 1], ['build', 1]]; let left = n - 3, c = 0; while (left > 0) { const k = Math.min(left, 3); f.push([c % 2 ? 'chorus' : 'verse', k]); left -= k; c++; } f.push(['outro', 1]); return f; }
const MEL_T = {
  verse:['x..x..x.x...x...', 'x...x.x...x.x...', 'x.x...x...x..x..', '..x.x...x.x.x...', 'x..x...x..x.x...'],
  verseFunk:['..x..x...x..x.x.', 'x..x.x...x.x....', 'x...x..x.x..x...'],
  chorus:['x...x...x.x.x...', 'x.....x.x...x...', 'x..x..x...x...x.', 'x...x..xx...x...', 'x.x.x...x...x.x.'],
  brk:['x.......x.......', 'x...........x...'] };
const tmpl = s => s.split('').map(c => c !== '.');
function compose(cfg) {
  const R = rng(cfg.seed), pick = a => a[R() * a.length | 0];
  const st = cfg.style, mode = cfg.boss ? 'minor' : st === 'funk' ? 'dorian' : 'major', sc = SC[mode];
  const tonic = (st === 'funk' ? 40 : 43) + pick([0, 2, 4, 5, 7]);          // 베이스 음역의 으뜸음 (E2~)
  const deg = d => sc[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);          // 음계 단계 → 반음
  const P = mode === 'major'
    ? { verse:pick([[0, 5, 3, 4], [0, 3, 4, 3], [0, 4, 5, 3], [0, 5, 1, 4]]), chorus:pick([[3, 4, 2, 5], [3, 4, 0, 5], [5, 3, 0, 4], [3, 0, 4, 5]]), pre:[3, 4], break:[5, 3], intro:[0, 0], build:[0, 3], outro:[0, 0] }
    : { verse:pick([[0, 5, 6, 4], [0, 3, 6, 4], [0, 6, 5, 4], [0, 3, 4, 6]]), chorus:pick([[5, 6, 0, 0], [5, 6, 2, 4], [3, 4, 0, 6], [5, 3, 6, 4]]), pre:[5, 6], break:[3, 5], intro:[0, 0], build:[0, 5], outro:[0, 0] };
  P.final = P.chorus;
  const seventh = st === 'funk';
  let prevV = null;
  function voice(d) {   // 이전 화음에서 가장 적게 움직이는 자리바꿈
    const pcs = [0, 2, 4].concat(seventh ? [6] : []).map(k => ((tonic + deg(d + k)) % 12 + 12) % 12); let best = null, bc = 1e9;
    for (let inv = 0; inv < pcs.length; inv++) for (let base = 52; base <= 61; base++) { const v = []; let cur = base;
      for (let k = 0; k < pcs.length; k++) { const pc = pcs[(inv + k) % pcs.length]; let n = cur; while ((n % 12 + 12) % 12 !== pc) n++; v.push(n); cur = n + 1; }
      if (v[v.length - 1] > 79) continue; const cost = prevV ? v.reduce((a, n, i) => a + Math.abs(n - prevV[Math.min(i, prevV.length - 1)]), 0) : Math.abs(v[0] - 57);
      if (cost < bc) { bc = cost; best = v; } }
    prevV = best; return best; }
  const bassOf = d => { let n = tonic + deg(d); while (n > tonic + 7) n -= 12; while (n < tonic - 5) n += 12; return n; };
  // 줄 목록
  const form = formFor(cfg.lines), lines = [];
  form.forEach(([sec, n]) => { for (let i = 0; i < n; i++) { const prog = P[sec], k = (i * 2) % prog.length, degs = [prog[k], prog[(k + 1) % prog.length]];
    lines.push({ sec, i, n, degs, voic:degs.map(voice), roots:degs.map(bassOf), level:SEC_LEVEL[sec] }); } });
  lines.forEach((L, i) => { L.next = lines[i + 1] ? lines[i + 1].sec : 'end'; L.change = L.next !== L.sec; L.nextRoot = lines[i + 1] ? lines[i + 1].roots[0] : L.roots[0]; });
  // 멜로디: 두 마디 모티프를 그 줄의 화음 위에서 실현. 같은 자리(같은 화음)엔 같은 모티프 → 훅이 반복돼 기억에 남음
  const leadBase = tonic + 24;   // 멜로디 음역 (대략 G4 근처)
  function realize(tm, degs, opt) {
    const notes = [], on = []; for (let s = 0; s < 32; s++) if (tm[s]) on.push(s);
    let cur = opt.start != null ? opt.start : degs[0] + 7 + (opt.high ? 2 : 0); const lo = opt.high ? 6 : 2, hi = opt.high ? 13 : 10;
    on.forEach((s, j) => { const bar = s >> 4, cd = degs[bar], strong = s % 8 === 0 || s === 28, half = j < on.length / 2, last = j === on.length - 1;
      if (strong || last) { const cands = []; for (let o = -14; o <= 21; o += 7) [0, 2, 4].forEach(k => cands.push(cd + k + o));
        const want = last ? cur - 1 : cur + (half ? 1 : -1); let b = cands[0]; cands.forEach(c => { if (c >= lo && c <= hi && Math.abs(c - want) < Math.abs(b - want)) b = c; }); if (last) { const r = [cd, cd + 7, cd + 2, cd + 9].filter(c => c >= lo && c <= hi); if (r.length) b = r.reduce((a, c) => Math.abs(c - cur) < Math.abs(a - cur) ? c : a); } cur = b; }
      else { const mv = R() < 0.7 ? (R() < (half ? 0.65 : 0.35) ? 1 : -1) : (R() < 0.5 ? 2 : -2); cur = Math.max(lo, Math.min(hi, cur + mv)); }
      const nx = on[j + 1] != null ? on[j + 1] : 32; notes.push({ s, d:cur, len:Math.max(1, Math.min(nx - s, opt.cap)), v:strong ? 1 : 0.75 }); });
    return notes.map(n => Object.assign(n, { n:leadBase + deg(n.d) })); }
  const vt = st === 'funk' ? MEL_T.verseFunk.concat(MEL_T.verse) : MEL_T.verse;
  const vA = tmpl(pick(vt) + pick(vt)), vB = tmpl(vA.slice(0, 16).map(b => b ? 'x' : '.').join('') + pick(vt));
  const cBar = () => { const a = pick(MEL_T.chorus), b = pick(MEL_T.chorus).split(''); b[12] = 'x'; return tmpl(a + b.join('')); };   // 코러스는 발사 박자(28칸)에 멜로디 강세
  const c1 = cBar(), c2 = cBar(), c3 = tmpl(c2.slice(0, 16).map(b => b ? 'x' : '.').join('') + 'x...x...x...x...');
  const cache = {};
  lines.forEach(L => {
    const key = L.sec + ':' + (L.sec === 'verse' ? L.i % 2 : L.sec === 'chorus' || L.sec === 'final' ? [0, 1, 0, 2][L.i % 4] : L.i) + ':' + L.degs.join(',');
    if (L.sec === 'verse') L.mel = cache[key] = cache[key] || realize(L.i % 2 ? vB : vA, L.degs, { cap:st === 'chip' ? 2 : 3 });
    else if (L.sec === 'chorus' || L.sec === 'final') L.mel = cache[key] = cache[key] || realize([c1, c2, c1, c3][L.i % 4], L.degs, { cap:6, high:true });
    else if (L.sec === 'break') L.mel = realize(tmpl(pick(MEL_T.brk) + pick(MEL_T.brk)), L.degs, { cap:8 });
    else if (L.sec === 'pre') { const ns = []; for (let k = 0; k < 16; k++) ns.push({ s:k * 2, d:L.degs[k >> 3] + 4 + Math.floor(k / 2), len:2, v:k % 2 ? 0.7 : 0.9 }); L.mel = ns.map(n => Object.assign(n, { n:leadBase + deg(n.d) })); }
    else L.mel = [];
  });
  return { cfg, st, tonic, mode, lines, total:lines.length * 32 };
}

/* ---------------- 패턴 ---------------- */
// 한 줄 = 두 마디 문자열. k 킥 · s 스네어(X 강, g 고스트) · h 하이햇(X 강, o 열림)
const DRUM = {
  chip:{
    intro:{ k:['x.......x.......', 'x.......x.......'], h:['..x...x...x...x.', '..x...x...x...x.'] },
    build:{ k:['x...x...x...x...', 'x...x...x...x...'], h:['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.x.'] },
    verse:{ k:['x.....x.x.......', 'x.....x.x.....x.'], s:['....x.......x...', '....x.......x...'], h:['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.x.'] },
    pre:  { k:['x...x...x...x...', 'x...x...x...x...'], s:['....x.......x...', 'x.x.x.x.xxxxx...'], h:['x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx'] },
    chorus:{ k:['x...x...x...x...', 'x...x...x...x.x.'], s:['....X.......X...', '....X.......X...'], h:['xXxXxoxXxXxoxXxX', 'xXxXxoxXxXxoxXxX'] },
    final:{ k:['x...x...x..xx...', 'x...x...x...x.x.'], s:['....X.......X..g', '....X..g....X...'], h:['xXxXxoxXxXxoxXxX', 'xXxXxoxXxXxoxXxX'] },
    break:{ k:['x...............', '................'], h:['....x.......x...', '....x.......x...'] },
    outro:{} },
  funk:{
    intro:{ k:['x...............', 'x...............'], h:['..x...x...x...x.', '..x...x...x...x.'] },
    build:{ k:['x..x......x.....', 'x..x......x.....'], h:['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.x.'] },
    verse:{ k:['x..x..x...x..x..', 'x..x..x...x.....'], s:['....x..g....x.g.', '....x..g....x...'], h:['xxXxxxXxxxXxxxXx', 'xxXxxxXxxxXxxxXx'] },
    pre:  { k:['x..x..x.x.x..x..', 'x.x.x.x.x.x.x...'], s:['....x..g....x.g.', 'x.x.x.x.xxxxx...'], h:['xxXxxxXxxxXxxxXx', 'xxXxxxXxxxXxxxXx'] },
    chorus:{ k:['x..x..x.x.x..x..', 'x..x..x.x.x..x..'], s:['....X..g.g..X..g', '....X..g.g..X...'], h:['xXxoxXxXxXxoxXxX', 'xXxoxXxXxXxoxXxX'] },
    final:{ k:['x..x..xxx.x..x..', 'x..x..x.x.x..xx.'], s:['....X..g.g..X.gg', '....X..g.g..X...'], h:['xXxoxXxXxXxoxXxX', 'xXxoxXxXxXxoxXxX'] },
    break:{ k:['x...............', '..........x.....'], h:['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.x.'] },
    outro:{} } };
const BASS = {   // R 으뜸음 · O 옥타브 · F 5도 · S 7도/6도 · A 다음 화음으로 이끄는 음
  chip:{ build:'R.......R.......', verse:'R...R.O.R...R.F.', pre:'R.R.R.R.R.R.R.R.', chorus:'R.R.O.R.R.R.O.FA', final:'R.ROR.R.ROR.O.FA', break:'R...............', intro:'' },
  funk:{ build:'R.......R.......', verse:'R..O..R.F..R.OS.', pre:'R.R.O.R.R.R.O.R.', chorus:'R.ROR..OR.F.R.SA', final:'R.ROR.ROR.F.ROSA', break:'R.......O.......', intro:'' } };

/* ---------------- 엔진 ---------------- */
function Engine(ctx, dest) {
  this.ctx = ctx; const G = v => { const n = ctx.createGain(); n.gain.value = v; return n; }; this.G = G;
  this.lim = ctx.createDynamicsCompressor(); this.lim.threshold.value = -4; this.lim.knee.value = 0; this.lim.ratio.value = 20; this.lim.attack.value = 0.002; this.lim.release.value = 0.12; this.lim.connect(dest);   // 마지막 단 리미터 (깨짐 방지)
  this.master = G(0.42); this.master.connect(this.lim);
  this.lpf = ctx.createBiquadFilter(); this.lpf.type = 'lowpass'; this.lpf.frequency.value = 20000; this.lpf.Q.value = 0.9; this.lpf.connect(this.master);
  this.mix = G(1); this.mix.connect(this.lpf);
  this.drums = G(0.95); this.drums.connect(this.mix);
  this.duck = G(1); this.duck.connect(this.mix);
  this.music = G(0.8); this.music.connect(this.duck);
  this.feverBus = G(0); this.feverBus.connect(this.duck);
  this.rev = ctx.createConvolver(); this.rev.buffer = impulse(ctx, 1.6); this.revIn = G(1); this.revIn.connect(this.rev); const ro = G(0.55); this.rev.connect(ro); ro.connect(this.mix);
  this.dl = ctx.createDelay(2); this.dlIn = G(1); const fb = G(0.33), dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 3200;
  this.dlIn.connect(this.dl); this.dl.connect(dlp); dlp.connect(fb); fb.connect(this.dl); const dOut = G(0.5); dlp.connect(dOut); dOut.connect(this.mix);
  this.wave = { p125:pulse(ctx, 0.125), p25:pulse(ctx, 0.25), p50:pulse(ctx, 0.5) };
  this.kit = null; this.kitKey = ''; this.song = null; this.feverOn = false;
}
Engine.prototype.prepare = async function (cfg) {
  if (this.kitKey !== cfg.style) { this.kit = await renderKit(cfg.style); this.kitKey = cfg.style; }   // 드럼 키트는 스타일마다 한 번만
  { const cr = this.kit.crash.getChannelData(0), L = Math.floor(this.kit.crash.sampleRate * 60 / cfg.bpm), rv = this.ctx.createBuffer(1, L, this.kit.crash.sampleRate), rd = rv.getChannelData(0); for (let i = 0; i < L; i++) rd[i] = cr[L - 1 - i] * 0.8; this.kit.rev = rv; }   // 리버스 심벌 = 한 박
  if (!this.noise) { const b = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = b; }
  this.song = compose(cfg); this.bpm = cfg.bpm; this.s16 = 60 / cfg.bpm / 4; this.dl.delayTime.value = 60 / cfg.bpm * 0.75; this.feverOn = false; this.feverBus.gain.value = 0; return this.song;
};
Engine.prototype.smp = function (name, t, vol, dest, rev) { const c = this.ctx, s = c.createBufferSource(); s.buffer = this.kit[name]; const g = this.G(vol); s.connect(g); g.connect(dest || this.drums);
  if (rev) { const r = this.G(rev); g.connect(r); r.connect(this.revIn); } s.start(t); };
// o: wave, vol, att, rel, uni, det, lp, lp2, fdec, q, vib, glide, dest, rev, dly
Engine.prototype.tone = function (t, f, dur, o) {
  const c = this.ctx, g = c.createGain(), att = o.att || 0.004, rel = o.rel || 0.06, end = t + dur;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.vol, t + att); if (dur > att + 0.02) g.gain.setValueAtTime(o.vol * (o.sus || 0.85), Math.max(t + att, end - 0.01)); g.gain.exponentialRampToValueAtTime(0.0001, end + rel);
  let out = g; if (o.lp) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.Q.value = o.q || 0.8; fl.frequency.setValueAtTime(o.lp, t); if (o.lp2) fl.frequency.exponentialRampToValueAtTime(o.lp2, t + (o.fdec || dur)); fl.connect(g); out = fl; }
  const n = o.uni || 1;
  for (let i = 0; i < n; i++) { const os = c.createOscillator(); if (this.wave[o.wave]) os.setPeriodicWave(this.wave[o.wave]); else os.type = o.wave || 'sine';
    if (o.glide) { os.frequency.setValueAtTime(o.glide, t); os.frequency.exponentialRampToValueAtTime(f, t + 0.05); } else os.frequency.setValueAtTime(f, t);
    os.detune.value = n > 1 ? (i - (n - 1) / 2) * (o.det || 10) : 0;
    if (o.vib && dur > 0.35) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 5.5; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(o.vib, t + Math.min(0.3, dur)); l.connect(lg); lg.connect(os.detune); l.start(t); l.stop(end + rel); }
    const pg = c.createGain(); pg.gain.value = 1 / Math.sqrt(n); os.connect(pg); pg.connect(o.lp ? out : g); os.start(t); os.stop(end + rel + 0.02); }
  const dst = o.dest || this.music; g.connect(dst);
  if (o.rev) { const r = this.G(o.rev); g.connect(r); r.connect(this.revIn); }
  if (o.dly) { const d = this.G(o.dly); g.connect(d); d.connect(this.dlIn); }
};
Engine.prototype.riser = function (t, len, vol) {   // 다음 구간으로 끌어올리는 소리 (실시간 생성)
  const c = this.ctx, n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.5; bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(9000, t + len);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + len * 0.98); g.gain.setValueAtTime(0.0001, t + len); n.connect(bp); bp.connect(g); g.connect(this.mix); n.start(t); n.stop(t + len);
  this.tone(t, 180, len * 0.98, { wave:'sawtooth', vol:vol * 0.12, att:len * 0.9, lp:3000, glide:0 }); };
Engine.prototype.duckAt = function (t, amt) { const p = this.duck.gain; p.cancelScheduledValues(t); p.setValueAtTime(1, t); p.linearRampToValueAtTime(1 - amt, t + 0.01); p.setTargetAtTime(1, t + 0.03, 0.07); };
Engine.prototype.setFever = function (on, t) { if (on === this.feverOn) return; this.feverOn = on; const p = this.feverBus.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(on ? 1 : 0, t + 0.15); };
Engine.prototype.lineAt = function (step) { const S = this.song; if (!S) return null; return S.lines[Math.max(0, Math.min(S.lines.length - 1, Math.floor(step / 32)))]; };
Engine.prototype.chordAt = function (step) { const L = this.lineAt(step); return L ? L.voic[(step % 32) >> 4] : [60, 64, 67]; };
Engine.prototype.sectionAt = function (step) { const L = this.lineAt(step); return L ? SEC_NAME[L.sec] : ''; };

Engine.prototype.playStep = function (step, t, fever) {
  const S = this.song; if (!S) return; const st = S.st, chip = st === 'chip', s16 = this.s16;
  if (fever !== undefined) this.setFever(!!fever, t);
  if (step >= S.total) { if (S.cfg.overlay) return; if (step === S.total) { this.smp('crash', t, 0.9, null, 0.3); this.smp('impact', t, 0.8); const L = S.lines[S.lines.length - 1];
      L.voic[0].concat([L.roots[0] + 12]).forEach(n => this.tone(t, mf(n), 2.2, { wave:chip ? 'p50' : 'sawtooth', vol:0.05, att:0.01, rel:1.2, lp:chip ? 0 : 2200, uni:chip ? 1 : 2, det:9, rev:0.5 })); } return; }
  const li = Math.floor(step / 32), s = step % 32, bar = s >> 4, b = s % 16, L = S.lines[li], sec = L.sec, lv = L.level, D = DRUM[st][sec] || {};
  const ch = L.voic[bar], root = L.roots[bar], boss = !!S.cfg.boss;
  // 필터: 인트로는 닫혀 있다가 빌드업 동안 열림
  // 구간별 에너지 (곡이 진행될수록 커짐)
  if (s === 0) { const e = { intro:0.72, build:0.78, verse:0.72, pre:0.82, chorus:0.95, break:0.62, final:1, outro:0.75 }[sec]; this.mix.gain.setTargetAtTime(e, t, 0.04); }
  if (s === 0) { const f = this.lpf.frequency, len = s16 * 32; f.cancelScheduledValues(t);
    if (sec === 'intro') { const a = 1600 * Math.pow(1.5, L.i), z = 1600 * Math.pow(1.5, L.i + 1); f.setValueAtTime(a, t); f.exponentialRampToValueAtTime(z, t + len); }   // 휴대폰 스피커에서도 들리게 너무 닫지 않음
    else if (sec === 'build') { const a = 3600 * Math.pow(4.5, L.i / L.n), z = 3600 * Math.pow(4.5, (L.i + 1) / L.n); f.setValueAtTime(a, t); f.exponentialRampToValueAtTime(Math.min(16000, z), t + len); }
    else if (sec === 'break') { f.setValueAtTime(2200, t); f.exponentialRampToValueAtTime(9000, t + len); }
    else f.setValueAtTime(18000, t); }
  // ── 발사 박자 (28칸, 4박 입력이면 12칸도): 모든 구간에서 분명히
  const accent = s === 28 || (S.cfg.seg === 4 && s === 12);
  // 외부 음원 모드: 곡은 파일이 틀고, 엔진은 발사 박자 신호음과 피버 타악기만 얹음 (조가 달라 음정 있는 소리는 안 넣음)
  if (S.cfg.overlay) { if (accent && this.cueOn !== false) this.smp('cue', t, 0.4, this.master);
    if (this.feverOn && sec !== 'outro') { if (s % 2 === 1) this.smp('shaker', t, 0.5, this.feverBus); if (b % 8 === 4) this.smp('ohat', t, 0.35, this.feverBus); if (b % 4 === 0) this.smp('clap', t, 0.25, this.feverBus); } return; }
  if (accent) { this.smp('kick', t, 1); this.duckAt(t, 0.45); this.smp('clap', t, lv >= 2 ? 0.9 : 0.7, null, 0.15); if (lv >= 2) this.smp('snare', t, 0.55); this.smp('cue', t, 0.32, this.master);
    if (lv >= 3) ch.forEach(n => this.tone(t, mf(n + 12), s16 * 1.5, { wave:'p25', vol:0.035, rel:0.12, rev:0.2 })); }
  // ── 구간 전환: 크래시·임팩트·리버스 심벌·라이저
  if (s === 0 && L.i === 0 && (sec === 'chorus' || sec === 'final')) { this.smp('impact', t, 0.55); this.smp('crash', t, 0.75, null, 0.25); }
  else if (s === 0 && L.i === 0 && (sec === 'verse' || sec === 'build') && li > 0) this.smp('crash', t, 0.5, null, 0.2);
  else if (s === 0 && lv >= 3 && L.i % 2 === 0) this.smp('crash', t, 0.4, null, 0.2);
  if (s === 0 && sec === 'pre' && L.i === L.n - 1) this.riser(t, s16 * 32, 0.5);
  if (s === 28 && L.change && L.next !== 'end' && L.next !== 'outro') this.smp('rev', t + s16 * 4 - this.kit.rev.duration, 0.5);
  // ── 드럼
  const at = (p, i) => p && p[bar] ? p[bar][b] : '.';
  if (!accent) {
    const k = at(D.k); if (k !== '.') { this.smp('kick', t, 0.95); this.duckAt(t, lv >= 3 ? 0.4 : 0.3); }
    const sn = at(D.s); if (sn !== '.') this.smp('snare', t, sn === 'X' ? 0.85 : sn === 'g' ? 0.18 : 0.6, null, 0.12);
    const h = at(D.h), hv = sec === 'verse' ? 0.7 : 1; if (h !== '.') { if (h === 'o') this.smp('ohat', t, 0.35 * hv); else this.smp('hat', t, (h === 'X' ? 0.5 : 0.3) * hv); }
  }
  if (lv >= 4 && s % 2 === 1) this.smp('shaker', t, 0.25);
  // 필인: 구간이 바뀌기 직전 줄의 24~27칸 (발사 박자로 몰아감)
  if (L.change && lv >= 1 && s >= 24 && s <= 27 && sec !== 'intro') { const tom = chip ? 'snare' : ['tomH', 'tomH', 'tomM', 'tomL'][s - 24]; this.smp(tom, t, chip ? 0.35 + (s - 24) * 0.12 : 0.7); }
  if (L.change && lv >= 2 && s >= 29) this.smp('snare', t, 0.25 + (s - 29) * 0.15);
  // ── 베이스
  const bp = (BASS[st][sec] || '')[b];
  if (bp && bp !== '.') { const nx = bar === 0 ? L.roots[1] : L.nextRoot, iv = { R:0, O:12, F:7, S:chip ? 9 : 10 }[bp], n = bp === 'A' ? nx - 1 : root + iv;
    let len = 1; while (b + len < 16 && ((BASS[st][sec] || '')[b + len] === '.') && len < 4) len++;
    if (chip) this.tone(t, mf(n), s16 * len * 0.92, { wave:'triangle', vol:0.3, rel:0.03 });
    else { this.tone(t, mf(n), s16 * len * 0.8, { wave:'sawtooth', vol:0.2, uni:2, det:8, lp:1500, lp2:260, fdec:0.14, q:5, rel:0.04 }); this.tone(t, mf(n - 12), s16 * len * 0.8, { wave:'sine', vol:0.16, rel:0.04 }); } }
  // ── 화음
  if (sec === 'intro' || sec === 'build' || sec === 'break' || sec === 'outro') {
    if (b === 0) ch.forEach(n => this.tone(t, mf(n), s16 * 15.5, chip ? { wave:'p50', vol:0.03, att:0.25, rel:0.5, lp:1400, rev:0.45 } : { wave:'sawtooth', vol:0.028, att:0.3, rel:0.6, uni:2, det:12, lp:1300, rev:0.45 }));
    if (sec === 'outro' && b === 0 && bar === 0) this.tone(t, mf(root), s16 * 30, { wave:chip ? 'triangle' : 'sine', vol:0.2, att:0.05, rel:0.5 });
  } else if (chip) {
    if (sec === 'verse' && '..x...x...x...x.'[b] === 'x') ch.forEach(n => this.tone(t, mf(n), s16 * 1.4, { wave:'p25', vol:0.02, rel:0.05 }));
    if (sec === 'pre' && b % 2 === 0) ch.forEach(n => this.tone(t, mf(n), s16 * 0.9, { wave:'p25', vol:0.022 + b * 0.0015, rel:0.04 }));
    if (sec === 'chorus' || sec === 'final') { const arp = ch.concat(ch.map(n => n + 12)); this.tone(t, mf(arp[s % arp.length] + 12), s16 * 0.85, { wave:'p125', vol:0.03, rel:0.04, dly:0.35 });
      if (b === 0) ch.forEach(n => this.tone(t, mf(n), s16 * 15.5, { wave:'p50', vol:0.018, att:0.08, rel:0.3, lp:2400, rev:0.35 })); }
  } else {
    if (sec === 'verse' && '..x..x....x..x.x'[b] === 'x') ch.forEach(n => this.tone(t, mf(n + 12), s16 * 0.9, { wave:'p25', vol:0.028, lp:2600, q:3, rel:0.04 }));
    if (sec === 'pre' && b % 2 === 0) ch.forEach(n => this.tone(t, mf(n + 12), s16 * 0.9, { wave:'p25', vol:0.026, lp:3000, q:3, rel:0.04 }));
    if ((sec === 'chorus' || sec === 'final') && 'x.....x...x.....'[b] === 'x') ch.forEach(n => { this.tone(t, mf(n), s16 * 3, { wave:'sine', vol:0.05, rel:0.25, rev:0.25 }); this.tone(t, mf(n + 12), s16 * 1.5, { wave:'triangle', vol:0.016, rel:0.15 }); });
    if ((sec === 'chorus' || sec === 'final') && b === 0) ch.forEach(n => this.tone(t, mf(n), s16 * 15.5, { wave:'sawtooth', vol:0.016, att:0.2, rel:0.4, uni:2, det:14, lp:1800, rev:0.4 }));
  }
  // ── 멜로디
  (L.mel || []).forEach(m => { if (m.s !== s) return; const big = sec === 'chorus' || sec === 'final', dur = s16 * m.len * (chip && !big ? 0.6 : 0.9);
    if (chip) this.tone(t, mf(m.n), dur, { wave:big ? 'p25' : 'p50', vol:(big ? 0.075 : 0.06) * m.v, rel:0.06, vib:big ? 14 : 8, dly:big ? 0.2 : 0.12, rev:0.15 });
    else this.tone(t, mf(m.n), dur, { wave:'sawtooth', vol:(big ? 0.055 : 0.042) * m.v, uni:2, det:11, lp:big ? 4200 : 2800, q:1.2, rel:0.08, vib:10, dly:0.15, rev:0.2 });
    if (sec === 'final') this.tone(t, mf(m.n + 12), dur * 0.8, { wave:'p125', vol:0.025 * m.v, rel:0.05, dly:0.25 }); });
  // ── 보스: 낮게 깔리는 긴장음
  if (boss && b === 0 && lv >= 1 && sec !== 'outro') this.tone(t, mf(root - 12 + 24), s16 * 15, { wave:'sawtooth', vol:0.035, uni:2, det:18, lp:700, att:0.2, rel:0.3, rev:0.3 });
  // ── 피버 레이어 (게임이 피버일 때만 들림): 2옥타브 위 아르페지오 + 셰이커 + 오픈 하이햇
  if (this.feverOn && sec !== 'outro') { const arp = ch.concat(ch.map(n => n + 12)); this.tone(t, mf(arp[(s * 3) % arp.length] + 24), s16 * 0.7, { wave:'p125', vol:0.045, rel:0.03, dly:0.3, dest:this.feverBus });
    if (s % 2 === 1) this.smp('shaker', t, 0.4, this.feverBus); if (b % 8 === 4) this.smp('ohat', t, 0.3, this.feverBus); }
};

/* ---------------- 오프라인 렌더 (감상 페이지·검증용) ---------------- */
async function renderSong(cfg, opt) {
  opt = opt || {}; const sr = opt.sr || SR, sec = (cfg.lines * 32 + 1) * 60 / cfg.bpm / 4 + 2.5, oc = new OAC(2, Math.ceil(sr * sec), sr);
  const comp = oc.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.connect(oc.destination);
  const E = new Engine(oc, comp); await E.prepare(cfg); const s16 = 60 / cfg.bpm / 4, t0 = 0.05;
  for (let st = 0; st <= E.song.total; st++) { const fv = opt.fever ? opt.fever(st, E.song) : false; E.playStep(st, t0 + st * s16, fv); }
  const buf = await oc.startRendering(); return { buf, song:E.song, t0, s16 };
}
function analyze(r) {   // 줄별 음량(RMS)·최대값, 발사 박자 강조 정도
  const { buf, song, t0, s16 } = r, sr = buf.sampleRate, L = buf.getChannelData(0), Rr = buf.getChannelData(1); let peak = 0;
  for (let i = 0; i < L.length; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(Rr[i])); if (a > peak) peak = a; }
  const rmsAt = (a, b) => { let s = 0, n = 0; for (let i = Math.floor(a * sr); i < Math.min(L.length, Math.floor(b * sr)); i++) { s += L[i] * L[i] + Rr[i] * Rr[i]; n += 2; } return n ? Math.sqrt(s / n) : 0; };
  const lines = song.lines.map((ln, i) => { const a = t0 + i * 32 * s16; return { sec:ln.sec, name:SEC_NAME[ln.sec], rms:rmsAt(a, a + 32 * s16), accent:rmsAt(a + 28 * s16, a + 29 * s16) / Math.max(1e-6, rmsAt(a + 24 * s16, a + 28 * s16)) }; });
  return { peak, lines };
}
function toWav(buf) {
  const ch = buf.numberOfChannels, len = buf.length, sr = buf.sampleRate, out = new DataView(new ArrayBuffer(44 + len * ch * 2)); let p = 0;
  const w = s => { for (let i = 0; i < s.length; i++) out.setUint8(p++, s.charCodeAt(i)); }, u32 = v => { out.setUint32(p, v, true); p += 4; }, u16 = v => { out.setUint16(p, v, true); p += 2; };
  w('RIFF'); u32(36 + len * ch * 2); w('WAVE'); w('fmt '); u32(16); u16(1); u16(ch); u32(sr); u32(sr * ch * 2); u16(ch * 2); u16(16); w('data'); u32(len * ch * 2);
  const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); out.setInt16(p, v < 0 ? v * 0x8000 : v * 0x7FFF, true); p += 2; }
  return new Blob([out], { type:'audio/wav' });
}
function analyzeTrack(buf, bpmHint) {   // 외부 음원의 BPM과 첫 마디 시작(초)을 추정
  const sr = buf.sampleRate, a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, hop = Math.round(sr * 0.01), n = Math.min(Math.floor(a.length / hop), 15000);
  const env = new Float32Array(n); let prev = 0, lp = 0;
  for (let i = 0; i < n; i++) { let e = 0; for (let j = i * hop; j < (i + 1) * hop; j++) { const x = (a[j] + b[j]) * 0.5, h = x - lp; lp += 0.06 * (x - lp); e += h * h; } e = Math.sqrt(e / hop); env[i] = Math.max(0, e - prev); prev = e; }
  const score = bpm => { const P = 6000 / bpm; let best = -1, bp = 0; for (let ph = 0; ph < P; ph++) { let s = 0, c = 0; for (let k = ph; k < n; k += P) { s += env[Math.round(k)] || 0; c++; } s /= c; if (s > best) { best = s; bp = ph; } } return [best, bp]; };
  let bpm = bpmHint;
  if (!bpm) { let bs = -1; for (let x = 70; x <= 190; x += 0.5) { const [s] = score(x); if (s > bs) { bs = s; bpm = x; } } if (bpm < 85) bpm *= 2; }
  const ph = score(bpm)[1], P = 6000 / bpm; let bb = -1, bk = 0;
  for (let k = 0; k < 4; k++) { let s = 0; for (let x = ph + k * P; x < n; x += 4 * P) s += env[Math.round(x)] || 0; if (s > bb) { bb = s; bk = k; } }   // 마디 첫 박은 보통 가장 셈
  return { bpm:Math.round(bpm * 10) / 10, off:+((ph + bk * P) * 0.01).toFixed(3) };
}W.MusicS = { Engine, compose, renderSong, analyze, toWav, analyzeTrack, SEC_NAME, mf };
})(window);
