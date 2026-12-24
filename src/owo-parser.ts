import { requestUrl, App, TFile, normalizePath } from 'obsidian';
import { EmojiItem, EmojiCollection } from './types';
import { EmojiValidator } from './emoji-storage';
import { EmojiCacheManager } from './emoji-cache';

/**
 * Structure of an OWO.json file
 */
interface OwoFileStructure {
    [categoryName: string]: {
        type: 'emoticon' | 'emoji' | 'image';
        container: Array<{
            icon: string;
            text: string;
        }>;
    };
}

/**
 * Parser for OWO.json files
 */
export class OwoFileParser {
    private static cacheManager: EmojiCacheManager | null = null;
    private static app: App | null = null;
    private static invalidPathCount: number = 0;

    /**
     * Set the cache manager instance
     */
    static setCacheManager(cacheManager: EmojiCacheManager): void {
        this.cacheManager = cacheManager;
    }

    /**
     * Set the app instance for vault access
     */
    static setApp(app: App): void {
        this.app = app;
    }

    /**
     * Get and reset invalid path count
     */
    static getAndResetInvalidPathCount(): number {
        const count = this.invalidPathCount;
        this.invalidPathCount = 0;
        return count;
    }

    /**
     * Load and parse OWO.json files from URLs with caching
     */
    static async loadFromUrls(urls: string[], forceRefresh: boolean = false): Promise<EmojiCollection[]> {
        const allCollections: EmojiCollection[] = [];

        for (const url of urls) {
            try {
                const collections = await this.loadFromUrl(url.trim(), forceRefresh);
                allCollections.push(...collections);
            } catch (error) {
                console.error(`Failed to load OWO file from URL ${url}:`, error);
                // Continue loading other URLs even if one fails
            }
        }

        return this.mergeCollections(allCollections);
    }

    /**
     * Load and parse a single OWO.json file from URL or local path with caching
     */
    static async loadFromUrl(url: string, forceRefresh: boolean = false): Promise<EmojiCollection[]> {
        if (!url || !url.trim()) {
            return [];
        }

        // Check if it's a URL or local file path
        const isUrl = url.startsWith('http://') || url.startsWith('https://');

        if (!isUrl) {
            // Load from local file in vault
            return this.loadFromLocalFile(url, forceRefresh);
        }

        // Validate URL format
        try {
            new URL(url);
        } catch {
            throw new Error(`Invalid URL format: ${url}`);
        }

        // Check cache first (unless force refresh)
        if (!forceRefresh && this.cacheManager) {
            const cachedData = this.cacheManager.getCachedData(url);
            if (cachedData) {
                return this.parseOwoData(cachedData, url);
            }
        }

        try {
            const response = await requestUrl({ url });

            // requestUrl throws on 400+ status by default, so we don't need to check response.ok
            const jsonData: unknown = JSON.parse(response.text);

            const collections = this.parseOwoData(jsonData, url);
            // Cache only validated data
            if (this.cacheManager) {
                const etag = response.headers['etag'] || response.headers['ETag'] || undefined;
                this.cacheManager.setCachedData(url, jsonData, etag);
            }

            return collections;
        } catch (error) {
            if (error instanceof TypeError) {
                throw new Error(`Network error loading ${url}: ${error.message}`);
            }
            throw error;
        }
    }

