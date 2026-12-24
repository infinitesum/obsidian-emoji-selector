import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

// Bundle the TypeScript just as the plugin does. Only the Obsidian host is a stub.
const { outputFiles } = await build({
    stdin: {
        resolveDir: process.cwd(),
        contents: [
            'random-emoji-feed', 'emoji-storage', 'emoji-formatter', 'types', 'emoji-manager',
            'emoji-suggest', 'settings-tab'
        ].map(name => `export * from "./src/${name}";`).join('\n')
    },
    bundle: true, format: 'esm', write: false,
    plugins: [{
        name: 'obsidian-test',
        setup(ctx) {
            ctx.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'stub' }));
            ctx.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `
                export class Notice {}
                export class TFile {}
                export class EditorSuggest {}
                export class PluginSettingTab {}
                export class Setting {}
                export class Modal {}
                export const normalizePath = path => path;
                export const requestUrl = () => { throw Error('Unexpected network access'); };
                export const requireApiVersion = () => false;
                export const getLanguage = () => 'en';
            ` }));
        }
    }]
});
const { RandomEmojiFeed, EmojiStorage, EmojiFormatter, DEFAULT_SETTINGS, EmojiManager, EmojiSuggest,
    EmojiSelectorSettingTab } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const makeItems = n => Array.from({ length: n }, (_, i) =>
    ({ key: 'pack_' + i, category: 'Pack', icon: String(i), type: 'emoji', text: 'emoji_blush_' + i }));

test('shuffling never changes the input or repeats a key within a round or across the boundary', () => {
    for (const n of [2, 3, 8, 101]) {
        const items = Object.freeze(makeItems(n));
        const feed = new RandomEmojiFeed(items);
        feed.ensure(0, n);
        for (let first = 0; first < feed.end; first += n) {
            const round = Array.from({ length: n }, (_, j) => feed.at(first + j));
            assert.deepEqual(new Set(round), new Set(items));
            if (first) assert.notEqual(round[0], feed.at(first - 1));
        }
        assert.deepEqual(items, makeItems(n));
    }
});

test('empty and single-item packs are safe and scrolling history stays bounded', () => {
    const empty = new RandomEmojiFeed([]);
    empty.ensure(0, 10);
    assert.equal(empty.end, 0);
    const feed = new RandomEmojiFeed(makeItems(1));
    for (let first = 0; first < 100_000; first += 10) {
        feed.ensure(first, 10);
        assert.equal(feed.at(first).icon, '0');
        assert.ok(feed.end - feed.start <= 240);
        assert.ok(feed.end > first + 10);
    }
    assert.ok(feed.start > 0);
});

test('backtracking and viewport changes keep the same item at each retained position', () => {
    const feed = new RandomEmojiFeed(makeItems(53));
    for (let i = 0; i < 5000; i += 2) {
        const previous = feed.at(i);
        feed.ensure(i, i % 100 < 50 ? 5 : 13);
        if (previous) assert.equal(feed.at(i), previous);
        const anchor = feed.at(i);
        feed.ensure(Math.max(feed.start, i - 3), 6);
        assert.equal(feed.at(i), anchor);
    }
});

test('literal, partial regex, scoped, fuzzy and long searches return relevant items', () => {
    const storage = new EmojiStorage();
    const items = makeItems(10000);
    items[0].text = '[cat]';
    items[1].text = 'smile';
    storage.addCollections([{ name: 'Pack', type: 'emoji', items, source: 'x.json' }]);
    const search = (q, regex = true, fuzzy = false) => storage.advancedSearchWithCollections(q, regex, fuzzy);
    assert.deepEqual(search('emoji_blush_1234', false), [items[1234]]);
    assert.deepEqual(search('Pack.*smile'), [items[1]]);
    assert.deepEqual(search('pack.*blush_1234'), [items[1234]]);
    assert.deepEqual(search('^Sm.le$'), [items[1]]);
    assert.deepEqual(search('[ca'), [items[0]]);
    assert.deepEqual(search('sml', false, true), [items[1]]);
    assert.deepEqual(search('sml', true, true), [items[1]]);
    assert.deepEqual(search('sml', false, false), []);
    assert.deepEqual(search('.*', false), []);
    assert.equal(search('').length, items.length);
});

