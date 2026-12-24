import { App, Notice } from 'obsidian';
import type { EmojiItem, EmojiCollection, EmojiSelectorSettings, RecentEmojisData } from './types';
import { EmojiStorage } from './emoji-storage';
import { OwoFileParser } from './owo-parser';
import { EmojiCacheManager } from './emoji-cache';
import { RecentEmojiManager } from './recent-emoji-manager';
import { i18n } from './i18n';

export class EmojiManager {
    private readonly storage = new EmojiStorage();
    private readonly cache: EmojiCacheManager;
    private readonly recent: RecentEmojiManager;
    private loading?: Promise<void>;
    private sources = new Map<string, EmojiCollection[]>();

    constructor(
        private readonly settings: EmojiSelectorSettings,
        app: App,
        private readonly save: (patch: { recentEmojis: RecentEmojisData } | { emojiJsonCache: undefined }) => Promise<void>,
        load: () => Promise<unknown>,
        private legacy?: unknown
    ) {
        this.cache = new EmojiCacheManager(app, legacy);
        this.recent = new RecentEmojiManager(settings.maxRecentEmojis, save, load);
        OwoFileParser.setCacheManager(this.cache);
        OwoFileParser.setApp(app);
    }

    /** Settings, suggestions and the picker can all request the first load together. */
    loadEmojiCollections(): Promise<void> {
        return this.loading ?? this.refresh();
    }

    refresh(force = false): Promise<void> {
        // Serialize mutations (e.g. reorder while loading). Never let a slow
        // response from an older configuration replace the new collection.
        const next = (this.loading ?? Promise.resolve())
            .then(() => this.reload(force))
            .finally(() => { if (this.loading === next) this.loading = undefined; });
        this.loading = next;
        return next;
    }

    private async reload(force: boolean): Promise<void> {
        await this.cache.initialize();
        const urls = [...new Set(this.settings.owoJsonUrls.split(',').map(url => url.trim()).filter(Boolean))];
        const next = new Map<string, EmojiCollection[]>();
        // Fetch a small batch in parallel but publish results in configured order.
        const batchSize = 4;
        for (let i = 0; i < urls.length; i += batchSize) {
            const batch = urls.slice(i, i + batchSize);
            const results = await Promise.allSettled(batch.map(async url =>
                (!force && this.sources.get(url)) || OwoFileParser.loadFromUrl(url, force)));
            results.forEach((result, index) => {
                const url = batch[index];
                if (result.status === 'fulfilled') next.set(url, result.value);
                else {
                    console.warn('Could not load emoji pack', url, result.reason);
                    const previous = this.sources.get(url);
                    if (previous) next.set(url, previous);
                }
            });
        }

        this.sources = next;
        this.storage.clear();
        this.storage.addCollections(OwoFileParser.mergeCollections(Array.from(next.values()).flat()));
        const invalid = OwoFileParser.getAndResetInvalidPathCount();
        if (invalid) new Notice(i18n.t('invalidLocalPaths', String(invalid)));
        await this.cache.flush(urls);
        if (this.legacy && this.cache.saved) {
            await this.save({ emojiJsonCache: undefined });
            this.legacy = undefined;
        }
    }

    advancedSearchWithCollections(query: string): EmojiItem[] {
        return this.storage.advancedSearchWithCollections(
            query, this.settings.enableRegexSearch, this.settings.enableFuzzySearch
        );
    }

    getAllEmojis(): EmojiItem[] { return this.storage.getAllEmojis(); }
    getAllCollections(): EmojiCollection[] { return this.storage.getAllCollections(); }
    getTotalEmojiCount(): number { return this.storage.getTotalEmojiCount(); }

    getCollectionPreviews(): Array<{ url: string; name: string; count: number; preview?: string }> {
        return Array.from(this.sources, ([url, collections]) => {
            const items = collections.flatMap(c => c.items);
            const images = items.filter(item => item.url);
            return {
                url,
                name: collections.map(c => c.name).join(', '),
                count: items.length,
                preview: images[Math.floor(Math.random() * images.length)]?.url
            };
        });
    }

    async addToRecent(emoji: EmojiItem): Promise<void> {
        if (this.settings.enableRecentEmojis) await this.recent.addEmoji(emoji);
    }

    async getRecentEmojis(): Promise<EmojiItem[]> {
        return this.settings.enableRecentEmojis ? this.recent.getRecentEmojis() : [];
    }

    updateMaxRecent(size: number): Promise<void> { return this.recent.updateMaxSize(size); }
    clearRecentEmojis(): Promise<void> { return this.recent.clear(); }
}
