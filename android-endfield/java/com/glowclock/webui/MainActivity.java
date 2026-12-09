package com.glowclock.webui;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * GlowClock, endfield-flavoured UI.
 *
 * The interface is the static web app in assets/www; this activity only loads it
 * and gives it a Bluetooth client, because Android WebView has no Web Bluetooth.
 * assets/www/native-bridge.js installs the slice of navigator.bluetooth the page
 * uses and talks to {@link Bridge} here.
 *
 * Assets are served from https://appassets.androidplatform.net/assets/www/ by
 * intercepting requests, so the page gets a normal secure origin (localStorage,
 * hash routing) without needing a server or file:// quirks.
 */
public class MainActivity extends Activity {

    private static final UUID SERVICE_UUID = UUID.fromString("6f1c0001-3c2a-4f7e-9b1d-8a5e2c7d4b10");
    private static final UUID RX_UUID = UUID.fromString("6f1c0002-3c2a-4f7e-9b1d-8a5e2c7d4b10");
    private static final UUID TX_UUID = UUID.fromString("6f1c0003-3c2a-4f7e-9b1d-8a5e2c7d4b10");
    private static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private static final String HOST = "appassets.androidplatform.net";
    private static final String APP_BASE = "https://" + HOST + "/assets/www/";
    private static final String APP_URL = APP_BASE + "index.html";
    private static final int CHUNK = 20;
    private static final int SCAN_MS = 12000;
    private static final int REQ_PERMS = 1001;
    private static final int REQ_ENABLE = 1002;

    private static final String PREFS = "glowclock_ui";
    private static final String KEY_PIN = "saved_pin";
    private static final String KEY_ADDRESS = "saved_address";
    private static final String KEY_NAME = "saved_name";
    private static final String KEY_AUTO = "auto_connect";

    private static final String[] PERMS_12 = {
            Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT
    };
    private static final String[] PERMS_OLD = {Manifest.permission.ACCESS_FINE_LOCATION};

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final StringBuilder rxBuffer = new StringBuilder();
    private final ArrayDeque<Outgoing> writeQueue = new ArrayDeque<>();
    private final Map<String, String> deviceNames = new HashMap<>();

    private WebView web;
    private BluetoothAdapter adapter;
    private BluetoothLeScanner scanner;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic rxChar;
    private BluetoothGattCharacteristic txChar;

    private boolean scanning = false;
    private boolean connected = false;
    private boolean writing = false;
    private boolean pendingScan = false;
    private Outgoing writingOut;

    private int connectTicket = 0;
    private int pendingConnectId = 0;
    private int updateTicket = 0;
    private int downloadTicket = 0;
    private String pendingAddress = null;
    private String deviceName = "GlowClock";

    private SharedPreferences prefs;
    private UpdateClient updater;

    private final Runnable scanStopRunnable = this::stopScanAndReport;

    private static final class Outgoing {
        final byte[] data;
        final int ticket;
        final boolean last;

        Outgoing(byte[] data, int ticket, boolean last) {
            this.data = data;
            this.ticket = ticket;
            this.last = last;
        }
    }

    /* ------------------------------------------------------------------ */
    /* lifecycle                                                          */
    /* ------------------------------------------------------------------ */

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        updater = new UpdateClient(this, new UpdateClient.Listener() {
            @Override
            public void onChecked(JSONObject result) {
                int ticket = updateTicket;
                updateTicket = 0;
                try {
                    JSONObject payload = new JSONObject(result.toString());
                    payload.put("type", "update");
                    payload.put("id", ticket);
                    payload.put("ok", true);
                    sendJs(payload);
                } catch (Exception ignored) {
                    sendError(ticket, "检查更新失败");
                }
            }

            @Override
            public void onProgress(int percent) {
                JSONObject payload = message("updateProgress");
                try {
                    payload.put("id", downloadTicket);
                    payload.put("percent", percent);
                } catch (Exception ignored) {
                    return;
                }
                sendJs(payload);
            }

            @Override
            public void onInstalling() {
                int ticket = downloadTicket;
                downloadTicket = 0;
                JSONObject payload = message("updateReady");
                try {
                    payload.put("id", ticket);
                } catch (Exception ignored) {
                    return;
                }
                sendJs(payload);
            }

            @Override
            public void onError(String text) {
                int ticket = downloadTicket > 0 ? downloadTicket : updateTicket;
                downloadTicket = 0;
                updateTicket = 0;
                sendError(ticket, text);
            }
        });

