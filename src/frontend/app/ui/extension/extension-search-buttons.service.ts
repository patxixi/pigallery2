import {Injectable, signal} from '@angular/core';
import {ExtensionSearchButton, IClientSVGIconConfig} from '../../../../common/entities/extension/IClientUIConfig';

/** A button of the search bar, its title in the app's language. */
export interface SearchBarButton {
  extensionId: string;
  title: string;
  svgIcon: IClientSVGIconConfig;
  query: (text: string) => string;
}

/**
 * The buttons that client modules of extensions add to the search bar (`context.search.addButton()`).
 * One list for the whole page, like the client events: a module is never unloaded.
 */
@Injectable({
  providedIn: 'root'
})
export class ExtensionSearchButtonsService {
  public readonly buttons = signal<SearchBarButton[]>([]);

  public add(extensionId: string, button: ExtensionSearchButton, title: string): void {
    if (!button || typeof button.query !== 'function' || !button.svgIcon) {
      throw new Error(`A search bar button of the extension ${extensionId} needs an svgIcon and a query() function`);
    }
    this.buttons.update(b => [...b, {extensionId, title, svgIcon: button.svgIcon, query: button.query}]);
  }
}
