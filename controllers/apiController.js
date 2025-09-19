import axios from "axios";
import * as cheerio from "cheerio";
import { callLLM } from "../services/llmService.js";


// Simple in-memory cache for Wikipedia content
const wikiCache = new Map();
const WIKI_CACHE_DURATION = 30 * 60 * 1000; // 30 minutes

// NLP-like entity extraction (simple keyword extraction)
function extractKeywords(query) {
    const stopWords = new Set([
        'what', 'who', 'where', 'when', 'why', 'how', 'is', 'are', 'was', 'were',
        'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
        'of', 'with', 'by', 'about', 'tell', 'me', 'explain', 'describe', 'their'
    ]);

    const correctedQuery = query
        .replace(/tehere/gi, 'their')
        .replace(/captians/gi, 'captains');

    const keywords = correctedQuery
        .toLowerCase()
        .replace(/[^\w\s]/g, ' ')
        .split(/\s+/)
        .filter(word => word.length > 2 && !stopWords.has(word))
        .slice(0, 8)
        .join(' ');

    return keywords || query;
}

function smartTruncate(text, maxChars = 4000) {
    if (!text || text.length <= maxChars) return text;

    const truncated = text.slice(0, maxChars);
    const lastParagraph = truncated.lastIndexOf('\n\n');
    const lastSentence = truncated.lastIndexOf('. ');

    if (lastParagraph > maxChars * 0.7) {
        return truncated.slice(0, lastParagraph) + '\n\n...';
    } else if (lastSentence > maxChars * 0.7) {
        return truncated.slice(0, lastSentence + 1) + '...';
    }

    return truncated + '...';
}

function extractKeyContent(text) {
    if (!text) return "";

    const paragraphs = text.split('\n\n').filter(p => p.trim());
    const keyContent = [];

    if (paragraphs[0]) keyContent.push(paragraphs[0]);

    const keyIndicators = /\b(founded|established|born|died|known for|famous|important|significant|located|capital|population)\b/i;

    paragraphs.slice(1).forEach((para) => {
        if (keyIndicators.test(para) && keyContent.length < 4) {
            keyContent.push(para);
        }
    });

    return keyContent.join('\n\n');
}

// Cache helpers
function getWikiCacheKey(query) {
    return `wiki:${query.toLowerCase().replace(/\s+/g, '_')}`;
}
function getCachedWiki(cacheKey) {
    const cached = wikiCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < WIKI_CACHE_DURATION) {
        console.log("📦 Serving cached Wikipedia content");
        return cached.data;
    }
    wikiCache.delete(cacheKey);
    return null;
}
function setCachedWiki(cacheKey, data) {
    wikiCache.set(cacheKey, { data, timestamp: Date.now() });
}

