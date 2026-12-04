#!/usr/bin/env python3
"""Add English Edge TTS narration and synchronized MP4 and SRT subtitles."""

import argparse
import asyncio
import csv
from decimal import Decimal
from pathlib import Path
import subprocess
import tempfile
import textwrap
import wave

import edge_tts


SAMPLE_RATE = 24_000
SUBTITLE_LANGUAGES = {
    "en": ("eng", "English"),
    "fr": ("fra", "Français"),
    "es": ("spa", "Español"),
    "de": ("deu", "Deutsch"),
}


def subtitle_options(sidecars, first_input):
    inputs = []
    streams = ["-c:s", "mov_text"]
    for index, (language, path) in enumerate(sidecars.items()):
        code, name = SUBTITLE_LANGUAGES.get(language, ("und", language))
        inputs.extend(["-i", path])
        streams.extend([
            "-map", f"{first_input + index}:s:0",
            f"-metadata:s:s:{index}", f"language={code}",
            f"-metadata:s:s:{index}", f"handler_name={name}",
            f"-disposition:s:{index}", "default" if language == "en" else "0",
        ])
    return inputs, streams


def run(*command, capture=False):
    return subprocess.run(command, check=True, stdout=subprocess.PIPE if capture else None).stdout


def timestamp(milliseconds):
    seconds, fraction = divmod(milliseconds, 1_000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{fraction:03}"


def milliseconds(seconds):
    return round(Decimal(seconds) * 1_000)


async def synthesize(cues, voice, rate, work):
    limit = asyncio.Semaphore(3)

    async def create_clip(index, cue):
        async with limit:
            for attempt in range(3):
                try:
                    path = work / f"{index}.mp3"
                    await edge_tts.Communicate(cue["en"], voice, rate=rate).save(str(path))
                    return path
                except (edge_tts.exceptions.EdgeTTSException, TimeoutError, OSError):
                    if attempt == 2:
                        raise
                    await asyncio.sleep(2 ** attempt)

    return await asyncio.gather(*(create_clip(index, cue) for index, cue in enumerate(cues)))


def decode(clip, speed=1):
    return run(
        "ffmpeg", "-v", "error", "-i", clip, "-af", f"atempo={speed:.6f}",
        "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le", "-", capture=True,
    )


def write_narration(path, starts, last_end, clips):
    ends = []
    position = 0
    with wave.open(str(path), "wb") as track:
        track.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        for index, (start, clip) in enumerate(zip(starts, clips, strict=True)):
            window_end = starts[index + 1] if index + 1 < len(starts) else last_end
            max_samples = (window_end - start - 100) * SAMPLE_RATE // 1_000
            audio = decode(clip)
            if len(audio) // 2 > max_samples:
                speed = (len(audio) // 2) / max_samples * 1.02
                if speed > 1.18:
                    raise ValueError(f"Cue {index + 1} needs a shorter script or more screen time")
                audio = decode(clip, speed)
            if len(audio) // 2 > max_samples:
                raise ValueError(f"Cue {index + 1} exceeds its window")
            start_sample = start * SAMPLE_RATE // 1_000
            track.writeframesraw(bytes((start_sample - position) * 2))
            track.writeframesraw(audio)
            position = start_sample + len(audio) // 2
            ends.append(round(position * 1_000 / SAMPLE_RATE))
        track.writeframesraw(bytes((last_end * SAMPLE_RATE // 1_000 - position) * 2))
    return ends


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("script", type=Path, help="UTF-8 TSV with start (seconds), en, and translation columns")
    parser.add_argument("output", type=Path)
    parser.add_argument("--voice", default="en-US-AriaNeural")
    parser.add_argument("--rate", default="+0%")
    parser.add_argument("--crop-bottom", type=int, default=0, help="Remove a legacy caption strip in pixels")
    args = parser.parse_args()
    with args.script.open(encoding="utf-8", newline="") as source:
        reader = csv.DictReader(source, delimiter="\t")
        languages = [column for column in reader.fieldnames or [] if column != "start"]
        cues = list(reader)
    if "en" not in languages or not cues or any(not cue.get(lang) for cue in cues for lang in languages):
        parser.error("Provide English narration and a translation for each language in every cue")

    starts = [milliseconds(cue["start"]) for cue in cues]
    duration = milliseconds(run(
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", args.video, capture=True,
    ).decode().strip())
    if starts[0] < 0 or any(b - a <= 100 for a, b in zip(starts, starts[1:] + [duration])):
        parser.error("Cue times must be increasing and inside the video")
    if args.crop_bottom < 0 or args.crop_bottom % 2:
        parser.error("--crop-bottom must be a nonnegative even number")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="narration-", dir=args.output.parent) as temp:
        work = Path(temp)
        clips = asyncio.run(synthesize(cues, args.voice, args.rate, work))
        narration = work / "narration.wav"
        ends = write_narration(narration, starts, duration, clips)
        video_options = ["-c:v", "copy"]
        if args.crop_bottom:
            video_options = ["-vf", f"crop=iw:ih-{args.crop_bottom}:0:0", "-c:v", "libx264",
                             "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p"]
        sidecars = {}
        for lang in languages:
            subtitles = []
            for index, (cue, start, end) in enumerate(zip(cues, starts, ends, strict=True), 1):
                line = textwrap.fill(cue[lang], width=52, break_long_words=False, break_on_hyphens=False)
                subtitles.append(f"{index}\n{timestamp(start)} --> {timestamp(end)}\n{line}\n\n")
            sidecar = args.output.with_suffix(f".{lang}.srt")
            (work / sidecar.name).write_text("".join(subtitles), encoding="utf-8")
            sidecars[lang] = work / sidecar.name
        out = work / args.output.name
        subtitle_inputs, subtitle_streams = subtitle_options(sidecars, first_input=2)
        run("ffmpeg", "-v", "error", "-i", args.video, "-i", narration, *subtitle_inputs,
            "-map", "0:v:0", "-map", "1:a:0", *video_options,
            "-af", "loudnorm=I=-16:LRA=7:TP=-1.5", "-ar", "48000",
            "-c:a", "aac", "-b:a", "128k", "-metadata:s:a:0", "language=eng",
            *subtitle_streams, "-movflags", "+faststart", out)
        for sidecar in sidecars.values():
            sidecar.replace(args.output.parent / sidecar.name)
        out.replace(args.output)


if __name__ == "__main__":
    main()
