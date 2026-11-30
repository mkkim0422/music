"""MUSIC S 판정음 생성기 (오디션식: 발사 순간 '착!' 타격 + '칭~' 반짝 꼬리, 퍼펙트 연속 시 벨 음 상승)
판정마다 3가지 버전(A·B·C)을 만들어 게임에서 골라 들을 수 있게 함.
- 타격층(hit): 음높이 고정 / 벨층(bell): 게임에서 연속 퍼펙트마다 반음씩 올려 재생
출력: sfx/*.wav, judge-sfx.js (게임 내장용 base64 WAV), judge-preview.wav (전체 미리듣기)
"""
import numpy as np, wave, io, base64, json, os
SR = 44100; rng = np.random.default_rng(7)
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, 'sfx'); os.makedirs(OUT, exist_ok=True)
tt = lambda d: np.arange(int(d * SR)) / SR
def fil(x, lo=None, hi=None, order=2):   # FFT 대역 필터
    n = len(x); F = np.fft.rfft(x, 2 * n); f = np.fft.rfftfreq(2 * n, 1 / SR); g = np.ones_like(f)
    if lo: g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1)) ** (2 * order))
    if hi: g *= 1 / np.sqrt(1 + (f / hi) ** (2 * order))
    return np.fft.irfft(F * g)[:n]
def pad(x, n): return np.pad(x, (0, max(0, n - len(x))))[:n]
def at(buf, x, t0, g=1.0):
    i = int(t0 * SR); n = min(len(x), len(buf) - i)
    if n > 0: buf[i:i + n] += x[:n] * g
def st(x, pan=0.0, haas=0.0):   # 모노 → 스테레오 (pan -1..1, haas 초)
    l = x * np.sqrt(0.5 * (1 - pan)); r = x * np.sqrt(0.5 * (1 + pan)); d = int(haas * SR)
    if d: r = np.concatenate([np.zeros(d), r])[:len(x)]
    return np.stack([l, r], 1)

# ---------- 재료 ----------
def sub(f0=160, f1=45, d=0.25, k=14): t = tt(d); f = f1 + (f0 - f1) * np.exp(-t * 30); return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * k)
def crack(d=0.18, lo=1800, hi=9000, k=32, tone=230):
    t = tt(d); n = fil(rng.uniform(-1, 1, len(t)), lo, hi) * np.exp(-t * k); return n * 1.6 + np.sin(2 * np.pi * tone * t) * np.exp(-t * 40) * 0.5
def clap(d=0.25, n=3, gap=0.009, lo=900, hi=6000):
    t = tt(d); out = np.zeros(len(t))
    for k in range(n): x = fil(rng.uniform(-1, 1, len(t)), lo, hi) * np.exp(-np.maximum(0, t - k * gap) * 90) * (t >= k * gap); out += x
    out += fil(rng.uniform(-1, 1, len(t)), lo, hi) * np.exp(-np.maximum(0, t - n * gap) * 18) * (t >= n * gap) * 0.5
    return out * 1.3
def tick(d=0.05, f=4200): t = tt(d); return fil(rng.uniform(-1, 1, len(t)), f, None) * np.exp(-t * 160) * 1.5
def swish(d=0.28, lo=5000): t = tt(d); e = np.minimum(1, t / 0.03) * np.exp(-np.maximum(0, t - 0.03) * 14); return fil(rng.uniform(-1, 1, len(t)), lo, 14000) * e * 0.8
def fmbell(f, d=1.0, ratio=3.5, idx=2.2, k=4.0, ik=9):   # 금속성 '칭'
    t = tt(d); I = idx * np.exp(-t * ik); return np.sin(2 * np.pi * f * t + I * np.sin(2 * np.pi * f * ratio * t)) * np.exp(-t * k) * np.minimum(1, t / 0.002)
def glass(f, d=0.8, k=5): t = tt(d); return (np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * f * 2.01 * t) + 0.15 * np.sin(2 * np.pi * f * 3.98 * t)) * np.exp(-t * k) * np.minimum(1, t / 0.001)
def ping(f, d=0.12): t = tt(d); return (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * f * 3 * t)) * np.exp(-t * 38)
def wood(f=950, d=0.12): t = tt(d); return (np.sin(2 * np.pi * f * t) + 0.5 * np.sin(2 * np.pi * f * 2.4 * t) * np.exp(-t * 30)) * np.exp(-t * 45)
mf = lambda m: 440 * 2 ** ((m - 69) / 12)

