#!/usr/bin/env python3
"""Original deterministic score for the 30-second CQU Schedule introduction.

Everything is synthesised from numpy oscillators and seeded noise. There are no
samples, downloads or external audio, so rerunning the script reproduces the
same WAV byte for byte.

120 BPM in 4/4 puts exactly 60 beats in 30 s, so the 15-bar form lands on the
edit frames at 30 fps:

    frame   0  beat  0  close-up              frame 495  beat 33  notifications
    frame 120  beat  8  weekly calendar       frame 540  beat 36  toggle
    frame 300  beat 20  copy subscription     frame 600  beat 40  change email
    frame 375  beat 25  copy                  frame 660  beat 44  classroom change
    frame 435  beat 29  client add            frame 750  beat 50  new doorplate
    frame 795  beat 53  end card and resolution

The theme is stated alone over the close-up, restated when the calendar opens,
answered through the middle, and resolved IV-V-I on the end card.
"""

from pathlib import Path
import wave

import numpy as np

RATE = 44100
DURATION = 30.0
BPM = 120.0
BEAT = 60.0 / BPM
BAR = 4 * BEAT
LENGTH = int(DURATION * RATE)

OUTPUT = Path(__file__).resolve().parents[1] / "public" / "next-class.wav"
TARGET_LUFS = -17.5
TRUE_PEAK_CEILING = -2.2
MONO_PEAK_CEILING = -1.8

CUES = {
    "close-up": 0,
    "weekly-calendar": 120,
    "copy-subscription": 300,
    "copy": 375,
    "client-add": 435,
    "notifications": 495,
    "toggle": 540,
    "change-email": 600,
    "classroom-change": 660,
    "new-doorplate": 750,
    "end-card": 795,
}


# Every cue sits on a sixteenth the score actually articulates.
for name, frame in CUES.items():
    position = frame / 30.0 / BEAT * 4.0
    assert abs(position - round(position)) < 1e-9, name


# ---------------------------------------------------------------- utilities


def note_hz(midi):
    return 440.0 * 2.0 ** ((midi - 69) / 12.0)


def place(bus, start, signal, gain=1.0, pan=0.0):
    """Add a mono or stereo signal to a stereo bus with constant-power panning."""
    begin = int(round(start * RATE))
    if begin >= len(bus):
        return
    count = min(len(signal), len(bus) - begin)
    if count <= 0:
        return
    if signal.ndim == 2:
        stereo = signal[:count]
    else:
        left = np.sqrt(0.5 * (1.0 - pan))
        right = np.sqrt(0.5 * (1.0 + pan))
        stereo = np.stack([signal[:count] * left, signal[:count] * right], axis=1)
    bus[begin:begin + count] += stereo * gain


def fft_convolve(signal, kernel):
    size = len(signal) + len(kernel) - 1
    fft_size = 1 << (size - 1).bit_length()
    product = np.fft.rfft(signal, fft_size) * np.fft.rfft(kernel, fft_size)
    return np.fft.irfft(product, fft_size)[:len(signal)]


def fade_edges(signal, attack=0.004, release=0.02):
    head = min(len(signal), int(attack * RATE))
    tail = min(len(signal), int(release * RATE))
    if head:
        signal[:head] *= np.linspace(0.0, 1.0, head)
    if tail:
        signal[-tail:] *= np.linspace(1.0, 0.0, tail)
    return signal


# ------------------------------------------------------------------- voices


def electric_piano(midi, seconds):
    """Warm tine piano: inharmonic partials that each decay at their own rate."""
    count = max(1, int(seconds * RATE))
    time = np.arange(count) / RATE
    hz = note_hz(midi)
    brightness = (hz / 261.63) ** 0.35
    signal = np.zeros(count)
    for step, (amp, decay) in enumerate(
        [(1.00, 1.05), (0.40, 1.85), (0.15, 3.30), (0.065, 5.80), (0.028, 9.00)],
        start=1,
    ):
        stretch = 1.0 + 0.00032 * step * step
        signal += amp * np.exp(-time * decay * brightness) * np.sin(
            2 * np.pi * hz * step * stretch * time
        )
    signal += 0.11 * np.exp(-time * 210) * np.sin(2 * np.pi * hz * 5.5 * time)
    envelope = (1.0 - np.exp(-time * 420)) * np.exp(-time * 1.15 * brightness)
    envelope *= 1.0 + 0.045 * np.sin(2 * np.pi * 4.1 * time)
    signal *= envelope
    return fade_edges(signal, 0.003, 0.03)


