# 03 · BLE 协议

## 1. GATT 服务

| 项目 | UUID |
| --- | --- |
| Service | `6f1c0001-3c2a-4f7e-9b1d-8a5e2c7d4b10` |
| RX（手机 → 时钟，Write / Write Without Response） | `6f1c0002-3c2a-4f7e-9b1d-8a5e2c7d4b10` |
| TX（时钟 → 手机，Notify） | `6f1c0003-3c2a-4f7e-9b1d-8a5e2c7d4b10` |

- 设备名：`GlowClock-XXXX`（XXXX 为 MAC 低 16 位），可在 App 中修改。
- 固件请求 MTU 517；手机端写入按 20 字节分片，保证默认 MTU 23 也能工作。
- 固件通知按 `min(180, MTU-3)` 分片；手机端必须按字节流累积，遇到 `\n` 才解析。
- 编码：UTF-8 JSON，单行，以 `\n` 结尾。

## 2. 帧格式

请求：

```json
{"id":1,"cmd":"status"}
```

成功响应：

```json
{"id":1,"ok":true,"data":{...}}
```

失败响应：

```json
{"id":1,"ok":false,"error":"auth_required","message":"..."}
```

异步事件（没有 `id`）：

```json
{"event":"wifi","state":"connected","ssid":"Home","ip":"192.168.1.50","rssi":-55,"connected":true}
```

- `id` 由手机端递增，响应必须原样带回；超时建议 20 s，扫描 35 s。
- 一条 BLE 通知可能只包含半行 JSON；不要假设“一次 notify = 一条消息”。

## 3. 认证

首次上电固件生成 6 位随机 PIN：

- 未配对时，手机先发送 `pair.push`（参数 `pin`）把新 PIN 推送到时钟；
- 时钟持续用 `-xxxxxx-` 的格式显示待确认 PIN；
- 用户点击 TTP223 触摸按键确认后，时钟保存 PIN 并进入已配对状态；
- App 轮询 `pair.status`，看到 `paired:true` 后再发送 `auth` 解锁。
- 如果显示的数字与 PIN 不符（亚克力映射未校准），以串口为准；
- USB 串口发送 `pin` 可随时查看当前 PIN。

`hello` 和 `auth` 不需要认证；其他命令都必须先 `auth`。

```json
{"id":1,"cmd":"hello"}
```

```json
{"id":1,"ok":true,"data":{
  "name":"GlowClock-AB12",
  "fw":"1.5.0",
  "board":"ESP32-S3-DevKitC-1",
  "model":"GlowClock-8",
  "layout":"HH_MM_SS",
  "groups":8,
  "leds_per_board":10,
  "auth_required":true,
  "authenticated":false,
  "first_boot":true,
  "bonds":0,
  "uptime":12
}}
```

```json
{"id":2,"cmd":"auth","pin":"123456"}
```

```json
{"id":2,"ok":true,"data":{"authenticated":true}}
```

- 连续 5 次错误后锁定 30 秒。
- BLE 断开后认证状态立即失效；重新连接必须重新 `auth`。

## 4. 命令清单

### 4.1 `status`

```json
{"id":3,"cmd":"status"}
```

```json
{"id":3,"ok":true,"data":{
  "wifi":{"connected":true,"state":"connected","ssid":"Home","ip":"192.168.1.50","rssi":-55},
  "time":{"synced":true,"source":"ntp","epoch":1764050000,"tz_offset_min":480,"sync_age_sec":12,"local":"2026-11-25 15:13:20"},
  "display":{"test":false,"night":false,"layout":"HH_MM_SS"},
  "heap_free":182000,
  "uptime":3600
}}
```

`wifi.state`：`connected` / `connecting` / `failed` / `no_ssid` / `idle`。
`time.source`：`ntp` / `manual` / `none`。未校时时 `local` 字段省略。

### 4.2 `config.get`

```json
{"id":4,"cmd":"config.get"}
```

```json
{"id":4,"ok":true,"data":{
  "ssid":"Home",
  "has_password":true,
  "tz_offset_min":480,
  "ntp":"ntp.aliyun.com",
  "device_name":"",
  "calibrated":true,
  "pin_set":true,
  "night":{"enabled":false,"start":"23:00","end":"07:00"},
  "digit_map":[0,1,2,3,4,5,6,7,8,9],
  "board_map":[0,1,2,3,4,5,6,7]
}}
```

- `digit_map[digit] = LED 索引`（0..9）。
- `board_map[逻辑位置] = 物理板索引`（0..7）。
- `device_name` 为空表示使用 MAC 默认名。

