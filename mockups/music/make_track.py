"""MUSIC S 테스트 곡 "Zombie Rush" 생성기 (numpy만 사용)
- 168 BPM, E 단조, 록/EDM. 기타는 카플러스-스트롱 현 시뮬레이션 + 디스토션 + 캐비닛 EQ, 좌우 더블링.
- 출력: zombie-rush.wav (PC 감상용), zombie-rush.track.js (게임 내장용, IMA ADPCM 4:1 압축 + base64)
- 첫 마디 시작 = OFF초 (게임이 박자를 맞추는 기준)
사용: python -I make_track.py
"""
import numpy as np, json, base64, wave, os

import sys
SONG = sys.argv[1] if len(sys.argv) > 1 else 'zr'   # zr = Zombie Rush(설원), ls = Last Stand(불타는 도시, 가장 긴장감)
LS = SONG == 'ls'
SR = 32000; BPM = 176 if LS else 168; BEAT = 60 / BPM; S16 = BEAT / 4; OFF = 0.25
rng = np.random.default_rng(20261207 if LS else 20261130)
FORM = [('intro', 8), ('verse', 16), ('pre', 8), ('chorus', 16), ('break', 8), ('final', 16), ('outro', 4)]
BARS = sum(n for _, n in FORM)
N = int((OFF + BARS * 4 * BEAT + 3.0) * SR)
SEC = []; IDX = []
for name, n in FORM:
    SEC += [name] * n; IDX += list(range(n))
PROG = {'intro': ['E', 'E', 'C', 'D'], 'verse': ['E', 'C', 'G', 'D'], 'pre': ['A', 'C', 'D', 'D'], 'chorus': ['C', 'D', 'B', 'E'],
        'break': ['C', 'A', 'E', 'D'], 'final': ['C', 'D', 'B', 'E'], 'outro': ['E']}
if LS:   # E 프리지안 + 삼전음(Bb): 반음 위 F와 Bb가 불안감을 만듦
    PROG = {'intro': ['E', 'E', 'F', 'E'], 'verse': ['E', 'F', 'E', 'Bb'], 'pre': ['A', 'Bb', 'C', 'Bb'], 'chorus': ['E', 'F', 'D', 'Bb'],
            'break': ['E', 'F', 'E', 'F'], 'final': ['E', 'F', 'D', 'Bb'], 'outro': ['E']}
ROOT = {'E': 40, 'F': 41, 'G': 43, 'A': 45, 'Bb': 46, 'B': 47, 'C': 48, 'D': 50}
QUAL = {'E': 'm', 'A': 'm', 'B': 'm', 'C': 'M', 'D': 'M', 'G': 'M', 'F': 'M', 'Bb': 'M'}
mf = lambda m: 440 * 2 ** ((m - 69) / 12)
def chord_of(b): s = SEC[b]; return PROG[s][IDX[b] % len(PROG[s])]
def T(b, step=0): return OFF + (b * 16 + step) * S16
def I(t): return int(round(t * SR))

def stem(): return np.zeros((N, 2))
def put(st, x, t, gain=1.0, pan=0.0):
    i = I(t)
    if i >= N: return
    x = x[:N - i]; l = gain * np.sqrt(0.5 * (1 - pan)); r = gain * np.sqrt(0.5 * (1 + pan))
    st[i:i + len(x), 0] += x * l; st[i:i + len(x), 1] += x * r
def env_exp(n, k): return np.exp(-np.arange(n) / SR * k)
def eq(x, fn):   # 주파수 영역 정적 EQ (전체 트랙)
    out = np.empty_like(x); f = np.fft.rfftfreq(len(x), 1 / SR); g = fn(f)
    for c in range(x.shape[1]): out[:, c] = np.fft.irfft(np.fft.rfft(x[:, c]) * g, len(x))
    return out
lp = lambda fc, o=2: (lambda f: 1 / np.sqrt(1 + (f / fc) ** (2 * o)))
hp = lambda fc, o=2: (lambda f: 1 / np.sqrt(1 + (fc / np.maximum(f, 1)) ** (2 * o)))

