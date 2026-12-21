import {Injectable, computed, signal} from '@angular/core';
import {MediaDTO} from '../../../../../common/entities/MediaDTO';
import {Utils} from '../../../../../common/Utils';

/**
 * The selection mode of the grid and the timeline: a tap selects a photo or video instead of opening it,
 * to run the actions of extensions or share on all the selected ones at once.
 * The tiles carry the path of their media in `data-selection` (see {@link SelectionService.path}),
 * so the drag selection (see DragSelect) finds them in the page; the page that shows them gives their media, see {@link setSource}.
 */
@Injectable({
  providedIn: 'root'
})
export class SelectionService {
  /** How long after a drag selection a click is ignored: it is the end of the drag. */
  private static readonly AFTER_DRAG_MS = 400;

  public readonly active = signal(false);
  /** The selected media by their path relative to the media folder, in the order they were selected. */
  private readonly selected = signal<ReadonlyMap<string, MediaDTO>>(new Map());
  public readonly media = computed((): MediaDTO[] => [...this.selected().values()]);
  public readonly count = computed((): number => this.selected().size);
  // the media of the page, by path: the drag selection only knows the tiles
  private source: () => MediaDTO[] = () => [];
  private sourceIndex: Map<string, MediaDTO> | null = null;
  private dragEnd: { path: string | null, at: number } | null = null;

  /** The path of the media relative to the media folder, as the tiles carry it and the actions get it. */
  public static path(m: MediaDTO): string {
    return Utils.concatUrls(m.directory.path, m.directory.name, m.name);
  }

  /**
   * The media that the page shows (all of them, also out of the screen): "select all" selects them,
   * and the drag selection finds the media of a tile there.
   */
  public setSource(source: () => MediaDTO[]): void {
    this.source = source;
    this.sourceIndex = null;
  }

  public pageMedia(): MediaDTO[] {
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
    return this.selected().has(SelectionService.path(m));
  }

  public hasPath(path: string): boolean {
    return this.selected().has(path);
  }

  public paths(): Set<string> {
    return new Set(this.selected().keys());
  }

  /** Selects or unselects the media. */
  public toggle(m: MediaDTO): void {
    this.set(new Map([[SelectionService.path(m), !this.isSelected(m)]]));
  }

  /**
   * Selects (true) or unselects (false) the media of these paths. A path whose media the page doesn't know is left out.
   */
  public set(changes: Map<string, boolean>): void {
    const next = new Map(this.selected());
    let changed = false;
    let fresh = false;
    const find = (path: string): MediaDTO | undefined => {
      if (!this.sourceIndex?.has(path) && !fresh) {
        // the page may have loaded more media since (e.g. the timeline loads month by month)
        this.sourceIndex = new Map(this.source().map(m => [SelectionService.path(m), m]));
        fresh = true;
      }
      return this.sourceIndex?.get(path);
    };
    for (const [path, select] of changes) {
      if (!select) {
        changed = next.delete(path) || changed;
        continue;
      }
      if (next.has(path)) {
        continue;
      }
      const m = find(path);
      if (m) {
        next.set(path, m);
        changed = true;
      }
    }
    if (changed) {
      this.selected.set(next);
    }
  }

  public selectAll(): void {
    this.set(new Map(this.source().map(m => [SelectionService.path(m), true])));
  }

  /**
   * A drag selection or a long press ended on the tile of this path: the click that the browser sends right after it, on that tile,
   * ends the gesture and must not toggle the tile. A tap on another tile right after it is a tap.
   */
  public dragEnded(path: string | null): void {
    this.dragEnd = {path, at: Date.now()};
  }

  /** The click on the tile of this path ends the last drag selection or long press, see {@link dragEnded}. */
  public endsDrag(path: string): boolean {
    const end = this.dragEnd;
    this.dragEnd = null;
    return !!end && end.path === path && Date.now() - end.at < SelectionService.AFTER_DRAG_MS;
  }
}
