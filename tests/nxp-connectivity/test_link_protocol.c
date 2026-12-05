/*
 * Host tests for firmware/nxp-connectivity. Fixed, deterministic inputs only.
 * Build/run: make -C tests/nxp-connectivity test
 */
#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "link_model.h"
#include "link_protocol.h"

static int g_fail, g_pass;
#define CHECK(cond) do { if (cond) { g_pass++; } else { g_fail++; \
    printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); } } while (0)
#define CHECK_EQ(a, b) do { long long _a = (long long)(a), _b = (long long)(b); \
    if (_a == _b) { g_pass++; } else { g_fail++; \
    printf("FAIL %s:%d: %s == %s (%lld vs %lld)\n", __FILE__, __LINE__, #a, #b, _a, _b); } } while (0)

/* Feeds a string; returns number of completed lines, last status/request. */
static int feed(link_protocol_t *p, const char *s, size_t n, uint32_t now,
                link_line_status_t *last, link_request_t *req)
{
    int lines = 0;
    for (size_t i = 0; i < n; ++i) {
        link_line_status_t st;
        if (link_protocol_feed(p, (uint8_t)s[i], now, &st, req)) {
            *last = st;
            lines++;
        }
    }
    return lines;
}

static link_line_status_t send(link_protocol_t *p, const char *s, uint32_t now, link_request_t *req)
{
    link_line_status_t st = (link_line_status_t)-1;
    link_request_t dummy;
    int lines = feed(p, s, strlen(s), now, &st, req ? req : &dummy);
    return lines == 1 ? st : (link_line_status_t)-2;
}

static const char *req_line(char *buf, size_t n, uint32_t id, uint64_t start, uint64_t end)
{
    snprintf(buf, n, "TRIARCH-LINK/1 %" PRIu32 " %" PRIu64 " %" PRIu64
             " 20 -61000 975 12500 2300 2 990\r\n", id, start, end);
    return buf;
}

#define T0 1764850000000ULL /* fixed UTC ms used in every vector */

static void test_valid_request_and_response(void)
{
    link_protocol_t p;
    link_request_t r;
    link_protocol_init(&p);
    const char *line = "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\r\n";
    CHECK_EQ(send(&p, line, 100, &r), LINK_LINE_ACCEPTED);
    CHECK_EQ(r.request_id, 7);
    CHECK(r.window_start_ms == 1764850000000ULL);
    CHECK(r.window_end_ms == 1764850010000ULL);
    CHECK_EQ(r.sample_count, 20);
    CHECK_EQ(r.feature[LINK_F_RSSI], -61000);
    CHECK_EQ(r.feature[LINK_F_PDR], 975);
    CHECK_EQ(r.feature[LINK_F_RTT], 12500);
    CHECK_EQ(r.feature[LINK_F_JITTER], 2300);
    CHECK_EQ(r.feature[LINK_F_LOSS_BURST], 2);
    CHECK_EQ(r.feature[LINK_F_AVAILABILITY], 990);

    link_result_t res;
    char out[LINK_MAX_RESPONSE];
    link_model_set_override(NULL);
    link_model_infer(&r, &res);
    CHECK_EQ(res.state, LINK_STATE_MODEL_UNAVAILABLE);
    size_t n = link_format_result(&res, out, sizeof(out));
    CHECK(n > 0 && strcmp(out, "TRIARCH-PRED/1 7 none model_unavailable -1 -1 -1\r\n") == 0);
    CHECK_EQ(p.counters.accepted, 1);
}

static void test_result_formatting(void)
{
    char out[LINK_MAX_RESPONSE];
    link_result_t r = {4294967295u, "lr-test", LINK_STATE_READY, 812, 188, 640};
    CHECK(link_format_result(&r, out, sizeof(out)) > 0);
    CHECK(strcmp(out, "TRIARCH-PRED/1 4294967295 lr-test ready 812 188 640\r\n") == 0);

    r.state = LINK_STATE_INSUFFICIENT; /* numeric fields forced to -1 */
    CHECK(link_format_result(&r, out, sizeof(out)) > 0);
    CHECK(strcmp(out, "TRIARCH-PRED/1 4294967295 lr-test insufficient -1 -1 -1\r\n") == 0);

    link_result_t bad = {1, "v", LINK_STATE_READY, 1001, 0, 0};
    CHECK_EQ(link_format_result(&bad, out, sizeof(out)), 0); /* out-of-range ready never sent */
    bad.score_permille = -1;
    CHECK_EQ(link_format_result(&bad, out, sizeof(out)), 0);
    link_result_t space = {1, "has space", LINK_STATE_MODEL_UNAVAILABLE, -1, -1, -1};
    CHECK_EQ(link_format_result(&space, out, sizeof(out)), 0);
    link_result_t ok = {1, "none", LINK_STATE_MODEL_UNAVAILABLE, -1, -1, -1};
    CHECK_EQ(link_format_result(&ok, out, 10), 0); /* buffer too small */
}

static void test_heartbeat_format(void)
{
    char hb[32];
    CHECK(link_format_heartbeat(0, hb, sizeof(hb)) == 17 && strcmp(hb, "TRIARCH-NXP/1 0\r\n") == 0);
    CHECK(link_format_heartbeat(4294967295u, hb, sizeof(hb)) > 0 &&
          strcmp(hb, "TRIARCH-NXP/1 4294967295\r\n") == 0);
    CHECK_EQ(link_format_heartbeat(1, hb, 8), 0);
    /* The request parser ignores heartbeat-shaped input instead of answering it. */
    link_protocol_t p;
    link_protocol_init(&p);
    CHECK_EQ(send(&p, "TRIARCH-NXP/1 5\r\n", 0, NULL), LINK_LINE_NOT_LINK);
}

static void test_partial_frames(void)
{
    link_protocol_t p;
    link_request_t r;
    link_line_status_t st = (link_line_status_t)-1;
    char buf[160];
    link_protocol_init(&p);
    req_line(buf, sizeof(buf), 1, T0, T0 + 10000);
    size_t n = strlen(buf);
    /* split into three fragments arriving within the partial timeout */
    CHECK_EQ(feed(&p, buf, 10, 0, &st, &r), 0);
    CHECK_EQ(feed(&p, buf + 10, 50, 400, &st, &r), 0);
    CHECK_EQ(feed(&p, buf + 60, n - 60, 900, &st, &r), 1);
    CHECK_EQ(st, LINK_LINE_ACCEPTED);
    CHECK_EQ(r.request_id, 1);
}

static void test_partial_timeout(void)
{
    link_protocol_t p;
    link_request_t r;
    link_line_status_t st = (link_line_status_t)-1;
    char buf[160];
    link_protocol_init(&p);
    req_line(buf, sizeof(buf), 1, T0, T0 + 10000);
    size_t n = strlen(buf);
    CHECK_EQ(feed(&p, buf, 30, 0, &st, &r), 0);
    link_protocol_poll(&p, 999);
    CHECK_EQ(p.counters.partial_timeouts, 0);
    link_protocol_poll(&p, 1000); /* idle 1 s -> fragment dropped */
    CHECK_EQ(p.counters.partial_timeouts, 1);
    CHECK_EQ(feed(&p, buf + 30, n - 30, 1001, &st, &r), 1);
    CHECK_EQ(st, LINK_LINE_NOT_LINK); /* tail alone is not a request */
    CHECK_EQ(send(&p, buf, 1100, &r), LINK_LINE_ACCEPTED);

    /* timeout is also enforced inside feed() without an explicit poll */
    link_protocol_init(&p);
    CHECK_EQ(feed(&p, buf, 30, 0, &st, &r), 0);
    CHECK_EQ(feed(&p, buf + 30, n - 30, 5000, &st, &r), 1);
    CHECK_EQ(st, LINK_LINE_NOT_LINK);
    CHECK_EQ(p.counters.partial_timeouts, 1);
}

static void test_oversized(void)
{
    link_protocol_t p;
    link_request_t r;
    link_line_status_t st = (link_line_status_t)-1;
    char big[400];
    memset(big, 'A', 300);
    memcpy(big, "TRIARCH-LINK/1 ", 15);
    big[300] = '\r';
    big[301] = '\n';
    link_protocol_init(&p);
    CHECK_EQ(feed(&p, big, 302, 0, &st, &r), 1); /* reported once, rest discarded */
    CHECK_EQ(st, LINK_LINE_OVERSIZED);
    CHECK_EQ(p.counters.oversized, 1);
    char buf[160];
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0, T0 + 10000), 10, &r), LINK_LINE_ACCEPTED);

    /* exactly LINK_MAX_LINE bytes including CR is still parsed (here: malformed) */
    char edge[LINK_MAX_LINE + 2];
    memset(edge, '9', LINK_MAX_LINE);
    memcpy(edge, "TRIARCH-LINK/1 ", 15);
    edge[LINK_MAX_LINE - 1] = '\r';
    edge[LINK_MAX_LINE] = '\n';
    CHECK_EQ(feed(&p, edge, LINK_MAX_LINE + 1, 20, &st, &r), 1);
    CHECK_EQ(st, LINK_LINE_MALFORMED);
}