### 4.3 `config.set`

支持部分更新，只传需要改的字段。所有字段先校验，再写入 NVS。

```json
{"id":5,"cmd":"config.set",
 "tz_offset_min":480,
 "ntp":"ntp.aliyun.com",
 "night":{"enabled":true,"start":"23:00","end":"07:00"},
 "digit_map":[0,1,2,3,4,5,6,7,8,9],
 "board_map":[0,1,2,3,4,5,6,7],
 "pin":"654321",
 "device_name":"LivingRoom"}
```

```json
{"id":5,"ok":true,"data":{"applied":["tz_offset_min","ntp","night"],"calibrated":true}}
```

校验规则：

- `tz_offset_min`：-720..840，单位分钟；
- `ntp`：1..63 字符；
- `night.start/end`：`HH:MM`，24 小时制；两者相同表示关闭；
- `digit_map`：10 个 0..9 的唯一值；
- `board_map`：8 个 0..7 的唯一值；
- `pin`：6 位数字；
- `device_name`：≤24 个可打印 ASCII；传空字符串恢复默认名。

### 4.4 `wifi.scan`

```json
{"id":6,"cmd":"wifi.scan"}
```

固件先发事件，再发 ACK：

```json
{"event":"wifi.scan","networks":[
  {"ssid":"Home-2.4G","rssi":-45,"secure":true},
  {"ssid":"Guest","rssi":-72,"secure":false}
]}
```

```json
{"id":6,"ok":true,"data":{"count":2}}
```

- 扫描会阻塞 2–4 秒，期间 BLE 连接一般保持；显示可能短暂停住。
- 只支持 2.4 GHz；5 GHz SSID 不会出现在 ESP32-S3 的扫描结果里。
- 同名 SSID 会去重，保留最强信号。

### 4.5 `wifi.set`

```json
{"id":7,"cmd":"wifi.set","ssid":"Home-2.4G","pass":"secret123"}
```

```json
{"id":7,"ok":true,"data":{"connecting":true,"ssid":"Home-2.4G"}}
```

随后异步事件：

```json
{"event":"wifi","connected":true,"state":"connected","ssid":"Home-2.4G","ip":"192.168.1.50","rssi":-55}
```

失败：

```json
{"event":"wifi","connected":false,"state":"failed","ssid":"Home-2.4G","ip":"","rssi":-127}
```

- 密码只写 NVS，不回读、不打印。
- 开放网络 `pass` 传空字符串。
- 保存后会断开当前 WiFi 再连接新网络。

### 4.6 `wifi.forget`

```json
{"id":8,"cmd":"wifi.forget"}
```

```json
{"id":8,"ok":true}
```

清除 SSID/密码，停止重连。BLE 仍可用。

### 4.7 `time.set`

用手机时间手动校准（Unix 秒，UTC）：

```json
{"id":9,"cmd":"time.set","epoch":1764050000}
```

```json
{"id":9,"ok":true,"data":{"epoch":1764050000,"source":"manual"}}
```

- `epoch` 必须大于 2023-11-14。
- 手动时间会标记 `source:"manual"`；联网后仍会自动 NTP 校准。

### 4.8 `time.sync`

```json
{"id":10,"cmd":"time.sync"}
```

```json
{"id":10,"ok":true,"data":{"syncing":true}}
```

若 WiFi 未连接：

```json
{"id":10,"ok":false,"error":"wifi_offline"}
```

成功后事件：

```json
{"event":"time","synced":true,"state":"synced","source":"ntp","epoch":1764050000,"local":"2026-11-25 15:13:20"}
```

### 4.9 `display.test`

固定图案（8 位，数字或 `_`）：

```json
{"id":11,"cmd":"display.test","pattern":"01234567"}
```

循环 0-9：

```json
{"id":11,"cmd":"display.test","mode":"cycle"}
```

```json
{"id":11,"ok":true}
```

测试模式 30 秒后自动退出；`display.normal` 可立即退出。

### 4.10 `display.normal`

```json
{"id":12,"cmd":"display.normal"}
```

```json
{"id":12,"ok":true}
```

### 4.11 `display.led`

点亮所有板上的第 N 颗 LED（N=0..9，对应 LED1..LED10），用于数字映射校准：

```json
{"id":13,"cmd":"display.led","index":0}
```

```json
{"id":13,"ok":true}
```

### 4.12 `display.board`

只点亮某一块物理板上的某颗 LED，用于板序校准：

