import {Component, ElementRef, LOCALE_ID, OnDestroy, OnInit, inject, signal, viewChild} from '@angular/core';
import {
  ActivatedRoute,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  ParamMap,
  Router,
  RouterLink,
} from '@angular/router';
import {Subscription} from 'rxjs';
import {NgIconComponent} from '@ng-icons/core';
import {FrameComponent} from '../frame/frame.component';
import {TimelineService} from './timeline.service';
import {TimelineReuseStrategy} from './timeline-reuse.strategy';
import {LightboxOpening} from './lightbox-opening';
import {MediaDTO, MediaDTOUtils} from '../../../../common/entities/MediaDTO';
import {Media} from '../gallery/Media';
import {QueryParams} from '../../../../common/QueryParams';
import {PageHelper} from '../../model/page.helper';
import {PiTitleService} from '../../model/pi-title.service';
import {QueryService} from '../../model/query.service';
import {AuthenticationService} from '../../model/network/authentication.service';
import {SearchQueryDTO, SearchQueryTypes, TextSearch} from '../../../../common/entities/SearchQueryDTO';
import {SearchQueryUtils} from '../../../../common/SearchQueryUtils';
import {SearchQueryParserService} from '../gallery/search/search-query-parser.service';
import {Utils} from '../../../../common/Utils';
import {UIActionAfter} from '../../../../common/entities/extension/IClientUIConfig';
import {SelectionBarComponent} from '../gallery/selection/selection-bar.component';
import {SelectionItem, SelectionService} from '../gallery/selection/selection.service';

interface Tile {
  media: MediaDTO;
  key: string;       // the selection mode knows the tile by it, see SelectionService.mediaKey
  src: string;
  video: boolean;
}

interface DayBlock {
  day: string;       // YYYY-MM-DD
  label: string;
  count: number;
  top: number;       // relative to its month
  height: number;
  tiles?: Tile[];    // once the month is loaded
}

interface MonthBlock {
  month: string;     // YYYY-MM
  label: string;
  top: number;       // relative to the timeline container
  height: number;
  days: DayBlock[];
  loaded: boolean;
}

interface YearMark {
  year: string;
  y: number;         // px from the top of the scrubber track
}

/**
 * Google Photos-like timeline: every media of the gallery, newest first,
 * grouped by month and day, with square thumbnails and a year scrubber.
 *
 * The layout is computed from the per-day counts only (/api/timeline), so the
 * full height of the page is known from the start: the scrubber can jump
 * anywhere, and only the months around the viewport are loaded (one date
 * range search per month) and rendered.
 */
