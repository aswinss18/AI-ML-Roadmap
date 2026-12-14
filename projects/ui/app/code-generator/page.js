"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Code2, Copy, Loader2, Plus, Square, Trash2 } from "lucide-react";
import { ErrorNotice, ResponseStatus } from "@/components/studio-ui";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

const API_URL = (
  process.env.NEXT_PUBLIC_CODE_GENERATOR_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");

const LANGUAGES = [
  "Python",
  "JavaScript",
  "TypeScript",
  "Java",
  "C#",
  "C++",
  "Go",
  "Rust",
  "Ruby",
  "PHP",
  "Kotlin",
  "Swift",
  "SQL",
  "Bash",
];

function LineNumbers({ count, className, lineRef }) {
  return (
    <div ref={lineRef} aria-hidden="true" className={`code-line-numbers ${className}`}>
      {Array.from({ length: count }, (_, index) => (
        <span key={index}>{index + 1}</span>
      ))}
    </div>
  );
}

function SnippetEditor({ snippet, index, disabled, onChange, inputRef, onSubmit }) {
  const lineRef = useRef(null);
  const lineCount = Math.max(1, snippet.code.split("\n").length);

  return (
    <article className="code-snippet-card">
      <header className="code-snippet-header">
        <span className="code-file-dot" aria-hidden="true" />
        <h3>Code snippet {index + 1}</h3>
      </header>
      <div className="code-editor-surface">
        <LineNumbers count={lineCount} className="code-input-gutter" lineRef={lineRef} />
        <Label htmlFor={`source-code-${snippet.id}`} className="sr-only">
          Code snippet {index + 1}
        </Label>
        <Textarea
          ref={inputRef}
          id={`source-code-${snippet.id}`}
          className="code-editor-input"
          value={snippet.code}
          onChange={(event) => onChange(snippet.id, event.target.value)}
          onScroll={(event) => {
            if (lineRef.current) lineRef.current.scrollTop = event.currentTarget.scrollTop;
          }}
          onKeyDown={onSubmit}
          placeholder="Paste code here…"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          disabled={disabled}
        />
      </div>
    </article>
  );
}

function CodeOutput({ value, streaming }) {
  const outputRef = useRef(null);
  const lineRef = useRef(null);
  const followOutput = useRef(true);
  const lineCount = Math.max(1, value.split("\n").length);

  useEffect(() => {
    const output = outputRef.current;
    if (followOutput.current && output) {
      output.scrollTop = output.scrollHeight;
      if (lineRef.current) lineRef.current.scrollTop = output.scrollTop;
    }
  }, [value]);

  return (
    <div className="code-output-surface">
      <LineNumbers count={lineCount} className="code-output-gutter" lineRef={lineRef} />
      <pre
        ref={outputRef}
        className="code-output-text"
        aria-label="Generated code"
        tabIndex={0}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          followOutput.current = scrollHeight - scrollTop - clientHeight < 32;
          if (lineRef.current) lineRef.current.scrollTop = scrollTop;
        }}
        aria-busy={streaming}
      >
        <code>{value}</code>
      </pre>
      {!value && (
        <div className="code-output-empty">
          {streaming
            ? <Loader2 className="animate-spin" aria-hidden="true" />
            : <Code2 aria-hidden="true" />}
          <span>{streaming ? "Waiting for the first code chunk…" : "Converted code will appear here"}</span>
        </div>
      )}
    </div>
  );
}

async function getApiError(response) {
  let detail = "";
  const responseCopy = response.clone();
  try {
    const payload = await response.json();
    detail = payload?.detail;
  } catch {
    detail = await responseCopy.text().catch(() => "");
  }
  return typeof detail === "string" && detail.trim()
    ? detail
    : "The code generator could not complete this request.";
}

