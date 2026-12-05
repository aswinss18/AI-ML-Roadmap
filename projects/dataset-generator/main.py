from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from openai import OpenAI
from typing import List, Dict




class requestBody(BaseModel):
    prompt: str
    number_of_samples: int
    fields: Dict[str, str|List[str]|int|float|bool|Dict[str, str|List[str]|int|float|bool]]
    model: str

class responseBody(BaseModel):
    data: List[Dict[str, str|List[str]|int|float|bool|Dict[str, str|List[str]|int|float|bool]]]


app=FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["localhost:3000"],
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

@app.post("/generate-dataset", response_model=responseBody)
def generate(request: requestBody):
    try:
        prompt = request.prompt
        number_of_samples = request.number_of_samples
        fields = request.fields
        model = request.model

        response = client.chat.completions.create(
                   model=model,
              messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": prompt}
        ],
        n=number_of_samples,
        response_format=responseBody
          )



        return StreamingResponse(response, media_type="application/json")  

    except Exception as e:
        return {"error": str(e)}
    finally:
        client.close()
