package com.glowclock.webui;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * GitHub Releases self-update for the WebView build.
 *
 * Reads the "ui" block of update.json (the "app" block belongs to the old native
 * build and is ignored here), compares versions, downloads the APK with the same
 * mirrors the firmware updater uses, checks its MD5 and hands it to the system
 * installer through {@link ApkProvider}.
 */
class UpdateClient {

    private static final String REPO = "https://github.com/systemerror258/glowclock";
    private static final String MANIFEST_URL = REPO + "/releases/latest/download/update.json";
    private static final String ASSET_BASE = REPO + "/releases/latest/download/";
    private static final String[] MIRRORS = {
            "https://gh-proxy.com/",
            "https://ghproxy.net/",
            "https://ghfast.top/"
    };
    private static final String USER_AGENT =
            "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) "
                    + "Chrome/120.0 Mobile Safari/537.36 GlowClockUI/1.8.0";

    interface Listener {
        void onChecked(JSONObject result);

        void onProgress(int percent);

        void onInstalling();

        void onError(String message);
    }

    private final Activity activity;
    private final Listener listener;
    private volatile boolean checking = false;
    private volatile boolean downloading = false;

    UpdateClient(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
    }

    String currentVersion() {
        try {
            return activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName;
        } catch (Exception error) {
            return "0";
        }
    }

    /** @return false when a check is already running */
    boolean check() {
        if (checking) return false;
        checking = true;
        final String current = currentVersion();
        new Thread(() -> {
            try {
                JSONObject manifest = new JSONObject(fetchText(MANIFEST_URL));
                JSONObject ui = manifest.optJSONObject("ui");
                JSONObject firmware = manifest.optJSONObject("firmware");
                JSONObject result = new JSONObject();
                result.put("current", current);
                if (ui == null) {
                    result.put("available", false);
                    result.put("message", "发布清单里还没有这个界面版的条目，暂时只能手动安装。");
                } else {
                    String version = ui.optString("version", "");
                    String file = ui.optString("file", "");
                    boolean newer = !version.isEmpty() && compare(version, current) > 0;
                    result.put("available", newer && !file.isEmpty());
                    result.put("version", version);
                    result.put("url", file.isEmpty() ? "" : ASSET_BASE + file);
                    result.put("md5", ui.optString("md5", ""));
                    result.put("size", ui.optLong("size", 0));
                    if (!newer) result.put("message", "已经是最新版本。");
                }
                if (firmware != null) {
                    String file = firmware.optString("file", "");
                    result.put("firmwareVersion", firmware.optString("version", ""));
                    result.put("firmwareFile", file);
                    result.put("firmwareUrl", file.isEmpty() ? "" : ASSET_BASE + file);
                }
                final JSONObject payload = result;
                activity.runOnUiThread(() -> listener.onChecked(payload));
            } catch (Exception error) {
                String message = "检查更新失败：" + describe(error);
                activity.runOnUiThread(() -> listener.onError(message));
            } finally {
                checking = false;
            }
        }, "glow-update-check").start();
        return true;
    }

    /** @return false when a download is already running */
    boolean download(final String url, final String md5, final String fileName) {
        if (downloading) return false;
        downloading = true;
        new Thread(() -> {
            try {
                File dir = ApkProvider.updateDir(activity);
                File out = new File(dir, fileName == null || fileName.isEmpty() ? "GlowClock-UI.apk" : fileName);
                Exception last = null;

                for (String candidate : mirrors(url)) {
                    try {
                        if (out.exists() && !out.delete()) throw new IOException("无法覆盖旧文件");
                        transfer(candidate, out);
                        if (!md5.isEmpty() && !md5.equalsIgnoreCase(md5Of(out))) {
                            throw new IOException("校验失败，文件可能不完整");
                        }
                        last = null;
                        break;
                    } catch (Exception error) {
                        last = error;
                    }
                }
                if (last != null) throw last;

                activity.runOnUiThread(() -> install(out));
            } catch (Exception error) {
                String message = "下载失败：" + describe(error);
                activity.runOnUiThread(() -> listener.onError(message));
            } finally {
                downloading = false;
            }
        }, "glow-update-download").start();
        return true;
    }

