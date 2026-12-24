import { App, PluginSettingTab, Setting, Notice, Modal, requireApiVersion } from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import type EmojiSelectorPlugin from '../main';
import { DEFAULT_SETTINGS, EmojiSelectorSettings } from './types';
import { i18n } from './i18n';

type Key = keyof EmojiSelectorSettings;
type Row = {
    name: string;
    desc?: string | DocumentFragment;
} & ({
    control: { key: Key; type: 'toggle' } |
        { key: Key; type: 'text' | 'textarea'; placeholder: string } |
        { key: Key; type: 'slider'; min: number; max: number; step: number };
} | { render: (setting: Setting) => void });

export class EmojiSelectorSettingTab extends PluginSettingTab {
    private previewContainer!: HTMLElement;
    private urlTextArea!: HTMLTextAreaElement;
    private updateButton!: HTMLButtonElement;
    private hasUnsavedChanges = false;
    private previewCache: Map<string, { name: string; count: number; preview?: string }> | null = null;

    constructor(app: App, readonly plugin: EmojiSelectorPlugin) {
        super(app, plugin);
    }

    private groups(): { heading?: string; items: Row[] }[] {
        const toggle = (key: Key, name: string, desc: string): Row => ({
            name, desc, control: { type: 'toggle', key }
        });
        const field = (key: Key, name: string, desc: string, placeholder: string, multiline = false): Row => ({
            name, desc: createFragment(fragment => {
                for (const part of desc.split(/(`[^`]+`)/)) {
                    if (part.startsWith('`')) fragment.createEl('code', { text: part.slice(1, -1) });
                    else fragment.appendText(part);
                }
            }),
            control: { key, type: multiline ? 'textarea' : 'text', placeholder }
        });

        return [
            { items: [
                field('emojiSize', i18n.t('emojiHeight'), i18n.t('emojiHeightDesc'), DEFAULT_SETTINGS.emojiSize),
                toggle('enableRandomEmojis', i18n.t('enableRandomEmojis'), i18n.t('enableRandomEmojisDesc')),
                toggle('rememberLastCollection', i18n.t('rememberLastCollection'), i18n.t('rememberLastCollectionDesc')),
                { name: i18n.t('owoJsonUrls'), render: row => this.renderUrlManagement(row) }
            ] },
            { heading: i18n.t('emojiSpacing'), items: [
                toggle('addSpaceAfterEmoji', i18n.t('addSpaceAfterEmojiSingle'), i18n.t('addSpaceAfterEmojiSingleDesc')),
                toggle('addSpaceAfterEmojiInMultiSelect', i18n.t('addSpaceAfterEmojiMulti'), i18n.t('addSpaceAfterEmojiMultiDesc')),
                field('customCssClasses', i18n.t('customCssClasses'), i18n.t('customCssClassesDesc'), 'my-emoji-class another-class'),
                field('customEmojiTemplate', i18n.t('customEmojiTemplate'), i18n.t('customEmojiTemplateDesc'),
                    '<img src="{url}" alt="{text}" title="{text}" class="{classes}">', true),
                field('customLocalEmojiTemplate', i18n.t('customLocalEmojiTemplate'), i18n.t('customLocalEmojiTemplateDesc'),
                    i18n.t('customLocalEmojiTemplatePlaceholder'), true)
            ] },
            { heading: i18n.t('quickInsertion'), items: [
                toggle('enableQuickInsertion', i18n.t('enableQuickInsertion'), i18n.t('enableQuickInsertionDesc')),
                field('quickInsertionTrigger', i18n.t('quickInsertionTrigger'), i18n.t('quickInsertionTriggerDesc'),
                    DEFAULT_SETTINGS.quickInsertionTrigger)
            ] },
            { heading: i18n.t('recentEmojis'), items: [
                toggle('enableRecentEmojis', i18n.t('enableRecentEmojis'), i18n.t('enableRecentEmojisDesc')),
                toggle('preferRecentOverRemembered', i18n.t('preferRecentOverRemembered'), i18n.t('preferRecentOverRememberedDesc')),
                { name: i18n.t('maxRecentEmojis'), desc: i18n.t('maxRecentEmojisDesc'),
                    control: { type: 'slider', key: 'maxRecentEmojis', min: 1, max: 50, step: 1 } },
                { name: i18n.t('clearRecentEmojis'), render: row => {
                    row.addButton(button => {
                        if (requireApiVersion('1.13.0')) button.setDestructive();
                        else button.buttonEl.addClass('mod-warning');
                        button.setButtonText(i18n.t('clearRecentEmojisButton'))
                        .onClick(async () => {
                            try {
                                await this.plugin.emojiManager.clearRecentEmojis();
                                new Notice(i18n.t('recentEmojisCleared'));
                            } catch {
                                new Notice(i18n.t('failedToClearRecentEmojis'));
                            }
                        });
                    });
                } }
            ] },
            { heading: i18n.t('advancedSearch'), items: [
                toggle('enableRegexSearch', i18n.t('enableRegexSearch'), i18n.t('enableRegexSearchDesc')),
                toggle('enableFuzzySearch', i18n.t('enableFuzzySearch'), i18n.t('enableFuzzySearchDesc')),
                { name: i18n.t('debugLevel'), render: row => {
                    row.addDropdown(dropdown => dropdown.addOptions({
                        '0': 'Debug', '1': 'Info', '2': 'Warn', '3': 'Error', '4': 'Off'
                    }).setValue(String(this.plugin.settings.debugLogLevel))
                        .onChange(value => this.setControlValue('debugLogLevel', Number(value))));
                } },
                { name: 'Summer', render: row => {
                    row.nameEl.empty();
                    row.nameEl.appendText('Made by ');
                    row.nameEl.createEl('a', { text: 'Summer', href: 'https://flyalready.com' });
                    row.controlEl.createEl('a', { text: 'v' + this.plugin.manifest.version,
                        href: 'https://github.com/infinitesum/obsidian-emoji-selector' });
                } }
            ] }
        ];
    }

    getSettingDefinitions(): SettingDefinitionItem[] {
        return this.groups().map(group => ({ ...group, type: 'group', cls: 'emoji-settings' }));
    }

    async setControlValue(key: string, value: unknown): Promise<void> {
        const settings = this.plugin.settings;
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) return;
        const fallback = DEFAULT_SETTINGS[key as Key];
        if (typeof value !== typeof fallback) return;
        Object.assign(settings, { [key]: value === '' ? fallback : value });
        if (!settings.rememberLastCollection) {
            settings.lastSelectedCollection = 'all';
        }
        await this.plugin.saveSettings();
    }

