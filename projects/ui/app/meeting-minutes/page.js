"use client";

import { ClipboardList } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorNotice, Markdown, ResponseStatus } from "@/components/studio-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { readNdjson } from "@/lib/ndjson";
import { VoicePrompt } from "./voice-prompt";

const API_URL = (
  process.env.NEXT_PUBLIC_MEETING_MINUTES_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");

function timestamp(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = String(Math.floor(seconds % 60)).padStart(2, "0");
  return `${String(minutes).padStart(2, "0")}:${remainder}`;
}

export default function MeetingMinutesPage() {
  const [audio, setAudio] = useState(null);
  const [recording, setRecording] = useState(null);
  const [status, setStatus] = useState("");
  const [transcript, setTranscript] = useState(null);
  const [minutes, setMinutes] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState("minutes");
  const fileInput = useRef(null);
  const capture = useRef(null);
  const activeRequest = useRef(null);
  const busy = status === "Transcribing audio…" || status === "Writing minutes…";
  const previewUrl = audio?.previewUrl;

  useEffect(() => () => {
    const stream = capture.current?.stream;
    capture.current = null;
    stream?.getTracks().forEach((track) => track.stop());
    activeRequest.current?.abort();
    activeRequest.current = null;
  }, []);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError("Microphone recording is unavailable. You can upload an audio file.");
      return;
    }

    if (capture.current || activeRequest.current) return;
    const input = {};
    capture.current = input;
    setRecording({ label: "Opening microphone…" });
    setError("");

    function releaseMicrophone() {
      input.stream?.getTracks().forEach((track) => track.stop());
      if (capture.current !== input) return false;
      capture.current = null;
      setRecording(null);
      return true;
    }

    try {
      input.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (capture.current !== input) {
        releaseMicrophone();
        return;
      }

      const recorder = new MediaRecorder(input.stream);
      const chunks = [];
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.onstop = () => {
        const duration = input.duration ?? (performance.now() - input.startedAt) / 1000;
        if (!releaseMicrophone()) return;
        if (!chunks.length) {
          setError("No audio was recorded. Try again or upload an audio file.");
          return;
        }
        const type = recorder.mimeType || chunks[0].type;
        const extension = type.split(/[\/;]/)[1] || "webm";
        fileInput.current.value = "";
        const file = new File(chunks, `meeting-recording.${extension}`, { type });
        setAudio({ file, duration, previewUrl: URL.createObjectURL(file) });
      };
      recorder.onerror = () => {
        if (releaseMicrophone()) setError("Recording failed. Try again or upload an audio file.");
      };
      recorder.start();
      input.recorder = recorder;
      input.startedAt = performance.now();
      setRecording({ label: "Recording…", startedAt: input.startedAt, stream: input.stream });
    } catch {
      if (releaseMicrophone()) {
        setError("Could not access the microphone. Check browser permissions or upload an audio file.");
      }
    }
  }

  function stopRecording() {
    const input = capture.current;
    if (input?.recorder?.state !== "recording") return;
    input.duration = (performance.now() - input.startedAt) / 1000;
    setRecording({ label: "Finishing recording…" });
    input.recorder.stop();
  }

  async function generateMinutes(event) {
    event.preventDefault();
    if (!audio || capture.current || activeRequest.current) return;

    const request = new AbortController();
    activeRequest.current = request;
    setStatus("Transcribing audio…");
    setError("");
    setTranscript(null);
    setMinutes("");
    setTab("minutes");

    const body = new FormData();
    body.append("audio_file", audio.file);

    try {
      const response = await fetch(`${API_URL}/meeting-minutes`, {
        method: "POST",
        headers: { Accept: "application/x-ndjson" },
        body,
        signal: request.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(
          typeof data?.detail === "string" ? data.detail : "Could not process this audio.",
        );
      }
      if (!response.body || !response.headers.get("content-type")?.includes("application/x-ndjson")) {
        throw new Error("The API did not return a meeting minutes stream.");
      }

      let output = "";
      let complete = false;
      for await (const event of readNdjson(response.body)) {
        if (event.error) throw new Error(event.error);
        if (event.transcript) {
          setTranscript({ segments: event.transcript, language: event.language });
          setStatus("Writing minutes…");
        }
        if (event.content) {
          output += event.content;
          setMinutes(output);
        }
        if (event.done) complete = true;
      }
      if (!complete) throw new Error("The response ended early. Try generating the minutes again.");
      if (!output.trim()) throw new Error("Ollama returned no minutes. Try generating them again.");
      setStatus("Minutes ready");
    } catch (failure) {
      if (activeRequest.current !== request) return;
      setStatus(request.signal.aborted ? "Generation stopped" : "");
      if (!request.signal.aborted) {
        setError(failure instanceof TypeError
          ? "Could not reach the meeting minutes API. Check that FastAPI is running."
          : failure.message);
      }
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }

  return (
    <main className="grid h-full min-w-0 overflow-y-auto bg-muted/40 md:grid-cols-[17rem_minmax(0,1fr)] md:overflow-hidden lg:grid-cols-[19rem_minmax(0,1fr)]">
      <section aria-labelledby="audio-heading" className="border-b bg-background p-5 md:overflow-y-auto md:border-r md:border-b-0 md:p-6">
        <h2 id="audio-heading" className="text-base font-semibold">Meeting audio</h2>
        <form onSubmit={generateMinutes} className="mt-5 grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="meeting-audio-file">Upload audio</Label>
            <Input
              ref={fileInput}
              id="meeting-audio-file"
              type="file"
              accept="audio/*,.webm,.mp4"
              className="h-11 file:h-8"
              disabled={busy || Boolean(recording)}
              onChange={(event) => {
                const file = event.target.files[0];
                setAudio(file ? { file } : null);
                setError("");
              }}
            />
          </div>
          <VoicePrompt
            recording={recording}
            audio={audio}
            disabled={busy}
            onStart={startRecording}
            onStop={stopRecording}
          />
          {audio && !audio.previewUrl && (
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              Selected: {audio.file.name}
            </p>
          )}
          <Button type="submit" className="h-11" disabled={!audio || busy || Boolean(recording)}>
            Generate minutes
          </Button>
          {busy && (
            <Button type="button" variant="outline" className="h-11" onClick={() => activeRequest.current?.abort()}>
              Stop generation
            </Button>
          )}
          <ErrorNotice>{error}</ErrorNotice>
        </form>
      </section>

      <section aria-label="Meeting results" className="min-w-0 md:overflow-y-auto">
        <Tabs value={tab} onValueChange={setTab} className="mx-auto max-w-4xl gap-4 p-5 md:p-6 lg:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList aria-label="Meeting results" variant="line">
              <TabsTrigger className="min-h-11" value="minutes">Minutes</TabsTrigger>
              <TabsTrigger className="min-h-11" value="transcript">Transcript</TabsTrigger>
            </TabsList>
            {status && <ResponseStatus active={busy}>{status}</ResponseStatus>}
          </div>
          <TabsContent value="minutes" className="min-w-0 rounded-xl border bg-card p-5 sm:p-8">
            {minutes ? (
              <Markdown>{minutes}</Markdown>
            ) : (
              <div className="grid gap-2 text-sm text-muted-foreground">
                <ClipboardList className="size-5" aria-hidden="true" />
                <p>Summary, decisions, and action items will appear here.</p>
              </div>
            )}
          </TabsContent>
          <TabsContent value="transcript" className="min-w-0 rounded-xl border bg-card p-5 sm:p-8">
            {transcript ? (
              <ol className="divide-y">
                {transcript.segments.map(({ start, end, text }, index) => (
                  <li key={index} className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3">
                    <span className="text-xs leading-6 font-mono text-muted-foreground">
                      {timestamp(start)}–{timestamp(end)}
                    </span>
                    <p lang={transcript.language} className="text-sm leading-6 wrap-anywhere">{text}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">The timestamped transcript will appear here.</p>
            )}
          </TabsContent>
        </Tabs>
      </section>
    </main>
  );
}