def pad_chord(midis, seconds):
    """Detuned sine bed with a slow bow-in, spread wide across the stereo field."""
    count = max(1, int(seconds * RATE))
    time = np.arange(count) / RATE
    out = np.zeros((count, 2))
    for index, midi in enumerate(midis):
        hz = note_hz(midi)
        for channel, detune in ((0, -0.0014), (1, 0.0014)):
            frequency = hz * (1.0 + detune)
            drift = 1.0 + 0.0011 * np.sin(
                2 * np.pi * (0.17 + 0.011 * index) * time + index * 1.3
            )
            out[:, channel] += (
                np.sin(2 * np.pi * frequency * drift * time + index * 0.6)
                + 0.22 * np.sin(2 * np.pi * frequency * 2 * drift * time + index)
                + 0.06 * np.sin(2 * np.pi * frequency * 3 * drift * time)
            )
    envelope = np.minimum(time / 0.35, 1.0) * np.clip(
        (seconds - time) / 0.50, 0.0, 1.0
    )
    return out * envelope[:, None] / (3.0 * len(midis))


def bass_note(midi, seconds):
    """Round bass with enough harmonic content to read on a phone speaker."""
    count = max(1, int(seconds * RATE))
    time = np.arange(count) / RATE
    hz = note_hz(midi)
    signal = (
        np.sin(2 * np.pi * hz * time)
        + 0.46 * np.sin(2 * np.pi * hz * 2 * time)
        + 0.22 * np.sin(2 * np.pi * hz * 3 * time)
        + 0.10 * np.sin(2 * np.pi * hz * 4 * time)
    )
    envelope = (1.0 - np.exp(-time * 320)) * np.exp(-time * 1.9)
    signal = np.tanh(signal * 1.15) * envelope * 0.85
    return fade_edges(signal, 0.004, 0.04)


def kick():
    count = int(0.42 * RATE)
    time = np.arange(count) / RATE
    frequency = 43.0 + 82.0 * np.exp(-time * 34.0)
    phase = 2 * np.pi * np.cumsum(frequency) / RATE
    signal = np.sin(phase) * np.exp(-time * 11.5)
    signal += 0.30 * np.exp(-time * 190.0) * np.sin(2 * np.pi * 1150 * time)
    return fade_edges(signal, 0.001, 0.05)


def rim():
    """Woody rim click rather than a full snare, to keep the beat restrained."""
    count = int(0.11 * RATE)
    time = np.arange(count) / RATE
    body = (
        np.sin(2 * np.pi * 760 * time) * np.exp(-time * 74.0) * 0.62
        + np.sin(2 * np.pi * 415 * time) * np.exp(-time * 58.0) * 0.38
    )
    noise = np.random.default_rng(11).normal(0, 1, count)
    noise = np.diff(noise, prepend=0.0) * np.exp(-time * 130.0) * 0.45
    return fade_edges(body + noise, 0.0008, 0.012)


def shaker():
    count = int(0.075 * RATE)
    time = np.arange(count) / RATE
    noise = np.random.default_rng(23).normal(0, 1, count)
    noise = np.diff(noise, prepend=0.0)
    envelope = np.exp(-time * 95.0) * (1.0 - np.exp(-time * 1400.0))
    return fade_edges(noise * envelope, 0.0005, 0.01)


def wood_tone(midi, seconds=0.5):
    """Short marimba-like wooden tone used for the doorplate transitions."""
    count = max(1, int(seconds * RATE))
    time = np.arange(count) / RATE
    hz = note_hz(midi)
    signal = np.zeros(count)
    for ratio, amp, decay in ((1.0, 1.0, 20.0), (3.98, 0.40, 32.0), (9.10, 0.15, 50.0)):
        signal += amp * np.exp(-time * decay) * np.sin(2 * np.pi * hz * ratio * time)
    strike = np.random.default_rng(int(hz) % 89 + 3).normal(0, 1, count)
    signal += np.diff(strike, prepend=0.0) * np.exp(-time * 520.0) * 0.22
    signal *= 1.0 - np.exp(-time * 900.0)
    return fade_edges(signal, 0.0008, 0.02)