async function fetchWikipedia(query, maxRetries = 2) {
    const cacheKey = getWikiCacheKey(query);
    const cached = getCachedWiki(cacheKey);
    if (cached) return cached;

    try {
        const searchQuery = extractKeywords(query) || query;
        console.log(`🔍 Smart Wikipedia search for: "${searchQuery}"`);

        // Step 1: Wikipedia Search API (top 5 results)
        const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
            searchQuery
        )}&srlimit=5&utf8=&format=json&origin=*`;

        const { data: searchData } = await axios.get(searchUrl, { timeout: 10000 });

        if (searchData?.query?.search?.length) {
            const snippets = [];
            for (const searchResult of searchData.query.search) {
                const pageTitle = searchResult.title;
                console.log(`📖 Trying page: "${pageTitle}"`);

                try {
                    const contentUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts|info&explaintext&exintro&titles=${encodeURIComponent(
                        pageTitle
                    )}&inprop=url&format=json&origin=*`;

                    const { data: contentData } = await axios.get(contentUrl, { timeout: 15000 });
                    const pageId = Object.keys(contentData.query.pages)[0];
                    const page = contentData.query.pages[pageId];

                    if (page && !page.missing && page.extract) {
                        const processedText = extractKeyContent(page.extract) || page.extract.slice(0, 800);
                        const pageLink = page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`;

                        const result = {
                            text: processedText,
                            link: pageLink,
                            title: pageTitle,
                            score: searchResult.score || 0,
                        };

                        setCachedWiki(cacheKey, result);
                        return result;
                    } else if (searchResult.snippet) {
                        // fallback to snippet text if no extract
                        snippets.push(`${pageTitle}: ${searchResult.snippet.replace(/<\/?[^>]+(>|$)/g, "")}`);
                    }
                } catch (contentErr) {
                    console.warn(`⚠️ Failed to fetch extract for "${pageTitle}":`, contentErr.message);
                    continue;
                }
            }

            // If no extracts, at least return collected snippets
            if (snippets.length) {
                const result = {
                    text: snippets.join("\n\n---\n\n"),
                    link: "",
                    title: "Wikipedia Search Snippets",
                    score: 0,
                };
                setCachedWiki(cacheKey, result);
                return result;
            }
        }

        // Step 2: Opensearch fallback
        console.log("🔄 Trying opensearch API...");
        const opensearchUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
            query
        )}&limit=5&namespace=0&format=json&origin=*`;

        const { data: openData } = await axios.get(opensearchUrl, { timeout: 10000 });
        if (Array.isArray(openData) && openData[1]?.length) {
            const titles = openData[1];
            const descriptions = openData[2];
            const links = openData[3];

            const snippets = titles.map((t, i) => `${t}: ${descriptions[i] || ""}`);
            const result = {
                text: snippets.join("\n\n---\n\n"),
                link: links[0] || "",
                title: titles[0] || "Wikipedia OpenSearch",
                score: 0,
            };

            setCachedWiki(cacheKey, result);
            return result;
        }

        // Step 3: Current Events Portal fallback
        if (maxRetries > 0) {
            console.log("🔎 Falling back to Current Events portal...");
            const now = new Date();
            const monthYear = now.toLocaleString("en-US", { month: "long", year: "numeric" });
            const portalUrl = `https://en.wikipedia.org/wiki/Portal:Current_events/${monthYear.replace(" ", "_")}?printable=yes`;

            try {
                const { data: html } = await axios.get(portalUrl, { timeout: 15000 });
                const $ = cheerio.load(html);

                const searchWords = extractKeywords(query).split(" ");
                let matchedEvents = [];

                $("li").each((_, li) => {
                    const text = $(li).text();
                    const lower = text.toLowerCase();
                    if (searchWords.every(word => lower.includes(word))) {
                        matchedEvents.push(text.trim());
                    }
                });

                if (matchedEvents.length === 0) {
                    matchedEvents = $("li").slice(0, 5).map((_, li) => $(li).text().trim()).get();
                }

                const result = {
                    text: matchedEvents.join("\n\n---\n\n"),
                    link: portalUrl.replace("?printable=yes", ""),
                    title: `Portal:Current_events/${monthYear.replace(" ", "_")}`,
                    score: 0,
                };

                setCachedWiki(cacheKey, result);
                return result;
            } catch (err) {
                console.warn("⚠️ Current Events portal failed:", err.message);
            }
        }

        console.log("❌ No Wikipedia content found at all");
        return { text: "", link: "", title: "", score: 0 };
    } catch (err) {
        console.warn("⚠️ Wikipedia fetch failed:", err.message);
        return { text: "", link: "", title: "", score: 0 };
    }
}


// Wikimedia trending feed
async function fetchWikimediaFeed() {
    try {
        const today = new Date();
        const formatDate = (date) => {
            const yyyy = date.getFullYear();
            const mm = String(date.getMonth() + 1).padStart(2, "0");
            const dd = String(date.getDate()).padStart(2, "0");
            return `${yyyy}${mm}${dd}`;
        };

        const dates = [formatDate(today), formatDate(new Date(today - 24 * 60 * 60 * 1000))];

        for (const dateStr of dates) {
            try {
                const feedUrl = `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${dateStr}`;
                const { data } = await axios.get(feedUrl, { timeout: 8000 });

                if (data?.mostread?.articles?.length) {
                    const topArticles = data.mostread.articles.slice(0, 3);
                    return topArticles.map(article =>
                        `Trending: ${article.displaytitle} (${article.views} views)`
                    ).join('\n');
                }
            } catch (dayErr) {
                console.warn(`Could not fetch feed for ${dateStr}:`, dayErr.message);
                continue;
            }
        }

        return "";
    } catch (err) {
        console.warn("⚠️ Wikimedia feed fetch failed:", err.message);
        return "";
    }
}

// 🔹 News context – simple heuristic
async function fetchNewsContext(query) {
    const currentEvents = /\b(2025|asia cup|teams|captains|squad|tournament|current|latest|recent|new|today|pipeline|fire)\b/i;
    if (!currentEvents.test(query)) return "";

    const newsKeywords = extractKeywords(query);
    return `📰 Looking for current developments about "${newsKeywords}".`;
}

// Relevance scoring
function calculateRelevance(text, query) {
    if (!text || !query) return 0;

    const queryWords = extractKeywords(query).toLowerCase().split(' ');
    const textWords = text.toLowerCase();

    let score = 0;
    queryWords.forEach(word => {
        const regex = new RegExp(`\\b${word}\\b`, 'gi');
        const matches = textWords.match(regex);
        score += matches ? matches.length : 0;
    });

    return score / Math.max(queryWords.length, 1);
}

