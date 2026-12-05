# TRIARCH hospital operations wiring review R0.4 • 4 December 2026

**Hold assembly and firmware.** The GPIO allocation is conditional. The only previously exercised routes are the Mac bench USB paths. [Printable diagrams and wire list](../../output/pdf/TRIARCH-wiring-review.pdf) · [Terminal schedule](connections.csv) · [Proposed allocation](allocation.csv) · [Parts and spares](inventory.csv).

## Hospital operations   /   four boards, one ward

The ward team receives room alerts and records a response locally. Maintenance readings provide context. The energy view tracks the model fan only.

**Changes in R0.4**  
Hospital operations is the primary use case. ESP B now reserves motion, obstacle, ultrasonic, water and planter inputs. GPIO34 on B is reassigned to soil. GPIO36 on B is held for the experimental MQ7 channel. Keep the entire MQ7 disconnected. Use this revision’s terminal IDs, which replace earlier schedules. No firmware or physical wiring changed.

```mermaid
flowchart LR
 A[ESP A] -. Wi-Fi .-> LAN[Private 2.4 GHz LAN]
 B[ESP B] -. Wi-Fi .-> LAN
 LAN -. Wi-Fi .-> Q[UNO Q Linux]
 LAN -. Wi-Fi .-> P[Phone or Mac]
 PD[PD adapter] --> H[Powered USB-C hub]
 Q <-->|JUSB1 USB host and power sink| H
 H <-->|USB VCOM and power| N[FRDM J10]
 Q <-->|STM32 SPI2, hold power| T[240 x 320 touch panel]
```

## What staff can learn from each signal

This is a bench model of one ward. Health is the primary theme. Energy reporting covers only the metered demonstration fan. Use fictional staff and no patient data.

| Console view | Hardware or signal | What the operator sees and checks |
|---|---|---|
| Ward overview | A measures air trend, climate, daylight and the flame input. B adds relative sound level. | Show source and freshness. A missing, warming or stale signal needs an explicit state. The room indicator cannot establish clinical safety. Do not capture audio. |
| Ward overview | B combines PIR, IR and distance readings at the model corridor. Water and planter probes support facilities checks. | A motion signal or short distance may prompt inspection. Neither establishes a patient’s identity, a fall or a clear exit. Keep soil and water outside the air score. |
| Response | The B pushbutton starts an SOS. A provides local indicators and a proposed staff badge reader. The Q keeps response history. | Identify the ward, reason and time. Record acknowledgement and resolution separately. Use a fictional badge in a drill. A badge alone cannot authorize clinical decisions. |
| Energy | B observes the isolated 12 V fan branch. A drives a model shade. | Show validated watts and watt-hours only when measurement is usable. Keep the fan and shade disconnected until physical control checks pass. No real ward equipment is switched. |
| Connection details | The NXP currently sends a bench heartbeat. A later fault indicator would need status messages back from Q and independent timeout checks. | A counter only demonstrates execution of its sender. The NXP cannot presently identify a failed gateway or a missing sensor. Reserve no extra wire for this future capability. |

**Bench boundary**  
Use synthetic hazards and a separate probe tray. Do not connect to patients, clinical equipment or hospital building systems. Keep certified systems in service.

## How the boards exchange data

The physical USB host changes between bench and standalone operation. Choose one host at a time.

| Route | Physical path and protocol | Validation still required |
|---|---|---|
| NXP to Q | J10 carries the onboard probe serial stream. LPUART4 runs at 115200 baud, 8 data bits, no parity, one stop bit, no flow control. | Find VCOM by USB identity on Linux. Check increasing TRIARCH-NXP/1 counters and report stale on silence. The heartbeat only proves liveness. |
| A and B to Q | Onboard Wi-Fi radios. No header signal or ground wire. GET /api/time, signed POST /api/ingest, queued POST /api/ingest/batch. Commands return in the response. | Current Q listener is loopback only. Plan restricted LAN access and command authentication before enabling outputs. Verify each node independently with WAN disconnected. |
| Phone or Mac | Join that LAN. Use the Q host address and / or /kiosk once available. No ESP-to-ESP cable or dedicated NXP-to-ESP bus. | The Mac USB forward at 127.0.0.1:18800 is local to the Mac. It disappears on moving JUSB1 to the hub. |
| Optional backup | The antenna board is unidentified. Leave CE, CS, SPI, IRQ, supply and ground open. No ESP-NOW bridge is assigned. | An extra radio path needs a verified transmitter and receiver topology. The primary LAN works without internet while the access point stays up. |

## Arduino UNO Q

The Linux processor owns the USB host, networking and browser. The STM32 has a proposed SPI2 display and touch interface. References 1–3.

| Terminal | Path | Endpoint | Condition |
|---|---|---|---|
| PD supply output | PD cable | Hub PD IN | Check actual 5 V delivery to Q and peripheral budget. |
| Hub upstream lead | USB-C data + power | Q JUSB1 | Q receives power while acting as data host. |
| Hub downstream port | USB data + power | NXP J10 | Use a data cable. The USB return is already present. |
| Q onboard antenna | 2.4 GHz Wi-Fi | Private LAN | Both ESP nodes and the operator device join here. |
| Q maker headers | SPI2 and GPIO | JDIGITAL1 | Reserve the panel signals on the next sheet. Leave JSPI1 free. |
| Q system connectors | Leave open | JCTL and carriers | Avoid 1.8 V system signals, boot and reset lines. |
| Red touch panel | 240 × 320 SPI | KMRTM28028-SPI | Rear labels identified. Leave power and signals open until the electrical checks pass. |

**Panel software**  
Proposed native STM32 display with Linux state and touch events over Arduino Bridge. The browser dashboard remains on the LAN. No panel driver has been written.

## KMRTM28028-SPI   /   240 × 320 touch panel

Match the photo with the SD socket above the centre and the long header at right. Read top to bottom from VCC. Row numbers below indicate photo order only.

| Row | Panel label | UNO Q destination | Condition |
|---|---|---|---|
| 1 | VCC | HOLD / no supply assigned | Verify regulator and current budget. Logic stays 3.3 V even if a regulated input accepts 5 V. |
| 2 | GND | JDIGITAL1.15 GND | Common return with the verified panel supply. |
| 3 | CS | D10 / PB9 / JDIGITAL1.11 | Separate active-low select. Hold inactive at boot. |
| 4 | RESET | D8 / PB4 / JDIGITAL1.9 | Panel reset only. Verify polarity, bias and timing. |
| 5 | D/C | D9 / PB8 / JDIGITAL1.10 | Command versus data for a four-wire panel. |
| 6 | SDI (MOSI) | D11 / PB15 / JDIGITAL1.12 | Display data from Q. |
| 7 | SCK | D13 / PB13 / JDIGITAL1.14 | Shared SPI clock. Set speed for each controller. |
| 8 | LED | HOLD / no supply assigned | Identify current limiting and polarity. No direct GPIO drive. |
| 9 | SDO (MISO) | Open | Write-only display. Prevent contention with touch output. |
| 10 | T_CLK | D13 / PB13 / JDIGITAL1.14 | Shared clock. Check touch speed. |
| 11 | T_CS | D7 / PB2 / JDIGITAL1.8 | Separate touch select. Hold inactive at boot. |
| 12 | T_DIN | D11 / PB15 / JDIGITAL1.12 | Shared data from Q. |
| 13 | T_OUT | D12 / PB14 / JDIGITAL1.13 | Only touch drives MISO in this write-only TFT design. |
| 14 | T_IRQ | D2 / PB3 / JDIGITAL1.3 | Leave open for polling. Check voltage and pull-up before use. |
| Left | SD socket pins | Open | Remove card. If internally shared, verify inactive SD select and bus release. |

**Shared SPI2**  
D13 fans out to SCK and T_CLK. D11 fans out to SDI and T_DIN. Only T_OUT returns to D12. Select one device at a time and change bus speed per controller. Keep SD pads open, J1 unchanged and the card removed.

## Shared SPI clock and data

The labels come from the supplied rear photo. The controller models, VCC and backlight circuit are unverified. Match labels even if you rotate the board.

| Terminal | Path | Endpoint | Condition |
|---|---|---|---|
| D13 / PB13 | Clock out, two leads | SCK + T_CLK | One SPI2 clock. Apply the correct speed for each device. |
| D11 / PB15 | Data out, two leads | SDI + T_DIN | A junction on each shared net avoids crowding a header. |
| D12 / PB14 | Touch data into Q | T_OUT | Leave display SDO open for write-only drawing. |
| D10 / PB9 and D7 / PB2 | Independent selects | CS and T_CS | One selected device at a time. Verify idle-high bias. |
| D9 / PB8 and D8 / PB4 | Display controls | D/C and RESET | Use GPIO reset for the panel. Leave board RESET alone. |
| D2 / PB3 | Optional input | T_IRQ | Leave disconnected for polling. Verify IRQ level and bias. |
| JDIGITAL1.15 | Common reference | GND | Join the verified panel supply return here. |
| Power and backlight | No wire yet | VCC and LED | Determine input rail, LED topology and current before use. |

