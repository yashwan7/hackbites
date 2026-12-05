/*
 * TRIARCH NXP connectivity request/response protocol (PROPOSED, not frozen).
 *
 * Portable C99: no SDK, no heap, no floating point, no blocking. The firmware
 * feeds received bytes and a millisecond tick; host tests feed the same calls.
 *
 * Request  : TRIARCH-LINK/1 <request_id> <window_start_unix_ms> <window_end_unix_ms>
 *            <sample_count> <rssi_dbm_milli> <pdr_permille> <rtt_ms_milli>
 *            <jitter_ms_milli> <max_loss_burst> <availability_permille>\r\n
 * Response : TRIARCH-PRED/1 <request_id> <model_version> <state>
 *            <score_permille> <risk_permille> <confidence_permille>\r\n
 * Heartbeat: TRIARCH-NXP/1 <uint32>\r\n   (unchanged from firmware/nxp-heartbeat)
 *
 * Every bound marked PROVISIONAL below must be confirmed against
 * docs/DEMO_PLAN.md and agreed with Codex before the contract is frozen.
 */
#ifndef TRIARCH_LINK_PROTOCOL_H
#define TRIARCH_LINK_PROTOCOL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define LINK_FEATURE_COUNT 6
#define LINK_SENTINEL_UNAVAILABLE (-1)

/* Longest legal request is 15 + 10 + 2*13 + 10 + 6*11 + 10 separators < 140. */
#define LINK_MAX_LINE 160u
#define LINK_MAX_RESPONSE 96u

/* PROVISIONAL bounds and timing (see docs/nxp-connectivity/README.md). */
#define LINK_RSSI_MIN_MILLI (-128000) /* ESP32 driver reports int8 dBm */
#define LINK_RSSI_MAX_MILLI 0
#define LINK_PERMILLE_MAX 1000
#define LINK_RTT_MAX_MILLI 60000000   /* 60 s */
#define LINK_JITTER_MAX_MILLI 60000000
#define LINK_LOSS_BURST_MAX 65535
#define LINK_WINDOW_MAX_MS 600000u    /* window length <= 10 min */
#define LINK_UNIX_MS_MAX 9999999999999ULL /* 13 digits */
#define LINK_STALE_MS 30000u          /* window_end older than host clock estimate */
#define LINK_IDLE_RESYNC_MS 5000u     /* no advancing request -> new request-id baseline */
#define LINK_CLOCK_RESYNC_MS 60000u   /* no fresh window -> new window-time reference */
#define LINK_PARTIAL_TIMEOUT_MS 1000u /* incomplete line discarded after this gap */

typedef enum {
    LINK_F_RSSI = 0,
    LINK_F_PDR,
    LINK_F_RTT,
    LINK_F_JITTER,
    LINK_F_LOSS_BURST,
    LINK_F_AVAILABILITY
} link_feature_index_t;

typedef struct {
    uint32_t request_id;
    uint64_t window_start_ms;
    uint64_t window_end_ms;
    uint32_t sample_count;
    int32_t feature[LINK_FEATURE_COUNT]; /* order = link_feature_index_t */
} link_request_t;

typedef enum {
    LINK_STATE_READY = 0,
    LINK_STATE_INSUFFICIENT,
    LINK_STATE_MODEL_UNAVAILABLE
} link_state_t;

typedef struct {
    uint32_t request_id;
    const char *model_version; /* single token, no spaces */
    link_state_t state;
    int32_t score_permille;      /* -1 unless READY */
    int32_t risk_permille;       /* -1 unless READY */
    int32_t confidence_permille; /* -1 unless READY */
} link_result_t;

/* Outcome of one complete line. */
typedef enum {
    LINK_LINE_ACCEPTED = 0,     /* valid, fresh, all inputs present -> run model */
    LINK_LINE_MISSING_INPUT,    /* valid but a -1 sentinel -> respond insufficient */
    LINK_LINE_STALE,            /* old/backward window -> respond insufficient */
    LINK_LINE_REPLAY,           /* request id did not advance -> no response */
    LINK_LINE_MALFORMED,        /* syntax/range error -> no response */
    LINK_LINE_OVERSIZED,        /* > LINK_MAX_LINE -> no response */
    LINK_LINE_NOT_LINK          /* other prefix (ignored) */
} link_line_status_t;

typedef struct {
    uint32_t accepted;
    uint32_t missing_input;
    uint32_t stale;
    uint32_t replay;
    uint32_t malformed;
    uint32_t oversized;
    uint32_t partial_timeouts;
    uint32_t ignored;
} link_counters_t;

typedef struct {
    char line[LINK_MAX_LINE + 1];
    size_t length;
    bool overflow;        /* discarding until end of line */
    bool saw_cr;
    uint32_t last_byte_ms;
    bool have_partial;

    bool have_baseline;   /* request-id reference established */
    uint32_t last_request_id;
    uint32_t last_valid_rx_ms;

    bool have_window_ref; /* window-time reference established */
    uint64_t last_window_end_ms;
    uint32_t last_window_rx_ms;

    link_counters_t counters;
} link_protocol_t;

/* Called once at boot (and models a board reset in tests). */
void link_protocol_init(link_protocol_t *p);

/*
 * Feed one received byte. Returns true when a full line was completed (CRLF)
 * or rejected as oversized; *status then holds the verdict and *request the
 * parsed request when status is ACCEPTED, MISSING_INPUT or STALE.
 */
bool link_protocol_feed(link_protocol_t *p, uint8_t byte, uint32_t now_ms,
                        link_line_status_t *status, link_request_t *request);

/* Drops any partial line, e.g. after a UART overrun so bytes are never spliced. */
void link_protocol_discard_partial(link_protocol_t *p);

/* Call periodically: drops a partial line idle for LINK_PARTIAL_TIMEOUT_MS. */
void link_protocol_poll(link_protocol_t *p, uint32_t now_ms);

/* Pure parser for one line without CRLF (exposed for tests). */
link_line_status_t link_parse_request(const char *line, size_t length, link_request_t *out);

/* Formats a result line ending in CRLF. Returns length, or 0 on error. */
size_t link_format_result(const link_result_t *r, char *buf, size_t size);

/* Formats the unchanged heartbeat line. Returns length, or 0 on error. */
size_t link_format_heartbeat(uint32_t sequence, char *buf, size_t size);

const char *link_state_name(link_state_t s);

#endif
