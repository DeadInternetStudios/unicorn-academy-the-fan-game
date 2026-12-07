import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_CLIPS } from '../../src/learning/course-clips';
import type { Clip } from '../../src/learning/lines';
import { isPiece, PIECE_LUFS, paceOf, SPEECH, SpeechAssets, type SpeechClip } from '../../src/shared/audio';
import { dcBlock, peakOf, readWav, wavBytes } from '../audio/dsp';
import { type Limited, limit } from '../audio/limiter';
import { momentaryLoudness } from '../audio/loudness';
import { decodeMono, ffmpeg, meter } from './lib/ffmpeg';
import { shortHash } from './lib/hash';

/**
 * Packs the voice. Every clip in `src/learning/lines.ts` has a lossless master in
 * `assets/source/voice`, made by `tools/voice/generate_drama.py`. A clip a kind in `PACE`
 * (`src/shared/audio.ts`) names is slowed first, and that table is empty for the voice of these
 * masters, which already speaks at the pace a child learning to read wants. Then each clip is set to
 * the same loudness, encoded as MP3 and measured again on the encoded file, and the manifest's speech
 * section says where each one ended up. The game speaks only from these files.
 */

const VOICE_MASTERS = 'assets/source/voice';
/**
 * The highest sample after the level is set, before encoding. Encoding can add a little, and the
 * encoded file is held to `SPEECH.truePeak`.
 */
const SAMPLE_PEAK_LIMIT = -1.5;
/**
 * The most the limiter may take off a peak, in dB. A clip with one tall syllable would otherwise be
 * left quiet by it, and a limiter that is asked for more than this changes how the voice sounds. A
 * clip that needs more is left under the target, and the check on the manifest says so.
 */
export const MAX_HELD = 6;
/** How many times the gain is halved in on when the limiter is holding a peak. */
const STEPS = 20;
/**
 * VBR quality for the MP3 encoder, where 0 is the biggest file. 5 makes a clip three quarters the
 * size of 2, which keeps the voice where it was in bytes. Speech at 24 kHz keeps every band within
 * 0.6 dB of its master at 5 (measured on four clips), and what is lost is the fine detail that a
 * phone's speaker does not play.
 */
const QUALITY = 5;
/**
 * The quality of the clips in `FINER`, which is finer than every other clip gets.
 */
const FINE_QUALITY = 2;
/**
 * The quality of the clips in `FINEST`, which is finer again. Four clips need it: at `FINE_QUALITY`
 * the encoder still writes `word.comb` back as "Home" and `word.think` as "Thank you", and it
 * leaves `sound.sh` and `word.tomato` unreadable, where at 0 all four are understood.
 */
const FINEST_QUALITY = 0;
/**
 * Clips that the encoder at `QUALITY` spoils. The listeners understood each master and then wrote
 * something else for its file: `pull` for `hole`, `ribby` for `rib`, a `j` after the `d` of
 * `sound.d` and a sound in front of the `h` of `cheer.hooray`. A clip a fifth to a third of a
 * second long has little to spare, and the encoder smears its first and last sound. These are
 * encoded at `FINE_QUALITY`, which costs about a kilobyte each. `tools/voice/verify.py` is how a
 * clip gets on this list. Three more are here for the level, not the sounds: the encoder leaves
 * the file of `word.chest`, `word.sheep` and `sound.sh` louder than the packer set it, by more
 * than the check on the shipped files allows, and at `FINE_QUALITY` it does not.
 *
 * The list was found on the Qwen3 voice and then checked against the storyteller's masters: the
 * shipped pack was heard with `tools/voice/verify.py`, and each clip that was not understood was
 * encoded again with the packer's own path at quality 2 and 0 and heard again. Only a clip whose
 * master the listener understands and whose file it does not is here. Sixteen left this list
 * because the storyteller's take is understood at `QUALITY` (`word.comb` is the exception, below),
 * and twenty-two joined it because it is not. Thirteen clips the encoder spoils at every quality
 * are not here at all: `shout.gull`, `sound.uu`, `word.bee`, `word.bump`, `word.cape`,
 * `word.dim`, `word.he`, `word.ice`, `word.low`, `word.pearl`, `word.ship`, `word.tall`
 * and `word.violet` are understood from their masters and not from any encode of them, so a finer
 * file would be bigger and no better. They are the ones to listen to by ear.
 */
