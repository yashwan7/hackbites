#include <Arduino.h>
#include <mbedtls/md.h>

namespace {
constexpr size_t kMaxLine = 144;
char line[kMaxLine];
size_t lineLength = 0;
bool overflow = false;

bool decimalToken(const char *token, size_t maxDigits) {
  const size_t digits = strlen(token);
  if (digits == 0 || digits > maxDigits || token[0] == '0') {
    return false;
  }
  return strspn(token, "0123456789") == digits;
}

bool validKey(const char *key) {
  return strlen(key) == 64 && strspn(key, "0123456789abcdef") == 64;
}

void replyToCommand(char *command) {
  if (strcmp(command, "TRIARCH HELLO") == 0) {
    Serial.println("TRIARCH-BENCH/1");
    return;
  }

  char *cursor = nullptr;
  const char *verb = strtok_r(command, " ", &cursor);
  const char *target = strtok_r(nullptr, " ", &cursor);
  const char *sequence = strtok_r(nullptr, " ", &cursor);
  const char *timestamp = strtok_r(nullptr, " ", &cursor);
  const char *key = strtok_r(nullptr, " ", &cursor);
  const char *extra = strtok_r(nullptr, " ", &cursor);

  if (!verb || strcmp(verb, "SIGN") != 0 || !target || !sequence ||
      !timestamp || !key || extra || !decimalToken(sequence, 10) ||
      !decimalToken(timestamp, 11) || !validKey(key)) {
    Serial.println("ERR invalid_command");
    return;
  }

  const char *node;
  const char *payload;
  if (strcmp(target, "1") == 0) {
    node = "node_breathe_1";
    payload = "{\"mq135\":0,\"ready\":false}";
  } else if (strcmp(target, "2") == 0) {
    node = "node_breathe_2";
    payload = "{\"mq3\":0,\"ready\":false}";
  } else {
    Serial.println("ERR unknown_node");
    return;
  }

  // The fixed payload is already canonical JSON for TRIARCH's wire format.
  char message[96];
  const int length = snprintf(message, sizeof(message), "%s|%s|%s|%s",
                              node, sequence, timestamp, payload);
  if (length < 0 || static_cast<size_t>(length) >= sizeof(message)) {
    Serial.println("ERR message_size");
    return;
  }

  const auto *sha256 = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  unsigned char digest[32];
  if (!sha256 || mbedtls_md_hmac(sha256, reinterpret_cast<const unsigned char *>(key),
                                strlen(key), reinterpret_cast<const unsigned char *>(message),
                                length, digest) != 0) {
    Serial.println("ERR signing");
    return;
  }

  constexpr char hex[] = "0123456789abcdef";
  char signature[65];
  for (size_t i = 0; i < sizeof(digest); ++i) {
    signature[i * 2] = hex[digest[i] >> 4];
    signature[i * 2 + 1] = hex[digest[i] & 0x0F];
  }
  signature[64] = '\0';

  Serial.printf("{\"node\":\"%s\",\"seq\":%s,\"ts\":%s,\"payload\":%s,\"sig\":\"%s\"}\n",
                node, sequence, timestamp, payload, signature);
}
}  // namespace

void setup() {
  Serial.begin(115200);
}

void loop() {
  while (Serial.available()) {
    const int byte = Serial.read();
    if (byte == '\r') {
      continue;
    }
    if (byte == '\n') {
      if (overflow) {
        Serial.println("ERR line_too_long");
      } else if (lineLength > 0) {
        line[lineLength] = '\0';
        replyToCommand(line);
      }
      // The one-time test key is supplied over USB and is never persisted.
      memset(line, 0, sizeof(line));
      lineLength = 0;
      overflow = false;
    } else if (lineLength < sizeof(line) - 1) {
      line[lineLength++] = static_cast<char>(byte);
    } else {
      overflow = true;
    }
  }
  delay(1);
}
