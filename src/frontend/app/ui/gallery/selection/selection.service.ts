import {Injectable, computed, signal} from '@angular/core';
import {MediaDTO} from '../../../../../common/entities/MediaDTO';
import {Utils} from '../../../../../common/Utils';

/**
 * What a tile of the page stands for in the selection mode: a media, or a folder (all the media of its tree, see the actions).
 */
export interface SelectionItem {
  /** {@link SelectionService.mediaKey} or {@link SelectionService.directoryKey}: the tiles carry it in `data-selection`. */
  key: string;
  media?: MediaDTO;
  /** The path of the folder relative to the media folder. */
  directory?: string;
}

/**
 * The selection mode of the grid and the timeline: a tap selects a photo, video or folder instead of opening it,
 * to run the actions of extensions or share on all the selected ones at once.
 * The tiles carry the key of what they show in `data-selection`, so the drag selection (see DragSelect) finds them in the page;
 * the page that shows them gives all its items, see {@link setSource}.
 */
@Injectable({
  providedIn: 'root'
})
export class SelectionService {
  /** How long after a drag selection its click may come: it is the end of the drag. */
  private static readonly AFTER_DRAG_MS = 400;

  public readonly active = signal(false);
  /** The selected items by their key, in the order they were selected. */
  private readonly selected = signal<ReadonlyMap<string, SelectionItem>>(new Map());
  public readonly media = computed((): MediaDTO[] =>
    [...this.selected().values()].flatMap(i => i.media ? [i.media] : []));
  public readonly directories = computed((): string[] =>
    [...this.selected().values()].flatMap(i => i.directory !== undefined ? [i.directory] : []));
  public readonly count = computed((): number => this.selected().size);
  // the items of the page, by key: the drag selection only knows the tiles
  private source: () => SelectionItem[] = () => [];
  private sourceIndex: Map<string, SelectionItem> | null = null;
  private dragEnd: { key: string | null, at: number } | null = null;

  /** The path of the media relative to the media folder, as the actions get it. */
  public static path(m: MediaDTO): string {
    return Utils.concatUrls(m.directory.path, m.directory.name, m.name);
  }

  public static mediaKey(m: MediaDTO): string {
    return 'm:' + SelectionService.path(m);
  }

  public static directoryKey(path: string): string {
    return 'd:' + path;
  }

  public static mediaItem(m: MediaDTO): SelectionItem {
    return {key: SelectionService.mediaKey(m), media: m};
  }

  public static directoryItem(path: string): SelectionItem {
    return {key: SelectionService.directoryKey(path), directory: path};
  }

  /**
   * All the items that the page shows (also out of the screen), in their order: "select all" selects them,
   * and the drag selection finds the item of a tile there.
   */
  public setSource(source: () => SelectionItem[]): void {
    this.source = source;
    this.sourceIndex = null;
  }

  public pageItems(): SelectionItem[] {
    return this.source();
  }

  public start(): void {
    this.active.set(true);
  }

  /** Leaves the selection mode, with nothing selected. */
  public stop(): void {
    this.active.set(false);
    this.selected.set(new Map());
    this.sourceIndex = null;
  }

  public isSelected(m: MediaDTO): boolean {
    return this.selected().has(SelectionService.mediaKey(m));
  }

  public hasKey(key: string): boolean {
    return this.selected().has(key);
  }

  public keys(): Set<string> {
    return new Set(this.selected().keys());
  }

  /** Selects or unselects the media. */
  public toggle(m: MediaDTO): void {
    const key = SelectionService.mediaKey(m);
    this.set(new Map([[key, !this.hasKey(key)]]));
  }

  /**
   * Selects (true) or unselects (false) the items of these keys. A key that the page doesn't know is left out.
   */
  public set(changes: Map<string, boolean>): void {
    const next = new Map(this.selected());
    let changed = false;
    let fresh = false;
    const find = (key: string): SelectionItem | undefined => {
      if (!this.sourceIndex?.has(key) && !fresh) {
        // the page may have loaded more media since (e.g. the timeline loads month by month)
        this.sourceIndex = new Map(this.source().map(i => [i.key, i]));
        fresh = true;
      }
      return this.sourceIndex?.get(key);
    };
    for (const [key, select] of changes) {
      if (!select) {
        changed = next.delete(key) || changed;
        continue;
      }
      if (next.has(key)) {
        continue;
      }
      const item = find(key);
      if (item) {
        next.set(key, item);
        changed = true;
      }
    }
    if (changed) {
      this.selected.set(next);
    }
  }

  public selectAll(): void {
    this.set(new Map(this.source().map(i => [i.key, true])));
  }

  /**
   * A drag selection or a long press ended on the tile of this key: the click that the browser sends right after it, on that tile,
   * ends the gesture and must not toggle the tile. A tap on another tile right after it is a tap.
   */
  public dragEnded(key: string | null): void {
    this.dragEnd = {key, at: Date.now()};
  }

  /** The click on the tile of this key ends the last drag selection or long press, see {@link dragEnded}. */
  public endsDrag(key: string): boolean {
    const end = this.dragEnd;
    this.dragEnd = null;
    return !!end && end.key === key && Date.now() - end.at < SelectionService.AFTER_DRAG_MS;
  }
}