def reverb(x, sec=1.2, wet=0.25, damp=5000):
    L = int(sec * SR); t = np.arange(L) / SR
    ir = np.stack([fil(rng.standard_normal(L), 200, damp), fil(rng.standard_normal(L), 200, damp)], 1) * np.exp(-t * 6.9 / sec)[:, None]
    ir[:int(0.012 * SR)] = 0; ir /= np.sqrt((ir ** 2).sum(0))
    n = len(x) + L; M = 1 << int(np.ceil(np.log2(n))); y = np.zeros((n, 2))
    for c in range(2): y[:, c] = np.fft.irfft(np.fft.rfft(x[:, c], M) * np.fft.rfft(ir[:, c], M), M)[:n]
    return np.vstack([x, np.zeros((L, 2))]) * (1 - wet * 0.3) + y * wet
def master(x, drive=1.6, peak=0.92, tail_db=-60):
    x = np.tanh(x * drive) / np.tanh(drive); x *= peak / (np.abs(x).max() + 1e-9)
    e = np.abs(x).max(1); thr = 10 ** (tail_db / 20); last = np.nonzero(e > thr)[0]; x = x[:last[-1] + 1 if len(last) else len(x)]
    f = min(len(x), int(0.03 * SR)); x[-f:] *= np.linspace(1, 0, f)[:, None]; return x

# ---------- 버전 설계 ----------
def hit(kind, v):
    n = int(0.6 * SR); b = np.zeros((n, 2))
    if kind == 'P':
        if v == 'A':   # 착! — 단단한 스네어 크랙 + 겹박수 + 바닥 울림
            at(b, st(sub(170, 48, 0.3)), 0, 0.9); at(b, st(crack(0.2, 1700, 10000, 30), 0, 0.006), 0, 0.8); at(b, st(clap(0.22), 0.15, 0.01), 0.002, 0.7); at(b, st(tick()), 0, 0.6); at(b, st(swish(0.3), -0.3, 0.012), 0.01, 0.35)
        elif v == 'B':  # 짝! — 박수 중심, 밝고 넓게
            at(b, st(sub(140, 50, 0.22, 18)), 0, 0.6); at(b, st(clap(0.3, 4, 0.008, 1200, 8000), -0.2, 0.012), 0, 1.0); at(b, st(clap(0.3, 3, 0.011, 1500, 9000), 0.25), 0.003, 0.7); at(b, st(tick(0.04, 6000)), 0, 0.7)
        else:           # 쾅착 — 묵직한 펀치 + 금속 크랙
            at(b, st(sub(200, 40, 0.4, 9)), 0, 1.0); at(b, st(crack(0.25, 1200, 7000, 22, 180), 0, 0.008), 0, 0.9); at(b, st(clap(0.2, 2), 0.1, 0.01), 0.004, 0.5); at(b, st(swish(0.35, 3500), 0.3, 0.015), 0.015, 0.4)
        return reverb(b, 0.9, 0.18)
    if kind == 'R':
        if v == 'A': at(b, st(sub(150, 50, 0.22, 18)), 0, 0.65); at(b, st(crack(0.15, 1800, 9000, 38), 0, 0.006), 0, 0.65); at(b, st(clap(0.18), 0.1, 0.01), 0.002, 0.55)
        elif v == 'B': at(b, st(clap(0.24, 3, 0.009, 1200, 7500), -0.15, 0.011), 0, 0.85); at(b, st(sub(130, 52, 0.18, 20)), 0, 0.45); at(b, st(tick(0.04, 5500)), 0, 0.5)
        else: at(b, st(sub(180, 45, 0.3, 12)), 0, 0.8); at(b, st(crack(0.18, 1300, 7000, 28, 190), 0, 0.008), 0, 0.7)
        return reverb(b, 0.7, 0.14)
    if kind == 'G':
        if v == 'A': at(b, st(wood(950)), 0, 0.7); at(b, st(clap(0.12, 2, 0.01, 1000, 5000), 0.1, 0.008), 0, 0.35)
        elif v == 'B': at(b, st(clap(0.14, 2, 0.01, 900, 4500), 0, 0.01), 0, 0.55); at(b, st(tick(0.03, 3000)), 0, 0.4)
        else: at(b, st(wood(700, 0.1)), 0, 0.6); at(b, st(sub(120, 60, 0.12, 30)), 0, 0.4)
        return reverb(b, 0.4, 0.08)
    # MISS — 뭉개진 '뚝' + 김빠지는 하강음
    t = tt(0.4)
    if v == 'A':
        dn = sum(np.sign(np.sin(2 * np.pi * np.cumsum(f0 * (1 - 0.65 * np.minimum(1, t / 0.3))) / SR)) for f0 in (240, 252)) * np.exp(-t * 7)
        at(b, st(fil(dn, None, 900)), 0, 0.35); at(b, st(sub(110, 40, 0.25, 15)), 0, 0.8); at(b, st(fil(rng.uniform(-1, 1, len(t)), 80, 600) * np.exp(-t * 20)), 0, 0.4)
    elif v == 'B':
        bz = np.sign(np.sin(2 * np.pi * 110 * t)) * np.exp(-t * 9); at(b, st(fil(bz, None, 1200)), 0, 0.35); at(b, st(fil(bz, None, 1200), 0.2), 0.12, 0.3); at(b, st(sub(90, 40, 0.2, 18)), 0, 0.6)
    else:
        at(b, st(wood(300, 0.2)), 0, 0.7); at(b, st(fil(rng.uniform(-1, 1, len(t)), 100, 900) * np.exp(-t * 14)), 0, 0.5); at(b, st(sub(80, 35, 0.3, 10)), 0, 0.6)
    return reverb(b, 0.35, 0.06)