test('all insertion paths respect spacing, local paths and custom templates', () => {
    const [text] = makeItems(1);
    assert.equal(EmojiFormatter.formatInsertion(text, DEFAULT_SETTINGS), '0 ');
    const local = { ...text, type: 'image', originalPath: 'img/local.png', url: 'app://local', text: '"cat"' };
    const settings = { ...DEFAULT_SETTINGS, customLocalEmojiTemplate: '![[{path}]]', customEmojiTemplate: '{text}/{filename}/{name}' };
    assert.equal(EmojiFormatter.formatInsertion(local, settings, true), '![[img/local.png]]');
    const remote = { ...local, originalPath: undefined, url: 'https://example.org/cat.png' };
    assert.equal(EmojiFormatter.formatInsertion(remote, settings), '&quot;cat&quot;/cat/pack_0 ');
    assert.match(EmojiFormatter.formatInsertion(remote, DEFAULT_SETTINGS), /class="emoji-image"> $/);
});

test('the random strip is on by default and toggling it leaves the remembered pack intact', async () => {
    let saves = 0;
    const settings = { ...DEFAULT_SETTINGS, lastSelectedCollection: 'pack:Random' };
    const tab = new EmojiSelectorSettingTab({}, { settings, saveSettings: async () => { saves++; } });
    assert.equal(settings.enableRandomEmojis, true);
    for (const state of [false, true]) {
        await tab.setControlValue('enableRandomEmojis', state);
        assert.equal(settings.enableRandomEmojis, state);
        assert.equal(settings.lastSelectedCollection, 'pack:Random');
    }
    assert.equal(saves, 2);
});

test('concurrent requests share one load, deduplicate mirrored packs and keep distinct items and history', async () => {
    let reads = 0, writes = 0, patch;
    const adapter = {
        exists: async () => false,
        read: async path => {
            reads++;
            const icon = path === 'different.json' ? '😸' : '😺';
            return JSON.stringify({ Random: { type: 'emoji', container: [{ icon, text: icon }] } });
        },
        write: async () => { writes++; }
    };
    const settings = { ...DEFAULT_SETTINGS, owoJsonUrls: 'a.json,b.json,different.json' };
    const manager = new EmojiManager(settings, { vault: { adapter, configDir: '.obsidian' } },
        async data => { patch = data; }, async () => ({}));
    await Promise.all([manager.loadEmojiCollections(), manager.loadEmojiCollections()]);
    assert.equal(reads, 3);
    assert.equal(writes, 1);
    const items = manager.getAllEmojis();
    assert.deepEqual(items.map(e => e.icon), ['😺', '😸']);
    assert.notEqual(items[0].key, items[1].key);
    await manager.addToRecent(items[0]);
    await manager.addToRecent(items[1]);
    assert.deepEqual(patch.recentEmojis.order, [items[1].key, items[0].key]);
    settings.owoJsonUrls = 'b.json';
    await manager.refresh();
    assert.equal(manager.getTotalEmojiCount(), 1);
    assert.equal(reads, 3);
    assert.equal(writes, 2);
});

test('quick insertion handles literal delimiters, overlapping triggers and toggling', async () => {
    const settings = { ...DEFAULT_SETTINGS, quickInsertionTrigger: ':|::|.*||' };
    const items = makeItems(200);
    const suggest = new EmojiSuggest({ settings, emojiManager: {
        getTotalEmojiCount: () => items.length, advancedSearchWithCollections: () => items
    } });
    const trigger = line => suggest.onTrigger({ line: 0, ch: line.length }, { getLine: () => line });
    assert.equal(trigger('abc'), null);
    assert.equal(trigger('::cat').query, 'cat');
    assert.equal(trigger('.*dog').query, 'dog');
    settings.enableQuickInsertion = false;
    assert.equal(trigger('::cat'), null);
    settings.enableQuickInsertion = true;
    settings.quickInsertionTrigger = DEFAULT_SETTINGS.quickInsertionTrigger;
    assert.equal(trigger('：：猫').query, '猫');
    const result = await suggest.getSuggestions({ query: 'pack_125' });
    assert.equal(result[0].key, 'pack_125');
    assert.equal(result.length, suggest.limit);
    assert.equal(items[0].key, 'pack_0');
});