## NXP FRDM-MCXN236

Header names follow the supplied Quick Start screenshot. J9.11 means connector J9, contact 11. Only J10 takes an external cable. References 4–5.

| Terminal | Path | Endpoint | Condition |
|---|---|---|---|
| Hub downstream USB | Data, VBUS, GND | J10 MCU-Link | Use the debug USB socket. Leave the target USB J11 empty. |
| MCXN236 P1_9 | Internal TX to probe | Also J9.11 | LPUART4 TX, ALT2. Leave the camera header open. |
| MCXN236 P1_8 | Internal RX from probe | Also J9.12 | LPUART4 RX, ALT2. Keep free even though heartbeat only transmits. |
| J1.2 and J1.4 | Leave open | P4_3 and P4_2 | These D0 and D1 pins are separate from the debug UART. |
| J3.8 and J3.10 | No rail ties | P3V3 and P5V0 | Do not jumper power to Q or either ESP. J3.12 and J3.14 GND also stay open. |
| J2, J4 through J9 | No add-ons | Reserve headers | Repeated port names refer to the same pad. No camera, shield, Pmod or jumper load. |

**Restart**  
The heartbeat ran from SRAM. Plan a compatible reload or separately approved persistent image before moving USB power. JP6 open is the documented VCOM setting. Do not change the tested routing.

## ESP A   /   air, badges and shade

30-pin ESP-WROOM-32 with CP2102, as reported. Match printed GPIO labels. Local signals use A-GND and compatible 3.3 V logic.

| Terminal | Path | Endpoint | Condition |
|---|---|---|---|
| MQ135 AO | DA34 divider | GPIO34 / ADC1 CH6 | A-5V heater module. Leave DO open. |
| Light sensor | LDR network or AO | GPIO35 / ADC1 CH7 | Choose one circuit after identification. See analog sheet. |
| Flame DO | 3.3 V digital in | GPIO32 | A-3V3 if rated. Verify active level. AO stays open. |
| DHT11 DATA | Timed bidirectional | GPIO4 | A-3V3 if rated. One effective pull-up to 3.3 V. |
| OLED SDA / SCL | I2C, if confirmed | GPIO21 / GPIO22 | A-3V3 if rated. Verify order, pull-ups and address. |
| RC522 SCK / MOSI / MISO | SPI clock / out / in | GPIO18 / 23 / 19 | A-3V3 only. Match labels, not connector order. |
| RC522 SDA(SS) / RST | Select / reset | GPIO27 / GPIO33 | Idle high, IRQ open. Poll for a badge. |
| SG90 signal | PWM from ESP | GPIO13 via interface | Rated switched supply. Verify 3.3 V input threshold. |
| Buzzer control | Driver from ESP | GPIO25 via driver | Rated buzzer rail. Confirm active, passive or module. |
| Indicator LED anode | 1k series resistor | GPIO26 output | Cathode to A-GND. Discrete red LED option. |

## ESP B   /   sound, energy and SOS

Each logic module returns to B-GND. Keep the fan current loop separate. Additional facilities inputs are shown on the next sheet. B34 is reserved for soil.

| Terminal | Path | Endpoint | Condition |
|---|---|---|---|
| MQ7 experiment | No wire or power | GPIO36 reserved | Leave the VP pad open. No MQ3 is fitted. |
| Microphone AO | DB35 input network | GPIO35 / ADC1 CH7 | Check bias and peaks. DO stays open. Preserve audio bandwidth. |
| ACS712 OUT | DB32 divider | GPIO32 / ADC1 CH4 | B-5V for genuine ACS712. Identify sensitivity suffix. |
| NEO-6 TXD | 3.3 V UART into ESP | GPIO27 / UART2 RX | Verify carrier VIN, logic and baud. RXD and PPS open. Match antenna. |
| SOS button NO | Contact to B-GND | GPIO25 input | 10k pull-up to ESP B 3V3. COM to B-GND. Check pin pairs. |
| Relay logic input | Default-off interface | GPIO26 output | Verify polarity and coil supply. Keep the coil off during reset. |
| Relay COM and NO | Dry contact only | DC fan branch | NC contact insulated. No fan current in GPIO or breadboard. |

## ESP B   /   corridor and facilities

Conditional assignments for the reported classic 30-pin ESP32. Read the board labels. The model numbers, pin orders and electrical levels of the added breakouts still need verification.

| Terminal | Path | Endpoint | Condition |
|---|---|---|---|
| PIR OUT | Digital into ESP | GPIO18 / motion | Verify warm-up, polarity and output swing. Translate if needed. |
| IR module DO / OUT | Digital into ESP | GPIO19 / obstacle | Check any pull-up to VCC and active level. Leave AO open. |
| Ultrasonic TRIG | Pulse from ESP | GPIO22 output | Only for separate trigger and echo pins. Verify the trigger high threshold. |
| Ultrasonic ECHO | Timed pulse into ESP | GPIO21 / distance_cm | Use a verified 3.3 V receiver for higher-voltage outputs. No direct 5 V echo. |
| Water S / AO | Conditioned analog | GPIO33 / ADC1 CH5 | water_raw and calibrated water_detected. Verify signal span and dry/wet response. |
| Soil board AO | Conditioned analog | GPIO34 / ADC1 CH6 | soil_raw and calibrated soil_pct. Fork leads go to the matched interface only. |
| All five module grounds | Common reference | B-GND | Match each VCC to its own confirmed rating. Include translator and probe demand. |
| MQ7 all pins | Leave disconnected | GPIO36 / VP held | A future mq7_raw input needs a separate approved design. No heater GPIO assigned. |

**Bus ownership**  
Keep default I2C and SPI disabled on B. The two-wire ultrasonic reservation is conditional on separate trigger and echo pins. A combined or serial interface requires review. Both ESPs have independent pads.

## When a facilities reading is valid

Use signed Node B packets. Omit unavailable optional fields. A returned zero or false should describe a measurement that was actually made.

| Signal | Required interface check | Report only after a bench test |
|---|---|---|
| motion / obstacle | Check module supply and output against ESP input limits. Use a suitable directional level interface for 5 V push-pull. For open collector verify that all pull-ups end at 3.3 V. | Confirm both active and idle states, including PIR settling. Normalize polarity to booleans. Exercise each with a moving test object. Never infer that a room is empty from silence. |
| distance_cm | Match trigger timing, supply and input threshold to the actual sensor. Shift trigger up if required and echo down for a 5 V source. Use short leads. | Check at two or more known distances against a ruler. Omit missing or out-of-range echoes. Bound the wait so SOS and other readings continue. |
| water_raw / water_detected | For an analog probe, condition the output into B33. If the module provides only a digital result, review its level and revise the allocation before use. | Send 12-bit counts. Derive a boolean only after measuring dry and wet responses and selecting a stable threshold. Wetness at this probe alone cannot determine flood depth. |
| soil_raw / soil_pct | Connect the fork to its matching interface. Condition AO into B34 and leave DO open. Keep exposed connectors dry. Verify excitation requirements and limit corrosion. | Record dry and wet reference counts for the model planter. Scale between them in the measured direction and clamp to 0–100. Omit the percentage if the span is too small. |
| mq7_raw | Reserved ADC1 CH0 only. Verify VP on the actual header. Keep the module electrically isolated and omit this field until the separate design passes. | Require exact sensor suffix, heater access and cycle, rail and driver sizing, sampling phase, conditioning and verification. If later enabled, report a raw count only. No ppm or safe-air claim. |

**Power review**  
Budget peak and startup currents for each breakout, level interface and probe supply. The proposed accessory supply excludes MQ7. No GPIO powers a probe, heater or sensor board.

## Where power and return wires go

Rail names are local net labels. A-5V and B-5V are accessory supplies. Never feed a USB-powered board through a second power input.