    private void install(File file) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(settings);
            } catch (Exception ignored) {
                // the message below still explains what to do
            }
            listener.onError("请先允许安装来自此来源的应用，然后再点一次“下载并安装”。");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(ApkProvider.uriFor(file.getName()), "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            listener.onInstalling();
        } catch (Exception error) {
            listener.onError("无法调起安装器：" + describe(error));
        }
    }

    /* ------------------------------------------------------------------ */

    private void transfer(String url, File out) throws Exception {
        HttpURLConnection connection = open(url);
        int total = connection.getContentLength();
        InputStream input = new BufferedInputStream(connection.getInputStream());
        OutputStream output = new FileOutputStream(out);
        long done = 0;
        int lastPercent = -1;
        try {
            byte[] buffer = new byte[16384];
            int read;
            while ((read = input.read(buffer)) >= 0) {
                output.write(buffer, 0, read);
                done += read;
                if (total > 0) {
                    int percent = (int) (done * 100 / total);
                    if (percent != lastPercent) {
                        lastPercent = percent;
                        final int value = percent;
                        activity.runOnUiThread(() -> listener.onProgress(value));
                    }
                }
            }
        } finally {
            try {
                output.close();
            } catch (IOException ignored) {
                // already failing
            }
            try {
                input.close();
            } catch (IOException ignored) {
                // already failing
            }
            connection.disconnect();
        }
        if (total > 0 && done < total) throw new IOException("连接提前关闭");
    }

    private List<String> mirrors(String direct) {
        List<String> urls = new ArrayList<>();
        urls.add(direct);
        String lower = direct == null ? "" : direct.toLowerCase(Locale.US);
        if (lower.contains("github.com/") || lower.contains("githubusercontent.com/")) {
            for (String prefix : MIRRORS) urls.add(prefix + direct);
        }
        return urls;
    }

    private String fetchText(String url) throws Exception {
        Exception last = null;
        for (String candidate : mirrors(url)) {
            try {
                HttpURLConnection connection = open(candidate);
                try (InputStream input = connection.getInputStream()) {
                    StringBuilder text = new StringBuilder();
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = input.read(buffer)) >= 0) {
                        text.append(new String(buffer, 0, read, StandardCharsets.UTF_8));
                    }
                    if (text.length() > 0) return text.toString();
                } finally {
                    connection.disconnect();
                }
            } catch (Exception error) {
                last = error;
            }
        }
        throw last != null ? last : new IOException("下载失败");
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", USER_AGENT);
        int code = connection.getResponseCode();
        if (code < 200 || code >= 300) {
            connection.disconnect();
            throw new IOException("HTTP " + code);
        }
        return connection;
    }

    private static String md5Of(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("MD5");
        try (InputStream input = new BufferedInputStream(new FileInputStream(file))) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) >= 0) digest.update(buffer, 0, read);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format(Locale.US, "%02x", b));
        return hex.toString();
    }

    static int compare(String left, String right) {
        String[] a = left == null ? new String[0] : left.split("[^0-9]+");
        String[] b = right == null ? new String[0] : right.split("[^0-9]+");
        int count = Math.max(a.length, b.length);
        for (int i = 0; i < count; i++) {
            int x = i < a.length && !a[i].isEmpty() ? Integer.parseInt(a[i]) : 0;
            int y = i < b.length && !b[i].isEmpty() ? Integer.parseInt(b[i]) : 0;
            if (x != y) return x > y ? 1 : -1;
        }
        return 0;
    }

    private static String describe(Exception error) {
        String message = error.getMessage();
        if (message == null || message.isEmpty()) return error.getClass().getSimpleName();
        return message;
    }
}
