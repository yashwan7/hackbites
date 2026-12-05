# Host build of the portable NXP connectivity core plus its tests.
FW      := ../../firmware/nxp-connectivity
CC      ?= cc
BUILD   ?= ./build
CFLAGS  := -std=c99 -O1 -g -Wall -Wextra -Wpedantic -Werror -I$(FW)
SAN     := -fsanitize=address,undefined -fno-sanitize-recover=all
SRC     := $(FW)/link_protocol.c $(FW)/link_model.c

.PHONY: test clean
test: $(BUILD)/test_link_protocol $(BUILD)/golden_runner $(BUILD)/board_emulator
	$(BUILD)/test_link_protocol

$(BUILD)/test_link_protocol: test_link_protocol.c $(SRC) $(wildcard $(FW)/*.h)
	@mkdir -p $(BUILD)
	$(CC) $(CFLAGS) $(SAN) -o $@ test_link_protocol.c $(SRC)

$(BUILD)/golden_runner: golden_runner.c $(SRC) $(wildcard $(FW)/*.h)
	@mkdir -p $(BUILD)
	$(CC) $(CFLAGS) $(SAN) -o $@ golden_runner.c $(SRC)

$(BUILD)/board_emulator: board_emulator.c $(SRC) $(wildcard $(FW)/*.h)
	@mkdir -p $(BUILD)
	$(CC) $(CFLAGS) -o $@ board_emulator.c $(SRC)

clean:
	rm -rf $(BUILD)