| Terminal | Path | Endpoint | Condition |
|---|---|---|---|
| USB-C PD source | Hub PD IN | Q + NXP via USB | Hub must supply Q at 5 V / 3 A and cover its own and downstream loads. |
| USB source A / B | One per carrier | ESP A / ESP B USB | Use suitable data cables for setup. No VIN or header power injection. |
| Regulated 5 V branch A | Fuse to A-5V | MQ135 module | Optional input to local logic regulator. Keep heater away from DHT. |
| Regulated 5 V branch B | Fuse to B-5V | Rated B modules | Other modules only if their input ratings match. |
| One logic source per node | A-3V3 or B-3V3 | Local logic only | Check spare regulator capacity. Use a separate rated regulator if needed. Never parallel outputs. |
| Local GND star per node | A-GND or B-GND | ESP GND + local returns | Join sensor and nonisolated driver grounds locally. Route motor returns separately. |
| Servo rated supply | Fuse + disconnect | Servo V+ / A-GND | Separate branch. Size for stall. Keep motion power disconnected. |
| Fan 12 V DC supply | Fuse + disconnect | VF loop only | Return to VF negative. Dry contacts and Hall path need no logic ground tie. |

**Power sequencing**  
Wi-Fi requires no ground tie. USB provides return. Prevent either side driving unpowered logic through signals or pull-ups. Coordinate sequencing or add power-off isolation.

## Distribution and return paths

Each line below represents a complete supply pair. Run a positive lead and the named return to each load. Use terminal blocks for high-current branches.

```mermaid
flowchart LR
 PD[Adapter] --> H[Powered hub]
 H --> Q[Q JUSB1]
 H --> N[NXP J10]
 UA[USB A] --> A[ESP A]
 UB[USB B] --> B[ESP B]
 PA[Fused A supply / A-GND] --> MA[MQ135 and optional local regulator]
 PB[Fused B supply / B-GND] --> MB[Matching B modules and optional regulator]
 SA[Protected servo supply / A-GND] --> S[Model servo]
 VF[Fused 12 V / VF return] --> F[Meter and relay contact fan loop]
```

## Adapter ratings to check at home

These are provisional capacity targets for separate, enclosed low-voltage supplies. Read OUTPUT on each adapter. Match voltage, DC polarity and plug first. Extra current capacity is acceptable.

| Purpose | Suggested capacity | Connection and limits |
|---|---|---|
| UNO Q plus hub | USB-C PD source matched to the hub. Q must receive 5 V / 3 A. | Adapter to hub PD IN. Verify the upstream profile after hub consumption and the separate downstream budget for NXP. Charger wattage alone cannot confirm compatibility. |
| ESP A and ESP B | Two USB 5 V ports, allow 1 A each | One Micro-USB cable per carrier. A dual USB source must sustain both ports together. Do not tie either USB positive to an auxiliary rail. |
| Accessories | Regulated 5.0 V / 2 A planning target for a shared bench supply | Split into protected A and B branches. A-GND and B-GND meet at this supply negative if shared. Keep separate return wires. Verify the MQ heater rail under load. Use rated 3.3 V regulators for logic where needed. |
| SG90 | Separate adjustable regulated output set to 4.8 V, 2 A available as an initial target | Confirm actual servo variant and stall draw. Feed V+ through protection and a disconnect. Return to A-GND. Never use a GPIO or ESP regulator for motor power. |
| Fan only | Regulated 12 V DC supply sized after verifying fan startup current | 12 V stays in the fused fan loop. Owner reports 0.8 A, or 9.6 W nominal. Verify label, startup, DC contact rating and suppression. |
| TFT | No adapter assigned yet | Confirm VCC and LED requirements before choosing a source. Include panel current in the source budget. Do not bridge J1. |

**Before power**  
Use enclosed regulated supplies, rated connectors, branch protection and a multimeter. Verify outputs and polarity. Keep 12 V inside the isolated fan circuit. No exposed mains or loose cells.

## Current budget before choosing adapters

Values below distinguish manufacturer conditions from design allowances. No total is signed off. Check continuous, startup and stalled loads separately.

| Branch | Known value or planning basis | What closes the budget |
|---|---|---|
| UNO Q and hub | Q requests 5 V / 3 A. Allow 15 W available to Q, plus the hub, FRDM, display if applicable and conversion loss. | Check actual passthrough profile, cable rating and downstream limits. A large headline wattage is insufficient. |
| NXP J10 | USB 5 V, no external loads on headers. | Measure peak board demand including MCU-Link against the actual hub port rating. |
| Each ESP carrier | Dedicated USB 5 V. Reserve a 1 A capable port per unloaded dev board as a planning allowance. | Check actual board rating, Wi-Fi peaks, cable drop and regulator thermal headroom. Accessory power is separate. |
| MQ heater modules | A matching Winsen MQ135 specifies a 5.0 ±0.1 V heater up to 0.95 W, about 190 mA at nominal voltage. MQ7 is disconnected. | Budget breakout electronics and startup separately. Verify voltage at the heater under load. |
| A logic and motion | Sum DHT, flame, light, OLED peak brightness, RFID field, indicator, buzzer and driver peaks. Add servo stall to its own branch. | Check every module rating. Allow around 1–2 mA for a typical red LED with 1k at 3.3 V. Confirm LED voltage. |
| B logic and fan | Sum microphone, GPS, meter, relay driver and coil, PIR, IR, sonar, probes and translators. Budget fan startup separately. | Owner reports a 12 V, 0.8 A fan. Verify label, contact DC motor rating, inrush, wire ampacity and protection. |
| Display and optional radio | No allocated power until identified. Include backlight, touch and peak transmitter demand if adopted. | Do not power an unknown antenna module or bare display from a header. |

**Budget rule**  
Target at least 1.25 times simultaneous continuous demand as a design allowance and meet startup and stall separately. Refer loads through converters using input current = output watts / (input volts × efficiency).

## Condition each analog input separately

These are conditional circuits for confirmed positive outputs. Build a separate network for each channel. No 5 V signal may reach an ESP GPIO directly.

**Divider paths**  
Separate 1% networks for A34 MQ135, B35 sound, B32 current, B33 water and B34 soil when the source fits. AO → 20k → ADC tap → 10k → local GND. Ideal 5 V becomes 1.667 V. Verify loading and peaks. Bare light option uses A-3V3 → 4.7k → LDR → A35 → 10k → A-GND. An AO light board needs its own characterization instead.

## Isolate the demonstration fan loop

Only a fused, low-voltage DC model load is in scope. Leave the fan, coil and servo supply disconnected until the controls and hardware have passed checks.

| Circuit | Required design checks |
|---|---|
| Relay input | B26 drives an appropriate interface only. Identify active level, input current, pull-ups, separate coil pins and onboard suppression. Bias inactive through reset. A bare coil requires a rated transistor and flyback protection. Never drive a coil directly. |
| Motor and servo | Use rated wiring outside breadboard rails. Select suppression for the identified motor. For the servo, use a 3.3 V compatible signal or a suitable unidirectional buffer, local bypass and bulk capacitance sized from the measured surge. Verify travel unloaded. |
| Buzzer and indicator | A25 can command a suitable low-side logic MOSFET. See the terminal list. Size for the actual buzzer and add flyback for inductive loads. A speaker needs its own amplifier. A26 drives only the small series-resistor LED. |
| DC measurement | For genuine ACS712, calibrate zero near half the 5 V supply before division. Recover sensor volts from the measured divider ratio. Subtract zero and divide by sensitivity. Typical 5 / 20 / 30 A parts use 185 / 100 / 66 mV per amp. Validate against a reference at fan current. |

**Fan branch**  
VF +12 V → fuse → disconnect → ACS712 IP+ → IP− → relay COM → NO → fan positive. Fan negative returns to VF negative. Never put a current sensor across the supply. Low-voltage model loads only.

## Can the meter resolve the reported 0.8 A fan?

The owner reports 12 V and 0.8 A, or 9.6 W nominal. Confirm the physical label. Real consumption requires a measured voltage and current with known uncertainty.

| Possible ACS712 variant | Nominal sensitivity | Change at 0.8 A | After the 20k / 10k divider |
|---|---|---|---|
| 5 A | 185 mV/A | 148.00 mV | 49.33 mV |
| 20 A | 100 mV/A | 80.00 mV | 26.67 mV |
| 30 A | 66 mV/A | 52.80 mV | 17.60 mV |

**Acceptance**  
Verify the actual IC, terminal direction and zero drift. Compare repeated off and on samples against a reference meter. Keep meter_ok false and savings unavailable if readings overlap. Never substitute nameplate power for live data.

## What the pin check establishes

The two-node map passes a logical check for classic ESP32 silicon. Actual carrier headers, module polarity and loaded electrical limits remain open.

