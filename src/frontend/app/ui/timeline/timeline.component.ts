import {Component, ElementRef, LOCALE_ID, OnDestroy, OnInit, computed, inject, signal, viewChild} from '@angular/core';
import {
  ActivatedRoute,
  NavigationStart,
  ParamMap,
  Router,
  RouterLink,
} from '@angular/router';
import {Subscription, map} from 'rxjs';
import {toSignal} from '@angular/core/rxjs-interop';
import {NgIconComponent} from '@ng-icons/core';
import {FrameComponent} from '../frame/frame.component';
import {TimelineService} from './timeline.service';
import {GalleryLightboxComponent, LightboxGrid, LightboxGridTile} from '../gallery/lightbox/lightbox.gallery.component';
import {GridMedia} from '../gallery/grid/GridMedia';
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
  imports: [FrameComponent, NgIconComponent, RouterLink, SelectionBarComponent, GalleryLightboxComponent],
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
  // the media of the loaded months, in their order: what the lightbox pages through; null before the first month loaded
  private readonly lightboxMedia = signal<MediaDTO[] | null>(null);
  private readonly photoParam = toSignal(this.route.queryParamMap.pipe(map(p => p.get(QueryParams.gallery.photo))), {initialValue: null});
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
  // the ?q= of the shown timeline
  private shownQuery: string | null = null;
  // the photo of the URL whose month was looked up, see goToMonthOf()
  private lookedUp: string | null = null;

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
    // The same component shows every filter: reload when ?q= changes (not when a photo opens or changes: ?p=)
    this.routeSubscription = this.route.queryParamMap.subscribe((params: ParamMap): void => {
      this.onLightboxPhoto(params.get(QueryParams.gallery.photo));
      const q = params.get(QueryParams.gallery.timeline.query) ?? '';
      if (q === this.shownQuery) {
        return;
      }
      this.shownQuery = q;
      this.show(SearchQueryUtils.parseURLifiedQuery(q)).catch(console.error);
    });
    // leaving the timeline: back to it shows the same place
    this.navigationSubscription = this.router.events.subscribe((e): void => {
      if (e instanceof NavigationStart && !e.url.startsWith('/timeline')) {
        this.timelineService.setScrollY(PageHelper.ScrollY, this.filter());
      }
    });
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
    this.lightboxMedia.set(null);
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
    if (!this.months.length) {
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
    this.lightboxMedia.set(this.months.flatMap(month => month.days.flatMap(d => d.tiles?.map(t => t.media) ?? [])));
    this.onLightboxPhoto(this.photoParam());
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
   * Opens the photo in the lightbox of the timeline, zooming in from its tile; closing it (or back) shrinks it into its tile,
   * at the same place of the timeline.
   */
  public open(m: MonthBlock, tile: Tile, event?: MouseEvent): void {
    event?.preventDefault();
    const media = tile.media;
    if (this.selection.active()) {
      this.selection.toggle(media); // with the keyboard: a tap is handled by the selection itself
      return;
    }
    this.timelineService.setScrollY(PageHelper.ScrollY, this.filter());
    const link = this.queryService.getLightboxLink(media);
    this.router.navigate([], {
      queryParams: {...link.queryParams, ...this.route.snapshot.queryParams, [QueryParams.gallery.photo]: this.lightboxGrid.mediaId!(media)},
      state: link.state,
    }).catch(console.error);
  }

  /**
   * The lightbox of the timeline pages through the media of the loaded months (see onLightboxPhoto).
   * Until the month of the photo in the URL loads (e.g. after a reload), the lightbox waits, as for a loading folder.
   */
  public readonly lightboxGrid: LightboxGrid = {
    media: computed((): MediaDTO[] | null => {
      const media = this.lightboxMedia();
      const photo = this.photoParam();
      return !media || (photo && !media.some(m => SelectionService.path(m) === photo)) ? null : media;
    }),
    mediaId: (media: MediaDTO): string => SelectionService.path(media),
    revealMedia: (media: MediaDTO): Promise<LightboxGridTile | null> => this.revealTile(media),
  };

  /**
   * Scrolls the tile of the media into the screen if needed (the lightbox may have paged far from it) and returns it,
   * for the lightbox to zoom from or into it; null if its month is not loaded.
   */
  private async revealTile(media: MediaDTO): Promise<LightboxGridTile | null> {
    const key = SelectionService.mediaKey(media);
    const find = (): HTMLElement | null => this.container().nativeElement.querySelector<HTMLElement>(`[data-selection="${CSS.escape(key)}"]`);
    let el = find();
    const r0 = el?.getBoundingClientRect();
    if (!el || !r0 || r0.bottom < 0 || r0.top > window.innerHeight) {
      const place = this.placeOf(media);
      if (!place) {
        return null;
      }
      TimelineComponent.jumpTo(this.containerTop() + place.month.top + place.day.top - window.innerHeight / 3);
      this.update();
      // the day renders its tiles in the next frames
      for (let i = 0; i < 10 && !(el = find()); i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      if (!el) {
        return null;
      }
    }
    const r = el.getBoundingClientRect();
    return {
      rect: {top: r.top + PageHelper.ScrollY, left: r.left, width: r.width, height: r.height},
      gridMedia: new GridMedia(media, r.width, r.height, 0)
    };
  }

  private placeOf(media: MediaDTO): { month: MonthBlock, day: DayBlock } | null {
    for (const month of this.months) {
      for (const day of month.days) {
        if (day.tiles?.some(t => t.media === media)) {
          return {month, day};
        }
      }
    }
    return null;
  }

  /**
   * The lightbox pages through the loaded months: near the first or last one, the next month (in both directions) loads.
   */
  private onLightboxPhoto(path: string | null): void {
    const media = this.lightboxMedia();
    if (path === null || !media) {
      return;
    }
    const index = media.findIndex(m => SelectionService.path(m) === path);
    if (index === -1) {
      this.goToMonthOf(path);
      return;
    }
    const loaded = this.months.filter(m => m.loaded);
    const place = this.placeOf(media[index]);
    const i = place ? this.months.indexOf(place.month) : -1;
    if (i === -1) {
      return;
    }
    for (const neighbour of [this.months[i - 1], this.months[i + 1]]) {
      if (neighbour && !neighbour.loaded && !this.requested.has(neighbour.month) &&
        (index < 5 || index > media.length - 6 || loaded.length < 2)) {
        this.load(neighbour);
      }
    }
  }

  /**
   * A photo of the URL that is in no loaded month (a link, a reload): the timeline goes to its month, which loads it,
   * and the lightbox (waiting for it) opens. Once per photo.
   */
  private goToMonthOf(path: string): void {
    if (this.lookedUp === path || !this.months.length) {
      return;
    }
    this.lookedUp = path;
    this.timelineService.getMonthOf(path).then((month): void => {
      const m = month ? this.months.find(x => x.month === month) : undefined;
      if (!m || this.photoParam() !== path) {
        return;
      }
      TimelineComponent.jumpTo(this.containerTop() + m.top);
      this.update();
    }).catch(console.error);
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