```json
{"id":14,"cmd":"display.board","board":0,"led":8}
```

```json
{"id":14,"ok":true}
```

### 4.13 `help`

```json
{"id":15,"cmd":"help"}
```

返回命令名数组。

### 4.14 `ble.clear_bonds`

清除 ESP32-S3 侧保存的 BLE 配对记录。手机如果缓存了旧的配对密钥，
还需要在手机设置里“取消配对/忘记此设备”。

```json
{"id":16,"cmd":"ble.clear_bonds"}
```

```json
{"id":16,"ok":true,"data":{"before":1,"after":0}}
```

### 4.15 `ota`

让时钟通过 WiFi 下载 app 分区固件（`-app.bin`）。要求已认证、已连接 WiFi。

```json
{"id":16,"cmd":"ota","url":"https://file.example/GlowClock-v1.5.0-app.bin"}
```

返回 ACK 后约 800 ms 开始下载；下载期间 BLE 会断开，成功后自动重启。

```json
{"id":16,"ok":true,"data":{"state":"starting"}}
```

错误码：`wifi_required`、`ota_busy`、`url_too_long`、`bad_ota`。

### 4.16 `reboot` / `factory`

```json
{"id":16,"cmd":"reboot"}
```

```json
{"id":16,"ok":true}
```

设备发送 ACK 后约 200 ms 重启。`factory` 会先清空 NVS，再重启并生成新 PIN。
两者都会断开 BLE；App 不需要等待重连。

## 5. 错误码

| `error` | 含义 |
| --- | --- |
| `bad_json` | JSON 解析失败 |
| `missing_cmd` | 缺少 `cmd` |
| `unknown_cmd` | 未知命令 |
| `auth_required` | 未认证 |
| `auth_failed` | PIN 错误 |
| `auth_locked` | 连续错误，锁定 30 s |
| `bad_tz` | 时区超出 -720..840 |
| `bad_ntp` | NTP 服务器为空或过长 |
| `bad_night` | 夜间时间格式错误 |
| `bad_digit_map` | 数字映射不是 0..9 的排列 |
| `bad_board_map` | 板序不是 0..7 的排列 |
| `bad_pin` | PIN 不是 6 位数字 |
| `bad_name` | 名称超长或含不可打印字符 |
| `save_failed` | NVS 写入失败 |
| `bad_wifi` | SSID/密码长度不合法 |
| `scan_failed` | WiFi 扫描失败 |
| `bad_epoch` | 时间早于 2023-11-14 |
| `wifi_offline` | WiFi 未连接，无法 NTP |
| `bad_pattern` | 测试图案不是 8 位合法字符 |
| `bad_led` | LED 索引不在 0..9 |
| `bad_board` | 板索引/led 不合法 |

## 6. 串口协议

USB 串口 115200，8N1。

| 输入 | 作用 |
| --- | --- |
| `pin` | 打印当前 6 位 PIN |
| `bleinfo` | 打印 ESP32 侧 BLE bond 数量 |
| `bleclear` | 清除 ESP32 侧 BLE bond（手机仍需取消配对） |
| `wifioff` | 临时关闭 WiFi，用于排查 BLE 共存/133 |
| `wifion` | 重新连接已保存的 WiFi |
| `reboot` | 重启 |
| `factory` | 恢复出厂并重启（无二次确认，物理串口视为可信） |
| `help` | 打印串口帮助 |
| 任意 JSON 行 | 与 BLE 相同的命令；响应会同时回显到串口 |

示例：

```
{"cmd":"auth","pin":"123456"}
{"cmd":"status"}
{"cmd":"config.set","tz_offset_min":480}
```

串口响应与 BLE 响应格式相同；未认证时同样需要先 `auth`。

## 7. 安全说明

- 固件 v1.5.0 使用 **NimBLE-Arduino**，启用 bonding + MITM + Secure Connections。
- BLE 静态 passkey 等于设备 6 位 PIN；手机系统配对时输入同一个 PIN。
- App 内仍有一层应用层 PIN（JSON `auth`），与系统 passkey 独立。
- 启动时清除 ESP32 侧旧 bond；手机侧旧配对仍需手动“取消配对”。
- WiFi 密码保存在 NVS；ESP32 默认 NVS 未加密。若设备会落到他人手里，建议启用 Flash Encryption。
- 建议首次配网后立即修改 PIN；不要把设备暴露在公共区域。
- 5 次错误锁定 30 秒，能阻挡随手尝试，但不能抵御专业攻击。