| Check | Result and reason |
|---|---|
| Node isolation | 14 assigned GPIOs on A and 12 reservations on B, including the disconnected MQ7. Each is unique within its board. Repeated numbers across boards are intentional. Never combine the two maps on one ESP. |
| Boot and memory | Avoid classic strap GPIO0, 2, 5, 12 and 15. Avoid GPIO6–11 flash, 1/3 programming UART, and 16/17 on variants using PSRAM. Keep EN and boot controls free. Verify actual carrier reservations, onboard LEDs and fitted headers. |
| ADC and debug | All seven analog reservations use ADC1. GPIO34, 35 and 36 are input-only without internal pulls. GPIO36 is reserved for analog polling. ESP A GPIO4 is digital. GPIO13 on A uses PWM, so keep external JTAG off A. Verify settling, attenuation and calibration per channel. |
| Bus changes from brief | RC522 select moves from strap GPIO5 to A27, reset from A17 to A33. Flame AO stays open. Explicitly map UART2 RX to B27 and omit TX. Leave the GPS module RXD open. No extra SPI device is selected. |
| Voltage conversion | Verify input thresholds, output highs, pull-ups and off-state leakage. Use a proper bidirectional translator for incompatible open-drain buses and a directional buffer for incompatible push-pull signals. Dividers here are analog only. No USB level shifter is needed. |
| Gateway and FRDM | Q reserves SPI2 and display controls. FRDM uses USB only. Leave Q system headers alone. Q maker GPIO is 3.3 V logic. JDIGITAL SPI and JSPI share SPI2. NXP J9.11/.12 share VCOM. Do not attach a camera or jumper to them. |
| Reset behavior | A software default cannot guarantee reset behavior. Require a default-off driver, physical disconnect and a verified inactive boot state. Inhibit movement for stale, missing, expired or unauthenticated data and during actual hazards. |

## Firmware constraints after approval

Use allocation.csv as the candidate map. It contains GPIO identifiers, not header positions. Record the exact carrier, pin label and interface circuit before freezing a revision.

| Owner | Contract for the later implementation |
|---|---|
| UNO Q Linux | Select MCU-Link by stable USB identity. Distinguish absent, enumerated, live and stale. Keep simulation separate. Restrict LAN access before exposing the current loopback service. Use the STM32 for panel drawing and touch over SPI2. |
| FRDM | Preserve LPUART4 routing and one heartbeat counter per second. Restart may reset the counter. Future fault indication needs independent timeout logic and a tested status feed from Q. No new FRDM pins are assigned. |
| node_breathe_1 | Send mq135, mq135_base, temp_c, rh_pct, flame, ldr_pct and optional uid. Verify the gas conditioning period separately from room baseline sampling. Confirm DHT timing, flame polarity, OLED address and SPI reader identity. |
| node_breathe_2 | Omit legacy mq3 and the disconnected mq7_raw. Report sound_rms, sos, GPS fix status and the verified facilities fields from the B sheets. Do not fabricate absent readings or use them as normal values. |
| Meter | Explicitly send dc=true and measured voltage_v for this DC fan. Use current_a and set meter_ok=true only after validation. ACS712 alone provides no voltage measurement. Report a reference voltage assumption or add validated sensing if supply varies. |
| Both nodes | Set ready=false during warm-up or faults. Use stable identities, persistent increasing sequences and capture timestamps. Keep uploads signed. Respect cmd.hold and local interlocks. Omit servo_actual and fan_actual without independent feedback. Test synthetic incidents only. |

## What is on the bench

The owner identified two 30-pin WROOM boards, a 12 V fan and two gas modules. Only MQ135 has a proposed active gas path. Model suffixes marked tentative still need checking.

| Hardware | Evidence | Role | Condition |
|---|---|---|---|
| UNO Q + FRDM-MCXN236 | Previously identified | Gateway and heartbeat | Use UNO Q documentation. The generic UNO scan conflicts with prior board identification. |
| Two 30-pin ESP-WROOM-32 | Owner reported | A and B, Micro-USB CP2102 | Match GPIO labels on both carriers. USB type and pin count alone do not fix header positions. |
| 2.8 in TFT, 240 × 320 | KMRTM28028-SPI photo | UNO Q STM32, conditional | 14 labels visible. Confirm LCD and touch controllers, voltage and backlight circuit. |
| 12 V DC fan, 0.8 A (owner reported) | Owner report | B dry-contact loop | 9.6 W nominal. Verify physical label and starting current before selecting protection. |
| SG90 9 g | Owner reported | A shade model | Confirm actual voltage range, startup and stall. Keep load power isolated. |
| MQ135 / DHT11 | Owner reported | A air and climate | Confirm breakout pin order, DHT rail and pull-up. |
| RC522 HW-126 | Owner reported | A badge reader | Verify SPI order and 3.3 V header. |
| NEO-6 GPS | Family reported | B receive only | Read carrier code, input voltage, logic levels and antenna type. |
| 0.96 in OLED | Likely I2C SSD1306 | A display | Check interface, voltage, address and controller. |
| KY-037 or KY-038 | Unconfirmed | B acoustic input | Confirm an analog output, bias, gain and voltage range. |
| SRD-05VDC-SL-C | Tentative coil marking | B relay | Need PCB and IN pin circuit, active level, suppression and coil supply. |

## Facilities inputs, pending items and spares

The original brief assumed alcohol sensing. There is no MQ3 in the kit. Omit alcohol readings. New facilities channels are assigned but remain on electrical hold.

| Hardware | Evidence | Role | Condition |
|---|---|---|---|
| MQ3 absent | Owner confirmed two cans | No physical input | Omit legacy alcohol fields. B34 now belongs to the soil probe. |
| Current module | IC unconfirmed | B32 reserved | Need IC marking and sensitivity. Test at actual fan load against a reference meter before trusting readings. |
| Flame / LDR / buzzer | Reported present | A reservations | Verify flame board, LDR type, buzzer driver and indicator LED. |
| SOS pushbutton | Reported present | B25 reserved | Confirm normally open contact or explicitly defer physical SOS. |
| MQ7 | Owner reported | B36 reserved, no wire | Hold all leads until the exact heater, power and sampling requirements are verified. |
| ESP-01 ESP8266 | Owner reported | Spare, all pins open | Both ESP32s already provide local Wi-Fi. |
| Ultrasonic in red case | Interface unknown | B22 trigger, B21 echo | Identify pin labels inside the printed case. Check the return voltage first. |
| PIR / IR obstacle module | HC-SR501 tentative | B18 / B19 corridor cues | Verify each output, polarity and warm-up. No patient tracking. |
| FC-28 / water level | Soil model tentative | B34 soil / B33 water | Facilities context only. Check sensing boards and calibration. |
| Other kit parts | Unassigned | Leave disconnected | Includes loose cells, speakers, motors, Bluetooth, joystick and unidentified radio boards. |

**MQ7**  
Keep all pins open until the precise heater requirements and breakout routing are known. A future raw channel requires its own circuit, calibration and verification. Never use this prototype for life safety.

## Order of work before a wiring freeze

Do not start firmware from this revision. Keep the previous USB bench setup intact while the remaining parts are identified.

| Gate | Evidence required to pass |
|---|---|
| 1   Identify | Match the two carrier layouts and all module variants to datasheets. Record connector orientation, pin 1, signal levels, pull-ups, source impedances and the actual power budget. Confirm panel ratings and spares. |
| 2   Inspect unpowered | With supplies removed, verify breadboard rail breaks, contact pairs, resistor values, diode polarity and continuity. Check for shorts and accidental links between positive supplies. Preserve original board firmware. |
| 3   Qualify supplies | After the electrical plan is reviewed, measure rails unloaded and under representative dummy loads. Verify 3.3 V logic, local returns, isolation, startup droop and no backfeed. Measure analog peaks before attaching MCU inputs. Record instrument limits and results. |
| 4   Qualify core | Plan remote access before moving JUSB1. Verify the direct hub connection, recoverable heartbeat reload, counter progression, disconnect indication and reboot behavior. Preserve a return path to the Mac setup. |
| 5   Freeze a revision | Resolve all HOLD items or mark them explicitly out of scope. Cross-check final physical headers against the CSV, document substitutions, approve the exact wiring and only then start project firmware. |
| 6   Later commissioning | Add one sensor at a time with actuator power isolated. Verify readings, timing and packet fields. Prove safe reset, loss of link and command expiry with dummy indicators before any model loads. Record results separately from the design review. |

## Gateway and companion reservations

JDIGITAL1 contact numbers follow the UNO Q datasheet. Only the two shared SPI outputs fan out. Keep the NXP UART on its existing internal route.

