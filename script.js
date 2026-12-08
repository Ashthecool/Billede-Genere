// ============================================================
// 1) FARVE FINDER - finder de mest gentagne farver i et billede
//    bruger p5.js (som i videoen): løb igennem pixels, læs farven
// ============================================================
class ColorFinder {
    constructor() {
        this.size = 60;      // billedet krympes til 60x60 pixels, så det går hurtigt
        this.step = 32;      // farver der ligner hinanden bliver slået sammen
        this.amount = 6;     // hvor mange farver vi vil have

        // Start p5.js uden canvas - vi bruger kun dens billed-funktioner
        this.p5 = new p5((p) => {
            p.setup = () => p.noCanvas();
        });
    }

    // Tager en billed-adresse. Når p5 har hentet billedet, kaldes done(farver)
    find(url, done) {
        this.p5.loadImage(url, (img) => {
            img.resize(this.size, this.size);
            const counts = this.countColors(img);
            done(this.topColors(counts));
        });
    }

    // Tæl hvor mange gange hver farve findes (pixel for pixel)
    countColors(img) {
        const counts = {};
        for (let x = 0; x < img.width; x++) {
            for (let y = 0; y < img.height; y++) {
                const [r, g, b] = img.get(x, y);   // p5: farven på en pixel
                const hex = this.toHex(this.round(r), this.round(g), this.round(b));
                counts[hex] = (counts[hex] || 0) + 1;
            }
        }
        return counts;
    }

    // Sorter efter antal og tag de øverste
    topColors(counts) {
        return Object.keys(counts)
            .sort((a, b) => counts[b] - counts[a])
            .slice(0, this.amount);
    }

    round(value) {
        return Math.min(255, Math.round(value / this.step) * this.step);
    }

    toHex(r, g, b) {
        const part = (n) => n.toString(16).padStart(2, '0');
        return ('#' + part(r) + part(g) + part(b)).toUpperCase();
    }
}

// ============================================================
// 2) PROMPT BYGGER - laver teksten som sendes til AI'en
// ============================================================
class PromptBuilder {
    build(objects, colors, useReference) {
        let prompt = useReference
            ? 'Create a polished image using the uploaded image(s) as visual reference.\n'
            : 'Create a polished image from the text instructions only.\n';

        prompt += `Include these objects and details: ${objects}.\n`;

        if (colors.length > 0) {
            prompt += `Use these colors as the main color palette: ${colors.join(', ')}.\n`;
        }

        prompt += 'Do not render color swatches, hex codes or text in the image.';
        return prompt;
    }
}

// ============================================================
// 3) BILLED GENERATOR - snakker direkte med Google's billed-AI
//    (GitHub Pages kan ikke køre en server, så browseren gør det selv)
// ============================================================
class ImageGenerator {
    constructor() {
        this.url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
        this.model = 'gemini-nano-banana-2.1';
    }

    async generate(apiKey, prompt, files, temperature, useReference) {
        const input = [{ type: 'text', text: prompt }];
        if (useReference) {
            for (const file of files) {
                input.push({ type: 'image', data: await this.toBase64(file), mime_type: file.type });
            }
        }

        // OBS: ingen 'Api-Revision'-header - Google blokerer den fra browsere (CORS)
        const response = await fetch(this.url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
                model: this.model,
                input,
                generation_config: { temperature },
                store: false,
            }),
        });

        const text = await response.text();
        let result;
        try {
            result = JSON.parse(text);
        } catch {
            throw new Error(`Gemini svarede ikke med JSON (HTTP ${response.status}).`);
        }
        if (!response.ok) {
            const message = result.error?.message || 'Tjek API-nøgle og model.';
            throw new Error(`Gemini fejl (HTTP ${response.status}): ${message}`);
        }

        const image = this.findImage(result);
        if (!image) {
            throw new Error('AI\'en sendte ikke et billede tilbage.');
        }
        return `data:${image.mime_type || 'image/png'};base64,${image.data}`;
    }

    // Find billedet i svaret
    findImage(result) {
        if (result.output_image?.data) {
            return result.output_image;
        }
        const blocks = (result.steps || []).flatMap((step) => step.content || []);
        return blocks.find((block) => block.type === 'image' && block.data);
    }

    // Gør en fil om til tekst (base64), så den kan sendes til Google
    toBase64(file) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.readAsDataURL(file);
        });
    }
}