const FINER: ReadonlySet<string> = new Set([
  'shout.birch',
  'shout.book',
  'shout.hoof',
  'shout.moss',
  'shout.petal',
  'shout.sleigh',
  'shout.tag',
  'word.ball',
  'word.bauble',
  'word.bedroom',
  'word.boat',
  'word.boil',
  'word.chest',
  'word.clock',
  'word.dome',
  'word.far',
  'word.fill',
  'word.full',
  'word.hide',
  'word.hole',
  'word.jig',
  'word.make',
  'word.mice',
  'word.noon',
  'word.petal',
  'word.put',
  'word.rib',
  'word.sang',
  'word.sheep',
  'word.six',
  'word.south',
  'word.surf',
  'word.tower',
  'word.were',
  'word.will',
  'sound.ch',
  'sound.d',
  'sound.er',
  'sound.h',
  'sound.ing',
  'sound.p',
  'sound.uu',
  'sound.ng',
  'sound.s',
  'sound.t',
  'sound.v',
  'cheer.hooray',
]);
/**
 * Clips that even `FINE_QUALITY` spoils, which are encoded at `FINEST_QUALITY`. They are the four the
 * storyteller's pack left unreadable at 2: `word.comb` came back "Home", `word.think` "Thank you",
 * `sound.sh` nothing and `word.tomato` "TOMORROW", and all four are understood at 0.
 */
const FINEST: ReadonlySet<string> = new Set(['sound.sh', 'word.comb', 'word.think', 'word.tomato']);
/**
 * Clips that the limiter spoils when it holds a peak by the usual amount, which is how far the
 * level may be turned down at the tallest peak, in dB. A hold of 1.5 dB turns `bug` into `buggy`,
 * because the level comes back up over the burst of the g, a hold of 6 dB puts a thump under
 * `pumpkin` that the check for a rattle hears, and a hold of 2 dB leaves the sound listener nothing
 * to write for the hum of `sound.ng`. Each is held by no more than this and is left that much
 * quieter.
 */
const HOLD_AT_MOST: Readonly<Record<string, number>> = { 'word.bug': 0, 'shout.pumpkin': 1.5, 'sound.ng': 0 };
/** Where the voice's files go under the assets directory. */
const SPEECH_DIR = 'speech';
const SOURCES = [
  'tools/assets/speech.ts',
  'tools/assets/lib/ffmpeg.ts',
  'tools/audio/limiter.ts',
  'tools/audio/loudness.ts',
  'src/learning/lines.ts',
];

const dbOf = (x: number): number => 20 * Math.log10(Math.max(x, 1e-9));
const heard = (x: Float32Array): number => momentaryLoudness({ l: x, r: x }, SPEECH.rate);

interface PackedClip extends SpeechClip {
  /** The gain applied to the master before the limiter, in dB. */
  gainDb: number;
  /** The most the limiter turned a peak down, in dB. It is 0 for a clip that needed no holding. */
  heldDb: number;
}

/**
 * The name of a clip's file: its id, with the dot made a dash so it reads as one word, and the hash
 * of what is in it.
 */
const speechFile = (id: string, bytes: Uint8Array): string =>
  `${SPEECH_DIR}/${id.replace(/\./g, '-')}.${shortHash(bytes)}.mp3`;

/**
 * A master spoken slower by `pace` and no higher, with ffmpeg's `atempo`, which cuts the voice into
 * short pieces and lays them down further apart where they match. A pace of 1 gives the master
 * back. It drops the last piece when it is not whole, so the clip comes out up to a few hundredths
 * of a second short of the master's length times `pace`, and the quiet it ends in is made up to
 * that length. The times of the words of a sentence are the master's times times `pace`, and none
 * of them is then later than the clip.
 */
function slow(master: Float32Array, pace: number, id: string, scratch: string): Float32Array {
  if (pace === 1) return master;
  const from = join(scratch, `${id}.fast.wav`);
  const to = join(scratch, `${id}.slow.wav`);
  writeFileSync(from, wavBytes([master], SPEECH.rate));
  ffmpeg(['-i', from, '-af', `atempo=${(1 / pace).toFixed(6)}`, '-c:a', 'pcm_f32le', to]);
  const slowed = decodeMono(to, SPEECH.rate);
  rmSync(from);
  rmSync(to);
  const length = Math.round(master.length * pace);
  if (slowed.length >= length) return slowed;
  const made = new Float32Array(length);
  made.set(slowed);
  return made;
}

/**
 * Fades the very edges of a clip, so the encoder cannot leave a click where one starts or stops.
 * Six thousandths of a second is too short to hear as a fade, and it takes the last half
 * millisecond, which the check on the shipped files reads, thirty decibels down.
 */