static void test_malformed(void)
{
    static const char *bad[] = {
        "TRIARCH-LINK/1 7  1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\r\n", /* double space */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990 \r\n", /* trailing space */
        " TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\r\n", /* leading space: foreign */
        "TRIARCH-LINK/1 07 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\r\n", /* leading zero */
        "TRIARCH-LINK/1 +7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\r\n", /* plus sign */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2\r\n",      /* missing field */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990 1\r\n", /* extra field */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 97x 12500 2300 2 990\r\n",  /* letter */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -0 975 12500 2300 2 990\r\n",      /* -0 */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 1001 12500 2300 2 990\r\n", /* pdr > 1000 */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 1001\r\n", /* availability > 1000 */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 -2\r\n",   /* negative, not sentinel */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 1000 975 12500 2300 2 990\r\n",    /* rssi > 0 */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -128001 975 12500 2300 2 990\r\n", /* rssi < -128 dBm */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 60000001 2300 2 990\r\n", /* rtt > 60 s */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 65536 990\r\n", /* burst bound */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 99999999999\r\n", /* int32 overflow */
        "TRIARCH-LINK/1 4294967296 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\r\n", /* id > uint32 */
        "TRIARCH-LINK/1 7 1764850010000 1764850010000 20 -61000 975 12500 2300 2 990\r\n",  /* start == end */
        "TRIARCH-LINK/1 7 1764850010000 1764850000000 20 -61000 975 12500 2300 2 990\r\n",  /* end < start */
        "TRIARCH-LINK/1 7 1764850000000 1764850600001 20 -61000 975 12500 2300 2 990\r\n",  /* window > 10 min */
        "TRIARCH-LINK/1 7 17648500000000 17648500100000 20 -61000 975 12500 2300 2 990\r\n", /* 14-digit time */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 0 -61000 975 12500 2300 2 990\r\n",   /* zero samples */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 -20 -61000 975 12500 2300 2 990\r\n", /* negative count */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 990\n",    /* bare LF */
        "TRIARCH-LINK/1 7 1764850000000\r1764850010000 20 -61000 975 12500 2300 2 990\r\n", /* CR inside */
        "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300\t2 990\r\n", /* tab */
        "TRIARCH-LINK/1 \r\n",                                                             /* prefix only */
    };
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); ++i) {
        link_protocol_t p;
        link_protocol_init(&p);
        link_line_status_t st = send(&p, bad[i], 0, NULL);
        if (i == 2) {
            CHECK_EQ(st, LINK_LINE_NOT_LINK);
        } else if (st != LINK_LINE_MALFORMED) {
            printf("  case %zu gave %d\n", i, (int)st);
            CHECK(0);
        } else {
            CHECK(1);
        }
        CHECK_EQ(p.counters.accepted, 0);
    }
    link_protocol_t p;
    link_protocol_init(&p);
    const char nonascii[] = "TRIARCH-LINK/1 7 1764850000000 1764850010000 20 -61000 975 12500 2300 2 99\xe9\r\n";
    CHECK_EQ(send(&p, nonascii, 0, NULL), LINK_LINE_MALFORMED);
    CHECK_EQ(send(&p, "triarch-link/1 7\r\n", 0, NULL), LINK_LINE_NOT_LINK);
    CHECK_EQ(send(&p, "TRIARCH-LINK/2 7 1 2 3 4 5 6 7 8 9\r\n", 0, NULL), LINK_LINE_NOT_LINK);
    CHECK_EQ(send(&p, "\r\n", 0, NULL), LINK_LINE_NOT_LINK);
    /* a valid request right after garbage still parses */
    char buf[160];
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
}

