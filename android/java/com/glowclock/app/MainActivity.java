package com.glowclock.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.ProgressDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Environment;
import android.provider.Settings;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;

public class MainActivity extends Activity {

    private static final UUID SERVICE_UUID = UUID.fromString("6f1c0001-3c2a-4f7e-9b1d-8a5e2c7d4b10");
    private static final UUID RX_UUID = UUID.fromString("6f1c0002-3c2a-4f7e-9b1d-8a5e2c7d4b10");
    private static final UUID TX_UUID = UUID.fromString("6f1c0003-3c2a-4f7e-9b1d-8a5e2c7d4b10");
    private static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private static final int CHUNK = 20;
    private static final int REQ_PERMS = 1001;
    private static final int REQ_ENABLE_BT = 1002;
    private static final int REQ_NOTIFICATIONS = 1003;
    private static final String CHANNEL_UPGRADE = "firmware_upgrade";
    private static final int NOTIF_UPGRADE = 2001;
    private static final int NOTIF_UPGRADE_DONE = 2002;

    private static final String PREFS = "glowclock";
    private static final String KEY_PIN = "device_pin";
    private static final String KEY_ADDRESS = "device_address";
    private static final String KEY_NAME = "device_name";
    private static final String KEY_AUTO = "auto_connect";
    private static final String KEY_THEME_ACCENT = "theme_accent";
    private static final String KEY_THEME_BG = "theme_bg";

    private static final String GITHUB_OWNER = "systemerror258";
    private static final String GITHUB_REPO = "glowclock";
    private static final String GITHUB_RELEASE_BASE =
            "https://github.com/" + GITHUB_OWNER + "/" + GITHUB_REPO + "/releases/latest/download/";
    private static final String GITHUB_RELEASES_PAGE =
            "https://github.com/" + GITHUB_OWNER + "/" + GITHUB_REPO + "/releases";
    private static final String UPDATE_MANIFEST = "update.json";
    // Public GitHub accelerators.  Direct GitHub is always tried first.
    private static final String[] GITHUB_MIRRORS = {
            "https://gh-proxy.com/",
            "https://ghproxy.net/"
    };
    private static final String HTTP_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 GlowClock/1.5.0";

    private static final String[] NTP_SERVERS = {
            "ntp.aliyun.com",
            "ntp.tencent.com",
            "cn.pool.ntp.org",
            "pool.ntp.org",
            "time.cloudflare.com",
            "time.google.com",
            "ntp.ntsc.ac.cn",
            "time.windows.com"
    };

    private static final int DEFAULT_BG = 0xFF0B0D10;
    private static final int DEFAULT_ACCENT = 0xFFFF9A4D;
    private static final int GREEN = 0xFF58D68D;
    private static final int RED = 0xFFFF6B6B;
    private static final int BLUE = 0xFF68A8FF;

    private int themeBgColor = DEFAULT_BG;
    private int themeAccentColor = DEFAULT_ACCENT;
    private int BG = DEFAULT_BG;
    private int CARD = 0xFF141A21;
    private int LINE = 0xFF26303B;
    private int TEXT = 0xFFF4EFE7;
    private int MUTED = 0xFF9AA6B2;
    private int DIM = 0xFF6E7B88;
    private int AMBER = DEFAULT_ACCENT;
    private int AMBER_DARK = 0xFF1B0F07;

    private interface Callback {
        void onResponse(JSONObject data);
        void onError(String error);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<Integer, Callback> pending = new HashMap<>();
    private final Map<Button, ValueAnimator> buttonAnimations = new HashMap<>();
    private final Map<Button, Integer> buttonColors = new HashMap<>();
    private final ArrayDeque<byte[]> writeQueue = new ArrayDeque<>();
    private final StringBuilder rxBuffer = new StringBuilder();
    private final Map<String, BluetoothDevice> foundDevices = new LinkedHashMap<>();
    private final Map<String, String> foundDeviceNames = new LinkedHashMap<>();
    private final Map<String, Integer> foundDeviceRssi = new LinkedHashMap<>();
    private JSONArray lastWifiNetworks;
    private final SimpleDateFormat clockFormat = new SimpleDateFormat("HH:mm:ss", Locale.US);
    private final SimpleDateFormat logFormat = new SimpleDateFormat("HH:mm:ss", Locale.US);

    private BluetoothAdapter btAdapter;
    private BluetoothLeScanner scanner;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic rxChar;
    private BluetoothGattCharacteristic txChar;

    private boolean scanning = false;
    private boolean connected = false;
    private boolean servicesReady = false;
    private boolean authenticated = false;
    private boolean writing = false;

    private int nextId = 1;
    private int authAttempts = 0;
    private int connectionAttempts = 0;
    private String lastDeviceAddress = null;
    private String connectedDeviceName = "";
    private boolean autoConnectAttempted = false;
    private AlertDialog pairDialog;
    private String pairPin = "";

    private SharedPreferences prefs;
    private CheckBox autoConnectCheck;
    private Button forgetSavedBtn;
    private Spinner ntpSpinner;
    private long clockEpoch = 0;
    private int clockTz = 480;
    private long clockBaseRealtime = 0;

    private JSONObject statusJson;
    private JSONObject configJson;
    private JSONObject infoJson;

    private LinearLayout root;
    private TextView connText;
    private TextView wifiSummary;
    private TextView envSummary;
    private TextView touchSummary;
    private TextView displaySummary;
    private TextView calSummary;
    private TextView deviceSummary;
    private LinearLayout deviceList;
    private Button scanBtBtn;
    private Button stopScanBtn;
    private Button disconnectBtn;

    private TextView wifiState;
    private TextView wifiSsid;
    private TextView wifiIp;
    private TextView wifiRssi;
    private LinearLayout wifiList;
    private EditText ssidInput;
    private EditText passInput;
    private Button scanWifiBtn;
    private Button saveWifiBtn;
    private Button forgetWifiBtn;

    private TextView clockText;
    private TextView clockSub;
    private TextView timeSource;
    private TextView syncAge;
    private TextView deviceTime;
    private TextView fwText;
    private TextView sensorStatus;

    private CheckBox touchEnabledCheck;
    private CheckBox touchActiveHighCheck;
    private CheckBox hourlyGlitchCheck;
    private CheckBox sensorEnabledCheck;
    private EditText longPressInput;
    private EditText screenTimeoutInput;
    private EditText glitchDurationInput;
    private EditText weatherRefreshInput;
    private EditText tempOffsetInput;
    private EditText humidityOffsetInput;
    private EditText aqiOffsetInput;
    private Button syncBtn;
    private Button phoneTimeBtn;
    private Spinner tzSpinner;
    private EditText ntpInput;
    private Button saveTimeBtn;

    private EditText patternInput;
    private Button showPatternBtn;
    private Button cycleBtn;
    private Button normalBtn;
    private CheckBox nightCheck;
    private EditText nightStartInput;
    private EditText nightEndInput;
    private Button saveNightBtn;

    private TextView calHint;
    private Button calDigitBtn;
    private Button calBoardBtn;

    private EditText newPinInput;
    private Button changePinBtn;
    private EditText deviceNameInput;
    private Button saveNameBtn;
    private Button rebootBtn;
    private Button factoryBtn;
    private TextView logText;
    private TextView updateStatus;
    private EditText themeAccentInput;
    private EditText themeBgInput;
    private Dialog currentPage;
    private ProgressDialog updateProgress;
    private JSONObject updateManifest;
    private boolean updateCheckRunning = false;
    private boolean firmwareUpdatePending = false;
    private String targetFirmwareVersion = "";
    private int firmwareReconnectAttempts = 0;

    private int[] tzValues;

    private int[] digitMap;
    private int digitLed = 0;
    private int[] boardMap;
    private int boardPhys = 0;

    private final Runnable clockTicker = new Runnable() {
        @Override
        public void run() {
            updateClockNow();
            handler.postDelayed(this, 1000);
        }
    };

    private final Runnable stopScanRunnable = new Runnable() {
        @Override
        public void run() {
            if (scanning) {
                stopScan();
                toast("扫描结束");
            }
        }
    };

    private final Runnable refreshRunnable = new Runnable() {
        @Override
        public void run() {
            refreshStatus();
        }
    };

    private final Runnable statusPoller = new Runnable() {
        @Override
        public void run() {
            if (connected && authenticated) refreshStatus();
            handler.postDelayed(this, 5000);
        }
    };

    private final ScanCallback scanCallback = new ScanCallback() {
        @Override
        public void onScanResult(int callbackType, ScanResult result) {
            final BluetoothDevice device = result.getDevice();
            if (device == null) return;

            String name;
            try {
                name = device.getName();
            } catch (SecurityException e) {
                name = null;
            }
            if (name == null || name.isEmpty()) {
                if (result.getScanRecord() != null) {
                    name = result.getScanRecord().getDeviceName();
                }
            }
            if (name == null || name.isEmpty()) name = "未命名设备";

            final String key = device.getAddress();
            if (foundDevices.containsKey(key)) return;
            foundDevices.put(key, device);
            foundDeviceNames.put(key, name);
            final int rssi = result.getRssi();
            foundDeviceRssi.put(key, rssi);

            final String displayName = name;
            runOnUiThread(() -> addDeviceButton(device, displayName, rssi));
        }

        @Override
        public void onScanFailed(int errorCode) {
            runOnUiThread(() -> {
                scanning = false;
                scanBtBtn.setEnabled(true);
                scanBtBtn.setText("扫描蓝牙");
                setStopScanEnabled(false);
                toast("蓝牙扫描失败：" + errorCode);
            });
        }
    };

    private final BluetoothGattCallback gattCallback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            appendLog("GATT state=" + newState + " status=" + status);
            if (newState == BluetoothGatt.STATE_CONNECTED) {
                connected = true;
                connectionAttempts = 0;
                runOnUiThread(() -> {
                    connText.setText("已连接，正在发现服务…");
                    connText.setTextColor(GREEN);
                    setDisconnectEnabled(true);
                    scanBtBtn.setEnabled(true);
                });
                // Give some Android stacks a moment after the link is up before
                // starting service discovery; discovering too early is a common
                // source of status 133.
                final BluetoothGatt current = g;
                handler.postDelayed(() -> {
                    if (connected && gatt == current) current.discoverServices();
                }, 500);
            } else {
                connected = false;
                servicesReady = false;
                final int failStatus = status;
                runOnUiThread(() -> {
                    onGattDisconnected();
                    if (failStatus == 133 && connectionAttempts < 2) {
                        connectionAttempts++;
                        toast("连接失败（133），正在重试 " + connectionAttempts + "/2…");
                        handler.postDelayed(() -> doConnect(lastDeviceAddress), 1200);
                    } else if (failStatus != BluetoothGatt.GATT_SUCCESS) {
                        toast("连接失败，GATT=" + failStatus
                                + "。请到手机设置 → 蓝牙，取消配对 GlowClock 后重试");
                    }
                });
            }
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                runOnUiThread(() -> toast("发现服务失败，GATT=" + status
                        + "。请取消手机配对后重试"));
                return;
            }
            BluetoothGattService service = g.getService(SERVICE_UUID);
            if (service == null) {
                runOnUiThread(() -> toast("没有找到 GlowClock 服务"));
                return;
            }
            rxChar = service.getCharacteristic(RX_UUID);
            txChar = service.getCharacteristic(TX_UUID);
            if (rxChar == null || txChar == null) {
                runOnUiThread(() -> toast("BLE 特征不完整"));
                return;
            }

