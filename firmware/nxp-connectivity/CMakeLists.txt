cmake_minimum_required(VERSION 3.20)
set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
project(triarch_nxp_connectivity C)

# Same SDK file set and verified FRDM pin/clock sources as firmware/nxp-heartbeat.
set(MCUX_SDK_ROOT "" CACHE PATH "Path to the extracted MCUXpresso SDK for MCXN236")
option(TRIARCH_LINK_DIAG "Emit TRIARCH-NXPDIAG/1 inference cycle counts after each result" OFF)
option(TRIARCH_NXP_FLASH "Link a persistent flash image instead of the SRAM bench image" OFF)
if(TRIARCH_NXP_FLASH)
    set(TRIARCH_LINKER_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/flash.ld")
else()
    set(TRIARCH_LINKER_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/sram.ld")
endif()
set(device "${MCUX_SDK_ROOT}/devices/MCXN236")
set(drivers "${device}/drivers")
set(board "${MCUX_SDK_ROOT}/boards/frdmmcxn236/demo_apps/hello_world")

if(NOT EXISTS "${device}/mcuxpresso/startup_mcxn236.c" OR NOT EXISTS "${board}/board.h")
    message(FATAL_ERROR "MCUX_SDK_ROOT must point to the MCXN236 SDK package containing the FRDM hello_world example")
endif()

add_executable(triarch_nxp_connectivity
    main.c
    link_protocol.c
    link_model.c
    "${device}/mcuxpresso/startup_mcxn236.c"
    "${device}/system_MCXN236.c"
    "${board}/clock_config.c"
    "${board}/pin_mux.c"
    "${drivers}/fsl_clock.c"
    "${drivers}/fsl_common.c"
    "${drivers}/fsl_common_arm.c"
    "${drivers}/fsl_lpflexcomm.c"
    "${drivers}/fsl_lpuart.c"
    "${drivers}/fsl_reset.c"
    "${drivers}/fsl_spc.c"
)
target_include_directories(triarch_nxp_connectivity PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${device}" "${device}/periph1" "${drivers}" "${board}"
    "${MCUX_SDK_ROOT}/CMSIS/Core/Include"
)
target_compile_definitions(triarch_nxp_connectivity PRIVATE CPU_MCXN236VDF __MCUXPRESSO __USE_CMSIS
    TRIARCH_LINK_DIAG=$<BOOL:${TRIARCH_LINK_DIAG}>)
set(arch_flags -mcpu=cortex-m33 -mthumb -mfpu=fpv5-sp-d16 -mfloat-abi=hard)
target_compile_options(triarch_nxp_connectivity PRIVATE ${arch_flags} -Os -std=c99
    -Wall -Wextra -ffunction-sections -fdata-sections)
target_link_options(triarch_nxp_connectivity PRIVATE
    ${arch_flags} -nostartfiles -Wl,--gc-sections -Wl,-Map=triarch_nxp_connectivity.map
    --specs=nano.specs --specs=nosys.specs "-T${TRIARCH_LINKER_SCRIPT}"
)
set_target_properties(triarch_nxp_connectivity PROPERTIES SUFFIX ".elf" LINK_DEPENDS "${TRIARCH_LINKER_SCRIPT}")
