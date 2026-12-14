"use client";

import { useEffect, useRef, useState } from "react";
import { AlignLeft, Check, Code2, Copy, Loader2, Play, Plus, Square, Trash2 } from "lucide-react";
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
  "C",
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
  "JSON",
  "HTML",
  "CSS",
  "Markdown",
  "YAML",
  "GraphQL",
];

const RUNNABLE_LANGUAGES = new Set([
  "Python", "JavaScript", "TypeScript", "Java", "C", "C++", "Go", "Rust", "Ruby", "PHP", "Bash",
]);

const FORMATTERS = {
  JavaScript: { parser: "babel", plugins: ["babel", "estree"] },
  TypeScript: { parser: "typescript", plugins: ["typescript", "estree"] },
  JSON: { parser: "json", plugins: ["babel", "estree"] },
  HTML: { parser: "html", plugins: ["html"] },
  CSS: { parser: "css", plugins: ["postcss"] },
  Markdown: { parser: "markdown", plugins: ["markdown"] },
  YAML: { parser: "yaml", plugins: ["yaml"] },
  GraphQL: { parser: "graphql", plugins: ["graphql"] },
};

const PRETTIER_PLUGIN_IMPORTS = {
  babel: () => import("prettier/plugins/babel"),
  estree: () => import("prettier/plugins/estree"),
  typescript: () => import("prettier/plugins/typescript"),
  html: () => import("prettier/plugins/html"),
  postcss: () => import("prettier/plugins/postcss"),
  markdown: () => import("prettier/plugins/markdown"),
  yaml: () => import("prettier/plugins/yaml"),
  graphql: () => import("prettier/plugins/graphql"),
};

const RUNNER_HELP = "Python, JavaScript, TypeScript, Java, C, C++, Go, Rust, Ruby, PHP, and Bash";
const FORMAT_HELP = "JavaScript, TypeScript, JSON, HTML, CSS, Markdown, YAML, and GraphQL";

async function formatSource(code, language) {
  const formatter = FORMATTERS[language];
  if (!formatter) {
    throw new Error("Formatting is available for JavaScript, TypeScript, JSON, HTML, CSS, Markdown, YAML, and GraphQL.");
  }

  const prettier = await import("prettier/standalone");
  const plugins = await Promise.all(formatter.plugins.map((name) => PRETTIER_PLUGIN_IMPORTS[name]()));
  return prettier.format(code, { parser: formatter.parser, plugins });
}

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

