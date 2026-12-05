"use client";

import { Mic, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const WAVEFORM_BARS = 28;

function Duration({ seconds, live }) {
  const wholeSeconds = Math.floor(seconds);
  const minutes = String(Math.floor(wholeSeconds / 60)).padStart(2, "0");
  const remainder = String(wholeSeconds % 60).padStart(2, "0");

  return (
    <time
      role={live ? "timer" : undefined}
      dateTime={`PT${wholeSeconds}S`}
      className="font-mono text-sm tabular-nums"
    >
      <span className="sr-only">Recording duration </span>
      {minutes}:{remainder}
    </time>
  );
}

function LiveRecording({ stream, startedAt }) {
  const [duration, setDuration] = useState(0);
  const [levels, setLevels] = useState(() => Array(WAVEFORM_BARS).fill(0));

  useEffect(() => {
    let context;
    let analyser;
    let samples;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      context = new AudioContext();
      const node = context.createAnalyser();
      node.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(node);
      analyser = node;
      samples = new Float32Array(node.fftSize);
      void context.resume().catch(() => {});
    } catch {
      // The timer still works if the browser cannot measure microphone levels.
    }

    const interval = window.setInterval(() => {
      setDuration(Math.floor((performance.now() - startedAt) / 1000));
      if (!analyser || context.state !== "running") return;

      analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      setLevels((previous) => [...previous.slice(1), Math.min(1, peak * 3)]);
    }, 80);

    return () => {
      window.clearInterval(interval);
      if (context) void context.close().catch(() => {});
    };
  }, [startedAt, stream]);

  return (
    <div className="grid gap-2 px-1">
      <div className="flex items-center justify-between gap-2">
        <span role="status" className="flex items-center gap-2 font-medium">
          <span className="size-2 rounded-full bg-destructive motion-safe:animate-pulse" aria-hidden="true" />
          Recording
        </span>
        <Duration seconds={duration} live />
      </div>
      <div
        aria-hidden="true"
        data-slot="recording-waveform"
        className="flex h-9 items-center justify-between gap-px px-1"
      >
        {levels.map((level, index) => (
          <span
            key={index}
            className="h-full w-0.5 shrink-0 rounded-full bg-foreground motion-safe:transition-transform motion-safe:duration-75"
            style={{
              opacity: 0.35 + (index / (WAVEFORM_BARS - 1)) * 0.4,
              transform: `scaleY(${0.08 + level * 0.92})`,
            }}
          />
        ))}
      </div>
    </div>
  );
}

export function VoicePrompt({ recording, audio, disabled, onStart, onStop }) {
  const active = recording?.label === "Recording…";
  const ready = !recording && audio?.previewUrl;

  return (
    <Card size="sm" className="gap-3 bg-muted/30 px-3">
      {active && <LiveRecording stream={recording.stream} startedAt={recording.startedAt} />}
      {ready && (
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2 px-1">
            <span role="status" className="font-medium">Recording ready</span>
            <Duration seconds={audio.duration} />
          </div>
          <audio
            aria-label="Recording playback"
            className="h-10 w-full min-w-0"
            src={audio.previewUrl}
            controls
            preload="metadata"
          />
        </div>
      )}
      <Button
        type="button"
        variant={active ? "destructive" : "outline"}
        className="h-11"
        disabled={disabled || Boolean(recording && !active)}
        onClick={active ? onStop : onStart}
      >
        {active ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
        {active ? "Stop recording" : recording?.label || (ready ? "Record again" : "Record audio")}
      </Button>
    </Card>
  );
}