export default function CodeGeneratorPage() {
  const [snippets, setSnippets] = useState([{ id: 0, code: "" }]);
  const [language, setLanguage] = useState("");
  const [output, setOutput] = useState("");
  const [outputLanguage, setOutputLanguage] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const activeRequest = useRef(null);
  const nextSnippetId = useRef(1);
  const pendingFocusId = useRef(null);
  const snippetInputs = useRef(new Map());
  const busy = status === "Connecting to the code generator…" || status === "Streaming converted code…";

  useEffect(() => {
    const id = pendingFocusId.current;
    if (id == null) return;
    pendingFocusId.current = null;
    snippetInputs.current.get(id)?.focus();
  }, [snippets]);

  useEffect(() => () => {
    activeRequest.current?.abort();
    activeRequest.current = null;
  }, []);

  function updateSnippet(id, code) {
    setError("");
    setSnippets((current) => current.map((snippet) => (
      snippet.id === id ? { ...snippet, code } : snippet
    )));
  }

  function addSnippet() {
    setError("");
    const id = nextSnippetId.current++;
    pendingFocusId.current = id;
    setSnippets((current) => [...current, { id, code: "" }]);
  }

  function removeSnippet(id) {
    setError("");
    const index = snippets.findIndex((snippet) => snippet.id === id);
    const focusTarget = snippets[index + 1] ?? snippets[index - 1];
    pendingFocusId.current = focusTarget?.id ?? null;
    setSnippets((current) => current.filter((snippet) => snippet.id !== id));
    snippetInputs.current.delete(id);
  }

  function submitFromEditor(event) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  async function generate(event) {
    event.preventDefault();
    if (activeRequest.current) return;

    const code = snippets.map(({ code: source }) => source).filter((source) => source.trim()).join("\n\n");
    if (!code) {
      setError("Paste code into at least one snippet before converting it.");
      return;
    }
    if (!language) {
      setError("Choose the programming language for the converted code.");
      return;
    }

    const request = new AbortController();
    activeRequest.current = request;
    setOutput("");
    setOutputLanguage(language);
    setError("");
    setCopied(false);
    setStatus("Connecting to the code generator…");

    try {
      const response = await fetch(`${API_URL}/generate_code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/plain" },
        body: JSON.stringify({ code, language }),
        signal: request.signal,
      });

      if (!response.ok) throw new Error(await getApiError(response));
      if (!response.body) throw new Error("The code generator did not return a readable response stream.");

      setStatus("Streaming converted code…");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let generated = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        generated += decoder.decode(value, { stream: true });
        setOutput(generated);
      }

      generated += decoder.decode();
      if (generated) setOutput(generated);
      if (!generated.trim()) throw new Error("The code generator returned an empty response. Try again.");
      setStatus("Code ready");
    } catch (failure) {
      if (activeRequest.current !== request) return;
      if (request.signal.aborted) {
        setStatus("Generation stopped");
      } else {
        setStatus("Generation failed");
        setError(failure instanceof TypeError
          ? "Could not reach the code generator API. Check that FastAPI is running and that its CORS settings allow this UI."
          : failure.message);
      }
    } finally {
      if (activeRequest.current === request) activeRequest.current = null;
    }
  }

  async function copyOutput() {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
    } catch {
      setError("Copy is unavailable in this browser. Select the output and copy it instead.");
    }
  }

  return (
    <main className="code-generator-page">
      <form className="code-generator-form" onSubmit={generate}>
        <div className="code-generator-toolbar">
          <div className="code-generator-intro">
            <h2>Convert code between languages</h2>
            <p>Paste one or more snippets, choose a target language, and watch the result arrive.</p>
          </div>
          <div className="code-convert-controls">
            <div className="code-language-field">
              <Label htmlFor="target-language">Convert to</Label>
              <Select value={language} onValueChange={(value) => {
                setLanguage(value);
                setError("");
              }} disabled={busy}>
                <SelectTrigger id="target-language" className="code-language-select" aria-label="Target programming language">
                  <SelectValue placeholder="Choose language" />
                </SelectTrigger>
                <SelectContent position="popper" align="end" collisionPadding={16}>
                  {LANGUAGES.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {busy ? (
              <Button type="button" variant="outline" className="code-action-button" onClick={() => activeRequest.current?.abort()}>
                <Square aria-hidden="true" /> Stop
              </Button>
            ) : (
              <Button type="submit" className="code-action-button">
                <Code2 aria-hidden="true" /> Convert code
              </Button>
            )}
          </div>
        </div>

        {error && <ErrorNotice title="Code conversion needs attention">{error}</ErrorNotice>}

        <div className="code-workbench">
          <section className="code-pane code-source-pane" aria-labelledby="source-heading">
            <header className="code-pane-header">
              <div className="code-pane-heading">
                <h2 id="source-heading">Source snippets</h2>
                <span>{snippets.length} {snippets.length === 1 ? "snippet" : "snippets"}</span>
              </div>
              <Button type="button" variant="outline" className="code-add-button" disabled={busy} onClick={addSnippet}>
                <Plus aria-hidden="true" /> Add snippet
              </Button>
            </header>
            <div className="code-snippet-list">
              {snippets.map((snippet, index) => (
                <div className="code-snippet-row" key={snippet.id}>
                  <SnippetEditor
                    snippet={snippet}
                    index={index}
                    disabled={busy}
                    onChange={updateSnippet}
                    onSubmit={submitFromEditor}
                    inputRef={(element) => {
                      if (element) snippetInputs.current.set(snippet.id, element);
                      else snippetInputs.current.delete(snippet.id);
                    }}
                  />
                  {snippets.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="code-remove-button"
                      disabled={busy}
                      aria-label={`Remove code snippet ${index + 1}`}
                      onClick={() => removeSnippet(snippet.id)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <footer className="code-pane-footer">
              <span>Multiple snippets are sent together in order.</span>
              <span><kbd>Ctrl</kbd> + <kbd>Enter</kbd> to convert</span>
            </footer>
          </section>

          <section className="code-pane code-output-pane" aria-labelledby="output-heading">
            <header className="code-pane-header">
              <div className="code-pane-heading">
                <h2 id="output-heading">Converted output</h2>
                {status && <ResponseStatus active={busy}>{status}</ResponseStatus>}
              </div>
              <Button type="button" variant="outline" className="code-copy-button" disabled={!output} onClick={copyOutput}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? "Copied" : "Copy code"}
              </Button>
            </header>
            <CodeOutput value={output} streaming={busy} />
            <footer className="code-pane-footer code-output-footer">
              <span>{(outputLanguage || language)
                ? `Target language · ${outputLanguage || language}`
                : "Choose a target language to begin"}</span>
              <span>Output streams as the API responds</span>
            </footer>
          </section>
        </div>
      </form>
    </main>
  );
}
