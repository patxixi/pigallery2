import {TestBed} from '@angular/core/testing';
import {MediaDTO} from '../../../../../common/entities/MediaDTO';
import {SelectionService} from './selection.service';

describe('SelectionService', () => {
  let selection: SelectionService;
  const media = (name: string, dir = 'trip'): MediaDTO => ({name, directory: {name: dir, path: '2024/'}, metadata: {}} as unknown as MediaDTO);
  const a = media('a.jpg'), b = media('b.jpg'), c = media('c.mp4', 'sea');
  let page: MediaDTO[];

  beforeEach(() => {
    selection = TestBed.inject(SelectionService);
    page = [a, b];
    selection.setSource(() => page);
  });

  it('should know a media by its path relative to the media folder', () => {
    expect(SelectionService.path(c)).toBe('2024/sea/c.mp4');
  });

  it('should toggle media and keep the order of selection', () => {
    selection.start();
    selection.toggle(b);
    selection.toggle(a);
    expect(selection.media()).toEqual([b, a]);
    expect(selection.count()).toBe(2);
    selection.toggle(b);
    expect(selection.media()).toEqual([a]);
    expect(selection.isSelected(b)).toBe(false);
  });

  it('should select by path only the media of the page, also those it loaded later', () => {
    selection.set(new Map([['2024/trip/a.jpg', true], ['2024/sea/c.mp4', true]]));
    expect(selection.media()).toEqual([a]);
    page = [a, b, c];
    selection.set(new Map([['2024/sea/c.mp4', true], ['2024/trip/a.jpg', false]]));
    expect(selection.media()).toEqual([c]);
  });

  it('should select all the media of the page and forget them on stop', () => {
    selection.start();
    selection.selectAll();
    expect(selection.count()).toBe(2);
    selection.stop();
    expect(selection.active()).toBe(false);
    expect(selection.count()).toBe(0);
  });

  it('should take only the click on the tile where a drag ended, right after it, as its end', () => {
    vi.useFakeTimers();
    try {
      selection.dragEnded('2024/trip/a.jpg');
      // a tap on another tile right after a long press is a tap
      expect(selection.endsDrag('2024/trip/b.jpg')).toBe(false);
      selection.dragEnded('2024/trip/a.jpg');
      expect(selection.endsDrag('2024/trip/a.jpg')).toBe(true);
      // only once
      expect(selection.endsDrag('2024/trip/a.jpg')).toBe(false);
      selection.dragEnded('2024/trip/a.jpg');
      vi.advanceTimersByTime(500);
      expect(selection.endsDrag('2024/trip/a.jpg')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