def bell(midi, seconds=1.6):
    count = max(1, int(seconds * RATE))
    time = np.arange(count) / RATE
    hz = note_hz(midi)
    signal = np.zeros(count)
    for ratio, amp, decay in ((1.0, 1.0, 2.4), (2.76, 0.34, 4.2), (5.40, 0.12, 7.0)):
        signal += amp * np.exp(-time * decay) * np.sin(2 * np.pi * hz * ratio * time)
    signal *= 1.0 - np.exp(-time * 700.0)
    return fade_edges(signal, 0.001, 0.05)


# --------------------------------------------------------------- the score

CHORDS = {
    "Cmaj9": [48, 55, 59, 62, 64],
    "Am9": [45, 52, 55, 59, 60],
    "Fmaj9": [41, 48, 52, 55, 57],
    "G69": [43, 50, 55, 57, 64],
}

# Twelve bars of theme and development, then IV - V - I across the end card.
PROGRESSION = [
    "Cmaj9", "Cmaj9", "Am9", "Am9",
    "Fmaj9", "Fmaj9", "G69", "G69",
    "Am9", "Fmaj9", "Cmaj9", "G69",
]

BASS_ROOT = {"Cmaj9": 36, "Am9": 33, "Fmaj9": 41, "G69": 43}

# (beat, duration in beats, midi, velocity)
MELODY = [
    (0.0, 1.75, 76, 0.86), (2.0, 1.00, 79, 0.80), (3.0, 1.00, 81, 0.80),
    (4.0, 1.75, 79, 0.86), (6.0, 0.75, 76, 0.76),
    (6.75, 0.50, 74, 0.72), (7.25, 0.75, 72, 0.82),
    (8.0, 1.00, 76, 0.92), (9.0, 0.50, 79, 0.76), (9.5, 0.50, 81, 0.80),
    (10.0, 1.00, 79, 0.86), (11.0, 0.75, 76, 0.80), (11.75, 0.50, 74, 0.72),
    (12.0, 1.50, 72, 0.86), (13.5, 0.50, 74, 0.72), (14.0, 1.00, 76, 0.82),
    (15.0, 0.50, 79, 0.76), (15.5, 0.50, 76, 0.72),
    (16.0, 1.00, 81, 0.90), (17.0, 0.50, 79, 0.76), (17.5, 0.50, 76, 0.72),
    (18.0, 1.50, 79, 0.86), (19.5, 0.50, 81, 0.76),
    (20.0, 1.00, 83, 0.90), (21.0, 0.50, 81, 0.76), (21.5, 0.50, 79, 0.72),
    (22.0, 1.00, 76, 0.86), (23.0, 0.50, 79, 0.76), (23.5, 0.50, 81, 0.80),
    (24.0, 1.00, 79, 0.86), (25.0, 0.50, 81, 0.76), (25.5, 0.50, 83, 0.80),
    (26.0, 1.00, 81, 0.86), (27.0, 0.75, 79, 0.80), (27.75, 0.50, 76, 0.72),
    (28.0, 1.00, 74, 0.82), (29.0, 0.50, 76, 0.76), (29.5, 0.50, 79, 0.80),
    (30.0, 1.00, 76, 0.86), (31.0, 0.50, 74, 0.72), (31.5, 0.50, 76, 0.76),
    (32.0, 1.00, 76, 0.90), (33.0, 0.50, 79, 0.80), (33.5, 0.50, 81, 0.85),
    (34.0, 1.00, 83, 0.90), (35.0, 1.00, 81, 0.80),
    (36.0, 1.00, 79, 0.86), (37.0, 0.50, 81, 0.80), (37.5, 0.50, 84, 0.85),
    (38.0, 1.00, 81, 0.86), (39.0, 1.00, 79, 0.80),
    (40.0, 1.00, 76, 0.86), (41.0, 0.50, 79, 0.80), (41.5, 0.50, 81, 0.85),
    (42.0, 1.00, 79, 0.86), (43.0, 1.00, 76, 0.80),
    (44.0, 1.00, 74, 0.86), (45.0, 0.50, 76, 0.80), (45.5, 0.50, 79, 0.85),
    (46.0, 1.50, 81, 0.90), (47.5, 0.50, 79, 0.76),
    (48.0, 1.00, 76, 0.86), (49.0, 0.50, 74, 0.72), (49.5, 0.50, 72, 0.72),
    (50.0, 2.00, 72, 0.86), (52.0, 1.00, 74, 0.76), (53.0, 3.00, 76, 0.92),
]