static void test_bounds_accepted(void)
{
    link_protocol_t p;
    link_request_t r;
    link_protocol_init(&p);
    CHECK_EQ(send(&p, "TRIARCH-LINK/1 0 0 600000 1 -128000 0 0 0 0 0\r\n", 0, &r), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, "TRIARCH-LINK/1 1 9999999999000 9999999999999 4294967295 0 1000 60000000 60000000 65535 1000\r\n",
                  10, &r), LINK_LINE_ACCEPTED);
    CHECK_EQ(r.sample_count, 4294967295u);
}

static void test_missing_inputs(void)
{
    static const char *lines[] = {
        "TRIARCH-LINK/1 1 1764850000000 1764850010000 20 -1 975 12500 2300 2 990\r\n",
        "TRIARCH-LINK/1 2 1764850010000 1764850020000 20 -61000 -1 12500 2300 2 990\r\n",
        "TRIARCH-LINK/1 3 1764850020000 1764850030000 20 -61000 975 -1 2300 2 990\r\n",
        "TRIARCH-LINK/1 4 1764850030000 1764850040000 20 -61000 975 12500 -1 2 990\r\n",
        "TRIARCH-LINK/1 5 1764850040000 1764850050000 20 -61000 975 12500 2300 -1 990\r\n",
        "TRIARCH-LINK/1 6 1764850050000 1764850060000 20 -61000 975 12500 2300 2 -1\r\n",
        "TRIARCH-LINK/1 7 1764850060000 1764850070000 20 -1 -1 -1 -1 -1 -1\r\n",
    };
    link_protocol_t p;
    link_request_t r;
    link_protocol_init(&p);
    for (size_t i = 0; i < sizeof(lines) / sizeof(lines[0]); ++i) {
        CHECK_EQ(send(&p, lines[i], (uint32_t)(i * 1000), &r), LINK_LINE_MISSING_INPUT);
        CHECK_EQ(r.request_id, i + 1);
    }
    /* even an approved model refuses a sentinel input */
    static const int8_t w[6] = {1, 1, 1, 1, 1, 1};
    static const link_dense_layer_t layer = {6, 1, 0, w, NULL, 1, 0, 0, -128, 127};
    link_model_t m;
    memset(&m, 0, sizeof(m));
    m.version = "t";
    m.approved = true;
    m.layers = &layer;
    m.layer_count = 1;
    link_model_set_override(&m);
    link_result_t res;
    link_model_infer(&r, &res);
    CHECK_EQ(res.state, LINK_STATE_INSUFFICIENT);
    CHECK_EQ(res.score_permille, -1);
    link_model_set_override(NULL);
}

