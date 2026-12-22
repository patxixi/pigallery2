import { Component, OnDestroy, OnInit, TemplateRef, inject, input, signal } from '@angular/core';
import {AutoCompleteService} from './autocomplete.service';
import {ActivatedRoute, ParamMap, Params, Router} from '@angular/router';
import {Subscription} from 'rxjs';
import {QueryParams} from '../../../../../common/QueryParams';
import {MetadataSearchQueryTypes, SearchQueryDTO, SearchQueryTypes, TextSearch,} from '../../../../../common/entities/SearchQueryDTO';
import {BsModalService} from 'ngx-bootstrap/modal';
import {BsModalRef} from 'ngx-bootstrap/modal';
import {SearchQueryParserService} from './search-query-parser.service';
import {AlbumsService} from '../../albums/albums.service';
import {Config} from '../../../../../common/config/public/Config';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {Utils} from '../../../../../common/Utils';
import {FormsModule} from '@angular/forms';
import {GallerySearchFieldBaseComponent} from './search-field-base/search-field-base.gallery.component';
import {NgIconComponent} from '@ng-icons/core';
import {GallerySearchQueryBuilderComponent} from './query-builder/query-bulder.gallery.component';

import {SavedSearchPopupComponent} from '../../albums/saved-search-popup/saved-search-popup.component';
import {SearchQueryUtils} from '../../../../../common/SearchQueryUtils';
import {ExtensionSearchButtonsService, SearchBarButton} from '../../extension/extension-search-buttons.service';
import {ActionIconComponent} from '../../extension/action-icon/action-icon.component';

@Component({
  selector: 'app-gallery-search',
  templateUrl: './search.gallery.component.html',
  styleUrl: './search.gallery.component.css',
  providers: [AutoCompleteService],
  imports: [
    FormsModule,
    GallerySearchFieldBaseComponent,
    NgIconComponent,
    GallerySearchQueryBuilderComponent,
    SavedSearchPopupComponent,
    ActionIconComponent
]
})
export class GallerySearchComponent implements OnInit, OnDestroy {
  private searchQueryParserService = inject(SearchQueryParserService);
  private albumService = inject(AlbumsService);
  private route = inject(ActivatedRoute);
  router = inject(Router);
  private modalService = inject(BsModalService);
  authenticationService = inject(AuthenticationService);
  readonly extensionButtons = inject(ExtensionSearchButtonsService).buttons;

  // 'timeline': a search filters the timeline (?q=) instead of opening the search page
  readonly target = input<'search' | 'timeline'>('search');
  public readonly searchQueryDTO = signal<SearchQueryDTO>({type: SearchQueryTypes.any_text, value: ''} as TextSearch);
  public readonly rawSearchText = signal('');
  mouseOverAutoComplete = false;
  readonly SearchQueryTypes: typeof SearchQueryTypes;
  public readonly MetadataSearchQueryTypes: {
    value: string;
    key: SearchQueryTypes;
  }[];
  public saveSearchName = '';
  private searchModalRef: BsModalRef | null = null;
  private readonly subscription: Subscription | null = null;
  private timelineSubscription: Subscription | null = null;
  private saveSearchModalRef: BsModalRef | null = null;

  constructor() {
    this.SearchQueryTypes = SearchQueryTypes;
    this.MetadataSearchQueryTypes = MetadataSearchQueryTypes.map((v) => ({
      key: v,
      value: SearchQueryTypes[v],
    }));

    this.subscription = this.route.params.subscribe((params: Params): void => {
      // the gallery and the search share this component: a folder clears the text of the last search
      if (!params[QueryParams.gallery.search.query]) {
        this.searchQueryDTO.set({type: SearchQueryTypes.any_text, value: ''} as TextSearch);
        this.rawSearchText.set('');
        return;
      }
      const searchQuery: string = params[QueryParams.gallery.search.query];
      if (searchQuery) {
        const query = SearchQueryUtils.parseURLifiedQuery(searchQuery) ?? {type: SearchQueryTypes.any_text, value: ''} as TextSearch;
        this.searchQueryDTO.set(SearchQueryUtils.removeEmptyGroups(query));
        this.onQueryChange();
      }
    });
  }

