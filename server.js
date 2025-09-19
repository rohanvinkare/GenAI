import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { generateResponse } from "./controllers/apiController.js";

const app = express();

// Security middleware
app.use(helmet({
    contentSecurityPolicy: false, // Allow for API usage
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// CORS configuration
app.use(cors({
    origin: process.env.ALLOWED_ORIGINS?.split(',') || '*',
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false
}));

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: process.env.NODE_ENV === 'production' ? 100 : 1000, // requests per window
    message: {
        error: "Too many requests, please try again later.",
        retryAfter: "15 minutes"
    },
    standardHeaders: true,
    legacyHeaders: false,
});

app.use(limiter);

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging middleware
app.use((req, res, next) => {
    const start = Date.now();
    const timestamp = new Date().toISOString();

    res.on('finish', () => {
        const duration = Date.now() - start;
        const logMessage = `${timestamp} ${req.method} ${req.url} ${res.statusCode} - ${duration}ms`;

        if (res.statusCode >= 400) {
            console.error(`❌ ${logMessage}`);
        } else {
            console.log(`✅ ${logMessage}`);
        }
    });

    next();
});

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({
        status: 'OK',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        version: process.env.npm_package_version || '1.0.0',
        environment: process.env.NODE_ENV || 'development'
    });
});

// API documentation endpoint
app.get('/', (req, res) => {
    res.json({
        name: "Enhanced LLM Wikipedia Service",
        version: "2.0.0",
        description: "A scalable service that enriches LLM responses with Wikipedia context",
        endpoints: {
            "POST /api/v1/ask": {
                description: "Generate AI responses with Wikipedia context",
                parameters: {
                    query: "string (required) - Your question or prompt",
                    model: "string (required) - AI model (gpt-4o, claude-3-5-sonnet-20241022, gemini-1.5-pro, etc.)",
                    apiKey: "string (required) - Your AI provider API key"
                },
                example: {
                    query: "Tell me about quantum computing",
                    model: "gpt-4o-mini",
                    apiKey: "your-api-key-here"
                }
            },
            "GET /health": "Service health check",
            "GET /": "This documentation"
        },
        supportedModels: {
            openai: ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo", "o1-mini", "o1-preview"],
            anthropic: ["claude-3-5-sonnet-20241022", "claude-3-opus-20240229", "claude-3-haiku-20240307"],
            google: ["gemini-1.5-pro", "gemini-1.5-flash", "gemini-pro"],
            groq: ["llama-3.1-70b", "llama-3.1-8b", "mixtral-8x7b-32768"]
        }
    });
});

// Main API endpoint
app.post('/api/v1/ask', generateResponse);

// 404 handler
app.use('*', (req, res) => {
    res.status(404).json({
        error: "Endpoint not found",
        availableEndpoints: ["/", "/health", "/api/v1/ask"],
        method: req.method,
        path: req.originalUrl
    });
});

// Global error handler
app.use((err, req, res, next) => {
    console.error('❌ Unhandled error:', err);

    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({
            error: "Invalid JSON in request body",
            details: "Please check your request format"
        });
    }

    if (err.type === 'entity.too.large') {
        return res.status(413).json({
            error: "Request body too large",
            limit: "10MB"
        });
    }

    res.status(500).json({
        error: "Internal Server Error",
        timestamp: new Date().toISOString(),
        requestId: req.headers['x-request-id'] || 'unknown'
    });
});

// Graceful shutdown handling
process.on('SIGTERM', () => {
    console.log('🛑 SIGTERM received, shutting down gracefully...');
    server.close(() => {
        console.log('✅ Process terminated');
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    console.log('🛑 SIGINT received, shutting down gracefully...');
    server.close(() => {
        console.log('✅ Process terminated');
        process.exit(0);
    });
});

// Unhandled promise rejection handler
process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ Unhandled Promise Rejection:', reason);
});

// Uncaught exception handler
process.on('uncaughtException', (error) => {
    console.error('❌ Uncaught Exception:', error);
    process.exit(1);
});

// Start server
const PORT = process.env.PORT || 4000;
const server = app.listen(PORT, () => {
    console.log(`
🚀 Enhanced LLM Wikipedia Service Started!
📍 Server running on port ${PORT}
🌐 Environment: ${process.env.NODE_ENV || 'development'}
📚 API Documentation: http://localhost:${PORT}/
❤️  Health Check: http://localhost:${PORT}/health
🔗 Main Endpoint: POST http://localhost:${PORT}/api/v1/ask

📖 Example curl request:
curl -X POST http://localhost:${PORT}/api/v1/ask \\
  -H "Content-Type: application/json" \\
  -d '{
    "query": "What is artificial intelligence?",
    "model": "gpt-4o-mini",
    "apiKey": "your-api-key-here"
  }'
    `);
});

export default app; 