function edgeFade(buf: Float32Array, inSeconds: number, outSeconds: number): void {
  const a = Math.max(1, Math.min(buf.length, Math.round(inSeconds * SPEECH.rate)));
  const b = Math.max(1, Math.min(buf.length, Math.round(outSeconds * SPEECH.rate)));
  for (let i = 0; i < a; i++) buf[i] = buf[i]! * (0.5 - 0.5 * Math.cos((Math.PI * i) / a));
  for (let i = 0; i < b; i++)
    buf[buf.length - 1 - i] = buf[buf.length - 1 - i]! * (0.5 - 0.5 * Math.cos((Math.PI * i) / b));
}

/** What the encoded file sounds like, measured the way a player would hear it. */
function measure(path: string): { lufs: number; seconds: number; samplePeak: number } {
  const pcm = decodeMono(path, SPEECH.rate);
  return { lufs: heard(pcm), seconds: pcm.length / SPEECH.rate, samplePeak: dbOf(peakOf(pcm)) };
}

/**
 * Sets a master to the target loudness with no sample over `ceilingDb`. When the tallest sample
 * would go over, the limiter turns the peaks down, which takes some loudness off with them, so the
 * clip is turned up again until it is back at the target. That is as far as `maxHeld` lets it go,
 * since a peak turned up by some amount is held down by at least that amount.
 */
function level(
  master: Float32Array,
  ceilingDb: number,
  maxHeld: number,
  targetDb: number = SPEECH.lufs,
): Limited & { gainDb: number } {
  const wanted = targetDb - heard(master);
  const apply = (gainDb: number): Limited =>
    limit(
      master.map((v) => v * 10 ** (gainDb / 20)),
      ceilingDb,
      SPEECH.rate,
    );
  const flat = ceilingDb - dbOf(peakOf(master));
  if (flat >= wanted) return { ...apply(wanted), gainDb: wanted };
  const fits = (r: Limited): boolean => r.heldDb <= maxHeld && heard(r.samples) <= targetDb;
  let low = flat;
  let high = flat + maxHeld;
  let best = apply(high);
  if (fits(best)) return { ...best, gainDb: high };
  best = apply(low);
  for (let step = 0; step < STEPS; step++) {
    const middle = (low + high) / 2;
    const tried = apply(middle);
    if (fits(tried)) {
      low = middle;
      best = tried;
    } else {
      high = middle;
    }
  }
  return { ...best, gainDb: low };
}

/**
 * How far over the target the loudest piece may ship, in LU. The check on the manifest allows a
 * piece 1 LU over and 0.3 more for the measuring (`MAX_LOUD_PIECE` in `tools/assets/check/speech.ts`);
 * half of that is kept back for what the encoder adds.
 */
export const PIECE_MAX_OVER = 0.5;

/**
 * How far over the target a clip may be asked to ship before the encoder is asked for it quieter,
 * in LU. The check on the manifest allows a whole clip 0.3 over the target
 * (`LUFS_TOLERANCE` in `tools/assets/check/speech.ts`), so a little of that is kept back for the
 * rounding of the measure.
 */
const CHECK_OVER = 0.25;

/**
 * Turns a piece of a sentence up by the one amount every piece is, with no sample over `ceilingDb`.
 * The masters of the pieces were set to `PIECE_LUFS` as whole sentences, so a word that was
 * spoken quietly in its sentence is quiet in the clip, as it was when it was said, and a question
 * that is joined from its pieces has the levels of one that was said whole. A peak the gain puts
 * over the ceiling is turned down by the limiter, and the check on the manifest says how much.
 * One exception: slowing a piece that is voiced all through raises its loudest 400 ms by about
 * 2 LU, so a few pieces would ship louder than a whole clip may be. Those are turned up by less,
 * only enough to stay under `PIECE_MAX_OVER` over the target, measured on the slowed master the
 * way the check measures the file.
 */
function raise(master: Float32Array, ceilingDb: number, targetDb: number = SPEECH.lufs): Limited & { gainDb: number } {
  const gainDb = Math.min(targetDb - PIECE_LUFS, targetDb + PIECE_MAX_OVER - heard(master));
  const gain = 10 ** (gainDb / 20);
  return {
    ...limit(
      master.map((v) => v * gain),
      ceilingDb,
      SPEECH.rate,
    ),
    gainDb,
  };
}

/**
 * Sets one master to the level, encodes it, and measures the result, and answers what the encoder
 * did to it: a true peak over the limit is brought down by asking for less behind it, and a file
 * that came out louder than the level that was set is asked for quieter, because the encoder does
 * not keep the loudness of a short file exactly. Both leave the clip a little under the target,
 * which the check allows.
 */
