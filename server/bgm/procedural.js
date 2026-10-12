// 内蔵BGMジェネレーター：乱数シードと音楽理論ルールで作曲し、ループ可能なWAVを合成する。
// 機械学習モデルは使用しない（外部サービス不要・生成物はこのアプリの利用者が自由に利用可能）。

const SR = 22050;

export const GENRES = {
  piano: 'ピアノ',
  ambient: 'アンビエント',
  orchestral: 'ストリングス',
  lofi: 'ローファイ',
  chiptune: 'チップチューン',
  pop: 'ポップ',
  battle: 'バトル',
};
export const MOODS = {
  calm: '穏やか',
  happy: '明るい',
  sad: '悲しい',
  tense: '緊迫',
  mysterious: '神秘的',
  romantic: 'ロマンチック',
  epic: '壮大',
};

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
};
const MOOD_DEF = {
  calm: { scale: 'major', prog: [[0, 2], [5, 2], [3, 2], [4, 2]], root: 60 },
  happy: { scale: 'major', prog: [[0, 1], [4, 1], [5, 1], [3, 1]], root: 62 },
  sad: { scale: 'minor', prog: [[0, 2], [5, 1], [2, 1], [6, 2]], root: 57 },
  tense: { scale: 'harmonic', prog: [[0, 1], [1, 1], [4, 1], [0, 1]], root: 55 },
  mysterious: { scale: 'dorian', prog: [[0, 2], [6, 2], [5, 2], [6, 2]], root: 58 },
  romantic: { scale: 'major', prog: [[3, 3], [4, 3], [2, 3], [5, 3]], root: 60 },
  epic: { scale: 'minor', prog: [[0, 1], [5, 1], [2, 1], [6, 1]], root: 52 },
};

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function chordNotes(scale, root, degree, ext) {
  const s = SCALES[scale];
  const at = (i) => root + s[i % 7] + 12 * Math.floor(i / 7);
  const notes = [at(degree), at(degree + 2), at(degree + 4)];
  if (ext >= 2) notes.push(at(degree + 6));
  return notes;
}

// ---- 音源 ----
function addTone(buf, start, dur, freq, vol, type, total) {
  const n0 = Math.floor(start * SR);
  const len = Math.floor(dur * SR);
  const relLen = Math.floor(SR * (type === 'pad' ? 0.6 : 0.25));
  for (let i = 0; i < len + relLen; i++) {
    const t = i / SR;
    let env;
    if (type === 'piano' || type === 'pluck') env = Math.exp(-t * (type === 'pluck' ? 6 : 2.2)) * Math.min(1, t * 400);
    else if (type === 'pad') env = Math.min(1, t / 0.5) * (i > len ? Math.max(0, 1 - (i - len) / relLen) : 1);
    else env = Math.min(1, t * 200) * (i > len ? Math.max(0, 1 - (i - len) / relLen) : 1) * (type === 'square' ? Math.exp(-t * 1.5) * 0.7 + 0.3 : 1);
    if (env < 0.0005 && i > len) break;
    const ph = 2 * Math.PI * freq * t;
    let v;
    switch (type) {
      case 'piano': v = Math.sin(ph) + 0.35 * Math.sin(2 * ph) * Math.exp(-t * 3) + 0.15 * Math.sin(3 * ph) * Math.exp(-t * 5); break;
      case 'pad': v = Math.sin(ph) * 0.6 + Math.sin(ph * 1.003) * 0.4 + 0.2 * Math.sin(2 * ph * 0.998); break;
      case 'strings': v = Math.sin(ph + 0.4 * Math.sin(2 * Math.PI * 5 * t)) + 0.3 * Math.sin(2 * ph) + 0.15 * Math.sin(3 * ph); break;
      case 'square': v = (Math.sin(ph) >= 0 ? 0.6 : -0.6); break;
      case 'bass': v = Math.sin(ph) + 0.25 * Math.sin(2 * ph); break;
      case 'pluck': v = Math.sin(ph) + 0.5 * Math.sin(2 * ph) * Math.exp(-t * 8); break;
      default: v = Math.sin(ph);
    }
    const idx = (n0 + i) % total; // 末尾からはみ出した余韻は先頭に回り込ませてループを滑らかにする
    buf[idx] += v * env * vol;
  }
}