# ---------- 드럼 샘플 ----------
def kick():
    n = int(0.4 * SR); t = np.arange(n) / SR; f = 45 + 150 * np.exp(-t * 30); ph = 2 * np.pi * np.cumsum(f) / SR
    x = np.sin(ph) * np.exp(-t * 8); x[:96] += rng.uniform(-1, 1, 96) * np.linspace(0.6, 0, 96); return np.tanh(2.2 * x) * 0.9
def snare():
    n = int(0.35 * SR); t = np.arange(n) / SR; nz = rng.uniform(-1, 1, n); br = np.diff(nz, prepend=0)
    return (0.55 * nz * np.exp(-t * 18) + 0.45 * br * np.exp(-t * 26) + 0.6 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 35)) * 0.8
def hat(open_):
    n = int((0.45 if open_ else 0.08) * SR); t = np.arange(n) / SR; nz = rng.uniform(-1, 1, n); h = np.diff(np.diff(nz, prepend=0), prepend=0)
    return h * np.exp(-t * (8 if open_ else 55)) * 0.22
def crash():
    n = int(2.6 * SR); t = np.arange(n) / SR; nz = rng.uniform(-1, 1, n); h = np.diff(nz, prepend=0)
    return h * np.exp(-t * 1.6) * 0.4
def tom(f0):
    n = int(0.35 * SR); t = np.arange(n) / SR; f = f0 * (0.6 + 0.4 * np.exp(-t * 12)); return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9) * 0.7
K, SN, HC, HO, CR = kick(), snare(), hat(False), hat(True), crash(); TOMS = [tom(220), tom(165), tom(120)]

# ---------- 기타 (카플러스-스트롱) ----------
KS_CACHE = {}
def ks(m, dur, mute):
    key = (m, round(dur, 3), mute, rng.integers(0, 3))   # 같은 음도 3가지 테이크로 다르게
    if key in KS_CACHE: return KS_CACHE[key]
    f = mf(m); P = max(2, int(round(SR / f - 0.5))); L = int(dur * SR) + P + 1
    y = np.zeros(L); seed = rng.uniform(-1, 1, P + 1)
    for _ in range(3 if mute else 1): seed = np.convolve(seed, [0.25, 0.5, 0.25], 'same')   # 팜뮤트는 더 어둡게
    y[:P + 1] = seed; d = 0.991 if mute else 0.9985; i = P + 1
    while i < L:
        j = min(i + P, L); y[i:j] = d * 0.5 * (y[i - P:j - P] + y[i - P - 1:j - P - 1]); i = j
    out = y[P + 1:]; n = len(out)
    if mute: out = out * np.exp(-np.arange(n) / SR * 22)
    out = out * np.minimum(1, np.arange(n) / (0.003 * SR))
    KS_CACHE[key] = out; return out
def power(root, dur, mute):
    x = None
    for k in ([0, 7, 12] if not mute else [0, 7]):
        v = ks(root + k, dur, mute); x = v if x is None else x[:len(v)] + v[:len(x)]
    return x

GT = [stem(), stem()]   # 두 번 녹음한 것처럼 좌·우
def guitar(b, step, dur_steps, mute, vel=1.0, root=None):
    r = ROOT[chord_of(b)] if root is None else root
    for k, (st, pan, dl) in enumerate(zip(GT, (-0.8, 0.8), (0, 0.007))):
        put(st, power(r, dur_steps * S16 + (0.02 if mute else 0.15), mute) * vel * (1 - 0.06 * k), T(b, step) + dl, 1.0, pan)

