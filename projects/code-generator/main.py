import json
import re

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

client = OpenAI(base_url="http://localhost:11434/v1", api_key="YOUR_API_KEY")


class CodeGenerationRequest(BaseModel):
    code: str = Field(..., description="The code to convert from")
    language: str = Field(..., description="The target programming language")

@app.get("/")
async def root():
    return {"message": "Hello World"}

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

    prompt = f"Convert the following code to high performance {code_request.language}:\n\n{code_request.code}, Output only the code without any explanation or comments or header or footer text"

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
