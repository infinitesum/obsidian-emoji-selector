import { App, Modal, Platform } from 'obsidian';
import type { EmojiManager } from './emoji-manager';
import type { EmojiItem, EmojiSelectorSettings } from './types';
import { VirtualEmojiRenderer } from './virtual-emoji-renderer';
import { RandomEmojiStrip } from './random-emoji-strip';
import { i18n } from './i18n';

interface PickerTab {
    id: string;
    name: string;
    items: EmojiItem[];
    button: HTMLButtonElement;
}

export class EmojiPickerModal extends Modal {
    private input!: HTMLInputElement;
    private viewport!: HTMLElement;
    private grid!: HTMLElement;
    private tabBar!: HTMLElement;
    private toggle!: HTMLInputElement;
    private status!: HTMLElement;
    private readonly tabs: PickerTab[] = [];
    private active?: PickerTab;
    private renderer?: VirtualEmojiRenderer;
    private strip?: RandomEmojiStrip;
    private searchTimer?: number;
    private query = '';

    constructor(
        app: App,
        private readonly manager: EmojiManager,
        private readonly settings: EmojiSelectorSettings,
        private readonly remember: (tab: string) => void,
        private readonly onSelect: (emoji: EmojiItem, multi: boolean) => void,
        private readonly onDismiss: () => void
    ) {
        super(app);
    }

    onOpen(): void {
        this.modalEl.addClass('emoji-picker-modal');
        this.titleEl.setText(i18n.t('openEmojiPicker'));
        const header = this.contentEl.createDiv('emoji-header-container');
        this.input = header.createEl('input', {
            type: 'search', cls: 'emoji-search-input', placeholder: i18n.t('searchPlaceholder'),
            attr: { 'aria-label': i18n.t('searchPlaceholder') }
        });
        const label = header.createEl('label', { cls: 'emoji-multi-select-label', text: i18n.t('multiSelect') });
        this.toggle = label.createEl('input', { type: 'checkbox' });
        this.tabBar = this.contentEl.createDiv('emoji-tabs');
        this.viewport = this.contentEl.createDiv('emoji-scroll-container');
        this.status = this.viewport.createDiv({ cls: 'emoji-status', attr: { role: 'status' } });
        this.grid = this.viewport.createDiv({
            cls: 'emoji-container', attr: { role: 'listbox', tabindex: '0', 'aria-label': i18n.t('openEmojiPicker') }
        });
        this.renderer = new VirtualEmojiRenderer(this.grid, this.viewport,
            emoji => this.select(emoji), this.settings.customCssClasses);

        this.input.addEventListener('input', () => {
            this.clearSearchTimer();
            if (this.input.value.trim().length <= 1) this.search();
            else this.searchTimer = this.input.ownerDocument.defaultView!.setTimeout(() => this.search(), 50);
        });
        this.input.addEventListener('keydown', this.onKey);
        this.grid.addEventListener('keydown', this.onKey);
        if (!Platform.isMobile) this.input.focus();
        this.status.setText(i18n.t('loadingEmojis'));
        void this.load();
    }

    onClose(): void {
        this.clearSearchTimer();
        this.renderer?.destroy();
        this.renderer = undefined;
        this.strip?.destroy();
        this.contentEl.empty();
        this.onDismiss();
    }

    private async load(): Promise<void> {
        try {
            if (!this.manager.getTotalEmojiCount()) await this.manager.loadEmojiCollections();
            if (!this.renderer) return;
            const all = this.manager.getAllEmojis();
            if (!all.length) {
                this.status.setText([i18n.t('noEmojiCollections'), i18n.t('addOwoJsonUrls')].join(' '));
                return;
            }
            const recent = await this.manager.getRecentEmojis();
            if (!this.renderer) return;

            if (this.settings.enableRandomEmojis) {
                this.strip = new RandomEmojiStrip(this.tabBar, all, this.settings.customCssClasses,
                    emoji => this.select(emoji));
            }
            const recentTab = recent.length ? this.addTab('recent', i18n.t('recent'), recent) : undefined;
            const packs = this.manager.getAllCollections().map(pack =>
                this.addTab('pack:' + pack.name, pack.name, pack.items));
            const allTab = this.addTab('all', i18n.t('all'), all);
            const saved = this.settings.lastSelectedCollection;
            // Older settings stored lowercase pack names without a prefix.
            const remembered = this.settings.rememberLastCollection
                ? this.tabs.find(tab => tab.id === saved) ??
                    packs.find(tab => tab.name.toLowerCase() === saved.toLowerCase())
                : undefined;
            const preferred = this.settings.preferRecentOverRemembered ? recentTab : undefined;
            this.activate(preferred ?? remembered ?? recentTab ?? packs[0] ?? allTab, false);
        } catch (error) {
            console.error('Failed to load emojis', error);
            if (this.renderer) this.status.setText(i18n.t('failedToLoadCollections'));
        }
    }

