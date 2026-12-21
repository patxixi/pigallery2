/**
 * This build is a fork of PiGallery2, not the official release: the About page says so to everyone,
 * and the build info that an admin copies for a bug report too.
 */
export const ForkInfo = {
  name: 'patxixi/pigallery2',
  url: 'https://github.com/patxixi/pigallery2',
  // the README of the fork lists its changes compared to the official version
  changesUrl: 'https://github.com/patxixi/pigallery2/blob/vps-redesign/README.md#changes-compared-to-upstream-master',
  commitUrl: (hash: string): string => 'https://github.com/patxixi/pigallery2/commit/' + hash,
} as const;
