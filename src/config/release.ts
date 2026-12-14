import Constants from 'expo-constants';

const extra = Constants.expoConfig?.extra;
export const playRelease = extra?.playRelease === true;
export const pushEnabled = extra?.pushEnabled === true;
export const PRIVACY_POLICY_URL = 'https://phni3j9a.github.io/hermate/privacy-policy.html';
