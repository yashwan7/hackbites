#include "link_protocol.h"

#include <string.h>

static const char k_link_prefix[] = "TRIARCH-LINK/1 ";
#define LINK_PREFIX_LEN (sizeof(k_link_prefix) - 1u)

void link_protocol_init(link_protocol_t *p)
{
    memset(p, 0, sizeof(*p));
}

/* ---- strict decimal token parsing ------------------------------------ */

typedef struct {
    const char *cur;
    const char *end;
} cursor_t;

/* Next token up to one space; requires exactly one separator between tokens. */
static bool next_token(cursor_t *c, const char **tok, size_t *len, bool last)
{
    const char *s = c->cur;
    const char *e = s;
    while (e < c->end && *e != ' ') {
        ++e;
    }
    if (e == s) {
        return false; /* empty token: leading, double or trailing space */
    }
    *tok = s;
    *len = (size_t)(e - s);
    if (last) {
        if (e != c->end) {
            return false; /* extra fields */
        }
        c->cur = e;
    } else {
        if (e == c->end) {
            return false; /* missing fields */
        }
        c->cur = e + 1; /* skip the single space */
    }
    return true;
}

/* Unsigned base-10, no sign, no leading zeros (except "0"), overflow-checked. */
static bool parse_u64(const char *t, size_t n, uint64_t max, uint64_t *out)
{
    uint64_t v = 0;
    if (n == 0 || n > 20 || (n > 1 && t[0] == '0')) {
        return false;
    }
    for (size_t i = 0; i < n; ++i) {
        if (t[i] < '0' || t[i] > '9') {
            return false;
        }
        uint64_t d = (uint64_t)(t[i] - '0');
        if (v > (max - d) / 10u) {
            return false;
        }
        v = v * 10u + d;
    }
    *out = v;
    return true;
}

/* Signed feature: "-1" is the unavailable sentinel, otherwise [lo, hi]. "-0" rejected. */
static bool parse_feature(const char *t, size_t n, int32_t lo, int32_t hi, int32_t *out)
{
    bool neg = false;
    uint64_t mag;
    if (n > 0 && t[0] == '-') {
        neg = true;
        ++t;
        --n;
    }
    if (!parse_u64(t, n, 2147483648ULL, &mag)) {
        return false;
    }
    if (neg && mag == 0u) {
        return false;
    }
    int64_t v = neg ? -(int64_t)mag : (int64_t)mag;
    if (v == LINK_SENTINEL_UNAVAILABLE) {
        *out = LINK_SENTINEL_UNAVAILABLE;
        return true;
    }
    if (v < lo || v > hi) {
        return false;
    }
    *out = (int32_t)v;
    return true;
}

link_line_status_t link_parse_request(const char *line, size_t length, link_request_t *out)
{
    static const int32_t lo[LINK_FEATURE_COUNT] = {
        LINK_RSSI_MIN_MILLI, 0, 0, 0, 0, 0};
    static const int32_t hi[LINK_FEATURE_COUNT] = {
        LINK_RSSI_MAX_MILLI, LINK_PERMILLE_MAX, LINK_RTT_MAX_MILLI,
        LINK_JITTER_MAX_MILLI, LINK_LOSS_BURST_MAX, LINK_PERMILLE_MAX};

    if (length < LINK_PREFIX_LEN || memcmp(line, k_link_prefix, LINK_PREFIX_LEN) != 0) {
        return LINK_LINE_NOT_LINK;
    }
    for (size_t i = 0; i < length; ++i) {
        unsigned char ch = (unsigned char)line[i];
        if (ch < 0x20u || ch > 0x7Eu) {
            return LINK_LINE_MALFORMED;
        }
    }

    cursor_t c = {line + LINK_PREFIX_LEN, line + length};
    const char *t;
    size_t n;
    uint64_t u;
    link_request_t r;
    memset(&r, 0, sizeof(r));

    if (!next_token(&c, &t, &n, false) || !parse_u64(t, n, UINT32_MAX, &u)) {
        return LINK_LINE_MALFORMED;
    }
    r.request_id = (uint32_t)u;
    if (!next_token(&c, &t, &n, false) || !parse_u64(t, n, LINK_UNIX_MS_MAX, &r.window_start_ms)) {
        return LINK_LINE_MALFORMED;
    }
    if (!next_token(&c, &t, &n, false) || !parse_u64(t, n, LINK_UNIX_MS_MAX, &r.window_end_ms)) {
        return LINK_LINE_MALFORMED;
    }
    if (r.window_end_ms <= r.window_start_ms ||
        r.window_end_ms - r.window_start_ms > LINK_WINDOW_MAX_MS) {
        return LINK_LINE_MALFORMED;
    }
    if (!next_token(&c, &t, &n, false) || !parse_u64(t, n, UINT32_MAX, &u) || u == 0u) {
        return LINK_LINE_MALFORMED;
    }
    r.sample_count = (uint32_t)u;
    for (int i = 0; i < LINK_FEATURE_COUNT; ++i) {
        bool last = (i == LINK_FEATURE_COUNT - 1);
        if (!next_token(&c, &t, &n, last) || !parse_feature(t, n, lo[i], hi[i], &r.feature[i])) {
            return LINK_LINE_MALFORMED;
        }
    }
    *out = r;
    return LINK_LINE_ACCEPTED;
}