@Component({
  selector: 'app-timeline',
  host: {
    '(window:resize)': 'onResize()',
  },
  templateUrl: './timeline.component.html',
  styleUrl: './timeline.component.css',
  imports: [FrameComponent, NgIconComponent, RouterLink, SelectionBarComponent],
})
export class TimelineComponent implements OnInit, OnDestroy {
  private timelineService = inject(TimelineService);
  readonly selection = inject(SelectionService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private piTitleService = inject(PiTitleService);
  private queryService = inject(QueryService);
  private searchQueryParser = inject(SearchQueryParserService);
  readonly authService = inject(AuthenticationService);

  readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  readonly track = viewChild.required<ElementRef<HTMLElement>>('track');

  static readonly GAP = 2;
  static readonly MONTH_HEADER = 56;
  static readonly DAY_HEADER = 36;
  static readonly MIN_TILE = 100;       // phones: 4 columns or more
  static readonly MIN_TILE_WIDE = 180;  // tablets and desktops

  public readonly visibleMonths = signal<MonthBlock[]>([]);
  public readonly visibleRange = signal({from: 0, to: 0});
  public readonly totalHeight = signal(0);
  public readonly tileSize = signal(TimelineComponent.MIN_TILE);
  public readonly columns = signal(4);
  public readonly loading = signal(true);
  public readonly error = signal<string | null>(null);
  public readonly empty = signal(false);
  /** Optional search filter (?q=, e.g. a person), shown above the timeline. */
  public readonly filter = signal<SearchQueryDTO | null>(null);
  public readonly filterLabel = signal('');
  public readonly filterIsPerson = signal(false);
  public readonly totalCount = signal('');

  // scrubber
  public readonly years = signal<YearMark[]>([]);
  public readonly handleY = signal(0);
  public readonly bubble = signal('');
  public readonly scrubberActive = signal(false);
  public readonly dragging = signal(false);
  public readonly showScrubber = signal(false);

  private months: MonthBlock[] = [];
  private dayCounts: [string, number][] = [];
  private scrubberTimer: number | null = null;
  private loadTimer: number | null = null;
  private readonly requested = new Set<string>();
  private readonly monthFormat: Intl.DateTimeFormat;
  private readonly dayFormat: Intl.DateTimeFormat;
  private readonly numberFormat: Intl.NumberFormat;
  private readonly onScroll = (): void => this.scheduleUpdate();
  private readonly onPageHide = (): void => {
    this.timelineService.setScrollY(PageHelper.ScrollY, this.filter());
  };
  private updateScheduled = false;
  private restoreScroll: boolean;
  private routeSubscription: Subscription | null = null;
  private navigationSubscription: Subscription | null = null;
  // Kept aside while a photo opened from here is shown (TimelineReuseStrategy).
  private paused = false;
  private pausedTop = 0;

  constructor() {
    const locale = inject(LOCALE_ID);
    // Same place as before only when coming back (lightbox closed, browser
    // back) or reloading the page; from a menu link, start from the top.
    const nav = this.router.currentNavigation();
    const reload = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
    this.restoreScroll = nav?.trigger === 'popstate' || (nav?.id === 1 && reload);
    this.monthFormat = new Intl.DateTimeFormat(locale, {month: 'long', year: 'numeric', timeZone: 'UTC'});
    this.dayFormat = new Intl.DateTimeFormat(locale, {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'});
    this.numberFormat = new Intl.NumberFormat(locale);
  }

  ngOnInit(): void {
    this.piTitleService.setTitle($localize`Timeline`);
    window.addEventListener('scroll', this.onScroll, {passive: true});
    window.addEventListener('pagehide', this.onPageHide);
    // The same component shows every filter: reload when ?q= changes.
    this.routeSubscription = this.route.queryParamMap.subscribe((params: ParamMap): void => {
      if (this.paused) {
        return;
      }
      this.show(SearchQueryUtils.parseURLifiedQuery(params.get(QueryParams.gallery.timeline.query) ?? ''))
        .catch(console.error);
    });
    this.navigationSubscription = this.router.events.subscribe((e): void => {
      if (e instanceof NavigationStart && !this.paused && !e.url.startsWith('/timeline')) {
        this.pause();
      } else if ((e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) &&
        this.paused && this.router.url.startsWith('/timeline')) {
        // back to it, or the navigation away did not happen
        this.resume();
      }
    });
  }

  /** Leaving the timeline: it may be kept, it must not follow the next page's scroll. */
  private pause(): void {
    this.paused = true;
    this.pausedTop = this.containerTop();
    window.removeEventListener('scroll', this.onScroll);
  }

  /**
   * Back to the kept timeline (photo closed): as it was, where it was.
   * The page that showed the photo may leave the DOM a few frames later:
   * until then the timeline sits below it, so the scroll is shifted by that
   * page's height (the timeline shows at its place from the first frame),
   * and rendering waits for the timeline to be back in place.
   */
  private resume(frames = 30): void {
    if (frames === 30) {
      this.paused = false;
      LightboxOpening.hide(); // back before the photo showed
      this.piTitleService.setTitle(this.filterLabel() || $localize`Timeline`);
    }
    const scrollY = this.timelineService.getScrollY(this.filter());
    const shift = this.containerTop() - this.pausedTop;
    if (shift > 1 && frames > 0) {
      TimelineComponent.jumpTo(scrollY + shift);
      requestAnimationFrame((): void => this.resume(frames - 1));
      return;
    }
    window.addEventListener('scroll', this.onScroll, {passive: true});
    TimelineComponent.jumpTo(scrollY);
    this.update();
  }

  /** Scrolls at once: Bootstrap makes the page scroll smoothly, which showed the timeline gliding back. */
  private static jumpTo(y: number): void {
    window.scrollTo({top: y, left: 0, behavior: 'instant'});
  }

  private async show(filter: SearchQueryDTO | null): Promise<void> {
    if (this.dayCounts.length && JSON.stringify(filter) !== JSON.stringify(this.filter())) {
      this.restoreScroll = false; // another person: from the top
    }
    const isPerson = filter?.type === SearchQueryTypes.person;
    const label = !filter ? '' : isPerson ? (filter as TextSearch).value : this.searchQueryParser.stringify(filter);
    this.filter.set(filter);
    this.filterIsPerson.set(isPerson);
    this.filterLabel.set(label);
    this.piTitleService.setTitle(label || $localize`Timeline`);
    this.loading.set(true);
    this.error.set(null);
    this.empty.set(false);
    this.months = [];
    this.visibleMonths.set([]);
    this.dayCounts = [];
    this.totalHeight.set(0);
    let days: [string, number][];
    try {
      days = (await this.timelineService.getDays(filter)).days;
    } catch (e) {
      this.error.set('' + ((e as Error)?.message || e));
      this.loading.set(false);
      return;
    }
    if (filter !== this.filter()) {
      return; // another filter came meanwhile
    }
    this.dayCounts = days;
    this.totalCount.set(this.numberFormat.format(days.reduce((n, d) => n + d[1], 0)));
    this.loading.set(false);
    this.empty.set(days.length === 0);
    this.layout();
    // the page must be this high before scrolling: at once, not at the next rendering
    this.container().nativeElement.style.height = this.totalHeight() + 'px';
    TimelineComponent.jumpTo(this.restoreScroll ? this.timelineService.getScrollY(filter) : 0);
    this.restoreScroll = false;
    this.update();
  }

  ngOnDestroy(): void {
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('pagehide', this.onPageHide);
    this.routeSubscription?.unsubscribe();
    this.navigationSubscription?.unsubscribe();
    if (this.scrubberTimer) {
      clearTimeout(this.scrubberTimer);
    }
    if (this.loadTimer) {
      clearTimeout(this.loadTimer);
    }
  }

  onResize(): void {
    if (!this.months.length || this.paused) {
      return;
    }
    // Keep the month at the top of the screen in place.
    const m = this.monthAt(this.viewTop());
    const offset = m ? (this.viewTop() - m.top) / Math.max(1, m.height) : 0;
    this.layout();
    this.container().nativeElement.style.height = this.totalHeight() + 'px';
    const n = m ? this.months.find(x => x.month === m.month) : undefined;
    if (n) {
      TimelineComponent.jumpTo(this.containerTop() + n.top + offset * n.height);
    }
    this.update();
  }

  /** Positions of every month and day, from the counts only. */
  private layout(): void {
    const width = this.container().nativeElement.clientWidth || window.innerWidth;
    const G = TimelineComponent.GAP;
    const minTile = width < 768 ? TimelineComponent.MIN_TILE : TimelineComponent.MIN_TILE_WIDE;
    const columns = Math.max(4, Math.floor((width + G) / (minTile + G)));
    const tileSize = Math.floor((width - G * (columns - 1)) / columns);
    this.columns.set(columns);
    this.tileSize.set(tileSize);
    const row = tileSize + G;

    const old = new Map(this.months.map(m => [m.month, m]));
    this.months = [];
    let top = 0;
    let current: MonthBlock | null = null;
    for (const [day, count] of this.dayCounts) {
      const month = day.substring(0, 7);
      if (!current || current.month !== month) {
        current = {
          month,
          label: TimelineComponent.capitalize(this.monthFormat.format(new Date(month + '-01T00:00:00Z'))),
          top,
          height: TimelineComponent.MONTH_HEADER,
          days: [],
          loaded: false,
        };
        this.months.push(current);
      }
      const height = TimelineComponent.DAY_HEADER + Math.ceil(count / columns) * row;
      current.days.push({
        day,
        label: TimelineComponent.capitalize(this.dayFormat.format(new Date(day + 'T00:00:00Z'))),
        count,
        top: current.height,
        height,
      });
      current.height += height;
      top += height + (current.days.length === 1 ? TimelineComponent.MONTH_HEADER : 0);
    }
    this.totalHeight.set(top);
    // Thumbnail sizes depend on the tile size: rebuild the loaded months.
    for (const m of this.months) {
      if (old.get(m.month)?.loaded) {
        this.timelineService.getMonth(m.month, this.filter()).then(media => this.fill(m, media)).catch(console.error);
      }
    }
    this.layoutScrubber();
  }

  private layoutScrubber(): void {
    const trackHeight = this.track().nativeElement.clientHeight || window.innerHeight * 0.8;
    const max = this.maxScroll();
    this.showScrubber.set(this.totalHeight() > window.innerHeight * 3);
    const years: YearMark[] = [];
    let lastYear = '';
    let lastY = -Infinity;
    for (const m of this.months) {
      const year = m.month.substring(0, 4);
      if (year === lastYear) {
        continue;
      }
      lastYear = year;
      const y = Math.min(1, (this.containerTop() + m.top) / max) * trackHeight;
      if (y - lastY < 20) {
        continue; // too close to the previous label: the bubble shows it while dragging
      }
      years.push({year, y});
      lastY = y;
    }
    this.years.set(years);
  }

  private scheduleUpdate(): void {
    if (this.updateScheduled) {
      return;
    }
    this.updateScheduled = true;
    requestAnimationFrame((): void => {
      this.updateScheduled = false;
      this.update();
    });
  }

  /** Called on scroll: renders only what changed. */
  private update(): void {
    if (!this.months.length) {
      return;
    }
    const top = this.viewTop();
    const vh = window.innerHeight;
    const from = top - vh;
    const to = top + 2 * vh;

    const trackHeight = this.track().nativeElement.clientHeight;
    this.handleY.set(Math.min(1, Math.max(0, PageHelper.ScrollY / this.maxScroll())) * trackHeight);
    this.bubble.set(this.monthAt(top + 1)?.label ?? '');
    this.activateScrubber();

    const visible = this.months.filter(m => m.top + m.height >= from && m.top <= to);
    const shown = this.visibleMonths();
    const changed = Math.abs(from - this.visibleRange().from) > vh / 4 ||
      visible.length !== shown.length ||
      visible.some((m, i) => m !== shown[i]);
    if (changed) {
      this.visibleRange.set({from, to});
      this.visibleMonths.set(visible);
    }
    this.scheduleLoad();
  }

  /**
   * Loads the visible months once scrolling has settled: dragging the
   * scrubber across years must not queue a search for every month crossed.
   */
  private scheduleLoad(): void {
    if (this.loadTimer) {
      clearTimeout(this.loadTimer);
    }
    this.loadTimer = window.setTimeout((): void => {
      this.loadTimer = null;
      if (this.dragging()) {
        return;
      }
      for (const m of this.visibleMonths()) {
        if (!m.loaded && !this.requested.has(m.month)) {
          this.load(m);
        }
      }
    }, 150);
  }

  private load(m: MonthBlock): void {
    this.requested.add(m.month);
    const filter = this.filter();
    this.timelineService.getMonth(m.month, filter)
      .then((media): void => {
        if (filter === this.filter()) { // not a stale answer for another filter
          this.fill(m, media);
        }
      })
      .catch(console.error)
      .finally((): boolean => this.requested.delete(m.month));
  }

  private fill(m: MonthBlock, media: MediaDTO[]): void {
    const byDay = new Map<string, Tile[]>();
    for (const md of media) {
      const key = TimelineService.dayKey(md);
      if (!byDay.has(key)) {
        byDay.set(key, []);
      }
      byDay.get(key)!.push({
        media: md,
        key: SelectionService.mediaKey(md),
        src: this.thumbnail(md),
        video: MediaDTOUtils.isVideo(md),
      });
    }
    // Never more tiles than counted: the layout height is fixed.
    m.days = m.days.map(d => ({...d, tiles: (byDay.get(d.day) || []).slice(0, d.count)}));
    m.loaded = true;
    // a new list renders the filled month
    this.visibleMonths.update(v => [...v]);
  }

  /** What the selection mode can select: the media of the loaded months, in their order. */
  public readonly selectableItems = (): SelectionItem[] =>
    this.months.flatMap(m => m.days.flatMap(d => d.tiles?.map(t => SelectionService.mediaItem(t.media)) ?? []));

  /** An action ran on the selection: show its changes, at the same place. */
  public onSelectionChanged(after: UIActionAfter): void {
    if (after !== 'reloadContent') {
      return;
    }
    this.timelineService.setScrollY(PageHelper.ScrollY, this.filter());
    this.restoreScroll = true;
    this.show(this.filter()).catch(console.error);
  }

  /** Smallest thumbnail covering the square tile (cropped by CSS). */
  private thumbnail(media: MediaDTO): string {
    const w = media.metadata.size?.width || 1;
    const h = media.metadata.size?.height || 1;
    const scale = this.tileSize() / Math.min(w, h);
    return new Media(media, w * scale, h * scale).getThumbnailPath();
  }

  public dayVisible(m: MonthBlock, d: DayBlock): boolean {
    const top = m.top + d.top;
    const range = this.visibleRange();
    return top + d.height >= range.from && top <= range.to;
  }

  public placeholders(d: DayBlock): number[] {
    return Array.from({length: d.tiles ? 0 : d.count}, (_, i) => i);
  }

  /**
   * Opens the photo in the lightbox of its month's search; closing it goes
   * back here (history back), to the same timeline at the same place.
   */
  public open(m: MonthBlock, tile: Tile, event?: MouseEvent): void {
    const media = tile.media;
    if (this.selection.active()) {
      this.selection.toggle(media); // with the keyboard: a tap is handled by the selection itself
      return;
    }
    const filter = this.filter();
    this.timelineService.setScrollY(PageHelper.ScrollY, filter);
    if (event?.currentTarget) {
      LightboxOpening.show(event.currentTarget as HTMLElement,
        media.metadata.size?.width || 1, media.metadata.size?.height || 1);
    }
    TimelineReuseStrategy.keepNext = true;
    // the lightbox opens in place (not from a tile of the search page) and closes with back
    const link = this.queryService.getLightboxLink(media, false);
    this.router.navigate(['/search', SearchQueryUtils.urlify(TimelineService.monthQuery(m.month, filter))], {
      queryParams: {
        ...link.queryParams,
        // a search result: the photo is known by its full path
        [QueryParams.gallery.photo]: Utils.concatUrls(media.directory.path, media.directory.name, media.name),
      },
      state: link.state,
    }).catch((e): void => {
      TimelineReuseStrategy.keepNext = false;
      LightboxOpening.hide();
      console.error(e);
    });
  }

  // --- scrubber -----------------------------------------------------------

  public onTrackDown(event: PointerEvent): void {
    this.dragging.set(true);
    this.track().nativeElement.setPointerCapture(event.pointerId);
    this.scrubTo(event.clientY);
    event.preventDefault();
  }

  public onTrackMove(event: PointerEvent): void {
    if (this.dragging()) {
      this.scrubTo(event.clientY);
      event.preventDefault();
    }
  }

  public onTrackUp(event: PointerEvent): void {
    this.dragging.set(false);
    this.track().nativeElement.releasePointerCapture(event.pointerId);
    this.activateScrubber();
    this.scheduleLoad();
  }

  private scrubTo(clientY: number): void {
    const rect = this.track().nativeElement.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    TimelineComponent.jumpTo(f * this.maxScroll());
  }

  private activateScrubber(): void {
    this.scrubberActive.set(true);
    if (this.scrubberTimer) {
      clearTimeout(this.scrubberTimer);
    }
    this.scrubberTimer = window.setTimeout((): void => {
      if (!this.dragging()) {
        this.scrubberActive.set(false);
      }
    }, 1500);
  }

  // --- helpers ------------------------------------------------------------

  private containerTop(): number {
    return this.container().nativeElement.getBoundingClientRect().top + PageHelper.ScrollY;
  }

  /** Scroll position relative to the timeline container. */
  private viewTop(): number {
    return PageHelper.ScrollY - this.containerTop();
  }

  private maxScroll(): number {
    return Math.max(1, this.containerTop() + this.totalHeight() - window.innerHeight);
  }

  private monthAt(y: number): MonthBlock | undefined {
    let lo = 0;
    let hi = this.months.length - 1;
    let res: MonthBlock | undefined = this.months[0];
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.months[mid].top <= y) {
        res = this.months[mid];
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return res;
  }

  private static capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
}
