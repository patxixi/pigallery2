import {TestBed} from '@angular/core/testing';
import {ActivatedRouteSnapshot, DetachedRouteHandle, Router} from '@angular/router';
import {TimelineReuseStrategy} from './timeline-reuse.strategy';

describe('TimelineReuseStrategy', () => {
  let strategy: TimelineReuseStrategy;
  let trigger: string;
  const route = (path: string, queryParams = {}): ActivatedRouteSnapshot =>
    ({routeConfig: {path}, queryParams} as unknown as ActivatedRouteSnapshot);
  const handle = (): DetachedRouteHandle & { componentRef: { destroy: ReturnType<typeof vi.fn> } } =>
    ({componentRef: {destroy: vi.fn()}});

  beforeEach(() => {
    trigger = 'popstate';
    const router = {currentNavigation: () => ({trigger})} as unknown as Router;
    TestBed.configureTestingModule({
      providers: [TimelineReuseStrategy, {provide: Router, useValue: router}],
    });
    strategy = TestBed.inject(TimelineReuseStrategy);
    TimelineReuseStrategy.keepNext = false;
  });

  it('should keep the timeline only when it opens a photo', () => {
    expect(strategy.shouldDetach(route('timeline'))).toBe(false);
    TimelineReuseStrategy.keepNext = true;
    expect(strategy.shouldDetach(route('albums'))).toBe(false);
    expect(strategy.shouldDetach(route('timeline'))).toBe(true);
    // once
    expect(strategy.shouldDetach(route('timeline'))).toBe(false);
  });

  it('should give it back when going back to the same timeline', () => {
    const h = handle();
    strategy.store(route('timeline', {q: 'x'}), h);
    expect(strategy.shouldAttach(route('timeline', {q: 'x'}))).toBe(true);
    expect(strategy.retrieve(route('timeline', {q: 'x'}))).toBe(h);
    strategy.store(route('timeline', {q: 'x'}), null);
    expect(strategy.retrieve(route('timeline'))).toBeNull();
    expect(h.componentRef.destroy).not.toHaveBeenCalled();
  });

  it('should build a new timeline (and drop the kept one) on any other way to it', () => {
    const h = handle();
    strategy.store(route('timeline', {q: 'x'}), h);
    expect(strategy.shouldAttach(route('albums'))).toBe(false);
    expect(h.componentRef.destroy).not.toHaveBeenCalled();
    trigger = 'imperative';
    expect(strategy.shouldAttach(route('timeline', {q: 'x'}))).toBe(false);
    expect(h.componentRef.destroy).toHaveBeenCalled();
    expect(strategy.retrieve(route('timeline'))).toBeNull();
  });

  it('should not give back a timeline of another filter', () => {
    const h = handle();
    strategy.store(route('timeline', {q: 'x'}), h);
    expect(strategy.shouldAttach(route('timeline', {q: 'y'}))).toBe(false);
    expect(h.componentRef.destroy).toHaveBeenCalled();
  });
});
