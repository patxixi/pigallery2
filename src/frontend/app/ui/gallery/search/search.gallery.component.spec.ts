import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, Router} from '@angular/router';
import {BehaviorSubject} from 'rxjs';
import {BsModalService} from 'ngx-bootstrap/modal';
import {GallerySearchComponent} from './search.gallery.component';
import {AlbumsService} from '../../albums/albums.service';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {ExtensionSearchButtonsService} from '../../extension/extension-search-buttons.service';

describe('GallerySearchComponent', () => {
  let router: { navigate: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    router = {navigate: vi.fn(() => Promise.resolve(true))};
    TestBed.configureTestingModule({
      providers: [
        {provide: Router, useValue: router},
        {provide: ActivatedRoute, useValue: {params: new BehaviorSubject({}), queryParamMap: new BehaviorSubject(new Map())}},
        {provide: BsModalService, useValue: {}},
        {provide: AlbumsService, useValue: {}},
        {provide: AuthenticationService, useValue: {isAuthorized: () => true}},
      ]
    });
    TestBed.overrideComponent(GallerySearchComponent, {set: {template: ''}});
  });

  const button = (query: (text: string) => string) => ({extensionId: 'ext', title: 'Similar', svgIcon: {items: ''}, query});

  it('should search the typed text the way of an extension button, then show it in the field', () => {
    const component = TestBed.createComponent(GallerySearchComponent).componentInstance;
    component.rawSearchText.set('  a turtle ');
    component.searchWith(button(t => `similar:(${t})`));
    expect(component.rawSearchText()).toBe('similar:(a turtle)');
    expect(router.navigate).toHaveBeenCalledWith(['/search', component.HTMLSearchQuery]);
    expect(decodeURIComponent(component.HTMLSearchQuery)).toContain('similar:(a turtle)');
  });

  it('should do nothing with an empty field or a failing button', () => {
    const component = TestBed.createComponent(GallerySearchComponent).componentInstance;
    component.rawSearchText.set(' ');
    component.searchWith(button(t => t));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    component.rawSearchText.set('lake');
    component.searchWith(button(() => {
      throw new Error('broken');
    }));
    expect(component.rawSearchText()).toBe('lake');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('should show the buttons of the extensions', () => {
    TestBed.inject(ExtensionSearchButtonsService).add('ext', {title: 'Similar', svgIcon: {items: ''}, query: t => t}, 'Similar');
    const component = TestBed.createComponent(GallerySearchComponent).componentInstance;
    expect(component.extensionButtons().map(b => b.title)).toEqual(['Similar']);
  });
});