# (beat, voice, midi, gain)
ACCENTS = [
    (20.0, "wood", 55, 0.42),
    (25.0, "wood", 72, 0.25),
    (29.0, "wood", 74, 0.25),
    (33.0, "bell", 88, 0.24),
    (33.75, "bell", 93, 0.13),
    (36.0, "wood", 76, 0.20),
    (40.0, "bell", 86, 0.28),
    (40.75, "bell", 91, 0.14),
    (44.0, "wood", 50, 0.34),
    (44.75, "wood", 62, 0.14),
    (50.0, "wood", 62, 0.38),
    (53.0, "bell", 91, 0.26),
]


def bass_pattern(root):
    """Root, octave pop, fifth: a bouncy line that stays out of the melody's way."""
    return [
        (0.0, 1.25, root), (1.25, 0.25, root + 12), (1.5, 0.5, root + 7),
        (2.0, 1.25, root), (3.25, 0.25, root + 12), (3.5, 0.5, root + 7),
    ]


def render():
    ep = np.zeros((LENGTH, 2))
    pads = np.zeros((LENGTH, 2))
    bass = np.zeros((LENGTH, 2))
    drums = np.zeros((LENGTH, 2))
    shakers = np.zeros((LENGTH, 2))
    cues = np.zeros((LENGTH, 2))

    for index, name in enumerate(PROGRESSION):
        start = index * BAR
        chord = CHORDS[name]
        place(pads, start, pad_chord(chord, BAR + 0.55))

        if index < 2:
            for offset, midi in enumerate(chord):
                place(ep, start + offset * 0.012,
                      electric_piano(midi, BAR + 0.4), 0.15, pan=-0.18)
        else:
            for hit, (beat, length) in enumerate(
                [(0.75, 0.50), (2.25, 0.50), (3.50, 0.60)]
            ):
                voicing = chord[1:] if hit != 1 else [chord[0], chord[2], chord[3], chord[4]]
                for offset, midi in enumerate(voicing):
                    place(ep, start + beat * BEAT + offset * 0.010,
                          electric_piano(midi + 12, length * BEAT + 0.25),
                          0.115, pan=-0.24)

        if index >= 2:
            for beat, length, midi in bass_pattern(BASS_ROOT[name]):
                place(bass, start + beat * BEAT,
                      bass_note(midi, length * BEAT + 0.18), 0.34)

        if index >= 2:
            bar_number = index + 1
            kicks = [(0.0, 1.0), (2.5, 0.86)]
            if bar_number >= 5:
                kicks.insert(1, (1.75, 0.58))
            if bar_number >= 13:
                kicks = [(0.0, 1.0)]
            for beat, gain in kicks:
                place(drums, start + beat * BEAT, kick(), 0.80 * gain)

            if bar_number < 13:
                for beat in (1.0, 3.0):
                    place(drums, start + beat * BEAT, rim(), 0.23, pan=-0.14)

            subdivisions = 8 if bar_number < 5 else 16
            for step in range(subdivisions):
                position = start + step * (4.0 / subdivisions) * BEAT
                if subdivisions == 16 and step % 2 == 1:
                    position += 0.20 * 0.25 * BEAT
                accent = 0.95 if step % 4 == 0 else (0.62 if step % 2 == 0 else 0.42)
                place(shakers, position, shaker(), 0.15 * accent, pan=0.42)

    for beat, length, midi, velocity in MELODY:
        place(ep, beat * BEAT, electric_piano(midi, length * BEAT + 0.30),
              0.38 * velocity, pan=0.16)

    # IV - V - I across the end card.
    for beat, chord_name, length in ((48.0, "Fmaj9", 2.0), (52.0, "G69", 1.0)):
        chord = CHORDS[chord_name]
        place(pads, beat * BEAT, pad_chord(chord, length * BEAT + 0.6))
        for offset, midi in enumerate(chord):
            place(ep, beat * BEAT + offset * 0.012,
                  electric_piano(midi + 12, length * BEAT + 0.3), 0.13, pan=-0.20)
        for hit, (beat_in_bar, hit_length) in enumerate(
            [(0.75, 0.50), (2.25, 0.50), (3.50, 0.60)]
        ):
            if beat + hit >= 53.0:
                continue
            voicing = chord[1:] if hit != 1 else [
                chord[0], chord[2], chord[3], chord[4]
            ]
            for offset, midi in enumerate(voicing):
                place(ep, beat * BEAT + beat_in_bar * BEAT + offset * 0.010,
                      electric_piano(midi + 12, hit_length * BEAT + 0.25),
                      0.115, pan=-0.24)
        for pattern_beat, pattern_length, midi in bass_pattern(BASS_ROOT[chord_name]):
            if beat + pattern_beat >= 53.0:
                continue
            place(bass, (beat + pattern_beat) * BEAT,
                  bass_note(midi, pattern_length * BEAT + 0.18), 0.34)
        kicks = [(0.0, 1.0), (2.5, 0.86)] if beat < 52.0 else [(0.0, 0.9)]
        for kick_beat, gain in kicks:
            if beat + kick_beat >= 53.0:
                continue
            place(drums, (beat + kick_beat) * BEAT, kick(), 0.80 * gain)
        if beat < 52.0:
            for rim_beat in (1.0, 3.0):
                place(drums, (beat + rim_beat) * BEAT, rim(), 0.23, pan=-0.14)

    final_start = 53.0 * BEAT
    place(pads, final_start, pad_chord(CHORDS["Cmaj9"], 3.5 * BEAT + 0.6))
    for offset, midi in enumerate(CHORDS["Cmaj9"]):
        place(ep, final_start + offset * 0.012,
              electric_piano(midi + 12, 3.5 * BEAT + 0.4),
              0.19, pan=-0.16 + offset * 0.08)
    place(ep, final_start, electric_piano(64, 3.5 * BEAT + 0.4), 0.14, pan=0.30)
    place(bass, final_start, bass_note(36, 3.5 * BEAT + 0.5), 0.42)
    place(drums, final_start, kick(), 0.50)
    place(cues, final_start, bell(84, 3.0), 0.14, pan=0.10)

    for beat, voice, midi, gain in ACCENTS:
        if voice == "wood":
            place(cues, beat * BEAT, wood_tone(midi, 0.55), gain, pan=-0.22)
        else:
            place(cues, beat * BEAT, bell(midi, 1.7), gain, pan=0.30)

    return {"ep": ep, "pads": pads, "bass": bass, "drums": drums,
            "shakers": shakers, "cues": cues}


