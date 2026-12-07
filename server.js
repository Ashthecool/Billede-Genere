const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');

const host = '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const apiKey = process.env.GEMINI_API_KEY;
const maxRequestBytes = 20 * 1024 * 1024;
const maxImageBytes = 14 * 1024 * 1024;
const allowedImageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const staticFiles = new Map([
    ['/', 'index.html'],
    ['/index.html', 'index.html'],
    ['/styles.css', 'styles.css'],
    ['/script.js', 'script.js'],
]);

const server = http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
        const statusCode = error.statusCode || 500;
        if (statusCode >= 500) {
            console.error('Request failed:', error);
        }
        sendJson(response, statusCode, {
            error: statusCode >= 500 ? 'The server could not complete the request.' : error.message,
        });
    });
});

server.listen(port, host, () => {
    console.log(`Image generator available at http://${host}:${port}`);
});

async function handleRequest(request, response) {
    const requestUrl = new URL(request.url, `http://${request.headers.host || host}`);

    if (requestUrl.pathname === '/api/generate') {
        if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'Use POST to generate an image.' });
            return;
        }

        const origin = request.headers.origin;
        if (origin && new URL(origin).host !== request.headers.host) {
            sendJson(response, 403, { error: 'Cross-origin requests are not allowed.' });
            return;
        }

        if (!apiKey) {
            sendJson(response, 503, { error: 'Set GEMINI_API_KEY in the server environment before generating images.' });
            return;
        }

        if (!request.headers['content-type']?.startsWith('application/json')) {
            sendJson(response, 415, { error: 'The request must use JSON.' });
            return;
        }

        const body = await readJsonBody(request);
        validateGenerationRequest(body);
        await generateImage(body, response);
        return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendJson(response, 405, { error: 'Method not allowed.' });
        return;
    }

    const fileName = staticFiles.get(requestUrl.pathname);
    if (!fileName) {
        sendJson(response, 404, { error: 'Not found.' });
        return;
    }

    const filePath = path.join(__dirname, fileName);
    const content = await readFile(filePath);
    const contentType = fileName.endsWith('.html')
        ? 'text/html; charset=utf-8'
        : fileName.endsWith('.css')
            ? 'text/css; charset=utf-8'
            : 'text/javascript; charset=utf-8';

    response.writeHead(200, {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
    });
    response.end(request.method === 'HEAD' ? undefined : content);
}

async function readJsonBody(request) {
    const chunks = [];
    let size = 0;
    let tooLarge = false;

    for await (const chunk of request) {
        size += chunk.length;
        if (size > maxRequestBytes) {
            tooLarge = true;
            chunks.length = 0;
            continue;
        }

        if (!tooLarge) {
            chunks.push(chunk);
        }
    }

    if (tooLarge) {
        const error = new Error('Request body is too large.');
        error.statusCode = 413;
        throw error;
    }

    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        const error = new Error('Request body must be valid JSON.');
        error.statusCode = 400;
        throw error;
    }
}

function validateGenerationRequest(body) {
    if (!body || typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 3000) {
        const error = new Error('Provide a prompt of up to 3,000 characters.');
        error.statusCode = 400;
        throw error;
    }

    if (typeof body.temperature !== 'number' || body.temperature < 0 || body.temperature > 2) {
        const error = new Error('Temperature must be a number from 0 to 2.');
        error.statusCode = 400;
        throw error;
    }

    if (typeof body.useReferenceImage !== 'boolean') {
        const error = new Error('Choose whether to use the uploaded image as a reference.');
        error.statusCode = 400;
        throw error;
    }

    if (!Array.isArray(body.images)
        || (body.useReferenceImage && body.images.length === 0)
        || (!body.useReferenceImage && body.images.length > 0)) {
        const error = new Error(
            body.useReferenceImage
                ? 'Upload at least one reference image.'
                : 'Images must not be sent when reference mode is off.'
        );
        error.statusCode = 400;
        throw error;
    }

    let totalImageBytes = 0;
    for (const image of body.images) {
        if (!image || !allowedImageTypes.has(image.mimeType) || typeof image.data !== 'string') {
            const error = new Error('Images must be PNG, JPEG, or WebP files.');
            error.statusCode = 400;
            throw error;
        }

        if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.data)) {
            const error = new Error('An uploaded image has invalid data.');
            error.statusCode = 400;
            throw error;
        }

        totalImageBytes += Buffer.byteLength(image.data, 'base64');
    }

    if (totalImageBytes > maxImageBytes) {
        const error = new Error('The combined image upload must be 14 MB or smaller.');
        error.statusCode = 413;
        throw error;
    }
}

async function generateImage(body, response) {
    const input = [
        { type: 'text', text: body.prompt },
        ...(body.useReferenceImage ? body.images : []).map((image) => ({
            type: 'image',
            data: image.data,
            mime_type: image.mimeType,
        })),
    ];

    let modelResponse;
    try {
        modelResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
                'Api-Revision': '2026-05-20',
            },
            body: JSON.stringify({
                model: 'gemini-nano-banana-2.1',
                input,
                generation_config: {
                    temperature: body.temperature,
                },
                store: false,
            }),
        });
    } catch (error) {
        console.error('Could not reach the Gemini API:', error);
        sendJson(response, 502, { error: 'Could not reach the Gemini image-generation service.' });
        return;
    }

    const responseText = await modelResponse.text();
    let interaction;
    try {
        interaction = JSON.parse(responseText);
    } catch {
        console.error('Gemini API returned a non-JSON response.');
        sendJson(response, 502, { error: 'The Gemini API returned an unreadable response.' });
        return;
    }

    if (!modelResponse.ok) {
        console.error(`Gemini API returned HTTP ${modelResponse.status}:`, interaction);
        sendJson(response, 502, {
            error: `Image generation failed (Gemini API HTTP ${modelResponse.status}). Check the API key and model access.`,
        });
        return;
    }

    const image = findGeneratedImage(interaction);
    if (!image || typeof image.data !== 'string') {
        console.error('Gemini API completed without returning image data.');
        sendJson(response, 502, { error: 'The model completed without returning an image.' });
        return;
    }

    sendJson(response, 200, {
        image: {
            data: image.data,
            mimeType: image.mime_type || image.mimeType || 'image/png',
        },
    });
}

function findGeneratedImage(interaction) {
    if (interaction.output_image?.data) {
        return interaction.output_image;
    }

    const contentBlocks = (interaction.steps || [])
        .flatMap((step) => step.content || []);
    return contentBlocks.find((block) => block.type === 'image' && block.data);
}

function sendJson(response, statusCode, payload) {
    if (response.headersSent) {
        response.end();
        return;
    }

    response.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
    });
    response.end(JSON.stringify(payload));
}