static void test_replay_and_wrap(void)
{
    link_protocol_t p;
    char buf[160];
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 10, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 10, T0 + 1000, T0 + 11000), 100, NULL), LINK_LINE_REPLAY);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 9, T0 + 1000, T0 + 11000), 200, NULL), LINK_LINE_REPLAY);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 11, T0 + 1000, T0 + 11000), 300, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 11 + 0x80000000u, T0 + 2000, T0 + 12000), 400, NULL),
             LINK_LINE_REPLAY); /* jump of 2^31 is ambiguous -> rejected */
    CHECK_EQ(p.counters.replay, 3);
    /* uint32 wrap */
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 4294967294u, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 4294967295u, T0 + 1000, T0 + 11000), 1000, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 0, T0 + 2000, T0 + 12000), 2000, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 4294967295u, T0 + 3000, T0 + 13000), 3000, NULL), LINK_LINE_REPLAY);
    /* skipped ids (gateway timeouts) are fine */
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 50, T0 + 3000, T0 + 13000), 3000, NULL), LINK_LINE_ACCEPTED);
}

static void test_stale_windows(void)
{
    link_protocol_t p;
    char buf[160];
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
    /* Two nodes may share a window end; only the request id must advance. */
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 2, T0, T0 + 10000), 1000, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(p.last_window_rx_ms, 0);
    /* backward window */
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 3, T0 - 5000, T0 + 5000), 2000, NULL), LINK_LINE_STALE);
    /* stale ids are consumed, so they cannot be replayed */
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 3, T0 + 1000, T0 + 11000), 2100, NULL), LINK_LINE_REPLAY);
    /* advancing window accepted */
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 4, T0 + 1000, T0 + 11000), 3000, NULL), LINK_LINE_ACCEPTED);
    /* 40 s later locally but the window only moved 1 s: older than LINK_STALE_MS */
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 5, T0 + 2000, T0 + 12000), 43000, NULL), LINK_LINE_STALE);
    /* a fresh window at that time is accepted */
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 6, T0 + 41000, T0 + 51000), 44000, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(p.counters.stale, 2);
}