function addKick(buf, start, vol, total) {
  const n0 = Math.floor(start * SR);
  for (let i = 0; i < SR * 0.3; i++) {
    const t = i / SR;
    const f = 50 + 90 * Math.exp(-t * 25);
    buf[(n0 + i) % total] += Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 9) * vol;
  }
}
function addNoise(buf, start, dur, vol, decay, total, r) {
  const n0 = Math.floor(start * SR);
  let prev = 0;
  for (let i = 0; i < SR * dur; i++) {
    const t = i / SR;
    const w = r() * 2 - 1;
    const hp = w - prev; // 簡易ハイパス
    prev = w;
    buf[(n0 + i) % total] += hp * Math.exp(-t * decay) * vol;
  }
}

const GENRE_DEF = {
  piano: { chord: 'piano', melody: 'piano', bass: 'bass', drums: false, arp: true },
  ambient: { chord: 'pad', melody: 'pluck', bass: null, drums: false, arp: false, sparse: true },
  orchestral: { chord: 'strings', melody: 'strings', bass: 'bass', drums: false, arp: false },
  lofi: { chord: 'piano', melody: 'pluck', bass: 'bass', drums: 'lofi', arp: false },
  chiptune: { chord: 'square', melody: 'square', bass: 'square', drums: 'chip', arp: true },
  pop: { chord: 'pad', melody: 'piano', bass: 'bass', drums: 'pop', arp: false },
  battle: { chord: 'strings', melody: 'square', bass: 'bass', drums: 'battle', arp: true },
};