| Board | GPIO or port | Function | Mode | Firmware constraint | Status |
|---|---|---|---|---|---|
| UNO Q | JUSB1 | Linux USB host | USB + PD | Requires powered hub and remote access plan | HOLD |
| FRDM | J10 | MCU-Link VCOM | USB device | Direct host test pending. Internal UART below | HOLD |
| FRDM | P1_9 / J9.11 | LPUART4 TX | ALT2 internal | Heartbeat to probe. Leave header free | RESERVE |
| FRDM | P1_8 / J9.12 | LPUART4 RX | ALT2 internal | Probe return route. No command receiver yet | RESERVE |
| Q, A, B | Onboard Wi-Fi | Private LAN | 2.4 GHz | No GPIO. Gateway currently loopback only | HOLD |
| UNO Q | D13 / PB13 / JDIGITAL1.14 | SCK + T_CLK | SPI2 SCK out | Shared SPI clock. Set speed for each controller. | HOLD |
| UNO Q | D11 / PB15 / JDIGITAL1.12 | SDI (MOSI) + T_DIN | SPI2 MOSI out | Display data from Q. | HOLD |
| UNO Q | D10 / PB9 / JDIGITAL1.11 | CS | Select out | Separate active-low select. Hold inactive at boot. | HOLD |
| UNO Q | D9 / PB8 / JDIGITAL1.10 | D/C | GPIO out | Command versus data for a four-wire panel. | HOLD |
| UNO Q | D8 / PB4 / JDIGITAL1.9 | RESET | GPIO out | Panel reset only. Verify polarity, bias and timing. | HOLD |
| UNO Q | D12 / PB14 / JDIGITAL1.13 | T_OUT | SPI2 MISO in | Only touch drives MISO in this write-only TFT design. | HOLD |
| UNO Q | D7 / PB2 / JDIGITAL1.8 | T_CS | Select out | Separate touch select. Hold inactive at boot. | HOLD |
| UNO Q | D2 / PB3 / JDIGITAL1.3 | T_IRQ | Optional input | Leave open for polling. Check voltage and pull-up before use. | HOLD |
| UNO Q | JDIGITAL1.15 | Display ground | Return | Only with verified panel supply | HOLD |

## ESP A   /   proposed firmware assignments

HOLD means the proposed interface needs review. RESERVE means keep the pad physically open. Check printed labels on the actual carrier.

| GPIO | Signal | Direction / function | Implementation note | Status |
|---|---|---|---|---|
| 4 | temp_c / rh_pct | Bidirectional | DHT timing, release line high. Digital only | HOLD |
| 13 | Shade command | PWM out | 50 Hz candidate. Verify pulse limits, disable JTAG | HOLD |
| 18 | RFID SCK | SCK out | Start 1 MHz, mode 0, MSB first | HOLD |
| 19 | RFID MISO | MISO in | Reader to controller | HOLD |
| 21 | OLED SDA | I2C data | Open drain, confirm address | HOLD |
| 22 | OLED SCL | I2C clock | Open drain, 100 kHz initially | HOLD |
| 23 | RFID MOSI | MOSI out | Controller to reader | HOLD |
| 25 | Buzzer | Driver out | Default off. Tone only for compatible passive type | HOLD |
| 26 | Alert LED | Digital out | High lights LED, low at boot once configured | HOLD |
| 27 | RFID SDA / SS | CS out | Active low, idle high. 10k pull-up to A-3V3 | HOLD |
| 32 | flame | Digital in | Confirm polarity and idle bias | HOLD |
| 33 | RFID RST | Reset out | Active low, idle high. Verify onboard bias | HOLD |
| 34 | mq135 | ADC1 CH6 | Raw 12-bit + stable mq135_base | HOLD |
| 35 | ldr_pct | ADC1 CH7 | Scale measured dark and bright endpoints | HOLD |

## ESP B   /   proposed firmware assignments

HOLD means the proposed interface needs review. RESERVE means keep the pad physically open. Check printed labels on the actual carrier.

| GPIO | Signal | Direction / function | Implementation note | Status |
|---|---|---|---|---|
| 18 | motion | Digital in | Verified PIR output, omit while warming | HOLD |
| 19 | obstacle | Digital in | Normalize measured active level | HOLD |
| 21 | distance_cm | Timed pulse in | Omit missing echoes. Validate timing against a ruler | HOLD |
| 22 | Ultrasonic trigger | Digital out | Verify sensor timing. Keep default I2C off B21/22 | HOLD |
| 25 | sos | Digital in | Normally open to B-GND, idle high | HOLD |
| 26 | Fan request | Driver out | Verify polarity, boot bias, hardware enable | HOLD |
| 27 | GPS receive | UART2 RX | Map explicitly. Start with verified NMEA rate | HOLD |
| 32 | current_a | ADC1 CH4 | Recover volts, zero and scale for DC | HOLD |
| 33 | water_raw | ADC1 CH5 | water_detected after wet/dry validation | HOLD |
| 34 | soil_raw | ADC1 CH6 | soil_pct only after dry and wet references | HOLD |
| 35 | sound_rms | ADC1 CH7 | Remove bias, RMS over a defined window | HOLD |
| 36 | mq7_raw (future) | ADC1 CH0 | VP reservation only. Keep entire module disconnected | RESERVE |


Core assignments are included in [allocation.csv](allocation.csv). The next tables include all supplies, returns, open terminals and optional paths.

## Gateway and links   /   W001 to W010

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W001 BENCH | Mac bench / USB data 1 | UNO Q / JUSB1 | USB 5 V / USB | ADB  •  Existing bench only. Gateway loopback via Mac port 18800 when forwarded. |
| W002 BENCH | Mac bench / USB data 2 | FRDM / J10 MCU-Link | USB 5 V / USB | VCOM  •  Existing bench only. Mac relayed one test. Removing power loses the RAM image. |
| W003 HOLD | PD adapter / USB-C out | Powered hub / PD IN | Per hub PD / USB | PD  •  Check downstream allowance plus 5 V / 3 A available to UNO Q. |
| W004 HOLD | Powered hub / Upstream host lead | UNO Q / JUSB1 USB-C | 5 V / 3 A / USB | USB + PD  •  Replaces Mac cable. Q hosts data and receives power. |
| W005 HOLD | Powered hub / Downstream data | FRDM / J10 MCU-Link | USB 5 V / USB | VCOM  •  Cable carries VBUS, GND and data. No J11 or header wires. |
| W006 RESERVE | FRDM VCOM / MCU TX / RX | Onboard probe / P1_9 / P1_8 | Onboard / PCB | LPUART4  •  Internal routing. Also J9.11 / J9.12 respectively. Leave both open. |
| W007 HOLD | UNO Q / Built-in radio | Private access point / 2.4 GHz LAN | Own supply / None | Wi-Fi  •  No jumper. Keep client isolation off on the dedicated test LAN. |
| W008 HOLD | ESP A / Built-in radio | Private access point / 2.4 GHz LAN | Own supply / None | Wi-Fi  •  No jumper. Keep client isolation off on the dedicated test LAN. |
| W009 HOLD | ESP B / Built-in radio | Private access point / 2.4 GHz LAN | Own supply / None | Wi-Fi  •  No jumper. Keep client isolation off on the dedicated test LAN. |
| W010 HOLD | Phone or Mac / Built-in radio | Private access point / 2.4 GHz LAN | Own supply / None | Wi-Fi  •  No jumper. Keep client isolation off on the dedicated test LAN. |

## Gateway and links   /   W011 to W020

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W011 OPTION | Optional radios / All nRF24 pins | Unassigned / Open | Unpowered / None | SPI option  •  Confirm count, variant, regulator and receiver first. Wi-Fi design uses no add-on radio. |
| W012 OPTION | Optional bridge / All USB / GPIO | Unassigned / Open | Unpowered / None | ESP-NOW option  •  Needs separate compatible receiver and path to Q. No bridge in the primary build. |
| W013 HOLD | SPI panel / VCC | Pending PCB rating / Open pending ID | Unknown / Q GND | Power  •  Verify regulator and current budget. Logic stays 3.3 V even if a regulated input accepts 5 V. |
| W014 HOLD | SPI panel / GND | UNO Q / JDIGITAL1.15 GND | Return / Q GND | Return  •  Common return with the verified panel supply. |
| W015 HOLD | SPI panel / CS | UNO Q STM32 / D10 / PB9 / JDIGITAL1.11 | 3.3 V logic only / Q GND | Select out  •  Separate active-low select. Hold inactive at boot. |
| W016 HOLD | SPI panel / RESET | UNO Q STM32 / D8 / PB4 / JDIGITAL1.9 | 3.3 V logic only / Q GND | GPIO out  •  Panel reset only. Verify polarity, bias and timing. |
| W017 HOLD | SPI panel / D/C | UNO Q STM32 / D9 / PB8 / JDIGITAL1.10 | 3.3 V logic only / Q GND | GPIO out  •  Command versus data for a four-wire panel. |
| W018 HOLD | SPI panel / SDI (MOSI) | UNO Q STM32 / D11 / PB15 / JDIGITAL1.12 | 3.3 V logic only / Q GND | SPI2 MOSI out  •  Display data from Q. |
| W019 HOLD | SPI panel / SCK | UNO Q STM32 / D13 / PB13 / JDIGITAL1.14 | 3.3 V logic only / Q GND | SPI2 SCK out  •  Shared SPI clock. Set speed for each controller. |
| W020 HOLD | SPI panel / LED | Rated backlight circuit / Open pending ID | Unknown / Q GND | Power  •  Identify current limiting and polarity. No direct GPIO drive. |

