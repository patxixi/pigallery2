import {SelectionService} from './selection.service';

/**
 * The gestures of the selection mode on the tiles of the grid and the timeline (found by their `data-selection` attribute,
 * the path of their media, see {@link SelectionService.path}):
 * - In the selection mode a tap (or click) on a tile selects or unselects it instead of opening it.
 * - Dragging that starts HORIZONTALLY on a tile selects, like Photos on iPhone: every tile between the first one and the one
 *   under the finger (in page order) takes the opposite state of the first one; the tiles that leave the range get their state back.
 *   A gesture that starts vertically scrolls.
 * - Outside the selection mode, a long press on a tile (touch or pen) starts it with that tile selected, instead of the browser's menu.
 *   Without lifting the finger, moving it then selects up to the tile under it, in any direction (like Google Photos):
 *   the page does not scroll meanwhile, except by itself near the top and bottom of the screen.
 * The listeners are on the document, in the capture phase: a tap in the selection mode never reaches the link of the tile.
 */
export class DragSelect {
  private static readonly SELECTOR = '[data-selection]';
  private static readonly LONG_PRESS_MS = 500;
  /** How far (px) a finger may move before it is a scroll or a drag, not a press. */
  private static readonly SLOP = 10;
  /** The band (px) at the top and bottom of the screen where a drag scrolls by itself. */
  private static readonly EDGE = 70;
  private start: { x: number, y: number, path: string, pointerId: number, held: boolean } | null = null;
  private dragging = false;
  private target = false;
  private before = new Set<string>();
  private last: { x: number, y: number } | null = null;
  // the page's media in their order, by path, and the range selected by the last move of the drag
  private order = new Map<string, number>();
  private paths: string[] = [];
  private previous: [number, number] | null = null;
  private readonly listeners: [string, (e: Event) => void][] = [];
  private press: { x: number, y: number, path: string, pointerId: number, timer: number } | null = null;
  // a long press happened: the tap that ends it must not toggle the tile again
  private pressed = false;
  private lastPointerType: string | null = null;

  /**
   * @param canStart - the user may use the selection mode (for the long press)
   * @param claim - the page of these gestures is shown (a page kept for the back button stays in memory, out of the document);
   *   it then gives its media to the selection
   */
  constructor(private readonly selection: SelectionService, private readonly canStart: () => boolean = () => true,
              private readonly claim: () => boolean = () => true) {
  }

  private static tile(el: EventTarget | null): HTMLElement | null {
    return (el instanceof Element ? el.closest<HTMLElement>(DragSelect.SELECTOR) : null);
  }

  private static under(x: number, y: number): HTMLElement | null {
    for (const e of document.elementsFromPoint(x, y)) { // maybe under the selection bar
      const t = DragSelect.tile(e);
      if (t) {
        return t;
      }
    }
    return null;
  }

  private static path(tile: HTMLElement): string {
    return tile.dataset['selection'] ?? '';
  }

  public attach(): void {
    this.listen('pointerdown', (e) => this.onDown(e as PointerEvent));
    this.listen('pointermove', (e) => this.onMove(e as PointerEvent));
    this.listen('pointerup', (e) => this.end(e as PointerEvent));
    this.listen('pointercancel', (e) => this.end(e as PointerEvent));
    this.listen('click', (e) => this.onClick(e as MouseEvent));
    this.listen('dragstart', (e) => {
      if (this.selection.active() || this.press || this.pressed) {
        e.preventDefault();
      }
    });
    this.listen('contextmenu', (e) => {
      const t = DragSelect.tile(e.target);
      if (!t || !this.claim() || (!this.selection.active() && this.lastPointerType === 'mouse')) {
        return; // a right click: the browser's menu stays
      }
      if (this.selection.active() || this.canStart()) {
        e.preventDefault(); // no long-press menu on the tiles
      }
      if (this.press) {
        this.longPress(); // the browser saw the long press first
      }
    });
    this.listen('scroll', () => this.cancelPress());
    this.listen('touchmove', (e) => {
      if (this.start?.held && e.cancelable) {
        e.preventDefault(); // the finger held after a long press selects: no scrolling
      }
    });
  }

  public detach(): void {
    this.cancelPress();
    this.listeners.forEach(([type, fn]) => document.removeEventListener(type, fn, true));
    this.listeners.length = 0;
  }

  private listen(type: string, fn: (e: Event) => void): void {
    document.addEventListener(type, fn, {capture: true, passive: false});
    this.listeners.push([type, fn]);
  }

  private onClick(e: MouseEvent): void {
    if (!this.selection.active() || !this.claim()) {
      return;
    }
    const t = DragSelect.tile(e.target);
    if (!t) {
      return;
    }
    // the tile's link must not open the media
    e.preventDefault();
    e.stopPropagation();
    const path = DragSelect.path(t);
    if (this.selection.endsDrag(path)) {
      return; // the end of a drag or a long press
    }
    this.selection.set(new Map([[path, !this.selection.hasPath(path)]]));
  }

