import {TestBed} from '@angular/core/testing';
import {MediaDTO} from '../../../../../common/entities/MediaDTO';
import {DragSelect} from './drag-select';
import {SelectionService} from './selection.service';

describe('DragSelect', () => {
  let selection: SelectionService;
  let dragSelect: DragSelect;
  let canStart: boolean;
  let claimed: boolean;
  let tiles: HTMLElement[];
  let opened: string[];
  const media = Array.from({length: 6}, (_, i) => ({name: i + '.jpg', directory: {name: 'trip', path: '2024/'}, metadata: {}} as unknown as MediaDTO));
  const key = (i: number): string => SelectionService.mediaKey(media[i]);
  const selected = (): string[] => selection.media().map(m => m.name);

  const pointer = (type: string, tile: HTMLElement, opts: { pointerType?: string, x?: number, y?: number } = {}): PointerEvent => {
    const e = new PointerEvent(type, {
      bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: opts.pointerType ?? 'touch',
      clientX: opts.x ?? 10, clientY: opts.y ?? 300
    });
    tile.querySelector('img')!.dispatchEvent(e);
    return e;
  };
  const click = (tile: HTMLElement): MouseEvent => {
    const e = new MouseEvent('click', {bubbles: true, cancelable: true});
    tile.querySelector('img')!.dispatchEvent(e);
    return e;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    selection = TestBed.inject(SelectionService);
    selection.setSource(() => media.map(m => SelectionService.mediaItem(m)));
    canStart = true;
    claimed = true;
    opened = [];
    dragSelect = new DragSelect(selection, () => canStart, () => claimed);
    dragSelect.attach();
    // only some tiles are in the page, as in the grid that renders the rows near the screen
    tiles = [0, 1, 3].map(i => {
      const tile = document.createElement('a');
      tile.dataset['selection'] = key(i);
      tile.appendChild(document.createElement('img'));
      tile.addEventListener('click', () => opened.push(key(i)));
      document.body.appendChild(tile);
      return tile;
    });
    // jsdom has no layout: the element under the finger is the tile of the last pointer event
    document.elementsFromPoint = (x: number): Element[] => [tiles[Math.min(tiles.length - 1, Math.floor(x / 100))]];
  });

  afterEach(() => {
    dragSelect.detach();
    selection.stop();
    tiles.forEach(t => t.remove());
    vi.useRealTimers();
  });

  it('should start the selection mode with the pressed tile after a long press, and not open it', () => {
    pointer('pointerdown', tiles[0]);
    vi.advanceTimersByTime(499);
    expect(selection.active()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(selection.active()).toBe(true);
    expect(selected()).toEqual(['0.jpg']);
    pointer('pointerup', tiles[0]);
    // the click that ends the long press neither toggles nor opens the tile
    expect(click(tiles[0]).defaultPrevented).toBe(true);
    expect(selected()).toEqual(['0.jpg']);
    expect(opened).toEqual([]);
  });

  it('should toggle a tile on a tap in the selection mode, also right after the long press, instead of opening it', () => {
    pointer('pointerdown', tiles[0]);
    vi.advanceTimersByTime(500);
    pointer('pointerup', tiles[0]);
    click(tiles[0]);
    click(tiles[1]);
    expect(selected()).toEqual(['0.jpg', '1.jpg']);
    click(tiles[0]);
    expect(selected()).toEqual(['1.jpg']);
    expect(opened).toEqual([]);
  });

  it('should open the tile on a click outside the selection mode', () => {
    expect(click(tiles[0]).defaultPrevented).toBe(false);
    expect(opened).toEqual([key(0)]);
  });

  it('should not start on a moving finger, with a mouse or for a user who may not select', () => {
    pointer('pointerdown', tiles[0]);
    pointer('pointermove', tiles[0], {y: 320});
    vi.advanceTimersByTime(600);
    pointer('pointerdown', tiles[0], {pointerType: 'mouse'});
    vi.advanceTimersByTime(600);
    canStart = false;
    pointer('pointerdown', tiles[0]);
    vi.advanceTimersByTime(600);
    expect(selection.active()).toBe(false);
  });

  it('should leave the gestures to the page that is shown', () => {
    claimed = false;
    pointer('pointerdown', tiles[0]);
    vi.advanceTimersByTime(600);
    expect(selection.active()).toBe(false);
  });

  it('should select every media between the first tile and the one under the held finger, also those not rendered', () => {
    pointer('pointerdown', tiles[0], {x: 10});
    vi.advanceTimersByTime(500);
    pointer('pointermove', tiles[0], {x: 210}); // over the tile of media 3
    // 2 is not rendered: it is between them in the page
    expect(selected()).toEqual(['0.jpg', '1.jpg', '2.jpg', '3.jpg']);
    pointer('pointermove', tiles[0], {x: 110}); // back over media 1
    expect(selected()).toEqual(['0.jpg', '1.jpg']);
    pointer('pointerup', tiles[0], {x: 110});
    // the click lands on the tile where the drag ended
    click(tiles[1]);
    expect(selected()).toEqual(['0.jpg', '1.jpg']);
  });

  it('should unselect by a horizontal drag from a selected tile in the selection mode, and scroll on a vertical one', () => {
    selection.start();
    selection.selectAll();
    pointer('pointerdown', tiles[1], {x: 110});
    pointer('pointermove', tiles[1], {x: 210});
    expect(selected()).toEqual(['0.jpg', '4.jpg', '5.jpg']);
    pointer('pointerup', tiles[1], {x: 210});

    pointer('pointerdown', tiles[0], {x: 10});
    pointer('pointermove', tiles[0], {x: 12, y: 350});
    pointer('pointermove', tiles[0], {x: 210, y: 350});
    expect(selected()).toEqual(['0.jpg', '4.jpg', '5.jpg']);
  });
});
