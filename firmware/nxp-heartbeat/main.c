#include <inttypes.h>
#include <stdio.h>

#include "board.h"
#include "clock_config.h"
#include "fsl_clock.h"
#include "fsl_lpuart.h"
#include "pin_mux.h"

int main(void)
{
    BOARD_InitPins();
    BOARD_BootClockFRO12M();
    CLOCK_SetClkDiv(kCLOCK_DivFlexcom4Clk, 1U);
    CLOCK_AttachClk(BOARD_DEBUG_UART_CLK_ATTACH);

    lpuart_config_t uart;
    LPUART_GetDefaultConfig(&uart);
    uart.baudRate_Bps = BOARD_DEBUG_UART_BAUDRATE;
    uart.enableTx = true;
    if (LPUART_Init(LPUART4, &uart, BOARD_DEBUG_UART_CLK_FREQ) != kStatus_Success) {
        return 1;
    }

    for (uint32_t sequence = 0;; ++sequence) {
        char line[48];
        int length = snprintf(line, sizeof(line), "TRIARCH-NXP/1 %" PRIu32 "\r\n", sequence);
        if (length > 0 && (size_t)length < sizeof(line)) {
            LPUART_WriteBlocking(LPUART4, (const uint8_t *)line, (size_t)length);
        }
        SDK_DelayAtLeastUs(1000000U, SystemCoreClock);
    }
}
