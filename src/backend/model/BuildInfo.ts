import * as fs from 'node:fs';
import * as path from 'node:path';
import * as child_process from 'node:child_process';
import {Config} from '../../common/config/private/Config';
import {ProjectPath} from '../ProjectPath';
import {BuildInfoDTO} from '../../common/entities/ReleaseNotesDTO';

export class BuildInfo {
  public static readonly ReleaseNotesFile = 'RELEASE_NOTES.md';
  // undefined: not looked up yet
  private static gitCommit: string | null | undefined;
  private static gitBranch: string | null | undefined;

  /**
   * Only for admins (see BuildInfoDTO).
   */
  public static get(): BuildInfoDTO {
    return {
      appVersion: Config.Environment.appVersion ?? null,
      buildTime: Config.Environment.buildTime ?? null,
      buildCommitHash: Config.Environment.buildCommitHash || BuildInfo.getGitCommit(),
      buildBranch: Config.Environment.buildBranch || BuildInfo.getGitBranch(),
      upTime: Config.Environment.upTime ?? null,
      isDocker: !!Config.Environment.isDocker,
      nodeVersion: process.version,
      platform: process.platform + '/' + process.arch,
    };
  }

  /**
   * The release package has the commit in its package.json (see gulpfile.ts);
   * a git checkout (development, installs from source) asks git, once.
   */
  private static getGitCommit(): string | null {
    if (BuildInfo.gitCommit === undefined) {
      BuildInfo.gitCommit = BuildInfo.git('rev-parse', 'HEAD');
    }
    return BuildInfo.gitCommit;
  }

  /**
   * Like {@link getGitCommit}, for the branch; none on a detached checkout.
   */
  private static getGitBranch(): string | null {
    if (BuildInfo.gitBranch === undefined) {
      const branch = BuildInfo.git('rev-parse', '--abbrev-ref', 'HEAD');
      BuildInfo.gitBranch = branch === 'HEAD' ? null : branch;
    }
    return BuildInfo.gitBranch;
  }

  private static git(...args: string[]): string | null {
    // only the app's own checkout, not a repository that happens to contain the app folder
    if (!fs.existsSync(path.join(ProjectPath.Root, '.git'))) {
      return null;
    }
    try {
      return child_process.execFileSync('git', args,
        {cwd: ProjectPath.Root, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000})
        .toString().trim() || null;
    } catch {
      // no git installed
      return null;
    }
  }

  /**
   * The release notes of the running version, null if there are none.
   * Read on every call: only admins ask for it, about once per page load.
   */
  public static async loadReleaseNotes(): Promise<string | null> {
    try {
      const notes = await fs.promises.readFile(path.join(ProjectPath.Root, BuildInfo.ReleaseNotesFile), 'utf-8');
      return notes.trim() ? notes : null;
    } catch {
      return null;
    }
  }
}