  get CanCreateAlbum(): boolean {
    return (
      Config.Album.enabled &&
      this.authenticationService.isAuthorized(Config.Album.writeAccessMinRole)
    );
  }

  get HTMLSearchQuery(): string {
    return SearchQueryUtils.urlify(this.searchQueryDTO());
  }

  ngOnInit(): void {
    if (this.target() !== 'timeline') {
      return;
    }
    // shows the filter of the timeline in the field (e.g. a person opened from the faces)
    this.timelineSubscription = this.route.queryParamMap.subscribe((params: ParamMap): void => {
      const query = SearchQueryUtils.parseURLifiedQuery(params.get(QueryParams.gallery.timeline.query) ?? '');
      this.searchQueryDTO.set(query ? SearchQueryUtils.removeEmptyGroups(query) : {type: SearchQueryTypes.any_text, value: ''} as TextSearch);
      if (!query) {
        this.rawSearchText.set('');
      }
      this.onQueryChange();
    });
  }

  ngOnDestroy(): void {
    if (this.subscription !== null) {
      this.subscription.unsubscribe();
    }
    this.timelineSubscription?.unsubscribe();
  }

  public async openSearchModal(template: TemplateRef<unknown>): Promise<void> {
    this.searchModalRef = this.modalService.show(template, {
      class: 'modal-lg',
    });
    document.body.style.paddingRight = '0px';
  }

  public hideSearchModal(): void {
    this.searchModalRef?.hide();
    this.searchModalRef = null;
  }

  public async openSaveSearchModal(template: TemplateRef<unknown>): Promise<void> {
    this.saveSearchModalRef = this.modalService.show(template, {
      class: 'modal-lg',
    });
    document.body.style.paddingRight = '0px';
  }

  public hideSaveSearchModal(): void {
    this.saveSearchModalRef?.hide();
    this.saveSearchModalRef = null;
  }

  public onQueryChange(): void {
    if (Utils.equalsFilter(this.searchQueryParserService.parse(this.rawSearchText()), this.searchQueryDTO())) {
      return;
    }

    this.rawSearchText.set(this.searchQueryParserService.stringify(
      this.searchQueryDTO()
    ));
  }

  validateRawSearchText(): void {
    try {
      this.searchQueryDTO.set(this.searchQueryParserService.parse(
        this.rawSearchText()
      ));
    } catch (e) {
      console.error(e);
    }
  }

  Search(): void {
    if (this.target() === 'timeline') {
      // an empty search shows the whole timeline again
      const empty = this.rawSearchText().trim() === '' || SearchQueryUtils.isQueryEmpty(this.searchQueryDTO());
      this.router
        .navigate(['/timeline'], {queryParams: empty ? {} : {[QueryParams.gallery.timeline.query]: this.HTMLSearchQuery}})
        .catch(console.error);
      return;
    }
    // an empty search would list every photo
    if (this.rawSearchText().trim() === '' || SearchQueryUtils.isQueryEmpty(this.searchQueryDTO())) {
      return;
    }
    this.router
      .navigate(['/search', this.HTMLSearchQuery])
      .catch(console.error);
  }

  /** A button of an extension: its own search of the typed text. */
  searchWith(button: SearchBarButton): void {
    const text = this.rawSearchText().trim();
    if (text === '') {
      return;
    }
    try {
      this.rawSearchText.set(button.query(text));
    } catch (e) {
      console.error(`The search bar button of the extension ${button.extensionId} failed`, e);
      return;
    }
    this.validateRawSearchText();
    this.Search();
  }

  searchFromModal(): void {
    this.hideSearchModal();
    this.Search();
  }

  async saveSearch(): Promise<void> {
    await this.albumService.addSavedSearch(
      this.saveSearchName,
      SearchQueryUtils.stripDefault(this.searchQueryDTO())
    );
    this.hideSaveSearchModal();
  }
}


