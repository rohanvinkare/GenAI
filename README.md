# Enhanced LLM Wikipedia Service

A focused Node.js service that augments any LLM with fresh, relevant Wikipedia context at request time. You send a question, the service performs live retrieval, builds a concise context, and then asks your chosen model (OpenAI, Anthropic, Google, Groq, or your local runtime) to answer grounded in that context.

## What this project does (not just how)
- Provides a single, simple API (`POST /api/v1/ask`) that works with many providers and local models.
- Performs live search and retrieval from Wikipedia and trending feeds so answers stay current and grounded.
- Optimizes/summarizes long context before asking the model to keep responses relevant and fast.
- Returns sources and timing so you can trust and measure results.

## Technologies used in generation
- **RAG (Retrieval‑Augmented Generation)**: Live retrieval from Wikipedia + light relevance ranking and optional summarization to construct the final context window.
- **Caching & resilience**: In‑memory caches for Wikipedia and model responses, plus retries with exponential backoff.
- **Security & production hardening**: Helmet, CORS, and rate limiting.
- **MCP readiness (Model Context Protocol)**: The service keeps provider calls and tools separated behind `services/llmService.js`, making it straightforward to expose this retrieval step as an MCP tool or to consume MCP tools for additional retrieval sources in the future.

## Model‑agnostic by design (cloud or local)
This service routes by model string and provider. Out of the box it supports:
- OpenAI (GPT / o1)
- Anthropic (Claude)
- Google (Gemini)
- Groq (OpenAI‑compatible: Llama/Mixtral)

You can point it at a local runtime with an OpenAI‑compatible API (e.g., LM Studio, Ollama via an OpenAI bridge, vLLM):
1. Run your local server, for example:
   - LM Studio: `http://localhost:1234/v1`
   - vLLM: `http://localhost:8000/v1`
2. Add a small adapter in `services/llmService.js` to send chat completions to your base URL and map your local model name (e.g., `llama3:latest`).
3. Call the API with your local model name and a dummy `apiKey` (if your runtime doesn’t require auth) or the actual key if it does.

Because the retrieval and context construction happen before the model call, “live search” works the same with local models: your local LLM receives the same high‑quality, up‑to‑date context as a cloud model.

### Example payloads
```bash
curl -X POST http://localhost:4000/api/v1/ask \
  -H "Content-Type: application/json" \
  -d '{
    "query": "Summarize the latest about quantum computing.",
    "model": "gpt-4o-mini",
    "apiKey": "YOUR_OPENAI_API_KEY"
  }'
```

Local (OpenAI‑compatible) example after adding a local adapter:
```bash
curl -X POST http://localhost:4000/api/v1/ask \
  -H "Content-Type: application/json" \
  -d '{
    "query": "Who is Alan Turing and why is he important?",
    "model": "llama3:latest",
    "apiKey": "sk-local-or-empty"
  }'
```

## Quick start
```bash
npm install
npm run dev   # or: npm start
```

Health and docs:
- `GET /health`
- `GET /` (JSON docs and supported models)

## Minimal setup and configuration
- Required per‑request body fields: `query`, `model`, `apiKey` (pass a placeholder for local runtimes that don’t need auth).
- Optional env:
  - `PORT` (default: 4000)
  - `NODE_ENV` (development | production)
  - `ALLOWED_ORIGINS` (CSV for CORS)

## Extend to “any model” in a few lines
1. Open `services/llmService.js`.
2. Add your provider branch (or reuse the OpenAI‑compatible one) with:
   - Base URL (e.g., `http://localhost:1234/v1/chat/completions`)
   - Model name mapping/allowlist
   - Headers (bearer token if required)
   - Body: messages[], temperature, max_tokens
3. Return the text content from the provider’s JSON response.

Tip: For OpenAI‑compatible servers (LM Studio, vLLM, many hosted runtimes), you mostly just change the base URL and allowed model names.

## Why this is useful
- Keep answers current without retraining: live retrieval minimizes hallucinations.
- Swap models freely: benchmark cost/latency/quality across providers or your own GPU box.
- Production‑ready defaults: caching, retries, limits, and structured responses help you ship faster.

## License
MIT