# ------------------------------------------------------------------ mixing


def make_reverb(seconds=2.1, decay=3.1):
    """Synthetic stereo hall: decorrelated low-passed noise plus early reflections."""
    count = int(seconds * RATE)
    time = np.arange(count) / RATE
    frequency = np.fft.rfftfreq(count, 1.0 / RATE)
    damping = 1.0 / (1.0 + (frequency / 4600.0) ** 2)
    impulse = np.zeros((count, 2))
    for channel in (0, 1):
        noise = np.random.default_rng(300 + channel).normal(0, 1, count)
        noise = np.fft.irfft(np.fft.rfft(noise) * damping, count)
        impulse[:, channel] = noise * np.exp(-time * decay)
    for delay, gain, channel in (
        (0.011, 0.55, 0), (0.019, 0.48, 1), (0.029, 0.36, 0),
        (0.041, 0.30, 1), (0.057, 0.22, 0), (0.071, 0.17, 1),
    ):
        impulse[int(delay * RATE), channel] += gain
    impulse /= np.sqrt(np.sum(impulse ** 2, axis=0, keepdims=True))
    return impulse


def highpass(signal, cutoff=26.0):
    """Gentle 6 dB/octave roll-off that removes DC and sub-rumble."""
    spectrum = np.fft.rfft(signal, axis=0)
    frequency = np.fft.rfftfreq(len(signal), 1.0 / RATE)
    spectrum *= (frequency / (frequency + cutoff))[:, None]
    return np.fft.irfft(spectrum, len(signal), axis=0)