## Gateway and links   /   W021 to W028

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W021 HOLD | SPI panel / SDO (MISO) | Leave open / Open | None / None | Unused  •  Write-only display. Prevent contention with touch output. |
| W022 HOLD | SPI panel / T_CLK | UNO Q STM32 / D13 / PB13 / JDIGITAL1.14 | 3.3 V logic only / Q GND | SPI2 SCK out  •  Shared clock. Check touch speed. |
| W023 HOLD | SPI panel / T_CS | UNO Q STM32 / D7 / PB2 / JDIGITAL1.8 | 3.3 V logic only / Q GND | Select out  •  Separate touch select. Hold inactive at boot. |
| W024 HOLD | SPI panel / T_DIN | UNO Q STM32 / D11 / PB15 / JDIGITAL1.12 | 3.3 V logic only / Q GND | SPI2 MOSI out  •  Shared data from Q. |
| W025 HOLD | SPI panel / T_OUT | UNO Q STM32 / D12 / PB14 / JDIGITAL1.13 | 3.3 V logic only / Q GND | SPI2 MISO in  •  Only touch drives MISO in this write-only TFT design. |
| W026 HOLD | SPI panel / T_IRQ | UNO Q STM32 / D2 / PB3 / JDIGITAL1.3 | 3.3 V logic only / Q GND | Optional input  •  Leave open for polling. Check voltage and pull-up before use. |
| W027 HOLD | SPI panel / SD socket pins | Leave unused / Open | None / None | Unused  •  Remove card. If internally shared, verify inactive SD select and bus release. |
| W028 RESERVE | TFT SD pads / SD_CS / SD_MOSI / SD_MISO / SD_SCK | None / Open | Off / None | Unused  •  Four separate pads at the left of the rear photo. Leave all open. |

## ESP A   /   W029 to W039

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W029 HOLD | ESP A / USB power | Single USB source / Micro-USB CP2102 board | USB 5 V / A-GND | Power  •  Confirm carrier. Never parallel VIN, 5 V, 3V3 or another USB source. |
| W030 HOLD | ESP A / GND | A-GND local return / GND | A-GND / A-GND | Return  •  Bond local module and actuator returns here. Use separate high-current return wires. |
| W031 HOLD | Logic rail source / 3.3 V out | A-3V3 logic bus / No GPIO | 3.3 V / A-GND | Power  •  Choose ONE rated source after budget. External regulator output stays separate from ESP 3V3. |
| W032 HOLD | Logic rail source / IN / GND | A-5V / A-GND / No GPIO | 5 V in / A-GND | Power  •  If external, use regulated 3.3 V with specified bypass parts and coordinated power sequencing. |
| W033 HOLD | Aux supply / +5 V / return | A-5V fused rail / A-GND / No GPIO | 5.0 V / A-GND | Power  •  Dedicated regulated branch. Fuse for conductors, connectors and load surge. No positive tie to ESP USB. |
| W034 HOLD | MQ135 / VCC | A-5V / No GPIO | A-5V / A-GND | Power  •  Confirm exact part, rail and breakout. Bare elements require a separate circuit. |
| W035 HOLD | MQ135 / GND | A-GND / No GPIO | A-5V / A-GND | Return  •  Local return. |
| W036 HOLD | MQ135 / AO | 20k top of DA34 | A-5V / A-GND | Analog  •  Only for verified nonnegative 0 to 5 V output. Check loading, bias and peaks. |
| W037 HOLD | MQ135 / DO | Open | A-5V / A-GND | Unused  •  No digital threshold input. |
| W038 HOLD | DA34 divider / 20k far end + 10k top | ESP A / GPIO34 | A-5V / A-GND | Analog  •  Sense junction. Use 1% parts. Never join separate divider taps. |
| W039 HOLD | DA34 divider / 10k bottom | A-GND | A-5V / A-GND | Analog  •  Return leg. Check actual ratio before attaching ADC. |

## ESP A   /   W040 to W050

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W040 HOLD | Bare LDR / Leg 1 | A-3V3 via 4.7k | A-3V3 / A-GND | Analog  •  Series resistor limits bright-end voltage. |
| W041 HOLD | Bare LDR / Leg 2 | ESP A / GPIO35 | A-3V3 / A-GND | Analog  •  Also connect a 10k resistor from this junction to A-GND. Brighter raises voltage. |
| W042 HOLD | Dedicated flame board / VCC | A-3V3 if rated / No GPIO | A-3V3 if rated / A-GND | Power  •  Use the dedicated flame board. Confirm its supply, output swing and polarity. |
| W043 HOLD | Dedicated flame board / GND | A-GND / No GPIO | A-3V3 if rated / A-GND | Return  •  Local return. |
| W044 HOLD | Dedicated flame board / DO | ESP A / GPIO32 | A-3V3 if rated / A-GND | Digital  •  Verify output swing, polarity and pull-up. Translate if higher than 3.3 V. |
| W045 HOLD | Dedicated flame board / AO | Open | A-3V3 if rated / A-GND | Unused  •  Digital only. No second ADC. |
| W046 HOLD | DHT11 / VCC | A-3V3 if rated / No GPIO | A-3V3 if rated / A-GND | Power  •  Verify label, voltage and carrier pin order. |
| W047 HOLD | DHT11 / GND | A-GND / No GPIO | A-3V3 if rated / A-GND | Return  •  Local return. |
| W048 HOLD | DHT11 / DATA / S | ESP A / GPIO4 | A-3V3 if rated / A-GND | Timed data  •  One effective 4.7k to A-3V3 if required. If 5 V only, redesign the bidirectional interface. |
| W049 HOLD | DHT11 / NC if present | Open | A-3V3 if rated / A-GND | Unused  •  Bare package and carrier orders differ. |
| W050 HOLD | 0.96 in OLED / VCC | A-3V3 if rated / No GPIO | A-3V3 if rated / A-GND | Power  •  Four-wire I2C variant only. SPI or reset variants require revision. |

## ESP A   /   W051 to W061

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W051 HOLD | 0.96 in OLED / GND | A-GND / No GPIO | A-3V3 if rated / A-GND | Return  •  Local return. |
| W052 HOLD | 0.96 in OLED / SDA | ESP A / GPIO21 | A-3V3 if rated / A-GND | I2C  •  Pull-ups only to A-3V3. Check total bus resistance. |
| W053 HOLD | 0.96 in OLED / SCL | ESP A / GPIO22 | A-3V3 if rated / A-GND | I2C  •  Start 100 kHz. Confirm controller, resolution and address. |
| W054 HOLD | RC522 HW-126 / 3.3V | A-3V3 only / No GPIO | A-3V3 only / A-GND | Power  •  Confirm 3.3 V SPI board. SDA means chip select in SPI mode. |
| W055 HOLD | RC522 HW-126 / GND | A-GND / No GPIO | A-3V3 only / A-GND | Return  •  Local return. |
| W056 HOLD | RC522 HW-126 / SDA / SS | ESP A / GPIO27 | A-3V3 only / A-GND | SPI  •  Active low, idle high. 10k pull-up to A-3V3 |
| W057 HOLD | RC522 HW-126 / SCK | ESP A / GPIO18 | A-3V3 only / A-GND | SPI  •  Start 1 MHz, mode 0, MSB first |
| W058 HOLD | RC522 HW-126 / MOSI | ESP A / GPIO23 | A-3V3 only / A-GND | SPI  •  Controller to reader |
| W059 HOLD | RC522 HW-126 / MISO | ESP A / GPIO19 | A-3V3 only / A-GND | SPI  •  Reader to controller |
| W060 HOLD | RC522 HW-126 / RST | ESP A / GPIO33 | A-3V3 only / A-GND | SPI  •  Active low, idle high. Verify onboard bias |
| W061 HOLD | RC522 HW-126 / IRQ | Open | A-3V3 only / A-GND | Unused  •  Poll for badges. Passive cards have no wires. |

