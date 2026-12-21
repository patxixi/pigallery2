import '../../../../common/config/public/Config';
import {TestBed} from '@angular/core/testing';
import {NO_ERRORS_SCHEMA, computed, signal} from '@angular/core';
import {provideIcons} from '@ng-icons/core';
import {AboutComponent} from './about.component';
import {FrameComponent} from '../frame/frame.component';
import {AuthenticationService} from '../../model/network/authentication.service';
import {ReleaseNotesService} from '../../model/release-notes.service';
import {PiTitleService} from '../../model/pi-title.service';
import {NotificationService} from '../../model/notification.service';
import {QueryService} from '../../model/query.service';
import {provideRouter} from '@angular/router';
import {ReleaseNotesDTO} from '../../../../common/entities/ReleaseNotesDTO';
import {appIcons} from '../../icons';

describe('AboutComponent', () => {
  const releaseNotes: ReleaseNotesDTO = {
    build: {appVersion: '3.8.0', buildTime: '2026-11-16T10:00:00.000Z', buildCommitHash: 'abc1234def5678', buildBranch: 'v4/core',
      upTime: '2026-11-16T12:00:00.000Z', isDocker: true, nodeVersion: 'v22.11.0', platform: 'linux/arm64'},
    notes: '## Main new features',
    seenVersion: '3.8.0'
  };

  const render = async (admin: boolean): Promise<{ el: HTMLElement, open: ReturnType<typeof vi.fn>, component: AboutComponent }> => {
    const open = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideIcons(appIcons),
        {provide: AuthenticationService, useValue: {isAdmin: signal(admin)}},
        // the service loads the notes only for admins
        {provide: ReleaseNotesService, useValue: {notes: computed(() => admin ? releaseNotes : null), open}},
        {provide: PiTitleService, useValue: {setTitle: (): void => undefined}},
        {provide: NotificationService, useValue: {success: vi.fn()}},
        {provide: QueryService, useValue: {params: signal({})}},
        provideRouter([]),
      ]
    });
    // the navbar (app-frame) is not needed: only the page itself is rendered
    TestBed.overrideComponent(AboutComponent, {
      remove: {imports: [FrameComponent]},
      add: {schemas: [NO_ERRORS_SCHEMA]}
    });
    const fixture = TestBed.createComponent(AboutComponent);
    await fixture.whenStable();
    return {el: fixture.nativeElement as HTMLElement, open, component: fixture.componentInstance};
  };

  it('should show the sponsor links to everyone', async () => {
    const {el} = await render(false);
    expect(el.querySelector('#about-support a[href="https://github.com/sponsors/bpatrik"]')).not.toBeNull();
    expect(el.querySelector('#about-support a[href="https://ko-fi.com/pigallery2"]')).not.toBeNull();
  });

  it('should show the icon of PiGallery2', async () => {
    const {el} = await render(false);
    expect(el.querySelector('header app-icon')).not.toBeNull();
  });

  it('should not show the version to a non-admin', async () => {
    const {el} = await render(false);
    expect(el.querySelector('#about-version')).toBeNull();
    expect(el.textContent).not.toContain('3.8.0');
    expect(el.textContent).not.toContain('v4/core');
  });

  it('should tell everyone that it is a fork, with its repository and its changes', async () => {
    const {el} = await render(false);
    const fork = el.querySelector('#about-fork')!;
    expect(fork.querySelector<HTMLAnchorElement>('a[href="https://github.com/patxixi/pigallery2"]')?.textContent).toBe('patxixi/pigallery2');
    expect(fork.querySelector<HTMLAnchorElement>('#about-fork-changes')!.href).toContain('patxixi/pigallery2/blob/');
  });

  it('should name the fork in the build info for a bug report', async () => {
    const {component} = await render(true);
    expect(component.bugReportText().split('\n')).toEqual([
      'PiGallery2 v3.8.0 (modified version: fork patxixi/pigallery2, not the official release)',
      'Fork: https://github.com/patxixi/pigallery2',
      'Branch: v4/core',
      'Commit: abc1234def5678',
      'Built at: 2026-11-16T10:00:00.000Z',
      'Runs on: Node.js v22.11.0 · linux/arm64 · Docker',
    ]);
  });
});
