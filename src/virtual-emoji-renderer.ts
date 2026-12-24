import type { EmojiItem } from './types';
import { renderEmoji } from './emoji-cell';

const CELL = 60;
const GAP = 8;
const ROW = CELL + GAP;
const OVERSCAN = 2;

export class VirtualEmojiRenderer {
    private items: readonly EmojiItem[] = [];
    private readonly cells = new Map<number, HTMLElement>();
    private readonly observer: ResizeObserver;
    private columns = 1;
    private selected = -1;
    private height = 0;

    constructor(
        private readonly container: HTMLElement,
        private readonly viewport: HTMLElement,
        private readonly onSelect: (emoji: EmojiItem) => void,
        private readonly classes: string
    ) {
        viewport.addEventListener('scroll', this.render, { passive: true });
        container.addEventListener('click', this.click);
        this.observer = new ResizeObserver(this.resize);
        this.observer.observe(viewport);
    }

    setEmojis(items: readonly EmojiItem[]): void {
        this.items = items;
        this.selected = -1;
        this.cells.clear();
        this.container.empty();
        this.container.removeAttribute('aria-activedescendant');
        this.columns = this.measureColumns();
        this.layout(0);
    }

    private measureColumns(): number {
        return Math.max(1, Math.floor((this.viewport.clientWidth + GAP) / ROW));
    }

    private readonly resize = (): void => {
        const columns = this.measureColumns();
        if (columns !== this.columns) {
            const first = Math.floor(this.viewport.scrollTop / ROW) * this.columns;
            this.columns = columns;
            this.cells.clear();
            this.container.empty();
            this.layout(Math.floor(first / columns) * ROW);
        } else {
            this.render();
        }
    };

    private readonly click = (event: MouseEvent): void => {
        const cell = (event.target as Element).closest<HTMLElement>('.emoji-item');
        if (!cell) return;
        const item = this.items[Number(cell.dataset.index)];
        if (item) this.onSelect(item);
    };

    /** Search input navigation moves one item. Grid navigation moves by row. */
    navigate(direction: -1 | 1, byRow = false): void {
        const count = this.items.length;
        if (!count) return;
        let index = this.selected + direction * (byRow ? this.columns : 1);
        if (this.selected < 0) {
            index = direction < 0 ? count - 1 : Math.floor(this.viewport.scrollTop / ROW) * this.columns;
        } else if (!byRow) {
            index = (index + count) % count;
        }
        this.select(Math.max(0, Math.min(index, count - 1)));
    }

    focus(): void {
        this.container.focus({ preventScroll: true });
        if (this.selected < 0) this.navigate(1);
    }

    insertSelection(): void {
        const item = this.items[this.selected];
        if (item) this.onSelect(item);
    }

    private select(index: number): void {
        const previous = this.cells.get(this.selected);
        previous?.removeClass('emoji-selected');
        previous?.setAttribute('aria-selected', 'false');
        this.selected = index;
        const top = Math.floor(index / this.columns) * ROW;
        const { scrollTop, clientHeight } = this.viewport;
        this.layout(Math.min(top, Math.max(scrollTop, top + CELL - clientHeight)));
        const cell = this.cells.get(index);
        if (cell) {
            cell.addClass('emoji-selected');
            cell.setAttribute('aria-selected', 'true');
            this.container.setAttribute('aria-activedescendant', cell.id);
        }
    }

    private readonly render = (): void => this.layout(this.viewport.scrollTop);

    private layout(scrollTop: number): void {
        const viewportHeight = this.viewport.clientHeight;
        if (!viewportHeight) return;
        const columns = this.columns;
        const height = Math.ceil(this.items.length / columns) * ROW;
        if (height !== this.height) {
            this.container.style.height = height + 'px';
            this.height = height;
        }
        const top = Math.min(Math.max(0, scrollTop), Math.max(0, height - viewportHeight));
        if (top !== this.viewport.scrollTop) this.viewport.scrollTop = top;
        const first = Math.max(0, Math.floor(top / ROW) - OVERSCAN) * columns;
        const last = Math.min(this.items.length, (Math.ceil((top + viewportHeight) / ROW) + OVERSCAN) * columns);

        for (const [index, cell] of this.cells) {
            if (index < first || index >= last) {
                cell.remove();
                this.cells.delete(index);
            }
        }

        for (let i = first; i < last; i++) {
            if (this.cells.has(i)) continue;
            const cell = this.container.createDiv({
                cls: 'emoji-item',
                attr: { id: 'emoji-selector-item-' + i, role: 'option', 'data-index': i }
            });
            cell.toggleClass('emoji-selected', i === this.selected);
            cell.setAttribute('aria-selected', String(i === this.selected));
            cell.style.left = `calc(50% + ${(i % columns) * ROW - (columns * ROW - GAP) / 2}px)`;
            cell.style.top = Math.floor(i / columns) * ROW + 'px';
            cell.style.width = cell.style.height = CELL + 'px';
            renderEmoji(cell, this.items[i], this.classes);
            this.cells.set(i, cell);
        }
    }

    destroy(): void {
        this.observer.disconnect();
        this.viewport.removeEventListener('scroll', this.render);
        this.container.removeEventListener('click', this.click);
        this.cells.clear();
        this.items = [];
    }
}
