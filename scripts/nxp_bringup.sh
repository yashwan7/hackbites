#!/usr/bin/env bash
# TRIARCH NXP bring-up: build -> load onto the FRDM-MCXN236 -> hardware self-test -> (optional) serve.
#
#   scripts/nxp_bringup.sh                 SRAM image (temporary; a reset/power loss removes it)
#   scripts/nxp_bringup.sh --flash         persistent flash image (asks you to confirm first)
#   scripts/nxp_bringup.sh --serve         after the self-test, run the gateway's NXP host on the port
#   scripts/nxp_bringup.sh --test-only     no build/load: self-test whatever is running on the board
#
# Options: --port <dev>  --probe <serial>  --diag  --no-build  --yes (skip the flash prompt)
# Env overrides: ARM_GCC, MCUX_SDK_ROOT, LINKSERVER, CMAKE, NXP_SERIAL_PORT, NXP_PROBE, PYTHON
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE=sram SERVE=0 DIAG=OFF BUILD=1 LOAD=1 YES=0
PORT="${NXP_SERIAL_PORT:-}" PROBE="${NXP_PROBE:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --flash) MODE=flash ;;
    --serve) SERVE=1 ;;
    --diag) DIAG=ON ;;
    --no-build) BUILD=0 ;;
    --test-only) BUILD=0 LOAD=0 ;;
    --yes) YES=1 ;;
    --port) PORT="$2"; shift ;;
    --probe) PROBE="$2"; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

say() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
first() { for c in "$@"; do [ -e "$c" ] && { echo "$c"; return 0; }; done; return 1; }
newest() { local r; r="$(ls -d "$@" 2>/dev/null | sort -V | tail -1)"; [ -n "$r" ] && echo "$r"; }
# Last resort: search the usual MCUXpresso / Arm install places for an executable by name.
search() { find "$HOME/.mcuxpressotools" "$HOME/mcuxpresso" "$HOME/Applications" /Applications /usr/local /opt \
  -maxdepth 6 -name "$1" -type f -perm -u+x 2>/dev/null | sort -V | tail -1; }

mkdir -p "$ROOT/.triarch"
LOG="$ROOT/.triarch/nxp-bringup.log"
exec > >(tee "$LOG") 2>&1
echo "TRIARCH NXP bring-up $(date '+%Y-%m-%d %H:%M:%S')  mode=$MODE serve=$SERVE build=$BUILD load=$LOAD"

# ---- tools --------------------------------------------------------------------
PYTHON="${PYTHON:-$(first "$ROOT/.venv/bin/python" || command -v python3)}"
if [ "$BUILD" = 1 ]; then
  ARM_GCC="${ARM_GCC:-$(command -v arm-none-eabi-gcc || newest \
    /Applications/ArmGNUToolchain/*/arm-none-eabi/bin/arm-none-eabi-gcc \
    "$HOME"/Applications/ArmGNUToolchain/*/arm-none-eabi/bin/arm-none-eabi-gcc \
    "$HOME"/arm-gnu-toolchain-*/bin/arm-none-eabi-gcc \
    "$HOME"/.mcuxpressotools/arm-gnu-toolchain-*/bin/arm-none-eabi-gcc \
    "$HOME"/.mcuxpressotools/*/bin/arm-none-eabi-gcc || search arm-none-eabi-gcc)}"
  [ -x "${ARM_GCC:-}" ] || die "arm-none-eabi-gcc not found. Set ARM_GCC=/path/to/arm-none-eabi-gcc"
  READELF="$(dirname "$ARM_GCC")/arm-none-eabi-readelf"
  MCUX_SDK_ROOT="${MCUX_SDK_ROOT:-$HOME/mcuxpresso/SDK_MCXN236}"
  [ -f "$MCUX_SDK_ROOT/devices/MCXN236/mcuxpresso/startup_mcxn236.c" ] || die "MCXN236 SDK not found. Set MCUX_SDK_ROOT"
  CMAKE="${CMAKE:-$(command -v cmake || newest "$HOME"/.mcuxpressotools/cmake*/bin/cmake /Applications/CMake.app/Contents/bin/cmake || search cmake)}"
  [ -x "${CMAKE:-}" ] || die "cmake not found. Set CMAKE=/path/to/cmake"
  echo "ARM_GCC=$ARM_GCC"; echo "MCUX_SDK_ROOT=$MCUX_SDK_ROOT"; echo "CMAKE=$CMAKE"
  NINJA="$(command -v ninja || newest "$HOME"/.mcuxpressotools/ninja*/ninja "$HOME"/.mcuxpressotools/ninja* || search ninja)"
fi
if [ "$LOAD" = 1 ]; then
  LINKSERVER="${LINKSERVER:-$(command -v LinkServer || newest /Applications/LinkServer_*/LinkServer || search LinkServer)}"
  echo "LINKSERVER=${LINKSERVER:-}"
  [ -x "${LINKSERVER:-}" ] || die "LinkServer not found. Set LINKSERVER=/Applications/LinkServer_<ver>/LinkServer"
fi