static void test_equal_windows_expire(void)
{
    link_protocol_t p;
    char buf[160];
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 2, T0, T0 + 10000), 1000, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 2, T0, T0 + 10000), 1001, NULL), LINK_LINE_REPLAY);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 3, T0, T0 + 10000), 30000, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(p.last_window_rx_ms, 0);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 4, T0, T0 + 10000), 30001, NULL), LINK_LINE_STALE);
}

static void test_clock_step_recovers(void)
{
    /* UNO Q clock stepped back 1 h: stale until the 60 s window reference expires, then recovers. */
    link_protocol_t p;
    char buf[160];
    uint64_t back = T0 - 3600000ULL;
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 2, back, back + 10000), 1000, NULL), LINK_LINE_STALE);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 3, back + 1000, back + 11000), 59999, NULL), LINK_LINE_STALE);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 4, back + 2000, back + 12000), 60000, NULL), LINK_LINE_ACCEPTED);
}

static void test_timeout_unplug_reconnect(void)
{
    /* Gateway restarts after unplug: its ids restart at 1. Within 5 s it is a replay;
     * after LINK_IDLE_RESYNC_MS without a valid request a new baseline is accepted. */
    link_protocol_t p;
    char buf[160];
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 900, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0 + 2000, T0 + 12000), 4999, NULL), LINK_LINE_REPLAY);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0 + 5000, T0 + 15000), 5000, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 2, T0 + 6000, T0 + 16000), 6000, NULL), LINK_LINE_ACCEPTED);
    /* cable pulled mid-frame: half a line, silence, then a clean line after reconnect */
    link_line_status_t st = (link_line_status_t)-1;
    link_request_t r;
    req_line(buf, sizeof(buf), 3, T0 + 7000, T0 + 17000);
    CHECK_EQ(feed(&p, buf, 40, 7000, &st, &r), 0);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 3, T0 + 20000, T0 + 30000), 20000, &r), LINK_LINE_ACCEPTED);
    CHECK_EQ(p.counters.partial_timeouts, 1);
    /* ms tick wrap (49.7 days) */
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0, T0 + 10000), 4294967000u, NULL), LINK_LINE_ACCEPTED);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 1, T0 + 1000, T0 + 11000), 100, NULL), LINK_LINE_REPLAY);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 2, T0 + 1000, T0 + 11000), 200, NULL), LINK_LINE_ACCEPTED);
}

