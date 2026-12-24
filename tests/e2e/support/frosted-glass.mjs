/* Code version: v1.1.0 */
import {expect} from '@playwright/test';

export const glassPattern = 'repeating-linear-gradient(90deg, black 0 4px, transparent 4px 8px), '
    + 'linear-gradient(90deg, red 50%, blue 50%)';

// Compare an in-flow label with itself hidden. A positioned stripe layer can
// pass even when another compositor layer leaves the actual text sharp.
export async function expectBlurredLabel(menu, labelSelector) {
    const page = menu.page();
    const rect = await menu.boundingBox();
    const capture = async (style) => (await page.screenshot({clip: rect, scale: 'css', style})).toString('base64');
    const countEdges = async (style) => {
        const visible = await capture(style);
        const hidden = await capture(style + ` ${labelSelector} { visibility: hidden !important; }`);
        return page.evaluate(async images => {
            const [a, b] = await Promise.all(images.map(async png => {
                const image = new Image();
                image.src = 'data:image/png;base64,' + png;
                await image.decode();
                const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
                ctx.drawImage(image, 0, 0);
                return ctx.getImageData(0, 0, image.width, image.height).data;
            }));
            let edges = 0;
            for (let i = 0; i < a.length; i += 4) {
                if (Math.abs(a[i] - b[i]) > 20) edges++;
            }
            return edges;
        }, [visible, hidden]);
    };
    const blurred = await countEdges('');
    const id = await menu.getAttribute('id');
    const sharp = await countEdges(`#${id} { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }`);
    expect(sharp).toBeGreaterThan(50);
    expect(blurred).toBeLessThan(sharp / 10);
}

// A translucent surface preserves broad colors while blurring high-frequency detail.
// Compare with the same material and layout after turning off only its backdrop filter.
export async function expectFrostedBackdrop(target, surfaceSelector) {
    const page = target.page();
    const sample = async (style = '') => {
        const png = await target.screenshot({scale: 'css', style});
        return page.evaluate(async encoded => {
            const image = new Image();
            image.src = `data:image/png;base64,${encoded}`;
            await image.decode();
            const {width, height} = image;
            const ctx = new OffscreenCanvas(width, height).getContext('2d');
            ctx.drawImage(image, 0, 0);
            const pixels = ctx.getImageData(0, 0, width, height).data;
            const tint = i => pixels[i] - pixels[i + 2];
            const contrast = [];
            let color = 0;
            for (let x = 32; x < width - 32; x++) {
                if (Math.abs(x - width / 2) < 32) continue;
                for (let y = 10; y < height - 10; y++) {
                    const i = 4 * (y * width + x);
                    color += (x < width / 2 ? 1 : -1) * tint(i);
                    contrast.push(Math.abs(tint(i) - tint(i + 4 * 4)));
                }
            }
            contrast.sort((a, b) => a - b);
            return {color: color / contrast.length, stripe: contrast[Math.floor(contrast.length / 2)]};
        }, png.toString('base64'));
    };
    const glass = await sample();
    const clear = await sample(
        `${surfaceSelector} { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }`,
    );
    expect(clear.stripe).toBeGreaterThan(20);
    expect(glass.color).toBeGreaterThan(10);
    expect(glass.stripe).toBeLessThan(clear.stripe / 4);
}
