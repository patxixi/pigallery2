import {Component, DestroyRef, ElementRef, OnDestroy, OnInit, computed, inject, input, output} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NavigationStart, Router} from '@angular/router';
import {filter} from 'rxjs';
import {NgIconComponent} from '@ng-icons/core';
import {MediaDTO} from '../../../../../common/entities/MediaDTO';
import {UIActionAfter} from '../../../../../common/entities/extension/IClientUIConfig';
import {UserRoles} from '../../../../../common/entities/UserDTO';
import {ExtensionActionUtils} from '../../../../../common/ExtensionActionUtils';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {ExtensionService} from '../../extension/extension.service';
import type {ClientExtensionAction} from '../../extension/extension.service';
import {ExtensionActionService} from '../../extension/extension-action.service';
import {ActionIconComponent} from '../../extension/action-icon/action-icon.component';
import {MediaShareService} from '../media-share/media-share.service';
import {SelectionService} from './selection.service';
import {DragSelect} from './drag-select';

/**
 * The floating bar of the selection mode (see SelectionService): the number of selected media, select all,
 * share (the photos without their location) and the actions of extensions with the `selection` placement.
 * With a mouse it also starts the mode (Select); touch screens start it with a long press on a tile, see DragSelect.
 * The page that shows it gives its media, see {@link media}.
 */
@Component({
  selector: 'app-selection-bar',
  templateUrl: './selection-bar.component.html',
  styleUrl: './selection-bar.component.css',
  imports: [NgIconComponent, ActionIconComponent],
  host: {'(document:keydown.escape)': 'cancel()'}
})
export class SelectionBarComponent implements OnInit, OnDestroy {
  readonly selection = inject(SelectionService);
  readonly share = inject(MediaShareService);
  private authService = inject(AuthenticationService);
  private extensionService = inject(ExtensionService);
  private extensionActionService = inject(ExtensionActionService);

  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** All the media of the page (also those out of the screen), in their order: "select all" and the drag selection work on them. */
  readonly media = input.required<() => MediaDTO[]>();
  /** The page can select all its media (the timeline can't: it loads month by month). */
  readonly canSelectAll = input(true);
  /** An action ran on the selection; its `after` says if the page should reload. */
  readonly changed = output<UIActionAfter>();

  readonly canSelect = computed((): boolean => this.authService.isAuthorized(UserRoles.User));
  /** The actions of the bar, with the selected media each one runs on (those that match its `when`). */
  readonly actions = computed((): { action: ClientExtensionAction, key: string, media: ReturnType<SelectionService['media']> }[] => {
    const role = this.authService.user()?.role;
    const media = this.selection.media();
    return this.extensionService.selectionActions().map(action => ({
      action, key: action.extensionId + '/' + action.id,
      media: media.filter(m => ExtensionActionUtils.matchesWhen(action.when, m, role))
    }));
  });
  readonly photoCount = computed((): number => MediaShareService.photos(this.selection.media()).length);

  private readonly dragSelect = new DragSelect(this.selection, () => this.canSelect(), () => this.claim());

  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    this.dragSelect.attach();
    // another folder or search (the same component may show it): the selection was of the previous one
    this.router.events.pipe(filter((e): e is NavigationStart => e instanceof NavigationStart), takeUntilDestroyed(this.destroyRef))
      .subscribe(e => {
        if (SelectionBarComponent.page(e.url) !== SelectionBarComponent.page(this.router.url)) {
          this.cancel();
        }
      });
  }

  private static page(url: string): string {
    return url.split(/[?#]/)[0];
  }

  ngOnDestroy(): void {
    this.dragSelect.detach();
    this.selection.stop();
    this.share.ready.set(null);
  }

  /**
   * True if the page of this bar is shown (a page kept for the back button stays in memory with its bar, out of the document):
   * it then gives its media to the selection.
   */
  private claim(): boolean {
    if (!this.host.nativeElement.isConnected) {
      return false;
    }
    this.selection.setSource(this.media());
    return true;
  }

  start(): void {
    this.claim();
    this.selection.start();
  }

  selectAll(): void {
    this.claim();
    this.selection.selectAll();
  }

  cancel(): void {
    if (this.selection.active() && !this.extensionActionService.modal() && this.host.nativeElement.isConnected) {
      this.selection.stop();
      this.share.ready.set(null);
    }
  }

  async onShare(): Promise<void> {
    const shared = this.share.ready() ? await this.share.sendReady() : await this.share.share(this.selection.media());
    if (shared) {
      this.selection.stop();
    }
  }

  runAction(row: { action: ClientExtensionAction, media: ReturnType<SelectionService['media']> }): void {
    this.extensionActionService.clickSelection(row.action, row.media, () => {
      this.selection.stop();
      this.changed.emit(row.action.action?.after ?? 'none');
    }).catch(console.error);
  }
}
