// A picture of the timer as it stands: the name, the state, the digits, the end or start time.
//
// It is drawn, not captured: a web page cannot take a picture of itself, and re-rendering the
// page's markup into an image is not dependable across browsers (Safari refuses it). The
// drawing follows the timer screen: same fonts and colours, the digits fitted to the width.
// Returns a PNG blob; the caller puts it on the clipboard.

const WIDTH = 1600;
const HEIGHT = 900;
const DIGITS_WIDTH = 1380; // the most the row of digits may take
const DIGITS_SIZE = 330; // their height when they fit
const DIGITS_STRETCH = 0.82; // --digits-stretch: the clock face is drawn narrow

// The digits' font drawn narrow. Where the canvas can ask for a narrower face it does, and the
// rest is made up by squeezing; elsewhere it is all squeezing.
function narrowing(context) {
    context.fontStretch = 'semi-condensed';
    return context.fontStretch === 'semi-condensed' ? DIGITS_STRETCH / 0.875 : DIGITS_STRETCH;
}

// pieces: [{ text, kind }], kind 'digits' | 'fraction' | 'unit' | 'gap'
function measure(context, pieces, size, fonts, squeeze) {
    const fontFor = {
        digits: `600 ${size}px ${fonts.digits}`,
        fraction: `500 ${size * 0.36}px ${fonts.digits}`,
        unit: `500 ${size * 0.28}px ${fonts.ui}`
    };
    let width = 0;
    const laid = pieces.map(piece => {
        if (piece.kind === 'gap') {
            const item = { ...piece, x: width, width: size * 0.22 };
            width += item.width;
            return item;
        }
        context.font = fontFor[piece.kind];
        const narrow = piece.kind === 'unit' ? 1 : squeeze;
        const lead = piece.kind === 'digits' ? 0 : size * (piece.kind === 'fraction' ? 0.1 : 0.12) * 0.36;
        const item = { ...piece, font: fontFor[piece.kind], narrow, x: width + lead, width: context.measureText(piece.text).width * narrow };
        width += lead + item.width;
        return item;
    });
    return { laid, width };
}

export async function timerImage({ name, meta, pieces, info, site, colors, fonts }) {
    await Promise.all([
        document.fonts.load(`600 100px ${fonts.digits}`, '0123456789:'),
        document.fonts.load(`600 40px ${fonts.ui}`, name || '0')
    ]).catch(() => { /* drawn with whatever is there */ });

    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext('2d');

    // The page and the soft light behind the content.
    context.fillStyle = colors.bg;
    context.fillRect(0, 0, WIDTH, HEIGHT);
    const glow = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, colors.glow);
    glow.addColorStop(0.5, colors.glowMid);
    glow.addColorStop(1, colors.glowEdge);
    context.save();
    context.translate(WIDTH / 2, HEIGHT * 0.46);
    context.scale(WIDTH * 0.5, HEIGHT * 0.5);
    context.fillStyle = glow;
    context.fillRect(-1, -1, 2, 2);
    context.restore();

    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    const line = (text, y, font, color, maxWidth = WIDTH - 240) => {
        if (!text) return;
        context.font = font;
        context.fillStyle = color;
        // A long name is cut with an ellipsis rather than squeezed.
        let shown = text;
        while (shown.length > 1 && context.measureText(shown).width > maxWidth) shown = `${shown.slice(0, -2).trimEnd()}…`;
        context.fillText(shown, WIDTH / 2, y);
    };
    line(name, 138, `600 46px ${fonts.ui}`, colors.text);
    line(meta, 190, `400 26px ${fonts.ui}`, colors.muted);
    line(info, HEIGHT - 150, `400 26px ${fonts.ui}`, colors.muted);

    // The digits, fitted to the width and centred where the clock stands on the timer screen.
    const squeeze = narrowing(context);
    let size = DIGITS_SIZE;
    let row = measure(context, pieces, size, fonts, squeeze);
    if (row.width > DIGITS_WIDTH) {
        size *= DIGITS_WIDTH / row.width;
        row = measure(context, pieces, size, fonts, squeeze);
    }
    const left = (WIDTH - row.width) / 2;
    const baseline = HEIGHT * 0.49 + size * 0.36;
    context.textAlign = 'left';
    for (const piece of row.laid) {
        if (piece.kind === 'gap') continue;
        context.save();
        context.font = piece.font;
        context.fillStyle = piece.kind === 'digits' ? colors.digits : colors.faint;
        context.translate(left + piece.x, baseline);
        context.scale(piece.narrow, 1);
        context.fillText(piece.text, 0, 0);
        context.restore();
    }
    context.fontStretch = 'normal';

    // Where it came from.
    context.textAlign = 'left';
    context.font = `600 24px ${fonts.ui}`;
    context.fillStyle = colors.text;
    context.fillText('Online Timer', 64, HEIGHT - 58);
    if (site) {
        context.textAlign = 'right';
        context.font = `400 22px ${fonts.ui}`;
        context.fillStyle = colors.muted;
        context.fillText(site, WIDTH - 64, HEIGHT - 58);
    }

    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('noImage'))), 'image/png');
    });
}
