const fileInput = document.querySelector('.form__input--file');
const filePreview = document.querySelector('[data-file-preview]');
const paletteOutput = document.querySelector('#farveKode');
const objectInput = document.querySelector('#message');
const temperatureInput = document.querySelector('#temperature');
const temperatureValue = document.querySelector('#temperature-value');
const referenceToggle = document.querySelector('#use-reference');
const referenceState = document.querySelector('[data-reference-state]');
const finalPrompt = document.querySelector('.SlutPrompt');
const generateButton = document.querySelector('#generate');
const generationStatus = document.querySelector('[data-generation-status]');
const outputImage = document.querySelector('.OutPutImage');
let previewUrls = [];
let selectedImages = [];
let selectionVersion = 0;
let generationInProgress = false;

fileInput.addEventListener('change', () => {
    selectionVersion += 1;
    previewUrls.forEach((url) => URL.revokeObjectURL(url));
    previewUrls = [];
    selectedImages = [];
    filePreview.replaceChildren();
    paletteOutput.replaceChildren();
    outputImage.removeAttribute('src');
    finalPrompt.textContent = '';
    setStatus('');

    const files = Array.from(fileInput.files)
        .filter((file) => file.type.startsWith('image/'));

    selectedImages = files.map((file) => ({
        file,
        palette: null,
        error: null,
    }));

    if (files.length === 0) {
        updateGenerateButton();
        return;
    }

    const version = selectionVersion;
    files.forEach((file, index) => {
        const imageUrl = URL.createObjectURL(file);
        const previewImage = document.createElement('img');

        previewUrls.push(imageUrl);
        previewImage.src = imageUrl;
        previewImage.alt = file.name;
        filePreview.appendChild(previewImage);

        previewImage.addEventListener('load', () => {
            if (version !== selectionVersion) {
                return;
            }

            try {
                selectedImages[index].palette = extractPalette(previewImage);
            } catch (error) {
                console.error(`Could not extract colors from ${file.name}.`, error);
                selectedImages[index].error = 'Could not extract colors from this image.';
            }

            renderPalettes();
            updateGenerateButton();
        }, { once: true });

        previewImage.addEventListener('error', () => {
            if (version !== selectionVersion) {
                return;
            }

            selectedImages[index].error = 'Could not read this image file.';
            renderPalettes();
            updateGenerateButton();
        }, { once: true });
    });

    setStatus('Analyzing uploaded images...');
    updateGenerateButton();
});

objectInput.addEventListener('input', updateGenerateButton);
referenceToggle.addEventListener('change', () => {
    referenceState.textContent = referenceToggle.checked ? 'On' : 'Off';
    updateGenerateButton();
});
temperatureInput.addEventListener('input', () => {
    const value = Number(temperatureInput.value).toFixed(1);
    temperatureValue.value = value;
    temperatureValue.textContent = value;
    temperatureInput.setAttribute('aria-valuetext', value);
});
generateButton.addEventListener('click', generateImage);

function extractPalette(image) {
    const maxDimension = 100;
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));

    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
        throw new Error('Canvas 2D context is unavailable.');
    }

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const colors = [];

    for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index + 3] < 128) {
            continue;
        }

        colors.push({
            r: pixels[index],
            g: pixels[index + 1],
            b: pixels[index + 2],
        });
    }

    return [...new Map(
        quantize(colors, 0, 4)
            .map((color) => [toHex(color), color])
    ).values()];
}

function quantize(colors, depth, maxDepth) {
    if (colors.length === 0) {
        return [];
    }

    if (depth === maxDepth || colors.length === 1) {
        return [averageColor(colors)];
    }

    const channel = largestRangeChannel(colors);
    colors.sort((first, second) => first[channel] - second[channel]);
    const midpoint = Math.floor(colors.length / 2);

    return [
        ...quantize(colors.slice(0, midpoint), depth + 1, maxDepth),
        ...quantize(colors.slice(midpoint), depth + 1, maxDepth),
    ];
}

function largestRangeChannel(colors) {
    const ranges = ['r', 'g', 'b'].map((channel) => {
        const values = colors.map((color) => color[channel]);
        return {
            channel,
            range: Math.max(...values) - Math.min(...values),
        };
    });

    return ranges.reduce((largest, current) =>
        current.range > largest.range ? current : largest
    ).channel;
}

function averageColor(colors) {
    const sum = colors.reduce((total, color) => ({
        r: total.r + color.r,
        g: total.g + color.g,
        b: total.b + color.b,
    }), { r: 0, g: 0, b: 0 });

    return {
        r: Math.round(sum.r / colors.length),
        g: Math.round(sum.g / colors.length),
        b: Math.round(sum.b / colors.length),
    };
}

function toHex(color) {
    return `#${[color.r, color.g, color.b]
        .map((channel) => channel.toString(16).padStart(2, '0'))
        .join('')}`.toUpperCase();
}

