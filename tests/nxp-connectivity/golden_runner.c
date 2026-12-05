/*
 * Golden-vector runner: reads one TRIARCH-LINK/1 request per stdin line (CRLF or LF),
 * runs the compiled model exactly as the firmware does, prints one TRIARCH-PRED/1 line.
 * Malformed input prints "ERROR <line number>". Sequencing (replay/stale) is not applied:
 * golden vectors test the model path, the protocol suite tests sequencing.
 */
#include <stdio.h>
#include <string.h>

#include "link_model.h"
#include "link_protocol.h"

int main(void)
{
    char line[LINK_MAX_LINE + 4];
    unsigned long n = 0;
    while (fgets(line, sizeof(line), stdin) != NULL) {
        ++n;
        size_t len = strcspn(line, "\r\n");
        link_request_t req;
        if (link_parse_request(line, len, &req) != LINK_LINE_ACCEPTED) {
            printf("ERROR %lu\n", n);
            continue;
        }
        link_result_t res;
        bool missing = false;
        for (int i = 0; i < LINK_FEATURE_COUNT; ++i) {
            missing = missing || req.feature[i] == LINK_SENTINEL_UNAVAILABLE;
        }
        link_model_infer(&req, &res);
        if (missing) {
            res.state = LINK_STATE_INSUFFICIENT; /* firmware answers insufficient before inference */
            res.score_permille = res.risk_permille = res.confidence_permille = -1;
        }
        char out[LINK_MAX_RESPONSE];
        size_t m = link_format_result(&res, out, sizeof(out));
        if (m == 0) {
            printf("ERROR %lu\n", n);
            continue;
        }
        out[m - 2] = '\0'; /* drop CRLF for comparison */
        puts(out);
    }
    return 0;
}
