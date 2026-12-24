import type { EmojiItem, EmojiSelectorSettings } from './types';

/**
 * Utility class for formatting emoji output
 * Shared between main plugin and emoji-suggest
 */
export class EmojiFormatter {
    static formatInsertion(emoji: EmojiItem, settings: EmojiSelectorSettings, multi = false): string {
        const space = multi ? settings.addSpaceAfterEmojiInMultiSelect : settings.addSpaceAfterEmoji;
        return this.generateEmojiHtml(emoji, settings) + (space ? ' ' : '');
    }

    /**
     * Generate HTML/Wiki-link for emoji insertion
     */
    public static generateEmojiHtml(emoji: EmojiItem, settings: EmojiSelectorSettings): string {
        if (emoji.type !== 'image' && !settings.customEmojiTemplate) return emoji.icon;
        // 判断是否为本地图片：有 originalPath 且不是远程 URL
        const isLocalImage = emoji.originalPath && 
            !emoji.originalPath.startsWith('http://') && 
            !emoji.originalPath.startsWith('https://');
        
        // 本地图片使用本地模板,留空则使用默认模板
        if (isLocalImage) {
            const localTemplate = settings.customLocalEmojiTemplate || 
                '<img src="{path}" alt="{text}" title="{text}" class="{classes}">';
            return this.applyEmojiTemplate(emoji, localTemplate, settings);
        }
        
        // 远程图片使用远程模板,留空则使用标准 HTML
        const remoteTemplate = settings.customEmojiTemplate || 
            '<img src="{url}" alt="{text}" title="{text}" class="{classes}">';
        return this.applyEmojiTemplate(emoji, remoteTemplate, settings);
    }

    /**
     * Apply custom emoji template with variable substitution
     */
    private static applyEmojiTemplate(emoji: EmojiItem, template: string, settings: EmojiSelectorSettings): string {
        // Only calculate filename if template uses these variables (performance optimization)
        let filename = '', fullfilename = '';
        if (template.includes('{filename}') || template.includes('{fullfilename}')) {
            // Determine the source for filename extraction (prefer originalPath for local images)
            const sourceForFilename = emoji.originalPath || emoji.url || '';
            fullfilename = sourceForFilename ? sourceForFilename.substring(sourceForFilename.lastIndexOf('/') + 1) : '';
            const dotIndex = fullfilename.lastIndexOf('.');
            filename = dotIndex !== -1
                ? fullfilename.substring(0, dotIndex)
                : fullfilename;
        }

        // Build classes: base class + custom classes
        const baseClass = emoji.type === 'image' ? 'emoji-image' : 'emoji-text';
        const customClasses = settings.customCssClasses ? ` ${settings.customCssClasses}` : '';
        const allClasses = `${baseClass}${customClasses}`;

        // Create variables map
        const variables: Record<string, string> = {
            url: emoji.url ? this.sanitizeUrl(emoji.url) : '',
            path: emoji.originalPath ? this.escapeHtml(emoji.originalPath) : '', // Local path for vault images
            name: emoji.key,
            text: this.escapeHtml(emoji.text),
            category: this.escapeHtml(emoji.category),
            type: emoji.type,
            classes: allClasses,
            icon: emoji.icon,
            filename: filename,
            fullfilename: fullfilename
        };

        return template.replace(/\{(\w+)\}/g, (token: string, key: string) =>
            Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] : token);
    }

    /**
     * Sanitize URL to prevent XSS attacks
     */
    private static sanitizeUrl(url: string): string {
        // Validate remote URLs
        if (url.startsWith('http://') || url.startsWith('https://')) {
            try {
                const parsedUrl = new URL(url);
                if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
                    return parsedUrl.toString();
                }
            } catch {
                console.warn('Invalid emoji URL:', url);
                return '';
            }
        }
        
        return url;
    }

    /**
     * Escape HTML characters to prevent XSS
     */
    private static escapeHtml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
}