def tone_kernel():
    """Warm the mix: soften 2-6 kHz and add a little around 180 Hz."""
    frequency = np.fft.rfftfreq(LENGTH, 1.0 / RATE)
    response = np.ones_like(frequency)
    response -= 0.16 * np.exp(-0.5 * (np.log2(np.maximum(frequency, 1) / 4200.0) / 0.85) ** 2)
    response += 0.18 * np.exp(-0.5 * (np.log2(np.maximum(frequency, 1) / 180.0) / 0.70) ** 2)
    response *= frequency / (frequency + 30.0)
    kernel = np.fft.irfft(response, LENGTH)
    return np.roll(kernel, 256)[:513]


def k_weighting_response():
    """ITU-R BS.1770-4 K-weighting, exact coefficients at this sample rate.

    Evaluated on the FFT grid, so there is no impulse-response truncation.
    """
    frequency = np.fft.rfftfreq(LENGTH, 1.0 / RATE)
    delay = np.exp(-2j * np.pi * frequency / RATE)

    # Stage 1: high shelf for head acoustic effects.
    shelf_frequency = 1681.974450955533
    shelf_gain_db = 3.999843853973347
    shelf_q = 0.7071752369554196
    k = np.tan(np.pi * shelf_frequency / RATE)
    high = 10 ** (shelf_gain_db / 20.0)
    low = high ** 0.4996667741545416
    a0 = 1.0 + k / shelf_q + k * k
    shelf = (
        (high + low * k / shelf_q + k * k)
        + 2.0 * (k * k - high) * delay
        + (high - low * k / shelf_q + k * k) * delay ** 2
    ) / (
        a0
        + 2.0 * (k * k - 1.0) * delay
        + (1.0 - k / shelf_q + k * k) * delay ** 2
    )

    # Stage 2: RLB high pass.
    highpass_frequency = 38.13547087602444
    highpass_q = 0.5003270373238773
    k = np.tan(np.pi * highpass_frequency / RATE)
    a0 = 1.0 + k / highpass_q + k * k
    highpass = (1.0 - 2.0 * delay + delay ** 2) / (
        a0
        + 2.0 * (k * k - 1.0) * delay
        + (1.0 - k / highpass_q + k * k) * delay ** 2
    )

    return shelf * highpass


def integrated_loudness(signal, response):
    """BS.1770-4 integrated loudness with absolute and relative gating."""
    filtered = np.stack(
        [np.fft.irfft(np.fft.rfft(signal[:, channel]) * response, len(signal))
         for channel in (0, 1)],
        axis=1,
    )
    block = int(0.4 * RATE)
    step = int(0.1 * RATE)
    blocks = (len(filtered) - block) // step + 1
    power = np.array(
        [np.sum(np.mean(filtered[index * step:index * step + block] ** 2, axis=0))
         for index in range(blocks)]
    )
    loudness = -0.691 + 10 * np.log10(power + 1e-15)
    gated = loudness > -70.0
    if not gated.any():
        return -np.inf
    relative = -0.691 + 10 * np.log10(np.mean(power[gated])) - 10.0
    keep = gated & (loudness > relative)
    return -0.691 + 10 * np.log10(np.mean(power[keep]))


