import asyncio
import json
import os
import re
import tempfile
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi import Request
from pydantic import BaseModel, Field
from openai import APIError, OpenAI

app=FastAPI()

cors_origins = [
    "http://localhost:3000"
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
model = "mimo-v2.6:9b"

RUN_TIMEOUT_SECONDS = 15
RUN_OUTPUT_LIMIT_BYTES = 64 * 1024
RUN_MAX_CODE_LENGTH = 50_000
RUN_MEMORY_LIMIT = "512m"
RUN_MAX_CONCURRENT = 2

RUNNERS = {
    "Python": {"image": "python:3.14-alpine", "file": "main.py", "command": ["python", "/workspace/main.py"]},
    "JavaScript": {"image": "node:24-alpine", "file": "main.js", "command": ["node", "/workspace/main.js"]},
    "TypeScript": {"image": "node:24-alpine", "file": "main.ts", "command": ["node", "--experimental-transform-types", "/workspace/main.ts"]},
    "Java": {"image": "eclipse-temurin:21-jdk-alpine", "file": "Main.java", "command": ["java", "/workspace/Main.java"]},
    "C": {"image": "gcc:15", "file": "main.c", "command": ["sh", "-c", "gcc -std=c17 -O0 /workspace/main.c -o /tmp/code && /tmp/code"]},
    "C++": {"image": "gcc:15", "file": "main.cpp", "command": ["sh", "-c", "g++ -std=c++20 -O0 /workspace/main.cpp -o /tmp/code && /tmp/code"]},
    "Go": {"image": "golang:1.27-alpine", "file": "main.go", "command": ["go", "run", "/workspace/main.go"], "environment": ["GOCACHE=/tmp/go-cache", "GOMODCACHE=/tmp/go-mod-cache"]},
    "Rust": {"image": "rust:1-alpine", "file": "main.rs", "command": ["sh", "-c", "rustc /workspace/main.rs -o /tmp/code && /tmp/code"]},
    "Ruby": {"image": "ruby:4.0-alpine", "file": "main.rb", "command": ["ruby", "/workspace/main.rb"]},
    "PHP": {"image": "php:8.5-cli-alpine", "file": "main.php", "command": ["php", "/workspace/main.php"]},
    "Bash": {"image": "bash:5.2", "file": "main.sh", "command": ["bash", "/workspace/main.sh"]},
}

run_semaphore = asyncio.Semaphore(RUN_MAX_CONCURRENT)
image_locks = {}

client = OpenAI(base_url="http://localhost:11434/v1", api_key="YOUR_API_KEY")


class CodeGenerationRequest(BaseModel):
    code: str = Field(..., description="The code to convert from")
    language: str = Field(..., description="The target programming language")
    source_language: str = Field(default="auto-detect", description="The programming language of the source code")


class CodeExecutionRequest(BaseModel):
    code: str = Field(..., min_length=1, max_length=RUN_MAX_CODE_LENGTH)
    language: str = Field(..., min_length=1, max_length=32)


async def docker_command(*arguments, timeout_seconds=15):
    try:
        process = await asyncio.create_subprocess_exec(
            "docker",
            *arguments,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError as error:
        raise HTTPException(status_code=503, detail="Docker is not installed on the code generator API host.") from error

    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout_seconds)
    except asyncio.TimeoutError:
        process.kill()
        await process.wait()
        raise HTTPException(status_code=503, detail="Docker did not finish preparing the isolated runner in time.")

    return process.returncode, stdout.decode("utf-8", errors="replace"), stderr.decode("utf-8", errors="replace")


async def require_docker_engine():
    result, _, _ = await docker_command("info", "--format", "{{.ServerVersion}}", timeout_seconds=10)
    if result != 0:
        raise HTTPException(status_code=503, detail="Docker Engine is unavailable. Start Docker Desktop and try again.")


async def ensure_runner_image(image):
    lock = image_locks.setdefault(image, asyncio.Lock())
    async with lock:
        result, _, _ = await docker_command("image", "inspect", "--format", "{{.Id}}", image)
        if result == 0:
            return

        result, _, error = await docker_command("pull", image, timeout_seconds=300)
        if result != 0:
            detail = error.strip() or f"Could not download runner image {image}."
            raise HTTPException(status_code=503, detail=detail[:500])


async def read_limited_output(stream, exceeded_limit):
    remaining = RUN_OUTPUT_LIMIT_BYTES
    content = bytearray()
    while chunk := await stream.read(4096):
        if len(chunk) > remaining:
            exceeded_limit.set()
        if remaining:
            content.extend(chunk[:remaining])
            remaining -= min(len(chunk), remaining)
    return content.decode("utf-8", errors="replace")


async def stop_runner_container(name, process):
    try:
        killer = await asyncio.create_subprocess_exec(
            "docker", "kill", name,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        await asyncio.wait_for(killer.wait(), timeout=3)
    except (FileNotFoundError, asyncio.TimeoutError):
        pass

    if process.returncode is None:
        try:
            await asyncio.wait_for(process.wait(), timeout=3)
        except asyncio.TimeoutError:
            process.kill()
            await process.wait()


async def execute_in_docker(code, runner):
    image = runner["image"]
    container_name = f"code-runner-{uuid.uuid4().hex}"

    with tempfile.TemporaryDirectory(prefix="code-generator-") as source_directory:
        os.chmod(source_directory, 0o755)
        source_path = Path(source_directory) / runner["file"]
        source_path.write_text(code, encoding="utf-8")
        os.chmod(source_path, 0o644)

        command = [
            "run", "--rm", "--pull=never", f"--name={container_name}",
            "--network=none", f"--memory={RUN_MEMORY_LIMIT}", f"--memory-swap={RUN_MEMORY_LIMIT}",
            "--cpus=1", "--pids-limit=64", "--read-only", "--cap-drop=ALL",
            "--security-opt=no-new-privileges:true", "--user=65534:65534",
            "--tmpfs=/tmp:rw,nosuid,nodev,mode=1777,size=128m", "--shm-size=16m",
            "--ulimit=nofile=64:64", "--log-driver=none", "--workdir=/workspace", "--env=HOME=/tmp",
            "--mount", f"type=bind,source={source_directory},target=/workspace,readonly",
        ]
        command.extend(f"--env={value}" for value in runner.get("environment", []))
        command.extend([image, *runner["command"]])

        try:
            process = await asyncio.create_subprocess_exec(
                "docker", *command,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except FileNotFoundError as error:
            raise HTTPException(status_code=503, detail="Docker is not installed on the code generator API host.") from error

        exceeded_limit = asyncio.Event()
        stdout_task = asyncio.create_task(read_limited_output(process.stdout, exceeded_limit))
        stderr_task = asyncio.create_task(read_limited_output(process.stderr, exceeded_limit))
        wait_task = asyncio.create_task(process.wait())
        started_at = time.perf_counter()
        deadline = started_at + RUN_TIMEOUT_SECONDS
        finished_at = started_at
        timed_out = False
        output_limited = False

        try:
            while not wait_task.done():
                if exceeded_limit.is_set():
                    output_limited = True
                    break
                remaining = deadline - time.perf_counter()
                if remaining <= 0:
                    timed_out = True
                    break
                try:
                    await asyncio.wait_for(asyncio.shield(wait_task), timeout=min(0.1, remaining))
                except asyncio.TimeoutError:
                    continue

            finished_at = time.perf_counter()
            if timed_out or output_limited:
                await stop_runner_container(container_name, process)
            exit_code = await wait_task
            stdout, stderr = await asyncio.gather(stdout_task, stderr_task)
        except BaseException:
            await stop_runner_container(container_name, process)
            for task in (stdout_task, stderr_task, wait_task):
                if not task.done():
                    task.cancel()
            await asyncio.gather(stdout_task, stderr_task, wait_task, return_exceptions=True)
            raise

        output_limited = output_limited or exceeded_limit.is_set()
        if timed_out:
            stderr = f"{stderr}\nExecution stopped after {RUN_TIMEOUT_SECONDS} seconds.".strip()
        if output_limited:
            stderr = f"{stderr}\nOutput was stopped after reaching the size limit.".strip()

        return {
            "stdout": stdout,
            "stderr": stderr,
            "exit_code": exit_code,
            "execution_time_ms": round((finished_at - started_at) * 1000),
            "timed_out": timed_out,
            "output_limited": output_limited,
            "success": exit_code == 0 and not timed_out and not output_limited,
        }

@app.get("/")
async def root():
    return {"message": "Hello World"}

@app.post("/execute_code")
async def execute_code(request: CodeExecutionRequest):
    if not request.code.strip():
        raise HTTPException(status_code=422, detail="Paste code before running it.")

    runner = RUNNERS.get(request.language)
    if not runner:
        supported = ", ".join(RUNNERS)
        raise HTTPException(
            status_code=422,
            detail=f"Local execution supports {supported}.",
        )

    async with run_semaphore:
        await require_docker_engine()
        await ensure_runner_image(runner["image"])
        return await execute_in_docker(request.code, runner)

@app.post("/generate_code")
async def generate_code(request: Request):
    try:
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        # Tolerate raw newlines in the code string from clients that build JSON
        # without escaping multiline source code.
        raw_body = (await request.body()).decode("utf-8")
        match = re.fullmatch(
            r'\s*\{\s*"code"\s*:\s*"(.*)"\s*,\s*"language"\s*:\s*("(?:\\.|[^"\\])*")\s*\}\s*',
            raw_body,
            re.DOTALL,
        )
        if not match:
            raise HTTPException(status_code=422, detail="Invalid JSON request body")
        code = re.sub(
            r"[\x00-\x1f]",
            lambda char: f"\\u{ord(char.group()):04x}",
            match.group(1),
        )
        try:
            payload = json.loads(
                '{"code":"' + code + '","language":' + match.group(2) + '}'
            )
        except json.JSONDecodeError:
            raise HTTPException(status_code=422, detail="Invalid JSON request body")

    try:
        code_request = CodeGenerationRequest(**payload)
    except Exception:
        raise HTTPException(status_code=422, detail="Expected code and language fields")

    prompt = (
        f"Convert the following {code_request.source_language} code to high performance "
        f"{code_request.language}:\n\n{code_request.code}\n\n"
        "Output only the code without any explanation or comments or header or footer text."
    )

    try:
        response = client.responses.create(
            model=model,
            input=prompt,
            max_output_tokens=500,
            temperature=0.5,
            stream=True,
        )

        def stream_code():
            try:
                for event in response:
                    if event.type == "response.output_text.delta":
                        yield event.delta
            finally:
                response.close()

        return StreamingResponse(
            stream_code(),
            media_type="text/plain"
        )
    except APIError as e:
        raise HTTPException(status_code=500, detail=f"OpenAI API error: {str(e)}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Unexpected error: {str(e)}")
