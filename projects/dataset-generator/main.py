import json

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

def batch_options(request: requestBody, count: int, previous: list):
    prompt = (
        f"{request.prompt}\n"
        f"Generate exactly {count} new records. "
        f"Use these fields and descriptions: {json.dumps(request.fields)}. "
        'Return one JSON object with the records in a "data" array. '
        f"Avoid repeating these recent records: {json.dumps(previous)}."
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


def parse_batch(content, count):
    try:
        dataset = responseBody.model_validate_json(content or "")
    except ValidationError as exc:
        raise HTTPException(502, "Ollama returned an invalid dataset.") from exc

    if not dataset.data:
        raise HTTPException(502, "Ollama returned no records.")
    return dataset.data[:count]


MODEL_ERROR = "Could not generate data with the selected Ollama model."
NDJSON = "application/x-ndjson"


def generate_batch(request: requestBody, count: int, previous: list):
    try:
        response = client.chat.completions.create(**batch_options(request, count, previous))
    except APIError as exc:
        raise HTTPException(502, MODEL_ERROR) from exc
    content = response.choices[0].message.content if response.choices else None
    return parse_batch(content, count)


def stream_dataset(request: requestBody, batch_size: int):
    sent = 0
    batch = []
    try:
        while sent < request.number_of_samples:
            count = min(batch_size, request.number_of_samples - sent)
            chunks = []
            with client.chat.completions.create(
                **batch_options(request, count, batch), stream=True
            ) as response:
                for chunk in response:
                    if chunk.choices and (content := chunk.choices[0].delta.content):
                        chunks.append(content)
                        yield json.dumps({"delta": content}, ensure_ascii=False) + "\n"

            batch = parse_batch("".join(chunks), count)
            sent += len(batch)
            yield json.dumps({"data": batch}, ensure_ascii=False) + "\n"
    except (APIError, HTTPException) as exc:
        yield json.dumps({"error": exc.detail if isinstance(exc, HTTPException) else MODEL_ERROR}) + "\n"
        return

    yield '{"done":true}\n'


@app.post(
    "/generate-dataset",
    response_model=responseBody,
    responses={200: {"content": {NDJSON: {"schema": {"type": "string"}}}}},
)
def generate(request: requestBody, http_request: Request):
    batch_size = 5
    headers = {"Vary": "Accept"}
    if http_request.headers.get("accept", "").strip().lower() == NDJSON:
        return StreamingResponse(
            stream_dataset(request, batch_size),
            media_type=NDJSON,
            headers=headers,
        )

    first_batch = generate_batch(request, min(batch_size, request.number_of_samples), [])

    def batches():
        batch = first_batch
        sent = len(batch)
        yield batch

        while sent < request.number_of_samples:
            count = min(batch_size, request.number_of_samples - sent)
            batch = generate_batch(request, count, batch)
            sent += len(batch)
            yield batch

    def stream():
        separator = '{"data":['
        try:
            for batch in batches():
                yield separator + ",".join(json.dumps(row, ensure_ascii=False) for row in batch)
                separator = ","
        except HTTPException as exc:
            yield '],"error":' + json.dumps(exc.detail) + '}'
            return
        yield ']}'

    return StreamingResponse(
        stream(),
        media_type="application/json",
        headers=headers,
    )
