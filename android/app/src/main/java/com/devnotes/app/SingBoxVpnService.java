package com.devnotes.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.text.TextUtils;
import androidx.core.app.NotificationCompat;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;

import hev.htproxy.TProxyService;

/**
 * Android 原生 VPN 前台服务：
 * 1. 拉起 jniLibs/arm64-v8a/libsingbox.so（sing-box v1.14.2）提供本地 SOCKS5 + Clash API；
 * 2. 通过 VpnService.Builder 建立系统 TUN 并排除本应用包名防止流量回环；
 * 3. 通过 hev-socks5-tunnel.aar（TProxyService）把 TUN 流量转发至 sing-box 本地 SOCKS5 端口。
 */
public class SingBoxVpnService extends VpnService {
    public static final String ACTION_START = "com.devnotes.app.VPN_START";
    public static final String ACTION_STOP = "com.devnotes.app.VPN_STOP";
    public static final String EXTRA_CONFIG_JSON = "configJson";
    public static final String EXTRA_SOCKS_PORT = "socksPort";

    private static final String CHANNEL_ID = "devnotes_vpn_channel";
    private static final int NOTIFICATION_ID = 24810;
    private static final int MAX_LOG_LINES = 200;

    private static volatile boolean running = false;
    private static volatile long startedAt = 0L;
    private static volatile String lastError = "";
    private static final LinkedList<String> logBuffer = new LinkedList<>();

    private ParcelFileDescriptor tunInterface;
    private Process singBoxProcess;
    private Thread logReaderThread;

    public static boolean isRunning() {
        return running;
    }

    public static long getStartedAt() {
        return startedAt;
    }

    public static String getLastError() {
        return lastError == null ? "" : lastError;
    }

    /** 插件拉起服务前先清掉上一次失败的原因，这样「有错误」只可能来自这一次启动 */
    public static void resetLastError() {
        lastError = "";
    }

    /** 内核为什么退出全在它自己的日志里，取最后几行拼进错误信息，界面上不必再翻日志 */
    private static String tailLogs() {
        List<String> tail;
        synchronized (logBuffer) {
            int from = Math.max(0, logBuffer.size() - 3);
            tail = new ArrayList<>(logBuffer.subList(from, logBuffer.size()));
        }
        return tail.isEmpty() ? "" : "：" + TextUtils.join(" | ", tail);
    }

    public static List<String> getLogs() {
        synchronized (logBuffer) {
            return new ArrayList<>(logBuffer);
        }
    }

    public static void clearLogs() {
        synchronized (logBuffer) {
            logBuffer.clear();
        }
    }

    public static long[] getTrafficStats() {
        if (!running) return new long[] { 0L, 0L, 0L, 0L };
        try {
            long[] stats = TProxyService.TProxyGetStats();
            if (stats != null && stats.length >= 4) return stats;
        } catch (Throwable ignored) {
        }
        return new long[] { 0L, 0L, 0L, 0L };
    }

