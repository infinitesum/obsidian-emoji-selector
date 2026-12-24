import type { App } from 'obsidian';
import type { EmojiJsonCache } from './types';
import { logger } from './logger';

/** The large pack cache is stored separately from settings and recent items. */
export class EmojiCacheManager {
    private cache: EmojiJsonCache = {};
    private readonly path: string;
    private initialized?: Promise<void>;
    private dirty = false;
    private writes = Promise.resolve();

    constructor(private readonly app: App, private legacy?: unknown) {
        this.path = `${app.vault.configDir}/plugins/emoji-selector/cache.json`;
    }

    initialize(): Promise<void> {
        return this.initialized ??= this.read();
    }

    private async read(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            const exists = await adapter.exists(this.path);
            const data: unknown = exists ? JSON.parse(await adapter.read(this.path)) : this.legacy;
            if (data && typeof data === 'object' && !Array.isArray(data)) {
                this.cache = data as EmojiJsonCache;
                this.dirty = !exists;
            }
        } catch (error) {
            logger.warn('Could not read emoji cache', error);
        }
        this.legacy = undefined;
    }

    getCachedData(url: string): unknown {
        return this.cache[url]?.data;
    }

    setCachedData(url: string, data: unknown, etag?: string): void {
        this.cache[url] = { url, data, cachedAt: Date.now(), etag };
        this.dirty = true;
    }

    /** One write per changed batch, regardless of the number of packs. */
    async flush(urls: string[]): Promise<void> {
        const active = new Set(urls);
        for (const url of Object.keys(this.cache)) {
            if (!active.has(url)) {
                delete this.cache[url];
                this.dirty = true;
            }
        }
        if (!this.dirty) return this.writes;
        this.dirty = false;
        this.writes = this.writes.then(() =>
            this.app.vault.adapter.write(this.path, JSON.stringify(this.cache))
        ).catch(error => {
            this.dirty = true;
            logger.error('Could not save emoji cache', error);
        });
        await this.writes;
    }

    get saved(): boolean { return !this.dirty; }
}