// Context optimizer
function optimizeContext(wikiResult, potdText, newsText, query) {
    const contexts = [];

    if (wikiResult.text && wikiResult.text.length > 100) {
        contexts.push({
            type: 'wikipedia',
            content: `📖 Wikipedia - ${wikiResult.title}:\n${wikiResult.text}`,
            relevance: calculateRelevance(wikiResult.text, query),
            source: wikiResult.link
        });
    }

    if (potdText) {
        contexts.push({
            type: 'trending',
            content: `📈 Trending Wikipedia Content:\n${potdText}`,
            relevance: calculateRelevance(potdText, query) * 0.3,
            source: 'Wikimedia Feed'
        });
    }

    if (newsText) {
        contexts.push({
            type: 'news',
            content: newsText,
            relevance: calculateRelevance(newsText, query) * 1.2,
            source: 'News Feed'
        });
    }

    contexts.sort((a, b) => b.relevance - a.relevance);

    const combinedContext = contexts
        .slice(0, 2)
        .map(ctx => ctx.content)
        .join('\n\n---\n\n');

    const sources = contexts.map(ctx => ctx.source).filter(Boolean);

    return { context: combinedContext, sources };
}

// Main controller
export const generateResponse = async (req, res) => {
    const startTime = Date.now();

    try {
        const { query, model, apiKey } = req.body;

        if (!query?.trim()) {
            return res.status(400).json({ error: "Query is required and cannot be empty" });
        }
        if (!model?.trim()) {
            return res.status(400).json({ error: "Model is required" });
        }
        if (!apiKey?.trim()) {
            return res.status(400).json({ error: "API key is required" });
        }

        console.log(`🚀 Processing query: "${query.slice(0, 100)}..." with model: ${model}`);

        const [wikiResult, potdText, newsText] = await Promise.allSettled([
            Promise.race([
                fetchWikipedia(query),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Wikipedia timeout')), 20000))
            ]),
            Promise.race([
                fetchWikimediaFeed(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Feed timeout')), 10000))
            ]),
            fetchNewsContext(query)
        ]);

        const wiki = wikiResult.status === 'fulfilled' ? wikiResult.value : { text: "", link: "", title: "" };
        const potd = potdText.status === 'fulfilled' ? potdText.value : "";
        const news = newsText.status === 'fulfilled' ? newsText.value : "";

        if (wikiResult.status === 'rejected') console.warn("Wikipedia fetch failed:", wikiResult.reason.message);
        if (potdText.status === 'rejected') console.warn("Feed fetch failed:", potdText.reason.message);

        const { context: optimizedContext, sources } = optimizeContext(wiki, potd, news, query);

        let finalContext = optimizedContext;
        if (optimizedContext.length > 4000) {
            console.log("📝 Summarizing long context...");
            const summary = await callLLM(
                model,
                apiKey,
                "Summarize the key points from this content in 2-3 paragraphs, focusing on the most important and relevant information:",
                smartTruncate(optimizedContext, 6000)
            );

            if (summary && !summary.startsWith('❌')) {
                finalContext = summary;
            } else {
                finalContext = smartTruncate(optimizedContext, 4000);
            }
        }

        const contextPrompt = finalContext
            ? `Context Information:\n${finalContext}\n\nBased on the above context and your knowledge, please provide a comprehensive answer to the following question:`
            : "No specific context was found. Please answer based on your general knowledge:";

        const answer = await callLLM(model, apiKey, query, contextPrompt);

        const processingTime = Date.now() - startTime;
        console.log(`✅ Response generated in ${processingTime}ms`);

        res.json({
            query: query.slice(0, 200) + (query.length > 200 ? '...' : ''),
            model,
            sources: sources.length ? sources : ["General Knowledge"],
            wikipediaLink: wiki.link || null,
            contextUsed: !!finalContext,
            processingTimeMs: processingTime,
            answer,
            metadata: {
                wikiTitle: wiki.title,
                contextLength: finalContext.length,
                cached: wikiResult.status === 'fulfilled' && wiki.cached
            }
        });

    } catch (err) {
        const processingTime = Date.now() - startTime;
        console.error("❌ generateResponse error:", err.message, err.stack);

        res.status(500).json({
            error: "Internal Server Error",
            processingTimeMs: processingTime,
            details: process.env.NODE_ENV === 'development' ? err.message : undefined
        });
    }
};

// Cache cleanup
setInterval(() => {
    const now = Date.now();
    for (const [key, value] of wikiCache.entries()) {
        if (now - value.timestamp > WIKI_CACHE_DURATION) {
            wikiCache.delete(key);
        }
    }
    console.log(`🧹 Cache cleanup: ${wikiCache.size} entries remaining`);
}, WIKI_CACHE_DURATION);

export default { generateResponse };
