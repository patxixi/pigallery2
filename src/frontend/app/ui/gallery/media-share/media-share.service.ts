import {Injectable, inject, signal} from '@angular/core';
import {MediaDTO, MediaDTOUtils} from '../../../../../common/entities/MediaDTO';
import {Config} from '../../../../../common/config/public/Config';
import {errorMessage} from '../../../../../common/entities/Error';
import {NotificationService} from '../../../model/notification.service';
import {MediaIcon} from '../MediaIcon';
import {jpegWithoutGps, toJpeg} from './strip-gps';

/**
 * Shares original photos through the share menu of the phone, without their location:
 * JPEG files lose their GPS data and XMP without re-encoding, the other formats are re-encoded to JPEG.
 * Videos are left out: their location can't be removed in the browser.
 */
@Injectable({
  providedIn: 'root'
})
export class MediaShareService {
  private notification = inject(NotificationService);

  /** What the download shows while it runs, e.g. '3/10 (12 MB)…'; null otherwise. */
  public readonly progress = signal<string | null>(null);
  /**
   * The files downloaded for a share menu that the browser did not open: it opens it only right after a tap,
   * so after a long download a second tap sends them, see {@link sendReady}.
   */
  public readonly ready = signal<File[] | null>(null);

  private static originalUrl(media: MediaDTO): string {
    return new MediaIcon(media).getOriginalMediaPath();
  }

  /**
   * A file without location. A format the browser can't read (e.g. HEIC on Android) comes from the biggest thumbnail.
   */
  private static async withoutLocation(media: MediaDTO, blob: Blob): Promise<File> {
    const name = media.name;
    if (/\.(jpe?g|jpe)$/i.test(name)) {
      const clean = jpegWithoutGps(await blob.arrayBuffer());
      if (clean) {
        return new File([clean], name, {type: 'image/jpeg'});
      }
    }
    let jpeg: Blob;
    try {
      jpeg = await toJpeg(blob);
    } catch {
      const icon = new MediaIcon(media);
      const size = MediaIcon.sortedThumbnailSizes[MediaIcon.sortedThumbnailSizes.length - 1];
      const r = await fetch(Config.Server.getApiUrl('/gallery/content/', icon.getRelativePath(), String(size)), {credentials: 'same-origin'});
      if (!r.ok) {
        throw new Error(`${name}: ${r.status}`);
      }
      jpeg = await toJpeg(await r.blob());
    }
    return new File([jpeg], name.replace(/\.[^.]*$/, '') + '.jpg', {type: 'image/jpeg'});
  }

  /**
   * Shares one photo as a JPEG made from the preview the lightbox shows (already loaded, readable everywhere, HEIC included,
   * light, and without any metadata).
   * @param url - the preview of the photo
   * @returns true once it was shared
   */
  public async sharePreview(media: MediaDTO, url: string): Promise<boolean> {
    this.ready.set(null);
    if (!MediaDTOUtils.isPhoto(media) || this.progress() !== null || !this.canShareFiles()) {
      return false;
    }
    let file: File;
    this.progress.set('…');
    try {
      const r = await fetch(url, {credentials: 'same-origin'});
      if (!r.ok) {
        throw new Error(`${media.name}: ${r.status}`);
      }
      file = new File([await toJpeg(await r.blob())], media.name.replace(/\.[^.]*$/, '') + '.jpg', {type: 'image/jpeg'});
    } catch (e) {
      this.notification.error($localize`Sharing failed: ${errorMessage(e)}:message:`);
      return false;
    } finally {
      this.progress.set(null);
    }
    return this.offer([file]);
  }

  /**
   * The share menu needs a secure page (https) and a browser that shares files. Without it, sharing says why instead of
   * downloading the photos: a share gesture must not save files on the device (the lightbox menu has Download for that).
   * @returns true if the share menu can open
   */
  private canShareFiles(): boolean {
    if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
      return true;
    }
    this.notification.warning(window.isSecureContext ?
      $localize`This browser can't share files. Download the photo instead.` :
      $localize`Sharing needs a secure connection: open the gallery with its https address.`);
    return false;
  }

  /** Photos only: videos can't be shared without their location. */
  public static photos(media: MediaDTO[]): MediaDTO[] {
    return media.filter(m => MediaDTOUtils.isPhoto(m));
  }

  /**
   * Downloads the photos without location and opens the share menu with them.
   * @returns true once they were shared; false if not (no photo, no share menu, an error, the menu was cancelled or needs a second tap)
   */
  public async share(media: MediaDTO[]): Promise<boolean> {
    this.ready.set(null);
    const photos = MediaShareService.photos(media);
    const videos = media.length - photos.length;
    if (videos > 0) {
      this.notification.warning($localize`${videos}:COUNT: video(s) not shared: their location can't be removed here. Use a sharing link for videos.`);
    }
    if (photos.length === 0 || this.progress() !== null || !this.canShareFiles()) {
      return false;
    }
    const files: File[] = [];
    let total = 0;
    try {
      for (const m of photos) {
        this.progress.set(photos.length === 1 ? '…' : `${files.length + 1}/${photos.length} (${Math.round(total / 1e6)} MB)…`);
        const r = await fetch(MediaShareService.originalUrl(m), {credentials: 'same-origin'});
        if (!r.ok) {
          throw new Error(`${m.name}: ${r.status}`);
        }
        const f = await MediaShareService.withoutLocation(m, await r.blob());
        total += f.size;
        files.push(f);
      }
    } catch (e) {
      this.notification.error($localize`Download failed: ${errorMessage(e)}:message:`);
      return false;
    } finally {
      this.progress.set(null);
    }
    return this.offer(files);
  }

  private offer(files: File[]): Promise<boolean> {
    if (!navigator.canShare({files})) {
      this.notification.warning($localize`This browser can't share these files.`);
      return Promise.resolve(false);
    }
    this.ready.set(files);
    return this.sendReady();
  }

  /**
   * Opens the share menu with the files of {@link ready}.
   */
  public async sendReady(): Promise<boolean> {
    const files = this.ready();
    if (!files) {
      return false;
    }
    try {
      await navigator.share({files});
      this.ready.set(null);
      return true;
    } catch (e) {
      if ((e as Error).name === 'NotAllowedError') {
        return false; // no recent tap anymore: the files wait for a second tap
      }
      this.ready.set(null);
      if ((e as Error).name !== 'AbortError') {
        this.notification.error($localize`Sharing failed: ${errorMessage(e)}:message:`);
      }
      return false;
    }
  }
}
