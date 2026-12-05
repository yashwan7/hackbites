/*
 * Host emulator of the FRDM-MCXN236 connectivity firmware loop (firmware/nxp-connectivity/main.c).
 *
 * Uses the real portable core (link_protocol.c + link_model.c) and the same reply rules as
 * main.c handle_line(): ACCEPTED -> model result, MISSING_INPUT / STALE -> insufficient,
 * everything else -> silence. Heartbeat "TRIARCH-NXP/1 <n>" every period (default 1000 ms).
 * Reads stdin, writes stdout. Used only to test host tools (nxp_selftest) without a board.
 *
 * Usage: board_emulator [heartbeat_period_ms]
 */
#define _POSIX_C_SOURCE 200809L
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <unistd.h>

#include "link_model.h"
#include "link_protocol.h"

static uint64_t t0;

static uint64_t mono_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000u + (uint64_t)ts.tv_nsec / 1000000u;
}

static uint32_t now_ms(void)
{
    return (uint32_t)(mono_ms() - t0);
}

static void send_line(const char *line, size_t n)
{
    if (n > 0u) {
        fwrite(line, 1, n, stdout);
        fflush(stdout);
    }
}

static void handle_line(link_line_status_t status, const link_request_t *req)
{
    link_result_t result;
    char out[LINK_MAX_RESPONSE];
    switch (status) {
    case LINK_LINE_ACCEPTED:
        link_model_infer(req, &result);
        send_line(out, link_format_result(&result, out, sizeof(out)));
        break;
    case LINK_LINE_MISSING_INPUT:
    case LINK_LINE_STALE: {
        const link_model_t *m = link_model_active();
        result.request_id = req->request_id;
        result.model_version = (m != NULL) ? m->version : LINK_MODEL_NONE_VERSION;
        result.state = LINK_STATE_INSUFFICIENT;
        result.score_permille = result.risk_permille = result.confidence_permille = -1;
        send_line(out, link_format_result(&result, out, sizeof(out)));
        break;
    }
    default:
        break;
    }
}

int main(int argc, char **argv)
{
    uint32_t period = (argc > 1) ? (uint32_t)strtoul(argv[1], NULL, 10) : 1000u;
    if (period == 0u) {
        period = 1000u;
    }
    t0 = mono_ms();
    link_protocol_t proto;
    link_protocol_init(&proto);
    uint32_t seq = 0, next_hb = 0;
    for (;;) {
        uint32_t now = now_ms();
        if ((int32_t)(now - next_hb) >= 0) {
            char hb[32];
            send_line(hb, link_format_heartbeat(seq++, hb, sizeof(hb)));
            next_hb = now + period;
        }
        struct pollfd p = {.fd = STDIN_FILENO, .events = POLLIN};
        int wait = (int)(next_hb - now_ms());
        if (wait < 0) {
            wait = 0;
        }
        if (poll(&p, 1, wait > 20 ? 20 : wait) > 0) {
            unsigned char buf[128];
            ssize_t got = read(STDIN_FILENO, buf, sizeof(buf));
            if (got <= 0) {
                return 0;
            }
            for (ssize_t i = 0; i < got; ++i) {
                link_line_status_t status;
                link_request_t req;
                if (link_protocol_feed(&proto, buf[i], now_ms(), &status, &req)) {
                    handle_line(status, &req);
                }
            }
        }
        link_protocol_poll(&proto, now_ms());
    }
}
