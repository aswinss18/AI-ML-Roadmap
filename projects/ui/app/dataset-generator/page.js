"use client";

import { Download, Plus, Square, Table2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorNotice, ModelSelect, ResponseStatus } from "@/components/studio-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { getDefaultModel } from "@/lib/models";
import { readNdjson } from "@/lib/ndjson";

const API_URL = (
  process.env.NEXT_PUBLIC_DATASET_GENERATOR_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");
const NDJSON = "application/x-ndjson";

function downloadDataset(rows) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ data: rows }, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "dataset.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function JsonPreview({ rows, draft }) {
  const preview = useRef(null);
  const follow = useRef(true);
  const completed = JSON.stringify({ data: rows }, null, 2);
  const arrayStart = /"data"\s*:\s*\[/.exec(draft);
  let text = completed;
  if (draft && !rows.length) {
    text = draft;
  } else if (arrayStart) {
    const tail = draft.slice(arrayStart.index + arrayStart[0].length).trimStart();
    const prefix = completed.slice(0, completed.lastIndexOf("]")).trimEnd();
    text = tail.startsWith("]") ? completed : `${prefix},\n    ${tail}`;
  }

  useEffect(() => {
    const element = preview.current;
    if (follow.current) element.scrollTop = element.scrollHeight;
  }, [text]);

  return (
    <pre
      ref={preview}
      role="region"
      aria-label="JSON output"
      tabIndex={0}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        follow.current = scrollHeight - scrollTop - clientHeight < 32;
      }}
      className="max-h-[60dvh] min-h-48 overflow-auto rounded-xl border bg-card p-4 font-mono text-sm leading-6 focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
    >
      <code>{text}</code>
    </pre>
  );
}

