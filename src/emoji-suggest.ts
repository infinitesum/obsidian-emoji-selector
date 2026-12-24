import { EditorSuggest, Editor, EditorPosition, EditorSuggestTriggerInfo, EditorSuggestContext } from 'obsidian';
import { DEFAULT_SETTINGS, EmojiItem } from './types';
import EmojiSelectorPlugin from '../main';
import { EmojiFormatter } from './emoji-formatter';

/**
 * EditorSuggest implementation for quick emoji insertion
 * Triggers when user types :emoji_name and shows a dropdown with matching emojis
 */
export class EmojiSuggest extends EditorSuggest<EmojiItem> {
    private plugin: EmojiSelectorPlugin;
    private triggerRegex: RegExp | null = null;
    private lastConfig: string = '';

    constructor(plugin: EmojiSelectorPlugin) {
        super(plugin.app);
        this.plugin = plugin;
        this.limit = 50;
    }

    onTrigger(cursor: EditorPosition, editor: Editor): EditorSuggestTriggerInfo | null {
        if (!this.plugin.settings.enableQuickInsertion) {
            return null;
        }

        // Build/update regex only when config changes
        const config = this.plugin.settings.quickInsertionTrigger || DEFAULT_SETTINGS.quickInsertionTrigger;
        if (config !== this.lastConfig) {
            this.lastConfig = config;
            const triggers = config.split('|').filter(Boolean).sort((a, b) => b.length - a.length)
                .map(part => part.replace(/[.*+?^${}()[\]\\]/g, '\\$&'));
            this.triggerRegex = triggers.length ? new RegExp(`(${triggers.join('|')})(\\S*)$`) : null;
        }

        if (!this.triggerRegex) return null;

        const beforeCursor = editor.getLine(cursor.line).substring(0, cursor.ch);
        const match = beforeCursor.match(this.triggerRegex);

        if (match) {
            return {
                start: { line: cursor.line, ch: cursor.ch - match[0].length },
                end: { line: cursor.line, ch: cursor.ch },
                query: match[2]
            };
        }

        return null;
    }

    /**
     * Generate emoji suggestions based on the query with advanced search support
     */
    async getSuggestions(context: EditorSuggestContext): Promise<EmojiItem[]> {
        const { query } = context;

        // Ensure emoji manager is initialized
        const emojiManager = this.plugin.emojiManager;

        // Ensure emoji collections are loaded before searching
        // This is critical for quick insertion to work immediately after plugin load
        if (emojiManager.getTotalEmojiCount() === 0) {
            try {
                await emojiManager.loadEmojiCollections();
            } catch (error) {
                console.warn('Failed to load emoji collections for quick insertion:', error);
                return []; // Return empty array if loading fails
            }
        }

        // Use advanced search for better results (supports regex, fuzzy matching, collection filtering)
        const results = emojiManager.advancedSearchWithCollections(query);
        // Rank in one pass. Preserve pack order within each rank and avoid
        // sorting thousands of matches that will never be displayed.
        if (!query) return results.slice(0, this.limit);
        const lower = query.toLowerCase();
        const buckets: EmojiItem[][] = [[], [], [], []];
        for (const item of results) {
            const rank = item.key === query ? 0 : item.key.toLowerCase().startsWith(lower) ? 1 :
                item.text.toLowerCase().startsWith(lower) ? 2 : 3;
            if (buckets[rank].length < this.limit) buckets[rank].push(item);
        }
        return buckets.flat().slice(0, this.limit);
    }

    /**
     * Render each suggestion item in the dropdown
     */
    renderSuggestion(emoji: EmojiItem, el: HTMLElement): void {
        el.addClass('emoji-suggest-item');

        // Create emoji preview
        const emojiPreview = el.createDiv('emoji-suggest-preview');
        if (emoji.type === 'image' && emoji.url) {
            emojiPreview.createEl('img', {
                attr: {
                    src: emoji.url,
                    alt: emoji.text,
                    title: emoji.text
                },
                cls: 'emoji-suggest-image'
            });
            // Styles are now handled by CSS class 'emoji-suggest-image'
        } else {
            emojiPreview.createSpan({
                text: emoji.icon,
                cls: 'emoji-suggest-text'
            });
            // Styles are now handled by CSS class 'emoji-suggest-text'
        }

        // Create text info
        const textInfo = el.createDiv('emoji-suggest-info');
        const keyEl = textInfo.createDiv('emoji-suggest-key');
        keyEl.textContent = `:${emoji.key}:`;
        // Styles are now handled by CSS class 'emoji-suggest-key'

        const descEl = textInfo.createDiv('emoji-suggest-desc');
        descEl.textContent = emoji.text;
        // Styles are now handled by CSS class 'emoji-suggest-desc'

        // Add category if available
        if (emoji.category) {
            const categoryEl = textInfo.createDiv('emoji-suggest-category');
            categoryEl.textContent = emoji.category;
            // Styles are now handled by CSS class 'emoji-suggest-category'
        }
    }

    /**
     * Handle when user selects a suggestion
     */
    selectSuggestion(emoji: EmojiItem): void {
        if (!this.context) return;
        const { editor, start, end } = this.context;
        editor.replaceRange(EmojiFormatter.formatInsertion(emoji, this.plugin.settings), start, end);
        this.close();
        void this.plugin.emojiManager.addToRecent(emoji).catch(error => console.warn('Failed to save recent emoji', error));
    }
}