# ---------- 신스 ----------
def supersaw(m, dur, voices=5, det=0.12, att=0.01, rel=0.12, vib=0.0):
    n = int((dur + rel) * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for v in range(voices):
        cents = (v - (voices - 1) / 2) * det * 100 / max(1, voices - 1) * 2
        f = mf(m) * 2 ** (cents / 1200) * (1 + vib * np.sin(2 * np.pi * 5.5 * t) * np.minimum(1, t / 0.25))
        ph = np.cumsum(f) / SR + rng.uniform(); x += 2 * (ph % 1) - 1
    e = np.minimum(1, t / att) * np.where(t < dur, 1, np.exp(-(t - dur) / max(rel, 1e-3) * 4))
    return x / voices * e
def pluck_saw(m, dur):
    n = int(dur * SR); t = np.arange(n) / SR; ph = mf(m) * t; return (2 * (ph % 1) - 1) * np.exp(-t * 14)

BASS, LEAD, PAD, ARP, FX = stem(), stem(), stem(), stem(), stem()
DR = stem(); kicks = []
def drum(x, b, step, g=1.0, pan=0.0):
    put(DR, x, T(b, step), g, pan)
    if x is K: kicks.append(T(b, step))
def chord_notes(c):
    r = ROOT[c] + 12; third = 3 if QUAL[c] == 'm' else 4
    return [r + 12, r + 12 + third, r + 19]   # 중음역 3화음

# 후렴 훅 (4마디, C D Bm Em 위) — (칸, 음, 길이)
HOOK = [(0, 76, 3), (3, 74, 1), (4, 76, 4), (8, 79, 4), (12, 76, 4),
        (16, 78, 3), (19, 76, 1), (20, 74, 4), (24, 69, 4), (28, 74, 4),
        (32, 71, 3), (35, 74, 1), (36, 78, 4), (40, 76, 2), (42, 74, 2), (44, 71, 4),
        (48, 76, 6), (54, 79, 2), (56, 83, 6), (62, 81, 1), (63, 79, 1)]
INTRO_RIFF = [40, 40, 43, 40, 45, 40, 47, 45, 40, 40, 43, 40, 50, 48, 47, 43]   # 16분 단선율 리프
if LS:
    HOOK = [(0, 76, 2), (2, 77, 2), (4, 76, 4), (8, 82, 4), (12, 81, 2), (14, 79, 2),
            (16, 77, 6), (22, 76, 2), (24, 74, 4), (28, 77, 4),
            (32, 76, 2), (34, 77, 2), (36, 79, 4), (40, 82, 4), (44, 83, 4),
            (48, 84, 6), (54, 82, 2), (56, 81, 4), (60, 77, 2), (62, 76, 2)]
    INTRO_RIFF = [40, 40, 41, 40, 40, 46, 45, 40, 40, 40, 41, 40, 43, 41, 40, 41]

for b in range(BARS):
    s, i = SEC[b], IDX[b]; c = chord_of(b); last = i == dict(FORM)[s] - 1
    # ---- 드럼 ----
    if s == 'intro':
        if LS and i < 4:   # 심장 박동
            drum(K, b, 0, 0.7); drum(K, b, 3, 0.45); drum(K, b, 8, 0.7); drum(K, b, 11, 0.45)
        if i >= 4:
            for st in (0, 4, 8, 12): drum(K, b, st, 0.9)
            for st in range(0, 16, 2): drum(HC, b, st, 0.5)
        if i == 7:
            for st in range(0, 16, 2 if True else 1): drum(SN, b, st, 0.25 + st / 30)
    elif s == 'verse':
        for st in (0, 6, 8, 11): drum(K, b, st)
        for st in (4, 12): drum(SN, b, st, 0.9, 0.1)
        for st in range(0, 16, 2): drum(HC, b, st, 0.7 if st % 4 == 0 else 0.45, -0.3)
    elif s == 'pre':
        for st in (0, 4, 8, 12): drum(K, b, st)
        for st in (range(0, 16, 4) if i < 4 else range(0, 16, 2) if i < 6 else range(16)): drum(SN, b, st, 0.35 + 0.08 * i + (0.3 if st % 4 == 0 else 0))
        for st in range(0, 16, 2): drum(HC, b, st, 0.5, -0.3)
    elif s in ('chorus', 'final'):
        if LS: [drum(K, b, st, 0.8 if st % 4 else 1.0) for st in (range(16) if s == 'final' else range(0, 16, 2))]   # 투베이스
        else: [drum(K, b, st) for st in (0, 4, 8, 12) + ((14,) if i % 2 else ())]
        for st in (4, 12): drum(SN, b, st, 1.0, 0.1)
        for st in range(16): drum(HC if st % 4 != 2 else HO, b, st, (0.6 if st % 2 == 0 else 0.35) * (1.2 if s == 'final' else 1), -0.3)
        if i % 4 == 0: drum(CR, b, 0, 0.8, 0.4)
    elif s == 'break':
        drum(K, b, 0); drum(SN, b, 8, 0.8, 0.1)
        for st in range(0, 16, 4): drum(HC, b, st, 0.4, -0.3)
    elif s == 'outro' and i == 0:
        drum(K, b, 0, 1.2); drum(CR, b, 0, 1.0, -0.3); drum(CR, b, 0, 0.8, 0.4)
    if last and s not in ('outro',):
        for k, st in enumerate((12, 13, 14, 15)): drum(TOMS[min(2, k)] if s != 'intro' else SN, b, st, 0.7, -0.4 + 0.25 * k)
    if i == 0 and s in ('verse', 'pre', 'break'): drum(CR, b, 0, 0.6, 0.4)
    # ---- 기타 ----
    if s == 'intro':
        for st in range(16): put(GT[0 if st % 2 == 0 else 1], ks(INTRO_RIFF[st] + 12, S16 + 0.05, True) * 0.9, T(b, st), 1.0, -0.5 if st % 2 == 0 else 0.5)
        if i >= 4 and i % 2 == 0: guitar(b, 0, 8, False, 0.6)
    elif s == 'verse':
        for st, a in enumerate('xxx.xxx.xx.xxx.x' if LS else 'x.xx.xx.x.xx.x.x'):
            if a == 'x': guitar(b, st, 1, True, 1.0 if st % 4 == 0 else 0.8)
    elif s == 'pre':
        for st in range(0, 16, 2): guitar(b, st, 2, i < 4, 0.85)
    elif s in ('chorus', 'final'):
        guitar(b, 0, 6, False, 1.0); guitar(b, 6, 2, False, 0.8); guitar(b, 8, 4, False, 0.9); guitar(b, 12, 4, False, 0.95)
    elif s == 'break':
        if i % 2 == 0: guitar(b, 0, 16, False, 0.45)
    elif s == 'outro' and i == 0:
        guitar(b, 0, 40, False, 1.1)
    # ---- 베이스 (8분, 으뜸음 + 옥타브) ----
    if s not in ('intro', 'outro') or (s == 'intro' and i >= 4) or (s == 'outro' and i == 0):
        r = ROOT[c] - 12                                  # E1(41Hz)~D2
        steps = range(0, 16, 2) if s != 'break' else (0, 8)
        for st in steps:
            m = r + (12 if (s in ('chorus', 'final') and st % 4 == 2) else 0)
            dur = 2 * S16 * (4 if s == 'break' else 1) * (8 if s == 'outro' else 1)
            nn = int(dur * SR); tb = np.arange(nn) / SR
            note = pluck_saw(m, dur) * 0.8 + np.sin(2 * np.pi * mf(m) * tb) * np.exp(-tb * 4) * 0.5
            put(BASS, note, T(b, st), 1.0, 0)
            if s == 'outro': break
    # ---- 패드 (프리·후렴·브레이크) ----
    if s in ('pre', 'chorus', 'final', 'break'):
        for m in chord_notes(c): put(PAD, supersaw(m, 16 * S16, 5, 0.18, att=0.25 if s == 'break' else 0.05, rel=0.3), T(b, 0), 0.55, rng.uniform(-0.5, 0.5))
    # ---- 아르페지오 (벌스 후반·프리) ----
    if (s == 'verse' and i >= 8) or s == 'pre':
        cn = chord_notes(c)
        for st in range(16): put(ARP, pluck_saw(cn[st % 3] + 12, S16 * 0.9), T(b, st), 0.5, -0.4 if st % 2 else 0.4)
    # ---- 후렴 멜로디 ----
    if s in ('chorus', 'final') and i % 4 == 0:
        for st, m, ln in HOOK:
            bb = b + st // 16
            put(LEAD, supersaw(m, ln * S16 * 0.95, 5, 0.1, vib=0.004), T(bb, st % 16), 0.9, 0)
            if s == 'final': put(LEAD, supersaw(m + 12, ln * S16 * 0.9, 3, 0.08), T(bb, st % 16), 0.35, 0.2)
    if s == 'break' and i % 4 == 0:
        for st, m, ln in HOOK[:10]: put(LEAD, supersaw(m, ln * S16 * 0.9, 3, 0.08, att=0.03), T(b + st // 16, st % 16), 0.4, -0.2)
    # ---- 효과음: 라이저 (프리 마지막 2마디), 임팩트 (후렴 시작) ----
    if LS and i % 4 == 0 and s in ('intro', 'pre', 'break', 'final'):   # 사이렌
        n = int(16 * S16 * 4 * SR); tt = np.arange(n) / SR; f = 620 + 260 * np.sin(2 * np.pi * tt / 2.2)
        put(FX, np.sin(2 * np.pi * np.cumsum(f) / SR) * np.minimum(1, tt / 1.5) * np.minimum(1, (tt[-1] - tt) / 1.5) * (0.12 if s == 'final' else 0.2), T(b, 0), 1.0, -0.6 if (b // 4) % 2 else 0.6)
    if s == 'pre' and i == 6:
        n = int(8 * S16 * 2 * SR); t = np.arange(n) / (n); nz = rng.uniform(-1, 1, n); br = np.diff(nz, prepend=0)
        put(FX, (nz * (1 - t) * 0.3 + br * t) * t ** 2 * 0.5, T(b, 0), 1.0, 0)
    if i == 0 and s in ('chorus', 'final'):
        n = int(1.5 * SR); tt = np.arange(n) / SR; put(FX, np.tanh(2 * np.sin(2 * np.pi * np.cumsum(70 * np.exp(-tt * 1.5) + 25) / SR) * np.exp(-tt * 2.5)) * 0.8, T(b, 0), 1.0, 0)

# ---------- 믹스 ----------
g = GT[0] + GT[1]
g = np.tanh(g * 3.2) * 0.45                                       # 디스토션
g = eq(g, lambda f: hp(90)(f) * lp(4800, 3)(f) * (1 + 0.6 * np.exp(-((f - 1800) / 700) ** 2)))   # 캐비닛 EQ
intro_end = I(T(8)); fade = np.linspace(0, 1, I(T(8)) - I(T(4)))
g_dark = eq(g, lp(700, 2)); mixw = np.ones(N); mixw[:I(T(4))] = 0; mixw[I(T(4)):intro_end] = fade
g = g_dark * (1 - mixw)[:, None] + g * mixw[:, None]               # 인트로: 먹먹하다가 열림
BASS = eq(np.tanh(BASS * 1.5), lp(900, 2))
PAD = eq(PAD, lp(3500, 2)); LEAD = eq(LEAD, lp(6500, 2)); ARP = eq(ARP, lp(3000, 2))
# 사이드체인 (킥에 맞춰 패드·베이스·아르페지오가 숨쉼)
sc = np.ones(N); tt = np.arange(int(0.18 * SR)) / SR; dip = 1 - 0.55 * np.exp(-tt / 0.06)
for k in kicks:
    i = I(k); n = min(len(dip), N - i)
    if n > 0: sc[i:i + n] = np.minimum(sc[i:i + n], dip[:n])
for st_ in (PAD, BASS, ARP): st_ *= sc[:, None]
# 딜레이 (점8분) — 리드·아르페지오
d = I(BEAT * 0.75)
for src, fb in ((LEAD, 0.35), (ARP, 0.3)):
    echo = np.zeros_like(src); a = src.copy()
    for k in range(1, 4):
        a = np.roll(a, d, axis=0); a[:d] = 0; a = a[:, ::-1] * fb; echo += a
    src += eq(echo, lp(3000, 1))
# 리버브 (지수 감쇠 노이즈 IR, FFT 컨볼루션)
L = int(1.6 * SR); irt = np.arange(L) / SR; ir = np.stack([rng.standard_normal(L), rng.standard_normal(L)], 1) * np.exp(-irt * 3.2)[:, None]; ir[:int(0.015 * SR)] = 0; ir /= np.sqrt((ir ** 2).sum(0))
send = DR * 0.12 + LEAD * 0.35 + PAD * 0.4 + g * 0.08
M = 1 << int(np.ceil(np.log2(N + L))); wet = np.zeros((N, 2))
for c in range(2): wet[:, c] = np.fft.irfft(np.fft.rfft(send[:, c], M) * np.fft.rfft(ir[:, c], M), M)[:N]
mix = DR * 0.85 + g * 0.7 + BASS * 0.55 + PAD * 0.18 + LEAD * 0.3 + ARP * 0.12 + FX * 0.5 + wet * 0.35
mix = eq(mix, hp(30, 2))
mix = np.tanh(mix * 1.3) / np.tanh(1.3)
mix *= 0.95 / np.max(np.abs(mix))

# ---------- 저장 ----------
here = os.path.dirname(os.path.abspath(__file__))
pcm = np.clip(mix * 32767, -32768, 32767).astype(np.int16)
FN = 'last-stand' if LS else 'zombie-rush'
with wave.open(os.path.join(here, FN + '.wav'), 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
# IMA ADPCM (4비트) 압축 → 게임 내장용
STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767]
IDXT = [-1, -1, -1, -1, 2, 4, 6, 8]
def adpcm(x):
    pred, idx = 0, 0; out = bytearray((len(x) + 1) // 2)
    for n, s in enumerate(x.tolist()):
        step = STEP[idx]; diff = s - pred; code = 0
        if diff < 0: code = 8; diff = -diff
        vp = step >> 3
        if diff >= step: code |= 4; diff -= step; vp += step
        if diff >= step >> 1: code |= 2; diff -= step >> 1; vp += step >> 1
        if diff >= step >> 2: code |= 1; vp += step >> 2
        pred = pred - vp if code & 8 else pred + vp
        pred = -32768 if pred < -32768 else 32767 if pred > 32767 else pred
        idx += IDXT[code & 7]; idx = 0 if idx < 0 else 88 if idx > 88 else idx
        if n & 1: out[n >> 1] |= code << 4
        else: out[n >> 1] = code
    return bytes(out)
chans = [base64.b64encode(adpcm(pcm[:, c])).decode() for c in range(2)]
meta = { 'name':'Last Stand' if LS else 'Zombie Rush', 'bpm':BPM, 'off':OFF, 'sr':SR, 'len':int(len(pcm)), 'bars':BARS, 'style':'메탈 (176 BPM, E 프리지안)' if LS else '록 · EDM (168 BPM, E 단조)' }
with open(os.path.join(here, FN + '.track.js'), 'w', encoding='utf-8') as f:
    f.write('window.TRACK_' + ('LS' if LS else 'ZR') + ' = ' + json.dumps(dict(meta, data=chans)) + ';')
print('bars', BARS, 'sec', round(len(pcm) / SR, 1), 'peak', round(float(np.max(np.abs(mix))), 3), 'kicks', len(kicks),
      'wav MB', round(os.path.getsize(os.path.join(here, FN + '.wav')) / 1e6, 1), 'js MB', round(os.path.getsize(os.path.join(here, FN + '.track.js')) / 1e6, 1))
