package com.feedmina.krtkeyring;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ZeganMusicPlugin.class);   // 유튜브 뮤직 → 재간이 (app/java/ZeganMusicPlugin.java)
        super.onCreate(savedInstanceState);
    }
}