# ---- probe and serial port ----------------------------------------------------
if [ "$LOAD" = 1 ]; then
  say "MCU-Link probes"
  PROBES="$("$LINKSERVER" probes 2>&1 || true)"
  echo "$PROBES"
  if [ -z "$PROBE" ]; then
    PROBE="$(echo "$PROBES" | awk '/MCU-LINK|MCU-Link|LPC-LINK/ {for (i=1;i<=NF;i++) if ($i ~ /^[A-Z0-9]{8,}$/) {print $i; exit}}')"
  fi
fi
if [ -z "$PORT" ]; then
  shopt -s nullglob
  PORTS=(/dev/cu.usbmodem* /dev/ttyACM*)
  if [ -n "$PROBE" ]; then
    for p in ${PORTS[@]+"${PORTS[@]}"}; do case "$p" in *"$PROBE"*) PORT="$p"; break ;; esac; done
  fi
  if [ -z "$PORT" ] && [ ${#PORTS[@]} -eq 1 ]; then PORT="${PORTS[0]}"; fi
  [ -n "$PORT" ] || die "Could not pick the NXP serial port from: ${PORTS[*]:-none}. Pass --port /dev/cu.usbmodemXXXX"
fi
echo "Probe: ${PROBE:-auto}   Serial port: $PORT"
PROBE_ARG=()
[ -n "$PROBE" ] && PROBE_ARG=(--probe "$PROBE")

# ---- build --------------------------------------------------------------------
B="$ROOT/.triarch/nxp-connectivity"; [ "$MODE" = flash ] && B="$B-flash"
ELF="$B/triarch_nxp_connectivity.elf"
if [ "$BUILD" = 1 ]; then
  say "Building the $MODE image"
  GEN=(-G "Unix Makefiles"); [ -n "$NINJA" ] && GEN=(-G Ninja -DCMAKE_MAKE_PROGRAM="$NINJA")
  FLASH=OFF; [ "$MODE" = flash ] && FLASH=ON
  "$CMAKE" -S "$ROOT/firmware/nxp-connectivity" -B "$B" "${GEN[@]}" \
    -DCMAKE_C_COMPILER="$ARM_GCC" -DMCUX_SDK_ROOT="$MCUX_SDK_ROOT" \
    -DTRIARCH_NXP_FLASH="$FLASH" -DTRIARCH_LINK_DIAG="$DIAG" >/dev/null
  "$CMAKE" --build "$B"
  "$(dirname "$ARM_GCC")/arm-none-eabi-size" "$ELF"
  LOADS="$("$READELF" -lW "$ELF" | awk '$1=="LOAD"{print $3}')"
  echo "Load segments: $(echo $LOADS)"
  if [ "$MODE" = sram ]; then
    for a in $LOADS; do case "$a" in 0x2000*) ;; *) die "SRAM image has a load segment at $a" ;; esac; done
  else
    [ "$(echo "$LOADS" | head -1)" = 0x00000000 ] || die "Flash image must start at 0x00000000"
  fi
fi

# ---- load ---------------------------------------------------------------------
if [ "$LOAD" = 1 ]; then
  [ -f "$ELF" ] || die "No image at $ELF. Run without --no-build"
  if [ "$MODE" = sram ]; then
    say "Running the SRAM image (temporary: reset or power loss returns to the flash firmware)"
    "$LINKSERVER" run ${PROBE_ARG[@]+"${PROBE_ARG[@]}"} --update-mode none --mode "serial:$PORT:115200" \
      --exit-mark 'TRIARCH-NXP/1 3' --pass-mark 'TRIARCH-NXP/1 3' --exit-timeout 12 \
      MCXN236:FRDM-MCXN236 "$ELF"
  else
    say "Programming FLASH"
    echo "This erases the board's current flash program and writes TRIARCH connectivity firmware."
    if [ "$YES" != 1 ]; then
      read -r -p "Type FLASH to continue: " answer
      [ "$answer" = FLASH ] || die "Not confirmed; flash untouched"
    fi
    "$LINKSERVER" flash ${PROBE_ARG[@]+"${PROBE_ARG[@]}"} --update-mode none MCXN236:FRDM-MCXN236 load "$ELF"
    # LinkServer's flash driver runs from SRAM and leaves the core stalled, so the old SRAM
    # program (if any) is damaged and the new flash image has not booted. A hardware reset
    # boots from flash (heartbeat restarts at 0).
    if [ "$YES" != 1 ]; then
      read -r -p "Press the board's RESET button, then press Enter: " _
    else
      echo "Press the board's RESET button now (waiting 8 s)."; sleep 8
    fi
    sleep 1
  fi
fi

# ---- self-test and serve --------------------------------------------------------
say "Hardware self-test on $PORT"
cd "$ROOT"
"$PYTHON" -m backend.triarch_hub.nxp_selftest "$PORT"
if [ "$SERVE" = 1 ]; then
  say "Serving: gateway NXP host on $PORT (Ctrl-C to stop)"
  exec "$PYTHON" -m backend.triarch_hub.nxp_host "$PORT"
fi
