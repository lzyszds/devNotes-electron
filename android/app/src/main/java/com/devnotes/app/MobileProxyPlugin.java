package com.devnotes.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.VpnService;
import android.os.Build;
import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.List;

/**
 * Capacitor 原生桥接插件：把 Android VpnService + sing-box + 原生 TCP 测速暴露给前端代理工作台。
 */
@CapacitorPlugin(name = "MobileProxy")
public class MobileProxyPlugin extends Plugin {
    /** 等服务真正跑起来（或报错）再回前端；正常一两百毫秒，超时只是兜底 */
    private static final long START_SETTLE_TIMEOUT_MS = 12_000L;
    private static final long STOP_SETTLE_TIMEOUT_MS = 5_000L;

    /*
     * 授权弹窗期间 Activity 可能被重建、插件实例跟着换新：这两个字段必须是静态的，
     * 否则授权回来时配置已经丢了，服务只会拿到一份空配置然后立刻退出。
     */
    private static volatile String pendingConfigJson;
    private static volatile int pendingSocksPort = 2080;

    @PluginMethod
    public void start(PluginCall call) {
        String configJson = call.getString("configJson", "");
        Integer socksPortObj = call.getInt("socksPort", 2080);
        int socksPort = socksPortObj != null ? socksPortObj : 2080;

        if (configJson == null || configJson.trim().isEmpty()) {
            call.reject("缺少 sing-box 配置内容");
            return;
        }

        Context ctx = getContext();
        Intent prepareIntent = VpnService.prepare(ctx);
        if (prepareIntent != null) {
            pendingConfigJson = configJson;
            pendingSocksPort = socksPort;
            startActivityForResult(call, prepareIntent, "handleVpnPermissionResult");
            return;
        }

        launchAndAwaitStart(call, configJson, socksPort);
    }

    @ActivityCallback
    private void handleVpnPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.reject("用户取消了 VPN 授权");
            return;
        }
        launchAndAwaitStart(call, pendingConfigJson, pendingSocksPort);
    }

    /**
     * startForegroundService 只是把启动请求排进主线程队列，立刻读状态必然拿到「还没开」，
     * 前端会以为没开起来。所以起一个后台线程等服务真正跑起来（或报错）再回结果。
     */
    private void launchAndAwaitStart(PluginCall call, String configJson, int socksPort) {
        SingBoxVpnService.resetLastError();
        try {
            launchVpnService(getContext(), configJson, socksPort);
        } catch (Throwable err) {
            call.reject("无法启动 VPN 服务：" + (err.getMessage() != null ? err.getMessage() : err.toString()));
            return;
        }
        new Thread(() -> {
            long deadline = System.currentTimeMillis() + START_SETTLE_TIMEOUT_MS;
            while (System.currentTimeMillis() < deadline) {
                if (SingBoxVpnService.isRunning() || !SingBoxVpnService.getLastError().isEmpty()) break;
                try {
                    Thread.sleep(100);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
            resolveWithStatus(call);
        }, "vpn-start-wait").start();
    }

    private void launchVpnService(Context ctx, String configJson, int socksPort) {
        Intent serviceIntent = new Intent(ctx, SingBoxVpnService.class);
        serviceIntent.setAction(SingBoxVpnService.ACTION_START);
        serviceIntent.putExtra(SingBoxVpnService.EXTRA_CONFIG_JSON, configJson);
        serviceIntent.putExtra(SingBoxVpnService.EXTRA_SOCKS_PORT, socksPort);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(serviceIntent);
        } else {
            ctx.startService(serviceIntent);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context ctx = getContext();
        Intent serviceIntent = new Intent(ctx, SingBoxVpnService.class);
        serviceIntent.setAction(SingBoxVpnService.ACTION_STOP);
        try {
            ctx.startService(serviceIntent);
        } catch (Throwable err) {
            call.reject("无法停止 VPN 服务：" + (err.getMessage() != null ? err.getMessage() : err.toString()));
            return;
        }
        // 停止请求同样排在主线程队列里：等 running 真的落下去再回，否则界面会先闪一下「还在运行」
        new Thread(() -> {
            long deadline = System.currentTimeMillis() + STOP_SETTLE_TIMEOUT_MS;
            while (SingBoxVpnService.isRunning() && System.currentTimeMillis() < deadline) {
                try {
                    Thread.sleep(100);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
            resolveWithStatus(call);
        }, "vpn-stop-wait").start();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        resolveWithStatus(call);
    }

    @PluginMethod
    public void getLogs(PluginCall call) {
        List<String> logs = SingBoxVpnService.getLogs();
        JSArray arr = new JSArray();
        for (String line : logs) {
            arr.put(line);
        }
        JSObject ret = new JSObject();
        ret.put("logs", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearLogs(PluginCall call) {
        SingBoxVpnService.clearLogs();
        call.resolve();
    }

    /** 原生 Socket TCP 握手测速，节点未启动 VPN 时也能直接测延迟 */
    @PluginMethod
    public void testTcpLatency(PluginCall call) {
        String host = call.getString("host", "");
        Integer portObj = call.getInt("port", 0);
        Integer timeoutObj = call.getInt("timeoutMs", 3500);
        int port = portObj != null ? portObj : 0;
        int timeoutMs = timeoutObj != null ? timeoutObj : 3500;

        if (host == null || host.trim().isEmpty() || port <= 0) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("ms", -1);
            ret.put("error", "无效节点地址");
            call.resolve(ret);
            return;
        }

        new Thread(() -> {
            long start = System.currentTimeMillis();
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(host.trim(), port), timeoutMs);
                long elapsed = Math.max(1L, System.currentTimeMillis() - start);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("ms", elapsed);
                call.resolve(ret);
            } catch (Throwable err) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("ms", -1);
                ret.put("error", err.getMessage() != null ? err.getMessage() : "连接超时");
                call.resolve(ret);
            }
        }, "tcp-ping").start();
    }

    private void resolveWithStatus(PluginCall call) {
        File bin = new File(getContext().getApplicationInfo().nativeLibraryDir, "libsingbox.so");
        long[] stats = SingBoxVpnService.getTrafficStats();
        JSObject ret = new JSObject();
        ret.put("running", SingBoxVpnService.isRunning());
        ret.put("coreReady", bin.exists());
        ret.put("startedAt", SingBoxVpnService.getStartedAt());
        ret.put("error", SingBoxVpnService.getLastError());
        ret.put("txBytes", stats.length >= 2 ? stats[1] : 0L);
        ret.put("rxBytes", stats.length >= 4 ? stats[3] : 0L);
        call.resolve(ret);
    }
}
