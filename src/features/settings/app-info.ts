import appJson from '../../../app.json';

/** The app version as built (app.json expo.version). */
export const APP_VERSION: string = appJson.expo.version;

/** The oldest Hermes Agent this app is made for: the vendored shared client's tag (docs/architecture.md). */
export const MIN_SERVER_VERSION = '0.23.6';
