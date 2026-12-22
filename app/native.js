// 안드로이드 앱(Capacitor) 안에서만 쓰는 부분. 크롬에서는 이 파일이 실리지 않는다.
// 폰 화면(web/live.html)이 window.KeyringNative 가 있으면 크롬 블루투스 대신 이것을 쓴다.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { ForegroundService } from '@capawesome-team/capacitor-android-foreground-service';
import { LocalNotifications } from '@capacitor/local-notifications';

const ZeganMusic = registerPlugin('ZeganMusic');   // 유튜브 뮤직 → 재간이 (app/java/ZeganMusicPlugin.java)
const CONNECTED_DEVICE = 16;   // 안드로이드의 「연결된 기기」 작업 종류 번호(FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)

if (Capacitor.isNativePlatform()) {
  let deviceId = null, onDrop = () => {};
  const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const attach = () => BleClient.connect(deviceId, () => onDrop());

  // 화면이 꺼져도 앱이 살아 있도록 위쪽 알림을 띄운다. 알림을 거절해도 연결은 된다.
  async function keepAlive() {
    try {
      await ForegroundService.requestPermissions();
      await ForegroundService.startForegroundService({ id: 1, title: '도착 키링', body: '키링에 도착 정보를 보내는 중', smallIcon: 'ic_stat_keyring', serviceType: CONNECTED_DEVICE, silent: true });
    } catch {}
  }

  globalThis.KeyringNative = {
    // 주변 기기 창을 띄워 키링을 고르고 붙는다.
    async connect(service, dropped) {
      onDrop = dropped;
      await BleClient.initialize();
      const device = await BleClient.requestDevice({ namePrefix: 'KRT', optionalServices: [service] });
      deviceId = device.deviceId;
      await attach();
      await keepAlive();
    },
    reconnect: () => attach(),
    write: (service, characteristic, bytes) => BleClient.write(deviceId, service, characteristic, view(bytes)),
    async disconnect() {
      const id = deviceId; deviceId = null;
      try { await ForegroundService.stopForegroundService(); } catch {}
      if (id) await BleClient.disconnect(id);
    },
    // 경로 판의 「내릴 때 알려 주기」: 정한 시각에 폰 알림 한 번. 앱을 꺼도 온다.
    // 처음 한 번은 알림 허용, 안드로이드 12부터는 「알람 및 리마인더」 허용 화면이 뜰 수 있다(거절하면 몇 분 늦게 올 수 있다).
    alarm: {
      async schedule(id, at, title, body) {
        const p = await LocalNotifications.requestPermissions();
        if (p.display !== 'granted') throw new Error('denied');
        const r = await LocalNotifications.schedule({ notifications: [{ id, title, body, smallIcon: 'ic_stat_keyring', schedule: { at: new Date(at), allowWhileIdle: true } }] });
        return { inexact: !!(r && r.warning) };
      },
      cancel: (id) => LocalNotifications.cancel({ notifications: [{ id }] }),
    },
    // 유튜브 뮤직에서 지금 트는 곡을 재간이 서버로 보내기 (안드로이드 「알림 접근」 허용이 필요하다)
    music: {
      status: () => ZeganMusic.status(),
      setup: (api, pass, on) => ZeganMusic.setup({ api, pass, on }),
      openAccessSettings: () => ZeganMusic.openAccessSettings(),
    },
  };
}
