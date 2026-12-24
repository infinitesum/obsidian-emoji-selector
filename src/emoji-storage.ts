import { distance } from 'fastest-levenshtein';
import type { EmojiItem, EmojiCollection } from './types';

function literal(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wildcard(value: string): RegExp {
    return new RegExp(literal(value).replace(/\\\*/g, '.*').replace(/\\\?/g, '.'), 'i');
}

function isFuzzyMatch(target: string, query: string, threshold: number): boolean {
    const lower = target.toLowerCase();
    let i = 0;
    for (const char of lower) {
        if (char === query[i] && ++i === query.length) return true;
    }
    if (Math.abs(lower.length - query.length) <= threshold && distance(lower, query) <= threshold) return true;
    // Preserve the original phonetic fallback for similarly spelled words.
    return query.length >= 3 && lower.length >= 3 && lower[0] === query[0] &&
        distance(lower.replace(/[aeiou]/g, ''), query.replace(/[aeiou]/g, '')) <= 1;
}

/** The picker uses the same ordered, validated items for search, All and Random. */
export class EmojiStorage {
    private collections: EmojiCollection[] = [];
    private items: EmojiItem[] = [];

    addCollections(collections: EmojiCollection[]): void {
        this.collections.push(...collections);
        for (const collection of collections) {
            for (const item of collection.items) this.items.push(item);
        }
    }

    clear(): void {
        this.collections = [];
        this.items = [];
    }

    getAllCollections(): EmojiCollection[] { return this.collections.slice(); }
    getAllEmojis(): EmojiItem[] { return this.items.slice(); }
    getTotalEmojiCount(): number { return this.items.length; }

    searchEmojis(query: string): EmojiItem[] {
        return this.advancedSearchWithCollections(query, false, false);
    }

    advancedSearchWithCollections(query: string, enableRegex = true, enableFuzzy = true): EmojiItem[] {
        const value = query.trim();
        if (!value) return this.getAllEmojis();

        // Compile once per query. A partially typed regex is still searchable as text.
        const scoped = enableRegex && value.match(/^(.+?)\.\*(.*)$/);
        const pack = scoped ? wildcard(scoped[1]) : undefined;
        const term = scoped ? scoped[2] : value;
        let matcher: RegExp;
        try {
            matcher = scoped ? wildcard(term) : new RegExp(enableRegex ? term : literal(term), 'i');
        } catch {
            matcher = new RegExp(literal(term), 'i');
        }

        const exact: EmojiItem[] = [];
        const fuzzy: EmojiItem[] = [];
        const lower = term.toLowerCase();
        const threshold = Math.max(1, Math.floor(lower.length * 0.3));
        const fuzzyEnabled = enableFuzzy && (!enableRegex || literal(term) === term);
        for (const collection of this.collections) {
            if (pack && !pack.test(collection.name)) continue;
            const categoryMatch = matcher.test(collection.name);
            const categoryFuzzy = !categoryMatch && fuzzyEnabled && isFuzzyMatch(collection.name, lower, threshold);
            for (const item of collection.items) {
                if (categoryMatch || matcher.test(item.key) || matcher.test(item.text)) {
                    exact.push(item);
                } else if (fuzzyEnabled && (categoryFuzzy || isFuzzyMatch(item.key, lower, threshold) ||
                    isFuzzyMatch(item.text, lower, threshold))) {
                    fuzzy.push(item);
                }
            }
        }
        return fuzzy.length ? exact.concat(fuzzy) : exact;
    }
}

export class EmojiValidator {
    /**
     * Validate an EmojiItem object
     */
    static validateEmojiItem(item: unknown): item is EmojiItem {
        if (!item || typeof item !== 'object') {
            return false;
        }

        const emojiItem = item as Record<string, unknown>;

        // Check required fields
        if (typeof emojiItem.key !== 'string' || !emojiItem.key.trim()) {
            return false;
        }

        if (typeof emojiItem.icon !== 'string' || !emojiItem.icon.trim()) {
            return false;
        }

        if (typeof emojiItem.text !== 'string' || !emojiItem.text.trim()) {
            return false;
        }

        if (!['emoticon', 'emoji', 'image'].includes(emojiItem.type as string)) {
            return false;
        }

        if (typeof emojiItem.category !== 'string' || !emojiItem.category.trim()) {
            return false;
        }

        // For image type, URL should be provided
        if (emojiItem.type === 'image') {
            if (typeof emojiItem.url !== 'string' || !emojiItem.url.trim()) {
                return false;
            }

            // Basic URL validation
            if (!this.isValidUrl(emojiItem.url)) {
                return false;
            }
        }

        return true;
    }

    /**
     * Validate an EmojiCollection object
     */
    static validateEmojiCollection(collection: unknown): collection is EmojiCollection {
        if (!collection || typeof collection !== 'object') {
            return false;
        }

        const emojiCollection = collection as Record<string, unknown>;

        // Check required fields
        if (typeof emojiCollection.name !== 'string' || !emojiCollection.name.trim()) {
            return false;
        }

        if (!['emoticon', 'emoji', 'image'].includes(emojiCollection.type as string)) {
            return false;
        }

        if (!Array.isArray(emojiCollection.items)) {
            return false;
        }

        if (typeof emojiCollection.source !== 'string' || !emojiCollection.source.trim()) {
            return false;
        }

        // Validate all items in the collection
        for (const item of emojiCollection.items) {
            if (!this.validateEmojiItem(item)) {
                return false;
            }
        }

        return true;
    }

    /**
     * Validate emoji key uniqueness within a collection
     */
    static validateUniqueKeys(items: EmojiItem[]): boolean {
        const keys = new Set<string>();

        for (const item of items) {
            if (keys.has(item.key)) {
                return false; // Duplicate key found
            }
            keys.add(item.key);
        }

        return true;
    }

    /**
     * Basic URL validation
     */
    private static isValidUrl(url: string): boolean {
        if (!url || !url.trim()) {
            return false;
        }
        
        // Allow local paths (relative paths for vault files)
        if (!url.startsWith('http://') && !url.startsWith('https://')) {
            return true;
        }
        
        // Validate remote URLs
        try {
            const urlObj = new URL(url);
            return urlObj.protocol === 'http:' || urlObj.protocol === 'https:';
        } catch {
            return false;
        }
    }

    /**
     * Sanitize emoji item by removing potentially harmful content
     */
    static sanitizeEmojiItem(item: EmojiItem): EmojiItem {
        return {
            key: item.key.trim(),
            icon: item.icon.trim(),
            text: item.text.trim(),
            type: item.type,
            category: item.category.trim(),
            url: item.url?.trim(),
            originalPath: item.originalPath?.trim()
        };
    }

    /**
     * Sanitize emoji collection
     */
    static sanitizeEmojiCollection(collection: EmojiCollection): EmojiCollection {
        return {
            name: collection.name.trim(),
            type: collection.type,
            items: collection.items.map(item => this.sanitizeEmojiItem(item)),
            source: collection.source.trim()
        };
    }
}