# Code generator API

This FastAPI service converts source snippets and runs supported languages in
local Docker containers.

## Start the API

Run this command from `projects/code-generator` with Ollama available and Docker
Desktop running:

```powershell
uv run fastapi dev main.py
```

The API listens on port 8000. The UI uses `http://localhost:8000` unless
`NEXT_PUBLIC_CODE_GENERATOR_API_BASE_URL` is set in `projects/ui/.env.local`.
The API currently permits the UI origin `http://localhost:3000`.

## Convert code

`POST /generate_code` accepts JSON with `code`, `source_language`, and
`language`. The response is plain text and streams as the model produces code.
The model is selected in this API's server configuration.

## Run code

`POST /execute_code` accepts `{ "code": "...", "language": "Python" }` and
returns `stdout`, `stderr`, `exit_code`, `execution_time_ms`, `timed_out`,
`output_limited`, and `success`.

The first run for a language downloads its runner image. Docker must be running
and able to download that image. Code runs with no network, a read only source
mount and root filesystem, no Linux capabilities, a non root user, one CPU,
512 MB of memory, a 15 second limit, and bounded output. Code that reads stdin
is not supported. Execution is available for Python, JavaScript, TypeScript,
Java, C, C++, Go, Rust, Ruby, PHP, and Bash. TypeScript uses Node's built in
type transformation; it does not type check programs or load `tsconfig.json`
settings.

The API host needs access to Docker Engine. For local development, start Docker
Desktop before using the Run controls in the UI. Keep this API on localhost; the
runner is intended for local development, not a public multi user service.