static void test_board_reset(void)
{
    /* NXP reset clears state: the next request is a new baseline, even with a lower id. */
    link_protocol_t p;
    char buf[160];
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 500, T0, T0 + 10000), 0, NULL), LINK_LINE_ACCEPTED);
    link_protocol_init(&p); /* reset */
    CHECK_EQ(p.counters.accepted, 0);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 499, T0 - 10000, T0), 10, NULL), LINK_LINE_ACCEPTED);
    /* reset mid-line: partial bytes from before the reset are gone */
    link_line_status_t st = (link_line_status_t)-1;
    link_request_t r;
    req_line(buf, sizeof(buf), 600, T0 + 10000, T0 + 20000);
    CHECK_EQ(feed(&p, buf, 25, 20, &st, &r), 0);
    link_protocol_init(&p);
    CHECK_EQ(send(&p, req_line(buf, sizeof(buf), 600, T0 + 10000, T0 + 20000), 30, NULL), LINK_LINE_ACCEPTED);
    /* overrun discard behaves like a dropped fragment */
    CHECK_EQ(feed(&p, buf, 25, 40, &st, &r), 0);
    link_protocol_discard_partial(&p);
    CHECK_EQ(feed(&p, buf + 25, strlen(buf) - 25, 41, &st, &r), 1);
    CHECK_EQ(st, LINK_LINE_NOT_LINK);
}

/* ---- int8 kernel arithmetic: hand-computed fixed vectors (not model tests) ---- */

static void test_int8_kernels(void)
{
    CHECK_EQ(link_rshift_round(5, 1), 3);    /* 2.5 -> 3 */
    CHECK_EQ(link_rshift_round(-5, 1), -3);  /* -2.5 -> -3 */
    CHECK_EQ(link_rshift_round(4, 1), 2);
    CHECK_EQ(link_rshift_round(-7, 2), -2);  /* -1.75 -> -2 */
    CHECK_EQ(link_rshift_round(7, 0), 7);
    CHECK_EQ(link_clamp_s8(300, -128, 127), 127);
    CHECK_EQ(link_clamp_s8(-300, -128, 127), -128);

    link_input_quant_t q = {-61000, 1, 10, -5}; /* (x + 61000) / 1024 - 5 */
    CHECK_EQ(link_quantize_input(-61000, &q), -5);
    CHECK_EQ(link_quantize_input(-50760, &q), 5);   /* 10240/1024 = 10 */
    CHECK_EQ(link_quantize_input(-60488, &q), -4);  /* 512/1024 = 0.5 -> 1 */
    CHECK_EQ(link_quantize_input(0, &q), 55);       /* 61000/1024 = 59.57 -> 60 */
    CHECK_EQ(link_quantize_input(200000, &q), 127); /* clipped */

    static const int8_t w[2 * 3] = {1, -2, 3, 127, 127, 127};
    static const int32_t b[2] = {10, -5};
    link_dense_layer_t l = {3, 2, 1, w, b, 3, 2, 4, -128, 127};
    int8_t in[3] = {5, -3, 1};       /* centred: 4, -4, 0 */
    int8_t out[2];
    CHECK(link_dense_s8(&l, in, out));
    /* row0: 10 + 4 + 8 + 0 = 22 -> 22*3/4 = 16.5 -> 17 + 4 = 21 */
    CHECK_EQ(out[0], 21);
    /* row1: -5 + 508 - 508 + 0 = -5 -> -15/4 = -3.75 -> -4 + 4 = 0 */
    CHECK_EQ(out[1], 0);
    l.act_min = 4; /* ReLU at zero point */
    in[0] = -128; in[1] = -128; in[2] = -128;
    CHECK(link_dense_s8(&l, in, out));
    CHECK_EQ(out[1], 4);

    /* accumulator overflow is detected, not wrapped */
    static const int8_t wbig[1] = {127};
    static const int32_t bbig[1] = {INT32_MAX};
    link_dense_layer_t ov = {1, 1, 0, wbig, bbig, 1, 0, 0, -128, 127};
    int8_t one[1] = {1};
    CHECK(!link_dense_s8(&ov, one, out));
    link_dense_layer_t shape = {0, 1, 0, wbig, bbig, 1, 0, 0, -128, 127};
    CHECK(!link_dense_s8(&shape, one, out));
}

