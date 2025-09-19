import fetch from "node-fetch";

const responseCache = new Map();
const CACHE_DURATION = 10 * 60 * 1000; // 10 minutes

// Fetch wrapper with retries
async function fetchWithRetry(url, options = {}, retries = 3, delayMs = 2000) {
    for (let i = 0; i < retries; i++) {
        try {
            const response = await fetch(url, options);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            return response;
        } catch (err) {
            console.warn(`⚠️ Network issue on attempt ${i + 1}/${retries}:`, err.message);
            if (i === retries - 1) throw err;
            await new Promise(r => setTimeout(r, delayMs * Math.pow(2, i))); // exponential backoff
        }
    }
}

// Cache helpers
function getCacheKey(model, apiKeySnippet, query, context) {
    return `${model}:${apiKeySnippet}:${query.slice(0, 100)}:${context.slice(0, 100)}`;
}
function getCachedResponse(cacheKey) {
    const cached = responseCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
        console.log("📦 Serving cached response");
        return cached.data;
    }
    responseCache.delete(cacheKey);
    return null;
}
function setCachedResponse(cacheKey, data) {
    responseCache.set(cacheKey, { data, timestamp: Date.now() });
}

// Main LLM caller
export const callLLM = async (model, apiKey, query, context) => {
    try {
        const cacheKey = getCacheKey(model, apiKey.slice(-8), query, context);
        const cached = getCachedResponse(cacheKey);
        if (cached) return cached;

        const lowerModel = model.toLowerCase();

        // 🔹 OpenAI models
        if (lowerModel.includes("gpt") || lowerModel.includes("o1")) {
            const allowedModels = [
                "gpt-4o-mini", "gpt-4o", "gpt-4-turbo", "gpt-3.5-turbo",
                "o1-mini", "o1-preview"
            ];
            const safeModel = allowedModels.includes(model) ? model : "gpt-4o-mini";

            const messages = [
                {
                    role: "system",
                    content: "You are a knowledgeable assistant. Provide accurate, concise, and well-structured responses based on the given context."
                },
                {
                    role: "user",
                    content: `Question: ${query}\n\nContext: ${context}\n\nPlease provide a comprehensive answer based on the context provided.`
                }
            ];

            if (safeModel.startsWith("o1")) {
                messages.shift();
                messages[0].content = `You are a knowledgeable assistant. ${messages[0].content}`;
            }

            const response = await fetchWithRetry(
                "https://api.openai.com/v1/chat/completions",
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${apiKey}`,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        model: safeModel,
                        messages,
                        max_tokens: safeModel.startsWith("o1") ? undefined : 1000,
                        temperature: 0.7
                    })
                }
            );

            const data = await response.json();
            if (data.error) {
                console.error("OpenAI Error:", data.error);
                return `❌ OpenAI Error: ${data.error.message}`;
            }

            const result = data.choices?.[0]?.message?.content || "No response from OpenAI.";
            setCachedResponse(cacheKey, result);
            return result;
        }

        // 🔹 Anthropic Claude
        if (lowerModel.includes("claude")) {
            const allowedModels = [
                "claude-3-5-sonnet-20241022", "claude-3-opus-20240229",
                "claude-3-sonnet-20240229", "claude-3-haiku-20240307"
            ];
            const safeModel = allowedModels.includes(model) ? model : "claude-3-haiku-20240307";

            const response = await fetchWithRetry(
                "https://api.anthropic.com/v1/messages",
                {
                    method: "POST",
                    headers: {
                        "x-api-key": apiKey,
                        "Content-Type": "application/json",
                        "anthropic-version": "2023-06-01"
                    },
                    body: JSON.stringify({
                        model: safeModel,
                        max_tokens: 1000,
                        messages: [{
                            role: "user",
                            content: `Question: ${query}\n\nContext: ${context}\n\nPlease provide a comprehensive answer based on the context provided.`
                        }]
                    })
                }
            );

            const data = await response.json();
            if (data.error) {
                console.error("Claude Error:", data.error);
                return `❌ Claude Error: ${data.error.message}`;
            }

            const result = data.content?.[0]?.text || "No response from Claude.";
            setCachedResponse(cacheKey, result);
            return result;
        }

        // 🔹 Gemini
        if (lowerModel.includes("gemini")) {
            const allowedModels = ["gemini-1.5-pro", "gemini-1.5-flash", "gemini-pro"];
            const safeModel = allowedModels.includes(model) ? model : "gemini-1.5-flash";

            const response = await fetchWithRetry(
                `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent?key=${apiKey}`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        contents: [{
                            parts: [{
                                text: `Question: ${query}\n\nContext: ${context}\n\nPlease provide a comprehensive answer based on the context provided.`
                            }]
                        }],
                        generationConfig: {
                            maxOutputTokens: 1000,
                            temperature: 0.7
                        }
                    })
                }
            );

            const data = await response.json();
            if (data.error) {
                console.error("Gemini Error:", data.error);
                return `❌ Gemini Error: ${data.error.message}`;
            }

            const result = data.candidates?.[0]?.content?.parts?.[0]?.text || "No response from Gemini.";
            setCachedResponse(cacheKey, result);
            return result;
        }

        // 🔹 Groq
        if (lowerModel.includes("groq") || lowerModel.includes("llama") || lowerModel.includes("mixtral")) {
            const groqModels = {
                "groq-llama3-70b": "llama3-70b-8192",
                "groq-llama3-8b": "llama3-8b-8192",
                "groq-mixtral": "mixtral-8x7b-32768",
                "groq-gemma-7b": "gemma-7b-it",
                "llama3-70b-8192": "llama3-70b-8192",
                "llama3-8b-8192": "llama3-8b-8192",
                "mixtral-8x7b-32768": "mixtral-8x7b-32768"
            };
            const safeModel = groqModels[model] || groqModels[lowerModel] || "llama3-70b-8192";
            console.log(`🟢 Using Groq model: ${safeModel}`);

            const response = await fetchWithRetry(
                "https://api.groq.com/openai/v1/chat/completions",
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${apiKey}`,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        model: safeModel,
                        messages: [
                            {
                                role: "system",
                                content: "You are a knowledgeable assistant. Provide accurate, concise, and well-structured responses based on the given context."
                            },
                            {
                                role: "user",
                                content: `Question: ${query}\n\nContext: ${context}\n\nPlease provide a comprehensive answer based on the context provided.`
                            }
                        ],
                        max_tokens: 1000,
                        temperature: 0.7
                    })
                }
            );

            const data = await response.json();
            if (data.error) {
                console.error("Groq Error:", data.error);
                return `❌ Groq Error: ${data.error.message}`;
            }

            const result = data.choices?.[0]?.message?.content || "No response from Groq.";
            setCachedResponse(cacheKey, result);
            return result;
        }

        return "❌ Unsupported model. Supported: GPT, Claude, Gemini, Groq/Llama models";
    } catch (err) {
        console.error("LLM Error:", err.message, err.stack);
        return `❌ Error while calling LLM API: ${err.message}`;
    }
};

// Cleanup old cache
setInterval(() => {
    const now = Date.now();
    for (const [key, value] of responseCache.entries()) {
        if (now - value.timestamp > CACHE_DURATION) {
            responseCache.delete(key);
        }
    }
}, CACHE_DURATION);