function DatasetTable({ columns, rows }) {
  return (
    <div
      role="region"
      aria-label="Dataset records"
      tabIndex={0}
      className="overflow-x-auto rounded-xl border bg-card focus-visible:ring-2 focus-visible:ring-ring"
    >
      <table className="w-full min-w-max border-collapse text-left text-sm">
        <thead className="bg-muted/60">
          <tr>
            <th scope="col" className="px-4 py-3 text-xs font-medium text-muted-foreground">#</th>
            {columns.map((column) => (
              <th key={column} scope="col" className="px-4 py-3 font-medium">{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t align-top">
              <th scope="row" className="px-4 py-3 font-normal tabular-nums text-muted-foreground">
                {index + 1}
              </th>
              {columns.map((column) => {
                const value = Object.hasOwn(row, column) ? row[column] : null;
                return (
                  <td key={column} className="max-w-xs px-4 py-3 [overflow-wrap:anywhere]">
                    {value == null ? "—" : typeof value === "string" ? value : JSON.stringify(value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DatasetGeneratorPage() {
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState("5");
  const [fields, setFields] = useState([{ id: 0, name: "", description: "" }]);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState("");
  const [modelStatus, setModelStatus] = useState("loading");
  const [modelAttempt, setModelAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const nextFieldId = useRef(1);
  const activeRequest = useRef(null);
  const busy = status === "Generating";
  const rows = result?.rows ?? [];

  useEffect(() => {
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort("timeout"), 15000);
    async function loadModels() {
      try {
        const response = await fetch(`${API_URL}/models`, { signal: request.signal });
        if (!response.ok) throw new Error("Model request failed");
        const data = await response.json();
        if (!Array.isArray(data.models)) throw new Error("Invalid model list");
        if (request.signal.aborted) return;
        const available = [...new Set(data.models.filter((item) => typeof item === "string" && item.trim()))];
        setModels(available);
        setModel(getDefaultModel(available));
        setModelStatus(available.length ? "ready" : "empty");
      } catch {
        if (!request.signal.aborted || request.signal.reason === "timeout") setModelStatus("error");
      } finally {
        clearTimeout(timeout);
      }
    }
    loadModels();
    return () => {
      request.abort();
      clearTimeout(timeout);
    };
  }, [modelAttempt]);

  useEffect(() => () => {
    activeRequest.current?.abort();
    activeRequest.current = null;
  }, []);

  function updateField(id, key, value) {
    setFields((current) => current.map((field) => field.id === id ? { ...field, [key]: value } : field));
  }

  async function generate(event) {
    event.preventDefault();
    if (!model || activeRequest.current) return;

    const entries = fields.map(({ name, description }) => [name.trim(), description.trim()]);
    const columns = entries.map(([name]) => name);
    const target = Number(count);
    if (!prompt.trim() || columns.some((name) => !name) || entries.some(([, description]) => !description)) {
      setError("Enter a prompt, a name, and a description for each field.");
      return;
    }
    if (new Set(columns).size !== columns.length) {
      setError("Give each field a unique name.");
      return;
    }
    if (!Number.isSafeInteger(target) || target < 1) {
      setError("Enter a positive whole number of records.");
      return;
    }

    const request = new AbortController();
    activeRequest.current = request;
    setResult({ target, columns, rows: [] });
    setDraft("");
    setError("");
    setStatus("Generating");

    try {
      const response = await fetch(`${API_URL}/generate-dataset`, {
        method: "POST",
        headers: { Accept: NDJSON, "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: prompt.trim(),
          number_of_samples: target,
          fields: Object.fromEntries(entries),
          model,
        }),
        signal: request.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(typeof data?.detail === "string" ? data.detail : "Could not generate the dataset.");
      }
      if (!response.body || !response.headers.get("content-type")?.includes(NDJSON)) {
        throw new Error("The dataset API did not return a record stream.");
      }

      let received = 0;
      let complete = false;
      for await (const event of readNdjson(response.body)) {
        if (event.error) throw new Error(event.error);
        if (typeof event.delta === "string") {
          setDraft((current) => current + event.delta);
          continue;
        }
        if (event.done) {
          complete = true;
          break;
        }
        if (!Array.isArray(event.data)) throw new Error("The dataset API returned an invalid batch.");
        received += event.data.length;
        setDraft("");
        setResult((current) => ({
          ...current,
          columns: [...new Set([...current.columns, ...event.data.flatMap(Object.keys)])],
          rows: [...current.rows, ...event.data],
        }));
      }
      if (!complete || received !== target) throw new Error("The response ended before all records arrived.");
      setStatus("Dataset ready");
    } catch (failure) {
      if (activeRequest.current !== request) return;
      setDraft("");
      setStatus(request.signal.aborted ? "Generation stopped" : "Generation failed");
      if (!request.signal.aborted) {
        setError(failure instanceof TypeError
          ? "Could not reach the dataset API. Check that FastAPI is running."
          : failure.message);
      }
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }

  return (
    <main className="grid h-full min-w-0 overflow-y-auto bg-muted/40 md:grid-cols-[21rem_minmax(0,1fr)] md:overflow-hidden lg:grid-cols-[23rem_minmax(0,1fr)]">
      <section aria-labelledby="setup-heading" className="min-w-0 border-b bg-background p-5 md:overflow-y-auto md:border-r md:border-b-0 md:p-6">
        <h2 id="setup-heading" className="text-base font-semibold">Dataset setup</h2>
        <form className="mt-5 grid gap-5" onSubmit={generate}>
          <div className="grid gap-2">
            <Label htmlFor="dataset-prompt">Prompt</Label>
            <Textarea
              id="dataset-prompt"
              required
              placeholder="Generate sample inventory for a home appliance store"
              className="min-h-24 max-h-48"
              disabled={busy}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] items-end gap-3">
            <ModelSelect
              id="dataset-model"
              label="Model"
              models={models}
              value={model}
              onValueChange={setModel}
              disabled={busy || modelStatus !== "ready"}
              loading={modelStatus === "loading"}
            />
            <div className="grid gap-2">
              <Label htmlFor="dataset-count">Records</Label>
              <Input id="dataset-count" type="number" min="1" step="1" required disabled={busy} value={count} onChange={(event) => setCount(event.target.value)} />
            </div>
          </div>
          {(modelStatus === "error" || modelStatus === "empty") && (
            <ErrorNotice
              title="Models unavailable"
              action={
                <Button variant="outline" type="button" onClick={() => {
                  setModelStatus("loading");
                  setModelAttempt((attempt) => attempt + 1);
                }}>
                  Refresh models
                </Button>
              }
            >
              {modelStatus === "empty" ? "Install a model in Ollama and refresh." : "Check that the dataset API and Ollama are running."}
            </ErrorNotice>
          )}
          <fieldset className="grid min-w-0 gap-2" disabled={busy}>
            <legend className="mb-2 text-sm font-medium">Fields</legend>
            <div aria-hidden="true" className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_2rem] gap-2 text-xs text-muted-foreground">
              <span>Name</span>
              <span>Description</span>
            </div>
            {fields.map(({ id, name, description }, index) => (
              <div key={id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_2rem] gap-2">
                <Input aria-label={`Field ${index + 1} name`} required placeholder="price" value={name} onChange={(event) => updateField(id, "name", event.target.value)} />
                <Input aria-label={`Field ${index + 1} description`} required placeholder="Number in rupees" value={description} onChange={(event) => updateField(id, "description", event.target.value)} />
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove field ${index + 1}`} disabled={fields.length === 1} onClick={() => setFields((current) => current.filter((field) => field.id !== id))}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" className="mt-1 justify-self-start" onClick={() => {
              const id = nextFieldId.current++;
              setFields((current) => [...current, { id, name: "", description: "" }]);
            }}>
              <Plus aria-hidden="true" /> Add field
            </Button>
          </fieldset>
          {busy ? (
            <Button type="button" variant="outline" className="h-11" onClick={() => activeRequest.current?.abort()}>
              <Square aria-hidden="true" /> Stop generation
            </Button>
          ) : (
            <Button type="submit" className="h-11" disabled={modelStatus !== "ready"}>Generate dataset</Button>
          )}
          <ErrorNotice>{error}</ErrorNotice>
        </form>
      </section>

      <section aria-labelledby="preview-heading" className="min-w-0 p-5 md:overflow-y-auto md:p-6 lg:p-8">
        <Tabs defaultValue="json" className="mx-auto max-w-6xl gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid min-w-0 gap-1">
              <h2 id="preview-heading" className="text-base font-semibold">Dataset preview</h2>
              {result && (
                <ResponseStatus active={busy}>{status} · {rows.length} of {result.target} records</ResponseStatus>
              )}
            </div>
            <Button type="button" variant="outline" disabled={busy || !rows.length} onClick={() => downloadDataset(rows)}>
              <Download aria-hidden="true" /> Download JSON
            </Button>
          </div>
          <TabsList variant="line" aria-label="Dataset view">
            <TabsTrigger value="json" className="min-h-9">JSON</TabsTrigger>
            <TabsTrigger value="table" className="min-h-9">Table</TabsTrigger>
          </TabsList>
          <TabsContent value="json" className="min-w-0">
            {rows.length || draft ? (
              <JsonPreview rows={rows} draft={draft} />
            ) : (
              <div className="grid min-h-48 place-items-center rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
                {busy ? "Waiting for the model…" : "The JSON response will appear here."}
              </div>
            )}
          </TabsContent>
          <TabsContent value="table" className="min-w-0">
            {rows.length ? (
              <DatasetTable columns={result.columns} rows={rows} />
            ) : (
              <div className="grid min-h-48 content-center justify-items-center gap-3 rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
                <Table2 className="size-5" aria-hidden="true" />
                <p>{busy ? "Waiting for completed records…" : "Generated records will appear here."}</p>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </section>
    </main>
  );
}