static void test_model_pipeline_mechanics(void)
{
    /* Mechanics only: a hand-written identity-like network, NOT a trained model. */
    static const int8_t w[3 * 6] = {
        1, 0, 0, 0, 0, 0,
        0, 1, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 1};
    static const link_dense_layer_t layer = {6, 3, 0, w, NULL, 1, 0, 0, -128, 127};
    link_model_t m;
    memset(&m, 0, sizeof(m));
    m.version = "mechanics-only";
    m.approved = true;
    for (int i = 0; i < LINK_FEATURE_COUNT; ++i) {
        link_input_quant_t iq = {0, 1, 3, -128}; /* x/8 - 128 */
        m.input[i] = iq;
    }
    m.layers = &layer;
    m.layer_count = 1;
    m.score_index = 0;
    m.risk_index = 1;
    m.confidence_index = 2;
    m.head_zero_point = -128;
    m.head_mult = 4;
    m.head_shift = 0; /* (q + 128) * 4 */

    link_request_t r;
    memset(&r, 0, sizeof(r));
    r.request_id = 42;
    r.feature[LINK_F_RSSI] = 800;  /* -> q -28 -> 400; contrived to stay in range */
    r.feature[LINK_F_PDR] = 400;   /* -> q -78 -> 200 */
    r.feature[LINK_F_AVAILABILITY] = 1000; /* -> q -3 -> 500 */
    link_model_set_override(&m);
    link_result_t res;
    link_model_infer(&r, &res);
    CHECK_EQ(res.state, LINK_STATE_READY);
    CHECK_EQ(res.request_id, 42);
    CHECK_EQ(res.score_permille, 400);
    CHECK_EQ(res.risk_permille, 200);
    CHECK_EQ(res.confidence_permille, 500);

    /* head outside 0..1000 -> no numeric result */
    m.head_mult = 100;
    link_model_infer(&r, &res);
    CHECK_EQ(res.state, LINK_STATE_MODEL_UNAVAILABLE);
    CHECK_EQ(res.score_permille, -1);
    m.head_mult = 4;
    /* unapproved model -> unavailable even if present */
    m.approved = false;
    link_model_infer(&r, &res);
    CHECK_EQ(res.state, LINK_STATE_MODEL_UNAVAILABLE);
    m.approved = true;
    /* shape mismatch -> unavailable */
    static const link_dense_layer_t badl = {5, 3, 0, w, NULL, 1, 0, 0, -128, 127};
    m.layers = &badl;
    link_model_infer(&r, &res);
    CHECK_EQ(res.state, LINK_STATE_MODEL_UNAVAILABLE);
    link_model_set_override(NULL);
}

static void test_compiled_model_is_disabled(void)
{
    link_model_set_override(NULL);
    CHECK(link_model_active() == NULL); /* no approved model is compiled in */
    link_request_t r;
    memset(&r, 0, sizeof(r));
    r.request_id = 3;
    link_result_t res;
    link_model_infer(&r, &res);
    CHECK_EQ(res.state, LINK_STATE_MODEL_UNAVAILABLE);
    CHECK(strcmp(res.model_version, "none") == 0);
    CHECK_EQ(res.score_permille, -1);
    CHECK_EQ(res.risk_permille, -1);
    CHECK_EQ(res.confidence_permille, -1);
}

int main(void)
{
    test_valid_request_and_response();
    test_result_formatting();
    test_heartbeat_format();
    test_partial_frames();
    test_partial_timeout();
    test_oversized();
    test_malformed();
    test_bounds_accepted();
    test_missing_inputs();
    test_replay_and_wrap();
    test_stale_windows();
    test_equal_windows_expire();
    test_clock_step_recovers();
    test_timeout_unplug_reconnect();
    test_board_reset();
    test_int8_kernels();
    test_model_pipeline_mechanics();
    test_compiled_model_is_disabled();
    printf("%d passed, %d failed\n", g_pass, g_fail);
    return g_fail != 0;
}
