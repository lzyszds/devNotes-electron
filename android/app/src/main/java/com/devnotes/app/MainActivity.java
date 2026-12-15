package com.devnotes.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册自定义 Capacitor 插件
        registerPlugin(MobileProxyPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