## ESP A   /   W062 to W072

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W062 HOLD | Tower Pro SG90 / V+ | Separate 4.8 V candidate / No GPIO | Separate 4.8 V candidate / A-GND | Power  •  SG90 analog reference is 4.8 V. Confirm actual unit and stall demand. Use switched fused branch. |
| W063 HOLD | Tower Pro SG90 / Return | A-GND / No GPIO | Separate 4.8 V candidate / A-GND | Return  •  Local return. |
| W064 HOLD | Tower Pro SG90 / SIG | Via verified interface to ESP A / GPIO13 | Separate 4.8 V candidate / A-GND | PWM  •  Via compatible buffer if needed. Add 10k signal pulldown at MCU. Disconnect actuator power until cleared. |
| W065 HOLD | Buzzer driver / Source / GND | A-GND / No GPIO | Rated rail TBD / A-GND | Return  •  Local return. |
| W066 HOLD | Buzzer driver / IN / gate | Via driver input network to ESP A / GPIO25 | Rated rail TBD / A-GND | Switch  •  Proposed active-high 3.3 V driver, 1k series gate and 100k gate-to-source pulldown for a suitable MOSFET. |
| W067 HOLD | Buzzer driver / Drain / OUT | Buzzer minus | Rated rail TBD / A-GND | Switch  •  Low-side switch. Select MOSFET by on-resistance at actual gate drive. |
| W068 HOLD | Buzzer driver / Buzzer plus | Rated rail | Rated rail TBD / A-GND | Switch  •  Confirm active vs passive. For inductive type add rated diode, cathode to plus, anode to switched minus. |
| W069 HOLD | Red indicator / Cathode | A-GND / No GPIO | GPIO 3.3 V / A-GND | Return  •  Local return. |
| W070 HOLD | Red indicator / Anode | Via 1k to ESP A / GPIO26 | GPIO 3.3 V / A-GND | Digital  •  GPIO26 through 1k to anode. Low-current discrete LED only. |
| W071 OPTION | LDR module alternative / VCC / GND | A-3V3 if rated / A-GND / No GPIO | TBD / A-GND | Power  •  Use instead of bare LDR only after identifying module. |
| W072 OPTION | LDR module alternative / AO / DO | AO through matched divider to ESP A / Same A GPIO35 / DO open | TBD / A-GND | Analog  •  Replaces bare LDR network. Check output loading and brightness direction. |

## ESP B   /   W073 to W083

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W073 HOLD | ESP B / USB power | Single USB source / Micro-USB CP2102 board | USB 5 V / B-GND | Power  •  Confirm carrier. Never parallel VIN, 5 V, 3V3 or another USB source. |
| W074 HOLD | ESP B / GND | B-GND local return / GND | B-GND / B-GND | Return  •  Bond local module and actuator returns here. Use separate high-current return wires. |
| W075 HOLD | Logic rail source / 3.3 V out | B-3V3 logic bus / No GPIO | 3.3 V / B-GND | Power  •  Choose ONE rated source after budget. External regulator output stays separate from ESP 3V3. |
| W076 HOLD | Logic rail source / IN / GND | B-5V / B-GND / No GPIO | 5 V in / B-GND | Power  •  If external, use regulated 3.3 V with specified bypass parts and coordinated power sequencing. |
| W077 HOLD | Aux supply / +5 V / return | B-5V fused rail / B-GND / No GPIO | 5.0 V / B-GND | Power  •  Dedicated regulated branch. Fuse for conductors, connectors and load surge. No positive tie to ESP USB. |
| W078 HOLD | ACS712 if confirmed / VCC | B-5V / No GPIO | B-5V / B-GND | Power  •  Confirm exact part, rail and breakout. Bare elements require a separate circuit. |
| W079 HOLD | ACS712 if confirmed / GND | B-GND / No GPIO | B-5V / B-GND | Return  •  Local return. |
| W080 HOLD | ACS712 if confirmed / OUT | 20k top of DB32 | B-5V / B-GND | Analog  •  Only for verified nonnegative 0 to 5 V output. Check loading, bias and peaks. |
| W081 HOLD | DB32 divider / 20k far end + 10k top | ESP B / GPIO32 | B-5V / B-GND | Analog  •  Sense junction. Use 1% parts. Never join separate divider taps. |
| W082 HOLD | DB32 divider / 10k bottom | B-GND | B-5V / B-GND | Analog  •  Return leg. Check actual ratio before attaching ADC. |
| W083 HOLD | Sound, KY type pending / VCC | TBD by module / No GPIO | TBD by module / B-GND | Power  •  Confirm exact part, rail and breakout. Bare elements require a separate circuit. |

## ESP B   /   W084 to W094

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W084 HOLD | Sound, KY type pending / GND | B-GND / No GPIO | TBD by module / B-GND | Return  •  Local return. |
| W085 HOLD | Sound, KY type pending / AO | 20k top of DB35 | TBD by module / B-GND | Analog  •  Only for verified nonnegative 0 to 5 V output. Check loading, bias and peaks. |
| W086 HOLD | Sound, KY type pending / DO | Open | TBD by module / B-GND | Unused  •  No digital threshold input. |
| W087 HOLD | DB35 divider / 20k far end + 10k top | ESP B / GPIO35 | TBD by module / B-GND | Analog  •  Sense junction. Use 1% parts. Never join separate divider taps. |
| W088 HOLD | DB35 divider / 10k bottom | B-GND | TBD by module / B-GND | Analog  •  Return leg. Check actual ratio before attaching ADC. |
| W089 HOLD | NEO-6 carrier / VCC | TBD by carrier / No GPIO | TBD by carrier / B-GND | Power  •  Confirm regulator input, logic, antenna type, startup current and supported serial rate. |
| W090 HOLD | NEO-6 carrier / GND | B-GND / No GPIO | TBD by carrier / B-GND | Return  •  Local return. |
| W091 HOLD | NEO-6 carrier / TXD | Via verified logic interface to ESP B / GPIO27 | TBD by carrier / B-GND | UART  •  GPS transmits into ESP RX. Check logic swing and common reference. Translate if needed. |
| W092 HOLD | NEO-6 carrier / RXD / PPS | Open | TBD by carrier / B-GND | Unused  •  Receive only. Connect antenna only to its matching RF connector. |
| W093 HOLD | SOS button / COM | B-GND / No GPIO | ESP B 3.3 V pull-up / B-GND | Return  •  Local return. |
| W094 HOLD | SOS button / NO | ESP B / GPIO25 | ESP B 3.3 V pull-up / B-GND | Contact  •  10k to ESP B 3V3. Use opposite switch contacts, verify continuity. Active low, debounce about 50 ms. |

## ESP B   /   W095 to W105

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W095 HOLD | Relay module, type pending / VCC | TBD by module / No GPIO | TBD by module / B-GND | Power  •  Driver supply and pull direction depend on actual board. Match logic input and coil separately. |
| W096 HOLD | Relay module, type pending / Logic GND if shared | B-GND / No GPIO | TBD by module / B-GND | Return  •  Local return. |
| W097 HOLD | Relay module, type pending / Control input | Via driver to ESP B / GPIO26 | TBD by module / B-GND | Digital  •  Through a default-off 3.3 V compatible driver. Require inactive state during reset. No raw coil or 5 V pull-up on ESP. |
| W098 HOLD | Relay module, type pending / JD-VCC / jumper | Hold as supplied | TBD by module / B-GND | TBD  •  Confirm schematic, isolation, input polarity, coil supply and suppression first. |
| W099 HOLD | Relay module, type pending / COM | ACS712 IP- | VF 12 V DC / VF return | Contact  •  Dry contact input in separate fused DC loop. |
| W100 HOLD | Relay module, type pending / NO | Fan plus | VF 12 V DC / VF return | Contact  •  Normally open. Verify DC motor startup rating and contact suppression. |
| W101 HOLD | Relay module, type pending / NC contact | Open | Open / None | Unused  •  Insulate unused terminal. |
| W102 HOLD | Fan loop / Supply + | Fuse then disconnect then ACS712 IP+ | VF 12 V DC / VF return | Load  •  12 V DC, owner reports 12 V, 0.8 A. Verify label, inrush, polarity, protection and connector ratings. |
| W103 HOLD | Fan loop / ACS712 IP- | Relay COM | VF 12 V DC / VF return | Load  •  Only fan current crosses the sensor. Check terminal direction. |
| W104 HOLD | Fan loop / Fan + | Relay NO | VF 12 V DC / VF return | Load  •  Select suppression from actual motor type. |
| W105 HOLD | Fan loop / Fan minus | VF return | VF 12 V DC / VF return | Load  •  Return directly to load supply. Keep this loop separate under the isolated contact design. |

