// The version shown in the header and filled into issue reports. Set at build time by vite.config.ts
// from package.json (bumped by release-please) and the commit built; the dev server shows "dev".
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_DEV__: boolean;

const REPO = 'https://github.com/Netami1/WarpSim';

export const APP_VERSION = __APP_VERSION__;
export const APP_COMMIT = __APP_COMMIT__;
/** What the header shows: "v1.0.0", or "dev" from the dev server. */
export const VERSION_LABEL = __APP_DEV__ ? 'dev' : `v${APP_VERSION}`;
/** What an issue report gets: the version and, for a dev build, the commit. */
export const VERSION_REPORT = __APP_DEV__ ? `dev ${APP_COMMIT} (after v${APP_VERSION})` : `v${APP_VERSION} (${APP_COMMIT})`;
/** This version's release notes, or the list of releases from the dev server. */
export const RELEASE_URL = __APP_DEV__ ? `${REPO}/releases` : `${REPO}/releases/tag/v${APP_VERSION}`;

/** A new-issue link for one of the issue forms, with the version field filled in. */
export function issueUrl(template: string): string {
  return `${REPO}/issues/new?template=${template}&version=${encodeURIComponent(VERSION_REPORT)}`;
}