/* ---- sequencing: replay, stale, idle resync -------------------------- */

static link_line_status_t check_sequence(link_protocol_t *p, const link_request_t *r, uint32_t now_ms)
{
    bool id_ref = p->have_baseline &&
                  (uint32_t)(now_ms - p->last_valid_rx_ms) < LINK_IDLE_RESYNC_MS;
    if (id_ref) {
        /* Serial-number comparison: an advance of 1 .. 2^31-1 is valid, so uint32 wrap works. */
        int32_t step = (int32_t)(r->request_id - p->last_request_id);
        if (step <= 0) {
            return LINK_LINE_REPLAY; /* reference unchanged */
        }
    }
    p->have_baseline = true;
    p->last_request_id = r->request_id;
    p->last_valid_rx_ms = now_ms;

    uint32_t since = (uint32_t)(now_ms - p->last_window_rx_ms);
    bool window_ref = p->have_window_ref && since < LINK_CLOCK_RESYNC_MS;
    if (window_ref) {
        /* The UNO Q clock should have advanced about as far as ours since the last fresh window. */
        uint64_t estimate = p->last_window_end_ms + since;
        if (r->window_end_ms < p->last_window_end_ms ||
            r->window_end_ms + LINK_STALE_MS < estimate) {
            return LINK_LINE_STALE; /* a stale window never moves the reference */
        }
    }
    /* Two nodes can share a window end. A second request must not move the
     * clock anchor and make an unchanged window appear fresh indefinitely. */
    if (!window_ref || r->window_end_ms > p->last_window_end_ms) {
        p->have_window_ref = true;
        p->last_window_end_ms = r->window_end_ms;
        p->last_window_rx_ms = now_ms;
    }

    for (int i = 0; i < LINK_FEATURE_COUNT; ++i) {
        if (r->feature[i] == LINK_SENTINEL_UNAVAILABLE) {
            return LINK_LINE_MISSING_INPUT;
        }
    }
    return LINK_LINE_ACCEPTED;
}

static void count(link_protocol_t *p, link_line_status_t s)
{
    switch (s) {
    case LINK_LINE_ACCEPTED: p->counters.accepted++; break;
    case LINK_LINE_MISSING_INPUT: p->counters.missing_input++; break;
    case LINK_LINE_STALE: p->counters.stale++; break;
    case LINK_LINE_REPLAY: p->counters.replay++; break;
    case LINK_LINE_MALFORMED: p->counters.malformed++; break;
    case LINK_LINE_OVERSIZED: p->counters.oversized++; break;
    case LINK_LINE_NOT_LINK: p->counters.ignored++; break;
    }
}

static void reset_line(link_protocol_t *p)
{
    p->length = 0;
    p->overflow = false;
    p->have_partial = false;
}

void link_protocol_discard_partial(link_protocol_t *p)
{
    if (p->have_partial) {
        p->counters.partial_timeouts++;
    }
    reset_line(p);
}

void link_protocol_poll(link_protocol_t *p, uint32_t now_ms)
{
    if (p->have_partial && (uint32_t)(now_ms - p->last_byte_ms) >= LINK_PARTIAL_TIMEOUT_MS) {
        p->counters.partial_timeouts++;
        reset_line(p);
    }
}

