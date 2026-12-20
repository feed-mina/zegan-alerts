package com.feedmina.krtkeyring;

// 앱 화면(web/live.html)과 ZeganMusicListener 를 잇는 다리.
//   status()               → { access: 알림 접근을 허용했나, on: 켜 두었나, running: 지금 읽는 중인가, last: 마지막 보내기 결과, title: 마지막으로 보낸 곡 }
//   setup({ api, pass, on }) 서버 주소(끝에 / 포함)·접속 암호·켜기/끄기를 이 폰 안(앱 전용 저장소)에 둔다
//   openAccessSettings()   안드로이드 「알림 접근」 설정 화면을 연다

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ZeganMusic")
public class ZeganMusicPlugin extends Plugin {

    private boolean hasAccess() {
        Context ctx = getContext();
        String list = Settings.Secure.getString(ctx.getContentResolver(), "enabled_notification_listeners");
        if (list == null) return false;
        String mine = new ComponentName(ctx, ZeganMusicListener.class).flattenToString();
        for (String part : list.split(":")) if (part.equals(mine)) return true;
        return false;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("access", hasAccess());
        r.put("on", getContext().getSharedPreferences(ZeganMusicListener.PREFS, Context.MODE_PRIVATE).getBoolean("on", false));
        r.put("running", ZeganMusicListener.live != null);
        r.put("last", ZeganMusicListener.lastResult);
        r.put("title", ZeganMusicListener.lastTitle);
        call.resolve(r);
    }

    @PluginMethod
    public void setup(PluginCall call) {
        String api = call.getString("api", "");
        if (api == null) api = "";
        api = api.trim();
        if (!api.isEmpty() && !api.startsWith("https://")) { call.reject("https 주소만 쓸 수 있어요"); return; }
        if (!api.isEmpty() && !api.endsWith("/")) api = api + "/";
        String pass = call.getString("pass", "");
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getContext().getSharedPreferences(ZeganMusicListener.PREFS, Context.MODE_PRIVATE).edit()
            .putString("api", api).putString("pass", pass == null ? "" : pass).putBoolean("on", on).apply();
        if (!on) ZeganMusicListener.lastTitle = "";
        ZeganMusicListener.poke();
        call.resolve();
    }

    @PluginMethod
    public void openAccessSettings(PluginCall call) {
        Intent i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); call.resolve(); }
        catch (RuntimeException e) { call.reject("설정 화면을 열지 못했어요"); }
    }
}
