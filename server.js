const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');

// Hent GEMINI_API_KEY fra .env-filen (hvis den findes), så den ikke skal sættes hver gang
try {
    process.loadEnvFile(path.join(__dirname, '.env'));
} catch {
    // Ingen .env-fil - så bruges miljøvariablen, hvis den er sat
}

// ============================================================
// 1) GEMINI - snakker med Google's billed-AI
// ============================================================
class Gemini {
    constructor(apiKey) {
        this.apiKey = apiKey;
        this.url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
        this.model = 'gemini-nano-banana-2.1';
    }

    // Sender prompt + billeder, giver det genererede billede tilbage
    async makeImage(prompt, images, temperature) {
        const input = [{ type: 'text', text: prompt }];
        images.forEach((img) => {
            input.push({ type: 'image', data: img.data, mime_type: img.mimeType });
        });

        const response = await fetch(this.url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': this.apiKey,
                'Api-Revision': '2026-05-20',
            },
            body: JSON.stringify({
                model: this.model,
                input,
                generation_config: { temperature },
                store: false,
            }),
        });

        const result = await response.json();
        if (!response.ok) {
            throw new Error(`Gemini fejl (HTTP ${response.status}). Tjek API-nøgle og model.`);
        }

        const image = this.findImage(result);
        if (!image) {
            throw new Error('AI\'en sendte ikke et billede tilbage.');
        }
        return { data: image.data, mimeType: image.mime_type || 'image/png' };
    }

    // Find billedet i svaret
    findImage(result) {
        if (result.output_image?.data) {
            return result.output_image;
        }
        const blocks = (result.steps || []).flatMap((step) => step.content || []);
        return blocks.find((block) => block.type === 'image' && block.data);
    }
}

// ============================================================
// 2) SERVER - sender siden ud og tager imod "generer"
// ============================================================
class Server {
    constructor() {
        this.host = '127.0.0.1';
        this.port = 3000;
        this.gemini = new Gemini(process.env.GEMINI_API_KEY);

        // Filer som browseren må hente
        this.files = {
            '/': 'index.html',
            '/index.html': 'index.html',
            '/styles.css': 'styles.css',
            '/script.js': 'script.js',
        };
        this.types = {
            '.html': 'text/html; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.js': 'text/javascript; charset=utf-8',
        };
    }

    start() {
        const server = http.createServer((req, res) => this.handle(req, res));
        server.listen(this.port, this.host, () => {
            console.log(`Åbn http://${this.host}:${this.port}`);
        });
    }

    // Hver forespørgsel ender her
    async handle(req, res) {
        try {
            if (req.url === '/api/generate' && req.method === 'POST') {
                await this.generate(req, res);
            } else if (this.files[req.url]) {
                await this.sendFile(res, this.files[req.url]);
            } else {
                this.sendJson(res, 404, { error: 'Findes ikke.' });
            }
        } catch (error) {
            console.error(error);
            this.sendJson(res, 500, { error: error.message });
        }
    }

    // Tag imod billede-forespørgsel fra browseren
    async generate(req, res) {
        if (!this.gemini.apiKey) {
            return this.sendJson(res, 503, { error: 'GEMINI_API_KEY mangler. Skriv den i .env-filen og genstart serveren.' });
        }

        const body = await this.readBody(req);
        if (!body.prompt || typeof body.temperature !== 'number') {
            return this.sendJson(res, 400, { error: 'Prompt eller temperatur mangler.' });
        }

        const images = body.useReferenceImage ? body.images : [];
        const image = await this.gemini.makeImage(body.prompt, images, body.temperature);
        this.sendJson(res, 200, { image });
    }

    // Læs JSON fra forespørgslen
    async readBody(req) {
        let text = '';
        for await (const chunk of req) {
            text += chunk;
        }
        return JSON.parse(text);
    }

    async sendFile(res, name) {
        const content = await readFile(path.join(__dirname, name));
        res.writeHead(200, {
            'Content-Type': this.types[path.extname(name)],
            'Cache-Control': 'no-store',
        });
        res.end(content);
    }

    sendJson(res, status, data) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
    }
}

new Server().start();
