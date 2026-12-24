import type { EmojiItem } from './types';

/** A sliding window into successive shuffled passes through the loaded packs. */
export class RandomEmojiFeed {
    private readonly deck: EmojiItem[];
    private remaining = 0;
    private readonly buffer: EmojiItem[] = [];
    private offset = 0;

    constructor(source: readonly EmojiItem[]) {
        this.deck = [...source];
    }

    get start(): number { return this.offset; }
    get end(): number { return this.offset + this.buffer.length; }

    at(index: number): EmojiItem | undefined {
        return this.buffer[index - this.offset];
    }

    /** Keep a runway ahead of fast swipes and a few screens for backtracking. */
    ensure(first: number, page: number): void {
        if (!this.deck.length || page <= 0 || first + 2 * page < this.end) return;
        const end = first + 5 * page;
        while (this.end < end) this.buffer.push(this.draw());
        if (this.buffer.length > 24 * page) {
            const start = first - 10 * page;
            this.buffer.splice(0, start - this.offset);
            this.offset = start;
        }
    }

    private draw(): EmojiItem {
        // Lazy Fisher–Yates. The last draw of a pass is in slot zero, so skip
        // that slot on the next draw when there is another choice.
        const skip = this.remaining === 0 && this.end > 0 && this.deck.length > 1 ? 1 : 0;
        if (!this.remaining) this.remaining = this.deck.length;
        const index = skip + Math.floor(Math.random() * (this.remaining - skip));
        const item = this.deck[index];
        this.remaining--;
        this.deck[index] = this.deck[this.remaining];
        this.deck[this.remaining] = item;
        return item;
    }
}