        BluetoothManager manager = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
        adapter = manager == null ? null : manager.getAdapter();
        if (adapter != null) {
            try {
                scanner = adapter.getBluetoothLeScanner();
            } catch (SecurityException ignored) {
                scanner = null;
            }
        }

        web = new WebView(this);
        web.setBackgroundColor(isNightMode() ? Color.parseColor("#1B1A17") : Color.parseColor("#F3F1EA"));

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        // the page has its own light and dark themes; never let the WebView
        // apply an algorithmic one on top
        if (Build.VERSION.SDK_INT >= 33) {
            settings.setAlgorithmicDarkeningAllowed(false);
        } else if (Build.VERSION.SDK_INT >= 29) {
            settings.setForceDark(WebSettings.FORCE_DARK_OFF);
        }

        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "AndroidBLE");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return serveAsset(request.getUrl().toString());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // a reload loses the query parameter; push the current mode again
                pushNightMode();
            }
        });

        setContentView(web, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // ?night= lets the page paint the right theme on the very first frame
        web.loadUrl(APP_URL + "?night=" + (isNightMode() ? "1" : "0"));
    }

    private boolean isNightMode() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    private void pushNightMode() {
        if (web == null) return;
        web.evaluateJavascript("window.gcSetNight&&gcSetNight(" + (isNightMode() ? "true" : "false") + ")", null);
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        // the page follows the phone: tell it the night mode changed
        pushNightMode();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        stopScan();
        disconnectGatt(false);
        if (web != null) {
            web.removeJavascriptInterface("AndroidBLE");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript(
                "(function(){try{return window.gcBack?window.gcBack():false}catch(e){return false}})()",
                value -> {
                    if (!"true".equals(value)) MainActivity.super.onBackPressed();
                });
    }

    /* ------------------------------------------------------------------ */
    /* assets over a secure origin                                        */
    /* ------------------------------------------------------------------ */

    private WebResourceResponse serveAsset(String url) {
        if (url == null || !url.startsWith(APP_BASE)) return null;
        String path = url.substring(APP_BASE.length());
        int cut = path.indexOf('?');
        if (cut >= 0) path = path.substring(0, cut);
        if (path.isEmpty()) path = "index.html";
        if (path.contains("..")) return empty(403, "Forbidden");

        try {
            InputStream stream = getAssets().open("www/" + path);
            String type = mimeOf(path);
            String charset = isText(path) ? "UTF-8" : null;
            return new WebResourceResponse(type, charset, 200, "OK",
                    Collections.emptyMap(), stream);
        } catch (Exception missing) {
            return empty(404, "Not Found");
        }
    }

    private static WebResourceResponse empty(int code, String message) {
        return new WebResourceResponse("text/plain", "UTF-8", code, message,
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static boolean isText(String path) {
        String p = path.toLowerCase(Locale.US);
        return p.endsWith(".html") || p.endsWith(".css") || p.endsWith(".js")
                || p.endsWith(".json") || p.endsWith(".svg") || p.endsWith(".webmanifest")
                || p.endsWith(".txt") || p.endsWith(".md");
    }

    private static String mimeOf(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".txt") || p.endsWith(".md")) return "text/plain";
        return "application/octet-stream";
    }

    /* ------------------------------------------------------------------ */
    /* permissions                                                        */
    /* ------------------------------------------------------------------ */

    private static String[] neededPermissions() {
        return Build.VERSION.SDK_INT >= 31 ? PERMS_12 : PERMS_OLD;
    }

    private boolean hasPermissions() {
        for (String permission : neededPermissions()) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code != REQ_PERMS) {
            super.onRequestPermissionsResult(code, permissions, results);
            return;
        }
        boolean granted = results.length > 0;
        for (int result : results) {
            if (result != PackageManager.PERMISSION_GRANTED) granted = false;
        }
        if (!granted) {
            int ticket = pendingConnectId;
            pendingConnectId = 0;
            pendingScan = false;
            sendError(ticket, "没有蓝牙权限。请在系统设置里允许“附近的设备”。");
            return;
        }
        if (pendingConnectId > 0) {
            int ticket = pendingConnectId;
            String address = pendingAddress;
            pendingConnectId = 0;
            pendingAddress = null;
            connect(ticket, address);
        } else if (pendingScan) {
            pendingScan = false;
            doStartScan();
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != REQ_ENABLE) {
            super.onActivityResult(request, result, data);
            return;
        }
        if (result == RESULT_OK && pendingScan) {
            pendingScan = false;
            doStartScan();
            return;
        }
        if (pendingScan) {
            pendingScan = false;
            sendError(0, "请先打开手机蓝牙。");
        }
    }

    /* ------------------------------------------------------------------ */
    /* scanning                                                           */
    /* ------------------------------------------------------------------ */

    private void startScan() {
        runOnUiThread(() -> {
            if (adapter == null) {
                sendError(0, "这台手机不支持蓝牙。");
                return;
            }
            if (!adapter.isEnabled()) {
                pendingScan = true;
                try {
                    startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQ_ENABLE);
                } catch (Exception error) {
                    pendingScan = false;
                    sendError(0, "请先打开手机蓝牙。");
                }
                return;
            }
            if (!hasPermissions()) {
                pendingScan = true;
                requestPermissions(neededPermissions(), REQ_PERMS);
                return;
            }
            doStartScan();
        });
    }

    private void doStartScan() {
        if (scanner == null) {
            sendError(0, "无法使用蓝牙扫描。");
            return;
        }
        try {
            List<ScanFilter> filters = Collections.singletonList(
                    new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE_UUID)).build());
            ScanSettings settings = new ScanSettings.Builder()
                    .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                    .build();
            scanner.startScan(filters, settings, scanCallback);
            scanning = true;
            handler.removeCallbacks(scanStopRunnable);
            handler.postDelayed(scanStopRunnable, SCAN_MS);
        } catch (SecurityException error) {
            sendError(0, "没有蓝牙扫描权限。");
        } catch (IllegalStateException error) {
            sendError(0, "蓝牙扫描启动失败，请重试。");
        }
    }

    private void stopScan() {
        handler.removeCallbacks(scanStopRunnable);
        if (!scanning || scanner == null) return;
        scanning = false;
        try {
            scanner.stopScan(scanCallback);
        } catch (Exception ignored) {
            // the adapter was turned off under us
        }
    }

    private void stopScanAndReport() {
        boolean wasScanning = scanning;
        stopScan();
        if (wasScanning) sendJs(message("scanEnd"));
    }

    private final ScanCallback scanCallback = new ScanCallback() {
        @Override
        public void onScanResult(int callbackType, ScanResult result) {
            BluetoothDevice device = result.getDevice();
            if (device == null) return;
            String address;
            try {
                address = device.getAddress();
            } catch (SecurityException error) {
                return;
            }
            String name = null;
            try {
                name = device.getName();
            } catch (SecurityException ignored) {
                // fall through to the scan record
            }
            if (name == null || name.isEmpty()) {
                if (result.getScanRecord() != null) name = result.getScanRecord().getDeviceName();
            }
            if (name == null || name.isEmpty()) name = "未命名设备";
            deviceNames.put(address, name);

            JSONObject payload = message("device");
            try {
                payload.put("address", address);
                payload.put("name", name);
                payload.put("rssi", result.getRssi());
            } catch (Exception ignored) {
                return;
            }
            sendJs(payload);
        }

        @Override
        public void onScanFailed(int errorCode) {
            scanning = false;
            handler.removeCallbacks(scanStopRunnable);
            JSONObject payload = message("scanEnd");
            try {
                payload.put("message", "蓝牙扫描失败（" + errorCode + "）。请重开会一次蓝牙后重试。");
            } catch (Exception ignored) {
                // the type is enough
            }
            sendJs(payload);
        }
    };

    /* ------------------------------------------------------------------ */
    /* connecting                                                         */
    /* ------------------------------------------------------------------ */

    private void connect(int ticket, String address) {
        runOnUiThread(() -> {
            if (address == null || address.isEmpty()) {
                sendError(ticket, "没有选中设备。");
                return;
            }
            if (adapter == null) {
                sendError(ticket, "这台手机不支持蓝牙。");
                return;
            }
            if (!adapter.isEnabled()) {
                sendError(ticket, "请先打开手机蓝牙。");
                return;
            }
            if (!hasPermissions()) {
                pendingConnectId = ticket;
                pendingAddress = address;
                requestPermissions(neededPermissions(), REQ_PERMS);
                return;
            }

            connectTicket = ticket;
            stopScan();
            disconnectGatt(false);
            // let the scanner stop before opening GATT: doing both at once is a
            // common cause of Android status 133
            handler.postDelayed(() -> openGatt(address), 350);
        });
    }

    private void openGatt(String address) {
        if (web == null) return;
        try {
            BluetoothDevice device = adapter.getRemoteDevice(address);
            String known = deviceNames.get(address);
            if (known != null && !known.isEmpty()) deviceName = known;
            try {
                String name = device.getName();
                if (name != null && !name.isEmpty()) deviceName = name;
            } catch (SecurityException ignored) {
                // keep the advertised name from the scan list
            }
            gatt = device.connectGatt(this, false, gattCallback, BluetoothDevice.TRANSPORT_LE);
            if (gatt == null) {
                failConnect("无法建立蓝牙连接。");
            }
        } catch (SecurityException error) {
            failConnect("没有蓝牙连接权限。");
        } catch (IllegalArgumentException error) {
            failConnect("无效的蓝牙地址。");
        }
    }

    private void failConnect(String reason) {
        int ticket = connectTicket;
        connectTicket = 0;
        if (ticket > 0) sendError(ticket, reason);
    }

    private void disconnectGatt(boolean report) {
        boolean wasConnected = connected;
        connected = false;
        writing = false;
        writingOut = null;
        writeQueue.clear();
        rxBuffer.setLength(0);
        rxChar = null;
        txChar = null;
        if (gatt != null) {
            try {
                gatt.disconnect();
                gatt.close();
            } catch (Exception ignored) {
                // already gone
            }
            gatt = null;
        }
        if (report && wasConnected) {
            JSONObject payload = message("disconnected");
            try {
                payload.put("reason", "蓝牙连接已断开");
            } catch (Exception ignored) {
                // the type is enough
            }
            sendJs(payload);
        }
    }

    private final BluetoothGattCallback gattCallback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                connected = true;
                // some stacks report CONNECTED before they can take GATT work
                handler.postDelayed(() -> {
                    if (connected && gatt == g) g.discoverServices();
                }, 500);
                return;
            }

            connected = false;
            if (gatt == g && gatt != null) {
                try {
                    gatt.close();
                } catch (Exception ignored) {
                    // already closed
                }
                gatt = null;
            }
            if (connectTicket > 0) {
                failConnect("连接失败（GATT " + status + "）。请到手机蓝牙设置里取消配对后重试。");
                return;
            }
            disconnectGatt(true);
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                failConnect("发现服务失败（GATT " + status + "）。");
                disconnectGatt(false);
                return;
            }
            BluetoothGattService service = g.getService(SERVICE_UUID);
            if (service == null) {
                failConnect("没有找到 GlowClock 服务。");
                disconnectGatt(false);
                return;
            }
            rxChar = service.getCharacteristic(RX_UUID);
            txChar = service.getCharacteristic(TX_UUID);
            if (rxChar == null || txChar == null) {
                failConnect("蓝牙特征不完整。");
                disconnectGatt(false);
                return;
            }
            if (!g.setCharacteristicNotification(txChar, true)) {
                failConnect("无法订阅状态通知。");
                disconnectGatt(false);
                return;
            }
            BluetoothGattDescriptor descriptor = txChar.getDescriptor(CCCD_UUID);
            if (descriptor == null) {
                failConnect("缺少通知描述符。");
                disconnectGatt(false);
                return;
            }
            descriptor.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
            if (!g.writeDescriptor(descriptor)) {
                failConnect("订阅通知失败。");
                disconnectGatt(false);
            }
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor descriptor, int status) {
            if (descriptor == null || !CCCD_UUID.equals(descriptor.getUuid())) return;
            if (status != BluetoothGatt.GATT_SUCCESS) {
                failConnect("订阅通知失败，请断开重连。");
                disconnectGatt(false);
                return;
            }
            int ticket = connectTicket;
            connectTicket = 0;
            JSONObject payload = message("connected");
            try {
                payload.put("id", ticket);
                payload.put("name", deviceName);
                payload.put("address", g.getDevice().getAddress());
            } catch (Exception ignored) {
                // the type is enough
            }
            sendJs(payload);
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic characteristic) {
            handleNotification(characteristic.getValue());
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic characteristic,
                                            byte[] value) {
            handleNotification(value);
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic characteristic, int status) {
            writing = false;
            Outgoing current = writingOut;
            writingOut = null;
            if (status != BluetoothGatt.GATT_SUCCESS) {
                // fail the chunk in flight plus everything still queued, once
                // per command, so the page is never left waiting
                Set<Integer> tickets = new HashSet<>();
                if (current != null) tickets.add(current.ticket);
                while (!writeQueue.isEmpty()) tickets.add(writeQueue.poll().ticket);
                for (int ticket : tickets) sendWriteResult(ticket, false, "BLE 写入失败");
                return;
            }
            if (current != null && current.last) sendWriteResult(current.ticket, true, null);
            writeNext();
        }
    };

    /* ------------------------------------------------------------------ */
    /* writing                                                            */
    /* ------------------------------------------------------------------ */

    private void write(int ticket, String base64) {
        runOnUiThread(() -> {
            if (!connected || gatt == null || rxChar == null) {
                sendWriteResult(ticket, false, "蓝牙未连接");
                return;
            }
            byte[] data;
            try {
                data = Base64.decode(base64, Base64.DEFAULT);
            } catch (Exception error) {
                sendWriteResult(ticket, false, "数据格式错误");
                return;
            }
            if (data.length == 0) {
                sendWriteResult(ticket, true, null);
                return;
            }
            int offset = 0;
            while (offset < data.length) {
                int length = Math.min(CHUNK, data.length - offset);
                byte[] chunk = Arrays.copyOfRange(data, offset, offset + length);
                offset += length;
                writeQueue.add(new Outgoing(chunk, ticket, offset >= data.length));
            }
            writeNext();
        });
    }

    private void writeNext() {
        if (writing || gatt == null || rxChar == null || writeQueue.isEmpty()) return;
        Outgoing next = writeQueue.poll();
        if (next == null) return;
        writing = true;
        writingOut = next;
        try {
            rxChar.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
            rxChar.setValue(next.data);
            if (!gatt.writeCharacteristic(rxChar)) {
                writing = false;
                writingOut = null;
                writeQueue.clear();
                sendWriteResult(next.ticket, false, "BLE 写入失败");
            }
        } catch (Exception error) {
            writing = false;
            writingOut = null;
            writeQueue.clear();
            sendWriteResult(next.ticket, false, "BLE 写入失败");
        }
    }

    /* ------------------------------------------------------------------ */
    /* notifications                                                      */
    /* ------------------------------------------------------------------ */

    private void handleNotification(byte[] value) {
        if (value == null || value.length == 0) return;
        rxBuffer.append(new String(value, StandardCharsets.UTF_8));
        if (rxBuffer.length() > 32768) rxBuffer.setLength(0);

        int newline;
        while ((newline = rxBuffer.indexOf("\n")) >= 0) {
            String line = rxBuffer.substring(0, newline + 1);
            rxBuffer.delete(0, newline + 1);
            if (line.trim().isEmpty()) continue;
            JSONObject payload = message("notification");
            try {
                payload.put("data", Base64.encodeToString(line.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
            } catch (Exception ignored) {
                continue;
            }
            sendJs(payload);
        }
    }

    /* ------------------------------------------------------------------ */
    /* talking to the page                                                */
    /* ------------------------------------------------------------------ */

    private static JSONObject message(String type) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("type", type);
        } catch (Exception ignored) {
            // a bare JSONObject is still valid
        }
        return payload;
    }

    private void sendError(int ticket, String text) {
        JSONObject payload = message("error");
        try {
            if (ticket > 0) payload.put("id", ticket);
            payload.put("message", text);
        } catch (Exception ignored) {
            // the type is enough
        }
        sendJs(payload);
    }

    private void sendWriteResult(int ticket, boolean ok, String text) {
        JSONObject payload = message("write");
        try {
            payload.put("id", ticket);
            payload.put("ok", ok);
            if (text != null) payload.put("message", text);
        } catch (Exception ignored) {
            // the type is enough
        }
        sendJs(payload);
    }

    private void sendJs(JSONObject payload) {
        final String script = "window.gcBle&&gcBle.dispatch(" + JSONObject.quote(payload.toString()) + ")";
        runOnUiThread(() -> {
            if (web == null) return;
            try {
                web.evaluateJavascript(script, null);
            } catch (Exception ignored) {
                // the page is going away
            }
        });
    }

    private void applyChrome(String color, boolean lightIcons) {
        runOnUiThread(() -> {
            int parsed;
            try {
                parsed = Color.parseColor(color);
            } catch (Exception error) {
                return;
            }
            getWindow().setStatusBarColor(parsed);
            getWindow().setNavigationBarColor(parsed);
            View decor = getWindow().getDecorView();
            int flags = decor.getSystemUiVisibility();
            flags = lightIcons
                    ? flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                    : flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) {
                flags = lightIcons
                        ? flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                        : flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
        });
    }

    /* ------------------------------------------------------------------ */
    /* the bridge the page sees as window.AndroidBLE                      */
    /* ------------------------------------------------------------------ */

    public class Bridge {

        @JavascriptInterface
        public void startScan() {
            MainActivity.this.startScan();
        }

        @JavascriptInterface
        public void stopScan() {
            runOnUiThread(MainActivity.this::stopScan);
        }

        @JavascriptInterface
        public void connect(int id, String address) {
            MainActivity.this.connect(id, address);
        }

        @JavascriptInterface
        public void disconnect() {
            runOnUiThread(() -> MainActivity.this.disconnectGatt(true));
        }

        @JavascriptInterface
        public void write(int id, String base64) {
            MainActivity.this.write(id, base64);
        }

        @JavascriptInterface
        public void setChrome(String color, boolean lightIcons) {
            MainActivity.this.applyChrome(color, lightIcons);
        }

        @JavascriptInterface
        public void exit() {
            runOnUiThread(MainActivity.this::finish);
        }

        /* the clock remembered after a successful unlock */

        @JavascriptInterface
        public String savedDevice() {
            if (prefs == null) return "";
            String address = prefs.getString(KEY_ADDRESS, "");
            String pin = prefs.getString(KEY_PIN, "");
            if (address.isEmpty() || pin.isEmpty()) return "";
            try {
                JSONObject saved = new JSONObject();
                saved.put("address", address);
                saved.put("pin", pin);
                saved.put("name", prefs.getString(KEY_NAME, "GlowClock"));
                saved.put("auto", prefs.getBoolean(KEY_AUTO, true));
                return saved.toString();
            } catch (Exception error) {
                return "";
            }
        }

        @JavascriptInterface
        public void rememberDevice(String address, String pin, String name) {
            if (prefs == null || address == null || address.isEmpty() || pin == null || pin.length() != 6) {
                return;
            }
            prefs.edit()
                    .putString(KEY_ADDRESS, address)
                    .putString(KEY_PIN, pin)
                    .putString(KEY_NAME, name == null || name.isEmpty() ? "GlowClock" : name)
                    .apply();
        }

        @JavascriptInterface
        public void forgetDevice() {
            if (prefs == null) return;
            prefs.edit().remove(KEY_ADDRESS).remove(KEY_PIN).remove(KEY_NAME).apply();
        }

        @JavascriptInterface
        public void setAutoConnect(boolean on) {
            if (prefs == null) return;
            prefs.edit().putBoolean(KEY_AUTO, on).apply();
        }

        /* self-update */

        @JavascriptInterface
        public String appVersion() {
            return updater == null ? "" : updater.currentVersion();
        }

        @JavascriptInterface
        public void checkUpdate(int id) {
            if (updater == null) {
                sendError(id, "更新模块不可用");
                return;
            }
            updateTicket = id;
            if (!updater.check()) sendError(id, "正在检查更新，请稍等");
        }

        @JavascriptInterface
        public void installUpdate(int id, String url, String md5) {
            if (updater == null) {
                sendError(id, "更新模块不可用");
                return;
            }
            if (url == null || url.isEmpty()) {
                sendError(id, "没有可下载的地址");
                return;
            }
            downloadTicket = id;
            if (!updater.download(url, md5 == null ? "" : md5, "GlowClock-UI.apk")) {
                sendError(id, "正在下载，请稍等");
            }
        }
    }
}
