const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');

// ============================================================
// LOKAL SERVER - kun til at teste siden på din egen computer.
// På GitHub Pages bruges den ikke: browseren snakker selv med Gemini,
// og API-nøglen skrives ind på siden.
// ============================================================
class Server {
    constructor() {
        this.host = '127.0.0.1';
        this.port = 3000;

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
            if (this.files[req.url]) {
                await this.sendFile(res, this.files[req.url]);
            } else {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Findes ikke.');
            }
        } catch (error) {
            console.error(error);
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Serverfejl.');
        }
    }

    async sendFile(res, name) {
        const content = await readFile(path.join(__dirname, name));
        res.writeHead(200, {
            'Content-Type': this.types[path.extname(name)],
            'Cache-Control': 'no-store',
        });
        res.end(content);
    }
}

new Server().start();