            if (!g.setCharacteristicNotification(txChar, true)) {
                runOnUiThread(() -> toast("无法订阅状态通知"));
                return;
            }
            BluetoothGattDescriptor descriptor = txChar.getDescriptor(CCCD_UUID);
            if (descriptor == null) {
                runOnUiThread(() -> toast("缺少 CCCD 描述符"));
                return;
            }
            descriptor.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
            if (!g.writeDescriptor(descriptor)) {
                runOnUiThread(() -> toast("订阅通知失败"));
            }
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor descriptor, int status) {
            if (descriptor == null || !CCCD_UUID.equals(descriptor.getUuid())) return;
            if (status == BluetoothGatt.GATT_SUCCESS) {
                servicesReady = true;
                runOnUiThread(MainActivity.this::sendHello);
            } else {
                runOnUiThread(() -> toast("订阅状态通知失败，请断开重连"));
            }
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
            runOnUiThread(() -> {
                writing = false;
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    writeQueue.clear();
                    toast("BLE 写入失败");
                    for (Callback callback : pending.values()) callback.onError("BLE 写入失败");
                    pending.clear();
                    return;
                }
                writeNext();
            });
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        loadTheme();
        applySystemBars();

        buildUi();
        clockFormat.setTimeZone(TimeZone.getTimeZone("UTC"));
        logFormat.setTimeZone(TimeZone.getDefault());

        BluetoothManager manager = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
        btAdapter = manager != null ? manager.getAdapter() : null;
        if (btAdapter == null) {
            toast("此手机不支持蓝牙 BLE");
            scanBtBtn.setEnabled(false);
        }

        ensureUpgradeChannel();
        requestBlePermissions();
        handler.postDelayed(this::requestNotificationPermission, 1500);
        handler.post(clockTicker);
        handler.postDelayed(statusPoller, 5000);
        handler.postDelayed(this::maybeAutoConnect, 800);
        handler.postDelayed(() -> checkForUpdates(false), 2500);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        stopScan();
        disconnectGatt();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (scanning) {
            stopScan();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_PERMS) return;
        boolean all = grantResults.length > 0;
        for (int result : grantResults) {
            if (result != PackageManager.PERMISSION_GRANTED) {
                all = false;
                break;
            }
        }
        if (all) {
            toast("蓝牙权限已授予");
            maybeAutoConnect();
        } else {
            toast("需要蓝牙权限才能扫描和连接时钟");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_ENABLE_BT && resultCode == RESULT_OK) {
            startScan();
        }
    }

    // ---------------------------------------------------------------------
    // UI construction
    // ---------------------------------------------------------------------

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void loadTheme() {
        themeAccentColor = prefs.getInt(KEY_THEME_ACCENT, DEFAULT_ACCENT) | 0xFF000000;
        themeBgColor = prefs.getInt(KEY_THEME_BG, DEFAULT_BG) | 0xFF000000;
        applyThemeColors();
    }

    private void applyThemeColors() {
        BG = themeBgColor | 0xFF000000;
        AMBER = themeAccentColor | 0xFF000000;
        final boolean dark = luminance(BG) < 0.55f;
        TEXT = dark ? 0xFFF4EFE7 : 0xFF15191E;
        CARD = blend(BG, dark ? 0xFFFFFFFF : 0xFF000000, 0.07f);
        LINE = blend(BG, dark ? 0xFFFFFFFF : 0xFF000000, 0.16f);
        MUTED = blend(TEXT, BG, 0.42f);
        DIM = blend(TEXT, BG, 0.66f);
        AMBER_DARK = contrastText(AMBER);
    }

    private int contrastText(int color) {
        return luminance(color) > 0.55f ? 0xFF101418 : 0xFFF8F4EC;
    }

    private float luminance(int color) {
        final float r = ((color >> 16) & 0xFF) / 255f;
        final float g = ((color >> 8) & 0xFF) / 255f;
        final float b = (color & 0xFF) / 255f;
        return 0.2126f * r + 0.7152f * g + 0.0722f * b;
    }

    private int blend(int from, int to, float amount) {
        final float t = Math.max(0f, Math.min(1f, amount));
        final int r = Math.round(((from >> 16) & 0xFF) * (1 - t) + ((to >> 16) & 0xFF) * t);
        final int g = Math.round(((from >> 8) & 0xFF) * (1 - t) + ((to >> 8) & 0xFF) * t);
        final int b = Math.round((from & 0xFF) * (1 - t) + (to & 0xFF) * t);
        return 0xFF000000 | (r << 16) | (g << 8) | b;
    }

    private int darken(int color, float amount) {
        return blend(color, 0xFF000000, amount);
    }

    private int parseThemeColor(String value, int fallback) {
        if (value == null) return fallback;
        String text = value.trim();
        if (text.isEmpty()) return fallback;
        if (!text.startsWith("#")) text = "#" + text;
        try {
            return Color.parseColor(text) | 0xFF000000;
        } catch (IllegalArgumentException e) {
            return fallback;
        }
    }

    private void applyThemeSettings() {
        int accent = parseThemeColor(themeAccentInput.getText().toString(), -1);
        int bg = parseThemeColor(themeBgInput.getText().toString(), -1);
        if (accent == -1 || bg == -1) {
            toast("颜色格式应为 #RRGGBB");
            return;
        }
        themeAccentColor = accent;
        themeBgColor = bg;
        prefs.edit()
                .putInt(KEY_THEME_ACCENT, themeAccentColor)
                .putInt(KEY_THEME_BG, themeBgColor)
                .apply();
        applyThemeColors();
        if (currentPage != null) currentPage.dismiss();
        rebuildUi();
        toast("主题已应用");
    }

    private void resetThemeSettings() {
        themeAccentColor = DEFAULT_ACCENT;
        themeBgColor = DEFAULT_BG;
        prefs.edit()
                .putInt(KEY_THEME_ACCENT, themeAccentColor)
                .putInt(KEY_THEME_BG, themeBgColor)
                .apply();
        applyThemeColors();
        if (currentPage != null) currentPage.dismiss();
        rebuildUi();
        toast("已恢复默认主题");
    }

    private void applySystemBars() {
        Window window = getWindow();
        window.setStatusBarColor(BG);
        window.setNavigationBarColor(BG);
        View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (luminance(BG) >= 0.55f) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        } else {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            if (luminance(BG) >= 0.55f) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            } else {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
        }
        decor.setSystemUiVisibility(flags);
    }

    private void rebuildUi() {
        buildUi();
        applySystemBars();
        updateConnectionUi();
        if (statusJson != null) updateStatusUi();
        if (configJson != null) updateConfigUi();
    }

    private TextView text(String value, float sp, int color, boolean bold) {
        TextView textView = new TextView(this);
        textView.setText(value);
        textView.setTextSize(sp);
        textView.setTextColor(color);
        if (bold) textView.setTypeface(Typeface.DEFAULT_BOLD);
        return textView;
    }

    private TextView addText(LinearLayout parent, String value, float sp, int color, boolean bold) {
        TextView textView = text(value, sp, color, bold);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(4);
        parent.addView(textView, params);
        return textView;
    }

    private EditText edit(String hint, int inputType) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setHintTextColor(DIM);
        input.setTextColor(TEXT);
        input.setTextSize(15);
        input.setInputType(inputType);
        input.setSingleLine(true);
        input.setBackgroundTintList(ColorStateList.valueOf(AMBER));
        input.setPadding(0, dp(8), 0, dp(8));
        return input;
    }

    private GradientDrawable roundedButton(int color) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setCornerRadius(dp(10));
        drawable.setColor(color);
        drawable.setStroke(dp(1), blend(color, 0xFFFFFFFF, 0.12f));
        return drawable;
    }

    private int withAlpha(int color, int alpha) {
        return (color & 0x00FFFFFF) | ((alpha & 0xFF) << 24);
    }

    private Button button(String value, boolean primary) {
        Button button = new Button(this);
        button.setText(value);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setTextColor(AMBER_DARK);
        button.setMinHeight(dp(44));
        button.setPadding(dp(12), 0, dp(12), 0);
        button.setStateListAnimator(null);

        GradientDrawable background = roundedButton(AMBER);
        RippleDrawable ripple = new RippleDrawable(
                ColorStateList.valueOf(withAlpha(AMBER_DARK, 0x33)), background, null);
        button.setBackground(ripple);
        button.setTag(background);
        buttonColors.put(button, AMBER);

        button.setOnTouchListener((view, event) -> {
            if (!view.isEnabled()) return false;
            Button target = (Button) view;
            if (event.getAction() == MotionEvent.ACTION_DOWN) {
                animateButtonColor(target, true);
                view.animate().scaleX(0.96f).scaleY(0.96f).setDuration(90).start();
            } else if (event.getAction() == MotionEvent.ACTION_UP
                    || event.getAction() == MotionEvent.ACTION_CANCEL) {
                animateButtonColor(target, false);
                view.animate().scaleX(1f).scaleY(1f).setDuration(140).start();
            }
            return false;
        });
        return button;
    }

    private void animateButtonColor(Button button, boolean pressed) {
        GradientDrawable background = button.getTag() instanceof GradientDrawable
                ? (GradientDrawable) button.getTag() : null;
        if (background == null) return;

        ValueAnimator old = buttonAnimations.get(button);
        if (old != null) old.cancel();

        int from = buttonColors.containsKey(button) ? buttonColors.get(button) : AMBER;
        int to = pressed ? darken(AMBER, 0.28f) : AMBER;
        if (from == to) {
            background.setColor(to);
            return;
        }

        ValueAnimator animator = ValueAnimator.ofArgb(from, to);
        animator.setDuration(pressed ? 90 : 160);
        animator.addUpdateListener(animation -> {
            int color = (int) animation.getAnimatedValue();
            background.setColor(color);
            buttonColors.put(button, color);
        });
        animator.addListener(new AnimatorListenerAdapter() {
            @Override
            public void onAnimationEnd(Animator animation) {
                if (!pressed) {
                    background.setColor(AMBER);
                    buttonColors.put(button, AMBER);
                }
            }
        });
        buttonAnimations.put(button, animator);
        animator.start();
    }

    private LinearLayout card(String title) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(16), dp(16), dp(16), dp(16));

        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(16));
        background.setColor(CARD);
        background.setStroke(dp(1), LINE);
        card.setBackground(background);

        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = dp(12);
        root.addView(card, params);

        if (title != null) {
            TextView heading = text(title, 17, TEXT, true);
            card.addView(heading);
        }
        return card;
    }

    private LinearLayout section(LinearLayout parent, String title) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(16), dp(16), dp(16), dp(16));

        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(16));
        background.setColor(CARD);
        background.setStroke(dp(1), LINE);
        card.setBackground(background);

        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = dp(12);
        parent.addView(card, params);
        if (title != null) card.addView(text(title, 17, TEXT, true));
        return card;
    }

    private interface PageBuilder {
        void build(LinearLayout content);
    }

    private void showPage(String title, PageBuilder builder) {
        Dialog dialog = new Dialog(this);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(16), dp(12), dp(16), dp(28));
        scroll.addView(content, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView heading = text(title, 22, TEXT, true);
        header.addView(heading, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        content.addView(header);

        builder.build(content);

        Button close = button("返回", false);
        close.setOnClickListener(v -> dialog.dismiss());
        LinearLayout.LayoutParams closeParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        closeParams.topMargin = dp(16);
        closeParams.leftMargin = dp(16);
        closeParams.rightMargin = dp(16);
        content.addView(close, closeParams);

        dialog.setContentView(scroll);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(BG));
            window.setWindowAnimations(R.style.PageDialogAnimation);
        }
        dialog.show();
        window = dialog.getWindow();
        if (window != null) {
            window.setLayout(WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT);
        }
        currentPage = dialog;
        dialog.setOnDismissListener(d -> {
            if (currentPage == dialog) currentPage = null;
        });
    }

    private void addRow(LinearLayout parent, String label, TextView value) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(4), 0, dp(4));

        TextView key = text(label, 12, MUTED, false);
        LinearLayout.LayoutParams keyParams = new LinearLayout.LayoutParams(dp(82),
                ViewGroup.LayoutParams.WRAP_CONTENT);
        row.addView(key, keyParams);

        value.setTextSize(13);
        value.setTextColor(TEXT);
        value.setSingleLine(true);
        row.addView(value, new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        parent.addView(row);
    }

    private TextView valueText() {
        return text("—", 13, TEXT, false);
    }

    private void addFullWidthButton(LinearLayout parent, Button button) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(12);
        parent.addView(button, params);
    }

    private void addButtonRow(LinearLayout parent, Button... buttons) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setPadding(0, dp(12), 0, 0);
        for (int i = 0; i < buttons.length; i++) {
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            if (i > 0) params.leftMargin = dp(8);
            row.addView(buttons[i], params);
        }
        parent.addView(row);
    }

    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);

        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(16), dp(12), dp(16), dp(28));
        scroll.addView(root, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(scroll);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout titleBox = new LinearLayout(this);
        titleBox.setOrientation(LinearLayout.VERTICAL);
        titleBox.addView(text("辉光时钟", 24, TEXT, true));
        titleBox.addView(text("ESP32-S3 · BLE 配网 · 自动校时", 11, MUTED, false));
        header.addView(titleBox, new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        scanBtBtn = button("连接", true);
        scanBtBtn.setOnClickListener(v -> {
            showConnectionPage();
            if (!connected && !scanning) startScan();
        });
        header.addView(scanBtBtn, new LinearLayout.LayoutParams(dp(88), ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(header);

        connText = text("未连接", 13, MUTED, false);
        LinearLayout.LayoutParams connParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        connParams.topMargin = dp(8);
        connParams.bottomMargin = dp(12);
        root.addView(connText, connParams);

        LinearLayout preview = card("预览");
        clockText = text("--:--:--", 38, AMBER, true);
        clockText.setGravity(Gravity.CENTER);
        preview.addView(clockText);
        clockSub = text("等待连接", 12, MUTED, false);
        clockSub.setGravity(Gravity.CENTER);
        preview.addView(clockSub);

        wifiSummary = valueText();
        envSummary = valueText();
        touchSummary = valueText();
        displaySummary = valueText();
        calSummary = valueText();
        deviceSummary = valueText();
        wifiSummary.setText("未配置");
        envSummary.setText("等待天气");
        touchSummary.setText("触摸开 · 长按 800ms · 返回 15s · 整点乱码开");
        displaySummary.setText("HH_MM_SS · 夜间关");
        calSummary.setText("未校准");
        deviceSummary.setText("未连接");
        addRow(preview, "WiFi", wifiSummary);
        addRow(preview, "环境", envSummary);
        addRow(preview, "触摸", touchSummary);
        addRow(preview, "显示", displaySummary);
        addRow(preview, "校准", calSummary);
        addRow(preview, "设备", deviceSummary);

        LinearLayout settings = card("设置");
        Button wifiBtn = button("WiFi 配网", false);
        Button clockBtn = button("修改时钟 / NTP", false);
        Button displayBtn = button("修改显示 / 夜间", false);
        Button touchBtn = button("修改触摸 / 环境", true);
        Button calBtn = button("校准", false);
        Button advancedBtn = button("高级设置", false);
        wifiBtn.setOnClickListener(v -> showWifiPage());
        clockBtn.setOnClickListener(v -> showClockPage());
        displayBtn.setOnClickListener(v -> showDisplayPage());
        touchBtn.setOnClickListener(v -> showTouchPage());
        calBtn.setOnClickListener(v -> showCalibrationPage());
        advancedBtn.setOnClickListener(v -> showAdvancedPage());
        addButtonRow(settings, wifiBtn, clockBtn);
        addButtonRow(settings, displayBtn, touchBtn);
        addButtonRow(settings, calBtn, advancedBtn);

        addText(root, "GlowClock v1.4.0 · ESP32-S3 · BLE only", 10, DIM, false);
    }

    private void buildInPage(LinearLayout content, Runnable builder) {
        LinearLayout oldRoot = root;
        root = content;
        try {
            builder.run();
        } finally {
            root = oldRoot;
        }
    }

    private void showConnectionPage() {
        showPage("连接", content -> buildInPage(content, this::buildConnectionCard));
        renderDeviceList();
        updateConnectionUi();
    }

    private void updateConnectionUi() {
        if (scanBtBtn != null) {
            scanBtBtn.setEnabled(true);
        }
        setStopScanEnabled(scanning);
        setDisconnectEnabled(connected);
        if (autoConnectCheck != null) {
            autoConnectCheck.setChecked(prefs.getBoolean(KEY_AUTO, true));
        }
    }

    private void showWifiPage() {
        showPage("WiFi 配网", content -> buildInPage(content, this::buildWifiCard));
        if (lastWifiNetworks != null) renderWifiNetworks(lastWifiNetworks);
        if (statusJson != null) updateStatusUi();
    }

    private void showDisplayPage() {
        showPage("显示 / 夜间", content -> buildInPage(content, this::buildDisplayCard));
        if (configJson != null) updateConfigUi();
    }

    private void showTouchPage() {
        showPage("触摸 / 环境", content -> buildInPage(content, this::buildTouchCard));
        if (configJson != null) updateConfigUi();
    }

    private void showCalibrationPage() {
        showPage("校准", content -> buildInPage(content, this::buildCalibrationCard));
        if (configJson != null) updateConfigUi();
    }

    private void showAdvancedPage() {
        showPage("高级设置", content -> buildInPage(content, this::buildAdvancedCard));
        if (configJson != null) updateConfigUi();
        if (statusJson != null) updateStatusUi();
    }

    private void showClockPage() {
        TextView mainClock = clockText;
        TextView mainSub = clockSub;
        TextView mainSensor = sensorStatus;
        showPage("时钟 / NTP", content -> buildInPage(content, this::buildClockCard));
        clockText = mainClock;
        clockSub = mainSub;
        sensorStatus = mainSensor;
        if (configJson != null) updateConfigUi();
        if (statusJson != null) updateStatusUi();
    }

    private void buildConnectionCard() {
        LinearLayout card = card("蓝牙连接");
        addText(card, "选择 GlowClock-XXXX。首次连接需要 6 位 PIN；PIN 显示在时钟上，或从串口查看。",
                12, MUTED, false);
        addText(card, "若提示“PIN 或密钥错误”：到手机设置 → 蓝牙，取消配对/忘记 GlowClock，"
                + "不要在系统设置里配对，回到本 App 重新扫描。", 11, 0xFFFFB36B, false);

        deviceList = new LinearLayout(this);
        deviceList.setOrientation(LinearLayout.VERTICAL);
        card.addView(deviceList);

        autoConnectCheck = new CheckBox(this);
        autoConnectCheck.setText("记住此设备，启动时自动连接");
        autoConnectCheck.setTextColor(TEXT);
        autoConnectCheck.setButtonTintList(ColorStateList.valueOf(AMBER));
        autoConnectCheck.setChecked(prefs.getBoolean(KEY_AUTO, true));
        autoConnectCheck.setOnCheckedChangeListener((buttonView, isChecked) ->
                prefs.edit().putBoolean(KEY_AUTO, isChecked).apply());
        card.addView(autoConnectCheck);

        forgetSavedBtn = button("忘记记住的设备 / PIN", false);
        forgetSavedBtn.setOnClickListener(v -> forgetSavedDevice());
        addFullWidthButton(card, forgetSavedBtn);

        stopScanBtn = button("停止扫描", false);
        stopScanBtn.setEnabled(false);
        stopScanBtn.setOnClickListener(v -> stopScan());

        disconnectBtn = button("断开连接", false);
        disconnectBtn.setEnabled(false);
        disconnectBtn.setOnClickListener(v -> disconnectGatt());

        addButtonRow(card, stopScanBtn, disconnectBtn);
    }

    private void buildWifiCard() {
        LinearLayout card = card("WiFi 配网");
        addText(card, "只支持 2.4 GHz。密码只写入时钟 NVS，不会上传。", 12, MUTED, false);

        wifiState = valueText();
        wifiSsid = valueText();
        wifiIp = valueText();
        wifiRssi = valueText();
        addRow(card, "状态", wifiState);
        addRow(card, "SSID", wifiSsid);
        addRow(card, "IP", wifiIp);
        addRow(card, "信号", wifiRssi);

        scanWifiBtn = button("扫描附近 WiFi", false);
        scanWifiBtn.setOnClickListener(v -> scanWifi());

        wifiList = new LinearLayout(this);
        wifiList.setOrientation(LinearLayout.VERTICAL);
        card.addView(wifiList);

        ssidInput = edit("WiFi 名称 (SSID)", InputType.TYPE_CLASS_TEXT);
        passInput = edit("密码（开放网络留空）", InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        card.addView(ssidInput);
        card.addView(passInput);

        saveWifiBtn = button("保存并连接", true);
        saveWifiBtn.setOnClickListener(v -> saveWifi());
        forgetWifiBtn = button("忘记 WiFi", false);
        forgetWifiBtn.setOnClickListener(v -> forgetWifi());
        addButtonRow(card, scanWifiBtn, saveWifiBtn);
        addFullWidthButton(card, forgetWifiBtn);
    }

    private void buildClockCard() {
        LinearLayout card = card("时钟");
        timeSource = valueText();
        syncAge = valueText();
        deviceTime = valueText();
        fwText = valueText();
        addRow(card, "时间来源", timeSource);
        addRow(card, "上次校时", syncAge);
        addRow(card, "设备时间", deviceTime);
        addRow(card, "固件", fwText);

        syncBtn = button("立即 NTP 校时", true);
        syncBtn.setOnClickListener(v -> syncNow());
        phoneTimeBtn = button("用手机时间校准", false);
        phoneTimeBtn.setOnClickListener(v -> setPhoneTime());
        addButtonRow(card, syncBtn, phoneTimeBtn);

        addText(card, "时区", 12, MUTED, false);
        tzSpinner = new Spinner(this);
        List<String> zones = new ArrayList<>();
        int count = (840 + 720) / 15 + 1;
        tzValues = new int[count];
        for (int i = 0; i < count; i++) {
            int minutes = -720 + i * 15;
            tzValues[i] = minutes;
            zones.add(formatTimezone(minutes) + (minutes == 480 ? " · 中国" : ""));
        }
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, zones);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        tzSpinner.setAdapter(adapter);
        tzSpinner.setSelection(indexForTz(480));
        tzSpinner.setBackgroundTintList(ColorStateList.valueOf(AMBER));
        card.addView(tzSpinner);

        ntpSpinner = new Spinner(this);
        List<String> ntpOptions = new ArrayList<>();
        ntpOptions.add("常用公共 NTP（点选填入）");
        Collections.addAll(ntpOptions, NTP_SERVERS);
        ArrayAdapter<String> ntpAdapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, ntpOptions);
        ntpAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        ntpSpinner.setAdapter(ntpAdapter);
        ntpSpinner.setBackgroundTintList(ColorStateList.valueOf(AMBER));
        card.addView(ntpSpinner);

        ntpInput = edit("NTP 服务器", InputType.TYPE_CLASS_TEXT);
        card.addView(ntpInput);
        ntpSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (position > 0 && ntpInput != null) {
                    ntpInput.setText(NTP_SERVERS[position - 1]);
                }
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });
        saveTimeBtn = button("保存时区 / NTP", false);
        saveTimeBtn.setOnClickListener(v -> saveTimeConfig());
        addFullWidthButton(card, saveTimeBtn);
    }

    private void buildDisplayCard() {
        LinearLayout card = card("显示");
        addText(card, "8 组布局：H H _ M M _ S S。第 3、6 组保持熄灭。", 12, MUTED, false);

        patternInput = edit("8 位测试图案，如 01234567 或 12_34_56", InputType.TYPE_CLASS_TEXT);
        patternInput.setText("01234567");
        card.addView(patternInput);

        showPatternBtn = button("显示图案", false);
        showPatternBtn.setOnClickListener(v -> showPattern());
        cycleBtn = button("循环 0-9", false);
        cycleBtn.setOnClickListener(v -> cycleTest());
        normalBtn = button("恢复正常", true);
        normalBtn.setOnClickListener(v -> normalDisplay());
        addButtonRow(card, showPatternBtn, cycleBtn, normalBtn);

        nightCheck = new CheckBox(this);
        nightCheck.setText("夜间关闭");
        nightCheck.setTextColor(TEXT);
        nightCheck.setButtonTintList(ColorStateList.valueOf(AMBER));
        card.addView(nightCheck);

        nightStartInput = edit("开始 23:00", InputType.TYPE_CLASS_TEXT);
        nightStartInput.setText("23:00");
        nightEndInput = edit("结束 07:00", InputType.TYPE_CLASS_TEXT);
        nightEndInput.setText("07:00");
        card.addView(nightStartInput);
        card.addView(nightEndInput);

        saveNightBtn = button("保存夜间设置", false);
        saveNightBtn.setOnClickListener(v -> saveNight());
        addFullWidthButton(card, saveNightBtn);
    }

    private CheckBox checkBox(String label, boolean checked) {
        CheckBox box = new CheckBox(this);
        box.setText(label);
        box.setTextColor(TEXT);
        box.setButtonTintList(ColorStateList.valueOf(AMBER));
        box.setChecked(checked);
        return box;
    }

    private void buildTouchCard() {
        LinearLayout card = card("触摸 / 环境");
        addText(card, "TTP223：OUT → GPIO7，VCC/GND 接 3.3V。"
                + "天气：联网后按公网 IP 定位，再请求 Open-Meteo；不需要外接温湿度传感器。",
                12, MUTED, false);
        addText(card, "单击：日期 → 温湿度/空气 → 时间；长按：手动触发乱码动画。",
                12, MUTED, false);
        addText(card, "默认值：触摸开、高电平有效、长按 800ms、返回 15s、"
                + "整点乱码开、传感器开、偏移 0。", 11, MUTED, false);

        touchEnabledCheck = checkBox("启用 TTP223 触摸", true);
        touchActiveHighCheck = checkBox("TTP223 输出高电平有效", true);
        hourlyGlitchCheck = checkBox("整点乱码动画（2 秒）", true);
        sensorEnabledCheck = checkBox("启用天气（IP 定位 + Open-Meteo）", true);
        card.addView(touchEnabledCheck);
        card.addView(touchActiveHighCheck);
        card.addView(hourlyGlitchCheck);
        card.addView(sensorEnabledCheck);

        longPressInput = edit("长按阈值 ms（200–5000）", InputType.TYPE_CLASS_NUMBER);
        screenTimeoutInput = edit("自动返回时间秒数（3–300）", InputType.TYPE_CLASS_NUMBER);
        glitchDurationInput = edit("乱码持续 ms（500–10000）", InputType.TYPE_CLASS_NUMBER);
        weatherRefreshInput = edit("天气刷新分钟（10–180）", InputType.TYPE_CLASS_NUMBER);
        tempOffsetInput = edit("温度偏移 °C（-20–20）", InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_SIGNED);
        humidityOffsetInput = edit("湿度偏移 %（-30–30）", InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_SIGNED);
        aqiOffsetInput = edit("空气指数偏移（-50–50）", InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_FLAG_SIGNED);
        longPressInput.setText("800");
        screenTimeoutInput.setText("15");
        glitchDurationInput.setText("2000");
        weatherRefreshInput.setText("30");
        tempOffsetInput.setText("0");
        humidityOffsetInput.setText("0");
        aqiOffsetInput.setText("0");
        card.addView(longPressInput);
        card.addView(screenTimeoutInput);
        card.addView(glitchDurationInput);
        card.addView(weatherRefreshInput);
        card.addView(tempOffsetInput);
        card.addView(humidityOffsetInput);
        card.addView(aqiOffsetInput);

        Button save = button("保存触摸 / 环境设置", true);
        save.setOnClickListener(v -> saveInteraction());
        addFullWidthButton(card, save);

        Button defaults = button("恢复默认值", false);
        defaults.setOnClickListener(v -> applyTouchDefaults());
        addFullWidthButton(card, defaults);
    }

    private void applyTouchDefaults() {
        touchEnabledCheck.setChecked(true);
        touchActiveHighCheck.setChecked(true);
        hourlyGlitchCheck.setChecked(true);
        sensorEnabledCheck.setChecked(true);
        longPressInput.setText("800");
        screenTimeoutInput.setText("15");
        glitchDurationInput.setText("2000");
        weatherRefreshInput.setText("30");
        tempOffsetInput.setText("0");
        humidityOffsetInput.setText("0");
        aqiOffsetInput.setText("0");
        saveInteraction();
    }

    private int intValue(EditText input, int fallback) {
        try {
            return Integer.parseInt(input.getText().toString().trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private void saveInteraction() {
        if (!requireReady()) return;
        JSONObject params = new JSONObject();
        try {
            params.put("touch_enabled", touchEnabledCheck.isChecked());
            params.put("touch_active_high", touchActiveHighCheck.isChecked());
            params.put("long_press_ms", intValue(longPressInput, 800));
            params.put("screen_timeout_sec", intValue(screenTimeoutInput, 15));
            params.put("hourly_glitch", hourlyGlitchCheck.isChecked());
            params.put("glitch_duration_ms", intValue(glitchDurationInput, 2000));
            params.put("sensor_enabled", sensorEnabledCheck.isChecked());
            params.put("weather_refresh_min", intValue(weatherRefreshInput, 30));
            params.put("temp_offset_c", intValue(tempOffsetInput, 0));
            params.put("humidity_offset", intValue(humidityOffsetInput, 0));
            params.put("aqi_offset", intValue(aqiOffsetInput, 0));
        } catch (JSONException e) {
            return;
        }
        send("config.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("触摸 / 环境设置已保存");
                refreshConfig();
                refreshStatus();
            }

            @Override
            public void onError(String error) {
                toast("保存失败：" + friendly(error));
            }
        });
    }

    private void buildCalibrationCard() {
        LinearLayout card = card("校准");
        calHint = text("未校准：建议先完成数字 → LED 校准。", 12, MUTED, false);
        card.addView(calHint);
        addText(card, "每块板有 10 颗 LED，对应 0-9 十层亚克力。校准结果写入 NVS。",
                12, MUTED, false);

        calDigitBtn = button("数字 → LED 校准", true);
        calDigitBtn.setOnClickListener(v -> startDigitCalibration());
        calBoardBtn = button("板序校准", false);
        calBoardBtn.setOnClickListener(v -> startBoardCalibration());
        addButtonRow(card, calDigitBtn, calBoardBtn);
    }

    private View themeSwatch(int color, EditText target) {
        View view = new View(this);
        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(8));
        background.setColor(color | 0xFF000000);
        background.setStroke(dp(2), blend(color, 0xFFFFFFFF, 0.3f));
        view.setBackground(background);
        view.setContentDescription(String.format(Locale.US, "#%06X", color & 0xFFFFFF));
        view.setOnClickListener(v -> {
            target.setText(String.format(Locale.US, "#%06X", color & 0xFFFFFF));
            toast("已填入颜色，点“应用主题”生效");
        });
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(38), dp(38));
        params.rightMargin = dp(8);
        view.setLayoutParams(params);
        return view;
    }

    private void buildAdvancedCard() {
        LinearLayout card = card("高级");

        addText(card, "软件更新", 13, MUTED, false);
        updateStatus = valueText();
        updateStatus.setText("APP " + currentAppVersionName()
                + (currentFirmwareVersion().isEmpty() ? "" : " · 固件 " + currentFirmwareVersion()));
        card.addView(updateStatus);
        Button checkUpdate = button("检查更新", true);
        checkUpdate.setOnClickListener(v -> checkForUpdates(true));
        Button openShare = button("打开分享页", false);
        openShare.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(GITHUB_RELEASES_PAGE)));
            } catch (Exception e) {
                toast("无法打开浏览器");
            }
        });
        addButtonRow(card, checkUpdate, openShare);
        addText(card, "GitHub Releases 需包含 update.json、APP APK 和固件 -app.bin。",
                11, MUTED, false);

        addText(card, "App 主题（文本 / 输入框 / 勾选 / 按钮 / 背景）",
                12, MUTED, false);
        themeAccentInput = edit("主题色 #FF9A4D", InputType.TYPE_CLASS_TEXT);
        themeAccentInput.setText(String.format(Locale.US, "#%06X", themeAccentColor & 0xFFFFFF));
        themeBgInput = edit("背景色 #0B0D10", InputType.TYPE_CLASS_TEXT);
        themeBgInput.setText(String.format(Locale.US, "#%06X", themeBgColor & 0xFFFFFF));
        card.addView(themeAccentInput);
        card.addView(themeBgInput);

        LinearLayout accentRow = new LinearLayout(this);
        accentRow.setOrientation(LinearLayout.HORIZONTAL);
        int[] accents = {0xFFFF9A4D, 0xFF5EE0FF, 0xFF7CFF9B, 0xFFC08BFF, 0xFFFF7AB6};
        for (int color : accents) accentRow.addView(themeSwatch(color, themeAccentInput));
        card.addView(accentRow);

        LinearLayout bgRow = new LinearLayout(this);
        bgRow.setOrientation(LinearLayout.HORIZONTAL);
        int[] backgrounds = {0xFF0B0D10, 0xFF101826, 0xFF17111F, 0xFFF2EEE6};
        for (int color : backgrounds) bgRow.addView(themeSwatch(color, themeBgInput));
        card.addView(bgRow);

        Button applyTheme = button("应用主题", true);
        applyTheme.setOnClickListener(v -> applyThemeSettings());
        Button defaultTheme = button("恢复默认主题", false);
        defaultTheme.setOnClickListener(v -> resetThemeSettings());
        addButtonRow(card, applyTheme, defaultTheme);

        newPinInput = edit("新的 6 位 PIN", InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        newPinInput.setFilters(new InputFilter[]{new InputFilter.LengthFilter(6)});
        card.addView(newPinInput);
        changePinBtn = button("修改 PIN", false);
        changePinBtn.setOnClickListener(v -> changePin());
        addFullWidthButton(card, changePinBtn);

        deviceNameInput = edit("蓝牙名称（留空恢复默认）", InputType.TYPE_CLASS_TEXT);
        card.addView(deviceNameInput);
        saveNameBtn = button("保存名称（重启生效）", false);
        saveNameBtn.setOnClickListener(v -> saveDeviceName());
        addFullWidthButton(card, saveNameBtn);

        rebootBtn = button("重启时钟", false);
        rebootBtn.setOnClickListener(v -> rebootClock());
        factoryBtn = button("恢复出厂设置", false);
        factoryBtn.setOnClickListener(v -> factoryReset());
        addButtonRow(card, rebootBtn, factoryBtn);

        addText(card, "日志", 12, MUTED, false);
        int logBg = blend(BG, 0xFF000000, 0.35f);
        logText = text("", 10, contrastText(logBg), false);
        logText.setTypeface(Typeface.MONOSPACE);
        logText.setTextIsSelectable(true);
        logText.setBackgroundColor(logBg);
        logText.setPadding(dp(8), dp(8), dp(8), dp(8));
        logText.setMinLines(6);
        logText.setMaxLines(14);
        card.addView(logText);
    }

    private String formatTimezone(int minutes) {
        String sign = minutes >= 0 ? "+" : "-";
        int abs = Math.abs(minutes);
        return String.format(Locale.US, "UTC%s%02d:%02d", sign, abs / 60, abs % 60);
    }

    private int indexForTz(int minutes) {
        for (int i = 0; i < tzValues.length; i++) {
            if (tzValues[i] == minutes) return i;
        }
        return 0;
    }

    private int selectedTz() {
        int position = tzSpinner.getSelectedItemPosition();
        if (position < 0 || position >= tzValues.length) return 480;
        return tzValues[position];
    }

    // ---------------------------------------------------------------------
    // Permissions / scanning / connection
    // ---------------------------------------------------------------------

    private boolean hasBlePermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            return checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                    && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestBlePermissions() {
        List<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) {
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_SCAN);
            }
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_CONNECT);
            }
        } else if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (!needed.isEmpty()) {
            requestPermissions(needed.toArray(new String[0]), REQ_PERMS);
        }
    }

    private void startScan() {
        if (btAdapter == null) {
            toast("此手机不支持蓝牙 BLE");
            return;
        }
        if (!hasBlePermissions()) {
            requestBlePermissions();
            toast("请先允许蓝牙权限");
            return;
        }
        if (!btAdapter.isEnabled()) {
            try {
                startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQ_ENABLE_BT);
            } catch (SecurityException e) {
                toast("请手动打开手机蓝牙");
            }
            return;
        }
        if (connected) {
            toast("已连接时钟，请先断开");
            return;
        }

        scanner = btAdapter.getBluetoothLeScanner();
        if (scanner == null) {
            toast("无法启动 BLE 扫描");
            return;
        }

        foundDevices.clear();
        foundDeviceNames.clear();
        foundDeviceRssi.clear();
        if (deviceList != null) {
            deviceList.removeAllViews();
            addText(deviceList, "扫描中…", 12, MUTED, false);
        }

        ScanFilter filter = new ScanFilter.Builder()
                .setServiceUuid(new ParcelUuid(SERVICE_UUID))
                .build();
        ScanSettings settings = new ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                .build();

        scanning = true;
        scanBtBtn.setEnabled(false);
        scanBtBtn.setText("扫描中…");
        setStopScanEnabled(true);
        handler.removeCallbacks(stopScanRunnable);
        handler.postDelayed(stopScanRunnable, 12000);

        try {
            scanner.startScan(Collections.singletonList(filter), settings, scanCallback);
            appendLog("开始 BLE 扫描");
        } catch (SecurityException e) {
            scanning = false;
            scanBtBtn.setEnabled(true);
            scanBtBtn.setText("扫描蓝牙");
            setStopScanEnabled(false);
            toast("没有蓝牙扫描权限");
        }
    }

    private void stopScan() {
        handler.removeCallbacks(stopScanRunnable);
        if (scanner != null && scanning) {
            try {
                scanner.stopScan(scanCallback);
            } catch (SecurityException ignored) {
                // permission revoked while scanning
            }
        }
        scanning = false;
        scanBtBtn.setEnabled(true);
        scanBtBtn.setText("扫描蓝牙");
        setStopScanEnabled(false);
    }

    private void setStopScanEnabled(boolean enabled) {
        if (stopScanBtn != null) stopScanBtn.setEnabled(enabled);
    }

    private void setDisconnectEnabled(boolean enabled) {
        if (disconnectBtn != null) disconnectBtn.setEnabled(enabled);
    }

    private void addDeviceButton(BluetoothDevice device, String name, int rssi) {
        if (!scanning || deviceList == null) return;
        appendDeviceButton(device, name, rssi);
    }

    private void appendDeviceButton(BluetoothDevice device, String name, int rssi) {
        if (deviceList == null) return;
        if (deviceList.getChildCount() == 1 && deviceList.getChildAt(0) instanceof TextView) {
            deviceList.removeAllViews();
        }

        Button item = button(name + "\n" + device.getAddress() + "   " + rssi + " dBm", false);
        item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        item.setAllCaps(false);
        item.setSingleLine(false);
        item.setMaxLines(2);
        item.setOnClickListener(v -> connectTo(device));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(6);
        deviceList.addView(item, params);
    }

    private void renderDeviceList() {
        if (deviceList == null) return;
        deviceList.removeAllViews();
        if (foundDevices.isEmpty()) {
            deviceList.addView(text("未发现设备，点“返回”后重新扫描。", 12, MUTED, false));
            return;
        }
        for (Map.Entry<String, BluetoothDevice> entry : foundDevices.entrySet()) {
            final String key = entry.getKey();
            final BluetoothDevice device = entry.getValue();
            final String name = foundDeviceNames.containsKey(key)
                    ? foundDeviceNames.get(key) : key;
            final int rssi = foundDeviceRssi.containsKey(key) ? foundDeviceRssi.get(key) : 0;
            appendDeviceButton(device, name, rssi);
        }
    }

    private void connectTo(BluetoothDevice device) {
        if (!hasBlePermissions()) {
            requestBlePermissions();
            return;
        }
        stopScan();
        disconnectGatt();
        connectionAttempts = 0;
        lastDeviceAddress = device.getAddress();
        try {
            connectedDeviceName = device.getName();
        } catch (SecurityException e) {
            connectedDeviceName = "";
        }
        if (connectedDeviceName == null) connectedDeviceName = "";

        try {
            if (device.getBondState() == BluetoothDevice.BOND_BONDED) {
                toast("系统里已配对该设备；若报 133/密钥错误，请取消配对后重连");
            }
        } catch (SecurityException ignored) {
            // permission is checked above
        }

        connText.setText("准备连接…");
        connText.setTextColor(AMBER);
        appendLog("准备连接 " + lastDeviceAddress);
        // Let the scanner stop before opening a GATT connection.  Doing both
        // back-to-back is another common cause of Android status 133.
        handler.postDelayed(() -> doConnect(lastDeviceAddress), 400);
    }

    private void maybeAutoConnect() {
        if (autoConnectAttempted || connected || scanning) return;
        if (prefs == null || !prefs.getBoolean(KEY_AUTO, true)) return;

        final String address = prefs.getString(KEY_ADDRESS, "");
        final String pin = prefs.getString(KEY_PIN, "");
        if (address.isEmpty() || pin.isEmpty()) return;
        if (!hasBlePermissions()) {
            requestBlePermissions();
            return;
        }
        if (btAdapter == null || !btAdapter.isEnabled()) return;

        autoConnectAttempted = true;
        lastDeviceAddress = address;
        connectedDeviceName = prefs.getString(KEY_NAME, "");
        connText.setText("正在自动连接上次设备…");
        connText.setTextColor(AMBER);
        appendLog("自动连接 " + address);
        handler.postDelayed(() -> doConnect(address), 700);
    }

    private void rememberDevice(String pin) {
        if (prefs == null || pin == null || pin.length() != 6) return;
        String address = lastDeviceAddress;
        if (address == null) address = "";
        String name = connectedDeviceName == null ? "" : connectedDeviceName;
        prefs.edit()
                .putString(KEY_PIN, pin)
                .putString(KEY_ADDRESS, address)
                .putString(KEY_NAME, name)
                .putBoolean(KEY_AUTO, autoConnectCheck == null || autoConnectCheck.isChecked())
                .apply();
        appendLog("已记住设备 " + (name.isEmpty() ? address : name));
    }

    private void forgetSavedDevice() {
        if (prefs == null) return;
        prefs.edit()
                .remove(KEY_PIN)
                .remove(KEY_ADDRESS)
                .remove(KEY_NAME)
                .apply();
        autoConnectAttempted = false;
        toast("已忘记记住的设备/PIN");
    }

    private boolean isSavedDevice() {
        if (prefs == null || lastDeviceAddress == null) return false;
        return lastDeviceAddress.equalsIgnoreCase(prefs.getString(KEY_ADDRESS, ""));
    }

    private void doConnect(String address) {
        if (isFinishing() || isDestroyed() || address == null) return;
        if (!hasBlePermissions()) {
            requestBlePermissions();
            return;
        }
        try {
            BluetoothDevice device = btAdapter.getRemoteDevice(address);
            BluetoothGatt newGatt = device.connectGatt(this, false, gattCallback,
                    BluetoothDevice.TRANSPORT_LE);
            if (newGatt == null) {
                toast("无法建立 GATT 连接");
                return;
            }
            gatt = newGatt;
            connText.setText("连接中…");
            connText.setTextColor(AMBER);
            appendLog("connectGatt " + address);
        } catch (SecurityException e) {
            toast("没有蓝牙连接权限");
        } catch (IllegalArgumentException e) {
            toast("无效的蓝牙地址：" + address);
        }
    }

    private void disconnectGatt() {
        connected = false;
        servicesReady = false;
        authenticated = false;
        authAttempts = 0;
        connectionAttempts = 0;
        lastDeviceAddress = null;
        writing = false;
        writeQueue.clear();
        rxBuffer.setLength(0);
        rxChar = null;
        txChar = null;
        if (gatt != null) {
            try {
                gatt.disconnect();
                gatt.close();
            } catch (Exception ignored) {
                // already closed
            }
            gatt = null;
        }
        connText.setText("未连接");
        connText.setTextColor(MUTED);
        setDisconnectEnabled(false);
        scanBtBtn.setEnabled(true);
        scanBtBtn.setText("扫描蓝牙");
        for (Callback callback : pending.values()) {
            callback.onError("连接已断开");
        }
        pending.clear();
    }

    private void onGattDisconnected() {
        connected = false;
        servicesReady = false;
        authenticated = false;
        authAttempts = 0;
        handler.removeCallbacks(pairPoll);
        pairPin = "";
        if (pairDialog != null) {
            pairDialog.dismiss();
            pairDialog = null;
        }
        writing = false;
        writeQueue.clear();
        rxBuffer.setLength(0);
        rxChar = null;
        txChar = null;
        if (gatt != null) {
            try {
                gatt.close();
            } catch (Exception ignored) {
                // already closed
            }
            gatt = null;
        }
        connText.setText("连接已断开");
        connText.setTextColor(MUTED);
        if (clockSub != null) clockSub.setText("未连接");
        if (envSummary != null) envSummary.setText("等待天气");
        setDisconnectEnabled(false);
        scanBtBtn.setEnabled(true);
        scanBtBtn.setText("扫描蓝牙");
        for (Callback callback : pending.values()) {
            callback.onError("连接已断开");
        }
        pending.clear();
    }

    // ---------------------------------------------------------------------
    // BLE protocol
    // ---------------------------------------------------------------------

    private void sendHello() {
        send("hello", null, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                final boolean wasUpdating = firmwareUpdatePending;
                final String oldTarget = targetFirmwareVersion;
                infoJson = data;
                firmwareUpdatePending = false;
                targetFirmwareVersion = "";
                if (wasUpdating) {
                    String nowFw = data != null ? data.optString("fw", "") : "";
                    if (!oldTarget.isEmpty() && compareVersion(nowFw, oldTarget) >= 0) {
                        firmwareReconnectAttempts = 0;
                        finishUpgradeNotification(true, "已升级到 " + nowFw);
                        runOnUiThread(() -> toast("固件升级完成：" + nowFw));
                    } else if (!oldTarget.isEmpty() && firmwareReconnectAttempts < 3) {
                        // The device may have rebooted but not finished the OTA yet.
                        firmwareReconnectAttempts++;
                        firmwareUpdatePending = true;
                        targetFirmwareVersion = oldTarget;
                        postUpgradeNotification(oldTarget);
                        runOnUiThread(() -> toast("固件尚未更新，继续等待升级完成…"));
                        handler.postDelayed(() -> {
                            if (!connected && lastDeviceAddress != null) {
                                doConnect(lastDeviceAddress);
                            }
                        }, 30000);
                    } else {
                        firmwareReconnectAttempts = 0;
                        finishUpgradeNotification(false,
                                "当前 " + (nowFw.isEmpty() ? "未知" : nowFw)
                                        + "，目标 " + oldTarget);
                    }
                }
                if (updateManifest != null) {
                    runOnUiThread(() -> handleUpdateManifest(updateManifest, false));
                }
                runOnUiThread(() -> {
                    String name = data != null ? data.optString("name", "GlowClock") : "GlowClock";
                    connText.setText("已连接 · " + name);
                    connText.setTextColor(GREEN);
                    if (fwText != null) {
                        fwText.setText("FW " + (data != null ? data.optString("fw", "—") : "—"));
                    }
                    boolean authRequired = data == null || data.optBoolean("auth_required", true);
                    boolean already = data != null && data.optBoolean("authenticated", false);
                    if (data != null && !data.optString("name", "").isEmpty()) {
                        connectedDeviceName = data.optString("name", connectedDeviceName);
                    }
                    if (authRequired && !already) {
                        if (data != null && data.has("paired") && !data.optBoolean("paired", true)) {
                            startPairing();
                        } else {
                            String savedPin = isSavedDevice() ? prefs.getString(KEY_PIN, "") : "";
                            if (!savedPin.isEmpty()) {
                                appendLog("使用记住的 PIN 自动解锁");
                                sendAuth(savedPin, true);
                            } else {
                                promptPin();
                            }
                        }
                    } else {
                        authenticated = true;
                        refreshAll();
                    }
                });
            }

            @Override
            public void onError(String error) {
                toast("连接初始化失败：" + friendly(error));
            }
        });
    }

    private final Runnable pairPoll = new Runnable() {
        @Override
        public void run() {
            if (!connected || pairDialog == null || pairPin.isEmpty()) return;
            send("pair.status", null, new Callback() {
                @Override
                public void onResponse(JSONObject data) {
                    if (data != null && data.optBoolean("paired", false)) {
                        String pin = pairPin;
                        pairPin = "";
                        if (pairDialog != null) {
                            pairDialog.dismiss();
                            pairDialog = null;
                        }
                        sendAuth(pin, false);
                    } else {
                        handler.postDelayed(pairPoll, 1000);
                    }
                }

                @Override
                public void onError(String error) {
                    handler.postDelayed(pairPoll, 1500);
                }
            });
        }
    };

    private void startPairing() {
        if (pairDialog != null) return;
        pairPin = String.format(Locale.US, "%06d", 100000 + new java.util.Random().nextInt(900000));
        final String shownPin = pairPin;
        pairDialog = new AlertDialog.Builder(this,
                android.R.style.Theme_Material_Light_Dialog_Alert)
                .setTitle("首次配对")
                .setMessage("时钟会显示 PIN：\n\n" + shownPin
                        + "\n\n请点击时钟的触摸按键完成配对。")
                .setNegativeButton("取消", (d, w) -> {
                    pairDialog = null;
                    pairPin = "";
                    disconnectGatt();
                })
                .setCancelable(false)
                .create();
        pairDialog.show();
        JSONObject params = new JSONObject();
        try {
            params.put("pin", shownPin);
        } catch (JSONException e) {
            return;
        }
        send("pair.push", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                appendLog("等待触摸确认配对");
                handler.postDelayed(pairPoll, 800);
            }

            @Override
            public void onError(String error) {
                toast("开始配对失败：" + friendly(error));
                if (pairDialog != null) {
                    pairDialog.dismiss();
                    pairDialog = null;
                }
                disconnectGatt();
            }
        });
    }

    private void promptPin() {
        if (isFinishing() || isDestroyed()) return;
        if (authAttempts >= 3) {
            toast("PIN 错误次数过多，已断开");
            disconnectGatt();
            return;
        }

        final EditText input = edit("6 位数字", InputType.TYPE_CLASS_NUMBER
                | InputType.TYPE_NUMBER_VARIATION_PASSWORD);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(6)});
        String remembered = prefs.getString(KEY_PIN, "");
        if (!remembered.isEmpty()) {
            input.setText(remembered);
            input.setSelection(remembered.length());
        }

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("输入配对 PIN")
                .setMessage("已配对设备请输入当前 PIN。首次配对请重新连接，由手机推送 PIN 并在时钟上点击触摸按键。")
                .setView(input)
                .setPositiveButton("解锁", null)
                .setNegativeButton("取消", (d, w) -> disconnectGatt())
                .create();

        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(v -> {
                    String pin = input.getText().toString().trim();
                    if (!pin.matches("\\d{6}")) {
                        toast("请输入 6 位数字 PIN");
                        return;
                    }
                    dialog.dismiss();
                    sendAuth(pin);
                }));
        dialog.show();
    }

    private void sendAuth(String pin) {
        sendAuth(pin, false);
    }

    private void sendAuth(String pin, boolean automatic) {
        JSONObject params = new JSONObject();
        try {
            params.put("pin", pin);
        } catch (JSONException e) {
            return;
        }
        send("auth", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                authenticated = true;
                authAttempts = 0;
                rememberDevice(pin);
                toast("已解锁");
                refreshAll();
            }

            @Override
            public void onError(String error) {
                authAttempts++;
                if (automatic) {
                    // Stored PIN no longer matches (clock was reset or PIN changed).
                    prefs.edit().remove(KEY_PIN).apply();
                    toast("记住的 PIN 已失效，请重新输入");
                    promptPin();
                    return;
                }
                toast("解锁失败：" + friendly(error));
                if (authAttempts < 3) {
                    promptPin();
                } else {
                    disconnectGatt();
                }
            }
        });
    }

    private int send(String command, JSONObject params, Callback callback) {
        if (!connected) {
            if (callback != null) callback.onError("蓝牙未连接");
            return -1;
        }

        final int id = nextId++;
        try {
            JSONObject payload = new JSONObject();
            payload.put("id", id);
            payload.put("cmd", command);
            if (params != null) {
                Iterator<String> keys = params.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    payload.put(key, params.get(key));
                }
            }

            if (callback != null) {
                pending.put(id, callback);
                handler.postDelayed(() -> {
                    Callback late = pending.remove(id);
                    if (late != null) late.onError("命令超时");
                }, 20000);
            }

            byte[] data = (payload.toString() + "\n").getBytes(StandardCharsets.UTF_8);
            for (int offset = 0; offset < data.length; offset += CHUNK) {
                int length = Math.min(CHUNK, data.length - offset);
                writeQueue.add(Arrays.copyOfRange(data, offset, offset + length));
            }
            appendLog("→ " + command);
            writeNext();
            return id;
        } catch (JSONException e) {
            if (callback != null) callback.onError("JSON 构造失败");
            return -1;
        }
    }

    private void writeNext() {
        if (writing || gatt == null || rxChar == null || writeQueue.isEmpty()) return;
        writing = true;
        byte[] chunk = writeQueue.poll();
        if (chunk == null) {
            writing = false;
            return;
        }
        rxChar.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
        rxChar.setValue(chunk);
        if (!gatt.writeCharacteristic(rxChar)) {
            writing = false;
            writeQueue.clear();
            toast("BLE 写入失败");
            for (Callback callback : pending.values()) callback.onError("BLE 写入失败");
            pending.clear();
        }
    }

    private void handleNotification(byte[] value) {
        if (value == null) return;
        rxBuffer.append(new String(value, StandardCharsets.UTF_8));

        int newline;
        while ((newline = rxBuffer.indexOf("\n")) >= 0) {
            final String line = rxBuffer.substring(0, newline).trim();
            rxBuffer.delete(0, newline + 1);
            if (!line.isEmpty()) {
                runOnUiThread(() -> handleLine(line));
            }
        }
        if (rxBuffer.length() > 32768) rxBuffer.setLength(0);
    }

    private void handleLine(String line) {
        JSONObject message;
        try {
            message = new JSONObject(line);
        } catch (JSONException e) {
            appendLog("! 收到非 JSON 数据");
            return;
        }

        if (message.has("id")) {
            int id = message.optInt("id", -1);
            Callback callback = pending.remove(id);
            if (callback == null) return;
            if (message.optBoolean("ok", false)) {
                callback.onResponse(message.optJSONObject("data"));
            } else {
                String error = message.optString("message", message.optString("error", "命令失败"));
                callback.onError(error);
            }
            return;
        }

        String event = message.optString("event", "");
        appendLog("← " + event);
        if ("wifi.scan".equals(event)) {
            renderWifiList(message.optJSONArray("networks"));
        } else if ("wifi".equals(event)) {
            if (message.optBoolean("connected", false)) {
                toast("WiFi 已连接");
            } else if ("failed".equals(message.optString("state")) || "no_ssid".equals(message.optString("state"))) {
                toast("WiFi 连接失败");
            }
            scheduleRefresh();
        } else if ("time".equals(event)) {
            if (message.optBoolean("synced", false)) toast("已完成 NTP 校时");
            scheduleRefresh();
        }
    }

    private void scheduleRefresh() {
        handler.removeCallbacks(refreshRunnable);
        handler.postDelayed(refreshRunnable, 400);
    }

    private void refreshAll() {
        refreshStatus();
        refreshConfig();
    }

    private void refreshStatus() {
        if (!connected || !authenticated) return;
        send("status", null, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                statusJson = data;
                runOnUiThread(MainActivity.this::updateStatusUi);
            }

            @Override
            public void onError(String error) {
                appendLog("状态读取失败：" + error);
            }
        });
    }

    private void refreshConfig() {
        if (!connected || !authenticated) return;
        send("config.get", null, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                configJson = data;
                runOnUiThread(MainActivity.this::updateConfigUi);
            }

            @Override
            public void onError(String error) {
                appendLog("配置读取失败：" + error);
            }
        });
    }

    private void updateStatusUi() {
        if (statusJson == null) return;

        JSONObject wifi = statusJson.optJSONObject("wifi");
        if (wifi != null) {
            final String state = wifiStateLabel(wifi.optString("state", ""));
            final String ssid = wifi.optString("ssid", "");
            final String ip = wifi.optString("ip", "");
            if (wifiSummary != null) {
                wifiSummary.setText(state + (ssid.isEmpty() ? "" : " · " + ssid)
                        + (ip.isEmpty() ? "" : " · " + ip));
            }
            if (wifiState != null) {
                wifiState.setText(state);
                wifiSsid.setText(ssid.isEmpty() ? "—" : ssid);
                wifiIp.setText(ip.isEmpty() ? "—" : ip);
                wifiRssi.setText(wifi.optBoolean("connected", false)
                        ? wifi.optInt("rssi", -127) + " dBm" : "—");
            }
        }

        JSONObject time = statusJson.optJSONObject("time");
        if (time != null) {
            boolean synced = time.optBoolean("synced", false);
            if (synced) {
                clockEpoch = time.optLong("epoch", 0);
                clockTz = time.optInt("tz_offset_min", 480);
                clockBaseRealtime = SystemClock.elapsedRealtime();
                String local = time.optString("local", "");
                String date = local.length() >= 10 ? local.substring(0, 10) : "";
                if (clockSub != null) {
                    clockSub.setText(date + " · " + sourceLabel(time.optString("source", "")));
                }
                if (deviceTime != null) deviceTime.setText(local.isEmpty() ? "—" : local);
                updateClockNow();
            } else {
                clockEpoch = 0;
                if (clockText != null) clockText.setText("--:--:--");
                if (clockSub != null) clockSub.setText("等待联网校时");
                if (deviceTime != null) deviceTime.setText("—");
            }
            if (timeSource != null) {
                timeSource.setText(sourceLabel(time.optString("source", "")));
            }
            int age = time.optInt("sync_age_sec", 0);
            if (syncAge != null) {
                if (synced && age >= 0) {
                    syncAge.setText(age < 90 ? age + " 秒前" : (age / 60) + " 分钟前");
                } else {
                    syncAge.setText("—");
                }
            }
        }

        JSONObject env = statusJson.optJSONObject("env");
        if (env != null) {
            String envText;
            if (env.optBoolean("available", false) && env.optBoolean("valid", false)) {
                envText = String.format(Locale.US, "%.1f°C · %.0f%% · AQI %d",
                        env.optDouble("temp_c", 0),
                        env.optDouble("humidity", 0),
                        env.optInt("aqi", 0));
                if (!env.optString("city", "").isEmpty()) {
                    envText = env.optString("city", "") + " · " + envText;
                }
            } else if (!env.optBoolean("available", false)) {
                envText = "等待定位/天气数据";
            } else {
                envText = "天气读取中…";
            }
            if (envSummary != null) envSummary.setText(envText);
            if (sensorStatus != null) sensorStatus.setText(envText);
        }

        if (deviceSummary != null) {
            String name = statusJson.optString("name", "");
            String fw = statusJson.optString("fw", "");
            if (name.isEmpty() && infoJson != null) name = infoJson.optString("name", "");
            if (fw.isEmpty() && infoJson != null) fw = infoJson.optString("fw", "");
            deviceSummary.setText((name.isEmpty() ? "—" : name)
                    + " · FW " + (fw.isEmpty() ? "—" : fw));
        }
        if (infoJson != null) {
            if (fwText != null) fwText.setText("FW " + infoJson.optString("fw", "—"));
        }
        if (updateStatus != null) {
            String fw = currentFirmwareVersion();
            updateStatus.setText("APP " + currentAppVersionName()
                    + (fw.isEmpty() ? "" : " · 固件 " + fw));
        }
    }

    private void updateClockNow() {
        if (clockEpoch <= 0 || clockText == null) return;
        long elapsed = (SystemClock.elapsedRealtime() - clockBaseRealtime) / 1000L;
        long local = clockEpoch + elapsed + clockTz * 60L;
        clockText.setText(clockFormat.format(new Date(local * 1000L)));
    }

    private void updateConfigUi() {
        if (configJson == null) return;

        int tz = configJson.optInt("tz_offset_min", 480);
        if (tzSpinner != null) tzSpinner.setSelection(indexForTz(tz));
        if (ntpInput != null) ntpInput.setText(configJson.optString("ntp", "ntp.aliyun.com"));
        if (deviceNameInput != null) {
            deviceNameInput.setText(configJson.optString("device_name", ""));
        }

        JSONObject night = configJson.optJSONObject("night");
        if (night != null && nightCheck != null) {
            nightCheck.setChecked(night.optBoolean("enabled", false));
            nightStartInput.setText(night.optString("start", "23:00"));
            nightEndInput.setText(night.optString("end", "07:00"));
        }

        boolean calibrated = configJson.optBoolean("calibrated", false);
        if (calHint != null) {
            calHint.setText(calibrated
                    ? "已校准。若某位数字不亮或错位，可重新校准。"
                    : "未校准：建议先完成数字 → LED 校准。");
            calHint.setTextColor(calibrated ? GREEN : MUTED);
        }
        if (calSummary != null) {
            calSummary.setText(calibrated ? "已校准" : "未校准");
            calSummary.setTextColor(calibrated ? GREEN : MUTED);
        }

        boolean touchEnabled = configJson.optBoolean("touch_enabled", true);
        boolean hourly = configJson.optBoolean("hourly_glitch", true);
        int longPress = configJson.optInt("long_press_ms", 800);
        int timeout = configJson.optInt("screen_timeout_sec", 15);
        if (touchSummary != null) {
            touchSummary.setText((touchEnabled ? "触摸开" : "触摸关")
                    + " · 长按 " + longPress + "ms"
                    + " · 返回 " + timeout + "s"
                    + " · 整点乱码" + (hourly ? "开" : "关"));
            touchSummary.setTextColor(touchEnabled ? TEXT : MUTED);
        }
        if (displaySummary != null) {
            boolean nightEnabled = night != null && night.optBoolean("enabled", false);
            displaySummary.setText("HH_MM_SS · 夜间" + (nightEnabled ? "开" : "关"));
        }
        if (deviceSummary != null && !configJson.optString("device_name", "").isEmpty()) {
            String old = deviceSummary.getText().toString();
            int fwAt = old.indexOf(" · FW ");
            deviceSummary.setText(configJson.optString("device_name")
                    + (fwAt >= 0 ? old.substring(fwAt) : ""));
        }

        if (touchEnabledCheck != null) {
            touchEnabledCheck.setChecked(touchEnabled);
            touchActiveHighCheck.setChecked(configJson.optBoolean("touch_active_high", true));
            hourlyGlitchCheck.setChecked(hourly);
            sensorEnabledCheck.setChecked(configJson.optBoolean("sensor_enabled", true));
            longPressInput.setText(String.valueOf(longPress));
            screenTimeoutInput.setText(String.valueOf(timeout));
            glitchDurationInput.setText(String.valueOf(configJson.optInt("glitch_duration_ms", 2000)));
            weatherRefreshInput.setText(String.valueOf(configJson.optInt("weather_refresh_min", 30)));
            tempOffsetInput.setText(String.valueOf(configJson.optInt("temp_offset_c", 0)));
            humidityOffsetInput.setText(String.valueOf(configJson.optInt("humidity_offset", 0)));
            aqiOffsetInput.setText(String.valueOf(configJson.optInt("aqi_offset", 0)));
        }
    }

    private String currentAppVersionName() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return info.versionName != null ? info.versionName : "0";
        } catch (PackageManager.NameNotFoundException e) {
            return "0";
        }
    }

    private int currentAppVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return info.versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    private String currentFirmwareVersion() {
        return infoJson != null ? infoJson.optString("fw", "") : "";
    }

    private String absoluteShareUrl(String value) {
        if (value == null) return "";
        String url = value.trim();
        if (url.startsWith("http://") || url.startsWith("https://")) return url;
        if (url.startsWith("/")) url = url.substring(1);
        return GITHUB_RELEASE_BASE + url;
    }

    private List<String> mirrorUrls(String direct) {
        List<String> urls = new ArrayList<>();
        urls.add(direct);
        String lower = direct.toLowerCase(Locale.US);
        if (lower.contains("github.com/") || lower.contains("githubusercontent.com/")) {
            for (String prefix : GITHUB_MIRRORS) {
                urls.add(prefix + direct);
            }
        }
        return urls;
    }

    private String downloadTextWithMirrors(String direct) throws Exception {
        Exception last = null;
        for (String url : mirrorUrls(direct)) {
            try {
                String text = downloadText(url);
                if (text != null && !text.trim().isEmpty()) return text;
            } catch (Exception e) {
                last = e;
            }
        }
        throw last != null ? last : new Exception("下载失败");
    }

    private String readStream(InputStream input) throws Exception {
        if (input == null) return "";
        StringBuilder builder = new StringBuilder();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) >= 0) {
            builder.append(new String(buffer, 0, read, StandardCharsets.UTF_8));
        }
        input.close();
        return builder.toString();
    }

    private String downloadText(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(25000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", HTTP_USER_AGENT);
        int code = connection.getResponseCode();
        if (code < 200 || code >= 300) {
            connection.disconnect();
            throw new Exception("下载失败 HTTP " + code);
        }
        String text = readStream(connection.getInputStream());
        connection.disconnect();
        return text;
    }

    private String md5Of(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("MD5");
        InputStream input = new BufferedInputStream(new java.io.FileInputStream(file));
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) >= 0) digest.update(buffer, 0, read);
        input.close();
        StringBuilder builder = new StringBuilder();
        for (byte b : digest.digest()) builder.append(String.format(Locale.US, "%02x", b));
        return builder.toString();
    }

    private void checkForUpdates(boolean manual) {
        if (updateCheckRunning) {
            if (manual) toast("正在检查更新…");
            return;
        }
        updateCheckRunning = true;
        if (manual) toast("正在检查更新…");
        new Thread(() -> {
            try {
                final JSONObject[] manifest = new JSONObject[1];
                String manifestUrl = GITHUB_RELEASE_BASE + UPDATE_MANIFEST;
                manifest[0] = new JSONObject(downloadTextWithMirrors(manifestUrl));
                updateManifest = manifest[0];
                runOnUiThread(() -> {
                    updateCheckRunning = false;
                    handleUpdateManifest(manifest[0], manual);
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    updateCheckRunning = false;
                    appendLog("检查更新失败：" + e.getMessage());
                    if (manual) toast("检查更新失败：" + e.getMessage());
                });
            }
        }, "update-check").start();
    }

    private static int compareVersion(String left, String right) {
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

    private void handleUpdateManifest(JSONObject manifest, boolean manual) {
        if (manifest == null) return;
        JSONObject app = manifest.optJSONObject("app");
        JSONObject firmware = manifest.optJSONObject("firmware");

        boolean appNew = false;
        if (app != null) {
            int code = app.optInt("versionCode", 0);
            String version = app.optString("version", "");
            appNew = code > currentAppVersionCode()
                    || (!version.isEmpty() && compareVersion(version, currentAppVersionName()) > 0);
        }

        boolean firmwareNew = false;
        String currentFw = currentFirmwareVersion();
        if (firmware != null && !currentFw.isEmpty()) {
            String version = firmware.optString("version", "");
            firmwareNew = !version.isEmpty() && compareVersion(version, currentFw) > 0;
        }

        if (!appNew && !firmwareNew) {
            if (manual) toast("已是最新版本");
            return;
        }

        StringBuilder message = new StringBuilder();
        if (appNew) {
            message.append("APP：").append(currentAppVersionName())
                    .append(" → ").append(app.optString("version", "新版本"));
        }
        if (firmwareNew) {
            if (message.length() > 0) message.append("\n");
            message.append("固件：").append(currentFw)
                    .append(" → ").append(firmware.optString("version", "新版本"));
        }
        if (firmware != null && currentFw.isEmpty()) {
            if (message.length() > 0) message.append("\n");
            message.append("固件：连接时钟后可检查更新");
            firmwareNew = false;
        }

        final boolean canApp = appNew;
        final boolean canFirmware = firmwareNew;
        AlertDialog.Builder builder = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("发现新版本")
                .setMessage(message.toString())
                .setNegativeButton("稍后", null);
        if (canApp && canFirmware) {
            builder.setPositiveButton("更新 APP", (d, w) -> startAppUpdate(app));
            builder.setNeutralButton("更新固件", (d, w) -> startFirmwareUpdate(firmware));
        } else if (canApp) {
            builder.setPositiveButton("更新 APP", (d, w) -> startAppUpdate(app));
        } else if (canFirmware) {
            builder.setPositiveButton("更新固件", (d, w) -> startFirmwareUpdate(firmware));
        }
        builder.show();
    }

    private void startAppUpdate(JSONObject app) {
        final String file = app.optString("file", "");
        final String expectedMd5 = app.optString("md5", "");
        if (file.isEmpty()) {
            toast("更新清单缺少 APP 文件");
            return;
        }
        updateProgress = new ProgressDialog(this);
        updateProgress.setTitle("正在下载 APP");
        updateProgress.setMessage("准备下载…");
        updateProgress.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);
        updateProgress.setMax(100);
        updateProgress.setCanceledOnTouchOutside(false);
        updateProgress.show();

        new Thread(() -> {
            try {
                String direct = app.optString("url", "");
                String downloadUrl = direct.isEmpty()
                        ? GITHUB_RELEASE_BASE + new File(file).getName()
                        : absoluteShareUrl(direct);
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) dir = getCacheDir();
                final File output = new File(dir, new File(file).getName());
                downloadFile(downloadUrl, output, percent -> runOnUiThread(() -> {
                    if (updateProgress != null) {
                        updateProgress.setProgress(percent);
                        updateProgress.setMessage("已下载 " + percent + "%");
                    }
                }));
                if (!expectedMd5.isEmpty()) {
                    String actual = md5Of(output);
                    if (!actual.equalsIgnoreCase(expectedMd5)) {
                        output.delete();
                        throw new Exception("APK MD5 校验失败");
                    }
                }
                runOnUiThread(() -> {
                    if (updateProgress != null) {
                        updateProgress.dismiss();
                        updateProgress = null;
                    }
                    installApk(output);
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    if (updateProgress != null) {
                        updateProgress.dismiss();
                        updateProgress = null;
                    }
                    toast("APP 下载失败：" + e.getMessage());
                });
            }
        }, "download-apk").start();
    }

    private interface Progress {
        void onProgress(int percent);
    }

    private void downloadFile(String direct, File output, Progress progress) throws Exception {
        Exception last = null;
        for (String url : mirrorUrls(direct)) {
            try {
                downloadFileOnce(url, output, progress);
                return;
            } catch (Exception e) {
                last = e;
                File partial = new File(output.getAbsolutePath() + ".part");
                if (partial.exists()) partial.delete();
            }
        }
        throw last != null ? last : new Exception("下载失败");
    }

    private void downloadFileOnce(String url, File output, Progress progress) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", HTTP_USER_AGENT);
        int code = connection.getResponseCode();
        if (code < 200 || code >= 300) {
            connection.disconnect();
            throw new Exception("HTTP " + code);
        }
        long total = connection.getContentLength();
        File temp = new File(output.getAbsolutePath() + ".part");
        InputStream input = new BufferedInputStream(connection.getInputStream());
        BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(temp));
        byte[] buffer = new byte[16384];
        long written = 0;
        int read;
        int lastPercent = -1;
        while ((read = input.read(buffer)) >= 0) {
            out.write(buffer, 0, read);
            written += read;
            if (total > 0) {
                int percent = (int) Math.min(100, written * 100 / total);
                if (percent != lastPercent) {
                    lastPercent = percent;
                    progress.onProgress(percent);
                }
            }
        }
        out.flush();
        out.close();
        input.close();
        connection.disconnect();
        if (output.exists()) output.delete();
        if (!temp.renameTo(output)) {
            throw new Exception("保存文件失败");
        }
    }

    private void installApk(File file) {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            toast("请允许安装未知来源应用后重试");
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                startActivity(settings);
            } catch (Exception ignored) {
            }
            return;
        }
        Uri uri = ApkProvider.uriFor(file.getName());
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.setClipData(ClipData.newRawUri("apk", uri));
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(intent);
        } catch (Exception e) {
            toast("无法打开安装器：" + e.getMessage());
        }
    }

    private void startFirmwareUpdate(JSONObject firmware) {
        if (!connected || !authenticated) {
            toast("请先连接时钟并解锁");
            return;
        }
        if (firmware == null) return;
        final String file = firmware.optString("file", "");
        if (file.isEmpty()) {
            toast("更新清单缺少固件文件");
            return;
        }

        new Thread(() -> {
            try {
                String direct = firmware.optString("url", "");
                String downloadUrl = direct.isEmpty()
                        ? GITHUB_RELEASE_BASE + new File(file).getName()
                        : absoluteShareUrl(direct);
                if (downloadUrl.length() > 900) {
                    throw new Exception("下载地址过长，无法通过 BLE 发送");
                }
                runOnUiThread(() -> sendFirmwareOta(downloadUrl,
                        firmware.optString("version", "")));
            } catch (Exception e) {
                runOnUiThread(() -> toast("获取固件地址失败：" + e.getMessage()));
            }
        }, "firmware-url").start();
    }

    private void sendFirmwareOta(String url, String targetVersion) {
        JSONObject params = new JSONObject();
        try {
            params.put("url", url);
        } catch (JSONException e) {
            return;
        }
        targetFirmwareVersion = targetVersion == null ? "" : targetVersion;
        firmwareReconnectAttempts = 0;
        send("ota", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                firmwareUpdatePending = true;
                postUpgradeNotification(targetFirmwareVersion.isEmpty()
                        ? "新固件" : targetFirmwareVersion);
                new AlertDialog.Builder(MainActivity.this,
                        android.R.style.Theme_Material_Dialog_Alert)
                        .setTitle("固件升级中")
                        .setMessage("时钟正在通过 WiFi 下载固件，约 1 分钟。\n"
                                + "请保持供电，不要断电。\n"
                                + "期间蓝牙会断开，完成后 App 会自动尝试重连。")
                        .setPositiveButton("知道了", null)
                        .show();
                handler.postDelayed(() -> {
                    if (!connected && lastDeviceAddress != null) {
                        doConnect(lastDeviceAddress);
                    }
                }, 25000);
            }

            @Override
            public void onError(String error) {
                firmwareUpdatePending = false;
                targetFirmwareVersion = "";
                firmwareReconnectAttempts = 0;
                finishUpgradeNotification(false, "固件更新启动失败");
                toast("固件更新启动失败：" + friendly(error));
            }
        });
    }

    private String wifiStateLabel(String state) {
        switch (state) {
            case "connected": return "已连接";
            case "connecting": return "连接中";
            case "failed": return "连接失败";
            case "no_ssid": return "找不到网络";
            case "idle": return "未配置";
            default: return state.isEmpty() ? "—" : state;
        }
    }

    private String sourceLabel(String source) {
        switch (source) {
            case "ntp": return "NTP 自动校时";
            case "manual": return "手机手动校准";
            case "none": return "未校时";
            default: return source == null || source.isEmpty() ? "—" : source;
        }
    }

    private String friendly(String error) {
        if (error == null) return "操作失败";
        switch (error) {
            case "auth_required": return "需要 PIN 解锁";
            case "auth_failed": return "PIN 不正确";
            case "auth_locked": return "错误次数过多，请等 30 秒";
            case "wifi_offline": return "时钟还没有连上 WiFi";
            case "save_failed": return "保存失败";
            case "scan_failed": return "WiFi 扫描失败";
            case "bad_wifi": return "SSID/密码长度不正确";
            case "bad_pattern": return "测试图案必须是 8 位";
            case "bad_touch": return "触摸参数不合法";
            case "bad_glitch": return "乱码参数不合法";
            case "bad_sensor": return "环境参数不合法";
            case "bad_digit_map": return "数字映射必须是 0-9 的排列";
            case "bad_board_map": return "板序必须是 0-7 的排列";
            case "wifi_required": return "时钟还没连上 WiFi，请先配网";
            case "ota_busy": return "时钟正在升级，请稍等";
            case "url_too_long": return "固件下载地址太长，无法通过 BLE 发送";
            case "bad_ota": return "固件更新参数不合法";
            default: return error;
        }
    }

    // ---------------------------------------------------------------------
    // WiFi
    // ---------------------------------------------------------------------

    private void scanWifi() {
        if (!requireReady()) return;
        if (wifiList != null) {
            wifiList.removeAllViews();
            addText(wifiList, "正在扫描 2.4 GHz 网络…", 12, MUTED, false);
        }
        send("wifi.scan", null, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                // The network list arrives as an event before this ACK.
            }

            @Override
            public void onError(String error) {
                toast("扫描失败：" + friendly(error));
            }
        });
    }

    private void renderWifiList(JSONArray networks) {
        lastWifiNetworks = networks;
        renderWifiNetworks(networks);
    }

    private void renderWifiNetworks(JSONArray networks) {
        if (wifiList == null) return;
        wifiList.removeAllViews();
        if (networks == null || networks.length() == 0) {
            addText(wifiList, "未发现网络。请确认路由器开启了 2.4 GHz，并靠近时钟。",
                    12, MUTED, false);
            return;
        }
        int count = Math.min(networks.length(), 16);
        for (int i = 0; i < count; i++) {
            JSONObject network = networks.optJSONObject(i);
            if (network == null) continue;
            final String ssid = network.optString("ssid", "");
            if (ssid.isEmpty()) continue;
            boolean secure = network.optBoolean("secure", false);
            int rssi = network.optInt("rssi", -127);
            Button item = button(ssid + "   " + (secure ? "加密" : "开放") + "   " + rssi + " dBm", false);
            item.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            item.setOnClickListener(v -> {
                if (ssidInput != null) ssidInput.setText(ssid);
                if (secure && passInput != null) passInput.requestFocus();
            });
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            params.topMargin = dp(4);
            wifiList.addView(item, params);
        }
    }

    private void saveWifi() {
        if (!requireReady()) return;
        String ssid = ssidInput.getText().toString().trim();
        String pass = passInput.getText().toString();
        if (ssid.isEmpty()) {
            toast("请输入 WiFi 名称");
            return;
        }
        JSONObject params = new JSONObject();
        try {
            params.put("ssid", ssid);
            params.put("pass", pass);
        } catch (JSONException e) {
            return;
        }
        send("wifi.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("已保存，正在连接 WiFi…");
                handler.postDelayed(MainActivity.this::refreshStatus, 1800);
                handler.postDelayed(MainActivity.this::refreshStatus, 6000);
            }

            @Override
            public void onError(String error) {
                toast("保存失败：" + friendly(error));
            }
        });
    }

    private void forgetWifi() {
        if (!requireReady()) return;
        confirm("忘记 WiFi", "确定让时钟忘记当前 WiFi 吗？", () -> {
            send("wifi.forget", null, new Callback() {
                @Override
                public void onResponse(JSONObject data) {
                    toast("已清除 WiFi");
                    refreshStatus();
                }

                @Override
                public void onError(String error) {
                    toast("操作失败：" + friendly(error));
                }
            });
        });
    }

    // ---------------------------------------------------------------------
    // Time / display / config
    // ---------------------------------------------------------------------

    private void syncNow() {
        if (!requireReady()) return;
        JSONObject wifi = statusJson != null ? statusJson.optJSONObject("wifi") : null;
        if (wifi == null || !wifi.optBoolean("connected", false)) {
            toast("时钟还没有连上 WiFi");
            return;
        }
        send("time.sync", null, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("已请求 NTP 校时");
                handler.postDelayed(MainActivity.this::refreshStatus, 2500);
            }

            @Override
            public void onError(String error) {
                toast("校时失败：" + friendly(error));
            }
        });
    }

    private void setPhoneTime() {
        if (!requireReady()) return;
        JSONObject params = new JSONObject();
        try {
            params.put("epoch", System.currentTimeMillis() / 1000L);
        } catch (JSONException e) {
            return;
        }
        send("time.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("已用手机时间校准");
                refreshStatus();
            }

            @Override
            public void onError(String error) {
                toast("校准失败：" + friendly(error));
            }
        });
    }

    private void saveTimeConfig() {
        if (!requireReady()) return;
        String ntp = ntpInput.getText().toString().trim();
        if (ntp.isEmpty()) ntp = "ntp.aliyun.com";
        JSONObject params = new JSONObject();
        try {
            params.put("tz_offset_min", selectedTz());
            params.put("ntp", ntp);
        } catch (JSONException e) {
            return;
        }
        send("config.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("时区 / NTP 已保存");
                refreshConfig();
            }

            @Override
            public void onError(String error) {
                toast("保存失败：" + friendly(error));
            }
        });
    }

    private void showPattern() {
        if (!requireReady()) return;
        String pattern = patternInput.getText().toString().trim();
        if (!pattern.matches("[0-9_]{8}")) {
            toast("测试图案必须是 8 位，只能包含 0-9 或 _");
            return;
        }
        JSONObject params = new JSONObject();
        try {
            params.put("pattern", pattern);
        } catch (JSONException e) {
            return;
        }
        send("display.test", params, simpleToast("测试图案已显示（30 秒）"));
    }

    private void cycleTest() {
        if (!requireReady()) return;
        JSONObject params = new JSONObject();
        try {
            params.put("mode", "cycle");
        } catch (JSONException e) {
            return;
        }
        send("display.test", params, simpleToast("循环测试已开始（30 秒）"));
    }

    private void normalDisplay() {
        if (!requireReady()) return;
        send("display.normal", null, simpleToast("已恢复正常显示"));
    }

    private void saveNight() {
        if (!requireReady()) return;
        String start = nightStartInput.getText().toString().trim();
        String end = nightEndInput.getText().toString().trim();
        if (!start.matches("\\d{2}:\\d{2}") || !end.matches("\\d{2}:\\d{2}")) {
            toast("时间格式应为 HH:MM");
            return;
        }
        JSONObject night = new JSONObject();
        try {
            night.put("enabled", nightCheck.isChecked());
            night.put("start", start);
            night.put("end", end);
        } catch (JSONException e) {
            return;
        }
        JSONObject params = new JSONObject();
        try {
            params.put("night", night);
        } catch (JSONException e) {
            return;
        }
        send("config.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("夜间设置已保存");
                refreshConfig();
            }

            @Override
            public void onError(String error) {
                toast("保存失败：" + friendly(error));
            }
        });
    }

    private Callback simpleToast(String text) {
        return new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast(text);
            }

            @Override
            public void onError(String error) {
                toast("操作失败：" + friendly(error));
            }
        };
    }

    // ---------------------------------------------------------------------
    // Calibration
    // ---------------------------------------------------------------------

    private void showCalibrationChoice(String title, String message, String[] items,
                                       android.content.DialogInterface.OnClickListener listener,
                                       Runnable onCancel) {
        Dialog dialog = new Dialog(this);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        root.setPadding(dp(20), dp(18), dp(20), dp(14));

        root.addView(text(title, 20, Color.BLACK, true));
        TextView hint = text(message, 14, 0xFF333333, false);
        hint.setPadding(0, dp(8), 0, dp(10));
        root.addView(hint);

        ScrollView scroll = new ScrollView(this);
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        for (int i = 0; i < items.length; i++) {
            final int which = i;
            TextView item = text(items[i], 17, Color.BLACK, false);
            item.setGravity(Gravity.CENTER_VERTICAL);
            item.setPadding(dp(8), dp(12), dp(8), dp(12));
            item.setBackgroundColor(Color.WHITE);
            item.setClickable(true);
            item.setOnClickListener(v -> {
                dialog.dismiss();
                listener.onClick(dialog, which);
            });
            list.addView(item, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            View divider = new View(this);
            divider.setBackgroundColor(0xFFE0E0E0);
            list.addView(divider, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));
        }
        scroll.addView(list, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        int maxListHeight = Math.min(dp(420),
                (int) (getResources().getDisplayMetrics().heightPixels * 0.55f));
        root.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, maxListHeight));

        Button cancel = new Button(this);
        cancel.setText("取消");
        cancel.setAllCaps(false);
        cancel.setTextColor(Color.BLACK);
        cancel.setBackgroundColor(0xFFEEEEEE);
        cancel.setOnClickListener(v -> {
            dialog.dismiss();
            if (onCancel != null) onCancel.run();
        });
        LinearLayout.LayoutParams cancelParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(44));
        cancelParams.topMargin = dp(8);
        root.addView(cancel, cancelParams);

        dialog.setContentView(root);
        dialog.setCanceledOnTouchOutside(false);
        dialog.setOnCancelListener(d -> {
            if (onCancel != null) onCancel.run();
        });
        dialog.show();
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.WHITE));
            int width = (int) (getResources().getDisplayMetrics().widthPixels * 0.9f);
            window.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
    }

    private void setCalibrationItems(AlertDialog.Builder builder, String[] items,
                                     android.content.DialogInterface.OnClickListener listener) {
        ArrayAdapter<String> adapter = new ArrayAdapter<String>(
                this, android.R.layout.simple_list_item_1, items) {
            @Override
            public View getView(int position, View convertView, ViewGroup parent) {
                TextView view = (TextView) super.getView(position, convertView, parent);
                view.setTextColor(Color.BLACK);
                view.setBackgroundColor(Color.WHITE);
                view.setPadding(dp(20), dp(12), dp(20), dp(12));
                view.setTextSize(16);
                return view;
            }
        };
        builder.setAdapter(adapter, listener);
    }

    private void startDigitCalibration() {
        if (!requireReady()) return;
        digitMap = new int[10];
        Arrays.fill(digitMap, -1);
        digitLed = 0;
        nextDigitCalibration();
    }

    private void nextDigitCalibration() {
        if (isFinishing() || isDestroyed()) return;
        if (digitMap == null) return;
        if (digitLed >= 10) {
            finishDigitCalibration();
            return;
        }

        JSONObject params = new JSONObject();
        try {
            params.put("index", digitLed);
        } catch (JSONException e) {
            return;
        }
        send("display.led", params, null);

        String[] items = {"0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "不亮 / 跳过"};
        final int currentLed = digitLed;
        showCalibrationChoice("第 " + (currentLed + 1) + " 颗 LED",
                "看亚克力上实际亮起的数字，选择它。", items, (d, which) -> {
                    if (which == 10) {
                        digitLed++;
                        nextDigitCalibration();
                        return;
                    }
                    if (digitMap[which] != -1) {
                        toast("数字 " + which + " 已经分配过了");
                        nextDigitCalibration();
                        return;
                    }
                    digitMap[which] = currentLed;
                    digitLed++;
                    nextDigitCalibration();
                }, () -> {
                    digitMap = null;
                    send("display.normal", null, null);
                    toast("已取消校准");
                });
    }

    private void finishDigitCalibration() {
        if (digitMap == null) return;
        boolean valid = true;
        boolean[] seen = new boolean[10];
        for (int value : digitMap) {
            if (value < 0 || value > 9 || seen[value]) {
                valid = false;
                break;
            }
            seen[value] = true;
        }
        if (!valid) {
            toast("还有数字没有分配，校准未保存");
            digitMap = null;
            send("display.normal", null, null);
            return;
        }

        JSONArray array = new JSONArray();
        for (int value : digitMap) array.put(value);
        JSONObject params = new JSONObject();
        try {
            params.put("digit_map", array);
        } catch (JSONException e) {
            return;
        }
        send("config.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("数字映射已保存");
                send("display.normal", null, null);
                refreshConfig();
            }

            @Override
            public void onError(String error) {
                toast("保存失败：" + friendly(error));
            }
        });
        digitMap = null;
    }

    private void startBoardCalibration() {
        if (!requireReady()) return;
        boardMap = new int[8];
        Arrays.fill(boardMap, -1);
        boardPhys = 0;
        nextBoardCalibration();
    }

    private void nextBoardCalibration() {
        if (isFinishing() || isDestroyed()) return;
        if (boardMap == null) return;
        if (boardPhys >= 8) {
            finishBoardCalibration();
            return;
        }

        JSONObject params = new JSONObject();
        try {
            params.put("board", boardPhys);
            params.put("led", 8);
        } catch (JSONException e) {
            return;
        }
        send("display.board", params, null);

        String[] items = {"位置 0（最左）", "位置 1", "位置 2", "位置 3",
                "位置 4", "位置 5", "位置 6", "位置 7（最右）"};
        final int currentPhys = boardPhys;
        showCalibrationChoice("物理板 #" + (currentPhys + 1),
                "这块板在整排中的位置是？", items, (d, which) -> {
                    if (boardMap[which] != -1) {
                        toast("位置 " + which + " 已经分配过了");
                        nextBoardCalibration();
                        return;
                    }
                    boardMap[which] = currentPhys;
                    boardPhys++;
                    nextBoardCalibration();
                }, () -> {
                    boardMap = null;
                    send("display.normal", null, null);
                    toast("已取消板序校准");
                });
    }

    private void finishBoardCalibration() {
        if (boardMap == null) return;
        boolean valid = true;
        boolean[] seen = new boolean[8];
        for (int value : boardMap) {
            if (value < 0 || value > 7 || seen[value]) {
                valid = false;
                break;
            }
            seen[value] = true;
        }
        if (!valid) {
            toast("还有位置没有分配，板序未保存");
            boardMap = null;
            send("display.normal", null, null);
            return;
        }

        JSONArray array = new JSONArray();
        for (int value : boardMap) array.put(value);
        JSONObject params = new JSONObject();
        try {
            params.put("board_map", array);
        } catch (JSONException e) {
            return;
        }
        send("config.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("板序映射已保存");
                send("display.normal", null, null);
                refreshConfig();
            }

            @Override
            public void onError(String error) {
                toast("保存失败：" + friendly(error));
            }
        });
        boardMap = null;
    }

    // ---------------------------------------------------------------------
    // Advanced
    // ---------------------------------------------------------------------

    private void changePin() {
        if (!requireReady()) return;
        String pin = newPinInput.getText().toString().trim();
        if (!pin.matches("\\d{6}")) {
            toast("PIN 必须是 6 位数字");
            return;
        }
        JSONObject params = new JSONObject();
        try {
            params.put("pin", pin);
        } catch (JSONException e) {
            return;
        }
        send("config.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                newPinInput.setText("");
                prefs.edit().putString(KEY_PIN, pin).apply();
                toast("PIN 已修改，已更新记住的 PIN");
            }

            @Override
            public void onError(String error) {
                toast("修改失败：" + friendly(error));
            }
        });
    }

    private void saveDeviceName() {
        if (!requireReady()) return;
        String name = deviceNameInput.getText().toString().trim();
        JSONObject params = new JSONObject();
        try {
            params.put("device_name", name);
        } catch (JSONException e) {
            return;
        }
        send("config.set", params, new Callback() {
            @Override
            public void onResponse(JSONObject data) {
                toast("名称已保存，重启后生效");
            }

            @Override
            public void onError(String error) {
                toast("保存失败：" + friendly(error));
            }
        });
    }

    private void rebootClock() {
        if (!requireReady()) return;
        confirm("重启时钟", "确定重启时钟吗？", () -> {
            send("reboot", null, null);
            toast("时钟正在重启");
            handler.postDelayed(this::disconnectGatt, 600);
        });
    }

    private void factoryReset() {
        if (!requireReady()) return;
        confirm("恢复出厂设置", "会清除 WiFi、PIN、校准和时区。继续吗？", () ->
                confirm("再次确认", "此操作不可撤销。", () -> {
                    send("factory", null, null);
                    toast("已恢复出厂，正在重启");
                    handler.postDelayed(this::disconnectGatt, 600);
                }));
    }

    private boolean requireReady() {
        if (!connected || !servicesReady) {
            toast("请先连接蓝牙");
            return false;
        }
        if (!authenticated) {
            toast("请先输入 PIN 解锁");
            return false;
        }
        return true;
    }

    private void confirm(String title, String message, Runnable action) {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(message)
                .setPositiveButton("确定", (d, w) -> action.run())
                .setNegativeButton("取消", null)
                .show();
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    private void ensureUpgradeChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_UPGRADE, "固件升级", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("固件升级中和升级完成提醒");
        manager.createNotificationChannel(channel);
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_NOTIFICATIONS);
        }
    }

    private PendingIntent upgradeContentIntent() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(this, 0, intent, flags);
    }

    private void postUpgradeNotification(String targetVersion) {
        ensureUpgradeChannel();
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager == null) return;
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_UPGRADE)
                : new Notification.Builder(this);
        builder.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("时钟固件升级中")
                .setContentText("目标 " + targetVersion + "，请保持供电，不要断电")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_PROGRESS)
                .setContentIntent(upgradeContentIntent())
                .setProgress(0, 0, true);
        manager.notify(NOTIF_UPGRADE, builder.build());
    }

    private void finishUpgradeNotification(boolean success, String message) {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager == null) return;
        manager.cancel(NOTIF_UPGRADE);
        ensureUpgradeChannel();
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_UPGRADE)
                : new Notification.Builder(this);
        builder.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(success ? "固件升级完成" : "固件升级状态未知")
                .setContentText(message)
                .setAutoCancel(true)
                .setContentIntent(upgradeContentIntent());
        manager.notify(NOTIF_UPGRADE_DONE, builder.build());
    }

    private void toast(String message) {
        if (isFinishing() || isDestroyed()) return;
        runOnUiThread(() -> {
            if (!isFinishing() && !isDestroyed()) {
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void appendLog(String message) {
        runOnUiThread(() -> {
            if (logText == null) return;
            String line = "[" + logFormat.format(new Date()) + "] " + message + "\n";
            logText.append(line);
            if (logText.getLineCount() > 180) {
                CharSequence content = logText.getText();
                int cut = content.toString().indexOf('\n');
                if (cut >= 0) logText.setText(content.subSequence(cut + 1, content.length()));
            }
        });
    }
}