def bell(kind, v):   # 반짝 꼬리 (게임에서 연속 퍼펙트면 반음씩 올림)
    n = int(1.4 * SR); b = np.zeros((n, 2))
    if kind == 'P':
        chord = {'A': [84, 91, 96, 100], 'B': [88, 95, 100, 103], 'C': [79, 86, 91, 98]}[v]   # A: C6 G6 C7 E7 / B: 더 높고 유리 / C: 낮고 굵은 금속
        for j, m in enumerate(chord):
            src = fmbell(mf(m), 1.2, 3.5 if v != 'B' else 2.0, 2.4 if v == 'C' else 1.6, 3.2 if v != 'C' else 2.6) if v != 'B' else glass(mf(m), 1.1, 4.0)
            at(b, st(src, (-0.5, 0.5, -0.25, 0.25)[j], 0.004 * j), 0.004 * j, 0.32)
        arp = [96, 100, 103, 108, 112, 115] if v != 'C' else [91, 96, 98, 103, 108]
        for j, m in enumerate(arp): at(b, st(ping(mf(m)), -0.8 + 1.6 * j / max(1, len(arp) - 1)), 0.05 + j * 0.035, 0.22 - j * 0.02)   # 반짝반짝 (왼→오)
        return reverb(b, 1.6, 0.35, 9000)
    if kind == 'R':
        chord = {'A': [79, 86, 91], 'B': [83, 90, 95], 'C': [74, 81, 86]}[v]
        for j, m in enumerate(chord): at(b, st(fmbell(mf(m), 0.6, 3.5, 1.2, 6) if v != 'B' else glass(mf(m), 0.5, 7), (-0.4, 0.4, 0)[j]), 0.003 * j, 0.28)
        return reverb(b, 1.0, 0.25, 7000)
    return np.zeros((int(0.05 * SR), 2))

def wav_bytes(x):
    pcm = np.clip(x * 32767, -32768, 32767).astype(np.int16); bio = io.BytesIO()
    with wave.open(bio, 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    return bio.getvalue()
LEVEL = {'P': 0.95, 'R': 0.8, 'G': 0.6, 'X': 0.7}
data = {}; preview = []
for v in 'ABC':
    for k in 'PRGX':
        h = master(hit(k, v), 1.8 if k == 'P' else 1.5, LEVEL[k])
        bl = master(bell(k, v), 1.2, LEVEL[k] * 0.75) if k in 'PR' else None
        for nm, x in (('hit', h), ('bell', bl)):
            if x is None: continue
            by = wav_bytes(x); open(os.path.join(OUT, f'{k}{v}_{nm}.wav'), 'wb').write(by); data[f'{k}{v}_{nm}'] = base64.b64encode(by).decode()
        # 미리듣기: 퍼펙트는 연속 3번(벨 반음씩 상승) 흉내
        reps = [0, 1, 2] if k == 'P' else [0]
        for r in reps:
            L = max(len(h), len(bl) if bl is not None else 0); seg = np.zeros((L + int(0.1 * SR), 2)); seg[:len(h)] += h
            if bl is not None:
                rate = 2 ** (r / 12); idx = np.arange(0, len(bl) - 1, rate); bs = np.stack([np.interp(idx, np.arange(len(bl)), bl[:, c]) for c in range(2)], 1); seg[:len(bs)] += bs
            preview.append(seg[:int(0.55 * SR)] if k == 'P' and r < 2 else seg[:int(0.9 * SR)])
    preview.append(np.zeros((int(0.8 * SR), 2)))
pv = np.vstack(preview); pv *= 0.95 / np.abs(pv).max()
open(os.path.join(HERE, 'judge-preview.wav'), 'wb').write(wav_bytes(pv))
with open(os.path.join(HERE, 'judge-sfx.js'), 'w', encoding='utf-8') as f: f.write('window.JUDGE_SFX = ' + json.dumps(data) + ';')
print('files', len(data), 'js KB', os.path.getsize(os.path.join(HERE, 'judge-sfx.js')) // 1024, 'preview sec', round(len(pv) / SR, 1))
