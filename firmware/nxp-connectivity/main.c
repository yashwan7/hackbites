/*
 * TRIARCH NXP connectivity firmware for FRDM-MCXN236 (Cortex-M33).
 *
 * MCU-Link VCOM <-> LPUART4 (FLEXCOMM4), 115200 8N1, no flow control, CRLF.
 * - RX: interrupt-driven SDK ring buffer, so a slow step never drops bytes silently.
 * - Heartbeat: "TRIARCH-NXP/1 <n>" once per second, exactly as firmware/nxp-heartbeat,
 *   so backend/triarch_hub/continuity.py keeps working.
 * - Requests: TRIARCH-LINK/1 ... -> TRIARCH-PRED/1 ... (see link_protocol.h).
 * Every line is written whole from the main loop, so heartbeat and result
 * frames never interleave.
 * Inference is a disabled stub until an approved model header is generated.
 */
#include <stdint.h>

#include "board.h"
#include "clock_config.h"
#include "fsl_clock.h"
#include "fsl_lpuart.h"
#include "pin_mux.h"

#include "link_model.h"
#include "link_protocol.h"

#define LINK_UART LPUART4
#define RX_RING_SIZE 512u
#define HEARTBEAT_PERIOD_MS 1000u

static volatile uint32_t s_ms;
static volatile bool s_rx_overrun;
static uint32_t s_rx_overruns;
static lpuart_handle_t s_uart_handle;
static uint8_t s_rx_ring[RX_RING_SIZE];
static link_protocol_t s_proto;

void SysTick_Handler(void)
{
    s_ms++;
}

static uint32_t now_ms(void)
{
    return s_ms;
}

static void uart_callback(LPUART_Type *base, lpuart_handle_t *handle, status_t status, void *user)
{
    (void)base;
    (void)handle;
    (void)user;
    if (status == kStatus_LPUART_RxRingBufferOverrun || status == kStatus_LPUART_RxHardwareOverrun) {
        s_rx_overrun = true;
    }
}

static void send_line(const char *line, size_t length)
{
    if (length > 0u) {
        (void)LPUART_WriteBlocking(LINK_UART, (const uint8_t *)line, length);
    }
}

#if defined(TRIARCH_LINK_DIAG) && TRIARCH_LINK_DIAG
static void cycle_counter_enable(void)
{
#if defined(DCB)
    DCB->DEMCR |= DCB_DEMCR_TRCENA_Msk;
#else
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
#endif
    DWT->CYCCNT = 0u;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
}
#define CYCLES() (DWT->CYCCNT)
#else
#define CYCLES() (0u)
#endif

static void handle_line(link_line_status_t status, const link_request_t *req)
{
    link_result_t result;
    char out[LINK_MAX_RESPONSE];

    switch (status) {
    case LINK_LINE_ACCEPTED: {
        uint32_t c0 = CYCLES();
        link_model_infer(req, &result);
        uint32_t infer_cycles = CYCLES() - c0;
        send_line(out, link_format_result(&result, out, sizeof(out)));
#if defined(TRIARCH_LINK_DIAG) && TRIARCH_LINK_DIAG
        /* Diagnostic build only; ignored by the continuity reader as an unknown prefix. */
        char diag[48];
        size_t n = 0;
        static const char head[] = "TRIARCH-NXPDIAG/1 infer_cycles ";
        for (const char *s = head; *s; ++s) diag[n++] = *s;
        char tmp[11];
        int i = 10;
        tmp[i] = '\0';
        do { tmp[--i] = (char)('0' + infer_cycles % 10u); infer_cycles /= 10u; } while (infer_cycles);
        for (const char *s = &tmp[i]; *s; ++s) diag[n++] = *s;
        diag[n++] = '\r';
        diag[n++] = '\n';
        send_line(diag, n);
#else
        (void)infer_cycles;
#endif
        break;
    }
    case LINK_LINE_MISSING_INPUT:
    case LINK_LINE_STALE: {
        const link_model_t *m = link_model_active();
        result.request_id = req->request_id;
        result.model_version = (m != NULL) ? m->version : LINK_MODEL_NONE_VERSION;
        result.state = LINK_STATE_INSUFFICIENT;
        result.score_permille = -1;
        result.risk_permille = -1;
        result.confidence_permille = -1;
        send_line(out, link_format_result(&result, out, sizeof(out)));
        break;
    }
    default:
        /* replay, malformed, oversized, foreign lines: no response; gateway times out */
        break;
    }
}

int main(void)
{
    BOARD_InitPins();
    BOARD_BootClockFRO12M();
    CLOCK_SetClkDiv(kCLOCK_DivFlexcom4Clk, 1U);
    CLOCK_AttachClk(BOARD_DEBUG_UART_CLK_ATTACH);

    lpuart_config_t uart;
    LPUART_GetDefaultConfig(&uart); /* 8 data bits, no parity, 1 stop, no flow control */
    uart.baudRate_Bps = BOARD_DEBUG_UART_BAUDRATE;
    uart.enableTx = true;
    uart.enableRx = true;
    if (LPUART_Init(LINK_UART, &uart, BOARD_DEBUG_UART_CLK_FREQ) != kStatus_Success) {
        return 1;
    }
    LPUART_TransferCreateHandle(LINK_UART, &s_uart_handle, uart_callback, NULL);
    LPUART_TransferStartRingBuffer(LINK_UART, &s_uart_handle, s_rx_ring, RX_RING_SIZE);

    if (SysTick_Config(SystemCoreClock / 1000U) != 0U) {
        return 1;
    }
#if defined(TRIARCH_LINK_DIAG) && TRIARCH_LINK_DIAG
    cycle_counter_enable();
#endif

    link_protocol_init(&s_proto); /* a reset always starts a fresh replay baseline */

    uint32_t heartbeat_seq = 0;
    uint32_t next_heartbeat = now_ms();

    for (;;) {
        uint32_t now = now_ms();

        if ((int32_t)(now - next_heartbeat) >= 0) {
            char hb[32];
            send_line(hb, link_format_heartbeat(heartbeat_seq++, hb, sizeof(hb)));
            next_heartbeat += HEARTBEAT_PERIOD_MS;
            if ((int32_t)(now - next_heartbeat) >= 0) {
                next_heartbeat = now + HEARTBEAT_PERIOD_MS; /* never burst after a stall */
            }
        }

        if (s_rx_overrun) {
            s_rx_overrun = false;
            s_rx_overruns++;
            link_protocol_discard_partial(&s_proto);
        }

        size_t pending = LPUART_TransferGetRxRingBufferLength(LINK_UART, &s_uart_handle);
        while (pending > 0u) {
            uint8_t chunk[32];
            size_t want = pending < sizeof(chunk) ? pending : sizeof(chunk);
            size_t got = 0;
            lpuart_transfer_t xfer = {.data = chunk, .dataSize = want};
            if (LPUART_TransferReceiveNonBlocking(LINK_UART, &s_uart_handle, &xfer, &got) != kStatus_Success) {
                break;
            }
            for (size_t i = 0; i < got; ++i) {
                link_line_status_t status;
                link_request_t req;
                if (link_protocol_feed(&s_proto, chunk[i], now_ms(), &status, &req)) {
                    handle_line(status, &req);
                }
            }
            pending -= got;
            if (got < want) {
                /* Never leave an asynchronous receive pointing at this stack buffer. */
                LPUART_TransferAbortReceive(LINK_UART, &s_uart_handle);
                break;
            }
        }

        link_protocol_poll(&s_proto, now_ms());
        __WFI(); /* SysTick or UART RX wakes the core */
    }
}
