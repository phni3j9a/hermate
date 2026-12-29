import appJson from '../../../app.json';

/** The app version as built (app.json expo.version). */
export const APP_VERSION: string = appJson.expo.version;

/** Stable release targeted by the shared client. Used for guidance, not access control. */
export const MIN_SERVER_VERSION = '1.1.2';
