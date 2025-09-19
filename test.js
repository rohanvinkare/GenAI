// directLLMTest.js
// Minimal Express server to directly query LLM APIs (OpenAI, Gemini, Claude, etc.) with no Wikipedia/news/context
// Usage: node directLLMTest.js

import express from "express";
import fetch from "node-fetch";

const app = express();
app.use(express.json({ limit: "2mb" }));

// Direct LLM call utility
async function callDirectLLM(model, apiKey, query) {
    const lowerModel = model.toLowerCase();

    // OpenAI (GPT, O1)
    if (lowerModel.includes("gpt") || lowerModel.includes("o1")) {
        const allowedModels = [
            "gpt-4o-mini", "gpt-4o", "gpt-4-turbo", "gpt-3.5-turbo",
            "o1-mini", "o1-preview"
        ];
        const safeModel = allowedModels.includes(model) ? model : "gpt-4o-mini";
        const messages = [
            { role: "user", content: query }
        ];

        const response = await fetch(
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
                    max_tokens: 1000,
                    temperature: 0.7
                })
            }
        );
        const data = await response.json();
        if (data.error) return `❌ OpenAI Error: ${data.error.message}`;
        return data.choices?.[0]?.message?.content || "No response from OpenAI.";
    }

    // Anthropic Claude
    if (lowerModel.includes("claude")) {
        const allowedModels = [
            "claude-3-5-sonnet-20241022", "claude-3-opus-20240229",
            "claude-3-sonnet-20240229", "claude-3-haiku-20240307"
        ];
        const safeModel = allowedModels.includes(model) ? model : "claude-3-haiku-20240307";
        const response = await fetch(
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
                        content: query
                    }]
                })
            }
        );
        const data = await response.json();
        if (data.error) return `❌ Claude Error: ${data.error.message}`;
        return data.content?.[0]?.text || "No response from Claude.";
    }

    // Gemini
    if (lowerModel.includes("gemini")) {
        const allowedModels = ["gemini-1.5-pro", "gemini-1.5-flash", "gemini-pro"];
        const safeModel = allowedModels.includes(model) ? model : "gemini-1.5-flash";
        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent?key=${apiKey}`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    contents: [{
                        parts: [{ text: query }]
                    }],
                    generationConfig: {
                        maxOutputTokens: 1000,
                        temperature: 0.7
                    }
                })
            }
        );
        const data = await response.json();
        if (data.error) return `❌ Gemini Error: ${data.error.message}`;
        return data.candidates?.[0]?.content?.parts?.[0]?.text || "No response from Gemini.";
    }

    // Groq etc. can be added here as needed

    return "❌ Unsupported model. Supported: GPT, Claude, Gemini models";
}

// Direct LLM route
app.post("/api/v1/direct-ask", async (req, res) => {
    try {
        const { query, model, apiKey } = req.body;
        if (!query?.trim()) return res.status(400).json({ error: "Query is required and cannot be empty" });
        if (!model?.trim()) return res.status(400).json({ error: "Model is required" });
        if (!apiKey?.trim()) return res.status(400).json({ error: "API key is required" });

        const answer = await callDirectLLM(model, apiKey, query);
        res.json({ query, model, answer });
    } catch (err) {
        res.status(500).json({
            error: "Internal Server Error",
            details: process.env.NODE_ENV === "development" ? err.message : undefined
        });
    }
});

// Simple health check
app.get("/health", (req, res) => {
    res.json({ status: "OK", time: new Date().toISOString() });
});

// Start server
const PORT = process.env.PORT || 4001;
app.listen(PORT, () => {
    console.log(`
🚀 Direct LLM Test Server Started!
POST http://localhost:${PORT}/api/v1/direct-ask
`);
});