    /**
     * Load and parse a local file from vault
     */
    private static async loadFromLocalFile(filePath: string, forceRefresh: boolean = false): Promise<EmojiCollection[]> {
        if (!this.app) {
            throw new Error('App instance not set. Cannot load local files.');
        }

        // Check cache first (unless force refresh)
        if (!forceRefresh && this.cacheManager) {
            const cachedData = this.cacheManager.getCachedData(filePath);
            if (cachedData) {
                return this.parseOwoData(cachedData, filePath);
            }
        }

        try {
            const content = await this.app.vault.adapter.read(normalizePath(filePath));
            const jsonData: unknown = JSON.parse(content);

            const collections = this.parseOwoData(jsonData, filePath);
            // Cache only validated data
            if (this.cacheManager) {
                this.cacheManager.setCachedData(filePath, jsonData);
            }

            return collections;
        } catch (error) {
            throw new Error(`Failed to load local file ${filePath}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * Parse an OWO.json file from file content
     */
    static parseOwoContent(content: string, filePath: string): EmojiCollection[] {
        try {
            const data: unknown = JSON.parse(content);
            return this.parseOwoData(data, filePath);
        } catch (error) {
            console.error(`Failed to parse OWO file ${filePath}:`, error);
            throw new Error(`Invalid JSON in file ${filePath}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /**
     * Parse OWO data structure into emoji collections
     */
    static parseOwoData(data: unknown, filePath: string): EmojiCollection[] {
        if (!this.validateOwoStructure(data)) {
            throw new Error(`Invalid OWO file structure in ${filePath}`);
        }

        const collections: EmojiCollection[] = [];

        for (const [categoryName, categoryData] of Object.entries(data)) {
            try {
                const collection = this.parseCategory(categoryName, categoryData, filePath);
                if (collection.items.length > 0) {
                    collections.push(collection);
                }
            } catch (error) {
                console.warn(`Skipping category ${categoryName} in ${filePath}:`, error instanceof Error ? error.message : String(error));
            }
        }

        return collections;
    }

    /**
     * Parse a single category into an emoji collection
     */
    private static parseCategory(
        categoryName: string,
        categoryData: OwoFileStructure[string],
        filePath: string
    ): EmojiCollection {
        const items: EmojiItem[] = [];

        for (let i = 0; i < categoryData.container.length; i++) {
            const item = categoryData.container[i];

            try {
                const emojiItem = this.parseEmojiItem(item, categoryName, categoryData.type, i);
                if (EmojiValidator.validateEmojiItem(emojiItem)) {
                    items.push(EmojiValidator.sanitizeEmojiItem(emojiItem));
                } else {
                    console.warn(`Invalid emoji item at index ${i} in category ${categoryName}`);
                }
            } catch (error) {
                console.warn(`Failed to parse emoji item at index ${i} in category ${categoryName}:`, error instanceof Error ? error.message : String(error));
            }
        }

        // Validate unique keys within collection
        if (!EmojiValidator.validateUniqueKeys(items)) {
            console.warn(`Duplicate emoji keys found in category ${categoryName} from ${filePath}`);
        }

        const collection: EmojiCollection = {
            name: categoryName,
            type: categoryData.type,
            items,
            source: filePath
        };

        return collection;
    }

    /**
     * Parse a single emoji item from OWO format
     */
    private static parseEmojiItem(
        item: { icon: string; text: string },
        category: string,
        type: 'emoticon' | 'emoji' | 'image',
        index: number
    ): EmojiItem {
        if (!item.icon || !item.text) {
            throw new Error('Missing required icon or text field');
        }

        // Generate a unique key based on category and index
        const key = `${category.toLowerCase().replace(/\s+/g, '_')}_${index}`;

        let processedIcon = item.icon;
        let url: string | undefined;
        let originalPath: string | undefined;

        // For image type, extract URL from HTML img tag if present
        if (type === 'image') {
            const extractedUrl = this.extractUrlFromHtml(item.icon);
            const rawPath = extractedUrl || item.icon;
            
            // Store original path for document insertion
            originalPath = rawPath;
            
            // Convert to resource path for picker display
            url = this.convertToResourcePath(rawPath);
            processedIcon = rawPath;
        }

        const emojiItem: EmojiItem = {
            key,
            icon: processedIcon,
            text: item.text,
            type,
            category,
            url,
            originalPath
        };

        return emojiItem;
    }

    /**
     * Convert local vault path to resource path for display
     * Generates temporary blob URLs that are valid for the current session
     * Public static method to allow regeneration from recent emoji manager
     */
    static convertToResourcePath(path: string): string {
        // If it's already a remote URL, return as-is
        if (path.startsWith('http://') || path.startsWith('https://')) {
            return path;
        }

        // Handle Wiki-link format
        let cleanPath = path;
        if (path.startsWith('[[') && path.endsWith(']]')) {
            cleanPath = path.slice(2, -2);
        }

        cleanPath = cleanPath.startsWith('/') ? cleanPath.slice(1) : cleanPath;

        // For local paths, check if file exists and convert to resource path
        if (this.app) {
            const file = this.app.vault.getAbstractFileByPath(normalizePath(cleanPath));
            if (file instanceof TFile) {
                // Generate temporary resource path (blob URL) for display
                // Note: This URL is temporary and only valid in current session
                return this.app.vault.getResourcePath(file);
            }
            // File doesn't exist - increment counter
            this.invalidPathCount++;
        }

        return path;
    }

    /**
     * Extract URL from HTML img tag
     */
    private static extractUrlFromHtml(htmlString: string): string | null {
        // Match src attribute in img tag
        const srcMatch = htmlString.match(/src=['"]([^'"]+)['"]/i);
        return srcMatch ? srcMatch[1] : null;
    }

    /**
     * Validate the basic structure of an OWO file
     */
    static validateOwoStructure(data: unknown): data is OwoFileStructure {
        if (!data || typeof data !== 'object') {
            return false;
        }

        for (const [categoryName, categoryData] of Object.entries(data)) {
            if (typeof categoryName !== 'string' || !categoryName.trim()) {
                return false;
            }

            if (!categoryData || typeof categoryData !== 'object') {
                return false;
            }

            const category = categoryData as Record<string, unknown>;

            // Check required fields
            if (!category.type || !['emoticon', 'emoji', 'image'].includes(category.type as string)) {
                return false;
            }

            if (!Array.isArray(category.container)) {
                return false;
            }

            // Validate container items
            for (const item of category.container) {
                if (!item || typeof item !== 'object') {
                    return false;
                }

                const containerItem = item as Record<string, unknown>;

                if (typeof containerItem.icon !== 'string' || !containerItem.icon.trim()) {
                    return false;
                }

                if (typeof containerItem.text !== 'string' || !containerItem.text.trim()) {
                    return false;
                }
            }
        }

        return true;
    }

    /**
     * Merge multiple emoji collections, handling name conflicts
     */
    static mergeCollections(collections: EmojiCollection[]): EmojiCollection[] {
        const merged = new Map<string, EmojiCollection>();
        const keys = new Map<string, EmojiItem>();
        for (const collection of collections) {
            let group = merged.get(collection.name);
            if (!group) {
                group = { ...collection, items: [] };
                merged.set(collection.name, group);
            } else {
                group.source += ', ' + collection.source;
            }
            for (const item of collection.items) {
                // OWO indices restart at zero in every source. Preserve distinct
                // items that would otherwise collide in search and recent history.
                let key = item.key;
                const existing = keys.get(key);
                if (existing) {
                    if (existing.icon === item.icon && existing.text === item.text &&
                        existing.category === item.category && existing.type === item.type) continue;
                    let suffix = group.items.length;
                    do { key = item.key + '_' + suffix++; } while (keys.has(key));
                }
                keys.set(key, item);
                group.items.push(key === item.key ? item : { ...item, key });
            }
        }
        return Array.from(merged.values());
    }
}