    private addTab(id: string, name: string, items: EmojiItem[]): PickerTab {
        const button = this.tabBar.createEl('button', {
            cls: 'emoji-tab', attr: { type: 'button', 'aria-pressed': 'false' }
        });
        button.createSpan({ text: name });
        button.createSpan({ cls: 'emoji-tab-count', text: String(items.length) });
        const tab = { id, name, items, button };
        this.tabs.push(tab);
        button.addEventListener('click', () => this.activate(tab));
        return tab;
    }

    private activate(tab: PickerTab, clicked = true): void {
        this.clearSearchTimer();
        if (clicked) {
            this.input.value = '';
            // Keep ordinary pack names readable by older plugin versions.
            const reserved = /^(?:all$|recent$|pack:)/i.test(tab.name);
            this.remember(tab.id.startsWith('pack:') && !reserved ? tab.name : tab.id);
        }
        this.active?.button.setAttribute('aria-pressed', 'false');
        this.active = tab;
        tab.button.setAttribute('aria-pressed', 'true');
        tab.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        this.search(true);
        if (clicked && !Platform.isMobile) this.input.focus({ preventScroll: true });
    }

    private clearSearchTimer(): void {
        this.input.ownerDocument.defaultView?.clearTimeout(this.searchTimer);
        this.searchTimer = undefined;
    }

    private search(force = false): void {
        if (!this.active || !this.renderer) return;
        const query = this.input.value.trim();
        if (!force && query === this.query) return;
        this.query = query;
        const items = query ? this.manager.advancedSearchWithCollections(query) : this.active.items;
        this.status.setText(items.length ? '' : i18n.t('noEmojisFound'));
        this.renderer.setEmojis(items);
    }

    private readonly onKey = (event: KeyboardEvent): void => {
        if (event.isComposing || !this.renderer) return;
        const grid = event.currentTarget === this.grid;
        if (this.searchTimer !== undefined && ['Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
            this.clearSearchTimer();
            this.search();
        }
        switch (event.key) {
            case 'Tab': {
                if (!this.active) return;
                const index = this.tabs.indexOf(this.active) + (event.shiftKey ? -1 : 1);
                this.activate(this.tabs[(index + this.tabs.length) % this.tabs.length]);
                break;
            }
            case 'ArrowUp':
            case 'ArrowDown':
                if (event.altKey && event.key === 'ArrowUp' && this.strip) this.strip.focus();
                else this.renderer.navigate(event.key === 'ArrowUp' ? -1 : 1, grid);
                break;
            case 'ArrowLeft':
            case 'ArrowRight': {
                const left = event.key === 'ArrowLeft';
                if (grid) this.renderer.navigate(left ? -1 : 1);
                else if (this.input.selectionStart === this.input.selectionEnd &&
                    this.input.selectionStart === (left ? 0 : this.input.value.length)) this.renderer.focus();
                else return;
                break;
            }
            case ' ':
                if (!grid) return;
                this.renderer.insertSelection();
                break;
            case 'Enter':
                this.renderer.insertSelection();
                break;
            case 'm':
            case 'M':
                if (!event.ctrlKey && !event.metaKey) return;
                this.toggle.checked = !this.toggle.checked;
                break;
            default:
                return;
        }
        event.preventDefault();
    };

    private select(emoji: EmojiItem): void {
        this.onSelect(emoji, this.toggle.checked);
        void this.manager.addToRecent(emoji).catch(error => console.warn('Failed to save recent emoji', error));
        if (!this.toggle.checked) this.close();
    }
}
