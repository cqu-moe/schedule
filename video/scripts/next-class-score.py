#!/usr/bin/env python3
"""Build the film's stereo mix from the selected ElevenLabs music and foley."""

import json
from pathlib import Path
import subprocess
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
TAKES = ROOT / "audio" / "next-class"
OUTPUT = ROOT / "public" / "next-class.wav"
RATE = 48_000
FPS = 30
DURATION = 30


def decode(name):
    pcm = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(TAKES / (name + ".mp3")),
        "-map", "0:a:0", "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-",
    ])
    return np.frombuffer(pcm, dtype="<f4").reshape(-1, 2)


def fade(time, begin, end):
    phase = np.clip((time - begin) / (end - begin), 0, 1)
    return 0.5 - 0.5 * np.cos(np.pi * phase)


def music_edit():
    score = decode("score-b")
    length = DURATION * RATE
    assert len(score) >= length
    mix = score[:length].copy()
    time = np.arange(length) / RATE

    # Match the D bass just before the two percussion attacks. Replaying six
    # beats at 120 BPM moves the original 24 s resolution to the 27 s title.
    pickup = 3 * RATE
    a, b = round(22.196 * RATE), round(22.241 * RATE)
    weight = fade(time[a:b], time[a], time[b])[:, None]
    mix[a:b] += weight * (score[a - pickup:b - pickup] - mix[a:b])
    mix[b:] = score[b - pickup:length - pickup]

    # The first gain matches the approved B audition. Lift the natural decay
    # gently, keeping the original attack, then taper the final second to zero.
    gain_db = -4.14 + 2.8 * fade(time, 27.7, 28.7)
    mix *= (10 ** (gain_db / 20) * (1 - fade(time, 28.93, time[-1])))[:, None]
    return mix


def mix_cue(music, name, start_frame, trim, gain_db, balance, duck_db):
    a, b = (round(seconds * RATE) for seconds in trim)
    take = decode(name)[a:b].copy()
    time = np.arange(len(take)) / RATE
    take *= (fade(time, 0, 0.003) * (1 - fade(time, time[-1] - 0.012, time[-1])))[:, None]
    # A slight stereo bias follows the prop. Retain both recorded channels.
    take *= 10 ** (gain_db / 20) * np.sqrt([1 - balance, 1 + balance])

    start = start_frame * RATE // FPS
    end = start + len(take)
    attack, release = round(0.045 * RATE), round(0.16 * RATE)
    index = np.arange(-attack, len(take) + release)
    duck = fade(index, -attack, 0) * (1 - fade(index, len(take), len(take) + release))
    music[start - attack:end + release] *= (10 ** (-duck_db * duck / 20))[:, None]
    music[start:end] += take


def main():
    mix = music_edit()
    # The plaque's main contact is 90 ms into its take. The click and rustle
    # are trimmed to the first gesture before placing them on the picture.
    mix_cue(mix, "plate", 117, (0.0, 0.39), -2.0, -0.18, 1.0)
    mix_cue(mix, "tap", 435, (0.13, 0.27), -10.0, 0.20, 1.2)
    mix_cue(mix, "paper", 592, (0.12, 1.10), 1.5, 0.12, 1.8)

    assert np.isfinite(mix).all() and np.max(np.abs(mix)) < 1
    pcm = np.round(mix * 32767).astype("<i2")
    with wave.open(str(OUTPUT), "wb") as out:
        out.setparams((2, 2, RATE, len(pcm), "NONE", "not compressed"))
        out.writeframes(pcm.tobytes())

    result = subprocess.run([
        "ffmpeg", "-hide_banner", "-nostats", "-i", str(OUTPUT), "-af",
        "loudnorm=print_format=json", "-f", "null", "-",
    ], check=True, capture_output=True, text=True)
    levels, _ = json.JSONDecoder().raw_decode(result.stderr[result.stderr.rindex("{"):])
    loudness, peak = float(levels["input_i"]), float(levels["input_tp"])
    assert -19 <= loudness <= -16 and peak < -1, (loudness, peak)
    print(f"{OUTPUT.name}: {DURATION}s stereo, {RATE} Hz, {loudness:.1f} LUFS, {peak:.1f} dBTP")


if __name__ == "__main__":
    main()
