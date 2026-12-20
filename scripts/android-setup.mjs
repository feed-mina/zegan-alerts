// `npx cap add android` 로 만든 android/ 폴더에 이 앱에 필요한 설정을 넣는다. 여러 번 돌려도 한 번만 들어간다.
//  - 화면이 꺼져도 살아 있게 하는 알림 작업(종류: 연결된 기기)과 그 권한
//  - 알림에 쓰는 작은 그림
//  - 유튜브 뮤직에서 지금 트는 곡을 읽어 재간이 서버로 보내는 부분(app/java/*.java)과 그 등록
import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const file = new URL('android/app/src/main/AndroidManifest.xml', root);
let xml;
try { xml = await readFile(file, 'utf8'); }
catch { console.error('android/ 폴더가 없습니다. 먼저 npx cap add android 를 실행해 주세요.'); process.exit(1); }

const PKG = 'io.capawesome.capacitorjs.plugins.foregroundservice';
const permissions = ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_CONNECTED_DEVICE', 'WAKE_LOCK']
  .filter((p) => !xml.includes(`android.permission.${p}"`))
  .map((p) => `    <uses-permission android:name="android.permission.${p}" />`);
const MUSIC = '.ZeganMusicListener';
const parts = [
  !xml.includes(`${PKG}.NotificationActionBroadcastReceiver`) && `        <receiver android:name="${PKG}.NotificationActionBroadcastReceiver" />`,
  !xml.includes(`${PKG}.AndroidForegroundService`) && `        <service android:name="${PKG}.AndroidForegroundService" android:foregroundServiceType="connectedDevice" />`,
  // 「알림 접근」을 허용하면 시스템이 이 부분을 붙여 준다. 그래야 유튜브 뮤직의 "지금 재생 중"을 읽을 수 있다.
  !xml.includes(`"${MUSIC}"`) && [
    `        <service android:name="${MUSIC}" android:label="재간이에게 노래 알려주기" android:exported="false"`,
    `            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">`,
    `            <intent-filter><action android:name="android.service.notification.NotificationListenerService" /></intent-filter>`,
    `        </service>`,
  ].join('\n'),
].filter(Boolean);
if (parts.length) xml = xml.replace('</application>', parts.join('\n') + '\n    </application>');
if (permissions.length) xml = xml.replace('</manifest>', permissions.join('\n') + '\n</manifest>');
await writeFile(file, xml);

// 유튜브 뮤직 → 재간이: 자바 파일 두 개를 넣고, 첫 화면(MainActivity)에 다리(ZeganMusicPlugin)를 등록한다.
const javaDir = new URL('android/app/src/main/java/com/feedmina/krtkeyring/', root);
await mkdir(javaDir, { recursive: true });
for (const f of ['ZeganMusicListener.java', 'ZeganMusicPlugin.java']) await copyFile(new URL('app/java/' + f, root), new URL(f, javaDir));
const mainFile = new URL('MainActivity.java', javaDir);
let main = '';
try { main = await readFile(mainFile, 'utf8'); } catch {}
if (!main.includes('ZeganMusicPlugin')) {
  if (main && !/extends\s+BridgeActivity\s*\{\s*\}/.test(main)) {
    console.error('MainActivity.java 를 누가 고쳐 두어서 자동으로 바꾸지 않았습니다. app/java/MainActivity.java 처럼 registerPlugin(ZeganMusicPlugin.class) 한 줄을 직접 넣어 주세요.');
    process.exit(1);
  }
  await copyFile(new URL('app/java/MainActivity.java', root), mainFile);
}

await mkdir(new URL('android/app/src/main/res/drawable/', root), { recursive: true });
await copyFile(new URL('app/res/ic_stat_keyring.xml', root), new URL('android/app/src/main/res/drawable/ic_stat_keyring.xml', root));
console.log(`android 설정 완료 · 권한 ${permissions.length}개, 부품 ${parts.length}개 추가 · 유튜브 뮤직 → 재간이 포함`);
