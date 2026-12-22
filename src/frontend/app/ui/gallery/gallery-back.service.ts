import {Injectable, inject} from '@angular/core';
import {Location} from '@angular/common';
import {NavigationEnd, Router, UrlTree} from '@angular/router';
import {filter} from 'rxjs';
import {QueryParams} from '../../../../common/QueryParams';
import {LightboxHistoryState, QueryService} from '../../model/query.service';

/** Where the current history entry is. */
interface Place {
  /** The folder of a gallery page ('' for the root), null on another page. */
  dir: string | null;
  /** A photo is open over the folder. */
  photo: boolean;
  /** The entry before it is the one back should show. */
  fine: boolean;
}

/**
 * The back key (Android, browser) goes up to the parent folder in the gallery, like a file manager, instead of to whatever was before:
 * a folder reached from the timeline, a search, a link or after a reload gets its parent put just before it in the history
 * (and a photo opened from a link its folder, which it then closes back to, see LightboxHistoryState).
 * The entries known to have the right one before them are marked in history.state.
 */
@Injectable({providedIn: 'root'})
export class GalleryBackService {
  public static readonly MARK = 'pgParentBelow';
  private router = inject(Router);
  private location = inject(Location);
  private started = false;
  private current: Place = {dir: null, photo: false, fine: false};

  /** The folder a gallery url shows ('' for the root), null for the other pages. */
  public static directoryOf(url: UrlTree): string | null {
    const segments = url.root.children['primary']?.segments ?? [];
    if (segments[0]?.path !== 'gallery') {
      return null;
    }
    return (segments[1]?.path ?? '').replace(/^\.?\/+|\/+$/g, '').replace(/^\.$/, '');
  }

  public static parentOf(dir: string): string {
    const i = dir.lastIndexOf('/');
    return i < 0 ? '' : dir.substring(0, i);
  }

  public start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(e => this.onNavigationEnd(e));
  }

  private onNavigationEnd(e: NavigationEnd): void {
    const tree = this.router.parseUrl(e.urlAfterRedirects);
    const dir = GalleryBackService.directoryOf(tree);
    const photo = dir !== null && !!tree.queryParams[QueryParams.gallery.photo];
    const previous = this.current;
    this.current = {dir, photo, fine: false};
    if (dir === null) {
      return;
    }
    const state = (this.location.getState() ?? {}) as Record<string, unknown> & LightboxHistoryState;
    // a photo opened from its grid closes back to it (QueryService.getLightboxLink)
    if (state[GalleryBackService.MARK] || (photo && state.lightboxClosesWithBack && state.lightboxPageLoad === QueryService.PAGE_LOAD)) {
      this.current.fine = true;
      return;
    }
    const nav = this.router.lastSuccessfulNavigation();
    const pushed = !!nav && nav.trigger !== 'popstate' && !nav.extras?.replaceUrl;
    const replaced = !!nav && nav.trigger !== 'popstate' && !!nav.extras?.replaceUrl;
    // what is just before this entry: the previous page when pushed, the one before the replaced entry when replaced
    const fine = (dir === '' && !photo) ||
      (pushed && previous.dir === dir) ||
      (pushed && !photo && previous.dir === GalleryBackService.parentOf(dir)) ||
      (replaced && previous.fine);
    const url = e.urlAfterRedirects;
    if (fine) {
      this.location.replaceState(url, '', {...state, [GalleryBackService.MARK]: true});
    } else {
      // put before it what back should show: the folder itself when a photo is open, else its parent (the same query otherwise);
      // that entry gets its own one when back reaches it
      const belowDir = photo ? dir : GalleryBackService.parentOf(dir);
      const below = this.router.createUrlTree(belowDir === '' ? ['/gallery'] : ['/gallery', belowDir], {
        queryParams: {...tree.queryParams, [QueryParams.gallery.photo]: null}
      });
      this.location.replaceState(this.router.serializeUrl(below), '', {...state, [GalleryBackService.MARK]: false});
      const marked: Record<string, unknown> & LightboxHistoryState = {...state, [GalleryBackService.MARK]: true};
      if (photo) {
        // closing the photo goes back to its folder instead of adding it again (back would open the photo again)
        marked.lightboxClosesWithBack = true;
        marked.lightboxPageLoad = QueryService.PAGE_LOAD;
      }
      this.location.go(url, '', marked);
    }
    this.current = {dir, photo, fine: true};
  }
}
