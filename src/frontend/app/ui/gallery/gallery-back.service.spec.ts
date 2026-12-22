import {TestBed} from '@angular/core/testing';
import {Location} from '@angular/common';
import {SpyLocation} from '@angular/common/testing';
import {NavigationEnd, provideRouter, Router} from '@angular/router';
import {GalleryBackService} from './gallery-back.service';
import {LightboxHistoryState, QueryService} from '../../model/query.service';

describe('GalleryBackService', () => {
  let service: GalleryBackService;
  let location: SpyLocation;
  let router: Router;
  let id = 0;

  // as the router leaves the history after a navigation, then the service
  const navigate = (url: string, how: 'push' | 'replace' | 'popstate' = 'push', state: unknown = {}): void => {
    if (how === 'push') {
      location.go(url, '', state);
    } else if (how === 'replace') {
      location.replaceState(url, '', state);
    }
    Object.defineProperty(router, 'lastSuccessfulNavigation', {
      configurable: true,
      value: () => ({trigger: how === 'popstate' ? 'popstate' : 'imperative', extras: {replaceUrl: how === 'replace'}})
    });
    (service as unknown as { onNavigationEnd(e: NavigationEnd): void }).onNavigationEnd(new NavigationEnd(++id, url, url));
  };
  // the history as a list of urls, oldest first, up to the current entry
  const history = (): string[] => {
    const spy = location as unknown as { _history: { path: string }[], _historyIndex: number };
    return spy._history.slice(0, spy._historyIndex + 1).map(e => e.path);
  };
  const closesWithBack = (): boolean => {
    const state = location.getState() as LightboxHistoryState | null;
    return !!state?.lightboxClosesWithBack && state.lightboxPageLoad === QueryService.PAGE_LOAD;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), {provide: Location, useClass: SpyLocation}]
    });
    service = TestBed.inject(GalleryBackService);
    location = TestBed.inject(Location) as SpyLocation;
    router = TestBed.inject(Router);
  });

  it('should find the folder of a gallery url and its parent', () => {
    expect(GalleryBackService.directoryOf(router.parseUrl('/gallery/2015%2F01%2Fx?p=a.jpg'))).toBe('2015/01/x');
    expect(GalleryBackService.directoryOf(router.parseUrl('/gallery'))).toBe('');
    expect(GalleryBackService.directoryOf(router.parseUrl('/timeline'))).toBeNull();
    expect(GalleryBackService.parentOf('2015/01/x')).toBe('2015/01');
    expect(GalleryBackService.parentOf('2015')).toBe('');
  });

  it('should leave the history alone when going down from the parent', () => {
    navigate('/gallery/2015');
    navigate('/gallery/2015%2F01');
    expect(history().slice(-2)).toEqual(['/gallery/2015', '/gallery/2015%2F01']);
  });

  it('should put the parent before a folder reached from elsewhere', () => {
    navigate('/timeline');
    navigate('/gallery/2015%2F01');
    expect(history().slice(-3)).toEqual(['/timeline', '/gallery/2015', '/gallery/2015%2F01']);
    // a first level folder: the root of the gallery
    navigate('/timeline');
    navigate('/gallery/2016');
    expect(history().slice(-3)).toEqual(['/timeline', '/gallery', '/gallery/2016']);
  });

  it('should put the folder before a photo opened from a link, and close the photo back to it', () => {
    navigate('/gallery/2015%2F01?p=a.jpg');
    expect(history().slice(-2)).toEqual(['/gallery/2015%2F01', '/gallery/2015%2F01?p=a.jpg']);
    expect(closesWithBack()).toBe(true);
  });

  it('should leave a photo opened from its grid to the lightbox, also after next and previous', () => {
    navigate('/gallery/2015');
    navigate('/gallery/2015?p=a.jpg', 'push', {lightboxClosesWithBack: true, lightboxPageLoad: QueryService.PAGE_LOAD});
    navigate('/gallery/2015?p=b.jpg', 'replace', {lightboxClosesWithBack: true, lightboxPageLoad: QueryService.PAGE_LOAD});
    expect(history().slice(-2)).toEqual(['/gallery/2015', '/gallery/2015?p=b.jpg']);
    expect(closesWithBack()).toBe(true);
  });

  it('should go on up when back reaches an entry it put there', () => {
    navigate('/timeline');
    navigate('/gallery/2015%2F01%2Fx');
    location.back();
    navigate('/gallery/2015%2F01', 'popstate');
    expect(history().slice(-3)).toEqual(['/timeline', '/gallery/2015', '/gallery/2015%2F01']);
  });

  it('should not touch the other pages', () => {
    navigate('/timeline');
    navigate('/search/abc');
    expect(history().slice(-2)).toEqual(['/timeline', '/search/abc']);
  });
});