function ExecutionConsole({ result, running, language }) {
  if (!result && !running) return null;

  return (
    <section className="code-execution-console" aria-label={`${language || "Code"} run results`} aria-busy={running}>
      <header className="code-execution-header">
        <h3>Run results</h3>
        {running ? (
          <span className="code-run-status" role="status"><Loader2 className="animate-spin" aria-hidden="true" /> Running {language}…</span>
        ) : result.error ? (
          <span className="code-run-status is-error" role="status">Could not run</span>
        ) : (
          <span className={`code-run-status ${result.success ? "is-success" : "is-error"}`} role="status">
            {result.timed_out ? "Timed out" : result.output_limited ? "Output limit reached" : `Exit ${result.exit_code}`}
            {` · ${result.execution_time_ms} ms`}
          </span>
        )}
      </header>
      {result?.error ? (
        <p className="code-execution-error">{result.error}</p>
      ) : result && (
        <div className="code-execution-content">
          {result.stdout ? <pre aria-label="Program output">{result.stdout}</pre> : <p>No output from this run.</p>}
          {result.stderr && <pre className="code-execution-stderr" aria-label="Program errors">{result.stderr}</pre>}
        </div>
      )}
    </section>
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
  const [inputLanguage, setInputLanguage] = useState("");
  const [language, setLanguage] = useState("");
  const [output, setOutput] = useState("");
  const [outputLanguage, setOutputLanguage] = useState("");
  const [status, setStatus] = useState("");
  const [formatting, setFormatting] = useState("");
  const [runningPane, setRunningPane] = useState("");
  const [executionResults, setExecutionResults] = useState({ input: null, output: null });
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const activeRequest = useRef(null);
  const executionRequest = useRef(null);
  const nextSnippetId = useRef(1);
  const pendingFocusId = useRef(null);
  const snippetInputs = useRef(new Map());
  const busy = status === "Connecting to the code generator…" || status === "Streaming converted code…";
  const sourceCode = snippets.map(({ code }) => code).filter((code) => code.trim()).join("\n\n");
  const controlsBusy = busy || Boolean(formatting) || Boolean(runningPane);

  useEffect(() => {
    const id = pendingFocusId.current;
    if (id == null) return;
    pendingFocusId.current = null;
    snippetInputs.current.get(id)?.focus();
  }, [snippets]);

  useEffect(() => () => {
    activeRequest.current?.abort();
    activeRequest.current = null;
    executionRequest.current?.abort();
    executionRequest.current = null;
  }, []);

  function updateSnippet(id, code) {
    setError("");
    setExecutionResults((current) => ({ ...current, input: null }));
    setSnippets((current) => current.map((snippet) => (
      snippet.id === id ? { ...snippet, code } : snippet
    )));
  }

  function addSnippet() {
    setError("");
    setExecutionResults((current) => ({ ...current, input: null }));
    const id = nextSnippetId.current++;
    pendingFocusId.current = id;
    setSnippets((current) => [...current, { id, code: "" }]);
  }

  function removeSnippet(id) {
    setError("");
    setExecutionResults((current) => ({ ...current, input: null }));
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

  async function formatInput() {
    if (!sourceCode) {
      setError("Paste code into a snippet before formatting it.");
      return;
    }
    if (!inputLanguage) {
      setError("Choose the input language before formatting the snippets.");
      return;
    }
    setFormatting("input");
    setError("");
    try {
      const formatted = await Promise.all(snippets.map((snippet) => (
        snippet.code.trim() ? formatSource(snippet.code, inputLanguage) : snippet.code
      )));
      setSnippets((current) => current.map((snippet, index) => ({ ...snippet, code: formatted[index] })));
      setExecutionResults((current) => ({ ...current, input: null }));
    } catch (failure) {
      setError(failure.message || "Could not format the input code.");
    } finally {
      setFormatting("");
    }
  }

  async function formatOutput() {
    if (!output) return;
    if (!(outputLanguage || language)) {
      setError("Choose the output language before formatting the converted code.");
      return;
    }
    setFormatting("output");
    setError("");
    try {
      setOutput(await formatSource(output, outputLanguage || language));
      setExecutionResults((current) => ({ ...current, output: null }));
    } catch (failure) {
      setError(failure.message || "Could not format the converted code.");
    } finally {
      setFormatting("");
    }
  }

  async function runCode(pane) {
    const code = pane === "input" ? sourceCode : output;
    const selectedLanguage = pane === "input" ? inputLanguage : outputLanguage || language;
    if (!code.trim() || !selectedLanguage || runningPane) return;

    const request = new AbortController();
    executionRequest.current = request;
    setRunningPane(pane);
    setError("");
    setExecutionResults((current) => ({ ...current, [pane]: null }));

    try {
      const response = await fetch(`${API_URL}/execute_code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ code, language: selectedLanguage }),
        signal: request.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(typeof result?.detail === "string" ? result.detail : "The code runner could not run this snippet.");
      }
      setExecutionResults((current) => ({ ...current, [pane]: result }));
    } catch (failure) {
      if (request.signal.aborted) return;
      setExecutionResults((current) => ({
        ...current,
        [pane]: {
          error: failure instanceof TypeError
            ? "Could not reach the local Docker runner. Check that the code generator API and Docker are running."
            : failure.message,
        },
      }));
    } finally {
      if (executionRequest.current === request) executionRequest.current = null;
      setRunningPane("");
    }
  }

  async function generate(event) {
    event.preventDefault();
    if (activeRequest.current || controlsBusy) return;

    const code = sourceCode;
    if (!code) {
      setError("Paste code into at least one snippet before converting it.");
      return;
    }
    if (!language) {
      setError("Choose the programming language for the converted code.");
      return;
    }
    if (!inputLanguage) {
      setError("Choose the input programming language.");
      return;
    }

    const request = new AbortController();
    activeRequest.current = request;
    setOutput("");
    setOutputLanguage(language);
    setExecutionResults((current) => ({ ...current, output: null }));
    setError("");
    setCopied(false);
    setStatus("Connecting to the code generator…");

    try {
      const response = await fetch(`${API_URL}/generate_code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/plain" },
        body: JSON.stringify({ code, language, source_language: inputLanguage }),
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
              <Label htmlFor="input-language">Input language</Label>
              <Select value={inputLanguage} onValueChange={(value) => {
                setInputLanguage(value);
                setError("");
                setExecutionResults((current) => ({ ...current, input: null }));
              }} disabled={controlsBusy}>
                <SelectTrigger id="input-language" className="code-language-select">
                  <SelectValue placeholder="Select input" />
                </SelectTrigger>
                <SelectContent position="popper" align="end" collisionPadding={16}>
                  {LANGUAGES.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="code-language-field">
              <Label htmlFor="target-language">Convert to</Label>
              <Select value={language} onValueChange={(value) => {
                setLanguage(value);
                setExecutionResults((current) => ({ ...current, output: null }));
                setError("");
              }} disabled={controlsBusy}>
                <SelectTrigger id="target-language" className="code-language-select">
                  <SelectValue placeholder="Choose target" />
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
              <Button type="submit" className="code-action-button" disabled={controlsBusy || !sourceCode || !inputLanguage || !language}>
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
              <div className="code-pane-actions">
                <Button type="button" variant="outline" className="code-tool-button" disabled={controlsBusy} onClick={formatInput}>
                  {formatting === "input" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <AlignLeft aria-hidden="true" />}
                  {formatting === "input" ? "Formatting" : "Format"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="code-tool-button"
                  disabled={controlsBusy || !sourceCode || !RUNNABLE_LANGUAGES.has(inputLanguage)}
                  title={RUNNABLE_LANGUAGES.has(inputLanguage) ? "Run source code in the Docker sandbox" : `Run supports ${RUNNER_HELP}`}
                  aria-describedby="source-run-help"
                  onClick={() => runCode("input")}
                >
                  {runningPane === "input" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
                  {runningPane === "input" ? "Running" : "Run input"}
                </Button>
                <Button type="button" variant="outline" className="code-tool-button" disabled={controlsBusy} onClick={addSnippet}>
                  <Plus aria-hidden="true" /> Add snippet
                </Button>
              </div>
            </header>
            <div className="code-snippet-list">
              {snippets.map((snippet, index) => (
                <div className="code-snippet-row" key={snippet.id}>
                  <SnippetEditor
                    snippet={snippet}
                    index={index}
                    disabled={controlsBusy}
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
                      disabled={controlsBusy}
                      aria-label={`Remove code snippet ${index + 1}`}
                      onClick={() => removeSnippet(snippet.id)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <ExecutionConsole
              result={executionResults.input}
              running={runningPane === "input"}
              language={inputLanguage}
            />
            <footer className="code-pane-footer">
              <span id="source-run-help">Run supports {RUNNER_HELP}.</span>
              <span>Format supports {FORMAT_HELP}.</span>
              <span><kbd>Ctrl</kbd> + <kbd>Enter</kbd> to convert</span>
            </footer>
          </section>

          <section className="code-pane code-output-pane" aria-labelledby="output-heading">
            <header className="code-pane-header">
              <div className="code-pane-heading">
                <h2 id="output-heading">Converted output</h2>
                {status && <ResponseStatus active={busy}>{status}</ResponseStatus>}
              </div>
              <div className="code-pane-actions">
                <Button type="button" variant="outline" className="code-tool-button" disabled={controlsBusy || !output} onClick={formatOutput}>
                  {formatting === "output" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <AlignLeft aria-hidden="true" />}
                  {formatting === "output" ? "Formatting" : "Format"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="code-tool-button"
                  disabled={controlsBusy || !output || !RUNNABLE_LANGUAGES.has(outputLanguage || language)}
                  title={RUNNABLE_LANGUAGES.has(outputLanguage || language) ? "Run converted code in the Docker sandbox" : `Run supports ${RUNNER_HELP}`}
                  aria-describedby="output-run-help"
                  onClick={() => runCode("output")}
                >
                  {runningPane === "output" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
                  {runningPane === "output" ? "Running" : "Run output"}
                </Button>
                <Button type="button" variant="outline" className="code-tool-button" disabled={!output || busy} onClick={copyOutput}>
                  {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </header>
            <CodeOutput value={output} streaming={busy} />
            <ExecutionConsole
              result={executionResults.output}
              running={runningPane === "output"}
              language={outputLanguage || language}
            />
            <footer className="code-pane-footer code-output-footer">
              <span>{(outputLanguage || language)
                ? `Target language · ${outputLanguage || language}`
                : "Choose a target language to begin"}</span>
              <span id="output-run-help">Run supports {RUNNER_HELP}. Format supports {FORMAT_HELP}.</span>
            </footer>
          </section>
        </div>
      </form>
    </main>
  );
}