    private static void appendLog(String line) {
        if (line == null) return;
        String trimmed = line.trim();
        if (trimmed.isEmpty()) return;
        synchronized (logBuffer) {
            logBuffer.addLast(trimmed);
            while (logBuffer.size() > MAX_LOG_LINES) {
                logBuffer.removeFirst();
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopVpn();
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopVpn();
            return START_NOT_STICKY;
        }
        if (ACTION_START.equals(action)) {
            String configJson = intent.getStringExtra(EXTRA_CONFIG_JSON);
            int socksPort = intent.getIntExtra(EXTRA_SOCKS_PORT, 2080);
            startVpn(configJson, socksPort);
        }
        return START_STICKY;
    }

    private void startVpn(String configJson, int socksPort) {
        stopInternalOnly();
        lastError = "";

        if (configJson == null || configJson.trim().isEmpty()) {
            lastError = "代理配置为空";
            stopSelf();
            return;
        }

        try {
            startForegroundCompat();

            File workDir = new File(getFilesDir(), "singbox");
            if (!workDir.exists()) workDir.mkdirs();

            File configFile = new File(workDir, "config.json");
            writeTextFile(configFile, configJson);

            File tproxyFile = new File(workDir, "tproxy.yml");
            String tproxyYaml = "tunnel:\n"
                + "  mtu: 8500\n"
                + "  ipv4: 172.19.0.1\n"
                + "socks5:\n"
                + "  port: " + socksPort + "\n"
                + "  address: 127.0.0.1\n"
                + "  udp: 'udp'\n"
                + "misc:\n"
                + "  task-stack-size: 81920\n"
                + "  connect-timeout: 5000\n"
                + "  read-write-timeout: 60000\n"
                + "  log-level: warn\n";
            writeTextFile(tproxyFile, tproxyYaml);

            File binFile = new File(getApplicationInfo().nativeLibraryDir, "libsingbox.so");
            if (!binFile.exists()) {
                throw new IllegalStateException("安装包缺少 sing-box 核心（libsingbox.so），请使用包含代理内核的 APK");
            }

            appendLog("正在启动 sing-box 核心（端口 " + socksPort + "）...");
            ProcessBuilder pb = new ProcessBuilder(
                binFile.getAbsolutePath(),
                "run",
                "-c",
                configFile.getAbsolutePath(),
                "-D",
                workDir.getAbsolutePath()
            );
            pb.directory(workDir);
            pb.redirectErrorStream(true);
            singBoxProcess = pb.start();

            final Process proc = singBoxProcess;
            logReaderThread = new Thread(() -> {
                try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        appendLog(line);
                    }
                } catch (Throwable ignored) {
                }
            }, "singbox-log");
            logReaderThread.setDaemon(true);
            logReaderThread.start();

            /*
             * 等内核把本地 SOCKS5 端口监听起来再建隧道：固定睡 300ms 在慢机上可能还没起来，
             * 内核提前退出（配置写错就是这种）则立刻报错，并把它最后几行日志带进错误信息。
             */
            boolean listening = false;
            for (int i = 0; i < 30 && proc.isAlive(); i++) {
                try (Socket probe = new Socket()) {
                    probe.connect(new InetSocketAddress("127.0.0.1", socksPort), 100);
                    listening = true;
                    break;
                } catch (Throwable ignored) {
                    Thread.sleep(100);
                }
            }
            if (!proc.isAlive()) {
                // 等日志线程把内核退出前的最后几行读完
                logReaderThread.join(500);
                throw new IllegalStateException("sing-box 启动失败，退出码 " + proc.exitValue() + tailLogs());
            }
            if (!listening) {
                throw new IllegalStateException("sing-box 没有在 " + socksPort + " 端口监听");
            }

            Builder builder = new Builder();
            builder.setSession("devNotes Proxy");
            builder.setMtu(8500);
            builder.addAddress("172.19.0.1", 30);
            builder.addRoute("0.0.0.0", 0);
            builder.addDnsServer("1.1.1.1");
            builder.addDnsServer("8.8.8.8");
            try {
                // 排除本应用自身，避免 sing-box 出站流量回环进 TUN
                builder.addDisallowedApplication(getPackageName());
            } catch (Throwable ignored) {
            }

            tunInterface = builder.establish();
            if (tunInterface == null) {
                throw new IllegalStateException("系统拒绝建立 VPN 隧道，请重新授权 VPN 权限");
            }

            TProxyService.TProxyStartService(tproxyFile.getAbsolutePath(), tunInterface.getFd());
            running = true;
            startedAt = System.currentTimeMillis();
            appendLog("Android VPN 隧道已建立，全局代理运行中");
        } catch (Throwable e) {
            lastError = e.getMessage() != null ? e.getMessage() : e.toString();
            appendLog("启动失败: " + lastError);
            stopVpn();
        }
    }

    private void startForegroundCompat() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "devNotes 代理服务",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("维持 Android VPN 代理隧道运行");
            nm.createNotificationChannel(ch);
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("devNotes 代理运行中")
            .setContentText("已通过 sing-box 接管系统网络流量")
            .setSmallIcon(android.R.drawable.stat_sys_vp_phone_call)
            .setOngoing(true)
            .setContentIntent(contentIntent)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void writeTextFile(File file, String content) throws Exception {
        try (FileOutputStream fos = new FileOutputStream(file, false)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        }
    }

    private void stopInternalOnly() {
        running = false;
        startedAt = 0L;
        try {
            TProxyService.TProxyStopService();
        } catch (Throwable ignored) {
        }
        if (tunInterface != null) {
            try {
                tunInterface.close();
            } catch (Throwable ignored) {
            }
            tunInterface = null;
        }
        if (singBoxProcess != null) {
            try {
                singBoxProcess.destroy();
            } catch (Throwable ignored) {
            }
            singBoxProcess = null;
        }
        if (logReaderThread != null) {
            logReaderThread.interrupt();
            logReaderThread = null;
        }
    }

    private void stopVpn() {
        stopInternalOnly();
        appendLog("Android VPN 代理已停止");
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable ignored) {
        }
        stopSelf();
    }

    @Override
    public void onRevoke() {
        appendLog("系统已回收 VPN 权限，代理已自动停止");
        stopVpn();
        super.onRevoke();
    }

    @Override
    public void onDestroy() {
        stopInternalOnly();
        super.onDestroy();
    }
}
