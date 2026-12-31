// Turns the website into an iPhone and Android app with Capacitor. The screens come from ../frontend.
//   npm run setup   once: makes the android/ and ios/ projects
//   npm run sync    after every change to the frontend or app.json's "server"
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const read = (p) => readFileSync(p, 'utf8'),
  stop = (m) => {
    console.error(m);
    process.exit(1);
  },
  cap = (...a) => execFileSync(process.execPath, ['node_modules/@capacitor/cli/bin/capacitor', ...a], { stdio: 'inherit' });
/* Changes a generated file, and says so if Capacitor's template no longer looks as expected. */
const edit = (path, ...pairs) => {
  let t = read(path);
  for (const [a, b] of pairs) {
    if (t.split(a).length !== 2) stop(`Could not adjust ${path}: expected to find this once:\n${a}`);
    t = t.replace(a, () => b);
  }
  writeFileSync(path, t);
};

const { id, name, server } = JSON.parse(read('app.json'));
if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(id) || /yourname|example/.test(id))
  stop('Set "id" in app.json to your own, such as com.manju.garage. Lowercase letters, digits and dots. It can never change after the app is in a store.');
if (!/^[\w .-]{1,30}$/.test(name)) stop('Set "name" in app.json: up to 30 letters, digits and spaces.');
if (!/^https:\/\/[\w.-]+$/.test(server) || /your-app/.test(server))
  stop('Set "server" in app.json to the address your app is online at, such as https://my-garage.onrender.com, with no slash at the end.');

/* ---------- the web part ---------- */
rmSync('www', { recursive: true, force: true });
cpSync('../frontend', 'www', { recursive: true });
for (const f of ['sw.js', 'manifest.webmanifest']) rmSync('www/' + f); // for browsers only
cpSync('node_modules/@capacitor/core/dist/capacitor.js', 'www/capacitor.js');
writeFileSync('www/app-config.js', `window.APP_SERVER = ${JSON.stringify(server)};\n`);
edit(
  'www/index.html',
  ['<link rel="manifest" href="manifest.webmanifest">\n', ''],
  ['<script type="module"', '<script src="capacitor.js"></script><script src="app-config.js"></script>\n<script type="module"'],
);
writeFileSync(
  'capacitor.config.json',
  JSON.stringify({ appId: id, appName: name, webDir: 'www', backgroundColor: '#101417', plugins: { SystemBars: { style: 'DARK' } } }, null, 2) + '\n',
);

/* ---------- the phone projects ---------- */
const add = (p) => process.argv.includes('--setup') && !existsSync(p);
if (add('android')) {
  cap('add', 'android');
  const app = 'android/app/src/main/',
    res = app + 'res/';
  edit(
    app + 'AndroidManifest.xml',
    // The sign-in token must not end up in a cloud backup.
    ['android:allowBackup="true"', 'android:allowBackup="false"'],
    // Google sign-in comes back through this link.
    [
      '            </intent-filter>\n',
      `            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="${id}" />
            </intent-filter>
`,
    ],
  );
  // Our icon and opening screen in place of Capacitor's.
  cpSync('assets/ic_garage.xml', res + 'drawable/ic_garage.xml');
  for (const d of readdirSync(res).filter((d) => d.startsWith('drawable'))) rmSync(`${res}${d}/splash.png`, { force: true });
  cpSync('assets/splash.xml', res + 'drawable/splash.xml');
  for (const d of readdirSync(res).filter((d) => /^mipmap-\w*dpi$/.test(d)))
    for (const f of ['ic_launcher', 'ic_launcher_round']) cpSync('../frontend/icon-192.png', `${res}${d}/${f}.png`);
  for (const f of ['ic_launcher', 'ic_launcher_round'])
    edit(`${res}mipmap-anydpi-v26/${f}.xml`, ['@mipmap/ic_launcher_foreground', '@drawable/ic_garage']);
  const colour = res + 'values/ic_launcher_background.xml';
  writeFileSync(colour, read(colour).replace(/#[0-9a-f]{6}/i, '#101417'));
}
if (add('ios')) {
  cap('add', 'ios');
  edit('ios/App/App/Info.plist', [
    '\t<key>LSRequiresIPhoneOS</key>',
    `	<key>CFBundleURLTypes</key>
	<array>
		<dict>
			<key>CFBundleURLName</key>
			<string>${id}</string>
			<key>CFBundleURLSchemes</key>
			<array>
				<string>${id}</string>
			</array>
		</dict>
	</array>
	<key>NSCameraUsageDescription</key>
	<string>Take a photo of a fuel bill, workshop bill or odometer to fill in an entry.</string>
	<key>NSPhotoLibraryUsageDescription</key>
	<string>Choose a photo of a fuel bill, workshop bill or odometer to fill in an entry.</string>
	<key>LSRequiresIPhoneOS</key>`,
  ]);
  const img = 'ios/App/App/Assets.xcassets/';
  cpSync('assets/icon-1024.png', img + 'AppIcon.appiconset/AppIcon-512@2x.png');
  for (const f of readdirSync(img + 'Splash.imageset').filter((f) => f.endsWith('.png'))) cpSync('assets/splash-2732.png', img + 'Splash.imageset/' + f);
}
if (!existsSync('android') && !existsSync('ios')) stop('Run "npm run setup" first.');
cap('sync');
console.log(`\n${name} (${id}) talks to ${server}. Set APP_ID=${id} on that server.`);