function renderPalettes() {
    paletteOutput.replaceChildren();

    selectedImages.forEach(({ file, palette, error }) => {
        if (error) {
            const message = document.createElement('p');
            message.className = 'palette-error';
            message.textContent = `${file.name}: ${error}`;
            paletteOutput.appendChild(message);
            return;
        }

        if (!palette) {
            return;
        }

        const group = document.createElement('section');
        group.className = 'palette-group';

        const heading = document.createElement('h4');
        heading.className = 'palette-title';
        heading.textContent = file.name;
        group.appendChild(heading);

        const swatches = document.createElement('div');
        swatches.className = 'palette-swatches';
        palette.forEach((color) => {
            const hex = toHex(color);
            const swatch = document.createElement('div');
            swatch.className = 'palette-swatch';

            const sample = document.createElement('span');
            sample.className = 'palette-color';
            sample.style.backgroundColor = hex;
            sample.setAttribute('aria-label', hex);

            const label = document.createElement('code');
            label.textContent = hex;

            swatch.append(sample, label);
            swatches.appendChild(swatch);
        });

        group.appendChild(swatches);
        paletteOutput.appendChild(group);
    });
}

function updateGenerateButton() {
    const palettesReady = selectedImages.length > 0
        && selectedImages.every((image) => image.palette && !image.error);
    const hasImageErrors = selectedImages.some((image) => image.error);
    const waitingMessages = [
        'Upload an image or switch reference off.',
        'Analyzing uploaded images...',
        'One or more images could not be analyzed. Use PNG, JPEG, or WebP files.',
    ];

    generateButton.disabled = generationInProgress
        || !objectInput.value.trim()
        || (referenceToggle.checked && !palettesReady);

    if (generationInProgress) {
        return;
    }

    if (!referenceToggle.checked) {
        if (waitingMessages.includes(generationStatus.textContent)) {
            setStatus('');
        }
    } else if (selectedImages.length === 0) {
        setStatus('Upload an image or switch reference off.');
    } else if (hasImageErrors) {
        setStatus('One or more images could not be analyzed. Use PNG, JPEG, or WebP files.', 'error');
    } else if (!palettesReady) {
        setStatus('Analyzing uploaded images...');
    } else if (waitingMessages.includes(generationStatus.textContent)) {
        setStatus('');
    }
}

function buildPrompt() {
    const objects = objectInput.value.trim();
    const colors = [...new Set(
        selectedImages.flatMap((image) => (image.palette || []).map(toHex))
    )];
    const instructions = [
        referenceToggle.checked
            ? 'Create a polished image using the uploaded image or images as visual references.'
            : 'Create a polished image from the text instructions without using uploaded images as visual references.',
        `Include these objects and details: ${objects}.`,
    ];

    if (colors.length > 0) {
        instructions.push(`Use these extracted colors as the main color palette: ${colors.join(', ')}.`);
    }

    instructions.push('Keep the palette cohesive and do not render color swatches, hex codes, or explanatory text in the image.');
    return instructions.join('\n');
}

async function generateImage() {
    if (generateButton.disabled) {
        return;
    }

    generationInProgress = true;
    fileInput.disabled = true;
    objectInput.disabled = true;
    temperatureInput.disabled = true;
    referenceToggle.disabled = true;
    updateGenerateButton();
    setStatus('Generating image with Nano Banana 2.1...');

    const prompt = buildPrompt();
    const temperature = Number(temperatureInput.value);
    const useReferenceImage = referenceToggle.checked;
    finalPrompt.textContent = prompt;

    try {
        const images = useReferenceImage
            ? await Promise.all(selectedImages.map(async ({ file }) => ({
                mimeType: file.type,
                data: await readFileAsBase64(file),
            })))
            : [];

        const response = await fetch('/api/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt, images, temperature, useReferenceImage }),
        });

        const result = await readJsonResponse(response);
        if (!response.ok) {
            throw new Error(result.error || 'Image generation failed.');
        }

        if (!result.image || !result.image.data || !result.image.mimeType) {
            throw new Error('The model response did not contain a generated image.');
        }

        outputImage.src = `data:${result.image.mimeType};base64,${result.image.data}`;
        outputImage.alt = 'Generated image';
        setStatus('Image generated successfully.');
    } catch (error) {
        setStatus(error.message || 'Image generation failed.', 'error');
    } finally {
        generationInProgress = false;
        fileInput.disabled = false;
        objectInput.disabled = false;
        temperatureInput.disabled = false;
        referenceToggle.disabled = false;
        updateGenerateButton();
    }
}

async function readJsonResponse(response) {
    const body = await response.text();

    if (!body.trim()) {
        throw new Error(
            `The image server returned an empty response (HTTP ${response.status}). ` +
            'Start the app with "node server.js" and open http://127.0.0.1:3000/.'
        );
    }

    try {
        return JSON.parse(body);
    } catch {
        throw new Error(
            `The image server returned an invalid response (HTTP ${response.status}). ` +
            'Make sure the app is running with "node server.js", not a static file server.'
        );
    }
}

function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener('load', () => {
            const result = reader.result;
            if (typeof result !== 'string') {
                reject(new Error(`Could not read ${file.name}.`));
                return;
            }

            resolve(result.slice(result.indexOf(',') + 1));
        }, { once: true });
        reader.addEventListener('error', () => {
            reject(new Error(`Could not read ${file.name}.`));
        }, { once: true });
        reader.readAsDataURL(file);
    });
}

function setStatus(message, state = '') {
    generationStatus.textContent = message;
    generationStatus.dataset.state = state;
}
