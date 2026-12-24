import { Editor, MarkdownView, Notice, Plugin, requireApiVersion } from 'obsidian';
import { EmojiPickerModal } from './src/emoji-picker-modal';
import { EmojiSelectorSettings, DEFAULT_SETTINGS } from './src/types';
import { EmojiManager } from './src/emoji-manager';
import { EmojiSelectorSettingTab } from './src/settings-tab';
import { EmojiSuggest } from './src/emoji-suggest';
import { EmojiFormatter } from './src/emoji-formatter';
import { i18n } from './src/i18n';
import { perfMonitor } from './src/performance-monitor';
import { logger } from './src/logger';

const SIZE_PROPERTY = '--emoji-selector-size';

export default class EmojiSelectorPlugin extends Plugin {
    settings: EmojiSelectorSettings = { ...DEFAULT_SETTINGS };
    private manager?: EmojiManager;
    private picker?: EmojiPickerModal;
    private data: Record<string, unknown> = {};
    private writes = Promise.resolve();
    private readonly documents = new Set<Document>();

    async onload(): Promise<void> {
        perfMonitor.start('plugin-onload');
        this.data = (await this.loadData() as Record<string, unknown> | null) ?? {};
        for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof EmojiSelectorSettings)[]) {
            const value = this.data[key];
            if (typeof value === typeof DEFAULT_SETTINGS[key]) Object.assign(this.settings, { [key]: value });
        }
        logger.setLogLevel(this.settings.debugLogLevel);
        this.documents.add(this.app.workspace.containerEl.ownerDocument);
        if (requireApiVersion('0.15.4')) {
            this.app.workspace.iterateAllLeaves(leaf => this.documents.add(leaf.getContainer().win.document));
            this.registerEvent(this.app.workspace.on('window-open', (_, win) => {
                this.documents.add(win.document);
                this.applySize();
            }));
            this.registerEvent(this.app.workspace.on('window-close', (_, win) => this.documents.delete(win.document)));
        }
        this.applySize();

        this.addSettingTab(new EmojiSelectorSettingTab(this.app, this));
        this.addCommand({
            id: 'open-emoji-picker',
            name: i18n.t('openEmojiPicker'),
            editorCallback: editor => this.openEmojiPicker(editor)
        });
        this.addRibbonIcon('smile', i18n.t('openEmojiPicker'), () => {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            if (view) this.openEmojiPicker(view.editor);
            else new Notice(i18n.t('noActiveCollection'));
        });
        // onTrigger checks the live setting. Register only once per plugin lifetime.
        this.registerEditorSuggest(new EmojiSuggest(this));
        perfMonitor.end('plugin-onload');
        perfMonitor.logMetrics();
    }

    onunload(): void {
        this.picker?.close();
        for (const doc of this.documents) doc.body.style.removeProperty(SIZE_PROPERTY);
        this.documents.clear();
    }

    private applySize(): void {
        const size = this.settings.emojiSize;
        const value = CSS.supports('height', size) ? size : DEFAULT_SETTINGS.emojiSize;
        for (const doc of this.documents) doc.body.style.setProperty(SIZE_PROPERTY, value);
    }

    get emojiManager(): EmojiManager {
        return this.manager ??= new EmojiManager(
            this.settings, this.app,
            patch => this.persist(patch),
            () => Promise.resolve({ recentEmojis: this.data.recentEmojis }),
            this.data.emojiJsonCache
        );
    }

    // Recent items and settings share data.json. Publish the merged snapshot
    // immediately so a fast tab switch cannot overwrite a pending recent item.
    private persist(patch: Record<string, unknown>): Promise<void> {
        this.data = { ...this.data, ...patch };
        const snapshot = this.data;
        const write = this.writes.then(() => this.saveData(snapshot));
        this.writes = write.catch(error => logger.error('Failed to save plugin data', error));
        return write;
    }

    saveSettings(): Promise<void> {
        if (this.data.emojiSize !== this.settings.emojiSize) this.applySize();
        if (this.manager && this.data.maxRecentEmojis !== this.settings.maxRecentEmojis) {
            void this.manager.updateMaxRecent(this.settings.maxRecentEmojis);
        }
        logger.setLogLevel(this.settings.debugLogLevel);
        return this.persist({ ...this.settings });
    }

    private openEmojiPicker(editor: Editor): void {
        this.picker?.close();
        this.picker = new EmojiPickerModal(this.app, this.emojiManager, this.settings,
            tab => {
                if (this.settings.rememberLastCollection && this.settings.lastSelectedCollection !== tab) {
                    this.settings.lastSelectedCollection = tab;
                    void this.saveSettings().catch(error => logger.warn('Could not remember tab', error));
                }
            },
            (emoji, multi) => editor.replaceSelection(EmojiFormatter.formatInsertion(emoji, this.settings, multi)),
            () => { this.picker = undefined; }
        );
        this.picker.open();
    }
}