bool link_protocol_feed(link_protocol_t *p, uint8_t byte, uint32_t now_ms,
                        link_line_status_t *status, link_request_t *request)
{
    link_protocol_poll(p, now_ms);
    p->last_byte_ms = now_ms;
    p->have_partial = true;

    if (byte == '\n') {
        bool was_overflow = p->overflow;
        size_t n = p->length;
        reset_line(p);
        if (was_overflow) {
            return false; /* already reported as OVERSIZED */
        }
        link_line_status_t s;
        if (n == 0 || p->line[n - 1] != '\r') {
            /* bare LF; ignore an empty bare line, reject anything else */
            s = (n == 0) ? LINK_LINE_NOT_LINK : LINK_LINE_MALFORMED;
        } else {
            link_request_t r;
            s = link_parse_request(p->line, n - 1, &r);
            if (s == LINK_LINE_ACCEPTED) {
                s = check_sequence(p, &r, now_ms);
                if (s != LINK_LINE_REPLAY && request != NULL) {
                    *request = r;
                }
            }
        }
        count(p, s);
        *status = s;
        return true;
    }

    if (p->overflow) {
        return false;
    }
    if (p->length >= LINK_MAX_LINE) {
        p->overflow = true;
        count(p, LINK_LINE_OVERSIZED);
        *status = LINK_LINE_OVERSIZED;
        return true;
    }
    p->line[p->length++] = (char)byte;
    return false;
}

/* ---- formatting ------------------------------------------------------- */

typedef struct {
    char *buf;
    size_t size;
    size_t len;
    bool ok;
} writer_t;

static void put_str(writer_t *w, const char *s)
{
    while (*s != '\0') {
        if (w->len + 1u >= w->size) {
            w->ok = false;
            return;
        }
        w->buf[w->len++] = *s++;
    }
}

static void put_u32(writer_t *w, uint32_t v)
{
    char tmp[11];
    int i = 10;
    tmp[i] = '\0';
    do {
        tmp[--i] = (char)('0' + (v % 10u));
        v /= 10u;
    } while (v != 0u);
    put_str(w, &tmp[i]);
}

static void put_i32(writer_t *w, int32_t v)
{
    if (v < 0) {
        put_str(w, "-");
        put_u32(w, (uint32_t)(-(int64_t)v));
    } else {
        put_u32(w, (uint32_t)v);
    }
}

static bool valid_token(const char *s)
{
    if (s == NULL || *s == '\0') {
        return false;
    }
    for (; *s != '\0'; ++s) {
        if ((unsigned char)*s <= 0x20u || (unsigned char)*s > 0x7Eu) {
            return false;
        }
    }
    return true;
}

const char *link_state_name(link_state_t s)
{
    switch (s) {
    case LINK_STATE_READY: return "ready";
    case LINK_STATE_INSUFFICIENT: return "insufficient";
    case LINK_STATE_MODEL_UNAVAILABLE: return "model_unavailable";
    }
    return NULL;
}

static bool permille_ok(int32_t v)
{
    return v >= 0 && v <= LINK_PERMILLE_MAX;
}

size_t link_format_result(const link_result_t *r, char *buf, size_t size)
{
    const char *state = link_state_name(r->state);
    int32_t score = -1, risk = -1, conf = -1;
    if (state == NULL || !valid_token(r->model_version)) {
        return 0;
    }
    if (r->state == LINK_STATE_READY) {
        if (!permille_ok(r->score_permille) || !permille_ok(r->risk_permille) ||
            !permille_ok(r->confidence_permille)) {
            return 0; /* never emit an out-of-range ready result */
        }
        score = r->score_permille;
        risk = r->risk_permille;
        conf = r->confidence_permille;
    }
    writer_t w = {buf, size, 0, size > 0};
    put_str(&w, "TRIARCH-PRED/1 ");
    put_u32(&w, r->request_id);
    put_str(&w, " ");
    put_str(&w, r->model_version);
    put_str(&w, " ");
    put_str(&w, state);
    put_str(&w, " ");
    put_i32(&w, score);
    put_str(&w, " ");
    put_i32(&w, risk);
    put_str(&w, " ");
    put_i32(&w, conf);
    put_str(&w, "\r\n");
    if (!w.ok) {
        return 0;
    }
    buf[w.len] = '\0';
    return w.len;
}

size_t link_format_heartbeat(uint32_t sequence, char *buf, size_t size)
{
    writer_t w = {buf, size, 0, size > 0};
    put_str(&w, "TRIARCH-NXP/1 ");
    put_u32(&w, sequence);
    put_str(&w, "\r\n");
    if (!w.ok) {
        return 0;
    }
    buf[w.len] = '\0';
    return w.len;
}
