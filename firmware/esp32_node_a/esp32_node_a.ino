/*
 * TRIARCH / REsq-mesh — ESP32-A room safety node
 *
 * Inputs: MQ135, LDR, DHT11, flame sensor and RC522.
 * Outputs: 0.96-inch I2C OLED, red LED and a small piezo buzzer.
 * Transport: signed POST /api/ingest to the UNO Q gateway.
 *
 * Required Arduino libraries:
 *   DHT sensor library (Adafruit)
 *   Adafruit GFX Library
 *   Adafruit SSD1306
 *   MFRC522
 *   ArduinoJson
 *
 * Before flashing, set WIFI_SSID, WIFI_PASSWORD, GATEWAY_URL and
 * TRIARCH_KEY_1 below. The key must exactly match TRIARCH_KEY_1 on UNO Q.
 * Never commit a real key to GitHub.
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <HTTPClient.h>
#include <MFRC522.h>
#include <Preferences.h>
#include <SPI.h>
#include <WiFi.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <mbedtls/md.h>
#include <sys/time.h>
#include <time.h>

// ---------- Network identity ----------
const char *WIFI_SSID = "CHANGE_ME";
const char *WIFI_PASSWORD = "CHANGE_ME";
const char *GATEWAY_URL = "http://192.168.4.1:8000";
const char *TRIARCH_KEY_1 = "CHANGE_ME_TO_THE_LONG_RANDOM_GATEWAY_KEY";
const char *NODE_NAME = "node_breathe_1";

// ---------- Confirmed ESP32-A pin allocation ----------
constexpr uint8_t PIN_MQ135 = 34;     // ADC1, input only; use a safe divider
constexpr uint8_t PIN_LDR = 35;       // ADC1, input only
constexpr uint8_t PIN_DHT = 4;
constexpr uint8_t PIN_FLAME = 32;
constexpr uint8_t PIN_RED_LED = 26;
constexpr uint8_t PIN_BUZZER = 25;    // 230 ohm series resistor, piezo + leg

constexpr uint8_t PIN_RC522_SS = 27;  // RC522 SDA/SS label
constexpr uint8_t PIN_RC522_RST = 33;
constexpr uint8_t PIN_SPI_SCK = 18;
constexpr uint8_t PIN_SPI_MISO = 19;
constexpr uint8_t PIN_SPI_MOSI = 23;

constexpr uint8_t PIN_OLED_SDA = 21;
constexpr uint8_t PIN_OLED_SCL = 22;
constexpr uint8_t OLED_ADDRESS = 0x3C;

// Change this only after checking the flame board's output polarity.
constexpr bool FLAME_ACTIVE_LOW = true;
// The LDR is shown as a relative percentage, never as calibrated lux.
constexpr int LDR_DARK_RAW = 300;
constexpr int LDR_BRIGHT_RAW = 3800;

constexpr uint32_t DHT_PERIOD_MS = 2500;
constexpr uint32_t SEND_PERIOD_MS = 3000;
constexpr uint32_t CLOCK_PERIOD_MS = 60000;
constexpr uint32_t MQ_WARMUP_MS = 30000;
constexpr uint32_t BASELINE_SAMPLE_MS = 1000;
constexpr uint16_t MQ_SPIKE_ABSOLUTE = 250;
constexpr float MQ_SPIKE_RATIO = 1.35f;

DHT dht(PIN_DHT, DHT11);
MFRC522 rfid(PIN_RC522_SS, PIN_RC522_RST);
Adafruit_SSD1306 oled(128, 64, &Wire, -1);
Preferences prefs;

uint64_t sequenceNumber = 0;
uint32_t lastSend = 0;
uint32_t lastDht = 0;
uint32_t lastClockSync = 0;
uint32_t lastBaselineSample = 0;
uint32_t warmupStarted = 0;
uint32_t lastDisplay = 0;
uint32_t lastBuzzerToggle = 0;

uint64_t epochOffset = 0;
bool clockSynced = false;
bool oledReady = false;
bool dhtValid = false;
bool baselineReady = false;
bool flame = false;
bool alarmActive = false;
bool buzzerOn = false;
uint32_t mqBaselineSum = 0;
uint16_t mqBaselineCount = 0;
uint16_t mqBaseline = 0;
uint16_t mq135Raw = 0;
uint16_t ldrRaw = 0;
float temperatureC = NAN;
float humidityPct = NAN;
String pendingUid;
String lastTransport = "boot";

static int clampInt(int value, int low, int high) {
  return value < low ? low : (value > high ? high : value);
}

static int ldrPercent(int raw) {
  const int span = max(1, LDR_BRIGHT_RAW - LDR_DARK_RAW);
  return clampInt((raw - LDR_DARK_RAW) * 100 / span, 0, 100);
}

static String oneDecimal(float value) {
  if (isnan(value) || isinf(value)) return "null";
  return String(value, 1);
}

static String u64String(uint64_t value) {
  char buffer[24];
  snprintf(buffer, sizeof(buffer), "%llu", static_cast<unsigned long long>(value));
  return String(buffer);
}

static uint64_t nowSeconds() {
  if (clockSynced) return epochOffset + millis() / 1000ULL;
  return 0;
}

static void hexLower(const uint8_t *bytes, size_t count, char *out) {
  constexpr char HEX_DIGITS[] = "0123456789abcdef";
  for (size_t i = 0; i < count; ++i) {
    out[i * 2] = HEX_DIGITS[bytes[i] >> 4];
    out[i * 2 + 1] = HEX_DIGITS[bytes[i] & 0x0F];
  }
  out[count * 2] = '\0';
}

static String hmacSha256(const String &message) {
  const mbedtls_md_info_t *sha256 =
      mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  uint8_t digest[32];
  if (!sha256 || mbedtls_md_hmac(
                    sha256,
                    reinterpret_cast<const uint8_t *>(TRIARCH_KEY_1),
                    strlen(TRIARCH_KEY_1),
                    reinterpret_cast<const uint8_t *>(message.c_str()),
                    message.length(), digest) != 0) {
    return "";
  }
  char encoded[65];
  hexLower(digest, sizeof(digest), encoded);
  return String(encoded);
}

// This key order is alphabetic and must remain aligned with Python's
// json.dumps(sort_keys=True, separators=(",", ":")).
static String buildCanonicalPayload(bool includeUid) {
  String json = "{";
  json += "\"flame\":";
  json += flame ? "true" : "false";
  json += ",\"ldr_pct\":" + String(ldrPercent(ldrRaw));
  json += ",\"mq135\":" + String(mq135Raw);
  json += ",\"mq135_base\":" + String(mqBaseline);
  json += ",\"queue\":0";
  json += ",\"ready\":";
  json += (baselineReady && dhtValid && clockSynced) ? "true" : "false";
  json += ",\"rh_pct\":" + oneDecimal(humidityPct);
  json += ",\"sos\":false";
  json += ",\"temp_c\":" + oneDecimal(temperatureC);
  if (includeUid) {
    json += ",\"uid\":\"" + pendingUid + "\"";
  }
  json += "}";
  return json;
}

static String buildPacket(uint64_t seq, uint64_t ts, const String &payload) {
  String stamp = u64String(ts);
  String message = String(NODE_NAME) + "|" + u64String(seq) +
                   "|" + stamp + "|" + payload;
  String signature = hmacSha256(message);
  if (signature.isEmpty()) return "";
  return "{\"node\":\"" + String(NODE_NAME) + "\",\"seq\":" +
         u64String(seq) + ",\"ts\":" + stamp +
         ",\"payload\":" + payload + ",\"sig\":\"" + signature + "\"}";
}

static bool setGatewayClock(uint64_t seconds) {
  if (seconds < 1700000000ULL) return false;
  struct timeval tv;
  tv.tv_sec = static_cast<time_t>(seconds);
  tv.tv_usec = 0;
  if (settimeofday(&tv, nullptr) != 0) return false;
  epochOffset = seconds - millis() / 1000ULL;
  clockSynced = true;
  return true;
}

static void syncGatewayClock() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  http.begin(String(GATEWAY_URL) + "/api/time");
  http.setConnectTimeout(1500);
  http.setTimeout(2000);
  const int code = http.GET();
  if (code == HTTP_CODE_OK) {
    JsonDocument doc;
    if (deserializeJson(doc, http.getString()) == DeserializationError::Ok) {
      const double serverTime = doc["server_time"] | 0.0;
      if (serverTime > 1700000000.0) setGatewayClock(static_cast<uint64_t>(serverTime));
    }
  }
  http.end();
  lastClockSync = millis();
}

static void readDhtIfDue() {
  if (millis() - lastDht < DHT_PERIOD_MS) return;
  lastDht = millis();
  const float t = dht.readTemperature();
  const float h = dht.readHumidity();
  if (!isnan(t) && !isnan(h) && t >= -40 && t <= 80 && h >= 0 && h <= 100) {
    temperatureC = t;
    humidityPct = h;
    dhtValid = true;
  } else {
    dhtValid = false;
  }
}

static void readAnalogAndDigital() {
  mq135Raw = static_cast<uint16_t>(analogRead(PIN_MQ135));
  ldrRaw = static_cast<uint16_t>(analogRead(PIN_LDR));
  const int flameLevel = digitalRead(PIN_FLAME);
  flame = FLAME_ACTIVE_LOW ? (flameLevel == LOW) : (flameLevel == HIGH);

  if (!baselineReady && millis() - warmupStarted >= MQ_WARMUP_MS &&
      mqBaselineCount > 0) {
    mqBaseline = mqBaselineSum / mqBaselineCount;
    baselineReady = mqBaseline > 0;
  }
  if (!baselineReady && millis() - lastBaselineSample >= BASELINE_SAMPLE_MS) {
    lastBaselineSample = millis();
    if (millis() - warmupStarted >= 5000 && mqBaselineCount < 60) {
      mqBaselineSum += mq135Raw;
      ++mqBaselineCount;
    }
  }
}

static bool gasSpike() {
  if (!baselineReady) return false;
  const uint32_t ratioLimit = static_cast<uint32_t>(mqBaseline * MQ_SPIKE_RATIO);
  return mq135Raw >= ratioLimit || mq135Raw >= mqBaseline + MQ_SPIKE_ABSOLUTE;
}

static void updateAlarm() {
  alarmActive = flame || gasSpike();
  digitalWrite(PIN_RED_LED, alarmActive ? HIGH : LOW);
  if (!alarmActive) {
    noTone(PIN_BUZZER);
    buzzerOn = false;
    return;
  }
  // Audible 2 kHz pulse: two hundred milliseconds on, two hundred off.
  if (millis() - lastBuzzerToggle >= 200) {
    lastBuzzerToggle = millis();
    buzzerOn = !buzzerOn;
    if (buzzerOn) tone(PIN_BUZZER, 2000);
    else noTone(PIN_BUZZER);
  }
}

static void readRfidSafe() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  String value;
  for (byte i = 0; i < rfid.uid.size; ++i) {
    if (rfid.uid.uidByte[i] < 0x10) value += "0";
    value += String(rfid.uid.uidByte[i], HEX);
  }
  value.toUpperCase();
  pendingUid = value;
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
}

static void applyGatewayResponse(const String &body) {
  JsonDocument doc;
  if (deserializeJson(doc, body) != DeserializationError::Ok) return;
  const char *hazard = doc["hazard_state"] | "";
  const bool gatewayAlarm = doc["alarm"] | false;
  if (gatewayAlarm || strcmp(hazard, "CRITICAL_FIRE") == 0 ||
      strcmp(hazard, "CRITICAL_GAS") == 0) {
    alarmActive = true;
  }
}

static void sendReading() {
  if (WiFi.status() != WL_CONNECTED || !clockSynced) {
    lastTransport = clockSynced ? "wifi-offline" : "clock-wait";
    return;
  }
  const bool includeUid = !pendingUid.isEmpty();
  const uint64_t nextSeq = sequenceNumber + 1;
  const uint64_t timestamp = nowSeconds();
  const String payload = buildCanonicalPayload(includeUid);
  const String packet = buildPacket(nextSeq, timestamp, payload);
  if (packet.isEmpty()) {
    lastTransport = "sign-error";
    return;
  }

  HTTPClient http;
  http.begin(String(GATEWAY_URL) + "/api/ingest");
  http.addHeader("Content-Type", "application/json");
  http.setConnectTimeout(1500);
  http.setTimeout(2500);
  const int code = http.POST(packet);
  if (code == 201) {
    sequenceNumber = nextSeq;
    prefs.putULong64("seq", sequenceNumber);
    lastTransport = "accepted";
    pendingUid = "";
    applyGatewayResponse(http.getString());
  } else {
    lastTransport = "HTTP " + String(code);
  }
  http.end();
}

static void drawDisplay() {
  if (!oledReady || millis() - lastDisplay < 1000) return;
  lastDisplay = millis();
  oled.clearDisplay();
  oled.setTextSize(1);
  oled.setTextColor(SSD1306_WHITE);
  oled.setCursor(0, 0);
  oled.println("TRIARCH  ESP-A");
  oled.print("Air: "); oled.println(mq135Raw);
  oled.print("MQ base: "); oled.println(baselineReady ? String(mqBaseline) : "warming");
  oled.print("T/H: ");
  if (dhtValid) {
    oled.print(String(temperatureC, 1)); oled.print("C "); oled.print(String(humidityPct, 0)); oled.println("%");
  } else oled.println("--");
  oled.print("Flame: "); oled.println(flame ? "YES" : "no");
  oled.print("Alarm: "); oled.println(alarmActive ? "ACTIVE" : "clear");
  oled.print("Link: "); oled.println(lastTransport);
  oled.display();
}

static void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_FLAME, INPUT_PULLUP);
  pinMode(PIN_RED_LED, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_RED_LED, LOW);
  noTone(PIN_BUZZER);
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_MQ135, ADC_11db);
  analogSetPinAttenuation(PIN_LDR, ADC_11db);

  prefs.begin("triarch-a", false);
  sequenceNumber = prefs.getULong64("seq", 0);
  warmupStarted = millis();
  dht.begin();

  Wire.begin(PIN_OLED_SDA, PIN_OLED_SCL);
  oledReady = oled.begin(SSD1306_SWITCHCAPVCC, OLED_ADDRESS);
  if (oledReady) {
    oled.clearDisplay();
    oled.setTextColor(SSD1306_WHITE);
    oled.setTextSize(1);
    oled.setCursor(0, 0);
    oled.println("TRIARCH ESP-A");
    oled.println("Starting sensors...");
    oled.display();
  }

  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_RC522_SS);
  rfid.PCD_Init();
  connectWifi();
}

void loop() {
  connectWifi();
  if (WiFi.status() == WL_CONNECTED &&
      (lastClockSync == 0 || millis() - lastClockSync >= CLOCK_PERIOD_MS)) {
    syncGatewayClock();
  }

  readDhtIfDue();
  readAnalogAndDigital();
  readRfidSafe();
  updateAlarm();
  drawDisplay();

  if (millis() - lastSend >= SEND_PERIOD_MS) {
    lastSend = millis();
    sendReading();
  }
  delay(5);
}
