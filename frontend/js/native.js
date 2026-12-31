// The parts that differ inside the iPhone and Android app (see ../../mobile). On the website none of this runs.
const cap = window.Capacitor;
export const native = !!cap?.isNativePlatform?.();
/** Where the API lives. Empty on the website, which is served by the same server. */
export const SERVER = native ? window.APP_SERVER : '';

const plugin = (name) => (native ? cap.registerPlugin(name) : null);
const App = plugin('App'),
  Browser = plugin('Browser'),
  Preferences = plugin('Preferences');
const read = async (key) => (await Preferences.get({ key })).value;
const write = (key, value) => (value ? Preferences.set({ key, value }) : Preferences.remove({ key }));

/* An app cannot use the website's cookie, so it keeps the session token in the app's own storage. */
export const loadToken = () => (native ? read('token') : null);
export const saveToken = (t) => (native ? write('token', t) : null);

/* Google refuses to sign people in inside an app's web view. It happens in the phone's browser instead,
   which hands back a one-time code. The code works only together with this key, so another app that
   catches the link gains nothing. */
export async function googleInBrowser() {
  const key = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await write('loginKey', key);
  await Browser.open({ url: `${SERVER}/api/auth/google?app=${key}` });
}
/** done({ code, key }) after a sign-in, done({ login: 'failed' | 'cancelled' | 'closed' }) otherwise. */
export function onGoogleReturn(done) {
  App?.addListener('appUrlOpen', async ({ url }) => {
    const q = new URL(url).searchParams;
    if (!q.get('code') && !q.get('login')) return;
    Browser.close().catch(() => {}); // Android closes it by itself
    const key = await read('loginKey');
    await write('loginKey', null);
    done({ code: q.get('code'), login: q.get('login'), key });
  });
}
/** Android's back button. back() returns false when there is nowhere left to go. */
export function onBack(back) {
  App?.addListener('backButton', () => back() || App.exitApp());
}