function pack(id: string, spoken: Float32Array, outDir: string, scratch: string): PackedClip {
  if (!Number.isFinite(heard(spoken))) throw new Error(`the master of ${id} is silent`);
  // A clip that spends part of its signal on an offset has that much less room for the voice, and
  // the check on the manifest hears the offset as a thump when the clip starts.
  const master = dcBlock(slow(spoken, paceOf(id), id, scratch));
  edgeFade(master, 0.002, 0.006);
  let ceilingDb = SAMPLE_PEAK_LIMIT;
  let targetDb = SPEECH.lufs;
  for (let attempt = 0; attempt < 8; attempt++) {
    const { samples, gainDb, heldDb } = isPiece(id)
      ? raise(master, ceilingDb, targetDb)
      : level(master, ceilingDb, HOLD_AT_MOST[id] ?? MAX_HELD, targetDb);
    const tmpWav = join(scratch, `${id}.wav`);
    const tmpMp3 = join(scratch, `${id}.mp3`);
    writeFileSync(tmpWav, wavBytes([samples], SPEECH.rate));
    ffmpeg([
      '-i',
      tmpWav,
      '-codec:a',
      'libmp3lame',
      '-q:a',
      String(FINEST.has(id) ? FINEST_QUALITY : FINER.has(id) ? FINE_QUALITY : QUALITY),
      '-ac',
      '1',
      '-ar',
      String(SPEECH.rate),
      tmpMp3,
    ]);
    const bytes = readFileSync(tmpMp3);
    rmSync(tmpWav);
    const m = meter(tmpMp3);
    const got = measure(tmpMp3);
    // The encoded file's own samples can sit a hair over the limit even when the true peak the
    // meter reports is on it, so both are asked.
    if (m.truePeak > SPEECH.truePeak || got.samplePeak > SPEECH.truePeak) {
      rmSync(tmpMp3);
      // The encoder can add a couple of decibels of inter-sample peak to this voice's bright
      // consonants, and which way to answer that depends on the take. When the limiter is holding
      // a peak the samples sit at the ceiling, so the ceiling has to come down. When it is holding
      // nothing the samples are where the gain put them, and only a little less loudness moves
      // them. Both are lowered: the clip then ships a little under the target, which the check on
      // the manifest allows.
      const over = Math.max(m.truePeak, got.samplePeak) - SPEECH.truePeak + 0.3;
      ceilingDb -= over;
      targetDb -= over;
      continue;
    }
    // A short file comes back from the encoder louder than it went in, by up to half a decibel.
    // Only a file that would fail the check is asked for quieter, and the level it is asked for is
    // measured against the level the check holds every clip to, not against the target this loop has
    // already lowered: the encoder's overshoot stays the same however quiet the input, so comparing
    // with a target that falls with the answer would chase it down until the attempts ran out.
    // Asking for the difference also takes back whatever the peak retry above gave away.
    const allowedDb = SPEECH.lufs + (isPiece(id) ? PIECE_MAX_OVER + CHECK_OVER : CHECK_OVER);
    if (got.lufs > allowedDb) {
      rmSync(tmpMp3);
      targetDb -= got.lufs - allowedDb + 0.1;
      continue;
    }
    const file = speechFile(id, bytes);
    mkdirSync(join(outDir, SPEECH_DIR), { recursive: true });
    writeFileSync(join(outDir, file), bytes);
    rmSync(tmpMp3);
    return {
      file,
      bytes: bytes.length,
      seconds: Number(got.seconds.toFixed(4)),
      lufs: Number(got.lufs.toFixed(2)),
      truePeak: m.truePeak,
      gainDb: Number(gainDb.toFixed(2)),
      heldDb: Number(heldDb.toFixed(2)),
    };
  }
  throw new Error(`${id}: the true peak stayed over ${SPEECH.truePeak} dBTP after lowering the ceiling`);
}

const fingerprint = (masters: string, clips: readonly Clip[]): string => {
  const hash = createHash('sha1');
  for (const source of SOURCES) hash.update(source).update(readFileSync(source));
  hash.update(String([SPEECH.lufs, PIECE_LUFS, SAMPLE_PEAK_LIMIT, SPEECH.truePeak, QUALITY, SPEECH.rate, MAX_HELD]));
  for (const clip of clips) {
    const path = join(masters, `${clip.id}.wav`);
    hash
      .update(clip.id)
      .update(String(paceOf(clip.id)))
      .update(existsSync(path) ? readFileSync(path) : 'missing');
  }
  return hash.digest('hex').slice(0, 12);
};