export function compose({ genre = 'piano', mood = 'calm', tempo = 90, duration = 30, seed = Date.now() } = {}) {
  const g = GENRE_DEF[genre] || GENRE_DEF.piano;
  const m = MOOD_DEF[mood] || MOOD_DEF.calm;
  const r = rng(seed);
  const bpm = Math.max(50, Math.min(180, Number(tempo) || 90));
  const beat = 60 / bpm;
  const bar = beat * 4;
  const cycleBars = m.prog.length;
  // ループの継ぎ目が自然になるよう、コード進行の周期の整数倍に長さを揃える
  const cycles = Math.max(1, Math.round(Math.max(8, Math.min(180, duration)) / (bar * cycleBars)));
  const bars = cycles * cycleBars;
  const total = Math.floor(bars * bar * SR);
  const buf = new Float32Array(total);
  const root = m.root + (genre === 'chiptune' ? 12 : 0);

  // メロディは2小節フレーズを作り、周期ごとに変化をつけて繰り返す
  const s = SCALES[m.scale];
  const phrase = [];
  let deg = 7 + Math.floor(r() * 3);
  const notesPerBar = genre === 'ambient' ? 2 : bpm > 130 ? 8 : 4;
  for (let i = 0; i < notesPerBar * cycleBars; i++) {
    deg += Math.floor(r() * 5) - 2;
    deg = Math.max(5, Math.min(13, deg));
    phrase.push(r() < (g.sparse ? 0.45 : 0.15) ? null : deg);
  }

  for (let b = 0; b < bars; b++) {
    const [degree, ext] = m.prog[b % cycleBars];
    const t0 = b * bar;
    const chord = chordNotes(m.scale, root - 12, degree, ext);
    const cycle = Math.floor(b / cycleBars);
    // 和音
    if (g.arp) {
      const pattern = [0, 1, 2, 1, 0, 1, 2, chord.length - 1];
      const step = bpm > 120 ? beat / 4 : beat / 2;
      const count = Math.round(bar / step);
      for (let i = 0; i < count; i++) addTone(buf, t0 + i * step, step * 0.9, hz(chord[pattern[i % 8]] + 12), 0.09, g.chord, total);
    } else {
      for (const n of chord) addTone(buf, t0, bar * 0.98, hz(n), g.chord === 'pad' ? 0.08 : 0.07, g.chord, total);
    }
    // ベース
    if (g.bass) {
      const bn = chord[0] - 12;
      if (g.drums === 'battle' || g.drums === 'chip') for (let i = 0; i < 8; i++) addTone(buf, t0 + i * beat / 2, beat / 2 * 0.8, hz(bn + (i % 2 ? 12 : 0)), 0.13, g.bass, total);
      else for (let i = 0; i < 2; i++) addTone(buf, t0 + i * beat * 2, beat * 1.9, hz(bn), 0.16, g.bass, total);
    }
    // メロディ（最初の周期は控えめに入る）
    if (cycle > 0 || cycles === 1 || genre === 'ambient') {
      const step = bar / notesPerBar;
      for (let i = 0; i < notesPerBar; i++) {
        let d = phrase[(b % cycleBars) * notesPerBar + i];
        if (d === null) continue;
        if (cycle % 2 === 1 && i % 4 === 3) d += r() < 0.5 ? 1 : -1;
        const midi = root + s[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7) - 12;
        addTone(buf, t0 + i * step, step * (g.sparse ? 1.8 : 0.95), hz(midi), 0.12, g.melody, total);
      }
    }
    // ドラム
    if (g.drums) {
      for (let i = 0; i < 4; i++) {
        const t = t0 + i * beat;
        if (g.drums === 'battle' || g.drums === 'pop' || i % 2 === 0) addKick(buf, t, g.drums === 'lofi' ? 0.35 : 0.5, total);
        if (i % 2 === 1) addNoise(buf, t, 0.18, g.drums === 'lofi' ? 0.12 : 0.2, 18, total, r);
        addNoise(buf, t + beat / 2, 0.05, 0.06, 60, total, r);
        addNoise(buf, t, 0.05, 0.05, 60, total, r);
      }
    }
  }

  // ローファイ風のゆらぎと全体の正規化
  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(buf[i]));
  const gain = peak > 0 ? 0.85 / peak : 1;
  const pcm = Buffer.alloc(44 + total * 2);
  pcm.write('RIFF', 0, 'latin1');
  pcm.writeUInt32LE(36 + total * 2, 4);
  pcm.write('WAVE', 8, 'latin1');
  pcm.write('fmt ', 12, 'latin1');
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(SR, 24);
  pcm.writeUInt32LE(SR * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36, 'latin1');
  pcm.writeUInt32LE(total * 2, 40);
  for (let i = 0; i < total; i++) {
    let v = buf[i] * gain;
    if (genre === 'lofi') v = Math.round(v * 64) / 64;
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  return { buffer: pcm, mime: 'audio/wav', ext: 'wav', seconds: total / SR, bpm, bars };
}

/** 文章からおおよその雰囲気を推定（シナリオからBGM設定を提案するため） */
export function suggestFromText(text = '') {
  const t = String(text);
  const score = (words) => words.reduce((n, w) => n + (t.split(w).length - 1), 0);
  const moods = {
    sad: score(['悲', '涙', '泣', '別れ', '寂', '失', '死', '雨']),
    tense: score(['敵', '戦', '危', '逃げ', '叫', '怖', '血', '急', '追']),
    happy: score(['笑', '楽', '嬉', '元気', '祭', 'ありがとう', '！']),
    romantic: score(['好き', '恋', '愛', '手を', '頬', 'ドキ', '告白']),
    mysterious: score(['謎', '影', '不思議', '秘密', '古', '魔', '夢']),
    epic: score(['決戦', '世界', '運命', '王', '伝説', '剣']),
    calm: score(['静', '穏', '朝', '風', '空', '海', '夜', '…']),
  };
  const mood = Object.entries(moods).sort((a, b) => b[1] - a[1])[0];
  const m = mood[1] > 0 ? mood[0] : 'calm';
  const genre = { sad: 'piano', tense: 'battle', happy: 'pop', romantic: 'piano', mysterious: 'ambient', epic: 'orchestral', calm: 'ambient' }[m];
  const tempo = { sad: 70, tense: 150, happy: 120, romantic: 80, mysterious: 75, epic: 110, calm: 72 }[m];
  return { mood: m, genre, tempo };
}