    /** Pre-1.13 Obsidian uses the same row definitions through the imperative API. */
    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.addClass('emoji-settings');
        for (const { heading, items } of this.groups()) {
            if (heading) new Setting(containerEl).setName(heading).setHeading();
            for (const item of items) {
                const row = new Setting(containerEl).setName(item.name);
                if (item.desc) row.setDesc(item.desc);
                if ('render' in item) {
                    item.render(row);
                    continue;
                }
                const control = item.control;
                const value = this.plugin.settings[control.key];
                const change = (next: unknown) => this.setControlValue(control.key, next);
                switch (control.type) {
                    case 'toggle': row.addToggle(t => t.setValue(Boolean(value)).onChange(change)); break;
                    case 'text': row.addText(t => t.setPlaceholder(control.placeholder).setValue(String(value)).onChange(change)); break;
                    case 'textarea': row.addTextArea(t => t.setPlaceholder(control.placeholder).setValue(String(value)).onChange(change)); break;
                    case 'slider': row.addSlider(t => t.setLimits(control.min, control.max, control.step)
                        .setValue(Number(value)).onChange(change)); break;
                }
            }
        }
    }

    /**
     * Update the state of the "Update Collections" button
     */
    private updateButtonState(): void {
        if (!this.updateButton) return;

        // Clear all state classes
        this.updateButton.removeClass('mod-muted', 'mod-cta', 'emoji-update-success', 'emoji-update-error');

        const isUpToDate = !this.hasUnsavedChanges;
        this.updateButton.textContent = isUpToDate ? i18n.t('loaded') : i18n.t('update');
        this.updateButton.addClass(isUpToDate ? 'mod-muted' : 'mod-cta');
        this.updateButton.disabled = isUpToDate;
    }

    /**
     * Update emoji collections from the current URL input
     */
    private async updateEmojiCollections(): Promise<void> {
        if (!this.urlTextArea) return;

        const newUrls = this.urlTextArea.value.trim();

        // Validate URLs before processing
        if (newUrls && !this.parseUrls(newUrls).every(url => this.validateUrl(url))) {
            new Notice(i18n.t('invalidUrls'));
            return;
        }

        // Show loading state
        this.updateButton.removeClass('mod-cta', 'mod-muted', 'emoji-update-success', 'emoji-update-error');
        this.updateButton.textContent = i18n.t('loading');
        this.updateButton.disabled = true;

        try {
            // Save the new URLs (auto dedupe)
            this.plugin.settings.owoJsonUrls = this.parseUrls(newUrls).join(',');
            await this.plugin.saveSettings();
            // Update textarea with deduped value
            if (this.urlTextArea) this.urlTextArea.value = this.plugin.settings.owoJsonUrls;

            // Get emoji manager and force reload emoji collections
            const emojiManager = this.plugin.emojiManager;
            await emojiManager.refresh(true);
            this.previewCache = null;

            // Update state
            this.hasUnsavedChanges = false;

            // Show success state
            this.updateButton.addClass('emoji-update-success');
            this.updateButton.textContent = i18n.t('collectionsUpdated');

            const collectionCount = emojiManager.getAllCollections().length;
            const emojiCount = emojiManager.getTotalEmojiCount();

            new Notice(i18n.t('collectionsUpdateSuccess', collectionCount.toString(), emojiCount.toString()));

        } catch (error) {
            console.error('Failed to update emoji collections:', error);

            // Show error state
            this.updateButton.addClass('emoji-update-error');
            this.updateButton.textContent = i18n.t('updateFailed');

            const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
            new Notice(i18n.t('collectionsUpdateFailed', errorMessage));

        } finally {
            this.updateButtonState();
        }
    }

    /**
     * Render URL management section: add input, preview list, collapsible raw editor
     */
    private renderUrlManagement(row: Setting): void {
        this.previewCache = null;
        this.hasUnsavedChanges = false;
        row.settingEl.addClass('emoji-pack-management');
        row.addButton(btn => btn.setButtonText(i18n.t('addUrl')).setCta().onClick(() => this.showAddUrlModal()));
        const containerEl = row.settingEl.createDiv('emoji-pack-list');
        // Preview list container with scroll
        const previewContainer = this.previewContainer = containerEl.createDiv({ cls: 'emoji-url-preview-list' });
        void this.renderPreviewList(previewContainer);

        // Collapsible raw editor with description
        const editorToggle = new Setting(containerEl)
            .setName(i18n.t('editRawConfig'))
            .setDesc(i18n.t('editRawConfigDesc'));

        const editorContainer = containerEl.createDiv({ cls: 'emoji-raw-editor hidden' });
        let isEditorVisible = false;

        editorToggle.addButton(btn => btn
            .setButtonText(i18n.t('showEditor'))
            .onClick(() => {
                isEditorVisible = !isEditorVisible;
                editorContainer.toggleClass('hidden', !isEditorVisible);
                btn.setButtonText(isEditorVisible ? i18n.t('hideEditor') : i18n.t('showEditor'));
            }));

        // Raw textarea editor using Setting component
        const rawSetting = new Setting(editorContainer);
        rawSetting.settingEl.addClass('emoji-setting-multiline');
        rawSetting.infoEl.remove(); // 移除空的 info 区域

        const duplicateWarning = editorContainer.createDiv({ cls: 'emoji-duplicate-warning' });

        rawSetting.addTextArea(text => {
            this.urlTextArea = text.inputEl;
            text.setPlaceholder('https://example.com/emojis.json')
                .setValue(this.plugin.settings.owoJsonUrls)
                .onChange((value) => {
                    this.hasUnsavedChanges = value.trim() !== this.plugin.settings.owoJsonUrls.trim();
                    // 检测重复（复用 parseUrls 逻辑）
                    const rawUrls = value.split(',').map(s => s.trim()).filter(Boolean);
                    const uniqueCount = new Set(rawUrls).size;
                    const dupCount = rawUrls.length - uniqueCount;
                    duplicateWarning.textContent = dupCount > 0 ? i18n.t('duplicateWarning', String(dupCount)) : '';
                    duplicateWarning.toggleClass('mod-warning', dupCount > 0);
                    this.updateButtonState();
                });
        });

        rawSetting.addButton(button => {
            this.updateButton = button.buttonEl;
            button.setButtonText(i18n.t('updateCollections'))
                .onClick(async () => {
                    await this.updateEmojiCollections();
                    duplicateWarning.textContent = '';
                    void this.renderPreviewList(previewContainer);
                });
        });

        this.updateButtonState();
    }

    /**
     * Show modal to add new URLs
     */
    private showAddUrlModal(): void {
        const add = (urls: string[]) => this.handleAddUrls(urls);
        const modal = new class extends Modal {
            private inputValue = '';

            onOpen() {
                this.titleEl.setText(i18n.t('addUrlTitle'));
                const { contentEl } = this;

                // 说明文字
                const descEl = contentEl.createEl('p', { cls: 'setting-item-description' });
                descEl.createSpan({ text: i18n.t('addUrlDesc1') });
                descEl.createEl('a', { text: 'emoticons.hzchu.top', href: 'https://emoticons.hzchu.top/', attr: { target: '_blank' } });
                descEl.createSpan({ text: i18n.t('addUrlDesc2') });

                // 输入框
                new Setting(contentEl).addTextArea(text => {
                    text.inputEl.addClass('emoji-add-input');
                    text.setPlaceholder(i18n.t('addUrlInputHint'));
                    text.inputEl.rows = 5;
                    text.inputEl.focus();
                    text.onChange(v => this.inputValue = v);
                });

                // 按钮
                new Setting(contentEl)
                    .addButton(btn => btn.setButtonText(i18n.t('cancel')).onClick(() => this.close()))
                    .addButton(btn => btn.setButtonText(i18n.t('confirm')).setCta().onClick(() => this.submit()));
            }

            private async submit() {
                const urls = this.inputValue.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
                this.close();
                await add(urls);
            }

            onClose() { this.contentEl.empty(); }
        }(this.app);
        modal.open();
    }

    /**
     * Handle adding new URLs
     */
    private async handleAddUrls(urls: string[]): Promise<void> {
        const valid = [...new Set(urls.filter(u => this.validateUrl(u)))];
        if (valid.length === 0) { new Notice(i18n.t('invalidUrls')); return; }
        const existing = this.parseUrls(this.plugin.settings.owoJsonUrls);
        const newUrls = valid.filter(u => !existing.includes(u));
        if (newUrls.length === 0) { new Notice(i18n.t('urlExists')); return; }
        // 新 URL 添加到最前面
        this.plugin.settings.owoJsonUrls = [...newUrls, ...existing].join(',');
        await this.plugin.saveSettings();
        const mgr = this.plugin.emojiManager;
        await mgr.refresh();
        const loaded = mgr.getCollectionPreviews().filter(p => newUrls.includes(p.url)).length;
        new Notice(i18n.t('urlAdded', loaded.toString()));
        if (this.urlTextArea) this.urlTextArea.value = this.plugin.settings.owoJsonUrls;
        this.previewCache = null;
        await this.renderPreviewList(this.previewContainer);
    }

    private parseUrls(urlString: string): string[] {
        if (!urlString) return [];
        // 自动去重
        const urls = urlString.split(',').map(s => s.trim()).filter(Boolean);
        return [...new Set(urls)];
    }

    /**
     * Render collections preview list with delete/sort (uses cached data if available)
     */
    private async renderPreviewList(container: HTMLElement): Promise<void> {
        container.empty();
        const urls = this.parseUrls(this.plugin.settings.owoJsonUrls);
        if (urls.length === 0) {
            container.createDiv({ text: i18n.t('noUrlsConfigured'), cls: 'emoji-url-empty' });
            return;
        }

        // 在首次加载时获取预览数据（包含随机图片）
        if (!this.previewCache) {
            this.previewCache = new Map();
            try {
                const mgr = this.plugin.emojiManager;
                if (mgr.getTotalEmojiCount() === 0) {
                    await mgr.loadEmojiCollections();
                }
                if (container !== this.previewContainer) return;
                for (const p of mgr.getCollectionPreviews()) {
                    this.previewCache.set(p.url, p);
                }
            } catch (error) { console.warn('Could not load previews', error); }
        }

        for (let i = 0; i < urls.length; i++) {
            const url = urls[i];
            const info = this.previewCache.get(url);
            const row = container.createDiv({ cls: 'emoji-url-row', attr: { draggable: 'true', 'data-index': String(i) } });

            // 拖拽排序
            row.ondragstart = (e) => { e.dataTransfer?.setData('text/plain', String(i)); row.addClass('dragging'); };
            row.ondragend = () => row.removeClass('dragging');
            row.ondragover = (e) => { e.preventDefault(); row.addClass('drag-over'); };
            row.ondragleave = () => row.removeClass('drag-over');
            row.ondrop = async (e) => {
                e.preventDefault();
                row.removeClass('drag-over');
                const from = parseInt(e.dataTransfer?.getData('text/plain') || '-1');
                if (from >= 0 && from < urls.length && from !== i) {
                    const arr = this.parseUrls(this.plugin.settings.owoJsonUrls);
                    const [item] = arr.splice(from, 1);
                    arr.splice(i, 0, item);
                    this.plugin.settings.owoJsonUrls = arr.join(',');
                    await this.plugin.saveSettings();
                    await this.plugin.emojiManager.refresh();
                    if (this.urlTextArea) this.urlTextArea.value = this.plugin.settings.owoJsonUrls;
                    await this.renderPreviewList(container);
                }
            };

            // Preview image
            const thumbEl = row.createDiv({ cls: 'emoji-url-thumb-wrap' });
            if (info?.preview) {
                const img = thumbEl.createEl('img', { cls: 'emoji-url-thumb', attr: { alt: '', loading: 'lazy', decoding: 'async', src: this.encodeImageUrl(info.preview) } });
                img.onerror = () => { img.remove(); thumbEl.createDiv({ cls: 'emoji-url-thumb-placeholder', text: '📦' }); };
            } else {
                thumbEl.createDiv({ cls: 'emoji-url-thumb-placeholder', text: info ? '📦' : '⏳' });
            }

            // Info: name and count
            const infoDiv = row.createDiv({ cls: 'emoji-url-info' });
            infoDiv.createDiv({ cls: 'emoji-url-name', text: info?.name || this.extractName(url), attr: { title: url } });
            if (info) infoDiv.createDiv({ cls: 'emoji-url-meta', text: i18n.t('emojiCount', info.count.toString()) });

            // Delete button only
            row.createEl('button', { text: '✕', cls: 'emoji-url-btn emoji-url-btn-danger', attr: { title: i18n.t('remove') } }).onclick = () => this.removeUrlAt(container, i);
        }
    }

    private extractName(url: string): string {
        try {
            const name = url.split('/').pop()?.replace('.json', '') || url;
            return name.length > 20 ? name.slice(0, 20) + '...' : name;
        } catch { return url; }
    }

    private async removeUrlAt(container: HTMLElement, i: number): Promise<void> {
        const scrollTop = container.scrollTop;
        const urls = this.parseUrls(this.plugin.settings.owoJsonUrls);
        urls.splice(i, 1);
        this.plugin.settings.owoJsonUrls = urls.join(',');
        await this.plugin.saveSettings();
        await this.plugin.emojiManager.refresh();
        new Notice(i18n.t('urlRemoved'));
        if (this.urlTextArea) this.urlTextArea.value = this.plugin.settings.owoJsonUrls;
        await this.renderPreviewList(container);
        container.scrollTop = scrollTop;
    }

    /**
     * Encode image URL for display (handle Chinese and special chars)
     */
    private encodeImageUrl(url: string): string {
        try {
            const parsed = new URL(url);
            // 只编码路径部分，保留协议和域名
            parsed.pathname = parsed.pathname.split('/').map(segment =>
                encodeURIComponent(decodeURIComponent(segment))
            ).join('/');
            return parsed.toString();
        } catch {
            return url;
        }
    }

    private validateUrl(url: string): boolean {
        try {
            const parsed = new URL(url);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
            return url.endsWith('.json');
        }
    }
}