const filesOf = (assets: SpeechAssets): string[] => Object.values(assets.clips).map((c) => c.file);

/**
 * The voice the masters were made with, as the generator wrote it in its report, so the manifest
 * names the voice that said these lines. A masters folder with no report of its own keeps the name
 * of the voice before this one.
 */
function voiceOf(masters: string): string {
  const path = join(masters, 'report.json');
  if (!existsSync(path)) return 'qwen3-tts-1.7b-base';
  const { generator, voice } = JSON.parse(readFileSync(path, 'utf8')) as {
    generator?: string;
    voice?: string;
  };
  return generator === 'drama-1' && voice ? 'drama-3-4bit-hq-storyteller' : 'qwen3-tts-1.7b-base';
}

interface SpeechReport {
  key: string;
  clips: Record<
    string,
    { gainDb: number; heldDb: number; seconds: number; lufs: number; truePeak: number; bytes: number }
  >;
  totalBytes: number;
}

export interface SpeechOptions {
  /** Build again even if nothing it depends on changed. */
  force?: boolean;
  /** Where the lossless masters are. */
  masters?: string;
  /** The clips to make, which is every clip the game says unless a test asks for fewer. */
  clips?: readonly Clip[];
}

/**
 * Packs every master into `outDir/speech` and returns the manifest's speech section, or the last
 * build when nothing it depends on changed.
 */
export function buildSpeech(outDir: string, options: SpeechOptions = {}): SpeechAssets {
  const masters = options.masters ?? VOICE_MASTERS;
  const clipList = options.clips ?? ALL_CLIPS;
  const cache = join(masters, 'build.json');
  const missing = clipList.filter((clip) => !existsSync(join(masters, `${clip.id}.wav`)));
  if (missing.length > 0) {
    throw new Error(
      `${missing.length} clips have no master in ${masters}, such as ${missing[0]!.id}. Make them with: python tools/voice/generate_drama.py (see tools/voice/README.md)`,
    );
  }
  const key = fingerprint(masters, clipList);
  if (!options.force && existsSync(cache)) {
    const cached = JSON.parse(readFileSync(cache, 'utf8')) as { key: string; assets: unknown };
    const parsed = SpeechAssets.safeParse(cached.assets);
    if (cached.key === key && parsed.success && filesOf(parsed.data).every((f) => existsSync(join(outDir, f)))) {
      console.log(`speech: unchanged (${key})`);
      return parsed.data;
    }
  }

  const started = Date.now();
  const report: SpeechReport = { key, clips: {}, totalBytes: 0 };
  const clips: Record<string, SpeechClip> = {};
  const scratch = mkdtempSync(join(tmpdir(), 'unicorn-speech-'));
  try {
    for (const clip of clipList) {
      const wav = readWav(readFileSync(join(masters, `${clip.id}.wav`)));
      if (wav.sampleRate !== SPEECH.rate || wav.channels.length !== 1)
        throw new Error(
          `the master of ${clip.id} is ${wav.channels.length} channel(s) at ${wav.sampleRate} Hz, and must be mono at ${SPEECH.rate} Hz`,
        );
      const packed = pack(clip.id, wav.channels[0]!, outDir, scratch);
      const { gainDb, heldDb, ...entry } = packed;
      clips[clip.id] = entry;
      report.clips[clip.id] = {
        gainDb,
        heldDb,
        seconds: entry.seconds,
        lufs: entry.lufs,
        truePeak: entry.truePeak,
        bytes: entry.bytes,
      };
      report.totalBytes += entry.bytes;
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const assets = SpeechAssets.parse({ voice: voiceOf(masters), clips });

  // Remove files from older builds.
  const keep = new Set(filesOf(assets).map((f) => f.slice(`${SPEECH_DIR}/`.length)));
  const dir = join(outDir, SPEECH_DIR);
  if (existsSync(dir)) for (const name of readdirSync(dir)) if (!keep.has(name)) rmSync(join(dir, name));

  writeFileSync(cache, JSON.stringify({ key, assets, report }));
  const held = Object.values(report.clips).filter((c) => c.heldDb > 0);
  const most = Math.max(0, ...held.map((c) => c.heldDb));
  console.log(
    `speech: ${clipList.length} clips, ${(report.totalBytes / 1024).toFixed(0)} KiB, ${held.length} peaks held by the limiter (at most ${most.toFixed(1)} dB), in ${((Date.now() - started) / 1000).toFixed(0)} s`,
  );
  return assets;
}