def true_peak(signal, oversample=4):
    """4x band-limited oversampling of each channel."""
    peak = 0.0
    for channel in (0, 1):
        data = signal[:, channel]
        spectrum = np.fft.rfft(data)
        padded = np.zeros(len(data) * oversample // 2 + 1, dtype=complex)
        padded[:len(spectrum)] = spectrum
        upsampled = np.fft.irfft(padded, len(data) * oversample) * oversample
        peak = max(peak, float(np.max(np.abs(upsampled))))
    return 20 * np.log10(peak + 1e-12)


def limit_stereo(signal, ceiling_db=-1.5, mono_ceiling_db=-1.0):
    """Tanh saturation, linked over both channels and their mono downmix."""
    ceiling = 10 ** (ceiling_db / 20.0)
    mono_ceiling = 10 ** (mono_ceiling_db / 20.0)
    drive = np.abs(signal) / (ceiling * 1.65)
    magnitude = ceiling * 1.65 * np.tanh(drive)
    gain = np.ones_like(signal)
    active = np.abs(signal) > 1e-9
    gain[active] = magnitude[active] / np.abs(signal[active])
    envelope = np.max(gain, axis=1)

    mono = np.abs(signal.sum(axis=1))
    mono_drive = mono / (mono_ceiling * 1.65)
    mono_magnitude = mono_ceiling * 1.65 * np.tanh(mono_drive)
    mono_gain = np.ones(len(signal))
    mono_active = mono > 1e-9
    mono_gain[mono_active] = mono_magnitude[mono_active] / mono[mono_active]
    envelope = np.minimum(envelope, mono_gain)
    return signal * envelope[:, None]


def main():
    buses = render()
    for name, bus in buses.items():
        level = 20 * np.log10(np.sqrt(np.mean(bus ** 2)) + 1e-12)
        print(f"{name:>6}  rms {level:7.2f} dBFS")

    send = (
        buses["ep"] * 1.00
        + buses["pads"] * 0.85
        + buses["cues"] * 0.80
        + buses["bass"] * 0.06
        + buses["drums"] * 0.10
        + buses["shakers"] * 0.08
    )
    impulse = make_reverb()
    wet = np.stack(
        [fft_convolve(send[:, channel], impulse[:, channel])[:LENGTH] for channel in (0, 1)],
        axis=1,
    )
    wet *= 0.26 / (np.sqrt(np.mean(wet ** 2)) + 1e-12) * np.sqrt(np.mean(send ** 2))
    wet = 0.70 * wet + 0.30 * wet[:, ::-1]

    mix = (
        buses["ep"] * 1.00
        + buses["pads"] * 1.00
        + buses["bass"] * 1.00
        + buses["drums"] * 1.00
        + buses["shakers"] * 1.00
        + buses["cues"] * 1.00
        + wet
    )
    mix = highpass(mix)
    mix = np.stack([fft_convolve(mix[:, channel], tone_kernel())[:LENGTH]
                    for channel in (0, 1)], axis=1)

    # Keep a linked peak guard before loudness normalisation. This preserves
    # the arrangement dynamics instead of letting six loudness passes flatten it.
    mix = limit_stereo(mix, ceiling_db=-2.0, mono_ceiling_db=-1.0)

    time = np.arange(LENGTH) / RATE
    fade = np.clip((DURATION - time) / 1.4, 0.0, 1.0) ** 1.5
    mix *= fade[:, None]
    mix[0] = 0.0
    mix[-1] = 0.0

    response = k_weighting_response()
    measured = integrated_loudness(mix, response)
    mix *= 10 ** ((TARGET_LUFS - measured) / 20.0)
    for _ in range(6):
        mix = limit_stereo(mix, ceiling_db=TRUE_PEAK_CEILING + 0.15,
                           mono_ceiling_db=MONO_PEAK_CEILING)
        measured = integrated_loudness(mix, response)
        mix *= 10 ** ((TARGET_LUFS - measured) / 20.0)
        mono_peak = 20 * np.log10(np.max(np.abs(mix.sum(axis=1))) + 1e-12)
        if (true_peak(mix) <= TRUE_PEAK_CEILING
                and mono_peak <= MONO_PEAK_CEILING):
            break

    lufs = integrated_loudness(mix, response)
    peak = true_peak(mix)
    mono_peak = 20 * np.log10(np.max(np.abs(mix.sum(axis=1))) + 1e-12)
    sample_peak = 20 * np.log10(np.max(np.abs(mix)) + 1e-12)
    correlation = float(np.corrcoef(mix[:, 0], mix[:, 1])[0, 1])
    spectrum = np.abs(np.fft.rfft(mix[:, 0]))
    frequency = np.fft.rfftfreq(LENGTH, 1.0 / RATE)
    centroid = float(np.sum(frequency * spectrum) / np.sum(spectrum))

    assert np.isfinite(mix).all()
    assert -19.0 <= lufs <= -16.0, lufs
    assert peak < -1.0, peak
    assert mono_peak < 0.0, mono_peak
    assert correlation > 0.2, correlation

    pcm = np.clip(np.round(mix * 32767.0), -32768, 32767).astype("<i2")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUTPUT), "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(pcm.tobytes())

    print(f"wrote {OUTPUT}")
    print(f"duration {LENGTH / RATE:.3f} s, stereo, {RATE} Hz")
    print(f"integrated {lufs:.2f} LUFS, true peak {peak:.2f} dBTP, "
          f"sample peak {sample_peak:.2f} dBFS")
    print(f"mono downmix peak {mono_peak:.2f} dBFS")
    print(f"stereo correlation {correlation:.3f}, spectral centroid {centroid:.0f} Hz")


if __name__ == "__main__":
    main()