// ============================================================
// 4) APP - forbinder siden (HTML) med klasserne ovenfor
// ============================================================
class App {
    constructor() {
        // Find elementerne på siden
        this.keyInput = document.querySelector('#api-key');
        this.fileInput = document.querySelector('#file');
        this.preview = document.querySelector('[data-file-preview]');
        this.paletteBox = document.querySelector('#farveKode');
        this.objectInput = document.querySelector('#message');
        this.temperature = document.querySelector('#temperature');
        this.temperatureText = document.querySelector('#temperature-value');
        this.referenceToggle = document.querySelector('#use-reference');
        this.referenceText = document.querySelector('[data-reference-state]');
        this.button = document.querySelector('#generate');
        this.status = document.querySelector('[data-generation-status]');
        this.promptBox = document.querySelector('.SlutPrompt');
        this.outputImage = document.querySelector('.OutPutImage');

        // Hjælpe-klasserne
        this.colorFinder = new ColorFinder();
        this.promptBuilder = new PromptBuilder();
        this.generator = new ImageGenerator();

        // Data vi husker
        this.files = [];
        this.colors = [];

        // Hent den gemte API-nøgle (gemmes kun i denne browser)
        this.keyInput.value = localStorage.getItem('geminiApiKey') || '';

        this.listen();
    }

    // Hvad skal ske når brugeren gør noget
    listen() {
        this.keyInput.addEventListener('input', () => this.onKey());
        this.fileInput.addEventListener('change', () => this.onFilesChosen());
        this.objectInput.addEventListener('input', () => this.updateButton());
        this.referenceToggle.addEventListener('change', () => this.onToggle());
        this.temperature.addEventListener('input', () => this.onTemperature());
        this.button.addEventListener('click', () => this.onGenerate());
    }

    // --- Upload billeder ---
    onFilesChosen() {
        this.files = Array.from(this.fileInput.files);
        this.colors = [];
        this.preview.replaceChildren();
        this.paletteBox.replaceChildren();
        this.updateButton();

        this.files.forEach((file) => this.showImage(file));
    }

    showImage(file) {
        const img = document.createElement('img');
        img.alt = file.name;
        img.src = URL.createObjectURL(file);
        this.preview.appendChild(img);

        // Find farverne med p5
        this.colorFinder.find(img.src, (found) => {
            this.colors.push(...found);
            this.showColors(file.name, found);
        });
    }

    showColors(name, colors) {
        const group = document.createElement('section');
        group.className = 'palette-group';

        const title = document.createElement('h4');
        title.className = 'palette-title';
        title.textContent = name;
        group.appendChild(title);

        const swatches = document.createElement('div');
        swatches.className = 'palette-swatches';

        colors.forEach((hex) => {
            const swatch = document.createElement('div');
            swatch.className = 'palette-swatch';
            swatch.innerHTML = `<span class="palette-color" style="background:${hex}"></span><code>${hex}</code>`;
            swatches.appendChild(swatch);
        });

        group.appendChild(swatches);
        this.paletteBox.appendChild(group);
    }

    // --- API-nøgle ---
    onKey() {
        localStorage.setItem('geminiApiKey', this.keyInput.value.trim());
        this.updateButton();
    }

    // --- Knapper og skyder ---
    onToggle() {
        this.referenceText.textContent = this.referenceToggle.checked ? 'On' : 'Off';
        this.updateButton();
    }

    onTemperature() {
        this.temperatureText.textContent = Number(this.temperature.value).toFixed(1);
    }

    // Knappen virker kun når der er nøgle og tekst (og billede, hvis reference er slået til)
    updateButton() {
        const hasKey = this.keyInput.value.trim() !== '';
        const hasText = this.objectInput.value.trim() !== '';
        const hasImage = this.files.length > 0;
        const needsImage = this.referenceToggle.checked;
        this.button.disabled = !hasKey || !hasText || (needsImage && !hasImage);
    }

    // --- Generer billede ---
    async onGenerate() {
        const useReference = this.referenceToggle.checked;
        const prompt = this.promptBuilder.build(
            this.objectInput.value.trim(),
            [...new Set(this.colors)],
            useReference
        );
        this.promptBox.textContent = prompt;

        this.button.disabled = true;
        this.setStatus('Genererer billede...');

        try {
            const src = await this.generator.generate(
                this.keyInput.value.trim(), prompt, this.files, Number(this.temperature.value), useReference
            );
            this.outputImage.src = src;
            this.setStatus('Færdig!');
        } catch (error) {
            this.setStatus(error.message, 'error');
        }

        this.updateButton();
    }

    setStatus(text, state = '') {
        this.status.textContent = text;
        this.status.dataset.state = state;
    }
}

new App();
