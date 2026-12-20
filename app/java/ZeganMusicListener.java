package com.feedmina.krtkeyring;

// 유튜브 뮤직에서 지금 트는 곡을 읽어 Zegan 서버(POST /api/pet/now)로 보낸다. 재간이는 서버에서 가사를 받아 간다.
// 안드로이드의 「알림 접근」을 허용해야 미디어 앱의 "지금 재생 중" 정보(곡 이름·가수·길이·위치)를 읽을 수 있다.
// 허용해 두면 앱 화면을 닫아도 시스템이 이 부분을 깨워 둔다(제조사의 배터리 정책에 따라 멈출 수 있다).
// 지키는 것: 곡 이름은 로그·파일에 남기지 않는다. 화면에 보여 줄 마지막 곡 이름만 메모리에 둔다.
// 서버 주소·암호·켜짐 여부는 앱 화면(web/live.html)이 ZeganMusicPlugin 으로 넣어 준다.

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;
import android.util.Log;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class ZeganMusicListener extends NotificationListenerService {
    static final String PREFS = "zegan_music";
    static final String TAG = "ZeganMusic";
    // 읽을 음악 앱. 다른 앱을 더하려면 패키지 이름을 여기에 넣는다.
    static final String[] PLAYERS = { "com.google.android.apps.youtube.music" };
    static final long HEARTBEAT_MS = 120_000;   // 재생 중이면 2분마다 위치를 다시 알린다(서버는 10분 소식이 없으면 노래 없음으로 본다)
    static final long SEEK_MS = 3_000;          // 예상 위치와 3초 넘게 다르면 넘겨 들은 것으로 보고 다시 알린다

    // 앱 화면이 읽어 가는 상태
    static volatile ZeganMusicListener live = null;
    static volatile String lastResult = "";     // "ok" · "401" · "network" · "no_server" 같은 짧은 말
    static volatile String lastTitle = "";      // 마지막으로 보낸 곡 이름(메모리에만)

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService net = Executors.newSingleThreadExecutor();   // 한 번에 하나씩 차례로 보낸다
    private MediaSessionManager sessions;
    private ComponentName me;
    private MediaController player;

    // 마지막으로 보낸 것
    private String sentKey = "";
    private boolean sentPlaying = false;
    private long sentPos = 0, sentAt = 0;

    private final MediaSessionManager.OnActiveSessionsChangedListener onSessions = this::pick;
    private final MediaController.Callback onPlayer = new MediaController.Callback() {
        @Override public void onMetadataChanged(MediaMetadata m) { soon(); }
        @Override public void onPlaybackStateChanged(PlaybackState s) { soon(); }
        @Override public void onSessionDestroyed() { drop(); soon(); }
    };
    private final Runnable reportNow = this::report;
    private final Runnable heartbeat = new Runnable() {
        @Override public void run() { report(); main.postDelayed(this, 30_000); }
    };

    @Override public void onListenerConnected() {
        live = this;
        sessions = getSystemService(MediaSessionManager.class);
        me = new ComponentName(this, ZeganMusicListener.class);
        try {
            sessions.addOnActiveSessionsChangedListener(onSessions, me, main);
            pick(sessions.getActiveSessions(me));
        } catch (SecurityException e) { lastResult = "no_access"; }
        main.postDelayed(heartbeat, 30_000);
    }

    @Override public void onListenerDisconnected() {
        if (live == this) live = null;
        main.removeCallbacks(heartbeat);
        main.removeCallbacks(reportNow);
        try { if (sessions != null) sessions.removeOnActiveSessionsChangedListener(onSessions); } catch (RuntimeException ignored) { }
        drop();
    }

    // 앱 화면에서 설정을 바꾸면 부른다. 보낸 기록을 흐려 두어 지금 곡(꺼졌으면 "노래 없음")을 바로 다시 보내게 한다.
    static void poke() {
        ZeganMusicListener l = live;
        if (l != null) l.main.post(() -> { if (!l.sentKey.isEmpty()) l.sentKey = "?"; l.report(); });
    }

    // 지금 돌아가는 미디어 중 유튜브 뮤직을 고른다.
    private void pick(List<MediaController> list) {
        MediaController found = null;
        if (list != null) for (MediaController c : list) {
            for (String p : PLAYERS) if (p.equals(c.getPackageName())) { found = c; break; }
            if (found != null) break;
        }
        if (player != null && found != null && player.getSessionToken().equals(found.getSessionToken())) return;
        drop();
        if (found != null) { player = found; player.registerCallback(onPlayer, main); }
        soon();
    }

    private void drop() {
        if (player != null) { try { player.unregisterCallback(onPlayer); } catch (RuntimeException ignored) { } }
        player = null;
    }

    // 곡이 바뀔 때는 알림이 몇 개씩 몰려 온다. 0.4초 기다렸다가 한 번만 본다.
    private void soon() { main.removeCallbacks(reportNow); main.postDelayed(reportNow, 400); }

    private SharedPreferences prefs() { return getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    // 지금 상태를 보고, 서버에 알릴 일이 있으면 보낸다.
    private void report() {
        SharedPreferences p = prefs();
        boolean on = p.getBoolean("on", false);
        String title = "", artist = "", album = "";
        long durMs = 0, pos = 0;
        boolean playing = false;
        if (on && player != null) {
            MediaMetadata m = player.getMetadata();
            PlaybackState s = player.getPlaybackState();
            if (m != null) {
                title = first(m, MediaMetadata.METADATA_KEY_TITLE, MediaMetadata.METADATA_KEY_DISPLAY_TITLE);
                artist = first(m, MediaMetadata.METADATA_KEY_ARTIST, MediaMetadata.METADATA_KEY_ALBUM_ARTIST, MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE);
                album = first(m, MediaMetadata.METADATA_KEY_ALBUM);
                durMs = Math.max(0, m.getLong(MediaMetadata.METADATA_KEY_DURATION));
            }
            if (s != null) {
                playing = s.getState() == PlaybackState.STATE_PLAYING;
                pos = Math.max(0, s.getPosition());
                long upd = s.getLastPositionUpdateTime();
                if (playing && upd > 0) pos += (long) ((SystemClock.elapsedRealtime() - upd) * s.getPlaybackSpeed());
                if (durMs > 0) pos = Math.min(pos, durMs);
            }
        }
        String key = title.isEmpty() ? "" : title + "\n" + artist;
        long now = SystemClock.elapsedRealtime();

        boolean send;
        if (!key.equals(sentKey)) send = true;                                   // 곡이 바뀜(또는 노래가 끝남)
        else if (key.isEmpty()) send = false;                                    // 계속 노래 없음
        else if (playing != sentPlaying) send = true;                            // 멈춤 / 다시 재생
        else {
            long expect = sentPos + (sentPlaying ? now - sentAt : 0);
            send = Math.abs(pos - expect) > SEEK_MS                              // 넘겨 들음
                || (playing && now - sentAt > HEARTBEAT_MS);                     // 오래 조용함
        }
        if (!send) return;

        String api = p.getString("api", ""), pass = p.getString("pass", "");
        sentKey = key; sentPlaying = playing; sentPos = pos; sentAt = now;
        if (api.isEmpty()) { lastResult = "no_server"; return; }

        final String t = title, a = artist, al = album, pw = pass, url = api + "api/pet/now";
        final long d = durMs, ps = pos; final boolean pl = playing;
        net.execute(() -> post(url, pw, t, a, al, d, ps, pl));
    }

    private static String first(MediaMetadata m, String... keys) {
        for (String k : keys) {
            CharSequence v = m.getText(k);
            if (v != null && v.toString().trim().length() > 0) return v.toString().trim();
        }
        return "";
    }

    // 서버에 보내기. 곡 이름이 빈칸이면 서버는 "노래 없음"으로 본다.
    private static void post(String url, String pass, String title, String artist, String album, long durMs, long posMs, boolean playing) {
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject();
            body.put("title", title);
            body.put("artist", artist);
            body.put("album", album);
            body.put("durationSec", Math.round(durMs / 1000.0));
            body.put("posMs", posMs);
            body.put("playing", playing);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);

            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(10_000);
            c.setReadTimeout(25_000);          // 새 곡이면 서버가 가사를 찾느라 조금 걸린다
            c.setDoOutput(true);
            c.setRequestProperty("content-type", "application/json");
            if (!pass.isEmpty()) c.setRequestProperty("x-live-pass", pass);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            int code = c.getResponseCode();
            lastResult = code == 200 ? "ok" : String.valueOf(code);
            if (code == 200) lastTitle = title;
            Log.i(TAG, "sent " + code);       // 곡 이름은 찍지 않는다
        } catch (Exception e) {
            lastResult = "network";
            Log.i(TAG, "send failed " + e.getClass().getSimpleName());
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
