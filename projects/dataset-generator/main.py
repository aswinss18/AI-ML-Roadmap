import json
from collections import deque

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError
from openai import APIError, OpenAI
from typing import List, Dict




class requestBody(BaseModel):
    prompt: str
    number_of_samples: int = Field(gt=0)
    fields: Dict[str, str|List[str]|int|float|bool|Dict[str, str|List[str]|int|float|bool]]
    model: str

class responseBody(BaseModel):
    data: List[Dict[str, str|List[str]|int|float|bool|Dict[str, str|List[str]|int|float|bool]]]


app=FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

client = OpenAI(base_url="http://localhost:11434/v1", api_key="ollama")

SYSTEM_PROMPT = "You are a helpful assistant that generates datasets based on the given prompt and fields. Stricltly follow the response structure what the prompt asks for. Do not add any extra information or explanations. Only provide the requested data requested number of Data in the specified format."



@app.get("/")
def root():
    return {"message": "Hello World"}


@app.get("/models")
def get_models():
    models = client.models.list()
    return {"models": [model.id for model in models.data]}

def batch_options(request: requestBody, count: int, previous):
    prompt = (
        f"{request.prompt}\n"
        f"Generate {count} distinct new records. "
        f"Use these fields and descriptions: {json.dumps(request.fields)}. "
        'Return one JSON object with the records in a "data" array. '
        "Use a wider variety of valid values if the obvious ones are already used. "
        "If the prompt asks for real entities, do not invent any. "
        f"Exclude these previously accepted records: [{','.join(previous)}]."
    )
    return {
        "model": request.model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
        "response_format": {"type": "json_object"},
        "reasoning_effort": "none",
    }


def parse_batch(content):
    try:
        dataset = responseBody.model_validate_json(content or "")
    except ValidationError as exc:
        raise HTTPException(502, "Ollama returned an invalid dataset.") from exc

    return dataset.data


MODEL_ERROR = "Could not generate data with the selected Ollama model."
NDJSON = "application/x-ndjson"
BATCH_SIZE = 5
MAX_EMPTY_BATCHES = 4


def batch_chunks(request, count, previous, stream_tokens):
    options = batch_options(request, count, previous)
    try:
        if stream_tokens:
            with client.chat.completions.create(**options, stream=True) as response:
                for chunk in response:
                    if chunk.choices and (content := chunk.choices[0].delta.content):
                        yield content
            return

        response = client.chat.completions.create(**options)
        if response.choices and (content := response.choices[0].message.content):
            yield content
    except APIError as exc:
        raise HTTPException(502, MODEL_ERROR) from exc


def comparable_value(value):
    if isinstance(value, str):
        return " ".join(value.split()).casefold()
    if isinstance(value, dict):
        return {key: comparable_value(item) for key, item in value.items()}
    if isinstance(value, list):
        return [comparable_value(item) for item in value]
    return value


def recent_records(records):
    remaining = 5000
    context = []
    for row in reversed(records):
        remaining -= len(row) + 1
        if remaining >= 0:
            context.append(row)
        else:
            break
    return reversed(context)


def dataset_events(request: requestBody, *, stream_tokens: bool):
    seen = set()
    recent = deque(maxlen=50)
    empty_batches = 0

    while len(seen) < request.number_of_samples:
        remaining = request.number_of_samples - len(seen)
        count = min(BATCH_SIZE, remaining + empty_batches)
        chunks = []
        for content in batch_chunks(request, count, recent_records(recent), stream_tokens):
            chunks.append(content)
            if stream_tokens:
                yield {"delta": content}

        accepted = []
        for row in parse_batch("".join(chunks)):
            key = json.dumps(comparable_value(row), sort_keys=True, ensure_ascii=False)
            if key in seen:
                continue
            seen.add(key)
            accepted.append(row)
            recent.append(json.dumps(row, ensure_ascii=False, separators=(",", ":")))
            if len(accepted) == remaining:
                break

        if accepted or stream_tokens:
            yield {"data": accepted}

        empty_batches = 0 if accepted else empty_batches + 1
        if empty_batches >= MAX_EMPTY_BATCHES:
            raise HTTPException(
                502,
                f"Generated {len(seen)} of {request.number_of_samples} unique records. "
                "The model could not produce more without repeating rows.",
            )


def stream_dataset(request: requestBody):
    try:
        for event in dataset_events(request, stream_tokens=True):
            yield json.dumps(event, ensure_ascii=False) + "\n"
    except HTTPException as exc:
        yield json.dumps({"error": exc.detail}) + "\n"
        return

    yield '{"done":true}\n'


@app.post(
    "/generate-dataset",
    response_model=responseBody,
    responses={200: {"content": {NDJSON: {"schema": {"type": "string"}}}}},
)
def generate(request: requestBody, http_request: Request):
    headers = {"Vary": "Accept"}
    if http_request.headers.get("accept", "").strip().lower() == NDJSON:
        return StreamingResponse(
            stream_dataset(request),
            media_type=NDJSON,
            headers=headers,
        )

    events = dataset_events(request, stream_tokens=False)
    first_batch = next(events)["data"]

    def stream():
        yield '{"data":[' + ",".join(json.dumps(row, ensure_ascii=False) for row in first_batch)
        try:
            for event in events:
                yield "," + ",".join(json.dumps(row, ensure_ascii=False) for row in event["data"])
        except HTTPException as exc:
            yield '],"error":' + json.dumps(exc.detail) + '}'
            return
        yield ']}'

    return StreamingResponse(
        stream(),
        media_type="application/json",
        headers=headers,
    )
