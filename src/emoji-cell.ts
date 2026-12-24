import type { EmojiItem } from './types';

export function renderEmoji(cell: HTMLElement, emoji: EmojiItem, classes: string): void {
    cell.title = emoji.text;
    cell.setAttribute('aria-label', emoji.text);
    if (emoji.type === 'image' && emoji.url) {
        cell.addClass('emoji-pending');
        const image = cell.createEl('img', {
            cls: ('emoji-image ' + classes).trim(),
            attr: { alt: '', decoding: 'async', loading: cell.tagName === 'BUTTON' ? 'eager' : 'lazy', draggable: 'false', src: emoji.url }
        });
        image.addEventListener('load', () => cell.removeClass('emoji-pending'), { once: true });
        image.addEventListener('error', () => {
            cell.removeClass('emoji-pending');
            image.remove();
            cell.createSpan({ cls: 'emoji-fallback', text: emoji.text });
        }, { once: true });
    } else {
        cell.createSpan({ text: emoji.icon, cls: ('emoji-text ' + classes).trim() });
    }
}
