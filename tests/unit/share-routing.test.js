import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Who opens /s/CODE decides what answers (vercel.json): a person's browser gets the static page at
// once, and anything that may be fetching a link preview gets /api/share with its tags. A caller
// nobody thought of must land on the function: a slower page is fine, a wrong preview is not.
const { rewrites } = JSON.parse(await readFile(new URL('../../vercel.json', import.meta.url), 'utf8'));

const matches = ({ key, value }, headers) => key in headers && new RegExp(`^(?:${value})$`).test(headers[key]);
function answers(headers) {
    return rewrites.filter(rule => rule.source === '/s/:code').find(({ has = [], missing = [] }) =>
        has.every(rule => matches(rule, headers)) && !missing.some(rule => matches(rule, headers))).destination;
}

const PAGE = '/index.html';
const TAGS = '/api/share?code=:code';
const navigation = { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' };

test('a browser opening a shared link gets the static page', () => {
    for (const agent of [
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 25.1.0'
    ]) assert.equal(answers({ ...navigation, 'user-agent': agent }), PAGE, agent);
});

test('link previews get the page with the timer in its tags', () => {
    for (const agent of [
        'facebookexternalhit/1.1; kakaotalk-scrap/1.0; +https://devtalk.kakao.com/t/scrap/33984',
        'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
        'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
        'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
        'TelegramBot (like TwitterBot)',
        'WhatsApp/2.23.20.0'
    ]) {
        assert.equal(answers({ 'user-agent': agent }), TAGS, agent);
        // Even one that drives a real browser engine, and so sends a browser's own headers.
        assert.equal(answers({ ...navigation, 'user-agent': agent }), TAGS, agent);
    }
});

test('anything unknown is treated as a link preview', () => {
    assert.equal(answers({}), TAGS);
    assert.equal(answers({ 'user-agent': 'curl/8.14.1' }), TAGS);
    // An older browser that sends no Fetch Metadata still gets a working page, as before.
    assert.equal(answers({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) Safari/604.1' }), TAGS);
});