## ESP B   /   W106 to W116

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W106 HOLD | Fan loop / Tach / PWM if fitted | Open | VF 12 V DC / VF return | TBD  •  Identify extra leads and required fan control first. |
| W107 HOLD | NEO-6 antenna / Matched RF plug | GPS carrier / Antenna jack if compatible | Per receiver / Coax shield | RF  •  Verify passive or active type and connector. No GPIO or direct supply wire. |
| W108 HOLD | PIR motion / VCC | Rated rail TBD / No GPIO | Rated rail TBD / B-GND | Power  •  Confirm exact board, supply and header order. |
| W109 HOLD | PIR motion / GND | B-GND / No GPIO | Rated rail TBD / B-GND | Return  •  Local return. |
| W110 HOLD | PIR motion / OUT | ESP B / GPIO18 | Rated rail TBD / B-GND | Digital  •  Confirm idle level, warm-up and high voltage. Translate to 3.3 V if necessary. |
| W111 HOLD | IR obstacle / VCC | Rated rail TBD / No GPIO | Rated rail TBD / B-GND | Power  •  Confirm supply and output topology, including any pull-up to VCC. |
| W112 HOLD | IR obstacle / GND | B-GND / No GPIO | Rated rail TBD / B-GND | Return  •  Local return. |
| W113 HOLD | IR obstacle / DO / OUT | ESP B / GPIO19 | Rated rail TBD / B-GND | Digital  •  Check onboard pull-up and active level. Use 3.3 V compatible interface. |
| W114 HOLD | IR obstacle / AO if present | Open | Rated rail TBD / B-GND | Unused  •  Digital only. |
| W115 HOLD | Ultrasonic / VCC | Rated rail TBD / No GPIO | Rated rail TBD / B-GND | Power  •  Conditional on a separate TRIG and ECHO version. Check lettering underneath printed case. |
| W116 HOLD | Ultrasonic / GND | B-GND / No GPIO | Rated rail TBD / B-GND | Return  •  Local return. |

## ESP B   /   W117 to W127

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W117 HOLD | Ultrasonic / TRIG | ESP B / GPIO22 | Rated rail TBD / B-GND | Pulse  •  Output from ESP. Translate up only if required by sensor threshold. |
| W118 HOLD | Ultrasonic / ECHO | ESP B / GPIO21 | Rated rail TBD / B-GND | Pulse  •  Input through verified 3.3 V receiver. Never connect a 5 V echo directly. |
| W119 HOLD | Water probe / VCC | Rated rail TBD / No GPIO | Rated rail TBD / B-GND | Power  •  Only energize a confirmed compatible sensing board. Keep terminals dry. Avoid continuous probe excitation. |
| W120 HOLD | Water probe / GND | B-GND / No GPIO | Rated rail TBD / B-GND | Return  •  Local return. |
| W121 HOLD | Water probe / S / AO | DB33 input | Rated rail TBD / B-GND | Analog  •  Check output span and loading. For a compatible 0 to 5 V source use the separate 20k / 10k circuit. |
| W122 HOLD | Water probe / DO if present | Open | Rated rail TBD / B-GND | Unused  •  No threshold wire used. |
| W123 HOLD | DB33 input / Conditioned tap | ESP B / GPIO33 | Sensor output / B-GND | Analog  •  Use the verified low-voltage tap only. Buffer if required. Never exceed the ADC input range. |
| W124 HOLD | DB33 input / Return leg | B-GND | Sensor output / B-GND | Analog  •  For divider option use 20k series and 10k from the tap to B-GND. |
| W125 HOLD | Soil interface / VCC | Rated rail TBD / No GPIO | Rated rail TBD / B-GND | Power  •  Only energize a confirmed compatible sensing board. Keep terminals dry. Avoid continuous probe excitation. |
| W126 HOLD | Soil interface / GND | B-GND / No GPIO | Rated rail TBD / B-GND | Return  •  Local return. |
| W127 HOLD | Soil interface / AO | DB34 input | Rated rail TBD / B-GND | Analog  •  Check output span and loading. For a compatible 0 to 5 V source use the separate 20k / 10k circuit. |

## ESP B   /   W128 to W134

BENCH is the previous Mac setup. HOLD is a proposed path. RESERVE stays free. OPTION is excluded unless selected. Open means leave disconnected.

| ID and state | Component / terminal | Peer / pin or route | Supply / return | Interface and condition |
|---|---|---|---|---|
| W128 HOLD | Soil interface / DO if present | Open | Rated rail TBD / B-GND | Unused  •  No threshold wire used. |
| W129 HOLD | DB34 input / Conditioned tap | ESP B / GPIO34 | Sensor output / B-GND | Analog  •  Use the verified low-voltage tap only. Buffer if required. Never exceed the ADC input range. |
| W130 HOLD | DB34 input / Return leg | B-GND | Sensor output / B-GND | Analog  •  For divider option use 20k series and 10k from the tap to B-GND. |
| W131 HOLD | Soil fork / Two probe leads | Matched interface / Probe connector only | Via interface / Via interface | Resistive  •  Only for a two-piece FC-28 style set. Check markings. Do not attach fork directly to GPIO. |
| W132 RESERVE | MQ7 / Heater, VCC and return | None / Leave open | OFF / Open | Deferred  •  Identify exact sensor and heater circuit. No power or heater-control pin assigned. |
| W133 RESERVE | MQ7 / AO if present | Future conditioned input only / GPIO36 | OFF / Open | ADC1 CH0  •  Reserved VP pad, no wire. Need matching carrier, heater validation, output range and sample-phase design first. |
| W134 RESERVE | MQ7 / DO if present | None / Leave open | OFF / Open | Unused  •  No threshold wire. |

## Manufacturer references and project records

Click any reference title. IC specifications establish limits for matching parts. They do not identify a third-party carrier, fitted regulator or header order.

1. [Arduino UNO Q full pinout](https://docs.arduino.cc/resources/pinouts/ABX00162-full-pinout.pdf) — Connector labels, shared buses and system pins.
2. [Arduino UNO Q datasheet](https://docs.arduino.cc/resources/datasheets/ABX00162-ABX00173-datasheet.pdf) — Power contract, JUSB1, Linux and STM32 domains.
3. [Arduino UNO Q hardware guide](https://docs.arduino.cc/hardware/uno-q/) — Powered host dongle, video and Wi-Fi capabilities.
4. [NXP FRDM-MCXN236 Quick Start Guide](https://www.nxp.com/docs/en/quick-reference-guide/MCXN236QSG.pdf) — Compare the supplied screenshot, especially J9 contacts 11 and 12.
5. [NXP UM12041 board manual, distributor copy](https://docs.rs-online.com/7654/A700000012839618.pdf) — J9 sharing and MCU-Link VCOM routing. See also local FRDM SDK hello_world.
6. [Espressif classic ESP32 GPIO reference](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/peripherals/gpio.html) — Straps, ADC1, input-only pins, flash and debug constraints.
7. [Espressif DevKitC V4 reference only](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32/esp32-devkitc/user_guide.html) — Shows module-dependent pins and power paths. Use printed labels on both 30-pin carriers.
8. [Espressif ADC API](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/adc.html) — Attenuation, calibration and chip-specific ranges.
9. [Winsen MQ135](https://www.winsen-sensor.com/product/mq135.html) — Heater rating and test conditions for that part only.
10. [Winsen MQ-7B](https://www.winsen-sensor.com/product/mq-7b.html) — CO family reference only. Confirm exact suffix and heater circuitry.
11. [Allegro ACS712](https://www.allegromicro.com/-/media/files/datasheets/acs712-datasheet.pdf) — Supply, transfer function and current-range variants.
12. [NXP MFRC522](https://www.nxp.com/docs/en/data-sheet/MFRC522.pdf) — IC interface and supply. Confirm the breakout configuration.
13. [Tower Pro SG90 analog](https://towerpro.com.tw/product/sg90-analog/) — 4.8 V reference. Verify the actual unit, current and signal threshold.
14. [u-blox NEO-6 series](https://www.u-blox.com/en/product/neo-6-series) — Receiver family. The carrier determines external supply and connectors.

Project records include docs/original-brief.txt, docs/ARCHITECTURE.md, backend/triarch_hub/routes.py, the ESP32_BENCH.md notes on codex/esp32-bench, and BRAIN_BRINGUP.md on codex/uno-q-nxp-bringup. Prior bench results do not validate this proposed wiring.