  private onDown(e: PointerEvent): void {
    if (!this.claim()) {
      return;
    }
    this.lastPointerType = e.pointerType;
    this.pressed = false;
    if (!e.isPrimary) {
      this.cancelPress(); // a pinch
      return;
    }
    if (!this.selection.active()) {
      this.startPress(e);
      return;
    }
    if (e.button > 0) {
      return;
    }
    const t = DragSelect.tile(e.target);
    this.start = t ? {x: e.clientX, y: e.clientY, path: DragSelect.path(t), pointerId: e.pointerId, held: false} : null;
    this.dragging = false;
  }

  private startPress(e: PointerEvent): void {
    this.cancelPress();
    const t = DragSelect.tile(e.target);
    if (!t || e.pointerType === 'mouse' || !this.canStart()) {
      return;
    }
    this.press = {
      x: e.clientX, y: e.clientY, path: DragSelect.path(t), pointerId: e.pointerId,
      timer: window.setTimeout(() => this.longPress(), DragSelect.LONG_PRESS_MS)
    };
  }

  private cancelPress(): void {
    if (this.press) {
      clearTimeout(this.press.timer);
      this.press = null;
    }
  }

  private longPress(): void {
    if (!this.press) {
      return;
    }
    const {x, y, path, pointerId} = this.press;
    this.cancelPress();
    this.pressed = true;
    this.start = {x, y, path, pointerId, held: true};
    this.dragging = false;
    navigator.vibrate?.(20);
    this.selection.start();
    this.selection.set(new Map([[path, true]]));
  }

  private onMove(e: PointerEvent): void {
    if (this.press && e.pointerId === this.press.pointerId &&
      Math.max(Math.abs(e.clientX - this.press.x), Math.abs(e.clientY - this.press.y)) >= DragSelect.SLOP) {
      this.cancelPress(); // scrolling or swiping
    }
    if (!this.start || e.pointerId !== this.start.pointerId) {
      return;
    }
    if (!this.dragging) {
      const dx = Math.abs(e.clientX - this.start.x);
      const dy = Math.abs(e.clientY - this.start.y);
      if (dx < DragSelect.SLOP && dy < DragSelect.SLOP) {
        return;
      }
      if (dy > dx && e.pointerType !== 'mouse' && !this.start.held) {
        this.start = null; // scrolling
        return;
      }
      this.dragging = true;
      this.before = this.selection.paths();
      this.previous = null;
      // after a long press its tile is already selected: the drag selects too
      this.target = this.start.held || !this.selection.hasPath(this.start.path);
      try {
        document.documentElement.setPointerCapture(e.pointerId);
      } catch {
        // not supported: the drag still works while the finger is over the page
      }
      navigator.vibrate?.(10);
      requestAnimationFrame(() => this.autoScroll());
    }
    e.preventDefault();
    this.last = {x: e.clientX, y: e.clientY};
    this.range(DragSelect.under(e.clientX, e.clientY));
  }

  /**
   * Selects from the first tile to the current one, in the order of the page's media (the grid only renders the rows near the screen),
   * and gives the tiles that left the range their state from before the drag.
   */
  private range(current: HTMLElement | null): void {
    if (!current || !this.start) {
      return;
    }
    let i0 = this.order.get(this.start.path);
    let i1 = this.order.get(DragSelect.path(current));
    if (i0 === undefined || i1 === undefined) {
      // the page may have loaded more media since (e.g. the timeline loads month by month)
      this.order = new Map(this.selection.pageMedia().map((m, i) => [SelectionService.path(m), i]));
      this.paths = [...this.order.keys()];
      i0 = this.order.get(this.start.path);
      i1 = this.order.get(DragSelect.path(current));
      if (i0 === undefined || i1 === undefined) {
        return;
      }
    }
    const [a, b] = i0 < i1 ? [i0, i1] : [i1, i0];
    const changes = new Map<string, boolean>();
    if (this.previous) {
      for (let i = this.previous[0]; i <= this.previous[1]; i++) {
        changes.set(this.paths[i], this.before.has(this.paths[i]));
      }
    }
    for (let i = a; i <= b; i++) {
      changes.set(this.paths[i], this.target);
    }
    this.previous = [a, b];
    this.selection.set(changes);
  }

  private autoScroll(): void {
    if (!this.dragging || !this.last) {
      return;
    }
    const y = this.last.y;
    const h = window.innerHeight;
    const edge = DragSelect.EDGE;
    const step = y > h - edge ? Math.min(25, (y - (h - edge)) / 2 + 6) : y < edge ? -Math.min(25, (edge - y) / 2 + 6) : 0;
    if (step) {
      window.scrollBy(0, step);
      this.range(DragSelect.under(this.last.x, this.last.y));
    }
    requestAnimationFrame(() => this.autoScroll());
  }

  private end(e: PointerEvent): void {
    this.cancelPress();
    if (this.dragging || this.pressed) {
      this.pressed = false;
      // the browser's click lands on the tile under the finger (with the pointer captured, maybe not the event's target)
      const t = DragSelect.under(e.clientX, e.clientY);
      this.selection.dragEnded(t ? DragSelect.path(t) : null);
    }
    this.start = null;
    this.dragging = false;
    this.last = null;
  }
}
