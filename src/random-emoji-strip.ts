import { setIcon } from 'obsidian';
import { renderEmoji } from './emoji-cell';
import { i18n } from './i18n';
import { RandomEmojiFeed } from './random-emoji-feed';
import type { EmojiItem } from './types';

const STEP = 52;
const OVERSCAN = 2;

/** One independent horizontal scroller above the ordinary collection tabs. */
export class RandomEmojiStrip {
    private readonly root: HTMLElement;
    private readonly viewport: HTMLElement;
    private readonly track: HTMLElement;
    private readonly observer: ResizeObserver;
    private readonly cells = new Map<number, HTMLButtonElement>();
    private feed: RandomEmojiFeed;
    private readonly leftButton: HTMLButtonElement;
    private canScrollLeft = false;
    private dragging = false;

    constructor(
        before: HTMLElement,
        items: readonly EmojiItem[],
        private readonly classes: string,
        private readonly onSelect: (emoji: EmojiItem) => void
    ) {
        this.root = before.ownerDocument.createElement('div');
        this.root.addClass('emoji-random-strip');
        this.root.setAttribute('role', 'group');
        this.root.setAttribute('aria-label', i18n.t('random'));
        before.before(this.root);
        this.feed = new RandomEmojiFeed(items);
        this.leftButton = this.addButton('shuffle', i18n.t('reshuffle'), () => {
            if (this.canScrollLeft) {
                this.viewport.scrollLeft -= this.pageWidth;
                return;
            }
            this.feed = new RandomEmojiFeed(items);
            this.cells.clear();
            this.track.empty();
            this.viewport.scrollLeft = 0;
            this.render();
        });
        this.viewport = this.root.createDiv('emoji-random-viewport');
        this.track = this.viewport.createDiv('emoji-random-track');
        this.track.style.setProperty('--emoji-strip-step', STEP + 'px');
        this.addButton('chevron-right', i18n.t('moreRandom'), () => {
            this.viewport.scrollLeft += this.pageWidth;
        });
        this.viewport.addEventListener('scroll', this.render, { passive: true });
        this.viewport.addEventListener('wheel', this.wheel, { passive: false });
        this.viewport.addEventListener('keydown', event => {
            const index = Number((event.target as HTMLElement).dataset.index);
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const next = this.cells.get(index + (event.key === 'ArrowLeft' ? -1 : 1));
            if (!next) return;
            next.focus({ preventScroll: true });
            next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            this.render();
        });
        this.enableMouseDrag();
        this.observer = new ResizeObserver(this.render);
        this.observer.observe(this.viewport);
        this.render();
    }

    focus(): void {
        const first = this.feed.start + Math.ceil(this.viewport.scrollLeft / STEP);
        this.cells.get(first)?.focus({ preventScroll: true });
    }

    private get pageWidth(): number {
        return Math.max(1, Math.floor(this.viewport.clientWidth / STEP)) * STEP;
    }

    private addButton(icon: string, title: string, action: () => void): HTMLButtonElement {
        const button = this.root.createEl('button', {
            cls: 'emoji-strip-action', attr: { type: 'button', 'aria-label': title, title }
        });
        setIcon(button, icon);
        button.addEventListener('click', action);
        return button;
    }

    private readonly render = (): void => {
        const width = this.viewport.clientWidth;
        if (!width) return;
        const left = Math.max(0, this.viewport.scrollLeft);
        const canScrollLeft = left > 0;
        if (this.canScrollLeft !== canScrollLeft) {
            this.canScrollLeft = canScrollLeft;
            const title = i18n.t(canScrollLeft ? 'previousRandom' : 'reshuffle');
            this.leftButton.title = title;
            this.leftButton.setAttribute('aria-label', title);
            setIcon(this.leftButton, canScrollLeft ? 'chevron-left' : 'shuffle');
        }
        const first = this.feed.start + Math.floor(left / STEP);
        const page = Math.ceil(width / STEP) + 1;
        const oldStart = this.feed.start;
        const oldEnd = this.feed.end;
        this.feed.ensure(first, page);
        if (oldStart !== this.feed.start || oldEnd !== this.feed.end) {
            this.track.style.width = (this.feed.end - this.feed.start) * STEP + 'px';
            // Shift by whole slots. Keep the same emoji under the pointer.
            if (oldStart !== this.feed.start) this.viewport.scrollLeft = left - (this.feed.start - oldStart) * STEP;
        }

        const start = Math.max(this.feed.start, first - OVERSCAN);
        const end = Math.min(this.feed.end, first + page + OVERSCAN);
        for (const [index, cell] of this.cells) {
            if (index < start || index >= end) {
                cell.remove();
                this.cells.delete(index);
            }
        }
        for (let i = start; i < end; i++) {
            let cell = this.cells.get(i);
            if (!cell) {
                const item = this.feed.at(i)!;
                cell = this.track.createEl('button', {
                    cls: 'emoji-item', attr: { type: 'button', 'data-index': i, tabindex: '-1' }
                });
                renderEmoji(cell, item, this.classes);
                cell.addEventListener('click', event => {
                    if (!this.dragging || event.detail === 0) this.onSelect(item);
                });
                this.cells.set(i, cell);
            } else if (oldStart === this.feed.start) continue;
            cell.style.left = (i - this.feed.start) * STEP + 'px';
        }
    };

    private readonly wheel = (event: WheelEvent): void => {
        // Preserve native horizontal trackpad gestures, shift-wheel and zoom.
        if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
        event.preventDefault();
        const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.viewport.clientWidth :
            event.deltaMode === WheelEvent.DOM_DELTA_LINE ? STEP : 1;
        this.viewport.scrollLeft += event.deltaY * unit;
    };

    private enableMouseDrag(): void {
        // Touch and trackpads keep their native inertial scrolling.
        let origin: number | undefined;
        this.viewport.addEventListener('pointerdown', event => {
            this.dragging = false;
            if (event.pointerType === 'mouse' && event.button === 0) origin = event.clientX;
        });
        this.viewport.addEventListener('pointermove', event => {
            if (origin === undefined || !(event.buttons & 1)) return;
            const distance = origin - event.clientX;
            if (!this.dragging && Math.abs(distance) < 5) return;
            this.dragging = true;
            this.viewport.setPointerCapture(event.pointerId);
            this.viewport.scrollLeft += distance;
            origin = event.clientX;
        });
        const finish = () => { origin = undefined; };
        this.viewport.addEventListener('pointerup', finish);
        this.viewport.addEventListener('pointercancel', finish);
        this.viewport.addEventListener('lostpointercapture', finish);
    }

    destroy(): void {
        this.observer.disconnect();
        this.viewport.removeEventListener('scroll', this.render);
        this.viewport.removeEventListener('wheel', this.wheel);
        this.cells.clear();
        this.root.remove();
    }
}
